import {
  Directive,
  ElementRef,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from "@angular/core";
import {
  selectionBands,
  updateResidueSelection,
} from "./prediction-results.utils";

interface RangeDrag {
  pointer: number;
  start: number;
  shift: boolean;
}

/**
 * Handles pointer and keyboard range selection in the single-prediction
 * sequence panel and MSA plot. It maps displayed positions to structure token
 * indices and emits the updated selection through `selectionChange` so the
 * report can synchronize highlights across views.
 */
@Directive({
  selector: "[appResidueRange]",
  exportAs: "residueRange",
  host: {
    "(pointerdown)": "pointerDown($event)",
    "(pointermove)": "pointerMove($event)",
    "(pointerup)": "pointerUp($event)",
    "(pointercancel)": "cancel($event)",
    "(lostpointercapture)": "cancel($event)",
    "(click)": "activateOption($event)",
    "(keydown)": "keyDown($event)",
  },
})
export class ResidueRangeDirective {
  /** Each displayed position owns one polymer token or all atoms of a ligand. */
  readonly positions = input.required<readonly (readonly number[])[]>({
    alias: "appResidueRange",
  });
  /** An unlinked plot can still be inspected by column. */
  readonly positionCount = input<number>();
  readonly positionAt =
    input.required<(event: PointerEvent) => number | null>();
  readonly highlightedIndices = input.required<readonly number[]>();
  readonly selectionChange = output<number[]>();

  private readonly host =
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  readonly drag = signal<RangeDrag | null>(null);
  private readonly count = computed(
    () => this.positionCount() ?? this.positions().length
  );
  private keyAnchor: number | null = null;
  readonly cursor = linkedSignal({ source: this.count, computation: () => 0 });
  readonly marked = computed(() => {
    const drag = this.drag();
    const selected = new Set(
      drag
        ? this.selectRange(drag.start, this.cursor(), drag.shift)
        : this.highlightedIndices()
    );
    const marked = new Set<number>();
    this.positions().forEach((indices, position) => {
      if (indices.some((index) => selected.has(index))) marked.add(position);
    });
    return marked;
  });
  readonly bands = computed(() => selectionBands(this.marked()));

  pointerDown(event: PointerEvent): void {
    if (event.button !== 0 || this.drag()) return;
    const position = this.positionAt()(event);
    if (position === null) return;
    event.preventDefault();
    this.host.focus({ preventScroll: true });
    this.host.setPointerCapture(event.pointerId);
    this.cursor.set(position);
    this.keyAnchor = position;
    this.drag.set({
      pointer: event.pointerId,
      start: position,
      shift: event.shiftKey,
    });
  }

  pointerMove(event: PointerEvent): void {
    if (this.drag()?.pointer !== event.pointerId) return;
    const position = this.positionAt()(event);
    if (position !== null) this.cursor.set(position);
  }

  pointerUp(event: PointerEvent): void {
    const drag = this.drag();
    if (!drag || drag.pointer !== event.pointerId) return;
    this.pointerMove(event);
    this.drag.set(null);
    this.selectionChange.emit(
      this.selectRange(drag.start, this.cursor(), drag.shift)
    );
  }

  cancel(event: PointerEvent): void {
    if (this.drag()?.pointer === event.pointerId) this.drag.set(null);
  }

  clearSelection(): void {
    this.drag.set(null);
    this.keyAnchor = null;
    if (this.positions().length) this.selectionChange.emit([]);
    this.host.focus({ preventScroll: true });
  }

  /** Assistive technology can activate a sequence option without a pointer. */
  activateOption(event: MouseEvent): void {
    if (event.detail !== 0 || !(event.target instanceof HTMLElement)) return;
    const position = event.target.dataset["position"];
    if (position === undefined) return;
    const index = Number(position);
    this.cursor.set(index);
    this.keyAnchor = index;
    this.selectionChange.emit(this.selectRange(index, index, event.shiftKey));
  }

  keyDown(event: KeyboardEvent): void {
    const current = this.cursor();
    const mapped = this.positions().length;
    const last = this.count() - 1;
    if (last < 0) return;
    let next: number;
    switch (event.key) {
      case "Escape":
        event.preventDefault();
        this.clearSelection();
        return;
      case " ":
      case "Enter":
        event.preventDefault();
        this.keyAnchor = current;
        if (mapped) {
          this.selectionChange.emit(
            this.selectRange(current, current, event.shiftKey)
          );
        }
        return;
      case "ArrowLeft":
      case "ArrowDown":
        next = Math.max(0, current - 1);
        break;
      case "ArrowRight":
      case "ArrowUp":
        next = Math.min(last, current + 1);
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = last;
        break;
      default:
        return;
    }

    event.preventDefault();
    this.cursor.set(next);
    this.host
      .querySelector(`[data-position="${next}"]`)
      ?.scrollIntoView({ block: "nearest" });
    if (event.shiftKey && mapped) {
      if (this.keyAnchor === null || this.keyAnchor > last)
        this.keyAnchor = current;
      this.selectionChange.emit(this.selectRange(this.keyAnchor, next, false));
    } else {
      this.keyAnchor = next;
    }
  }

  private selectRange(start: number, end: number, shift: boolean): number[] {
    const indices = this.positions()
      .slice(Math.min(start, end), Math.max(start, end) + 1)
      .flat();
    return updateResidueSelection(this.highlightedIndices(), indices, shift);
  }
}
