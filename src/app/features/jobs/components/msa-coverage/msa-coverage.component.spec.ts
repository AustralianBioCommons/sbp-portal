import { ComponentFixture, TestBed } from "@angular/core/testing";

import { MsaCoverageComponent } from "./msa-coverage.component";
import { parseMsaCoverage } from "../../shared/prediction-results.utils";

/** 3 sequences over 4 positions; 21 is the gap token. */
const coverage = parseMsaCoverage("1\t2\t3\t4\n1\t2\t21\t21\n21\t21\t3\t4\n");

describe("MsaCoverageComponent", () => {
  let fixture: ComponentFixture<MsaCoverageComponent>;
  let component: MsaCoverageComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MsaCoverageComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MsaCoverageComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput("coverage", coverage);
    fixture.detectChanges();
  });

  const waitForDraw = async (canvas: HTMLCanvasElement) => {
    for (let attempt = 0; attempt < 25 && !canvas.style.width; attempt++) {
      fixture.detectChanges();
      await new Promise(requestAnimationFrame);
    }
    expect(canvas.style.width).toBeTruthy();
  };

  it("creates", () => {
    expect(component).toBeTruthy();
  });

  it("describes the alignment for assistive technology", () => {
    expect(component.summary()).toBe(
      "Multiple sequence alignment coverage: 3 sequences across 4 residue positions."
    );
  });

  it("clears a disjoint selection from its rightmost band and returns focus to the plot", async () => {
    const host: HTMLElement = fixture.nativeElement;
    const handle = () =>
      host.querySelector<HTMLButtonElement>(
        'button[aria-label="Clear selection"]'
      );
    fixture.componentRef.setInput("highlightedIndices", [0, 2]);
    await waitForDraw(host.querySelector("canvas")!);
    expect(handle()).toBeNull();

    fixture.componentRef.setInput("proteinPositions", [[0], [1], [2], [3]]);
    fixture.componentRef.setInput("columnResidues", [
      { chain: "A", seq: 1, code: "D" },
      { chain: "A", seq: 2, code: "C" },
      { chain: "A", seq: 3, code: "E" },
      { chain: "A", seq: 4, code: "F" },
    ]);
    fixture.detectChanges();
    expect(handle()).toBeNull();

    fixture.componentRef.setInput("columnResidues", [
      { chain: "A", seq: 1, code: "C" },
      { chain: "A", seq: 2, code: "D" },
      { chain: "A", seq: 3, code: "E" },
      { chain: "A", seq: 4, code: "F" },
    ]);
    fixture.detectChanges();
    const plot = host.querySelector<HTMLElement>('[role="slider"]')!;
    const bounds = plot.getBoundingClientRect();
    const button = handle()!;
    const corner = button.getBoundingClientRect();
    expect(corner.left + corner.width / 2).toBeCloseTo(
      bounds.left + bounds.width * 0.75,
      0
    );
    expect(corner.top).toBeCloseTo(bounds.top + 1, 0);

    const select = jasmine.createSpy("selectionChange");
    component.selectionChange.subscribe((indices) => {
      select(indices);
      fixture.componentRef.setInput("highlightedIndices", indices);
    });
    button.focus();
    button.click();
    fixture.detectChanges();
    expect(select).toHaveBeenCalledOnceWith([]);
    expect(handle()).toBeNull();
    expect(document.activeElement).toBe(plot);
  });

  it("tracks the cell under the pointer even when the tooltip overlaps it", () => {
    const msa = parseMsaCoverage("1 2 5 4\n1 9 21 4\n1 2 5 2");
    fixture.componentRef.setInput("coverage", msa);
    fixture.componentRef.setInput("proteinPositions", [[0], [1], [4], [5]]);
    fixture.componentRef.setInput("columnResidues", [
      { chain: "A", seq: 1, code: "C" },
      { chain: "A", seq: 2, code: "D" },
      { chain: "C", seq: 8, code: "G", name: "GLY" },
      { chain: "C", seq: 9, code: "F" },
    ]);
    fixture.detectChanges();

    const host: HTMLElement = fixture.nativeElement;
    const plot = host.querySelector<HTMLElement>('[role="slider"]')!;
    const tip = () => host.querySelector<HTMLElement>('[role="tooltip"]');
    const lines = () =>
      Array.from(tip()!.children, (line) => line.textContent?.trim());
    spyOn(plot, "getBoundingClientRect").and.returnValue(
      new DOMRect(40, 10, 400, 300)
    );
    const select = jasmine.createSpy("selectionChange");
    component.selectionChange.subscribe(select);

    const move = (clientY: number, target: Element = plot) => {
      target.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: 290,
          clientY,
        })
      );
      fixture.detectChanges();
    };
    move(250);
    expect(lines()).toEqual(["C:8 GLY — 50% identity", "Gap"]);
    const firstY = tip()!.style.getPropertyValue("--pointer-y");
    move(235);
    expect(tip()!.style.getPropertyValue("--pointer-y")).not.toBe(firstY);
    const hoveredY = tip()!.style.getPropertyValue("--pointer-y");
    move(150, tip()!.firstElementChild!);
    expect(lines()).toEqual([
      "C:8 GLY — 75% identity",
      "Value 0.75 · coverage 2/3",
    ]);
    expect(tip()!.style.getPropertyValue("--pointer-y")).toBe(hoveredY);
    plot.dispatchEvent(new PointerEvent("pointerleave"));
    fixture.detectChanges();
    expect(tip()).toBeNull();
    expect(select).not.toHaveBeenCalled();
  });

  it("inspects unmapped positions by keyboard using the full alignment depth", () => {
    // Two displayed rows from a deeper alignment.
    fixture.componentRef.setInput("coverage", {
      ...coverage,
      sequences: 2,
      totalSequences: 3000,
      covered: coverage.covered.slice(0, 8),
      identity: coverage.identity.slice(0, 2),
      perPosition: Uint32Array.of(2400, 2400, 2000, 2000),
    });
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    const plot = host.querySelector<HTMLElement>('[role="application"]')!;
    const key = (key: string) => {
      plot.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      fixture.detectChanges();
    };
    const select = jasmine.createSpy("selectionChange");
    component.selectionChange.subscribe(select);
    plot.focus();
    key("End");
    const tip = host.querySelector('[role="tooltip"]')!;
    expect(tip.textContent).toContain("Pos 4 — 100% identity");
    expect(tip.textContent).toContain("Value 1.00 · coverage 2000/3000");
    key("PageDown");
    expect(tip.lastElementChild?.textContent?.trim()).toBe("Gap");
    key("Enter");
    key("Escape");
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    expect(select).not.toHaveBeenCalled();
  });

  it("uses the alignment's identity value in the tooltip", () => {
    const query = Array<string>(224).fill("1");
    const match = [...query.slice(0, 113), ...Array<string>(111).fill("2")];
    fixture.componentRef.setInput(
      "coverage",
      parseMsaCoverage([query, match].map((row) => row.join("\t")).join("\n"))
    );
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    const plot = host.querySelector<HTMLElement>('[role="application"]')!;
    plot.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown" }));
    fixture.detectChanges();
    const tip = plot.querySelector('[role="tooltip"]')!;
    expect(tip.textContent).toContain("50% identity");
    expect(tip.textContent).toContain("Value 0.50");
  });

  it("keeps the tooltip inside a narrow plot at either edge", async () => {
    const host: HTMLElement = fixture.nativeElement;
    host.style.width = "260px";
    await waitForDraw(host.querySelector("canvas")!);
    const plot = host.querySelector<HTMLElement>('[role="application"]')!;
    const bounds = plot.getBoundingClientRect();
    for (const [clientX, clientY] of [
      [bounds.left + 1, bounds.top + 1],
      [bounds.right - 1, bounds.bottom - 1],
    ]) {
      plot.dispatchEvent(new PointerEvent("pointermove", { clientX, clientY }));
      fixture.detectChanges();
      const tip = plot
        .querySelector('[role="tooltip"]')!
        .getBoundingClientRect();
      expect(tip.left).toBeGreaterThanOrEqual(bounds.left);
      expect(tip.right).toBeLessThanOrEqual(bounds.right);
      expect(tip.top).toBeGreaterThanOrEqual(bounds.top);
      expect(tip.bottom).toBeLessThanOrEqual(bounds.bottom);
    }
  });

  const measuredColumn = (canvas: HTMLCanvasElement): HTMLElement => {
    const column = canvas.closest(".overflow-hidden");
    expect(column).not.toBeNull();
    return column as HTMLElement;
  };

  it("draws within its container", async () => {
    const host: HTMLElement = fixture.nativeElement;
    host.style.width = "360px";
    const canvas: HTMLCanvasElement = host.querySelector("canvas")!;
    await waitForDraw(canvas);

    const column = measuredColumn(canvas);
    expect(canvas.offsetWidth).toBeGreaterThan(0);
    expect(canvas.offsetWidth).toBeLessThanOrEqual(column.clientWidth);
    expect(column.scrollWidth).toBeLessThanOrEqual(column.clientWidth);
  });

  it("centres the plot in a column wider than its cap when asked", async () => {
    fixture.componentRef.setInput("centered", true);
    const host: HTMLElement = fixture.nativeElement;
    host.style.width = "1400px";
    const canvas: HTMLCanvasElement = host.querySelector("canvas")!;
    await waitForDraw(canvas);

    const column = measuredColumn(canvas);
    const slack = column.clientWidth - canvas.offsetWidth;
    expect(slack).toBeGreaterThan(0);
    expect(canvas.getBoundingClientRect().left).toBeCloseTo(
      column.getBoundingClientRect().left + slack / 2,
      0
    );
  });

  it("leaves the plot at the left edge by default", async () => {
    const host: HTMLElement = fixture.nativeElement;
    host.style.width = "1400px";
    const canvas: HTMLCanvasElement = host.querySelector("canvas")!;
    await waitForDraw(canvas);

    const column = measuredColumn(canvas);
    expect(canvas.getBoundingClientRect().left).toBeCloseTo(
      column.getBoundingClientRect().left,
      0
    );
  });

  it("uses matplotlib's reversed rainbow for identity", async () => {
    const host: HTMLElement = fixture.nativeElement;
    host.style.width = "420px";
    const canvas: HTMLCanvasElement = host.querySelector("canvas")!;
    await waitForDraw(canvas);

    const ratio = canvas.width / parseFloat(canvas.style.width);
    const ctx = canvas.getContext("2d")!;
    const plot = component.plotRect();

    const px = ctx.getImageData(
      Math.round((plot.left + 4) * ratio),
      Math.round((plot.top + 4) * ratio),
      1,
      1
    ).data;

    expect(px[0]).toBe(128);
    expect(px[1]).toBe(0);
    expect(px[2]).toBe(255);
  });

  it("builds the legend from the same ramp as the cells", () => {
    expect(component.identityGradient).toContain("rgb(255 0 0)");
    expect(component.identityGradient).toContain("rgb(128 0 255)");
  });

  it("renders an error instead of the plot", () => {
    fixture.componentRef.setInput("errorMessage", "Bad alignment");
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain("Bad alignment");
  });

  it("reports when no alignment is available", () => {
    fixture.componentRef.setInput("coverage", null);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain("No alignment");
  });

  const settle = async () => {
    for (let attempt = 0; attempt < 10; attempt++) {
      fixture.detectChanges();
      await new Promise(requestAnimationFrame);
    }
  };

  it("keeps the plot at its capped width as the container grows", async () => {
    const host: HTMLElement = fixture.nativeElement;
    host.style.width = "1200px";
    const canvas: HTMLCanvasElement = host.querySelector("canvas")!;
    await waitForDraw(canvas);
    const capped = component.plotRect().width;

    host.style.width = "1600px";
    await settle();

    expect(component.plotRect().width).toBe(capped);
  });

  it("keeps the last measurement when the container collapses", async () => {
    const host: HTMLElement = fixture.nativeElement;
    host.style.width = "480px";
    const canvas: HTMLCanvasElement = host.querySelector("canvas")!;
    await waitForDraw(canvas);
    const measured = component.plotRect().width;

    host.style.width = "0px";
    await settle();

    expect(component.plotRect().width).toBe(measured);
  });

  it("labels both axes from zero", async () => {
    const host: HTMLElement = fixture.nativeElement;
    host.style.width = "480px";
    const canvas: HTMLCanvasElement = host.querySelector("canvas")!;
    await waitForDraw(canvas);

    const plot = component.plotRect();
    expect(plot.left).toBeGreaterThan(0);
    expect(parseFloat(canvas.style.height)).toBeGreaterThan(plot.height);
  });
});
