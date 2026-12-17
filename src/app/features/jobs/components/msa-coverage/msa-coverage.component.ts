import {
  Component,
  ElementRef,
  OnDestroy,
  computed,
  effect,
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
import { LoadingComponent } from "../../../../components/loading/loading.component";
import { ResidueRangeDirective } from "../../shared/residue-range.directive";
import {
  type ChainBand,
  hexToRgb,
  SELECTION_INK,
  SELECTION_LINE,
  SELECTION_OPACITY,
} from "../../shared/plot-colors.utils";
import type {
  MsaCoverage,
  ResidueRef,
} from "../../shared/prediction-results.utils";

const DEPTH_INK = "#030712"; // text-gray-950
const AXIS_INK = "#101828"; // text-gray-900
const MUTED_INK = "#4a5565"; // text-gray-600
const GRID_INK = "#d1d5dc"; // border-gray-300
const AXIS_TICK_FONT = '12px system-ui, -apple-system, "Segoe UI", sans-serif'; // text-xs font-sans
const AXIS_TITLE_FONT =
  '500 12px system-ui, -apple-system, "Segoe UI", sans-serif'; // text-xs font-medium font-sans
const SURFACE = "#ffffff"; // bg-white

interface MsaCell {
  row: number;
  /** The card can stay under the pointer while the inspected column changes. */
  pointer?: { column: number; x: number; y: number };
}

/** Axis gutters on a 12px grid, identical to the PAE matrix. */
const PADDING = { left: 60, top: 0, right: 0, bottom: 48 };
const PLOT_HEIGHT = 336;
const MIN_PLOT_WIDTH = 144;
const MAX_PLOT_WIDTH = 840;
const TICK_STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000];

/** Axis title baseline, measured back from the outer edge of its gutter. */
const AXIS_TITLE_GAP = 8;
const AXIS_LABEL_GAP = 6;
const AXIS_TICK_LENGTH = 4;

/** Distance from the canvas edge to the rotated y-axis title. */
const AXIS_TITLE_INSET = 12;

/**
 * MSA sequence coverage: rows coloured by identity to the query, with depth
 * traced over the top. One y-axis, since both are counted in sequences.
 */
@Component({
  selector: "app-msa-coverage",
  imports: [NgIconComponent, LoadingComponent, ResidueRangeDirective],
  host: { "(document:keydown.escape)": "cell.set(null)" },
  providers: [provideIcons({ heroExclamationCircle, heroXMark })],
  templateUrl: "./msa-coverage.component.html",
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: "./msa-coverage.component.scss",
})
export class MsaCoverageComponent implements OnDestroy {
  coverage = input<MsaCoverage | null>(null);
  loading = input(false);
  errorMessage = input<string | null>(null);
  centered = input(false);
  private static instanceCount = 0;
  readonly instructionsId = `msa-coverage-${++MsaCoverageComponent.instanceCount}-instructions`;
  readonly proteinPositions = input<readonly (readonly number[])[]>([]);
  readonly chains = input<readonly ChainBand[]>([]);
  readonly columnResidues = input<readonly ResidueRef[]>([]);
  readonly cell = linkedSignal({
    source: this.coverage,
    computation: (): MsaCell | null => null,
  });
  readonly tooltipId = `${this.instructionsId}-cell`;
  readonly tooltip = computed(() => {
    const msa = this.coverage();
    const cell = this.cell();
    if (!msa || !cell || this.picker()?.drag()) return null;
    const { pointer, row } = cell;
    const column = pointer?.column ?? this.picker()?.cursor() ?? 0;
    const residue = this.linked() ? this.columnResidues()[column] : undefined;
    const identity = msa.identity[row];
    return {
      x: pointer?.x ?? (column + 0.5) / msa.length,
      y: pointer?.y ?? (row + 0.5) / msa.sequences,
      keyboard: !pointer,
      position: residue
        ? `${residue.chain}:${residue.seq} ${residue.name ?? residue.code ?? ""}`.trim()
        : `Pos ${column + 1}`,
      identity: Math.round(identity * 100),
      detail: msa.covered[row * msa.length + column]
        ? `Value ${identity.toFixed(2)} · coverage ${msa.perPosition[column]}/${msa.totalSequences}`
        : "Gap",
    };
  });
  readonly highlightedIndices = input<readonly number[]>([]);
  readonly selectionChange = output<number[]>();
  readonly linked = computed(() => {
    const msa = this.coverage();
    const columns = this.columnResidues();
    return (
      !!msa &&
      this.proteinPositions().length === msa.length &&
      columns.length === msa.length &&
      columns.every(({ code }, index) => code === msa.query[index])
    );
  });
  readonly columnAt = (event: PointerEvent): number | null => {
    if (!this.linked()) return null;
    const { left, width } = (
      event.currentTarget as HTMLElement
    ).getBoundingClientRect();
    if (!width) return null;
    return rasterIndex(
      (event.clientX - left) / width,
      width,
      this.proteinPositions().length
    );
  };

  private readonly picker = viewChild(ResidueRangeDirective);
  private readonly canvasRef = viewChild<ElementRef<HTMLCanvasElement>>("plot");
  private readonly wrapperRef = viewChild<ElementRef<HTMLElement>>("wrapper");

  private readonly plotWidth = signal(0);
  private resizeObserver: ResizeObserver | null = null;
  private observedWrapper: HTMLElement | null = null;
  private frame: number | null = null;
  private baseImage: HTMLCanvasElement | null = null;
  private baseImageFor: MsaCoverage | null = null;

  readonly identityGradient = `linear-gradient(to right, ${identityGradientStops()})`;
  readonly identityTicks = ["0.0", "0.2", "0.4", "0.6", "0.8", "1.0"];
  readonly selectionBorder = `${SELECTION_LINE}px solid ${SELECTION_INK}`;
  readonly selectionFill = `rgb(${hexToRgb(SELECTION_INK).join(" ")} / ${SELECTION_OPACITY})`;

  /** Plot area within the canvas */
  readonly plotRect = computed(() => ({
    left: PADDING.left,
    top: PADDING.top,
    width: this.plotWidth(),
    height: PLOT_HEIGHT,
  }));

  readonly selectionHandleX = computed(() => {
    const picker = this.picker();
    const { left, width } = this.plotRect();
    if (!picker || picker.drag() || !width || !this.linked()) return null;
    const last = picker.bands().at(-1);
    if (!last) return null;
    const right = ((last.end + 1) / this.proteinPositions().length) * width;
    return left + clamp(right, 13, width - 13);
  });

  readonly summary = computed(() => {
    const coverage = this.coverage();
    if (!coverage) return "";
    return (
      `Multiple sequence alignment coverage: ${coverage.totalSequences} ` +
      `sequences across ${coverage.length} residue positions.`
    );
  });

  constructor() {
    effect(() => {
      const wrapper = this.wrapperRef()?.nativeElement;
      untracked(() => this.observeResize(wrapper));
    });

    effect(() => {
      this.coverage();
      this.plotWidth();
      this.canvasRef();
      this.scheduleDraw();
    });
  }

  inspectPointer(event: PointerEvent): void {
    const msa = this.coverage();
    if (!msa?.sequences || event.buttons) {
      this.cell.set(null);
      return;
    }
    const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const x = (event.clientX - bounds.left) / bounds.width;
    const y = (event.clientY - bounds.top) / bounds.height;
    if (x < 0 || x >= 1 || y < 0 || y >= 1) {
      this.cell.set(null);
      return;
    }
    const column = rasterIndex(x, bounds.width, msa.length);
    const row = rasterIndex(y, bounds.height, msa.sequences);
    const anchor =
      event.target instanceof Element &&
      event.target.closest('[role="tooltip"]')
        ? this.cell()?.pointer
        : undefined;
    this.cell.set({
      row,
      pointer: { column, x: anchor?.x ?? x, y: anchor?.y ?? y },
    });
  }

  inspectKeyboard(event?: KeyboardEvent): void {
    const msa = this.coverage();
    if (!msa?.sequences) return;
    if (event?.key === "Escape") {
      this.cell.set(null);
      return;
    }
    let row = this.cell()?.row ?? 0;
    if (event?.key === "PageDown" || event?.key === "PageUp") {
      event.preventDefault();
      row += event.key === "PageDown" ? 1 : -1;
    } else if (
      event &&
      ![
        "ArrowLeft",
        "ArrowRight",
        "ArrowUp",
        "ArrowDown",
        "Home",
        "End",
      ].includes(event.key)
    ) {
      return;
    }
    this.cell.set({ row: clamp(row, 0, msa.sequences - 1) });
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    if (this.frame !== null) cancelAnimationFrame(this.frame);
  }

  private observeResize(wrapper: HTMLElement | undefined): void {
    if (wrapper === this.observedWrapper) return;

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.observedWrapper = wrapper ?? null;
    if (!wrapper || typeof ResizeObserver === "undefined") return;

    this.resizeObserver = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      if (width <= 0) return;
      const available = Math.floor(width - PADDING.left - PADDING.right - 1);
      const next = Math.max(
        MIN_PLOT_WIDTH,
        Math.min(available, MAX_PLOT_WIDTH)
      );
      if (next !== this.plotWidth()) this.plotWidth.set(next);
      else this.scheduleDraw();
    });
    this.resizeObserver.observe(wrapper);
  }

  private scheduleDraw(): void {
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.draw();
    });
  }

  private draw(): void {
    const canvas = this.canvasRef()?.nativeElement;
    const coverage = this.coverage();
    const width = this.plotWidth();
    if (!canvas || !coverage || width <= 0) return;

    const cssWidth = PADDING.left + width + PADDING.right;
    const cssHeight = PADDING.top + PLOT_HEIGHT + PADDING.bottom;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.round(cssWidth * ratio);
    canvas.height = Math.round(cssHeight * ratio);
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    this.drawSequenceMap(ctx, coverage, width);
    this.drawDepth(ctx, coverage, width);
    this.drawAxes(ctx, coverage, width);
  }

  /** Scaled by the total sequence count, or the axis would carry two rulers. */
  private drawDepth(
    ctx: CanvasRenderingContext2D,
    coverage: MsaCoverage,
    width: number
  ): void {
    const max = Math.max(1, coverage.totalSequences);

    ctx.save();
    ctx.beginPath();
    ctx.rect(PADDING.left, PADDING.top, width, PLOT_HEIGHT);
    ctx.clip();

    ctx.strokeStyle = DEPTH_INK;
    ctx.lineWidth = 1;
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let index = 0; index < coverage.length; index++) {
      const x = PADDING.left + ((index + 0.5) / coverage.length) * width;
      const y =
        PADDING.top + PLOT_HEIGHT * (1 - coverage.perPosition[index] / max);
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawSequenceMap(
    ctx: CanvasRenderingContext2D,
    coverage: MsaCoverage,
    width: number
  ): void {
    const base = this.ensureBaseImage(coverage);

    ctx.save();
    ctx.fillStyle = SURFACE;
    ctx.fillRect(PADDING.left, PADDING.top, width, PLOT_HEIGHT);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      base,
      0,
      0,
      coverage.length,
      Math.max(coverage.sequences, 1),
      PADDING.left,
      PADDING.top,
      width,
      PLOT_HEIGHT
    );
    ctx.restore();
  }

  private ensureBaseImage(coverage: MsaCoverage): HTMLCanvasElement {
    if (this.baseImage && this.baseImageFor === coverage) return this.baseImage;

    const rows = Math.max(coverage.sequences, 1);
    const canvas = document.createElement("canvas");
    canvas.width = coverage.length;
    canvas.height = rows;

    const ctx = canvas.getContext("2d");
    if (ctx) {
      const image = ctx.createImageData(coverage.length, rows);
      const lut = identityLut();

      for (let row = 0; row < rows; row++) {
        const stop =
          clamp(Math.round(coverage.identity[row] * 255), 0, 255) * 3;
        const r = lut[stop];
        const g = lut[stop + 1];
        const b = lut[stop + 2];

        const rowOffset = row * coverage.length;
        for (let col = 0; col < coverage.length; col++) {
          if (!coverage.covered[rowOffset + col]) continue;
          const offset = (rowOffset + col) * 4;
          image.data[offset] = r;
          image.data[offset + 1] = g;
          image.data[offset + 2] = b;
          image.data[offset + 3] = 255;
        }
      }
      ctx.putImageData(image, 0, 0);
    }

    this.baseImage = canvas;
    this.baseImageFor = coverage;
    return canvas;
  }

  private drawAxes(
    ctx: CanvasRenderingContext2D,
    coverage: MsaCoverage,
    width: number
  ): void {
    const top = PADDING.top;
    const bottom = top + PLOT_HEIGHT;

    ctx.save();
    ctx.strokeStyle = GRID_INK;
    ctx.lineWidth = 1;
    ctx.strokeRect(PADDING.left + 0.5, top + 0.5, width - 1, PLOT_HEIGHT);

    ctx.fillStyle = MUTED_INK;
    ctx.font = AXIS_TICK_FONT;

    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    const depthMax = Math.max(1, coverage.totalSequences);
    for (const value of axisTicks(depthMax, 5)) {
      const y = bottom - (value / depthMax) * PLOT_HEIGHT;
      ctx.beginPath();
      ctx.moveTo(PADDING.left, y);
      ctx.lineTo(PADDING.left - AXIS_TICK_LENGTH, y);
      ctx.stroke();
      drawYTickLabel(ctx, String(value), PADDING.left - AXIS_LABEL_GAP, y, {
        top,
        height: PLOT_HEIGHT,
      });
    }

    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (const value of axisTicks(coverage.length, 8)) {
      const x = PADDING.left + (value / coverage.length) * width;
      ctx.beginPath();
      ctx.moveTo(x, bottom);
      ctx.lineTo(x, bottom + AXIS_TICK_LENGTH);
      ctx.stroke();
      drawXTickLabel(ctx, String(value), x, bottom + AXIS_LABEL_GAP, {
        left: PADDING.left,
        width,
      });
    }

    ctx.fillStyle = AXIS_INK;
    ctx.font = AXIS_TITLE_FONT;
    ctx.textBaseline = "alphabetic";
    ctx.fillText(
      "Positions",
      PADDING.left + width / 2,
      bottom + PADDING.bottom - AXIS_TITLE_GAP
    );

    ctx.save();
    ctx.translate(AXIS_TITLE_INSET, top + PLOT_HEIGHT / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textBaseline = "alphabetic";
    ctx.fillText("Sequences", 0, 0);
    ctx.restore();

    ctx.restore();
  }
}

/** Centred on its tick, but tucked inside the plot rather than overhanging it. */
function drawYTickLabel(
  ctx: CanvasRenderingContext2D,
  label: string,
  x: number,
  y: number,
  plot: { top: number; height: number }
): void {
  const metrics = ctx.measureText(label);
  const ascent = metrics.actualBoundingBoxAscent ?? 8;
  const descent = metrics.actualBoundingBoxDescent ?? 3;
  const bottom = plot.top + plot.height;

  if (y - ascent < plot.top) {
    ctx.textBaseline = "top";
    ctx.fillText(label, x, plot.top);
  } else if (y + descent > bottom) {
    ctx.textBaseline = "bottom";
    ctx.fillText(label, x, bottom);
  } else {
    ctx.textBaseline = "middle";
    ctx.fillText(label, x, y);
  }
  ctx.textBaseline = "middle";
}

/** As above, right-aligning the outermost label at the plot's right edge. */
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

/** Ticks from 0 to `max` on a round step landing near `count` ticks. */
function axisTicks(max: number, count: number): number[] {
  const step =
    TICK_STEPS.find((candidate) => candidate >= Math.max(1, max / count)) ??
    max;

  const ticks: number[] = [];
  for (let value = 0; value <= max; value += step) {
    ticks.push(value);
  }
  return ticks;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Downsampled rows and columns are drawn from the centre of each canvas pixel. */
function rasterIndex(fraction: number, size: number, count: number): number {
  if (fraction < 0) return 0;
  if (fraction >= 1) return count - 1;
  const pixels = Math.max(
    1,
    Math.round(size * Math.min(window.devicePixelRatio || 1, 2))
  );
  const pixel = Math.min(Math.floor(fraction * pixels), pixels - 1);
  return Math.floor(((pixel + 0.5) * count) / pixels);
}

/**
 * Plot colorscheme
 */
function rainbowReversed(value: number): [number, number, number] {
  const x = 1 - clamp(value, 0, 1);
  return [
    Math.round(Math.min(Math.abs(2 * x - 0.5), 1) * 255),
    Math.round(Math.sin(Math.PI * x) * 255),
    Math.round(Math.cos((Math.PI * x) / 2) * 255),
  ];
}

let cachedLut: Uint8Array | null = null;

function identityLut(): Uint8Array {
  if (cachedLut) return cachedLut;

  const lut = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const [r, g, b] = rainbowReversed(i / 255);
    lut[i * 3] = r;
    lut[i * 3 + 1] = g;
    lut[i * 3 + 2] = b;
  }

  cachedLut = lut;
  return lut;
}

/** Sampled from the same ramp, so the legend cannot drift from the plot. */
function identityGradientStops(steps = 12): string {
  return Array.from({ length: steps }, (_, index) => {
    const [r, g, b] = rainbowReversed(index / (steps - 1));
    return `rgb(${r} ${g} ${b})`;
  }).join(", ");
}
