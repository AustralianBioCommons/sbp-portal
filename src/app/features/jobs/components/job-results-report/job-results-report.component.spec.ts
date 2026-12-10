import {
  Component,
  input,
  output,
  ChangeDetectionStrategy,
} from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { HttpErrorResponse } from "@angular/common/http";
import { Subject, of, throwError } from "rxjs";

import { JobResultsReportComponent } from "./job-results-report.component";
import { JobResultsTableComponent } from "../job-results-table/job-results-table.component";
import { ResultsService } from "../../services/results.service";
import { MolstarViewerComponent } from "../../../workflows/components/molstar-viewer/molstar-viewer.component";
import type { StructureSource } from "../../../workflows/components/molstar-viewer/structure-viewer.model";
import { ResultFileRef } from "../../shared/prediction-results.utils";

/** Stands in for the real viewer so tests never boot a WebGL context. */
@Component({
  selector: "app-molstar-viewer",
  changeDetection: ChangeDetectionStrategy.Eager,
  template: "",
})
class MolstarViewerStubComponent {
  structureSource = input<StructureSource | null>(null);
  sourceLoading = input(false);
  enableUpload = input(true);
  roundBottomRight = input(false);
  representation = input<"cartoon" | "cartoon-and-sticks">(
    "cartoon-and-sticks"
  );
  colorTheme = input<"default" | "plddt" | "binder-target">("default");
  binderChainId = input("A");
  designLength = input<number | null>(null);
  superposeKey = input("");
  showSequencePanel = input(true);
  enablePicking = input(true);
  hint = input("");
  loadError = output<string>();
  resetCamera(): void {
    /* the real viewer moves the camera; nothing to do without one */
  }
}

const RUN = "11111111-2222-4333-8444-555555555555";
// BindCraft now runs through the same ProteinDJ pipeline as RFdiffusion, so
// both tools share this results format (see rfdiffusion-results.utils.ts).
const STATS_KEY = `${RUN}/results/ranked_designs.csv`;
const RANKED = `${RUN}/results/ranked_designs`;

const files: ResultFileRef[] = [
  {
    label: "ranked_designs.csv",
    key: STATS_KEY,
    url: "https://s3.test/ranked_designs.csv?sig=1",
    category: "stats_csv",
  },
  {
    label: "1_fold_3_seq_0_af2pred.pdb",
    key: `${RANKED}/1_fold_3_seq_0_af2pred.pdb`,
    url: "https://s3.test/1.pdb?sig=1",
    category: "pdb",
  },
  {
    label: "2_fold_0_seq_1_af2pred.pdb",
    key: `${RANKED}/2_fold_0_seq_1_af2pred.pdb`,
    url: "https://s3.test/2.pdb?sig=1",
    category: "pdb",
  },
];

// Columns as the real ranked_designs.csv writes them.
const statsCsv =
  "rank,description,fold_id,seq_id,af2_pae_interaction,af2_iptm," +
  "af2_plddt_overall,af2_plddt_binder,seq_length,sequence\n" +
  "1,fold_3_seq_0_af2pred,3,0,27.06,0.13,91.3,87.18,135,GEMGVHDFLL\n" +
  "2,fold_0_seq_1_af2pred,0,1,27.15,0.11,88.1,72.52,135,GVMSVYDFLL\n";

/** A CA line with the columns where the PDB format fixes them. */
function ca(serial: number, chain: string, seq: number, x: number): string {
  return (
    "ATOM  " +
    String(serial).padStart(5) +
    "  CA  ALA " +
    chain +
    String(seq).padStart(4) +
    "    " +
    x.toFixed(3).padStart(8) +
    "   0.000".padStart(8) +
    "   0.000".padStart(8) +
    "  1.00 82.80           C"
  );
}

/**
 * ProteinDJ order: chain A is the binder, chain B the target. `shift` moves
 * the whole complex, as a fresh prediction would.
 */
function rankedDesignPdb(shift = 0): string {
  return [
    ca(1, "A", 1, 0 + shift),
    ca(2, "A", 2, 10 + shift),
    ca(3, "B", 1, 20 + shift),
    ca(4, "B", 2, 30 + shift),
    ca(5, "B", 3, 5 + shift),
    ca(6, "B", 4, 6 + shift),
  ].join("\n");
}

const PDB = rankedDesignPdb();

describe("JobResultsReportComponent", () => {
  let fixture: ComponentFixture<JobResultsReportComponent>;
  let component: JobResultsReportComponent;
  let resultsService: jasmine.SpyObj<ResultsService>;

  /** Answers each key with its own fixture, so order of requests does not matter. */
  const respondWith = (bodies: Record<string, string>) => {
    resultsService.getResultFileText.and.callFake((_runId, key) =>
      key in bodies
        ? of(bodies[key])
        : throwError(() => new Error(`no fixture for ${key}`))
    );
  };

  const render = (
    inputs: Partial<{
      workflow: string;
      tool: string;
      files: ResultFileRef[];
      filesLoading: boolean;
      filesError: string | null;
    }> = {}
  ) => {
    fixture = TestBed.createComponent(JobResultsReportComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput("runId", RUN);
    fixture.componentRef.setInput(
      "workflow",
      inputs.workflow ?? "de novo design"
    );
    fixture.componentRef.setInput("tool", inputs.tool ?? "BindCraft");
    fixture.componentRef.setInput("files", inputs.files ?? files);
    fixture.componentRef.setInput("filesLoading", inputs.filesLoading ?? false);
    fixture.componentRef.setInput("filesError", inputs.filesError ?? null);
    fixture.detectChanges();
  };

  const viewer = () =>
    fixture.debugElement.query(By.directive(MolstarViewerStubComponent))
      ?.componentInstance as MolstarViewerStubComponent | undefined;

  const table = () =>
    fixture.debugElement.query(By.directive(JobResultsTableComponent))
      ?.componentInstance as JobResultsTableComponent | undefined;

  beforeEach(async () => {
    resultsService = jasmine.createSpyObj<ResultsService>("ResultsService", [
      "getResultFileText",
      "getJobSettingParams",
      "downloadPrediction",
    ]);
    resultsService.getJobSettingParams.and.returnValue(
      of({ runId: RUN, settingParams: {} })
    );
    respondWith({
      [STATS_KEY]: statsCsv,
      [`${RANKED}/1_fold_3_seq_0_af2pred.pdb`]: PDB,
      [`${RANKED}/2_fold_0_seq_1_af2pred.pdb`]: `${PDB}ATOM 2\n`,
    });

    await TestBed.configureTestingModule({
      imports: [JobResultsReportComponent],
      providers: [{ provide: ResultsService, useValue: resultsService }],
    })
      // The real viewer needs WebGL, which the test browser lacks.
      .overrideComponent(JobResultsReportComponent, {
        remove: { imports: [MolstarViewerComponent] },
        add: { imports: [MolstarViewerStubComponent] },
      })
      .compileComponents();
  });

  it("builds the table from the run's stats file", () => {
    render();

    expect(resultsService.getResultFileText).toHaveBeenCalledWith(
      RUN,
      STATS_KEY
    );
    expect(component.rows().length).toBe(2);
    expect(table()!.rows().length).toBe(2);
    expect(table()!.downloadFiles()).toBeNull();
    expect(
      table()!
        .columns()
        .map((column) => column.heading)
    ).toEqual([
      "Rank",
      "PAE Interaction",
      "ipTM",
      "Design Length",
      "Design Sequence",
    ]);
  });

  it("shows the top-ranked design without waiting for a click", () => {
    render();

    expect(component.selectedId()).toBe(component.rows()[0].id);
    expect(viewer()!.structureSource()?.content).toBe(PDB);
    expect(viewer()!.structureSource()?.format).toBe("pdb");
  });

  it("sets the binder apart from the target, in cartoon", () => {
    render();

    expect(viewer()!.colorTheme()).toBe("binder-target");
    expect(viewer()!.representation()).toBe("cartoon");
    // ProteinDJ writes the binder first, so chain A holds it.
    expect(viewer()!.binderChainId()).toBe("A");
  });

  it("names the legend after the target and the selected design", () => {
    render();

    expect(component.chainLegend().map((band) => band.label)).toEqual([
      "Target",
      "fold_3_seq_0_af2pred",
    ]);
    expect(component.chainLegend()[0].color).not.toBe(
      component.chainLegend()[1].color
    );
    const legend = fixture.nativeElement.textContent as string;
    expect(legend).toContain("Target");
    expect(legend).toContain("fold_3_seq_0_af2pred");
  });

  it("renames the binder band as the selection changes", () => {
    render();

    table()!.rowSelected.emit(component.rows()[1]);
    fixture.detectChanges();

    expect(component.chainLegend()[1].label).toBe("fold_0_seq_1_af2pred");
  });

  // --- Keeping the target still between selections ------------------------

  it("tells the viewer which chain the pipeline puts the binder on", () => {
    render();

    expect(viewer()!.binderChainId()).toBe("A");
    // The design's own length is what settles it when chains are ambiguous.
    expect(viewer()!.designLength()).toBe(135);
  });

  it("gives designs of one run a shared key, so they line up on each other", () => {
    render();

    const key = viewer()!.superposeKey();
    expect(key).toBe(RUN);

    table()!.rowSelected.emit(component.rows()[1]);
    fixture.detectChanges();
    expect(viewer()!.superposeKey()).toBe(key);
  });

  it("starts a new key when the run changes", () => {
    render();

    fixture.componentRef.setInput(
      "runId",
      "99999999-2222-4333-8444-555555555555"
    );
    fixture.detectChanges();

    expect(viewer()!.superposeKey()).not.toBe(RUN);
  });

  it("loads the structure of whichever row is selected", () => {
    render();

    table()!.rowSelected.emit(component.rows()[1]);
    fixture.detectChanges();

    expect(resultsService.getResultFileText).toHaveBeenCalledWith(
      RUN,
      `${RANKED}/2_fold_0_seq_1_af2pred.pdb`
    );
    expect(viewer()!.structureSource()?.content).toContain("ATOM 2");
  });

  it("passes the selection back down so the table can mark the row", () => {
    render();

    table()!.rowSelected.emit(component.rows()[1]);
    fixture.detectChanges();

    expect(table()!.selectedId()).toBe(component.rows()[1].id);
  });

  it("clears the viewer for a design with no structure file", () => {
    render({ files: [files[0]] });

    expect(component.rows().length).toBe(2);
    expect(viewer()!.structureSource()).toBeNull();
    expect(fixture.nativeElement.textContent).toContain(
      "No structure file was found for this row"
    );
  });

  it("ignores a superseded structure response", () => {
    const first = new Subject<string>();
    const second = new Subject<string>();
    respondWith({ [STATS_KEY]: statsCsv });
    resultsService.getResultFileText.and.callFake((_runId, key) => {
      if (key === STATS_KEY) return of(statsCsv);
      return key.includes("/1_") ? first : second;
    });

    render();
    table()!.rowSelected.emit(component.rows()[1]);
    fixture.detectChanges();

    // Row 1's structure arrives after row 2 was picked.
    first.next("STALE");
    second.next(PDB);
    fixture.detectChanges();

    expect(viewer()!.structureSource()?.content).toBe(PDB);
  });

  it("keeps the viewer loading while a superseded response finalizes", () => {
    const first = new Subject<string>();
    const second = new Subject<string>();
    resultsService.getResultFileText.and.callFake((_runId, key) => {
      if (key === STATS_KEY) return of(statsCsv);
      return key.includes("/1_") ? first : second;
    });

    render();
    table()!.rowSelected.emit(component.rows()[1]);
    fixture.detectChanges();

    // Row 1's fetch ending must not clear the flag row 2's fetch is holding.
    first.next("STALE");
    first.complete();
    fixture.detectChanges();

    expect(component.structureLoading()).toBeTrue();
    expect(viewer()!.structureSource()).toBeNull();

    // `complete` is what HttpClient does after a body; the flag waits for it.
    second.next(PDB);
    second.complete();
    fixture.detectChanges();

    expect(component.structureLoading()).toBeFalse();
    expect(viewer()!.structureSource()?.content).toBe(PDB);
  });

  it("stops loading when the row picked next has no structure", () => {
    const pending = new Subject<string>();
    resultsService.getResultFileText.and.callFake((_runId, key) =>
      key === STATS_KEY ? of(statsCsv) : pending
    );

    render();

    expect(component.structureLoading()).toBeTrue();

    // A row the table knows nothing about resolves to no structure at all.
    table()!.rowSelected.emit({
      ...component.rows()[0],
      id: "no-such-row",
    });
    fixture.detectChanges();

    expect(component.structureLoading()).toBeFalse();
    expect(viewer()!.structureSource()).toBeNull();
    expect(component.structureError()).toBeNull();
  });

  // ── The designs panel ─────────────────────────────────────────────────────

  /** Width changes on the panel are animated; tests measure the end state. */
  const settleLayout = () => {
    const panel = fixture.nativeElement.querySelector(
      "#report-panel"
    ) as HTMLElement;
    panel.style.transition = "none";
  };

  const divider = () =>
    fixture.nativeElement.querySelector(
      '[role="separator"]'
    ) as HTMLElement | null;

  it("opens beside the viewer, with the table in the panel", () => {
    render();

    // null = following the default share.
    expect(component.panelWidth()).toBeNull();
    expect(component.panelStyleWidth()).toBe("60%");
    expect(divider()).not.toBeNull();
    expect(fixture.nativeElement.querySelector("#report-panel")).not.toBeNull();
    // The panel draws the card, so the table drops its frame.
    expect(table()!.framed()).toBeFalse();
  });

  it("counts the designs in the panel's heading", () => {
    render();
    const heading = () =>
      (
        fixture.nativeElement.querySelector(
          "#report-panel span.flex-1"
        ) as HTMLElement
      ).textContent!.trim();

    expect(component.rows().length).toBe(2);
    expect(heading()).toBe("Ranked designs (2)");
  });

  it("leaves the heading bare when the table has nothing to count", () => {
    respondWith({ [STATS_KEY]: "Rank,Design\n" });
    render();

    expect(component.panelHeading()).toBe("Ranked designs");
  });

  it("hands the viewer the loading state instead of drawing its own", () => {
    const pending = new Subject<string>();
    resultsService.getResultFileText.and.callFake((_runId, key) =>
      key === STATS_KEY ? of(statsCsv) : pending
    );

    render();

    expect(viewer()!.sourceLoading()).toBeTrue();
    // One spinner between the two components, and it is the viewer's.
    expect(fixture.nativeElement.querySelectorAll("app-loading").length).toBe(
      0
    );

    pending.next(PDB);
    pending.complete();
    fixture.detectChanges();

    expect(viewer()!.sourceLoading()).toBeFalse();
  });

  it("takes the clipped panel out of reach while it is closed", () => {
    render();
    const clipped = () =>
      fixture.nativeElement.querySelector(
        "#report-panel .overflow-hidden"
      ) as HTMLElement;
    const close = () =>
      clipped().querySelector('button[title="Close"]') as HTMLButtonElement;

    close().focus();
    expect(document.activeElement).toBe(close());

    component.closePanel();
    fixture.detectChanges();

    expect(clipped().hasAttribute("inert")).toBeTrue();
    // Inert content cannot take focus, so the pill is the first stop. Chrome
    // leaves an already-focused element current, so let go of it first.
    close().blur();
    close().focus();
    expect(document.activeElement).not.toBe(close());

    component.openPanel();
    fixture.detectChanges();

    expect(clipped().hasAttribute("inert")).toBeFalse();
    close().focus();
    expect(document.activeElement).toBe(close());
  });

  it("keeps the reopen pill off the viewer's controls", () => {
    render();
    // The panel animates its width, so measure where it lands, not mid-slide.
    settleLayout();
    component.closePanel();
    fixture.detectChanges();

    const pill = fixture.nativeElement.querySelector(
      "#report-panel button"
    ) as HTMLElement;
    const controls = fixture.nativeElement.querySelector(
      "section div.absolute.right-4"
    ) as HTMLElement;
    const a = pill.getBoundingClientRect();
    const b = controls.getBoundingClientRect();

    // They share this corner; only the vertical offset separates them.
    expect(a.left).toBeLessThan(b.right);
    expect(a.bottom).toBeLessThanOrEqual(b.top);
  });

  it("keeps the panel's close button inside the card on a narrow screen", () => {
    render();
    settleLayout();
    const host = fixture.nativeElement as HTMLElement;

    for (const width of [1200, 560, 420]) {
      host.style.width = `${width}px`;
      fixture.detectChanges();

      const panel = host.querySelector("#report-panel") as HTMLElement;
      const close = panel.querySelector('button[title="Close"]') as HTMLElement;
      // The card clips overflow, so anything past its right edge is lost.
      expect(close.getBoundingClientRect().right).toBeLessThanOrEqual(
        panel.parentElement!.getBoundingClientRect().right + 0.5
      );
    }
    host.style.width = "";
  });

  it("collapses to give the viewer the full width, and reopens", () => {
    render();

    component.closePanel();
    fixture.detectChanges();

    expect(component.panelWidth()).toBe(0);
    expect(component.isPanelOpen()).toBeFalse();
    expect(divider()).toBeNull();
    const pill = fixture.nativeElement.querySelector(
      "#report-panel button"
    ) as HTMLButtonElement;
    expect(pill.textContent).toContain("Ranked designs");

    pill.click();
    fixture.detectChanges();
    // null = following the default share.
    expect(component.panelWidth()).toBeNull();
    expect(component.panelStyleWidth()).toBe("60%");
    expect(divider()).not.toBeNull();
  });

  it("rounds the viewer's corner only once the panel is out of the way", () => {
    render();
    expect(viewer()!.roundBottomRight()).toBeFalse();

    component.closePanel();
    fixture.detectChanges();

    expect(viewer()!.roundBottomRight()).toBeTrue();
  });

  it("reports its rendered width before anything drags it", () => {
    render();
    const panel = fixture.nativeElement.querySelector(
      "#report-panel"
    ) as HTMLElement;

    // The panel follows a share of the container until a drag sets pixels.
    expect(component.panelWidth()).toBeNull();
    expect(divider()!.getAttribute("aria-valuenow")).toBe(
      String(Math.round(panel.offsetWidth))
    );
    expect(divider()!.getAttribute("aria-valuetext")).toBe(
      `${Math.round(panel.offsetWidth)} pixels`
    );
  });

  it("keeps the reported range around the width it reports", () => {
    render();
    divider()!.dispatchEvent(
      new MouseEvent("mousedown", { clientX: 500, bubbles: true })
    );
    document.dispatchEvent(new MouseEvent("mousemove", { clientX: 10_000 }));
    document.dispatchEvent(new MouseEvent("mouseup"));
    fixture.detectChanges();

    const now = Number(divider()!.getAttribute("aria-valuenow"));
    const min = Number(divider()!.getAttribute("aria-valuemin"));
    const max = Number(divider()!.getAttribute("aria-valuemax"));

    expect(now).toBe(component.minPanelWidth);
    expect(min).toBeLessThanOrEqual(now);
    expect(max).toBeGreaterThanOrEqual(now);
  });

  it("drops its drag listeners when destroyed mid-drag", () => {
    render();
    divider()!.dispatchEvent(
      new MouseEvent("mousedown", { clientX: 500, bubbles: true })
    );
    const width = component.panelWidth();

    fixture.destroy();
    document.dispatchEvent(new MouseEvent("mousemove", { clientX: 200 }));

    expect(component.panelWidth()).toBe(width);
  });

  it("resizes by dragging the divider, within its limits", () => {
    render();

    divider()!.dispatchEvent(
      new MouseEvent("mousedown", { clientX: 500, bubbles: true })
    );
    // The drag starts from the measured width.
    document.dispatchEvent(new MouseEvent("mousemove", { clientX: 440 }));
    const widened = component.panelWidth()!;
    expect(widened).toBeGreaterThanOrEqual(component.minPanelWidth);

    document.dispatchEvent(new MouseEvent("mousemove", { clientX: 10_000 }));
    expect(component.panelWidth()).toBe(component.minPanelWidth);

    document.dispatchEvent(new MouseEvent("mousemove", { clientX: -10_000 }));
    expect(component.panelWidth()).toBe(component.maxPanelWidth);

    document.dispatchEvent(new MouseEvent("mouseup"));
    expect(component.isDragging()).toBeFalse();

    // Listeners gone: the panel no longer tracks the pointer.
    const settled = component.panelWidth();
    document.dispatchEvent(new MouseEvent("mousemove", { clientX: 0 }));
    expect(component.panelWidth()).toBe(settled);
  });

  it("resizes from the keyboard too", () => {
    render();

    const press = (key: string) =>
      divider()!.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true })
      );

    press("ArrowLeft");
    const widened = component.panelWidth()!;
    press("ArrowRight");
    expect(component.panelWidth()!).toBeLessThan(widened);
    press("Home");
    expect(component.panelWidth()).toBe(component.maxPanelWidth);
    press("End");
    expect(component.panelWidth()).toBe(component.minPanelWidth);

    press("Escape");
    expect(component.panelWidth()).toBe(component.minPanelWidth);
  });

  // ── Nothing to show ───────────────────────────────────────────────────────

  it("shows the QC message instead of the packaged report when the run has no stats file", () => {
    const unavailable = jasmine.createSpy("unavailable");
    fixture = TestBed.createComponent(JobResultsReportComponent);
    component = fixture.componentInstance;
    component.unavailable.subscribe(unavailable);
    fixture.componentRef.setInput("runId", RUN);
    fixture.componentRef.setInput("workflow", "de novo design");
    fixture.componentRef.setInput("tool", "BindCraft");
    fixture.componentRef.setInput("files", [files[1]]);
    fixture.detectChanges();

    expect(unavailable).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain(
      "No designs passed in silico quality control criteria."
    );
  });

  it("hands over for a de novo tool no adapter is registered for", () => {
    const unavailable = jasmine.createSpy("unavailable");
    fixture = TestBed.createComponent(JobResultsReportComponent);
    component = fixture.componentInstance;
    component.unavailable.subscribe(unavailable);
    fixture.componentRef.setInput("runId", RUN);
    fixture.componentRef.setInput("workflow", "de novo design");
    fixture.componentRef.setInput("tool", "BoltzGen");
    fixture.componentRef.setInput("files", files);
    fixture.detectChanges();

    // No adapter, so nothing is even looked for.
    expect(component.adapter()).toBeNull();
    expect(component.missingResults()).toBeNull();
    expect(unavailable).toHaveBeenCalled();
    expect(resultsService.getResultFileText).not.toHaveBeenCalled();
  });

  it("reports a stats file that could not be read", () => {
    respondWith({});

    render();

    expect(component.resultsError()).toBe("Failed to load the results file.");
    expect(fixture.nativeElement.textContent).toContain(
      "Failed to load the results file."
    );
  });

  it("shows the QC message for a stats file with a header and no designs", () => {
    respondWith({ [STATS_KEY]: "Rank,Design\n" });
    const unavailable = jasmine.createSpy("unavailable");
    fixture = TestBed.createComponent(JobResultsReportComponent);
    component = fixture.componentInstance;
    component.unavailable.subscribe(unavailable);
    fixture.componentRef.setInput("runId", RUN);
    fixture.componentRef.setInput("workflow", "de novo design");
    fixture.componentRef.setInput("tool", "BindCraft");
    fixture.componentRef.setInput("files", files);
    fixture.detectChanges();

    expect(component.resultsEmpty()).toBeTrue();
    expect(component.resultsError()).toBeNull();
    expect(unavailable).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain(
      "No designs passed in silico quality control criteria."
    );
  });

  it("reports a structure file that could not be read", () => {
    respondWith({ [STATS_KEY]: statsCsv });

    render();

    expect(component.structureError()).toBe(
      "Failed to load the structure file."
    );
  });

  it("reports an empty structure file", () => {
    respondWith({
      [STATS_KEY]: statsCsv,
      [`${RANKED}/1_fold_3_seq_0_af2pred.pdb`]: "   ",
    });

    render();

    expect(component.structureError()).toBe("The structure file is empty.");
  });

  it("reports a structure Mol* itself could not parse", () => {
    render();

    viewer()!.loadError.emit("boom");
    fixture.detectChanges();

    expect(component.structureError()).toBe(
      "Failed to load the structure file."
    );
  });

  it("ignores a viewer error once the structure is gone", () => {
    respondWith({ [STATS_KEY]: statsCsv });
    render();
    component.structureError.set(null);

    component.onViewerLoadError();

    expect(component.structureError()).toBeNull();
  });

  it("shows the file error instead of the report", () => {
    render({ filesError: "Failed to load files." });

    expect(fixture.nativeElement.textContent).toContain(
      "Failed to load files."
    );
    expect(table()).toBeUndefined();
  });

  it("waits quietly while the file list is still loading", () => {
    const unavailable = jasmine.createSpy("unavailable");
    fixture = TestBed.createComponent(JobResultsReportComponent);
    component = fixture.componentInstance;
    component.unavailable.subscribe(unavailable);
    fixture.componentRef.setInput("runId", RUN);
    fixture.componentRef.setInput("workflow", "de novo design");
    fixture.componentRef.setInput("tool", "BindCraft");
    fixture.componentRef.setInput("files", []);
    fixture.componentRef.setInput("filesLoading", true);
    fixture.detectChanges();

    expect(unavailable).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain("Loading results...");
  });

  // --- RFdiffusion, whose designs live inside one tarball -------------------

  describe("an RFdiffusion run", () => {
    const RFD_CSV = `${RUN}/results/ranked_designs.csv`;
    const RFD_DESIGN = `${RUN}/results/ranked_designs/1_fold_3_seq_0_af2pred.pdb`;

    const rfdFiles: ResultFileRef[] = [
      {
        label: "ranked_designs.csv",
        key: RFD_CSV,
        url: "https://s3.test/ranked_designs.csv?sig=1",
        category: "stats_csv",
      },
      {
        label: "1_fold_3_seq_0_af2pred.pdb",
        key: RFD_DESIGN,
        url: "https://s3.test/1.pdb?sig=1",
        category: "pdb",
      },
    ];

    // Columns as the real ranked_designs.csv writes them.
    const rfdCsv =
      "rank,description,fold_id,seq_id,af2_pae_interaction,af2_iptm," +
      "af2_plddt_overall,af2_plddt_binder,seq_length,sequence\n" +
      "1,fold_3_seq_0_af2pred,3,0,27.06,0.13,91.3,87.18,10,GEMGVHDFLL\n" +
      "2,fold_0_seq_1_af2pred,0,1,27.15,0.11,88.1,72.52,10,GVMSVYDFLL\n";

    const renderRfd = () => {
      respondWith({ [RFD_CSV]: rfdCsv, [RFD_DESIGN]: PDB });
      render({ tool: "RFdiffusion", files: rfdFiles });
    };

    it("builds the table from the ranked designs csv", () => {
      renderRfd();

      expect(resultsService.getResultFileText).toHaveBeenCalledWith(
        RUN,
        RFD_CSV
      );
      expect(component.rows().length).toBe(2);
      expect(
        table()!
          .columns()
          .map((column) => column.heading)
      ).toEqual([
        "Rank",
        "PAE Interaction",
        "ipTM",
        "Design Length",
        "Design Sequence",
      ]);
    });

    it("sets apart chain A, the opposite chain to BindCraft's", () => {
      renderRfd();

      // ProteinDJ diffuses the binder first; BindCraft writes the target first.
      expect(viewer()!.binderChainId()).toBe("A");
      expect(component.chainLegend()[0].label).toBe("Target");
      expect(component.chainLegend()[1].label).toBe("fold_3_seq_0_af2pred");
    });

    it("reads the design's own published file", () => {
      renderRfd();

      // The top-ranked design is selected on load.
      expect(resultsService.getResultFileText).toHaveBeenCalledWith(
        RUN,
        RFD_DESIGN
      );
      expect(viewer()!.structureSource()?.content).toContain("ATOM");
    });

    it("still shows the table when no design file was published", () => {
      respondWith({ [RFD_CSV]: rfdCsv });
      render({ tool: "RFdiffusion", files: [rfdFiles[0]] });

      expect(component.rows().length).toBe(2);
      expect(component.resultsError()).toBeNull();
      expect(component.selectedRow()?.structure).toBeNull();
      expect(fixture.nativeElement.textContent).toContain(
        "No structure file was found for this row."
      );
    });

    it("names the ranked csv when the run never produced one", () => {
      respondWith({});
      fixture = TestBed.createComponent(JobResultsReportComponent);
      component = fixture.componentInstance;
      fixture.componentRef.setInput("runId", RUN);
      fixture.componentRef.setInput("workflow", "de novo design");
      fixture.componentRef.setInput("tool", "RFdiffusion");
      fixture.componentRef.setInput("files", []);
      fixture.detectChanges();

      expect(component.missingResults()).toBe("ranked_designs.csv");
      expect(component.noResultsAvailable()).toBeTrue();
    });
  });
  // ── Interaction screening ──────────────────────────────────────────────────

  describe("an interaction screening run", () => {
    const IS_CSV = `${RUN}/collect/boltz_confidence_scores_full.csv`;
    const IS_CIF = `${RUN}/boltz_predictions/cif/seq1-seq3_model_0.cif`;

    const isFiles: ResultFileRef[] = [
      {
        key: IS_CSV,
        label: "boltz_confidence_scores_full.csv",
        url: `https://s3.test/${IS_CSV}`,
        category: "stats_csv",
      },
      {
        key: IS_CIF,
        label: "seq1-seq3_model_0.cif",
        url: `https://s3.test/${IS_CIF}`,
        category: "pdb",
      },
    ];

    // Two pairs scored, one kept: the score filter dropped the other.
    const isCsv = [
      "id,model_input_id,iptm,ptm,int_chain_map,str_chain_map",
      "seq1-seq3,seq1-seq3,0.58,0.68,0:1,A:B",
      "seq1-seq4,seq1-seq4,0.11,0.42,0:1,A:B",
    ].join("\n");

    const renderIs = (files = isFiles) =>
      render({ workflow: "interaction screening", tool: "boltz", files });

    it("lists only the pairs a structure was published for", () => {
      respondWith({ [IS_CSV]: isCsv, [IS_CIF]: PDB });
      renderIs();

      expect(component.rows().map((row) => row.id)).toEqual(["seq1-seq3"]);
      expect(component.columns().map((column) => column.heading)).toEqual([
        "Query ID",
        "Target ID",
        "ipSAE",
        "ipTM",
        "pTM",
      ]);
    });

    it("downloads the pair's structure and PAE as one ZIP", () => {
      respondWith({ [IS_CSV]: isCsv, [IS_CIF]: PDB });
      const pending = new Subject<Blob>();
      resultsService.downloadPrediction.and.returnValue(pending);
      spyOn(URL, "createObjectURL").and.returnValue("blob:zip");
      const click = spyOn(HTMLAnchorElement.prototype, "click");
      renderIs([isFiles[0], { ...isFiles[1], label: "Structure PDB" }]);

      const button = fixture.nativeElement.querySelector(
        "app-job-results-table tbody button"
      ) as HTMLButtonElement;
      button.click();
      fixture.detectChanges();
      expect(resultsService.downloadPrediction).toHaveBeenCalledOnceWith(
        RUN,
        IS_CIF
      );
      expect(button.disabled).toBeTrue();
      const zip = new Blob(["zip"]);
      pending.next(zip);
      pending.complete();
      fixture.detectChanges();
      expect(
        (click.calls.mostRecent().object as HTMLAnchorElement).download
      ).toBe("seq1-seq3_model_0.zip");
      expect(button.disabled).toBeFalse();
    });

    it("shows the selected pair's complex, coloured query against target", () => {
      respondWith({ [IS_CSV]: isCsv, [IS_CIF]: PDB });
      renderIs();

      expect(viewer()!.colorTheme()).toBe("binder-target");
      expect(viewer()!.binderChainId()).toBe("A");
      expect(viewer()!.structureSource()?.format).toBe("mmcif");
      // Named after the selected pair's own ids, not generic roles.
      expect(component.chainLegend().map((band) => band.label)).toEqual([
        "seq1",
        "seq3",
      ]);
    });

    it("does not line the complexes up on each other", () => {
      respondWith({ [IS_CSV]: isCsv, [IS_CIF]: PDB });
      renderIs();

      expect(component.superposeKey()).toBe("");
    });

    it("heads the panel with the interactions it kept", () => {
      respondWith({ [IS_CSV]: isCsv, [IS_CIF]: PDB });
      renderIs();

      expect(component.panelHeading()).toBe("Interactions (1)");
    });

    it("says so, without failing, when nothing passed the score filter", () => {
      respondWith({ [IS_CSV]: isCsv });
      renderIs([isFiles[0]]);

      expect(component.rows()).toEqual([]);
      expect(component.resultsError()).toBeNull();
      expect(component.noResultsAvailable()).toBeTrue();
      expect(fixture.nativeElement.textContent).toContain(
        "No high confidence interactions were identified."
      );
    });

    it("says the same when the run published no scores table at all", () => {
      respondWith({});
      renderIs([]);

      expect(component.resultsError()).toBeNull();
      expect(component.noResultsAvailable()).toBeTrue();
      expect(fixture.nativeElement.textContent).toContain(
        "No high confidence interactions were identified."
      );
    });
  });
  // ── Bulk prediction ────────────────────────────────────────────────────────

  describe("a bulk prediction run", () => {
    const BP_CSV = `${RUN}/collect/boltz_confidence_scores_full.csv`;
    const BP_CIF = `${RUN}/boltz_predictions/cif/protein1_model_0.cif`;

    const bpFiles: ResultFileRef[] = [
      {
        key: BP_CSV,
        label: "boltz_confidence_scores_full.csv",
        url: `https://s3.test/${BP_CSV}`,
        category: "stats_csv",
      },
      {
        key: BP_CIF,
        label: "protein1_model_0.cif",
        url: `https://s3.test/${BP_CIF}`,
        category: "pdb",
      },
    ];

    // Two sequences scored, one kept: the score filter dropped the other.
    const bpCsv = [
      "id,model_input_id,iptm,ptm,int_chain_map,str_chain_map",
      "protein1,protein1,,0.91,0:1,A:B",
      "protein2,protein2,,0.12,0:1,A:B",
    ].join("\n");

    const renderBp = (files = bpFiles) =>
      render({ workflow: "bulk prediction", tool: "boltz", files });

    it("lists only the sequences a structure was published for", () => {
      respondWith({ [BP_CSV]: bpCsv, [BP_CIF]: PDB });
      renderBp();

      expect(component.rows().map((row) => row.id)).toEqual(["protein1"]);
      expect(component.columns().map((column) => column.heading)).toEqual([
        "Query ID",
        "pTM",
        "pLDDT",
      ]);
    });

    it("shows missing PAE errors and clears them when the run changes", () => {
      respondWith({ [BP_CSV]: bpCsv, [BP_CIF]: PDB });
      resultsService.downloadPrediction.and.returnValue(
        throwError(() => new HttpErrorResponse({ status: 404 }))
      );
      renderBp();
      component.downloadPrediction(bpFiles[1]);
      fixture.detectChanges();
      expect(
        fixture.nativeElement.querySelector('[role="alert"]').textContent
      ).toContain("matching PAE files are unavailable");
      expect(component.downloadingKey()).toBeNull();
      fixture.componentRef.setInput("runId", "second-run");
      fixture.detectChanges();
      expect(component.downloadError()).toBeNull();
    });

    it("cancels pending downloads when the run changes", () => {
      respondWith({ [BP_CSV]: bpCsv, [BP_CIF]: PDB });
      const pending = new Subject<Blob>();
      resultsService.downloadPrediction.and.returnValue(pending);
      renderBp();
      component.downloadPrediction(bpFiles[1]);
      fixture.componentRef.setInput("runId", "second-run");
      fixture.detectChanges();
      expect(pending.observed).toBeFalse();
      expect(component.downloadingKey()).toBeNull();
    });

    it("previews the row's own structure file", () => {
      respondWith({ [BP_CSV]: bpCsv, [BP_CIF]: PDB });
      renderBp();

      expect(resultsService.getResultFileText).toHaveBeenCalledWith(
        RUN,
        BP_CIF
      );
      expect(viewer()!.structureSource()?.content).toBe(PDB);
      expect(viewer()!.structureSource()?.format).toBe("mmcif");
    });

    it("colours by confidence, and keys the viewer on pLDDT", () => {
      respondWith({ [BP_CSV]: bpCsv, [BP_CIF]: PDB });
      renderBp();

      expect(viewer()!.colorTheme()).toBe("plddt");
      expect(component.chainLegend()).toEqual([]);
      const key = fixture.nativeElement.textContent as string;
      expect(key).toContain("Very high");
      expect(key).toContain("pLDDT ≤ 50");
    });

    it("says so, without failing, when nothing passed the score filter", () => {
      respondWith({ [BP_CSV]: bpCsv });
      renderBp([bpFiles[0]]);

      expect(component.rows()).toEqual([]);
      expect(component.resultsError()).toBeNull();
      expect(component.noResultsAvailable()).toBeTrue();
      expect(fixture.nativeElement.textContent).toContain(
        "No high confidence predictions were identified."
      );
    });

    it("says the same when the run published no scores table at all", () => {
      respondWith({});
      renderBp([]);

      expect(component.resultsError()).toBeNull();
      expect(component.noResultsAvailable()).toBeTrue();
      expect(fixture.nativeElement.textContent).toContain(
        "No high confidence predictions were identified."
      );
    });
  });
});
