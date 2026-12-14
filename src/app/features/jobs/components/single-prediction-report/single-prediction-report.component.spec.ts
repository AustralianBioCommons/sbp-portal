import {
  Component,
  input,
  output,
  ChangeDetectionStrategy,
} from "@angular/core";
import {
  ComponentFixture,
  DeferBlockBehavior,
  DeferBlockState,
  TestBed,
} from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { Subject, of, throwError } from "rxjs";

import { SinglePredictionReportComponent } from "./single-prediction-report.component";
import { PaeMatrixComponent } from "../pae-matrix/pae-matrix.component";
import { ResultsService } from "../../services/results.service";
import { MolstarViewerComponent } from "../../../workflows/components/molstar-viewer/molstar-viewer.component";
import type { StructureSource } from "../../../workflows/components/molstar-viewer/structure-viewer.model";
import {
  ResidueRef,
  ResultFileRef,
} from "../../shared/prediction-results.utils";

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
  selectionRequest = input<{ tokens: string } | null>(null);
  representation = input<"cartoon" | "cartoon-and-sticks">(
    "cartoon-and-sticks"
  );
  colorTheme = input<"default" | "plddt" | "chain-id">("default");
  showSequencePanel = input(true);
  enablePicking = input(true);
  isolateSelection = input(false);
  hint = input("");
  residueIndexDetected = output<ResidueRef[]>();
  chainColorsDetected = output<ReadonlyMap<string, string>>();
  loadError = output<string>();
  resetCamera(): void {
    /* the real viewer moves the camera; nothing to do without one */
  }
}

const STRUCTURE_KEY = "run-1/boltz/top_ranked_structures/sample.cif";
const PAE_KEY = "run-1/boltz/sample/paes/sample_0_pae.tsv";

const files: ResultFileRef[] = [
  {
    label: "sample.cif",
    key: STRUCTURE_KEY,
    url: "https://s3.test/sample.cif?sig=1",
    category: "pdb",
  },
  {
    label: "sample_0_pae.tsv",
    key: PAE_KEY,
    url: "https://s3.test/sample_0_pae.tsv?sig=1",
    category: "stats_csv",
  },
  {
    label: "sample_report.html",
    key: "run-1/reports/sample_report.html",
    url: "https://s3.test/sample_report.html?sig=1",
    category: "report",
  },
];

const residues: ResidueRef[] = [
  { chain: "A", seq: 1 },
  { chain: "A", seq: 2 },
  { chain: "A", seq: 3 },
];

const PTM_KEY = "run-1/boltz/sample/sample_ptm.tsv";
const IPTM_KEY = "run-1/boltz/sample/sample_iptm.tsv";

const scoreFiles: ResultFileRef[] = [
  {
    label: "sample_ptm.tsv",
    key: PTM_KEY,
    url: "https://s3.test/sample_ptm.tsv?sig=1",
    category: "stats_csv",
  },
  {
    label: "sample_iptm.tsv",
    key: IPTM_KEY,
    url: "https://s3.test/sample_iptm.tsv?sig=1",
    category: "stats_csv",
  },
];

const MSA_KEY = "run-1/mmseqs/sample_boltz_msa.tsv";
const IPSAE_KEY = "run-1/boltz/sample/sample_chainwise_ipsae.tsv";

const msaFile: ResultFileRef = {
  label: "sample_boltz_msa.tsv",
  key: MSA_KEY,
  url: "https://s3.test/sample_boltz_msa.tsv?sig=1",
  category: "stats_csv",
};

const ipsaeFile: ResultFileRef = {
  label: "sample_chainwise_ipsae.tsv",
  key: IPSAE_KEY,
  url: "https://s3.test/sample_chainwise_ipsae.tsv?sig=1",
  category: "stats_csv",
};

const CHAIN_IPTM_KEY = "run-1/boltz/sample/sample_chainwise_iptm.tsv";

const chainIptmFile: ResultFileRef = {
  label: "sample_chainwise_iptm.tsv",
  key: CHAIN_IPTM_KEY,
  url: "https://s3.test/sample_chainwise_iptm.tsv?sig=1",
  category: "stats_csv",
};

const CHAIN_PTM_KEY = "run-1/boltz/sample/sample_chainwise_ptm.tsv";
const chainPtmFile: ResultFileRef = {
  label: "sample_chainwise_ptm.tsv",
  key: CHAIN_PTM_KEY,
  url: "https://s3.test/sample_chainwise_ptm.tsv?sig=1",
  category: "stats_csv",
};

const MSA_TSV = "1\t2\t3\n1\t21\t3\n";
const IPSAE_TSV = "\t0\r\nA:B\t0.2000\r\nA:C\t0.8000\r\n";
const CHAIN_IPTM_TSV = "\t0\r\nA:B\t0.6000\r\n";

const PAE_TSV = "0\t1\t2\n1\t0\t3\n2\t3\t0";
const STRUCTURE_TEXT = "data_sample\n_entry.id sample\n";

describe("SinglePredictionReportComponent", () => {
  let fixture: ComponentFixture<SinglePredictionReportComponent>;
  let component: SinglePredictionReportComponent;
  let resultsService: jasmine.SpyObj<ResultsService>;

  const render = (fileList: ResultFileRef[] = files) => {
    fixture = TestBed.createComponent(SinglePredictionReportComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput("runId", "run-1");
    fixture.componentRef.setInput("files", fileList);
    fixture.detectChanges();
  };

  const renderViewer = async () => {
    const [block] = await fixture.getDeferBlocks();
    await block.render(DeferBlockState.Complete);
  };

  const revealMsa = async () => {
    const [, chart] = await fixture.getDeferBlocks();
    await chart.render(DeferBlockState.Complete);
    fixture.detectChanges();
  };

  beforeEach(async () => {
    resultsService = jasmine.createSpyObj("ResultsService", [
      "getResultFileText",
    ]);
    resultsService.getResultFileText.and.callFake((_runId, key) => {
      if (key === PAE_KEY) return of(PAE_TSV);
      if (key === PTM_KEY) return of("0\t0.287\r\n");
      if (key === IPTM_KEY) return of("0\t0.274\r\n");
      if (key === MSA_KEY) return of(MSA_TSV);
      if (key === IPSAE_KEY) return of(IPSAE_TSV);
      if (key === CHAIN_IPTM_KEY) return of(CHAIN_IPTM_TSV);
      if (key === CHAIN_PTM_KEY) return of("\t0\nA:A\t0.91\n");
      return of(STRUCTURE_TEXT);
    });

    await TestBed.configureTestingModule({
      deferBlockBehavior: DeferBlockBehavior.Manual,
      imports: [SinglePredictionReportComponent],
      providers: [{ provide: ResultsService, useValue: resultsService }],
    })
      .overrideComponent(SinglePredictionReportComponent, {
        remove: { imports: [MolstarViewerComponent] },
        add: { imports: [MolstarViewerStubComponent] },
      })
      .compileComponents();
  });

  // --- Artifact discovery and loading ---------------------------------------

  it("picks the structure and PAE artifacts out of the files list", () => {
    render();

    expect(component.structureArtifact()?.key).toBe(STRUCTURE_KEY);
    expect(component.structureArtifact()?.format).toBe("mmcif");
    expect(component.paeArtifact()?.key).toBe(PAE_KEY);
  });

  it("loads both artifacts through the API using their object keys", () => {
    render();

    expect(resultsService.getResultFileText).toHaveBeenCalledWith(
      "run-1",
      STRUCTURE_KEY
    );
    expect(resultsService.getResultFileText).toHaveBeenCalledWith(
      "run-1",
      PAE_KEY
    );
  });

  it("hands the fetched structure to the viewer with its format", () => {
    render();

    expect(component.structureSource()).toEqual({
      content: STRUCTURE_TEXT,
      format: "mmcif",
      label: "sample.cif",
    });
    expect(fixture.nativeElement.textContent).not.toContain("Loading results");
  });

  it("switches legends without moving the viewer or resetting its selection", async () => {
    render();
    await renderViewer();
    const element: HTMLElement = fixture.nativeElement;
    element.style.display = "block";
    element.style.width = "320px";
    const viewer = fixture.debugElement.query(
      By.directive(MolstarViewerStubComponent)
    ).componentInstance as MolstarViewerStubComponent;
    const plddt = element.querySelector<HTMLInputElement>(
      'input[value="plddt"]'
    )!;
    const chain = element.querySelector<HTMLInputElement>(
      'input[value="chain-id"]'
    )!;
    const source = viewer.structureSource();
    const requestCount = resultsService.getResultFileText.calls.count();
    const colors = new Map(
      [..."ABCDEFGHIJKLMNOPQRST"].map((id) => [id, "#123456"])
    );
    viewer.chainColorsDetected.emit(colors);
    component.onResidueIndexDetected(residues);
    component.onMatrixSelectionChange([0, 1]);
    fixture.detectChanges();
    const selection = viewer.selectionRequest();
    const plddtLegend = element.querySelector("app-plddt-legend")!;
    const chainLegend = element.querySelector(
      '[aria-label="Chain color legend"]'
    )!;
    const viewerElement = element.querySelector("app-molstar-viewer")!;
    const viewerBounds = viewerElement.getBoundingClientRect();

    expect(viewer.colorTheme()).toBe("plddt");
    expect(plddt.checked).toBeTrue();
    expect(chain.checked).toBeFalse();
    expect(plddtLegend.getAttribute("aria-hidden")).toBe("false");
    expect(chainLegend.getAttribute("aria-hidden")).toBe("true");
    expect(viewerBounds.height).toBeGreaterThan(0);

    chain.click();
    fixture.detectChanges();

    expect(viewer.colorTheme()).toBe("chain-id");
    expect(plddt.checked).toBeFalse();
    expect(chain.checked).toBeTrue();
    expect(plddtLegend.getAttribute("aria-hidden")).toBe("true");
    expect(chainLegend.getAttribute("aria-hidden")).toBe("false");
    expect(chainLegend.textContent).toContain("Chain A");
    expect(chainLegend.querySelector("span")?.style.backgroundColor).toBe(
      "rgb(18, 52, 86)"
    );
    expect(viewerElement.getBoundingClientRect().top).toBe(viewerBounds.top);
    expect(component.selectedIndices()).toEqual([0, 1]);
    expect(viewer.selectionRequest()).toBe(selection);
    expect(viewer.structureSource()).toBe(source);
    expect(
      fixture.debugElement.query(By.directive(MolstarViewerStubComponent))
        .componentInstance
    ).toBe(viewer);
    expect(resultsService.getResultFileText.calls.count()).toBe(requestCount);

    plddt.click();
    fixture.detectChanges();

    expect(viewer.colorTheme()).toBe("plddt");
    expect(plddt.checked).toBeTrue();
    expect(chain.checked).toBeFalse();
    expect(plddtLegend.getAttribute("aria-hidden")).toBe("false");
    expect(chainLegend.getAttribute("aria-hidden")).toBe("true");
    expect(viewerElement.getBoundingClientRect().top).toBe(viewerBounds.top);
  });

  it("parses the fetched PAE matrix", () => {
    render();

    expect(component.paeMatrix()?.size).toBe(3);
    expect(component.paeMatrix()?.max).toBe(3);
    expect(component.paeError()).toBeNull();
  });

  it("reports a failed structure request", () => {
    resultsService.getResultFileText.and.callFake((_runId, key) =>
      key === STRUCTURE_KEY ? throwError(() => new Error("nope")) : of(PAE_TSV)
    );
    render();

    expect(component.structureError()).toBe(
      "Failed to load the structure file."
    );
    expect(fixture.nativeElement.textContent).not.toContain("Loading results");
  });

  it("reports a failed PAE request", () => {
    resultsService.getResultFileText.and.callFake((_runId, key) =>
      key === PAE_KEY ? throwError(() => new Error("nope")) : of(STRUCTURE_TEXT)
    );
    render();

    expect(component.paeError()).toBe("Failed to load the PAE matrix file.");
  });

  it("surfaces a PAE parse failure as an error", () => {
    resultsService.getResultFileText.and.callFake((_runId, key) =>
      of(key === PAE_KEY ? "9\t1\t2\n" : STRUCTURE_TEXT)
    );
    render();

    expect(component.paeMatrix()).toBeNull();
    expect(component.paeError()).toContain("not square");
  });

  it("treats an empty structure file as an error", () => {
    resultsService.getResultFileText.and.callFake((_runId, key) =>
      of(key === STRUCTURE_KEY ? "   " : PAE_TSV)
    );
    render();

    expect(component.structureError()).toBe("The structure file is empty.");
  });

  it("gives up only when the structure itself is missing", () => {
    render([files[2]]);

    expect(component.missingStructure()).toBeTrue();
    expect(component.coreUnavailable()).toBeTrue();
    expect(resultsService.getResultFileText).not.toHaveBeenCalled();
  });

  it("renders the structure for a run that published no PAE", () => {
    const unavailable = jasmine.createSpy("unavailable");
    render([files[0], chainIptmFile]);
    component.unavailable.subscribe(unavailable);

    expect(component.missingStructure()).toBeFalse();
    expect(component.structureSource()?.content).toBe(STRUCTURE_TEXT);
    expect(component.paeMatrix()).toBeNull();
    expect(component.showChainTables()).toBeTrue();
    expect(component.coreUnavailable()).toBeFalse();
    expect(unavailable).not.toHaveBeenCalled();
  });

  it("keeps the structure when the PAE file cannot be read", () => {
    const unavailable = jasmine.createSpy("unavailable");
    spyOn(console, "error");
    resultsService.getResultFileText.and.callFake((_runId, key) =>
      key === PAE_KEY
        ? throwError(() => new Error("pae failed"))
        : of(STRUCTURE_TEXT)
    );
    render();
    component.unavailable.subscribe(unavailable);

    expect(component.paeError()).toBe("Failed to load the PAE matrix file.");
    expect(component.structureSource()?.content).toBe(STRUCTURE_TEXT);
    expect(component.coreUnavailable()).toBeFalse();
    expect(unavailable).not.toHaveBeenCalled();
  });

  it("shows the structure and scores while the PAE is still loading", async () => {
    const pae = new Subject<string>();
    resultsService.getResultFileText.and.callFake((_runId, key) => {
      if (key === PAE_KEY) return pae;
      return of(key === STRUCTURE_KEY ? STRUCTURE_TEXT : "0\t0.287\r\n");
    });
    render([...files, ...scoreFiles]);
    await renderViewer();

    const viewer = viewerStub();
    const element: HTMLElement = fixture.nativeElement;
    expect(viewer.structureSource()?.content).toBe(STRUCTURE_TEXT);
    expect(element.textContent).toContain("Loading PAE matrix");
    expect(element.textContent).toContain("pTM");
    const matrixPanel = element.querySelector(
      '[aria-label="Prediction confidence matrix"]'
    )!;
    const panelBounds = matrixPanel.getBoundingClientRect();
    const loadingBounds = matrixPanel
      .querySelector("app-loading > div")!
      .getBoundingClientRect();
    expect(panelBounds.height).toBeGreaterThan(loadingBounds.height);
    expect(loadingBounds.top + loadingBounds.height / 2).toBeCloseTo(
      panelBounds.top + panelBounds.height / 2,
      0
    );

    pae.next(PAE_TSV);
    pae.complete();
    fixture.detectChanges();

    expect(element.textContent).not.toContain("Loading PAE matrix");
    expect(component.paeMatrix()?.size).toBe(3);
    expect(viewerStub()).toBe(viewer);
  });

  it("stops loading even when a fetch fails", () => {
    resultsService.getResultFileText.and.callFake((_runId, key) =>
      key === PAE_KEY ? throwError(() => new Error("nope")) : of(STRUCTURE_TEXT)
    );
    render();

    expect(fixture.nativeElement.textContent).not.toContain("Loading results");
    expect(component.paeError()).toBe("Failed to load the PAE matrix file.");
  });

  it("keeps the spinner up while the parent is still listing files", () => {
    fixture = TestBed.createComponent(SinglePredictionReportComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput("runId", "run-1");
    fixture.componentRef.setInput("files", []);
    fixture.componentRef.setInput("filesLoading", true);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain("Loading results");
    // Not the "missing artifacts" message — the list simply is not in yet.
    expect(fixture.nativeElement.textContent).not.toContain("is missing");
  });

  // --- Confidence scores ----------------------------------------------------

  it("shows pTM before ipTM when a run reports both", () => {
    render([...files, ...scoreFiles]);

    expect(component.scores()).toEqual([
      { label: "pTM", value: "0.29", hint: jasmine.any(String) },
      { label: "ipTM", value: "0.27", hint: jasmine.any(String) },
    ]);

    const element: HTMLElement = fixture.nativeElement;
    const scores = element.querySelector("app-prediction-confidence-scores")!;
    expect(scores.textContent).toContain("ipTM = 0.27");
    expect(scores.textContent).toContain("pTM = 0.29");
    expect(scores.querySelector("app-tooltip button")).not.toBeNull();
  });

  it("omits ipTM for a single-chain prediction that has no ipTM file", () => {
    render([...files, scoreFiles[0]]);

    expect(component.scores().map((s) => s.label)).toEqual(["pTM"]);
  });

  it("shows no scores when a run reports neither", () => {
    render();

    expect(component.scores()).toEqual([]);
  });

  it("keeps the view usable when a score request fails", () => {
    resultsService.getResultFileText.and.callFake((_runId, key) => {
      if (key === PTM_KEY) return throwError(() => new Error("nope"));
      if (key === PAE_KEY) return of(PAE_TSV);
      return of(STRUCTURE_TEXT);
    });
    render([...files, scoreFiles[0]]);

    expect(component.scores()).toEqual([]);
    expect(component.paeMatrix()?.size).toBe(3);
  });

  // --- MSA coverage and interface confidence --------------------------------

  it("loads the alignment once its chart approaches the viewport", async () => {
    render([...files, msaFile]);
    expect(resultsService.getResultFileText).not.toHaveBeenCalledWith(
      "run-1",
      MSA_KEY
    );
    expect(component.paeMatrix()?.size).toBe(3);
    await revealMsa();
    expect(component.msaCoverage()?.totalSequences).toBe(2);
    expect(component.msaCoverage()?.length).toBe(3);
    expect(component.msaError()).toBeNull();
  });

  it("arranges chain pairs as a matrix, leaving unlisted directions blank", () => {
    render([...files, ipsaeFile]);

    const matrix = component.ipsaeMatrix();
    expect(matrix.chains).toEqual(["A", "B", "C"]);
    expect(matrix.rows[0]).toEqual([null, 0.2, 0.8]);
    expect(matrix.rows[1][0]).toBeNull();
  });

  it("builds the chainwise ipTM matrix alongside ipSAE", () => {
    render([...files, ipsaeFile, chainIptmFile]);

    expect(component.hasIpsaeMatrix()).toBeTrue();
    expect(component.hasChainIptmMatrix()).toBeTrue();
    expect(component.chainIptmMatrix().rows[0]).toEqual([null, 0.6]);
  });

  it("waits for PAE and the residue index before showing fallback tables", () => {
    const pae = new Subject<string>();
    resultsService.getResultFileText.and.callFake((_runId, key) => {
      if (key === PAE_KEY) return pae;
      if (key === CHAIN_IPTM_KEY) return of(CHAIN_IPTM_TSV);
      return of(STRUCTURE_TEXT);
    });
    render([...files, msaFile, chainIptmFile]);
    const report: HTMLElement = fixture.nativeElement;
    expect(component.hasChainIptmMatrix()).toBeTrue();
    expect(report.querySelector("app-chain-matrix")).toBeNull();

    pae.next(PAE_TSV);
    pae.complete();
    fixture.detectChanges();
    expect(report.querySelector("app-chain-matrix")).toBeNull();

    component.onResidueIndexDetected(residues.slice(0, 2));
    fixture.detectChanges();
    expect(report.querySelector("app-chain-matrix")).not.toBeNull();

    component.onResidueIndexDetected([
      ...residues.slice(0, 2),
      { chain: "B", seq: 1 },
    ]);
    fixture.detectChanges();
    expect(report.querySelector("app-chain-matrix")).toBeNull();
  });

  it("shows ipSAE alone when the run has no chainwise ipTM", () => {
    render([files[0], ipsaeFile]);

    expect(component.showIpsaeTable()).toBeTrue();
    expect(component.showIptmTable()).toBeFalse();
  });

  it("uses the score plot for matching chains and keeps unmatched scores in a table", async () => {
    render([...files, ipsaeFile, chainIptmFile, chainPtmFile]);
    await renderViewer();
    const viewer: MolstarViewerStubComponent = fixture.debugElement.query(
      By.directive(MolstarViewerStubComponent)
    ).componentInstance;
    viewer.residueIndexDetected.emit([
      { chain: "A", seq: 1 },
      { chain: "B", seq: 1, atom: "C1" },
      { chain: "B", seq: 1, atom: "O1" },
    ]);
    const colors = new Map([
      ["A", "#008080"],
      ["B", "#800080"],
    ]);
    viewer.chainColorsDetected.emit(colors);
    fixture.detectChanges();

    const plot: PaeMatrixComponent = fixture.debugElement.query(
      By.directive(PaeMatrixComponent)
    ).componentInstance;
    expect(plot.availableModes()).toEqual(["PAE", "ipTM", "ipSAE"]);
    expect(plot.chainColors()).toBe(colors);

    const report: HTMLElement = fixture.nativeElement;
    const ipsaeTable = report.querySelector(
      '[aria-label="Interface confidence, ipSAE"]'
    );
    expect(ipsaeTable?.textContent).toContain("0.80");
    expect(
      report.querySelector('[aria-label="Interface confidence, ipTM"]')
    ).toBeNull();
    const ipsae = report.querySelector<HTMLInputElement>(
      '[aria-label="Matrix score"] input[value="ipSAE"]'
    )!;
    ipsae.click();
    fixture.detectChanges();
    expect(plot.mode()).toBe("ipSAE");
    plot.cursor.set({ row: 0, col: 0 });
    expect(plot.announcement()).toContain("pTM 0.9100");
    plot.onKeyDown(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    plot.onKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));
    fixture.detectChanges();

    expect(component.selectedIndices()).toEqual([0, 1, 2]);
    expect(viewer.selectionRequest()?.tokens).toBe("A1,B1");
    expect(
      report.querySelector('[aria-label="Selected residues"]')?.textContent
    ).toContain("A:1–B:1 (2 residues)");
  });

  it("has no chain matrices for a run without the chainwise files", () => {
    render();

    expect(component.showChainTables()).toBeFalse();
    expect(component.ipsaeMatrix().chains).toEqual([]);
    expect(component.chainIptmMatrix().chains).toEqual([]);
  });

  it("reports a failed MSA request without breaking the rest", async () => {
    resultsService.getResultFileText.and.callFake((_runId, key) => {
      if (key === MSA_KEY) return throwError(() => new Error("nope"));
      if (key === PAE_KEY) return of(PAE_TSV);
      return of(STRUCTURE_TEXT);
    });
    render([...files, msaFile]);
    await revealMsa();

    expect(component.msaError()).toBe("Failed to load the alignment file.");
    expect(component.paeMatrix()?.size).toBe(3);
  });

  // --- PAE Matrix drives the viewer --------------------------------------------

  it("mirrors a matrix selection onto the viewer as residue tokens", () => {
    render();
    component.onResidueIndexDetected(residues);

    component.onMatrixSelectionChange([0, 1]);

    expect(component.selectedIndices()).toEqual([0, 1]);
    expect(component.viewerSelectionRequest()).toEqual({ tokens: "A1-A2" });
  });

  it("clears the selection in both views when the matrix clears", () => {
    render();
    component.onResidueIndexDetected(residues);
    component.onMatrixSelectionChange([0, 2]);
    fixture.detectChanges();
    const readout = fixture.nativeElement.querySelector(
      '[aria-label="Selected residues"]'
    ) as HTMLElement;
    expect(readout.textContent).toContain("A:1, A:3 (2 residues)");

    component.onMatrixSelectionChange([]);
    fixture.detectChanges();

    expect(component.selectedIndices()).toEqual([]);
    expect(component.viewerSelectionRequest()).toEqual({ tokens: "" });
    expect(readout.textContent?.trim()).toBe("");
  });

  it("re-applies an identical matrix selection with a fresh request object", () => {
    render();
    component.onResidueIndexDetected(residues);

    component.onMatrixSelectionChange([0]);
    const first = component.viewerSelectionRequest();
    component.onMatrixSelectionChange([0]);

    expect(component.viewerSelectionRequest()).not.toBe(first);
    expect(component.viewerSelectionRequest()).toEqual({ tokens: "A1" });
  });

  // --- Viewer render failures -----------------------------------------------

  const viewerStub = (): MolstarViewerStubComponent =>
    fixture.debugElement.query(By.directive(MolstarViewerStubComponent))
      .componentInstance;

  it("keeps reported chain scores accessible when the deferred viewer fails", async () => {
    render([...files, chainIptmFile]);
    const [viewer] = await fixture.getDeferBlocks();
    await viewer.render(DeferBlockState.Error);
    fixture.detectChanges();

    const report: HTMLElement = fixture.nativeElement;
    expect(report.textContent).toContain("Open packaged report");
    expect(report.querySelector("app-chain-matrix")?.textContent).toContain(
      "0.60"
    );
  });

  it("falls back when Mol* cannot render the fetched structure", async () => {
    const unavailable = jasmine.createSpy("unavailable");
    render();
    await renderViewer();
    component.unavailable.subscribe(unavailable);

    // The fetch succeeded, so only the viewer knows the file is unusable.
    expect(component.structureError()).toBeNull();
    viewerStub().loadError.emit("Invalid CIF: unexpected token");
    fixture.detectChanges();

    expect(component.structureError()).toBe(
      "Failed to load the structure file."
    );
    expect(component.coreUnavailable()).toBeTrue();
    expect(unavailable).toHaveBeenCalled();
  });

  it("shows the render failure in place of the viewer", async () => {
    render();
    await renderViewer();
    viewerStub().loadError.emit("Invalid CIF");
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain(
      "Failed to load the structure file."
    );
    expect(
      fixture.debugElement.query(By.directive(MolstarViewerStubComponent))
    ).toBeNull();
  });

  it("ignores a render failure once the structure is gone", async () => {
    const unavailable = jasmine.createSpy("unavailable");
    render();
    await renderViewer();
    component.unavailable.subscribe(unavailable);
    const stub = viewerStub();

    // A superseded load must not condemn the run that replaced it.
    component.structureSource.set(null);
    stub.loadError.emit("Invalid CIF");
    fixture.detectChanges();

    expect(component.structureError()).toBeNull();
  });

  // --- Superseded responses -------------------------------------------------

  it("drops a PAE response for a matrix the run has moved off", () => {
    const stale = new Subject<string>();
    resultsService.getResultFileText.and.callFake((_runId, key) =>
      key === PAE_KEY ? stale.asObservable() : of(STRUCTURE_TEXT)
    );
    render();

    // A second PAE artifact supersedes the first before it answers.
    const nextPae: ResultFileRef = {
      label: "sample_1_pae.tsv",
      key: "run-1/boltz/sample/paes/sample_1_pae.tsv",
      url: "https://s3.test/sample_1_pae.tsv?sig=1",
      category: "stats_csv",
    };
    resultsService.getResultFileText.and.callFake((_runId, key) =>
      key === nextPae.key ? of(PAE_TSV) : of(STRUCTURE_TEXT)
    );
    fixture.componentRef.setInput("files", [files[0], nextPae]);
    fixture.detectChanges();

    expect(stale.observed).toBeFalse();
    stale.next("9\t9\n9\t9\n");
    stale.complete();
    fixture.detectChanges();

    // The live matrix stands; the superseded body is ignored.
    expect(component.paeMatrix()?.size).toBe(3);
    expect(component.paeError()).toBeNull();
  });

  it("drops an alignment response for a file the run has moved off", async () => {
    const stale = new Subject<string>();
    resultsService.getResultFileText.and.callFake((_runId, key) => {
      if (key === MSA_KEY) return stale.asObservable();
      if (key === PAE_KEY) return of(PAE_TSV);
      return of(STRUCTURE_TEXT);
    });
    render([...files, msaFile]);
    await revealMsa();
    expect(stale.observed).toBeTrue();

    // Drop the alignment from the run before its body arrives.
    fixture.componentRef.setInput("files", files);
    fixture.detectChanges();

    expect(stale.observed).toBeFalse();
    stale.next("not an alignment");
    stale.complete();
    fixture.detectChanges();

    expect(component.msaCoverage()).toBeNull();
    expect(component.msaError()).toBeNull();
  });

  // --- Token index vs matrix size -------------------------------------------

  const cif = (rows: string[]) =>
    [
      "data_sample",
      "loop_",
      "_atom_site.group_PDB",
      "_atom_site.id",
      "_atom_site.label_atom_id",
      "_atom_site.label_comp_id",
      "_atom_site.auth_seq_id",
      "_atom_site.auth_asym_id",
      ...rows,
    ].join("\n");

  const renderWithStructure = (structure: string) => {
    resultsService.getResultFileText.and.callFake((_runId, key) =>
      key === PAE_KEY ? of(PAE_TSV) : of(structure)
    );
    fixture = TestBed.createComponent(SinglePredictionReportComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput("runId", "run-1");
    fixture.componentRef.setInput("files", files);
    const unavailable = jasmine.createSpy("unavailable");
    component.unavailable.subscribe(unavailable);
    fixture.detectChanges();
    return unavailable;
  };

  // The matrix panel detects a size mismatch itself: it warns, and refuses
  // selection, so the structure beside it is still worth showing.
  it("keeps the structure when the matrix size disagrees with it", () => {
    const unavailable = renderWithStructure(
      cif(["ATOM 1 CA MET 1 A", "ATOM 2 CA GLY 2 A"])
    );

    expect(component.structureSource()).not.toBeNull();
    expect(component.paeMatrix()?.size).toBe(3);
    expect(component.coreUnavailable()).toBeFalse();
    expect(unavailable).not.toHaveBeenCalled();
  });
});
