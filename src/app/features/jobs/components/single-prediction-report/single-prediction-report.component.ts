import {
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
  ChangeDetectionStrategy,
} from "@angular/core";
import type { WritableSignal } from "@angular/core";
import { EMPTY, Subscription, catchError, of } from "rxjs";
import { NgIconComponent, provideIcons } from "@ng-icons/core";
import {
  heroArrowPath,
  heroExclamationCircle,
  heroLifebuoy,
} from "@ng-icons/heroicons/outline";
import { MolstarViewerComponent } from "../../../workflows/components/molstar-viewer/molstar-viewer.component";
import type { StructureSource } from "../../../workflows/components/molstar-viewer/structure-viewer.model";
import { chainBands } from "../../shared/plot-colors.utils";
import { ResidueRangeDirective } from "../../shared/residue-range.directive";
import { ChainMatrixComponent } from "../chain-matrix/chain-matrix.component";
import { PlddtLegendComponent } from "../plddt-legend/plddt-legend.component";
import { MsaCoverageComponent } from "../msa-coverage/msa-coverage.component";
import { PaeMatrixComponent } from "../pae-matrix/pae-matrix.component";
import { LoadingComponent } from "../../../../components/loading/loading.component";
import { TooltipComponent } from "../../../../components/tooltip/tooltip.component";
import {
  PREDICTION_SCORE_HINTS,
  PredictionConfidenceScore,
  PredictionConfidenceScoresComponent,
} from "../../../../components/prediction-confidence-scores/prediction-confidence-scores.component";
import { ResultsService } from "../../services/results.service";
import {
  ChainPairScore,
  MsaCoverage,
  PaeMatrix,
  PredictionMetric,
  ResidueRef,
  ResultFileRef,
  StructureArtifact,
  artifactsForStructure,
  buildChainPairMatrix,
  buildResidueLookup,
  expandColabfoldMsaCopies,
  updateResidueSelection,
  findChainwiseArtifact,
  findMetricArtifact,
  findMsaArtifact,
  findPaeArtifact,
  findStructureArtifact,
  paeArtifactRank,
  parseChainPairScores,
  parseModelScores,
  parseMsaCoverage,
  parsePaeMatrix,
  publishedModelRank,
  residueIndicesToTokens,
  selectedResidueRanges,
} from "../../shared/prediction-results.utils";
import {
  SCORE_DECIMALS,
  formatDecimals,
} from "../../shared/job-results-report.utils";

/** A shared residue selection across the single-prediction report. */
@Component({
  selector: "app-single-prediction-report",
  imports: [
    MolstarViewerComponent,
    PaeMatrixComponent,
    MsaCoverageComponent,
    ChainMatrixComponent,
    ResidueRangeDirective,
    PlddtLegendComponent,
    LoadingComponent,
    TooltipComponent,
    PredictionConfidenceScoresComponent,
    NgIconComponent,
  ],
  providers: [
    provideIcons({ heroArrowPath, heroExclamationCircle, heroLifebuoy }),
  ],
  templateUrl: "./single-prediction-report.component.html",
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: "./single-prediction-report.component.scss",
})
export class SinglePredictionReportComponent {
  private readonly msaPlot = viewChild<MsaCoverageComponent>("msaPlot");
  private readonly paePlot = viewChild(PaeMatrixComponent);
  private readonly viewerLoadFailure = viewChild("viewerLoadFailure");
  protected readonly structureViewer =
    viewChild<MolstarViewerComponent>("viewer");
  runId = input.required<string>();
  files = input<readonly ResultFileRef[]>([]);
  filesLoading = input(false);
  filesError = input<string | null>(null);

  private readonly resultsService = inject(ResultsService);

  readonly structureSource = signal<StructureSource | null>(null);
  readonly structureError = signal<string | null>(null);
  readonly colorTheme = signal<"plddt" | "chain-id">("plddt");
  readonly colorOptions = [
    { value: "plddt", label: "pLDDT" },
    { value: "chain-id", label: "Chain" },
  ] as const;

  readonly paeMatrix = signal<PaeMatrix | null>(null);
  readonly paeError = signal<string | null>(null);

  readonly residueIndex = signal<ResidueRef[]>([]);
  private readonly indexedChains = computed(
    () => new Set(this.residueIndex().map(({ chain }) => chain))
  );
  readonly chainColors = signal<ReadonlyMap<string, string>>(new Map());
  readonly selectedIndices = signal<number[]>([]);
  private readonly residueLookup = computed(() =>
    buildResidueLookup(this.residueIndex())
  );
  readonly sequenceVisible = signal(true);
  readonly sequencePositions = computed(() => [
    ...this.residueLookup().values(),
  ]);
  readonly sequenceChains = computed(() => {
    const residues = this.residueIndex();
    const positions = this.sequencePositions().map(
      ([index]) => residues[index]
    );
    return chainBands(positions, this.chainColors()).map((band) => ({
      ...band,
      residues: positions.slice(band.start, band.end + 1),
    }));
  });
  readonly proteinPositions = computed(() =>
    this.sequencePositions().filter(
      ([index]) => this.residueIndex()[index].protein
    )
  );
  readonly msaResidues = computed(() => {
    const residues = this.residueIndex();
    return this.proteinPositions().map(([index]) => residues[index]);
  });
  readonly msaChains = computed(() =>
    chainBands(this.msaResidues(), this.chainColors())
  );
  readonly sequencePositionAt = (event: PointerEvent): number | null => {
    const host = event.currentTarget as HTMLElement;
    const option = host.ownerDocument
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("[data-position]");
    return option && host.contains(option)
      ? Number(option.dataset["position"])
      : null;
  };
  readonly selectionReadout = computed(() => {
    const ranges = selectedResidueRanges(
      this.selectedIndices(),
      this.residueIndex()
    );
    if (!ranges.length) return "";
    const label = ({ chain, seq }: ResidueRef) => `${chain}:${seq}`;
    const summary = ranges
      .map(({ first, last }) =>
        first === last ? label(first) : `${label(first)}–${label(last)}`
      )
      .join(", ");
    const count = ranges.reduce((sum, range) => sum + range.count, 0);
    return `${summary} (${count} ${count === 1 ? "residue" : "residues"})`;
  });

  /** Fresh object each request so an identical selection still re-applies. */
  readonly viewerSelectionRequest = signal<{ tokens: string } | null>(null);

  readonly structureArtifact = computed(() =>
    findStructureArtifact(this.files())
  );
  private readonly modelArtifacts = computed(() =>
    artifactsForStructure(this.files(), this.structureArtifact())
  );
  private readonly publishedRank = computed(() =>
    publishedModelRank(this.structureArtifact())
  );
  private readonly candidatePae = computed(() =>
    findPaeArtifact(this.modelArtifacts(), this.publishedRank())
  );
  private readonly candidatePaeRank = computed(() =>
    paeArtifactRank(this.candidatePae())
  );
  private readonly modelRank = computed(
    () =>
      this.publishedRank() ??
      (this.checkColabfoldRank() ? undefined : this.candidatePaeRank()) ??
      this.ptmScores()?.topRank
  );
  // The legacy ColabFold exporters start at either 0 or 1. Rank 1 can also
  // be the second model of a partial zero-based export.
  private readonly checkColabfoldRank = computed(
    () =>
      this.candidatePaeRank() === 1 &&
      /\/colabfold\/top_ranked_structures\//i.test(
        this.structureArtifact()?.key ?? ""
      )
  );
  private readonly checkingModelRank = computed(
    () =>
      this.modelRank() === undefined &&
      !!this.ptmArtifact() &&
      this.ptmScores() === null
  );
  private readonly canReadModelScores = computed(
    () =>
      !this.checkingModelRank() &&
      (!this.checkColabfoldRank() || this.modelRank() !== undefined)
  );
  readonly paeArtifact = computed(() =>
    this.checkColabfoldRank() && this.modelRank() !== 1
      ? null
      : this.candidatePae()
  );
  readonly paeLoading = computed(
    () =>
      (this.checkColabfoldRank() && this.checkingModelRank()) ||
      (!!this.paeArtifact() && !this.paeMatrix() && !this.paeError())
  );
  readonly ptmArtifact = computed(() =>
    findMetricArtifact(this.modelArtifacts(), "ptm", this.structureArtifact())
  );
  readonly iptmArtifact = computed(() =>
    findMetricArtifact(this.modelArtifacts(), "iptm", this.structureArtifact())
  );

  readonly msaArtifact = computed(() => findMsaArtifact(this.modelArtifacts()));
  readonly ipsaeArtifact = computed(() =>
    findChainwiseArtifact(
      this.modelArtifacts(),
      "ipsae",
      this.structureArtifact()
    )
  );
  readonly chainIptmArtifact = computed(() =>
    findChainwiseArtifact(
      this.modelArtifacts(),
      "iptm",
      this.structureArtifact()
    )
  );
  readonly chainPtmArtifact = computed(() =>
    findChainwiseArtifact(
      this.modelArtifacts(),
      "ptm",
      this.structureArtifact()
    )
  );

  private readonly ptmFile = signal<{ key: string; text: string } | null>(null);
  private readonly ptmScores = computed(() => {
    const file = this.ptmFile();
    return file && file.key === this.ptmArtifact()?.key
      ? parseModelScores(file.text)
      : null;
  });
  private readonly ptm = computed(() =>
    this.canReadModelScores()
      ? (this.ptmScores()?.scoreForRank(this.modelRank()) ?? null)
      : null
  );
  private readonly iptm = signal<number | null>(null);

  private readonly loadedMsa = signal<MsaCoverage | null>(null);
  readonly msaCoverage = computed(() => {
    const coverage = this.loadedMsa();
    const key = this.msaArtifact()?.key ?? "";
    return coverage &&
      /\/colabfold\/[^/]+\/[^/]+_colabfold_msa\.tsv$/i.test(key)
      ? expandColabfoldMsaCopies(coverage, this.msaResidues())
      : coverage;
  });
  readonly msaError = signal<string | null>(null);

  readonly ipsaeScores = signal<ChainPairScore[]>([]);
  readonly chainIptmScores = signal<ChainPairScore[]>([]);
  readonly chainPtmScores = signal<ChainPairScore[]>([]);

  readonly ipsaeMatrix = computed(() =>
    buildChainPairMatrix(this.ipsaeScores())
  );
  readonly chainIptmMatrix = computed(() =>
    buildChainPairMatrix(this.chainIptmScores())
  );
  readonly hasIpsaeMatrix = computed(
    () => this.ipsaeMatrix().chains.length > 0
  );
  readonly hasChainIptmMatrix = computed(
    () => this.chainIptmMatrix().chains.length > 0
  );
  readonly showIpsaeTable = computed(
    () => this.needsChainTable(this.ipsaeScores()) && this.hasIpsaeMatrix()
  );
  readonly showIptmTable = computed(
    () =>
      this.needsChainTable(this.chainIptmScores()) && this.hasChainIptmMatrix()
  );
  readonly showChainTables = computed(
    () => this.showIpsaeTable() || this.showIptmTable()
  );

  /** Global confidence scores; ipTM only exists for multimers. */
  readonly scores = computed(() => {
    const items: PredictionConfidenceScore[] = [];
    const ptm = this.ptm();
    const iptm = this.iptm();
    if (ptm !== null) {
      items.push({
        label: "pTM",
        value: formatDecimals(ptm, SCORE_DECIMALS),
        hint: PREDICTION_SCORE_HINTS.pTM,
      });
    }
    if (iptm !== null) {
      items.push({
        label: "ipTM",
        value: formatDecimals(iptm, SCORE_DECIMALS),
        hint: PREDICTION_SCORE_HINTS.ipTM,
      });
    }
    return items;
  });

  /** Tooltip instructions */
  readonly viewerHelp = [
    "To move around:",
    "- Scroll up/down to zoom in and out",
    "- Click & drag to rotate the structure",
    "- CTRL + click & drag to move the structure",
    "- Click a residue to centre and zoom in on it",
    "- SHIFT + scroll to slice through the front of the structure",
    "- Use the button above to reset the view",
    "",
    "To make a selection:",
    "- Click a residue in the structure or sequence to select it",
    "- Click or drag on the PAE or MSA plot to select residues",
    "- Hold Shift to add residues or remove an already selected range",
    "- Click a block in ipTM or ipSAE to select its chains",
    "- The rest of the structure is greyed out while a block is selected",
    "- Use Clear selection to restore the whole structure",
  ].join("\n");

  /** Hands the page over to the packaged report. A missing score does not count. */
  unavailable = output<void>();

  /** Only the structure is fatal; an unusable PAE just reports itself in its panel. */
  readonly coreUnavailable = computed(
    () =>
      !this.filesLoading() &&
      (!!this.filesError() ||
        this.missingStructure() ||
        !!this.structureError())
  );

  /** Nothing to render without it. A missing PAE leaves the rest standing. */
  readonly missingStructure = computed(
    () =>
      !this.filesLoading() && !this.filesError() && !this.structureArtifact()
  );

  constructor() {
    effect(() => {
      if (this.coreUnavailable()) this.unavailable.emit();
    });

    effect((onCleanup) => {
      const artifact = this.structureArtifact();
      this.structureSource.set(null);
      this.structureError.set(null);
      this.residueIndex.set([]);
      this.chainColors.set(new Map());
      this.selectedIndices.set([]);
      this.viewerSelectionRequest.set(null);
      if (artifact) {
        const request = this.loadStructure(this.runId(), artifact);
        onCleanup(() => request.unsubscribe());
      }
    });

    effect((onCleanup) => {
      const artifact = this.paeArtifact();
      this.paeMatrix.set(null);
      this.paeError.set(
        !artifact && this.checkColabfoldRank() && !this.checkingModelRank()
          ? "The available PAE matrix could not be matched to the displayed model."
          : null
      );
      if (artifact) {
        const request = this.loadPae(this.runId(), artifact.key);
        onCleanup(() => request.unsubscribe());
      }
    });

    effect((onCleanup) => {
      const artifact = this.ptmArtifact();
      this.ptmFile.set(null);
      if (artifact) {
        const request = this.readScore(
          this.runId(),
          artifact.key,
          "ptm"
        ).subscribe((text) => this.ptmFile.set({ key: artifact.key, text }));
        onCleanup(() => request.unsubscribe());
      }
    });

    effect((onCleanup) => {
      const artifact = this.iptmArtifact();
      this.iptm.set(null);
      if (artifact && this.canReadModelScores()) {
        const rank = this.modelRank();
        const request = this.readScore(
          this.runId(),
          artifact.key,
          "iptm"
        ).subscribe((text) =>
          this.iptm.set(parseModelScores(text).scoreForRank(rank))
        );
        onCleanup(() => request.unsubscribe());
      }
    });

    effect((onCleanup) => {
      const artifact = this.msaArtifact();
      this.loadedMsa.set(null);
      this.msaError.set(null);
      if (artifact && this.msaPlot()) {
        const request = this.loadMsa(this.runId(), artifact.key);
        onCleanup(() => request.unsubscribe());
      }
    });

    for (const [getArtifact, scores] of [
      [this.ipsaeArtifact, this.ipsaeScores],
      [this.chainIptmArtifact, this.chainIptmScores],
      [this.chainPtmArtifact, this.chainPtmScores],
    ] as const) {
      effect((onCleanup) => {
        const artifact = getArtifact();
        scores.set([]);
        if (artifact && this.canReadModelScores()) {
          const request = this.loadChainPairScores(
            this.runId(),
            artifact.key,
            scores,
            this.modelRank()
          );
          onCleanup(() => request.unsubscribe());
        }
      });
    }
  }

  // ── Selection wiring ──────────────────────────────────────────────────────

  onResiduePicked({ token, shift }: { token: string; shift: boolean }): void {
    if (!token && !shift) this.selectResidues([]);
    const indices = this.residueLookup().get(token);
    if (indices) {
      this.selectResidues(
        updateResidueSelection(this.selectedIndices(), indices, shift)
      );
    }
  }

  selectResidues(indices: number[]): void {
    this.selectedIndices.set(indices);
    this.viewerSelectionRequest.set({
      tokens: residueIndicesToTokens(indices, this.residueIndex()).join(","),
    });
  }

  onResidueIndexDetected(residues: ResidueRef[]): void {
    this.residueIndex.set(residues);
  }

  /**
   * Mol*'s message names a parser internal, so report it as a load failure.
   * Ignored once the source is gone: a superseded load must not condemn its
   * replacement.
   */
  onViewerLoadError(): void {
    if (!this.structureSource()) return;
    this.structureError.set("Failed to load the structure file.");
  }

  private needsChainTable(scores: readonly ChainPairScore[]): boolean {
    if (!scores.length) return false;
    if (this.viewerLoadFailure()) return true;
    if (this.paeLoading()) return false;
    const matrix = this.paeMatrix();
    if (!matrix) return true;
    const residueCount = this.residueIndex().length;
    if (!residueCount) return false;
    if (matrix.size !== residueCount || this.paePlot()?.countMismatch())
      return true;

    const chains = this.indexedChains();
    return scores.some(({ pair }) => {
      const [row, col] = pair.split(":");
      return !!row && !!col && (!chains.has(row) || !chains.has(col));
    });
  }

  // ── Loading ───────────────────────────────────────────────────────────────

  private loadStructure(
    runId: string,
    artifact: StructureArtifact
  ): Subscription {
    return this.resultsService
      .getResultFileText(runId, artifact.key)
      .pipe(
        catchError((err) => {
          console.error("Error loading structure file:", err);
          this.structureError.set("Failed to load the structure file.");
          return EMPTY;
        })
      )
      .subscribe((content) => {
        if (!content.trim()) {
          this.structureError.set("The structure file is empty.");
          return;
        }
        this.structureSource.set({
          content,
          format: artifact.format,
          label: artifact.label,
        });
      });
  }

  private loadMsa(runId: string, key: string): Subscription {
    return this.resultsService
      .getResultFileText(runId, key)
      .pipe(
        catchError((err) => {
          console.error("Error loading the MSA:", err);
          this.msaError.set("Failed to load the alignment file.");
          return EMPTY;
        })
      )
      .subscribe((content) => {
        try {
          this.loadedMsa.set(parseMsaCoverage(content));
        } catch (err) {
          this.msaError.set(
            err instanceof Error ? err.message : "Could not read the alignment."
          );
        }
      });
  }

  /** The chain-pair tables are supplementary: a failure just omits one. */
  private loadChainPairScores(
    runId: string,
    key: string,
    target: WritableSignal<ChainPairScore[]>,
    rank: number | undefined
  ): Subscription {
    return this.resultsService
      .getResultFileText(runId, key)
      .pipe(
        catchError((err) => {
          console.warn(`Could not load per-chain scores from ${key}:`, err);
          return EMPTY;
        })
      )
      .subscribe((content) => {
        // Legacy derived scores store the maximum per pair. Native Boltz ipTM
        // and flat ipSAE export each orientation separately.
        const unorderedPairs =
          /_chainwise\.tsv$/i.test(key) ||
          /\/(?:boltz|colabfold|alphafold2\/(?:standard|split_msa_prediction))\/[^/]+\/[^/]+_chainwise_ipsae\.tsv$/i.test(
            key
          ) ||
          /\/(?:colabfold|alphafold2\/(?:standard|split_msa_prediction))\/[^/]+\/[^/]+_chainwise_iptm\.tsv$/i.test(
            key
          );
        target.set(parseChainPairScores(content, unorderedPairs, rank));
      });
  }

  /** Scores are supplementary: a failure omits the value rather than erroring. */
  private readScore(runId: string, key: string, metric: PredictionMetric) {
    return this.resultsService.getResultFileText(runId, key).pipe(
      catchError((err) => {
        console.warn(`Could not load the ${metric} score:`, err);
        return of("");
      })
    );
  }

  private loadPae(runId: string, key: string): Subscription {
    return this.resultsService
      .getResultFileText(runId, key)
      .pipe(
        catchError((err) => {
          console.error("Error loading PAE matrix:", err);
          this.paeError.set("Failed to load the PAE matrix file.");
          return EMPTY;
        })
      )
      .subscribe((content) => {
        try {
          this.paeMatrix.set(parsePaeMatrix(content));
        } catch (err) {
          this.paeError.set(
            err instanceof Error
              ? err.message
              : "Could not read the PAE matrix."
          );
        }
      });
  }
}
