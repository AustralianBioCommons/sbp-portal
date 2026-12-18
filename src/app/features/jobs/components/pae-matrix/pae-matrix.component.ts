import {
  Component,
  DOCUMENT,
  ElementRef,
  OnDestroy,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild,
  ChangeDetectionStrategy,
} from "@angular/core";
import { NgIconComponent, provideIcons } from "@ng-icons/core";
import { heroExclamationCircle, heroXMark } from "@ng-icons/heroicons/outline";
import { Color } from "molstar/lib/mol-util/color/color";
import {
  contrastInk,
  hexToRgb,
  SELECTION_INK,
  SELECTION_LINE,
  SELECTION_OPACITY,
} from "../../shared/plot-colors.utils";
import { LoadingComponent } from "../../../../components/loading/loading.component";
import {
  ChainPairScore,
  ChainSegment,
  PaeMatrix,
  ResidueRef,
  buildChainSegments,
  buildResidueLookup,
  formatResidueToken,
  selectionBands,
  updateResidueSelection,
} from "../../shared/prediction-results.utils";

type MatrixMode = "PAE" | "ipTM" | "ipSAE";

interface MatrixCell {
  row: number;
  col: number;
}

/** A rectangular block of the matrix: rows [rowStart, rowEnd] x cols [colStart, colEnd]. */
export interface PaeRegion {
  rowStart: number;
  rowEnd: number;
  colStart: number;
  colEnd: number;
}

function diagonalBox({
  start,
  end,
}: {
  start: number;
  end: number;
}): PaeRegion {
  return { rowStart: start, rowEnd: end, colStart: start, colEnd: end };
}

/** Fixed domain, so plots stay comparable between runs; higher values clamp. */
const PAE_DOMAIN_MAX = 30;

/**
 * Sequential green ramp anchored dark at PAE 0, as the AlphaFold database draws
 * it. Anchors for a 256-entry interpolation.
 */
const RAMP = [
  "#00441b",
  "#006d2c",
  "#238b45",
  "#41ab5d",
  "#74c476",
  "#a1d99b",
  "#c7e9c0",
  "#e5f5e0",
  "#f7fcf5",
];
const SCORE_RAMP = ["#ede9fe", "#7c3aed", "#312e81"];
const PAE_LUT = buildColourLut(RAMP);
const SCORE_LUT = buildColourLut(SCORE_RAMP);
const CHAIN_BAND = 18;

const AXIS_INK = "#101828"; // text-gray-900
const MUTED_INK = "#4a5565"; // text-gray-600
const GRID_INK = "#d1d5dc"; // border-gray-300
const AXIS_TICK_FONT = '12px system-ui, -apple-system, "Segoe UI", sans-serif'; // text-xs font-sans
const AXIS_TITLE_FONT =
  '500 12px system-ui, -apple-system, "Segoe UI", sans-serif'; // text-xs font-medium font-sans
const CHAIN_BOUNDARY_INK = "#101828"; // text-gray-900

const TICK_STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000];
/** Baseline of an axis title, measured back from the outer edge of its gutter. */
const AXIS_TITLE_GAP = 8;
const AXIS_LABEL_GAP = 6;
const AXIS_TICK_LENGTH = 4;
/** Distance from the canvas edge to the rotated y-axis title. */
const AXIS_TITLE_INSET = 12;
const MAX_PLOT_SIDE = 460;

@Component({
  selector: "app-pae-matrix",
  imports: [NgIconComponent, LoadingComponent],
  providers: [provideIcons({ heroExclamationCircle, heroXMark })],
  templateUrl: "./pae-matrix.component.html",
  styleUrl: "./pae-matrix.component.scss",
  changeDetection: ChangeDetectionStrategy.Eager,
  host: { class: "block" },
})
export class PaeMatrixComponent implements OnDestroy {
  matrix = input<PaeMatrix | null>(null);
  /** Polymer and ligand tokens in structure order. */
  residues = input<readonly ResidueRef[]>([]);
  chainColors = input<ReadonlyMap<string, string>>(new Map());
  chainIptm = input<readonly ChainPairScore[]>([]);
  chainIpsae = input<readonly ChainPairScore[]>([]);
  chainPtm = input<readonly ChainPairScore[]>([]);
  /** Shared selection in structure token order. */
  highlightedIndices = input<readonly number[]>([]);
  loading = input(false);
  errorMessage = input<string | null>(null);

  /** Emits the structure token indices covered by the selected rows and columns. */
  selectionChange = output<number[]>();

  private readonly document = inject(DOCUMENT);

  private static instanceCount = 0;
  private readonly uid = `pae-matrix-${++PaeMatrixComponent.instanceCount}`;
  readonly modeGroup = `${this.uid}-mode`;
  readonly instructionsId = `${this.uid}-instructions`;

  private readonly canvasRef =
    viewChild<ElementRef<HTMLCanvasElement>>("heatmap");
  private readonly surfaceRef = viewChild<ElementRef<HTMLElement>>("surface");
  private readonly tooltipRef =
    viewChild<ElementRef<HTMLElement>>("tooltipPanel");
  private readonly wrapperRef = viewChild<ElementRef<HTMLElement>>("wrapper");

  /** Keyboard cursor cell, also updated when a pointer selection starts. */
  readonly cursor = signal<MatrixCell | null>(null);
  /** Show the cursor and score readout while navigating by keyboard. */
  private readonly keyboardReadout = signal(false);
  readonly tooltip = signal<{
    row: number;
    col: number;
    x: number;
    y: number;
  } | null>(null);

  /** Zero until the container is measured, so the first paint can never be wider
   *  than the space available. */
  private readonly plotSide = signal(0);
  private readonly drag = signal<{
    pointerId: number;
    anchor: MatrixCell;
    shift: boolean;
    preview: PaeRegion | null;
  } | null>(null);
  /**
   * Fixed corner a Shift+Arrow selection grows from. Held separately because the
   * region's corners are sorted, so an anchor derived from them would drift when
   * the selection extended up or left and could never collapse back.
   */
  private keyAnchor: MatrixCell | null = null;
  private baseImage: HTMLCanvasElement | null = null;
  private baseImageFor: PaeMatrix | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private observedWrapper: HTMLElement | null = null;
  private frame: number | null = null;

  readonly size = computed(() => this.matrix()?.size ?? 0);

  private readonly tokenOrder = computed(() => {
    const matrix = this.matrix();
    const residues = this.residues();
    if (!matrix || !matrix.size || residues.length !== matrix.size) return null;
    if (!matrix.chainSegments) {
      // Preserve the report's legacy alphabetical chain order for headerless PAE.
      return residues
        .map((_, index) => index)
        .sort((a, b) => residues[a].chain.localeCompare(residues[b].chain));
    }

    const byChain = new Map<string, number[]>();
    residues.forEach(({ chain }, index) => {
      const positions = byChain.get(chain);
      if (positions) positions.push(index);
      else byChain.set(chain, [index]);
    });
    const order: number[] = [];
    for (const { chain, start, end } of matrix.chainSegments) {
      const positions = byChain.get(chain);
      if (positions?.length !== end - start + 1) return null;
      order.push(...positions);
      byChain.delete(chain);
    }
    return order;
  });
  private readonly matrixResidues = computed(() => {
    const residues = this.residues();
    return this.tokenOrder()?.map((index) => residues[index]) ?? [];
  });

  readonly chainSegments = computed<ChainSegment[]>(
    () =>
      this.matrix()?.chainSegments ?? buildChainSegments(this.matrixResidues())
  );

  /**
   * Exact, not at-least: a spare residue offsets every index past it, so
   * selections would silently point at the wrong structure residue.
   */
  readonly interactive = computed(() => this.tokenOrder() !== null);

  readonly availableModes = computed(() => {
    const modes: MatrixMode[] = ["PAE"];
    if (this.interactive()) {
      if (this.chainIptm().length) modes.push("ipTM");
      if (this.chainIpsae().length) modes.push("ipSAE");
    }
    return modes;
  });
  private readonly requestedMode = signal<MatrixMode>("PAE");
  readonly mode = computed(() => {
    const requested = this.requestedMode();
    return this.availableModes().includes(requested) ? requested : "PAE";
  });
  readonly scoreMode = computed(() => this.mode() !== "PAE");
  private readonly iptmByPair = computed(() =>
    this.pairValues(this.chainIptm())
  );
  private readonly ipsaeByPair = computed(() =>
    this.pairValues(this.chainIpsae())
  );
  private readonly ptmByPair = computed(() => this.pairValues(this.chainPtm()));
  private readonly segmentIndex = computed(() =>
    this.chainSegments().flatMap((segment, index) =>
      Array<number>(segment.end - segment.start + 1).fill(index)
    )
  );

  readonly countMismatch = computed(() => {
    const residueCount = this.residues().length;
    return residueCount > 0 && this.size() > 0 && !this.interactive();
  });

  readonly numberByResidue = computed(
    () =>
      this.chainSegments().length === 1 &&
      this.interactive() &&
      this.matrixResidues().every((residue) => !residue.atom)
  );

  readonly axisTicks = computed<{ index: number; label: string }[]>(() => {
    const size = this.size();
    if (size === 0) return [];

    const step = tickStep(size);
    const byResidue = this.numberByResidue();
    const residues = this.matrixResidues();
    const ticks: { index: number; label: string }[] = [];

    if (byResidue) {
      for (let index = 0; index < size; index++) {
        const seq = residues[index].seq;
        if (seq % step === 0) ticks.push({ index, label: String(seq) });
      }
    } else {
      for (let index = step - 1; index < size; index += step) {
        ticks.push({ index, label: String(index + 1) });
      }
    }

    if (ticks[0] && ticks[0].index >= step / 2) {
      ticks.unshift({
        index: 0,
        label: byResidue ? String(residues[0].seq) : "1",
      });
    }
    return ticks;
  });

  private readonly residueLookup = computed(() =>
    buildResidueLookup(this.matrixResidues())
  );
  readonly highlightSet = computed(
    () => {
      const selection = new Set(this.highlightedIndices());
      const tokens = new Set<number>();
      this.tokenOrder()?.forEach((index, token) => {
        if (selection.has(index)) tokens.add(token);
      });
      return tokens;
    },
    { equal: sameSet }
  );

  readonly highlightBands = computed(() => selectionBands(this.highlightSet()));

  // Other views share residue indices. Only PAE knows the original two-dimensional boxes.
  private readonly localBoxes = linkedSignal<
    ReadonlySet<number>,
    { indices: ReadonlySet<number>; boxes: PaeRegion[] } | null
  >({
    source: this.highlightSet,
    computation: (indices, previous) => {
      const local = previous?.value;
      return local && sameSet(indices, local.indices) ? local : null;
    },
  });
  private readonly committedBoxes = computed(
    () => this.localBoxes()?.boxes ?? this.highlightBands().map(diagonalBox)
  );

  private readonly residueBoxes = computed(() => {
    if (!this.interactive()) return [];
    const drag = this.drag();
    return drag?.preview
      ? this.selectionFor(drag.preview, drag.shift).boxes
      : this.committedBoxes();
  });

  readonly selectionBoxes = computed(() => {
    const boxes = this.residueBoxes();
    if (!this.scoreMode()) return boxes;
    // Only outline whole chain pairs on a chainwise score plot.
    const chains = this.chainSegments();
    const chainAt = this.segmentIndex();
    return boxes.filter(
      ({ rowStart, rowEnd, colStart, colEnd }) =>
        chains[chainAt[rowStart]]?.start === rowStart &&
        chains[chainAt[rowEnd]]?.end === rowEnd &&
        chains[chainAt[colStart]]?.start === colStart &&
        chains[chainAt[colEnd]]?.end === colEnd
    );
  });

  readonly activeTooltip = computed(() => {
    const pointer = this.tooltip();
    const cursor = this.cursor();
    if (pointer || !cursor || !this.keyboardReadout() || !this.scoreMode()) {
      return pointer;
    }
    const offsets = this.plotOffsets();
    const box = this.fullRegion(cursor);
    const { left, top } = this.padding();
    return {
      ...cursor,
      x: left + (offsets[box.colStart] + offsets[box.colEnd + 1]) / 2,
      y: top + (offsets[box.rowStart] + offsets[box.rowEnd + 1]) / 2,
    };
  });
  readonly tooltipValue = computed(() => {
    const tooltip = this.activeTooltip();
    return tooltip ? this.valueAt(tooltip.row, tooltip.col) : null;
  });
  readonly tooltipScore = computed(() => {
    const tooltip = this.activeTooltip();
    return tooltip ? this.scoreReadout(tooltip) : null;
  });
  readonly hoverableTooltip = computed(
    () => this.scoreMode() && !this.drag() && this.tooltip() !== null
  );

  /**
   * Anchor one clear button to the rightmost outlined box.
   * Hide it while dragging and for single-cell selections, where it would cover the cell.
   */
  readonly selectionHandle = computed(() => {
    const boxes = this.selectionBoxes();
    const side = this.plotSide();
    if (this.drag() || side <= 0 || !boxes.length) return null;
    const region = boxes.reduce((rightmost, box) =>
      box.colEnd > rightmost.colEnd ||
      (box.colEnd === rightmost.colEnd && box.rowStart < rightmost.rowStart)
        ? box
        : rightmost
    );
    if (
      boxes.length === 1 &&
      !this.scoreMode() &&
      region.rowStart === region.rowEnd &&
      region.colStart === region.colEnd
    ) {
      return null;
    }

    const padding = this.padding();
    const offsets = this.plotOffsets();
    const inset = 13;
    return {
      x: clamp(
        padding.left + offsets[region.colEnd + 1],
        padding.left + inset,
        padding.left + side - inset
      ),
      y: clamp(
        padding.top + offsets[region.rowStart],
        padding.top + inset,
        padding.top + side - inset
      ),
    };
  });

  /** Keeps the tooltip inside the plot by flipping it across the pointer. */
  readonly tooltipPlacement = computed(() => {
    const tooltip = this.activeTooltip();
    if (!tooltip) return null;
    const side = this.plotSide();
    const padding = this.padding();
    const right = padding.left + side;
    const flipX = tooltip.x > right / 2;
    const flipY = tooltip.y > padding.top + side * 0.8;
    const x = tooltip.x + (flipX ? -12 : 14);
    return {
      x,
      y: tooltip.y + (flipY ? -12 : 14),
      width: Math.min(190, flipX ? x : right - x),
      transform: `translate(${flipX ? "-100%" : "0"}, ${
        flipY ? "-100%" : "0"
      })`,
    };
  });

  readonly surfaceLabel = computed(() => {
    const stats = this.matrix();
    if (!stats || !stats.size) return "Predicted aligned error matrix";
    const size = stats.size;
    if (this.scoreMode()) {
      return `Chainwise ${this.mode()} over the predicted aligned error matrix, with pTM on the diagonal.`;
    }
    return (
      `Predicted aligned error matrix, ${size} by ${size} positions. ` +
      `Values range from ${stats.min.toFixed(2)} to ${stats.max.toFixed(
        2
      )} angstroms, ` +
      `mean ${stats.mean.toFixed(2)}. Lower is more confident.`
    );
  });

  readonly announcement = computed(() => {
    const cursor = this.cursor();
    if (!cursor) return "";
    const value = this.valueAt(cursor.row, cursor.col);
    if (value === null) return "";
    const score = this.scoreReadout(cursor);
    if (score) return `${score.chains}, ${score.text}.`;
    return `Aligned ${this.residueLabel(cursor.row)}, scored ${this.residueLabel(
      cursor.col
    )}, predicted aligned error ${value.toFixed(2)} angstroms.`;
  });

  readonly legendGradient = computed(() => {
    const ramp = this.scoreMode() ? SCORE_RAMP : RAMP;
    return `linear-gradient(to right, ${ramp.join(", ")})`;
  });
  readonly legendTicks = computed(() =>
    this.scoreMode() ? [0, 0.25, 0.5, 0.75, 1] : [0, 5, 10, 15, 20, 25, 30]
  );

  constructor() {
    effect(() => {
      this.matrix();
      untracked(() => {
        this.setMode("PAE");
        this.localBoxes.set(null);
        this.cursor.set(null);
      });
    });

    // The wrapper only exists once a matrix is present, so observe it when it
    // appears rather than once at startup.
    effect(() => {
      const wrapper = this.wrapperRef()?.nativeElement;
      untracked(() => this.observeResize(wrapper));
    });

    effect(() => {
      this.matrix();
      this.residues();
      this.chainColors();
      this.mode();
      this.iptmByPair();
      this.ipsaeByPair();
      this.ptmByPair();
      this.highlightSet();
      this.selectionBoxes();
      this.cursor();
      this.keyboardReadout();
      this.plotSide();
      this.canvasRef();
      this.scheduleDraw();
    });

    // A selection made elsewhere supersedes an unfinished drag and local boxes.
    // The report can also echo the selection we just emitted.
    effect(() => {
      this.highlightSet();
      untracked(() => {
        if (this.localBoxes()) return;
        this.onPointerCancel();
        this.keyAnchor = null;
      });
    });

    // A pointer interaction can leave keyboard focus outside the plot.
    effect((onCleanup) => {
      const clear = (event: KeyboardEvent) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          isTyping(event.target)
        )
          return;
        // The plot already handles Escape when it has focus.
        if (event.target === this.surfaceRef()?.nativeElement) return;
        this.tooltip.set(null);
        if (
          this.selectionBoxes().length ||
          this.drag() ||
          this.highlightSet().size
        ) {
          this.clearSelection();
        }
      };

      this.document.addEventListener("keydown", clear);
      onCleanup(() => this.document.removeEventListener("keydown", clear));
    });
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    if (this.frame !== null) cancelAnimationFrame(this.frame);
  }

  setMode(mode: MatrixMode): void {
    this.onPointerCancel();
    this.requestedMode.set(mode);
    this.tooltip.set(null);
    this.keyAnchor = null;
  }

  // ── Pointer interaction ───────────────────────────────────────────────────

  onPointerDown(event: PointerEvent): void {
    if (!this.interactive() || event.button !== 0 || this.drag()) return;
    const surface = this.surfaceRef()?.nativeElement;
    if (!surface) return;
    const { left, top } = surface.getBoundingClientRect();
    const cell = this.cellAt(event.clientX - left, event.clientY - top);
    if (!cell) return;

    surface.setPointerCapture?.(event.pointerId);
    event.preventDefault();
    this.keyboardReadout.set(false);
    this.drag.set({
      pointerId: event.pointerId,
      anchor: cell,
      shift: event.shiftKey,
      preview: null,
    });
    this.cursor.set(cell);
  }

  onPointerMove(event: PointerEvent): void {
    if (!this.interactive()) return;
    const drag = this.drag();
    if (drag && drag.pointerId !== event.pointerId) return;
    const cell = this.cellAt(event.offsetX, event.offsetY);
    if (!cell) {
      this.tooltip.set(null);
      return;
    }

    this.keyboardReadout.set(false);
    const previous = this.tooltip();
    const segments = this.segmentIndex();
    if (
      this.hoverableTooltip() &&
      previous &&
      segments[cell.row] === segments[previous.row] &&
      segments[cell.col] === segments[previous.col]
    ) {
      // Keep a box's tooltip still so the pointer can move over its contents.
      this.tooltip.set({ ...previous, ...cell });
    } else {
      const { left, top, side } = this.plotRect();
      this.tooltip.set({
        ...cell,
        x: left + clamp(event.offsetX, 0, side),
        y: top + clamp(event.offsetY, 0, side),
      });
    }

    if (!drag) return;

    const cursor = this.cursor();
    if (drag.preview && cursor?.row === cell.row && cursor.col === cell.col)
      return;
    this.cursor.set(cell);
    this.drag.set({ ...drag, preview: this.regionBetween(drag.anchor, cell) });
  }

  onPointerUp(event: PointerEvent): void {
    const drag = this.drag();
    if (!drag || drag.pointerId !== event.pointerId) return;
    const cell = this.cellAt(event.offsetX, event.offsetY) ?? drag.anchor;
    this.drag.set(null);

    this.cursor.set(cell);
    this.keyAnchor = drag.anchor;
    this.emitRegionSelection(this.regionBetween(drag.anchor, cell), drag.shift);
  }

  onPointerCancel(event?: PointerEvent): void {
    const drag = this.drag();
    if (!drag || (event && drag.pointerId !== event.pointerId)) return;
    this.drag.set(null);
    this.tooltip.set(null);
  }

  onPointerLeave(event: PointerEvent): void {
    const next = event.relatedTarget;
    if (
      next instanceof Node &&
      (this.surfaceRef()?.nativeElement.contains(next) ||
        this.tooltipRef()?.nativeElement.contains(next))
    ) {
      return;
    }
    this.tooltip.set(null);
  }

  // ── Keyboard interaction ──────────────────────────────────────────────────

  onKeyDown(event: KeyboardEvent): void {
    if (!this.interactive()) return;

    if (event.key === "Escape") {
      event.preventDefault();
      this.clearSelection();
      return;
    }

    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const cursor = this.cursor();
      if (!cursor) return;
      this.tooltip.set(null);
      this.keyboardReadout.set(true);
      this.keyAnchor = cursor;
      this.emitRegionSelection(this.fullRegion(cursor), event.shiftKey);
      return;
    }

    const scoreMode = this.scoreMode();
    const segments = this.chainSegments();
    const size = scoreMode ? segments.length : this.size();
    const step = this.keyStep(event.key, size);
    if (!step) return;
    event.preventDefault();
    this.tooltip.set(null);
    this.keyboardReadout.set(true);

    const cursor = this.cursor() ?? { row: 0, col: 0 };
    const indices = this.segmentIndex();
    const row = clamp(
      (scoreMode ? indices[cursor.row] : cursor.row) + step.row,
      0,
      size - 1
    );
    const col = clamp(
      (scoreMode ? indices[cursor.col] : cursor.col) + step.col,
      0,
      size - 1
    );
    const next = {
      row: scoreMode ? segments[row].start : row,
      col: scoreMode ? segments[col].start : col,
    };
    this.cursor.set(next);

    if (!event.shiftKey) {
      // Moving without extending re-anchors the next Shift+Arrow here.
      this.keyAnchor = null;
      return;
    }

    const anchor = this.keyAnchor ?? cursor;
    this.keyAnchor = anchor;
    this.emitRegionSelection(this.regionBetween(anchor, next));
  }

  onFocus(): void {
    this.keyboardReadout.set(true);
    if (this.interactive() && !this.cursor()) {
      this.cursor.set({ row: 0, col: 0 });
    }
  }

  onBlur(): void {
    this.keyboardReadout.set(false);
    this.tooltip.set(null);
  }

  clearSelection(restoreFocus = false): void {
    this.onPointerCancel();
    this.keyAnchor = null;
    this.localBoxes.set(null);
    this.selectionChange.emit([]);
    if (restoreFocus) this.surfaceRef()?.nativeElement.focus();
    this.keyboardReadout.set(false);
    this.tooltip.set(null);
  }

  // ── Labels ────────────────────────────────────────────────────────────────

  residueLabel(index: number): string {
    const residue = this.matrixResidues()[index];
    if (!residue) return `Token ${index + 1}`;
    if (!residue.atom) return `${residue.chain}${residue.seq}`;
    // The TSV does not identify which ligand atom contributed each PAE token.
    const name = residue.name ? ` ${residue.name}` : "";
    return `${residue.chain}:${residue.seq}${name} (token ${index + 1})`;
  }

  valueAt(row: number, col: number): number | null {
    const matrix = this.matrix();
    if (!matrix) return null;
    if (row < 0 || col < 0 || row >= matrix.size || col >= matrix.size) {
      return null;
    }
    return matrix.values[row * matrix.size + col];
  }

  private pairValues(scores: readonly ChainPairScore[]): Map<string, number> {
    return new Map(scores.map(({ pair, value }) => [pair, value]));
  }

  private scoreValue(rowChain: string, colChain: string): number | undefined {
    const pair = `${rowChain}:${colChain}`;
    if (rowChain === colChain) {
      return this.ptmByPair().get(pair) ?? this.iptmByPair().get(pair);
    }
    const scores =
      this.mode() === "ipTM" ? this.iptmByPair() : this.ipsaeByPair();
    return scores.get(pair);
  }

  private scoreReadout(cell: MatrixCell) {
    if (!this.scoreMode()) return null;
    const residues = this.matrixResidues();
    const row = residues[cell.row]?.chain;
    const col = residues[cell.col]?.chain;
    if (row === undefined || col === undefined) return null;
    const metric = row === col ? "pTM" : this.mode();
    const score = this.scoreValue(row, col);
    return {
      chains:
        row === col ? `Chain ${row}` : `Row chain ${row}, column chain ${col}`,
      text: `${metric} ${score === undefined ? "unavailable" : score.toFixed(4)}`,
    };
  }

  // ── Selection plumbing ────────────────────────────────────────────────────

  private fullRegion(cell: MatrixCell): PaeRegion {
    if (this.scoreMode()) {
      const segments = this.chainSegments();
      const indices = this.segmentIndex();
      const row = segments[indices[clamp(cell.row, 0, indices.length - 1)]];
      const col = segments[indices[clamp(cell.col, 0, indices.length - 1)]];
      return {
        rowStart: row.start,
        rowEnd: row.end,
        colStart: col.start,
        colEnd: col.end,
      };
    }
    const atomSpan = (index: number) => {
      const residue = this.matrixResidues()[index];
      return residue?.atom
        ? this.residueLookup().get(formatResidueToken(residue))
        : undefined;
    };
    const row = atomSpan(cell.row);
    const col = atomSpan(cell.col);
    return {
      rowStart: row?.[0] ?? cell.row,
      rowEnd: row?.[row.length - 1] ?? cell.row,
      colStart: col?.[0] ?? cell.col,
      colEnd: col?.[col.length - 1] ?? cell.col,
    };
  }

  private regionBetween(anchor: MatrixCell, cell: MatrixCell): PaeRegion {
    const first = this.fullRegion(anchor);
    const last = this.fullRegion(cell);
    return {
      rowStart: Math.min(first.rowStart, last.rowStart),
      rowEnd: Math.max(first.rowEnd, last.rowEnd),
      colStart: Math.min(first.colStart, last.colStart),
      colEnd: Math.max(first.colEnd, last.colEnd),
    };
  }

  private regionIndices(region: PaeRegion): Set<number> {
    const indices = new Set<number>();
    for (let row = region.rowStart; row <= region.rowEnd; row++) {
      indices.add(row);
    }
    for (let col = region.colStart; col <= region.colEnd; col++) {
      indices.add(col);
    }
    return indices;
  }

  private selectionFor(region: PaeRegion, shift: boolean) {
    const current = this.localBoxes()?.indices ?? this.highlightSet();
    const next = updateResidueSelection(
      [...current],
      [...this.regionIndices(region)],
      shift
    );
    const indices = new Set(next);
    let boxes = [region];
    if (shift) {
      const previous = this.committedBoxes();
      if (indices.size > current.size) {
        boxes = [...previous, region];
      } else {
        // Keep intact boxes. Show any surviving residues from a cut box as ranges.
        const remaining = new Set(
          next.filter((index) => index >= 0 && index < this.size())
        );
        boxes = previous.filter((box) => {
          const tokens = this.regionIndices(box);
          if ([...tokens].some((token) => !indices.has(token))) return false;
          for (const token of tokens) remaining.delete(token);
          return true;
        });
        boxes.push(...selectionBands(remaining).map(diagonalBox));
      }
    }
    return { indices, boxes };
  }

  private emitRegionSelection(region: PaeRegion, shift = false): void {
    const order = this.tokenOrder();
    if (!order) return;
    const selection = this.selectionFor(region, shift);
    this.localBoxes.set(selection);
    this.selectionChange.emit(
      [...selection.indices]
        .filter((token) => token >= 0 && token < order.length)
        .map((token) => order[token])
        .sort((a, b) => a - b)
    );
  }

  private keyStep(
    key: string,
    size: number
  ): { row: number; col: number } | null {
    const page = Math.max(1, Math.round(size / 10));
    switch (key) {
      case "ArrowUp":
        return { row: -1, col: 0 };
      case "ArrowDown":
        return { row: 1, col: 0 };
      case "ArrowLeft":
        return { row: 0, col: -1 };
      case "ArrowRight":
        return { row: 0, col: 1 };
      case "PageUp":
        return { row: -page, col: 0 };
      case "PageDown":
        return { row: page, col: 0 };
      case "Home":
        return { row: -size, col: -size };
      case "End":
        return { row: size, col: size };
      default:
        return null;
    }
  }

  // ── Geometry ──────────────────────────────────────────────────────────────

  /** Axis gutters include room for the chain bands. */
  readonly padding = computed(() => ({
    left: 60 + CHAIN_BAND,
    top: 6 + CHAIN_BAND,
    right: 0,
    bottom: 48,
  }));

  /** Position of the interactive surface, so it covers the plot and nothing else. */
  readonly plotRect = computed(() => {
    const padding = this.padding();
    const side = this.plotSide();
    return { left: padding.left, top: padding.top, side };
  });

  private readonly plotOffsets = computed(() => {
    const size = this.size();
    const side = this.plotSide();
    if (!size) return [0];

    if (this.scoreMode()) {
      const segments = this.chainSegments();
      const minWidth = Math.min(CHAIN_BAND, side / (2 * segments.length));
      const tokenWidth = side / size;
      if (
        segments.some(
          ({ start, end }) => (end - start + 1) * tokenWidth < minWidth
        )
      ) {
        // Keep short chains, including ions, reachable by pointer in score views.
        const offsets = new Array<number>(size + 1);
        const remaining = side - minWidth * segments.length;
        let offset = 0;
        for (const { start, end } of segments) {
          const length = end - start + 1;
          const width = remaining / size + minWidth / length;
          for (let index = start; index <= end; index++) {
            offsets[index] = offset + (index - start) * width;
          }
          offset += length * width;
        }
        offsets[size] = side;
        return offsets;
      }
    }
    return Array.from(
      { length: size + 1 },
      (_, index) => (index / size) * side
    );
  });

  /** Cell at plot-relative coordinates, clamped while dragging off the edge. */
  private cellAt(x: number, y: number): MatrixCell | null {
    const size = this.size();
    const side = this.plotSide();
    if (size === 0 || side <= 0) return null;

    const inside = x >= 0 && y >= 0 && x < side && y < side;
    if (!inside && !this.drag()) return null;

    const offsets = this.plotOffsets();
    return {
      row: tokenAtOffset(offsets, y),
      col: tokenAtOffset(offsets, x),
    };
  }

  private observeResize(wrapper: HTMLElement | undefined): void {
    if (wrapper === this.observedWrapper) return;

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.observedWrapper = wrapper ?? null;
    if (!wrapper || typeof ResizeObserver === "undefined") return;

    this.resizeObserver = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      // Not laid out yet; keep what we have rather than collapsing the plot.
      if (width <= 0) return;

      const padding = this.padding();
      // One pixel of slack, or sub-pixel widths round the canvas past its column.
      const side = clamp(
        Math.floor(width - padding.left - padding.right - 1),
        1,
        MAX_PLOT_SIDE
      );
      if (side !== this.plotSide()) this.plotSide.set(side);
      else this.scheduleDraw();
    });
    this.resizeObserver.observe(wrapper);
  }

  // ── Rendering ─────────────────────────────────────────────────────────────

  private scheduleDraw(): void {
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.draw();
    });
  }

  private draw(): void {
    const canvas = this.canvasRef()?.nativeElement;
    const matrix = this.matrix();
    if (!canvas || !matrix) return;

    const padding = this.padding();
    const side = this.plotSide();
    if (side <= 0) return;
    const cssWidth = padding.left + side + padding.right;
    const cssHeight = padding.top + side + padding.bottom;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.round(cssWidth * ratio);
    canvas.height = Math.round(cssHeight * ratio);
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    const { left, top } = padding;
    if (this.scoreMode()) {
      this.drawScoreBlocks(ctx, left, top, side);
    } else {
      const base = this.ensureBaseImage(matrix);
      ctx.imageSmoothingEnabled = matrix.size > side;
      ctx.drawImage(base, left, top, side, side);
    }

    this.drawChainSeparators(ctx, left, top, side);
    this.drawChainLabels(ctx, left, top);
    this.drawAxes(ctx, padding, side, matrix.size);
    this.drawSelection(ctx, left, top, side);
  }

  /** Rasterise the matrix once per dataset at one pixel per cell. */
  private ensureBaseImage(matrix: PaeMatrix): HTMLCanvasElement {
    if (this.baseImage && this.baseImageFor === matrix) return this.baseImage;

    const canvas = document.createElement("canvas");
    canvas.width = matrix.size;
    canvas.height = matrix.size;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const image = ctx.createImageData(matrix.size, matrix.size);
      for (let i = 0; i < matrix.values.length; i++) {
        const t = clamp(matrix.values[i] / PAE_DOMAIN_MAX, 0, 1);
        const stop = (Math.round(t * 255) | 0) * 3;
        const offset = i * 4;
        image.data[offset] = PAE_LUT[stop];
        image.data[offset + 1] = PAE_LUT[stop + 1];
        image.data[offset + 2] = PAE_LUT[stop + 2];
        image.data[offset + 3] = 255;
      }
      ctx.putImageData(image, 0, 0);
    }

    this.baseImage = canvas;
    this.baseImageFor = matrix;
    return canvas;
  }

  private drawScoreBlocks(
    ctx: CanvasRenderingContext2D,
    left: number,
    top: number,
    side: number
  ): void {
    const offsets = this.plotOffsets();
    const segments = this.chainSegments();
    const boxes = this.residueBoxes();
    const selectedColumns = new Set(
      segments.filter(({ start, end }) =>
        boxes.some((box) => box.colStart <= start && box.colEnd >= end)
      )
    );
    const [inkR, inkG, inkB] = hexToRgb(SELECTION_INK);
    const missingColor = "#f9fafb";
    const missingRgb = hexToRgb(missingColor);
    ctx.save();
    ctx.fillStyle = missingColor;
    ctx.fillRect(left, top, side, side);
    ctx.font = AXIS_TITLE_FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    for (const row of segments) {
      const y = top + offsets[row.start];
      const height = offsets[row.end + 1] - offsets[row.start];
      const selectedRow = boxes.some(
        (box) => box.rowStart <= row.start && box.rowEnd >= row.end
      );
      for (const col of segments) {
        const value = this.scoreValue(row.chain, col.chain);
        const tint =
          (selectedRow ? SELECTION_OPACITY : 0) +
          (selectedColumns.has(col) ? SELECTION_OPACITY : 0);
        if (value === undefined && !tint) continue;

        const x = left + offsets[col.start];
        const width = offsets[col.end + 1] - offsets[col.start];
        const index = Math.round(clamp(value ?? 0, 0, 1) * 255) * 3;
        const [red, green, blue] =
          value === undefined
            ? missingRgb
            : [SCORE_LUT[index], SCORE_LUT[index + 1], SCORE_LUT[index + 2]];
        // Tint the background before choosing the label's contrast color.
        const r = Math.round(red + (inkR - red) * tint);
        const g = Math.round(green + (inkG - green) * tint);
        const b = Math.round(blue + (inkB - blue) * tint);
        ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
        ctx.fillRect(x, y, width, height);

        if (value === undefined) continue;
        const text = value.toFixed(4);
        if (height < 16 || ctx.measureText(text).width + 8 > width) continue;
        ctx.fillStyle = contrastInk(Color.fromRgb(r, g, b));
        ctx.fillText(text, x + width / 2, y + height / 2);
      }
    }
    ctx.restore();
  }

  private drawChainSeparators(
    ctx: CanvasRenderingContext2D,
    left: number,
    top: number,
    side: number
  ): void {
    const segments = this.chainSegments();
    if (!this.interactive() || segments.length < 2) return;

    const offsets = this.plotOffsets();
    ctx.save();
    ctx.strokeStyle = CHAIN_BOUNDARY_INK;
    ctx.lineWidth = 1;
    for (const segment of segments.slice(1)) {
      const offset = Math.round(offsets[segment.start]) + 0.5;
      ctx.beginPath();
      ctx.moveTo(left + offset, top);
      ctx.lineTo(left + offset, top + side);
      ctx.moveTo(left, top + offset);
      ctx.lineTo(left + side, top + offset);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawChainLabels(
    ctx: CanvasRenderingContext2D,
    left: number,
    top: number
  ): void {
    if (!this.interactive()) return;
    const offsets = this.plotOffsets();
    const colors = this.chainColors();
    ctx.save();
    ctx.font = AXIS_TITLE_FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const { chain, start, end } of this.chainSegments()) {
      const color = colors.get(chain) ?? "#e5e7eb";
      const offset = offsets[start];
      const width = offsets[end + 1] - offset;
      ctx.fillStyle = color;
      ctx.fillRect(left + offset, top - CHAIN_BAND, width, CHAIN_BAND);
      ctx.fillRect(left - CHAIN_BAND, top + offset, CHAIN_BAND, width);

      if (ctx.measureText(chain).width + 4 > width) continue;
      const center = offset + width / 2;
      ctx.fillStyle = contrastInk(Color.fromHexStyle(color));
      ctx.fillText(chain, left + center, top - CHAIN_BAND / 2);
      ctx.save();
      ctx.translate(left - CHAIN_BAND / 2, top + center);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(chain, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  private drawSelection(
    ctx: CanvasRenderingContext2D,
    left: number,
    top: number,
    side: number
  ): void {
    const boxes = this.selectionBoxes();
    const offsets = this.plotOffsets();
    ctx.save();
    if (boxes.length && !this.scoreMode()) {
      ctx.fillStyle = SELECTION_INK;
      ctx.globalAlpha = SELECTION_OPACITY;
      // Fill each axis once so overlapping boxes do not darken a shared band.
      ctx.beginPath();
      for (const { rowStart, rowEnd } of boxes) {
        ctx.rect(
          left,
          top + offsets[rowStart],
          side,
          offsets[rowEnd + 1] - offsets[rowStart]
        );
      }
      ctx.fill();
      ctx.beginPath();
      for (const { colStart, colEnd } of boxes) {
        ctx.rect(
          left + offsets[colStart],
          top,
          offsets[colEnd + 1] - offsets[colStart],
          side
        );
      }
      ctx.fill();
    }

    ctx.globalAlpha = 1;
    ctx.strokeStyle = SELECTION_INK;
    ctx.lineWidth = SELECTION_LINE;
    const cursor = this.cursor();
    const outlines =
      cursor && this.keyboardReadout()
        ? [...boxes, this.fullRegion(cursor)]
        : boxes;
    for (const box of outlines) {
      const x = offsets[box.colStart];
      const y = offsets[box.rowStart];
      ctx.strokeRect(
        left + x + SELECTION_LINE / 2,
        top + y + SELECTION_LINE / 2,
        Math.max(offsets[box.colEnd + 1] - x - SELECTION_LINE, 1),
        Math.max(offsets[box.rowEnd + 1] - y - SELECTION_LINE, 1)
      );
    }
    ctx.restore();
  }

  private drawAxes(
    ctx: CanvasRenderingContext2D,
    padding: { left: number; top: number; right: number; bottom: number },
    side: number,
    size: number
  ): void {
    const { left, top } = padding;

    ctx.save();
    ctx.strokeStyle = GRID_INK;
    ctx.lineWidth = 1;
    ctx.strokeRect(left + 0.5, top + 0.5, side - 1, side - 1);

    ctx.fillStyle = MUTED_INK;
    ctx.font = AXIS_TICK_FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";

    const yAxis = left - (this.interactive() ? CHAIN_BAND : 0);
    const ticks = this.scoreMode() ? [] : this.axisTicks();
    for (const { index, label } of ticks) {
      const offset = ((index + 0.5) / size) * side;

      ctx.beginPath();
      ctx.moveTo(left + offset, top + side);
      ctx.lineTo(left + offset, top + side + AXIS_TICK_LENGTH);
      ctx.stroke();
      drawXTickLabel(ctx, label, left + offset, top + side + AXIS_LABEL_GAP, {
        left,
        width: side,
      });

      ctx.beginPath();
      ctx.moveTo(yAxis, top + offset);
      ctx.lineTo(yAxis - AXIS_TICK_LENGTH, top + offset);
      ctx.stroke();
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(label, yAxis - AXIS_LABEL_GAP, top + offset);
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
    }

    const text = this.numberByResidue() ? "residue" : "position";
    ctx.fillStyle = AXIS_INK;
    ctx.font = AXIS_TITLE_FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(
      this.scoreMode() ? "Column chain" : `Scored ${text}`,
      left + side / 2,
      top + side + padding.bottom - AXIS_TITLE_GAP
    );

    ctx.save();
    ctx.translate(AXIS_TITLE_INSET, top + side / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(this.scoreMode() ? "Row chain" : `Aligned ${text}`, 0, 0);
    ctx.restore();

    ctx.restore();
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function tokenAtOffset(offsets: readonly number[], offset: number): number {
  let start = 0;
  let end = offsets.length - 2;
  while (start < end) {
    const mid = Math.ceil((start + end) / 2);
    if (offsets[mid] <= offset) start = mid;
    else end = mid - 1;
  }
  return start;
}

/** Escape belongs to whatever the reader is editing, not to the plot. */
function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  if (element.tagName === "INPUT") {
    return (element as HTMLInputElement).type !== "radio";
  }
  return (
    element.isContentEditable ||
    ["TEXTAREA", "SELECT"].includes(element.tagName)
  );
}

function sameSet(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  if (a.size !== b.size) return false;
  for (const value of a) {
    if (!b.has(value)) return false;
  }
  return true;
}

/**
 * Centred on its tick, except the last label, which is right-aligned to avoid overflow.
 */
function drawXTickLabel(
  ctx: CanvasRenderingContext2D,
  label: string,
  x: number,
  y: number,
  plot: { left: number; width: number }
): void {
  const right = plot.left + plot.width;
  const overflows = x + ctx.measureText(label).width / 2 > right;

  ctx.textAlign = overflows ? "right" : "center";
  ctx.fillText(label, overflows ? right : x, y);
  ctx.textAlign = "center";
}

function tickStep(size: number): number {
  const target = Math.max(1, Math.floor(size / 8));
  return TICK_STEPS.find((step) => step >= target) ?? size;
}

function buildColourLut(ramp: readonly string[]): Uint8Array {
  const anchors = ramp.map(hexToRgb);
  const lut = new Uint8Array(256 * 3);
  const spans = anchors.length - 1;

  for (let i = 0; i < 256; i++) {
    const position = (i / 255) * spans;
    const index = Math.min(Math.floor(position), spans - 1);
    const t = position - index;
    const from = anchors[index];
    const to = anchors[index + 1];
    lut[i * 3] = Math.round(from[0] + (to[0] - from[0]) * t);
    lut[i * 3 + 1] = Math.round(from[1] + (to[1] - from[1]) * t);
    lut[i * 3 + 2] = Math.round(from[2] + (to[2] - from[2]) * t);
  }

  return lut;
}
