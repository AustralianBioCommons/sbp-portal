import { ComponentFixture, TestBed } from "@angular/core/testing";

import { PaeMatrixComponent } from "./pae-matrix.component";
import { PaeMatrix, ResidueRef } from "../../shared/prediction-results.utils";

/** 4x4 matrix: chain A residues 1-2, chain B residues 5-6. */
const matrix: PaeMatrix = {
  size: 4,
  values: Float32Array.from([
    0, 1, 20, 22, 1, 0, 21, 23, 20, 21, 0, 2, 22, 23, 2, 0,
  ]),
  min: 0,
  max: 23,
  mean: 11.125,
};

const residues: ResidueRef[] = [
  { chain: "A", seq: 1 },
  { chain: "A", seq: 2 },
  { chain: "B", seq: 5 },
  { chain: "B", seq: 6 },
];

describe("PaeMatrixComponent", () => {
  let fixture: ComponentFixture<PaeMatrixComponent>;
  let component: PaeMatrixComponent;
  const surface = () =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      '[role="application"]'
    )!;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PaeMatrixComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(PaeMatrixComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput("matrix", matrix);
    fixture.componentRef.setInput("residues", residues);
    fixture.detectChanges();
    // Synthetic pointer events have no active pointer to capture.
    spyOn(surface(), "setPointerCapture");
  });

  it("creates", () => {
    expect(component).toBeTruthy();
  });

  it("summarises the whole matrix", () => {
    expect(component.surfaceLabel()).toContain(
      "Values range from 0.00 to 23.00 angstroms, mean 11.13."
    );
  });

  it("is interactive once residues cover the matrix", () => {
    expect(component.interactive()).toBeTrue();
  });

  it("maps PAE header order to structure indices in both selection directions", () => {
    fixture.componentRef.setInput("matrix", {
      ...matrix,
      chainSegments: [
        { chain: "B", start: 0, end: 1 },
        { chain: "A", start: 2, end: 3 },
      ],
    });
    fixture.componentRef.setInput("highlightedIndices", [3]);
    fixture.detectChanges();
    expect(component.residueLabel(0)).toBe("B5");
    expect(component.selectionBoxes()).toEqual([
      { rowStart: 1, rowEnd: 1, colStart: 1, colEnd: 1 },
    ]);

    const emit = spyOn(component.selectionChange, "emit");
    component.cursor.set({ row: 0, col: 3 });
    component.onKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(emit).toHaveBeenCalledOnceWith([1, 2]);
  });

  it("rejects mismatched token chains even when the total count agrees", () => {
    fixture.componentRef.setInput("matrix", {
      ...matrix,
      chainSegments: [
        { chain: "A", start: 0, end: 2 },
        { chain: "B", start: 3, end: 3 },
      ],
    });
    fixture.detectChanges();
    expect(component.interactive()).toBeFalse();
    expect(component.countMismatch()).toBeTrue();
  });

  it("is not interactive without a residue index", () => {
    fixture.componentRef.setInput("residues", []);
    fixture.detectChanges();

    expect(component.interactive()).toBeFalse();
  });

  it("flags a mismatch between the structure and the matrix", () => {
    fixture.componentRef.setInput("residues", residues.slice(0, 3));
    fixture.detectChanges();

    expect(component.countMismatch()).toBeTrue();
    expect(component.interactive()).toBeFalse();
  });

  it("is not interactive with more residues than the matrix has rows", () => {
    // A spare residue offsets every index after it.
    fixture.componentRef.setInput("residues", [
      ...residues,
      { chain: "B", seq: 7 },
    ]);
    fixture.detectChanges();

    expect(component.countMismatch()).toBeTrue();
    expect(component.interactive()).toBeFalse();
  });

  it("maps headerless PAE in legacy alphabetical order with the structure in file order", () => {
    fixture.componentRef.setInput("residues", [
      ...residues.slice(2),
      ...residues.slice(0, 2),
    ]);
    fixture.componentRef.setInput("highlightedIndices", [0]);
    fixture.detectChanges();

    expect(component.residueLabel(0)).toBe("A1");
    expect(component.residueLabel(2)).toBe("B5");
    expect(component.selectionBoxes()).toEqual([
      { rowStart: 2, rowEnd: 2, colStart: 2, colEnd: 2 },
    ]);

    const emit = spyOn(component.selectionChange, "emit");
    component.cursor.set({ row: 0, col: 1 });
    component.onKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(emit).toHaveBeenCalledOnceWith([2, 3]);
  });

  it("labels ligand rows by residue and matrix token without assigning an atom name", () => {
    fixture.componentRef.setInput("residues", [
      { chain: "A", seq: 1 },
      { chain: "A", seq: 2 },
      { chain: "B", seq: 1, name: "HEM", atom: "PA" },
      { chain: "B", seq: 1, name: "HEM", atom: "O1A" },
    ]);
    fixture.detectChanges();

    expect(component.residueLabel(1)).toBe("A2");
    expect(component.residueLabel(2)).toBe("B:1 HEM (token 3)");
    expect(component.residueLabel(3)).toBe("B:1 HEM (token 4)");
    expect(component.interactive()).toBeTrue();
  });

  it("reads the value at a cell", () => {
    expect(component.valueAt(0, 3)).toBe(22);
    expect(component.valueAt(9, 9)).toBeNull();
  });

  it("emits the residues covered by a keyboard selection", () => {
    const emitted: number[][] = [];
    component.selectionChange.subscribe((indices) => emitted.push(indices));

    component.cursor.set({ row: 0, col: 2 });
    component.onKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));

    expect(emitted).toEqual([[0, 2]]);
  });

  it("extends the selection with shift and arrow keys", () => {
    const emitted: number[][] = [];
    component.selectionChange.subscribe((indices) => emitted.push(indices));

    component.cursor.set({ row: 0, col: 0 });
    component.onKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));
    component.onKeyDown(
      new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true })
    );

    expect(component.selectionBoxes()[0]).toEqual({
      rowStart: 0,
      rowEnd: 0,
      colStart: 0,
      colEnd: 1,
    });
    expect(emitted[emitted.length - 1]).toEqual([0, 1]);
  });

  it("collapses a shift selection back to the cell it started from", () => {
    const shift = (key: string) =>
      component.onKeyDown(
        new KeyboardEvent("keydown", { key, shiftKey: true })
      );

    component.cursor.set({ row: 0, col: 2 });
    component.onKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));

    shift("ArrowLeft");
    expect(component.selectionBoxes()[0]).toEqual({
      rowStart: 0,
      rowEnd: 0,
      colStart: 1,
      colEnd: 2,
    });

    // The anchor stays at column 2, so coming back collapses onto it.
    shift("ArrowRight");
    expect(component.selectionBoxes()[0]).toEqual({
      rowStart: 0,
      rowEnd: 0,
      colStart: 2,
      colEnd: 2,
    });
  });

  it("extends across the anchor rather than dragging it along", () => {
    const shift = (key: string) =>
      component.onKeyDown(
        new KeyboardEvent("keydown", { key, shiftKey: true })
      );

    component.cursor.set({ row: 2, col: 2 });
    component.onKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));

    shift("ArrowUp");
    shift("ArrowUp");
    shift("ArrowDown");
    shift("ArrowDown");
    shift("ArrowDown");

    expect(component.selectionBoxes()[0]).toEqual({
      rowStart: 2,
      rowEnd: 3,
      colStart: 2,
      colEnd: 2,
    });
  });

  it("re-anchors after the cursor moves without shift", () => {
    component.cursor.set({ row: 0, col: 0 });
    component.onKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));
    component.onKeyDown(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    component.onKeyDown(
      new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true })
    );

    expect(component.selectionBoxes()[0]).toEqual({
      rowStart: 1,
      rowEnd: 1,
      colStart: 0,
      colEnd: 1,
    });
  });

  it("re-anchors after Escape clears the selection", () => {
    component.cursor.set({ row: 0, col: 0 });
    component.onKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));
    component.onKeyDown(
      new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true })
    );
    component.onKeyDown(new KeyboardEvent("keydown", { key: "Escape" }));

    // The cursor is at 0,1 after the extend, so the fresh anchor sits there.
    component.onKeyDown(
      new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true })
    );

    expect(component.selectionBoxes()[0]).toEqual({
      rowStart: 0,
      rowEnd: 1,
      colStart: 1,
      colEnd: 1,
    });
  });

  it("clamps the keyboard cursor to the matrix bounds", () => {
    component.cursor.set({ row: 0, col: 0 });
    component.onKeyDown(new KeyboardEvent("keydown", { key: "ArrowUp" }));
    component.onKeyDown(new KeyboardEvent("keydown", { key: "ArrowLeft" }));

    expect(component.cursor()).toEqual({ row: 0, col: 0 });

    component.onKeyDown(new KeyboardEvent("keydown", { key: "End" }));

    expect(component.cursor()).toEqual({ row: 3, col: 3 });
  });

  it("clears the selection on Escape", () => {
    const emitted: number[][] = [];
    component.selectionChange.subscribe((indices) => emitted.push(indices));

    component.cursor.set({ row: 0, col: 1 });
    component.onKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));
    component.onKeyDown(new KeyboardEvent("keydown", { key: "Escape" }));

    expect(component.selectionBoxes()).toEqual([]);
    expect(emitted[emitted.length - 1]).toEqual([]);
  });

  it("keeps a local selection when the report republishes the same empty selection", () => {
    component.cursor.set({ row: 0, col: 1 });
    component.onKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));

    fixture.componentRef.setInput("highlightedIndices", []);
    fixture.detectChanges();

    expect(component.selectionBoxes()[0]).toEqual({
      rowStart: 0,
      rowEnd: 0,
      colStart: 1,
      colEnd: 1,
    });
  });

  it("drops a stale region when the external highlight no longer covers it", () => {
    component.cursor.set({ row: 0, col: 1 });
    component.onKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));
    fixture.componentRef.setInput("highlightedIndices", [3]);
    fixture.detectChanges();

    expect(component.selectionBoxes()).toEqual([
      { rowStart: 3, rowEnd: 3, colStart: 3, colEnd: 3 },
    ]);
  });

  it("keeps the off-diagonal box when the report echoes the selection", () => {
    component.cursor.set({ row: 0, col: 1 });
    component.onKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));
    fixture.componentRef.setInput("highlightedIndices", [0, 1]);
    fixture.detectChanges();

    expect(component.selectionBoxes()).toEqual([
      { rowStart: 0, rowEnd: 0, colStart: 1, colEnd: 1 },
    ]);
  });

  it("describes the matrix for assistive technology", () => {
    expect(component.surfaceLabel()).toContain("4 by 4 positions");
    expect(component.surfaceLabel()).toContain("Lower is more confident");
  });

  it("announces the cell under the cursor", () => {
    component.cursor.set({ row: 0, col: 2 });

    expect(component.announcement()).toBe(
      "Aligned A1, scored B5, predicted aligned error 20.00 angstroms."
    );
  });

  /**
   * The element the ResizeObserver measures, found by role rather than by
   * counting parents so extra layout boxes cannot silently void these assertions.
   */
  const measuredColumn = (canvas: HTMLCanvasElement): HTMLElement => {
    const column = canvas.closest(".overflow-hidden");
    expect(column).not.toBeNull();
    return column as HTMLElement;
  };

  /** The draw waits on a ResizeObserver measurement, an effect, then a frame. */
  const waitForDraw = async (canvas: HTMLCanvasElement) => {
    for (let attempt = 0; attempt < 25 && !canvas.style.width; attempt++) {
      fixture.detectChanges();
      await new Promise(requestAnimationFrame);
    }
    expect(canvas.style.width).toBeTruthy();
  };

  it("sizes the canvas to fit its container, never wider", async () => {
    // The matrix arrives after the first render, so the wrapper does not exist
    // at startup and the observer has to attach when it appears.
    const host: HTMLElement = fixture.nativeElement;
    host.style.width = "190px";
    const canvas: HTMLCanvasElement = host.querySelector("canvas")!;
    await waitForDraw(canvas);

    const column = measuredColumn(canvas);

    expect(canvas.offsetWidth).toBeGreaterThan(0);
    expect(canvas.offsetWidth).toBeLessThanOrEqual(column.clientWidth);
    expect(column.scrollWidth).toBeLessThanOrEqual(column.clientWidth);
  });

  it("centres the canvas within its column", async () => {
    const host: HTMLElement = fixture.nativeElement;
    host.style.width = "900px";
    const canvas: HTMLCanvasElement = host.querySelector("canvas")!;
    await waitForDraw(canvas);

    // MAX_PLOT_SIDE caps the plot, so a wide column leaves slack either side.
    const column = measuredColumn(canvas);
    const slack = column.clientWidth - canvas.offsetWidth;
    expect(slack).toBeGreaterThan(0);
    expect(canvas.getBoundingClientRect().left).toBeCloseTo(
      column.getBoundingClientRect().left + slack / 2,
      0
    );
  });

  it("keeps the outermost x tick label inside the canvas without a right gutter", async () => {
    const host: HTMLElement = fixture.nativeElement;
    host.style.width = "420px";
    const canvas: HTMLCanvasElement = host.querySelector("canvas")!;
    await waitForDraw(canvas);

    const plot = component.plotRect();
    const padding = component.padding();
    expect(padding.right).toBe(0);

    // Nothing is painted beyond the plot's right edge, so no gutter is needed.
    const ratio = canvas.width / parseFloat(canvas.style.width);
    const ctx = canvas.getContext("2d")!;
    const strip = ctx.getImageData(
      Math.round((plot.left + plot.side - 1) * ratio),
      Math.round((plot.top + plot.side + 1) * ratio),
      Math.max(1, Math.round(2 * ratio)),
      Math.round(20 * ratio)
    ).data;

    let painted = 0;
    for (let i = 3; i < strip.length; i += 4) if (strip[i] !== 0) painted++;
    expect(painted).toBe(0);
  });

  it("rasterises the matrix with low PAE drawn darker than high PAE", async () => {
    const canvas: HTMLCanvasElement =
      fixture.nativeElement.querySelector("canvas");
    await waitForDraw(canvas);

    const ratio = canvas.width / parseFloat(canvas.style.width);
    const padding = component.padding();
    const side = component.plotRect().side;
    const cell = side / matrix.size;
    const ctx = canvas.getContext("2d")!;

    const sample = (row: number, col: number) =>
      ctx.getImageData(
        Math.round((padding.left + (col + 0.5) * cell) * ratio),
        Math.round((padding.top + (row + 0.5) * cell) * ratio),
        1,
        1
      ).data;

    const confident = sample(0, 0); // PAE 0
    const uncertain = sample(0, 3); // PAE 22

    const luminance = (px: Uint8ClampedArray) => px[0] + px[1] + px[2];
    expect(luminance(confident)).toBeLessThan(luminance(uncertain));
    expect(confident[3]).toBe(255);

    // PAE 0 is the dark end of the AlphaFold green ramp, #00441b.
    expect([confident[0], confident[1], confident[2]]).toEqual([0, 68, 27]);
    // High PAE is a pale green: bright, with green still the strongest channel.
    expect(uncertain[1]).toBeGreaterThan(200);
    expect(uncertain[1]).toBeGreaterThan(uncertain[0]);
    expect(uncertain[1]).toBeGreaterThan(uncertain[2]);
  });

  it("renders an error message instead of the plot", () => {
    fixture.componentRef.setInput("errorMessage", "Bad matrix");
    fixture.detectChanges();

    const text: string = fixture.nativeElement.textContent;
    expect(text).toContain("Bad matrix");
  });

  const pointerAt = (
    type: string,
    x: number,
    y: number,
    shiftKey = false,
    pointerId = 1
  ): PointerEvent => {
    const event = new PointerEvent(type, { pointerId, shiftKey });
    const { left, top } = surface().getBoundingClientRect();
    Object.defineProperties(event, {
      clientX: { value: left + x },
      clientY: { value: top + y },
      offsetX: { value: x },
      offsetY: { value: y },
    });
    return event;
  };

  /** Centre of a cell, in surface coordinates. */
  const cellCentre = (row: number, col: number) => {
    const cell = component.plotRect().side / matrix.size;
    return { x: (col + 0.5) * cell, y: (row + 0.5) * cell };
  };

  const readyCanvas = async (width = "420px") => {
    const host: HTMLElement = fixture.nativeElement;
    host.style.width = width;
    const canvas: HTMLCanvasElement = host.querySelector("canvas")!;
    await waitForDraw(canvas);
    return canvas;
  };

  it("shows chain labels in PAE, ipTM, and ipSAE", async () => {
    fixture.componentRef.setInput("chainIptm", [{ pair: "A:B", value: 0.6 }]);
    fixture.componentRef.setInput("chainIpsae", [{ pair: "A:B", value: 0.5 }]);
    const canvas = await readyCanvas();
    const { left, top, side } = component.plotRect();
    const ratio = canvas.width / parseFloat(canvas.style.width);
    const ctx = canvas.getContext("2d")!;
    const bandAlpha = () =>
      ctx.getImageData(
        Math.round((left + side / 8) * ratio),
        Math.round((top - 8) * ratio),
        1,
        1
      ).data[3];

    expect(bandAlpha()).toBe(255);

    for (const mode of ["ipTM", "ipSAE"] as const) {
      component.setMode(mode);
      fixture.detectChanges();
      await new Promise(requestAnimationFrame);
      expect(bandAlpha()).toBe(255);
    }
  });

  it("selects and reports a short ligand chain with an unreported ipSAE score", async () => {
    const tokens: ResidueRef[] = Array.from({ length: 39 }, (_, index) => ({
      chain: "A",
      seq: index + 1,
    }));
    tokens.push({ chain: "B", seq: 1, atom: "ZN" });
    fixture.componentRef.setInput("residues", tokens);
    fixture.componentRef.setInput("matrix", {
      size: tokens.length,
      values: new Float32Array(tokens.length ** 2),
      min: 0,
      max: 0,
      mean: 0,
    });
    fixture.componentRef.setInput("chainIpsae", [{ pair: "A:B", value: 0.5 }]);
    await readyCanvas("320px");
    component.setMode("ipSAE");

    const emitted: number[][] = [];
    component.selectionChange.subscribe((indices) => emitted.push(indices));
    const y = component.plotRect().side - 12;
    component.onPointerMove(pointerAt("pointermove", y, 15));
    expect(component.tooltipScore()?.text).toBe("ipSAE 0.5000");
    component.onPointerMove(pointerAt("pointermove", 15, y));
    expect(component.tooltipScore()).toEqual({
      chains: "Row chain B, column chain A",
      text: "ipSAE unavailable",
    });

    component.onPointerDown(pointerAt("pointerdown", 15, y));
    component.onPointerUp(pointerAt("pointerup", 15, y));
    expect(component.selectionBoxes()[0]).toEqual({
      rowStart: 39,
      rowEnd: 39,
      colStart: 0,
      colEnd: 38,
    });
    expect(emitted).toEqual([tokens.map((_, index) => index)]);
  });

  it("moves across score boxes and uses chainwise pTM in both modes", () => {
    fixture.componentRef.setInput("chainIptm", [
      { pair: "A:B", value: 0.6 },
      { pair: "B:B", value: 0.83 },
    ]);
    fixture.componentRef.setInput("chainIpsae", [
      { pair: "A:B", value: 0 },
      { pair: "B:A", value: 0.21 },
    ]);
    fixture.componentRef.setInput("chainPtm", [{ pair: "A:A", value: 0.94 }]);
    fixture.detectChanges();

    component.setMode("ipTM");
    component.cursor.set({ row: 0, col: 0 });
    expect(component.announcement()).toContain("pTM 0.9400");
    component.onKeyDown(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    expect(component.cursor()).toEqual({ row: 0, col: 2 });
    expect(component.announcement()).toContain("ipTM 0.6000");

    component.setMode("ipSAE");
    expect(component.announcement()).toContain("ipSAE 0.0000");
    component.onKeyDown(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    expect(component.announcement()).toContain("pTM 0.8300");
    component.onKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(component.selectionBoxes()[0]).toEqual({
      rowStart: 2,
      rowEnd: 3,
      colStart: 2,
      colEnd: 3,
    });
    component.onKeyDown(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    expect(component.announcement()).toBe(
      "Row chain B, column chain A, ipSAE 0.2100."
    );
  });

  it("snaps a drag across score boxes to their full extent", async () => {
    fixture.componentRef.setInput("chainIptm", [{ pair: "A:B", value: 0.6 }]);
    await readyCanvas();
    component.setMode("ipTM");

    const from = cellCentre(1, 1);
    const to = cellCentre(0, 2);
    component.onPointerDown(pointerAt("pointerdown", from.x, from.y));
    component.onPointerMove(pointerAt("pointermove", to.x, to.y));
    component.onPointerUp(pointerAt("pointerup", to.x, to.y));

    expect(component.selectionBoxes()[0]).toEqual({
      rowStart: 0,
      rowEnd: 1,
      colStart: 0,
      colEnd: 3,
    });
  });

  it("does not commit a score selection when Escape interrupts the click", async () => {
    fixture.componentRef.setInput("chainIptm", [{ pair: "A:B", value: 0.6 }]);
    await readyCanvas();
    component.setMode("ipTM");
    const emitted: number[][] = [];
    component.selectionChange.subscribe((indices) => emitted.push(indices));

    const { x, y } = cellCentre(0, 2);
    component.onPointerDown(pointerAt("pointerdown", x, y));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    component.onPointerUp(pointerAt("pointerup", x, y));

    expect(component.selectionBoxes()).toEqual([]);
    expect(emitted).toEqual([[]]);
  });

  it("highlights the full row and column when a score box is clicked through a tooltip", async () => {
    fixture.componentRef.setInput("chainIptm", [{ pair: "A:B", value: 0.6 }]);
    fixture.componentRef.setInput("chainIpsae", [{ pair: "A:B", value: 0.5 }]);
    const canvas = await readyCanvas();
    const { left, top } = component.plotRect();
    const ratio = canvas.width / parseFloat(canvas.style.width);
    const ctx = canvas.getContext("2d")!;
    const pixelAt = (x: number, y: number) =>
      Array.from(
        ctx.getImageData(
          Math.round((left + x) * ratio),
          Math.round((top + y) * ratio),
          1,
          1
        ).data
      );
    const pixel = (row: number, col: number) => {
      const { x, y } = cellCentre(row, col);
      return pixelAt(x, y);
    };

    for (const mode of ["ipTM", "ipSAE"] as const) {
      component.clearSelection();
      component.setMode(mode);
      fixture.detectChanges();
      await new Promise(requestAnimationFrame);
      const unselected = pixel(2, 0);

      const { x, y } = cellCentre(0, 3);
      const topAxis = pixelAt(x, -1);
      const leftAxis = pixelAt(-1, y);
      const unselectedEdge = pixelAt(x, 1);
      component.onPointerMove(pointerAt("pointermove", x, y));
      fixture.detectChanges();
      const tooltip = fixture.debugElement.query(
        (element) => "tooltipPanel" in element.references
      ).nativeElement as HTMLElement;
      const bounds = tooltip.getBoundingClientRect();
      tooltip.dispatchEvent(
        new PointerEvent("pointerdown", {
          pointerId: 1,
          clientX: bounds.right - 8,
          clientY: bounds.top + 8,
        })
      );
      surface().dispatchEvent(
        new PointerEvent("pointerup", {
          pointerId: 1,
          clientX: bounds.right - 8,
          clientY: bounds.top + 8,
        })
      );
      fixture.detectChanges();
      await new Promise(requestAnimationFrame);

      expect(pixel(0, 0)).not.toEqual(unselected);
      expect(pixel(2, 2)).toEqual(pixel(0, 0));
      expect(pixel(2, 0)).toEqual(unselected);
      expect(pixelAt(x, -1)).toEqual(topAxis);
      expect(pixelAt(-1, y)).toEqual(leftAxis);
      expect(pixelAt(x, 1)).not.toEqual(unselectedEdge);

      clearHandle()!.click();
      fixture.detectChanges();
      await new Promise(requestAnimationFrame);

      expect(document.activeElement).toBe(surface());
      expect(component.activeTooltip()).toBeNull();
      expect(pixelAt(x, 1)).toEqual(unselectedEdge);
      expect(pixel(0, 0)).toEqual(unselected);
    }
  });

  it("emits the residues covered by a pointer drag", async () => {
    await readyCanvas();
    const emitted: number[][] = [];
    component.selectionChange.subscribe((indices) => emitted.push(indices));

    const from = cellCentre(0, 0);
    const to = cellCentre(2, 1);
    component.onPointerDown(pointerAt("pointerdown", from.x, from.y));
    component.onPointerMove(pointerAt("pointermove", to.x, to.y));
    component.onPointerUp(pointerAt("pointerup", to.x, to.y));

    expect(component.selectionBoxes()[0]).toEqual({
      rowStart: 0,
      rowEnd: 2,
      colStart: 0,
      colEnd: 1,
    });
    expect(emitted).toEqual([[0, 1, 2]]);
  });

  it("finishes a drag at the active pointer's release position", async () => {
    await readyCanvas();
    const emit = spyOn(component.selectionChange, "emit");
    const start = cellCentre(0, 0);
    const end = cellCentre(0, 2);
    component.onPointerDown(pointerAt("pointerdown", start.x, start.y));

    component.onPointerUp(pointerAt("pointerup", end.x, end.y, false, 2));
    expect(emit).not.toHaveBeenCalled();

    component.onPointerUp(pointerAt("pointerup", end.x, end.y));
    expect(emit).toHaveBeenCalledOnceWith([0, 1, 2]);
    expect(component.selectionBoxes()).toEqual([
      { rowStart: 0, rowEnd: 0, colStart: 0, colEnd: 2 },
    ]);
  });

  it("normalises a drag made upwards and to the left", async () => {
    await readyCanvas();
    const from = cellCentre(3, 3);
    const to = cellCentre(1, 2);

    component.onPointerDown(pointerAt("pointerdown", from.x, from.y));
    component.onPointerMove(pointerAt("pointermove", to.x, to.y));
    component.onPointerUp(pointerAt("pointerup", to.x, to.y));

    expect(component.selectionBoxes()[0]).toEqual({
      rowStart: 1,
      rowEnd: 3,
      colStart: 2,
      colEnd: 3,
    });
  });

  it("clamps a drag that runs past the edge of the plot", async () => {
    await readyCanvas();
    const from = cellCentre(1, 1);
    const side = component.plotRect().side;

    component.onPointerDown(pointerAt("pointerdown", from.x, from.y));
    component.onPointerMove(pointerAt("pointermove", side * 2, side * 2));
    component.onPointerUp(pointerAt("pointerup", side * 2, side * 2));

    expect(component.selectionBoxes()[0]).toEqual({
      rowStart: 1,
      rowEnd: 3,
      colStart: 1,
      colEnd: 3,
    });
  });

  const clearHandle = (): HTMLButtonElement | null =>
    fixture.nativeElement.querySelector('button[aria-label="Clear selection"]');

  /** Drag from one cell to another and release like a real selection */
  const dragBlock = async (
    from: { row: number; col: number },
    to: { row: number; col: number }
  ) => {
    const start = cellCentre(from.row, from.col);
    const end = cellCentre(to.row, to.col);
    component.onPointerDown(pointerAt("pointerdown", start.x, start.y));
    component.onPointerMove(pointerAt("pointermove", end.x, end.y));
    component.onPointerUp(pointerAt("pointerup", end.x, end.y));
    fixture.detectChanges();
  };

  it("clears the selection from the handle on the block", async () => {
    await readyCanvas();
    const emitted: number[][] = [];
    component.selectionChange.subscribe((indices) => emitted.push(indices));

    await dragBlock({ row: 0, col: 0 }, { row: 2, col: 2 });

    clearHandle()!.click();
    fixture.detectChanges();

    expect(component.selectionBoxes()).toEqual([]);
    expect(emitted[emitted.length - 1]).toEqual([]);
    expect(clearHandle()).toBeNull();
  });

  it("offers no clear handle until something is selected", async () => {
    await readyCanvas();

    expect(clearHandle()).toBeNull();
    expect(component.selectionHandle()).toBeNull();
  });

  it("withholds the handle mid-drag", async () => {
    await readyCanvas();
    const start = cellCentre(0, 0);
    const end = cellCentre(2, 2);

    component.onPointerDown(pointerAt("pointerdown", start.x, start.y));
    component.onPointerMove(pointerAt("pointermove", end.x, end.y));
    fixture.detectChanges();
    expect(clearHandle()).toBeNull();

    component.onPointerUp(pointerAt("pointerup", end.x, end.y));
    fixture.detectChanges();
    expect(clearHandle()).not.toBeNull();
  });

  it("selects both residues in a clicked cell and Shift-click updates the shared selection", async () => {
    await readyCanvas();
    const emitted: number[][] = [];
    component.selectionChange.subscribe((indices) => {
      emitted.push(indices);
      fixture.componentRef.setInput("highlightedIndices", indices);
      fixture.detectChanges();
    });
    const click = (row: number, col: number, shift = false) => {
      const { x, y } = cellCentre(row, col);
      component.onPointerDown(pointerAt("pointerdown", x, y, shift));
      component.onPointerUp(pointerAt("pointerup", x, y));
    };
    click(0, 2);
    click(3, 3, true);
    expect(component.selectionBoxes()).toEqual([
      { rowStart: 0, rowEnd: 0, colStart: 2, colEnd: 2 },
      { rowStart: 3, rowEnd: 3, colStart: 3, colEnd: 3 },
    ]);
    click(0, 2, true);
    expect(component.selectionBoxes()).toEqual([
      { rowStart: 3, rowEnd: 3, colStart: 3, colEnd: 3 },
    ]);
    click(1, 1);

    expect(emitted).toEqual([[0, 2], [0, 2, 3], [3], [1]]);
  });

  it("sits the handle on the block's top-right corner", async () => {
    await readyCanvas();
    const padding = component.padding();
    const cell = component.plotRect().side / matrix.size;

    await dragBlock({ row: 1, col: 1 }, { row: 2, col: 2 });

    expect(component.selectionHandle()).toEqual({
      x: padding.left + 3 * cell,
      y: padding.top + cell,
    });
  });

  it("keeps off-diagonal boxes when Shift-dragging and anchors to the rightmost one", async () => {
    await readyCanvas();
    await dragBlock({ row: 1, col: 2 }, { row: 2, col: 2 });
    const right = { rowStart: 1, rowEnd: 2, colStart: 2, colEnd: 2 };
    const lower = cellCentre(3, 0);
    const start = () =>
      component.onPointerDown(pointerAt("pointerdown", lower.x, lower.y, true));
    start();
    component.onPointerMove(pointerAt("pointermove", lower.x, lower.y));
    expect(component.selectionBoxes()).toEqual([
      right,
      { rowStart: 3, rowEnd: 3, colStart: 0, colEnd: 0 },
    ]);
    component.onPointerCancel();
    expect(component.selectionBoxes()).toEqual([right]);

    start();
    component.onPointerUp(pointerAt("pointerup", lower.x, lower.y));
    const { left, top, side } = component.plotRect();
    const cell = side / matrix.size;
    expect(component.selectionHandle()).toEqual({
      x: left + 3 * cell,
      y: top + cell,
    });

    component.cursor.set({ row: 2, col: 2 });
    component.onKeyDown(
      new KeyboardEvent("keydown", { key: "Enter", shiftKey: true })
    );
    expect(component.selectionBoxes()).toEqual([
      { rowStart: 3, rowEnd: 3, colStart: 0, colEnd: 0 },
      { rowStart: 1, rowEnd: 1, colStart: 1, colEnd: 1 },
    ]);

    fixture.componentRef.setInput("highlightedIndices", [0, 2]);
    fixture.detectChanges();
    expect(component.selectionBoxes()).toEqual([
      { rowStart: 0, rowEnd: 0, colStart: 0, colEnd: 0 },
      { rowStart: 2, rowEnd: 2, colStart: 2, colEnd: 2 },
    ]);
  });

  it("previews a Shift-drag removal and restores the selection if capture is lost", async () => {
    await readyCanvas();
    await dragBlock({ row: 0, col: 2 }, { row: 1, col: 2 });
    const original = component.selectionBoxes();
    const emitted: number[][] = [];
    component.selectionChange.subscribe((indices) => emitted.push(indices));
    const start = cellCentre(0, 0);
    const end = cellCentre(1, 0);
    const pointerDown = () =>
      component.onPointerDown(pointerAt("pointerdown", start.x, start.y, true));

    pointerDown();
    component.onPointerMove(pointerAt("pointermove", end.x, end.y));
    const preview = [{ rowStart: 2, rowEnd: 2, colStart: 2, colEnd: 2 }];
    expect(component.selectionBoxes()).toEqual(preview);
    surface().dispatchEvent(
      new PointerEvent("lostpointercapture", { pointerId: 1 })
    );
    expect(component.selectionBoxes()).toEqual(original);
    expect(emitted).toEqual([]);

    pointerDown();
    component.onPointerMove(pointerAt("pointermove", end.x, end.y));
    component.onPointerUp(pointerAt("pointerup", end.x, end.y));
    expect(component.selectionBoxes()).toEqual(preview);
    expect(emitted).toEqual([[2]]);
  });

  it("keeps a new shared selection if it arrives during a PAE drag", async () => {
    await readyCanvas();
    await dragBlock({ row: 0, col: 1 }, { row: 0, col: 2 });
    const emit = spyOn(component.selectionChange, "emit");
    const start = cellCentre(1, 1);
    const end = cellCentre(2, 2);
    component.onPointerDown(pointerAt("pointerdown", start.x, start.y, true));
    component.onPointerMove(pointerAt("pointermove", end.x, end.y));

    fixture.componentRef.setInput("highlightedIndices", [3]);
    fixture.detectChanges();
    component.onPointerUp(pointerAt("pointerup", end.x, end.y));

    expect(component.selectionBoxes()).toEqual([
      { rowStart: 3, rowEnd: 3, colStart: 3, colEnd: 3 },
    ]);
    expect(emit).not.toHaveBeenCalled();
  });

  it("outlines separate shared ranges and clears them from the rightmost box's corner", async () => {
    const canvas = await readyCanvas();
    fixture.componentRef.setInput("highlightedIndices", [99]);
    fixture.detectChanges();
    expect(component.selectionBoxes()).toEqual([]);

    fixture.componentRef.setInput("highlightedIndices", [2, 0, 99]);
    fixture.detectChanges();
    await new Promise(requestAnimationFrame);
    expect(component.highlightBands()).toEqual([
      { start: 0, end: 0 },
      { start: 2, end: 2 },
    ]);

    const { left, top, side } = component.plotRect();
    const cell = side / matrix.size;
    const ratio = canvas.width / parseFloat(canvas.style.width);
    const ctx = canvas.getContext("2d")!;
    const hasOrangeTopEdge = (row: number, col: number) => {
      const x = Math.floor((left + (col + 0.5) * cell) * ratio);
      const y = Math.ceil((top + row * cell) * ratio);
      const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
      return r > 200 && r > g && g > b;
    };
    expect(hasOrangeTopEdge(0, 0)).toBeTrue();
    expect(hasOrangeTopEdge(2, 2)).toBeTrue();
    expect(hasOrangeTopEdge(1, 1)).toBeFalse();

    const buttons = (
      fixture.nativeElement as HTMLElement
    ).querySelectorAll<HTMLButtonElement>(
      'button[aria-label="Clear selection"]'
    );
    expect(buttons.length).toBe(1);
    const button = buttons[0];
    expect(parseFloat(button.style.left)).toBeCloseTo(left + 3 * cell);
    expect(parseFloat(button.style.top)).toBeCloseTo(top + 2 * cell);

    component.selectionChange.subscribe((indices) =>
      fixture.componentRef.setInput("highlightedIndices", indices)
    );
    button.focus();
    button.click();
    fixture.detectChanges();
    expect(component.highlightedIndices()).toEqual([]);
    expect(clearHandle()).toBeNull();
    expect(document.activeElement).toBe(surface());
  });

  it("keeps the handle over the plot for a block on the edge", async () => {
    await readyCanvas();
    const padding = component.padding();
    const side = component.plotRect().side;

    await dragBlock({ row: 0, col: 2 }, { row: 1, col: 3 });
    const handle = component.selectionHandle()!;

    expect(handle.x).toBeLessThan(padding.left + side);
    expect(handle.y).toBeGreaterThan(padding.top);
  });

  it("tracks the pointer without selecting until a drag starts", async () => {
    await readyCanvas();
    const emitted: number[][] = [];
    component.selectionChange.subscribe((indices) => emitted.push(indices));

    const at = cellCentre(2, 3);
    component.onPointerMove(pointerAt("pointermove", at.x, at.y));

    expect(component.tooltip()).toEqual(
      jasmine.objectContaining({ row: 2, col: 3 })
    );
    expect(component.selectionBoxes()).toEqual([]);
    expect(emitted).toEqual([]);
  });

  it("drops the tooltip when the pointer leaves the plot", async () => {
    await readyCanvas();
    const at = cellCentre(1, 1);
    component.onPointerMove(pointerAt("pointermove", at.x, at.y));
    expect(component.tooltip()).not.toBeNull();

    component.onPointerLeave(new PointerEvent("pointerleave"));
    expect(component.tooltip()).toBeNull();

    component.onPointerMove(pointerAt("pointermove", at.x, at.y));
    component.onBlur();
    expect(component.tooltip()).toBeNull();
  });

  it("dismisses the ipTM tooltip when the pointer leaves a clicked score box for an axis", async () => {
    fixture.componentRef.setInput("chainIptm", [{ pair: "A:B", value: 0.6 }]);
    const canvas = await readyCanvas();
    component.setMode("ipTM");
    component.onFocus();

    const { x, y } = cellCentre(0, 2);
    component.onPointerMove(pointerAt("pointermove", x, y));
    component.onPointerDown(pointerAt("pointerdown", x, y));
    component.onPointerUp(pointerAt("pointerup", x, y));
    fixture.detectChanges();
    expect(component.tooltipScore()?.text).toBe("ipTM 0.6000");

    const host: HTMLElement = fixture.nativeElement;
    const surface = host.querySelector('[role="application"]')!;
    surface.dispatchEvent(
      new PointerEvent("pointerleave", { relatedTarget: canvas })
    );

    expect(component.activeTooltip()).toBeNull();
    expect(component.selectionBoxes().length).toBe(1);
  });

  it("ignores a pointer outside the plot", async () => {
    await readyCanvas();
    component.onPointerMove(pointerAt("pointermove", -5, -5));

    expect(component.tooltip()).toBeNull();
    expect(component.selectionBoxes()).toEqual([]);
  });

  it("ignores pointer input without a residue index", async () => {
    await readyCanvas();
    fixture.componentRef.setInput("residues", []);
    fixture.detectChanges();

    component.onPointerDown(pointerAt("pointerdown", 10, 10));
    component.onPointerMove(pointerAt("pointermove", 20, 20));

    expect(component.selectionBoxes()).toEqual([]);
    expect(component.tooltip()).toBeNull();
  });

  it("ignores input when a spare residue offsets the index", async () => {
    await readyCanvas();
    fixture.componentRef.setInput("residues", [
      ...residues,
      { chain: "B", seq: 7 },
    ]);
    fixture.detectChanges();

    const at = cellCentre(1, 1);
    component.onPointerDown(pointerAt("pointerdown", at.x, at.y));
    component.onPointerMove(pointerAt("pointermove", at.x, at.y));
    component.onKeyDown(new KeyboardEvent("keydown", { key: "ArrowDown" }));

    expect(component.selectionBoxes()).toEqual([]);
    expect(component.tooltip()).toBeNull();
    expect(component.cursor()).toBeNull();
  });

  it("flips the tooltip back across the pointer near the far edges", async () => {
    await readyCanvas();
    const padding = component.padding();
    const side = component.plotRect().side;

    component.tooltip.set({
      row: 0,
      col: 0,
      x: padding.left + 4,
      y: padding.top + 4,
    });
    const near = component.tooltipPlacement()!;
    expect(near.transform).toBe("translate(0, 0)");

    component.tooltip.set({
      row: 3,
      col: 3,
      x: padding.left + side,
      y: padding.top + side,
    });
    const far = component.tooltipPlacement()!;
    expect(far.transform).toBe("translate(-100%, -100%)");
    expect(far.x).toBeLessThan(padding.left + side);
  });

  it("has no tooltip placement without a tooltip", () => {
    expect(component.tooltipPlacement()).toBeNull();
  });

  it("keeps separate whole-chain boxes when switching between PAE and chain scores", () => {
    fixture.componentRef.setInput("chainIptm", [{ pair: "A:B", value: 0.6 }]);
    fixture.componentRef.setInput("chainIpsae", [{ pair: "A:B", value: 0.5 }]);
    fixture.detectChanges();
    component.setMode("ipTM");
    component.cursor.set({ row: 2, col: 2 });
    component.onKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));
    component.cursor.set({ row: 0, col: 0 });
    component.onKeyDown(
      new KeyboardEvent("keydown", { key: "Enter", shiftKey: true })
    );

    for (const mode of ["PAE", "ipTM", "ipSAE"] as const) {
      component.setMode(mode);
      expect(component.selectionBoxes()).toEqual([
        { rowStart: 2, rowEnd: 3, colStart: 2, colEnd: 3 },
        { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 },
      ]);
    }
    fixture.componentRef.setInput("highlightedIndices", [0, 2, 3]);
    fixture.detectChanges();
    expect(component.selectionBoxes()).toEqual([
      { rowStart: 2, rowEnd: 3, colStart: 2, colEnd: 3 },
    ]);
  });

  it("shades the selected PAE rows and columns and outlines their intersection", async () => {
    const canvas = await readyCanvas();

    const ratio = canvas.width / parseFloat(canvas.style.width);
    const padding = component.padding();
    const side = component.plotRect().side;
    const cell = side / matrix.size;
    const ctx = canvas.getContext("2d")!;
    const pixel = (row: number, col: number) =>
      Array.from(
        ctx.getImageData(
          Math.round((padding.left + (col + 0.5) * cell) * ratio),
          Math.round((padding.top + (row + 0.5) * cell) * ratio),
          1,
          1
        ).data
      );
    const rowBefore = pixel(0, 3);
    const colBefore = pixel(3, 0);
    const unselected = pixel(3, 3);

    fixture.componentRef.setInput("highlightedIndices", [0, 1]);
    fixture.detectChanges();
    await new Promise(requestAnimationFrame);

    expect(pixel(0, 3)).not.toEqual(rowBefore);
    expect(pixel(3, 0)).not.toEqual(colBefore);
    expect(pixel(3, 3)).toEqual(unselected);

    // Scan the box's lower edge for the selection ink, rather than assuming
    // where the 2px stroke lands relative to the path.
    const band = ctx.getImageData(
      Math.round(padding.left * ratio),
      Math.round((padding.top + 2 * cell - 1) * ratio),
      Math.round(side * ratio),
      Math.max(1, Math.round(3 * ratio))
    ).data;

    let inkPixels = 0;
    for (let i = 0; i < band.length; i += 4) {
      const [r, g, b] = [band[i], band[i + 1], band[i + 2]];
      if (r > 200 && r > g && g > b) inkPixels++;
    }

    expect(inkPixels).toBeGreaterThan(0);
  });

  it("moves the cursor by a page and to the start", () => {
    component.cursor.set({ row: 0, col: 0 });
    component.onKeyDown(new KeyboardEvent("keydown", { key: "PageDown" }));
    expect(component.cursor()?.row).toBeGreaterThan(0);

    component.onKeyDown(new KeyboardEvent("keydown", { key: "PageUp" }));
    expect(component.cursor()).toEqual({ row: 0, col: 0 });

    component.onKeyDown(new KeyboardEvent("keydown", { key: "End" }));
    component.onKeyDown(new KeyboardEvent("keydown", { key: "Home" }));
    expect(component.cursor()).toEqual({ row: 0, col: 0 });
  });

  it("ignores keys it does not handle", () => {
    component.cursor.set({ row: 1, col: 1 });
    component.onKeyDown(new KeyboardEvent("keydown", { key: "a" }));

    expect(component.cursor()).toEqual({ row: 1, col: 1 });
  });

  it("ignores keyboard input without a residue index", () => {
    fixture.componentRef.setInput("residues", []);
    fixture.detectChanges();

    component.onKeyDown(new KeyboardEvent("keydown", { key: "ArrowDown" }));

    expect(component.cursor()).toBeNull();
  });

  it("commits nothing on Enter without a cursor", () => {
    const emitted: number[][] = [];
    component.selectionChange.subscribe((indices) => emitted.push(indices));

    component.onKeyDown(new KeyboardEvent("keydown", { key: " " }));

    expect(emitted).toEqual([]);
  });

  it("keeps the plot at its capped size as the container grows", async () => {
    const canvas = await readyCanvas("900px");
    const capped = component.plotRect().side;

    fixture.nativeElement.style.width = "1400px";
    for (let attempt = 0; attempt < 10; attempt++) {
      fixture.detectChanges();
      await new Promise(requestAnimationFrame);
    }

    expect(component.plotRect().side).toBe(capped);
    expect(canvas.style.width).toBeTruthy();
  });

  it("keeps the last measurement when the container collapses", async () => {
    await readyCanvas();
    const measured = component.plotRect().side;

    fixture.nativeElement.style.width = "0px";
    for (let attempt = 0; attempt < 10; attempt++) {
      fixture.detectChanges();
      await new Promise(requestAnimationFrame);
    }

    expect(component.plotRect().side).toBe(measured);
  });

  it("reports the value under the tooltip", () => {
    expect(component.tooltipValue()).toBeNull();

    component.tooltip.set({ row: 0, col: 3, x: 0, y: 0 });
    expect(component.tooltipValue()).toBe(22);
  });

  it("starts the keyboard cursor at the first cell", () => {
    component.onKeyDown(new KeyboardEvent("keydown", { key: "ArrowDown" }));

    expect(component.cursor()).toEqual({ row: 1, col: 0 });
  });

  it("anchors a shift-extended selection on the cursor when nothing is selected", () => {
    component.cursor.set({ row: 2, col: 2 });
    component.onKeyDown(
      new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true })
    );

    expect(component.selectionBoxes()[0]).toEqual({
      rowStart: 2,
      rowEnd: 3,
      colStart: 2,
      colEnd: 2,
    });
  });

  it("falls back to a positional label outside the residue index", () => {
    expect(component.residueLabel(9)).toBe("Token 10");
  });

  it("has nothing to describe without a matrix", () => {
    fixture.componentRef.setInput("matrix", null);
    fixture.detectChanges();

    expect(component.size()).toBe(0);
    expect(component.surfaceLabel()).toBe("Predicted aligned error matrix");
    expect(component.valueAt(0, 0)).toBeNull();

    component.cursor.set({ row: 0, col: 0 });
    expect(component.announcement()).toBe("");
  });

  it("shows a larger external selection even when it includes the old block", () => {
    component.cursor.set({ row: 0, col: 0 });
    component.onKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));
    fixture.componentRef.setInput("highlightedIndices", [0, 2]);
    fixture.detectChanges();

    expect(component.selectionBoxes()).toEqual([
      { rowStart: 0, rowEnd: 0, colStart: 0, colEnd: 0 },
      { rowStart: 2, rowEnd: 2, colStart: 2, colEnd: 2 },
    ]);
  });

  it("draws no chain separators for a single-chain matrix", async () => {
    fixture.componentRef.setInput(
      "residues",
      residues.map((residue) => ({ ...residue, chain: "A" }))
    );
    const canvas = await readyCanvas();

    expect(component.chainSegments().length).toBe(1);
    expect(canvas.style.width).toBeTruthy();
  });

  it("outlines the keyboard cursor when nothing is selected", async () => {
    const canvas = await readyCanvas();
    component.onFocus();
    component.cursor.set({ row: 1, col: 1 });
    for (let attempt = 0; attempt < 5; attempt++) {
      fixture.detectChanges();
      await new Promise(requestAnimationFrame);
    }

    const ratio = canvas.width / parseFloat(canvas.style.width);
    const padding = component.padding();
    const cell = component.plotRect().side / matrix.size;
    const ctx = canvas.getContext("2d")!;

    const band = ctx.getImageData(
      Math.round((padding.left + cell) * ratio),
      Math.round((padding.top + cell - 1) * ratio),
      Math.max(1, Math.round(cell * ratio)),
      Math.max(1, Math.round(3 * ratio))
    ).data;

    let inkPixels = 0;
    for (let i = 0; i < band.length; i += 4) {
      const [r, g, b] = [band[i], band[i + 1], band[i + 2]];
      if (r > 200 && r > g && g > b) inkPixels++;
    }

    expect(inkPixels).toBeGreaterThan(0);
  });

  describe("axis ticks", () => {
    const chain = (start: number, count = 301): ResidueRef[] =>
      Array.from({ length: count }, (_, i) => ({ chain: "A", seq: start + i }));

    const sized = (size: number): PaeMatrix => ({
      size,
      values: new Float32Array(size * size),
      min: 0,
      max: 0,
      mean: 0,
    });

    function labels(residues: ResidueRef[]): string[] {
      fixture.componentRef.setInput("matrix", sized(residues.length));
      fixture.componentRef.setInput("residues", residues);
      fixture.detectChanges();
      return component.axisTicks().map((tick) => tick.label);
    }

    it("labels a single chain with its own residue numbers", () => {
      expect(labels(chain(20))).toEqual([
        "20",
        "50",
        "100",
        "150",
        "200",
        "250",
        "300",
      ]);
      expect(component.numberByResidue()).toBeTrue();
    });

    it("drops the origin mark when a round one is within half a step", () => {
      expect(labels(chain(45))[0]).toBe("50");
    });

    it("counts positions once a second chain restarts the numbering", () => {
      const twoChains = [
        ...chain(1, 200),
        ...Array.from({ length: 101 }, (_, i) => ({ chain: "B", seq: 1 + i })),
      ];

      expect(labels(twoChains)).toEqual([
        "1",
        "50",
        "100",
        "150",
        "200",
        "250",
        "300",
      ]);
      expect(component.numberByResidue()).toBeFalse();
    });

    it("counts positions when a ligand contributes one entry per atom", () => {
      const withLigand = [
        ...chain(1, 300),
        { chain: "B", seq: 1, atom: "C1B" },
      ];

      expect(component.numberByResidue()).toBeFalse();
      expect(labels(withLigand)[0]).toBe("1");
    });

    it("counts positions for a single chain of ligand atoms", () => {
      const atomsOnly = Array.from({ length: 301 }, (_, i) => ({
        chain: "A",
        seq: 1,
        atom: `C${i + 1}`,
      }));

      expect(labels(atomsOnly)).toEqual([
        "1",
        "50",
        "100",
        "150",
        "200",
        "250",
        "300",
      ]);
      expect(component.numberByResidue()).toBeFalse();
    });
  });
});
