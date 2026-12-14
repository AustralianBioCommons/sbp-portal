import {
  Component,
  computed,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  OnInit,
  signal,
  viewChild,
  ChangeDetectionStrategy,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { ActivatedRoute, Params, Router, RouterLink } from "@angular/router";
import { SafeResourceUrl } from "@angular/platform-browser";
import { DatePipe } from "@angular/common";
import { EMPTY, Observable, shareReplay, Subscription } from "rxjs";
import { catchError, finalize, switchMap, tap } from "rxjs/operators";
import { NgIconComponent, provideIcons } from "@ng-icons/core";
import {
  heroArrowDownTray,
  heroArrowLeft,
  heroChartBarSquare,
  heroCog6Tooth,
  heroCommandLine,
  heroDocumentText,
  heroExclamationCircle,
  heroFolder,
  heroTrash,
} from "@ng-icons/heroicons/outline";
import { AlertComponent } from "../../../components/alert/alert.component";
import { LoadingComponent } from "../../../components/loading/loading.component";
import { DialogComponent } from "../../../components/dialog/dialog.component";
import { ButtonComponent } from "../../../components/button/button.component";
import { TooltipComponent } from "../../../components/tooltip/tooltip.component";
import { SinglePredictionReportComponent } from "../components/single-prediction-report/single-prediction-report.component";
import { JobResultsReportComponent } from "../components/job-results-report/job-results-report.component";
import { WorkflowPapersComponent } from "../../workflows/components/workflow-papers/workflow-papers.component";
import { ResultFileRef } from "../shared/prediction-results.utils";
import {
  startBrowserDownload,
  startBrowserDownloadFromUrl,
} from "../shared/download.utils";
import { statusTagClass, type JobStatusUi } from "../shared/job-status.utils";
import { formatToolName } from "../shared/job-tool.utils";
import { getMaxScoreHint } from "../shared/job-score.utils";
import {
  SCORE_DECIMALS,
  formatDecimals,
} from "../shared/job-results-report.utils";
import { JobListItem, JobsService } from "../services/jobs.service";
import { HealthService } from "../services/health.service";
import {
  ResultDownloadsResponse,
  ResultLogsResponse,
  ResultSettingParamsResponse,
  ResultsService,
} from "../services/results.service";
import { getWorkflowRunCitationKeys } from "../../citations/workflow-citations";
import { environment } from "../../../../environments/environment";
import { THEMES } from "../../../core/configs/themes.config";
import { getErrorMessage } from "../../../core/utils/error.utils";
import { readReusableJobSettings } from "../../workflows/shared/reusable-job-settings";

type JobResultsTab = "results" | "files" | "settings" | "logs" | "citations";
const DEFAULT_JOB_RESULTS_TAB: JobResultsTab = "settings";
const TERMINAL_JOB_STATUSES: readonly JobStatusUi[] = [
  "Completed",
  "Failed",
  "Stopped",
];

/** Compare workflow labels without depending on the backend's exact casing. */
function normalizeWorkflowName(workflow: string | undefined): string {
  return (workflow ?? "")
    .toLowerCase()
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isTerminalJobStatus(
  status: string | undefined
): status is JobStatusUi {
  return TERMINAL_JOB_STATUSES.some(
    (terminalStatus) => terminalStatus === status
  );
}

type JobSettingItem = {
  label: string;
  value: string;
  details: string[];
  url?: string;
  /** Open the link in the browser (served as plain text) rather than download it. */
  openInline?: boolean;
  /** Raw text shown as a filename link that opens it as plain text in a new tab. */
  openableText?: string;
};

/** Settings actually exposed in each workflow's submission form, keyed by
 *  normalized workflow name (see normalizeWorkflowName). Everything else in
 *  settingParams is internal (pipeline launch params, duplicate IDs already
 *  shown as the job name) and shouldn't surface in the settings tab. Workflows
 *  not listed here (e.g. de novo design, whose fields are schema-driven) fall
 *  back to HIDDEN_SETTING_KEYS instead. */
const ALLOWED_SETTING_KEYS_BY_WORKFLOW: Record<string, Set<string>> = {
  "single prediction": new Set([
    "workflow",
    "tool",
    "fastaContent",
    "random_seed",
    "colabfold_num_recycles",
    "alphafold2_full_dbs",
    "boltz_use_potentials",
  ]),
  "interaction screening": new Set([
    "workflow",
    "tool",
    "queryFastaS3Uri",
    "targetFastaS3Uri",
    // Older jobs, submitted as one combined FASTA.
    "fastaS3Uri",
    "boltz_use_potentials",
  ]),
  "bulk prediction": new Set([
    "workflow",
    "tool",
    "fastaS3Uri",
    "boltz_use_potentials",
  ]),
};

/** Workflows the shared job results report renders; single prediction has its own. */
const RESULTS_REPORT_WORKFLOWS = new Set([
  "de novo design",
  "interaction screening",
  "bulk prediction",
]);

/** FASTA links the backend presigns as inline plain text, so they open in the
 *  browser (sequences can be copied straight from the tab) instead of
 *  downloading. */
const INLINE_FASTA_KEYS = new Set([
  "fastaS3Uri",
  "queryFastaS3Uri",
  "targetFastaS3Uri",
]);

/** Workflows whose form has no "Use Potentials" checkbox, but which still run
 *  Boltz with that flag under the hood (always false, since the form never
 *  lets the user set it) — shown anyway so the setting isn't a Single
 *  Prediction-only surprise. */
const WORKFLOWS_WITH_IMPLICIT_BOLTZ_POTENTIALS = new Set([
  "interaction screening",
  "bulk prediction",
]);

/** Overrides the auto-formatted label for keys whose submission-form label
 *  isn't just a title-cased version of the raw key. */
const SETTING_LABEL_OVERRIDES: Record<string, string> = {
  fastaContent: "FASTA Content",
  fastaS3Uri: "FASTA File",
  queryFastaS3Uri: "Query FASTA",
  targetFastaS3Uri: "Target FASTA",
  colabfold_num_recycles: "Recycles",
  alphafold2_full_dbs: "Full DBs",
  boltz_use_potentials: "Use Potentials",
  // The de-novo-design form field is now labeled "Number of Designs" (see
  // de-novo-design.ts), but still submits under the wire key max_trajectories
  // — unchanged since it's also used server-side for credit-cost derivation
  // and the bindcraft QC-pass-target formula, and is already stored under
  // that key in historical job records.
  max_trajectories: "Number of Designs",
};

@Component({
  selector: "app-job-details",
  imports: [
    AlertComponent,
    RouterLink,
    NgIconComponent,
    LoadingComponent,
    DialogComponent,
    ButtonComponent,
    TooltipComponent,
    SinglePredictionReportComponent,
    JobResultsReportComponent,
    WorkflowPapersComponent,
  ],
  providers: [
    provideIcons({
      heroArrowDownTray,
      heroArrowLeft,
      heroChartBarSquare,
      heroCog6Tooth,
      heroCommandLine,
      heroDocumentText,
      heroExclamationCircle,
      heroFolder,
      heroTrash,
    }),
    DatePipe,
  ],
  templateUrl: "./job-details.html",
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: "./job-details.scss",
})
export default class JobDetailsComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private router = inject(Router);
  private jobsService = inject(JobsService);
  private resultsService = inject(ResultsService);
  private healthService = inject(HealthService);
  private datePipe = inject(DatePipe);

  // Page state
  job = signal<JobListItem | null>(null);
  loading = signal<boolean>(false);
  error = signal<string | null>(null);
  // Driven by the system health API (GET /api/health/components): true when any
  // monitored component is not healthy, so we can warn that job status / logs may
  // be stale. The accompanying message comes from the backend.
  systemUnhealthy = signal<boolean>(false);
  healthMessage = signal<string | null>(null);
  showDeleteDialog = signal<boolean>(false);
  deleting = signal<boolean>(false);
  deleteError = signal<string | null>(null);

  // Results state
  activeTab = signal<JobResultsTab>(DEFAULT_JOB_RESULTS_TAB);
  reportUrl = signal<SafeResourceUrl | null>(null);
  reportLoading = signal(false);
  reportError = signal<string | null>(null);
  filesItems = signal<ResultFileRef[]>([]);
  filesLoading = signal(false);
  filesError = signal<string | null>(null);
  private readonly downloadAllStatus =
    signal<ResultDownloadsResponse["downloadAllStatus"]>(undefined);
  settingsItems = signal<JobSettingItem[]>([]);
  settingsLoading = signal(false);
  settingsError = signal<string | null>(null);
  private settingsRequest?: Observable<ResultSettingParamsResponse>;
  private reuseRequest?: Subscription;
  private readonly reuseButton = viewChild<
    ButtonComponent,
    ElementRef<HTMLElement>
  >("reuseButton", { read: ElementRef });
  readonly reusingSettings = signal(false);
  readonly reuseError = signal<string | null>(null);
  logsItems = signal<string[]>([]);
  logsLoading = signal(false);
  logsError = signal<string | null>(null);
  downloadingAllFiles = signal(false);
  readonly preparingDownloadAll = computed(() => {
    const status = this.downloadAllStatus();
    return status === "pending" || status === "building";
  });
  isTerminalJob = computed(() => {
    const status = this.job()?.status;
    return isTerminalJobStatus(status);
  });
  canDownloadAllFiles = computed(
    () =>
      this.isTerminalJob() &&
      !this.filesLoading() &&
      !this.filesError() &&
      !this.preparingDownloadAll() &&
      this.filesItems().length > 0
  );

  /** Normalised name; also what picks the report's adapter, alongside the tool. */
  workflowName = computed(() => normalizeWorkflowName(this.job()?.workflow));
  private readonly reuseWorkflow = computed(() =>
    THEMES.flatMap((theme) => theme.workflows).find(
      (workflow) =>
        !workflow.disabled &&
        normalizeWorkflowName(workflow.id) === this.workflowName()
    )
  );

  isSinglePrediction = computed(
    () => this.workflowName() === "single prediction"
  );

  hasResultsReport = computed(() =>
    RESULTS_REPORT_WORKFLOWS.has(this.workflowName())
  );

  // Categories the backend bundles as one zip instead of listing individually.
  zipCategories = signal<string[]>([]);
  downloadingCategory = signal<string | null>(null);

  canDownloadCategory(category: string): boolean {
    // Temporarily disable the PDB and PAE category archives while downloads are unreliable.
    return (
      category !== "pdb" &&
      category !== "pae" &&
      this.isTerminalJob() &&
      this.zipCategories().includes(category) &&
      !this.filesLoading() &&
      !this.filesError() &&
      this.filesItems().length > 0
    );
  }

  getCategoryZipFilename(category: string, jobName: string): string {
    return `${category}_${jobName}.zip`;
  }

  hasInteractiveReport = computed(
    () => this.isSinglePrediction() || this.hasResultsReport()
  );

  /** Sticky for the life of the job: flipping back would remount the failing
   *  view and loop. */
  reportFallback = signal(false);

  readonly tabs: Array<{
    id: JobResultsTab;
    label: string;
    icon: string;
    description?: string;
  }> = [
    { id: "results", label: "Results", icon: "heroChartBarSquare" },
    {
      id: "files",
      label: "Files",
      icon: "heroFolder",
      description: "Download individual result files from this workflow run.",
    },
    { id: "settings", label: "Settings", icon: "heroCog6Tooth" },
    { id: "logs", label: "Logs", icon: "heroCommandLine" },
    {
      id: "citations",
      label: "Citations",
      icon: "heroDocumentText",
      description:
        "Cite the workflow and platform used to produce the results from this run.",
    },
  ];

  activeTabInfo = computed(() =>
    this.tabs.find((tab) => tab.id === this.activeTab())
  );

  // The jobs list's page and filters, so going back returns to the same view
  readonly jobsListQueryParams: Params;

  constructor() {
    // A job passed through router navigation state lets us render immediately
    // without an extra round-trip when arriving from the jobs list.
    const navState = this.router.getCurrentNavigation()?.extras.state;
    const navigatedJob = navState?.["job"] as JobListItem | undefined;
    if (navigatedJob) {
      this.job.set(this.jobsService.normalizeJob(navigatedJob));
    }
    this.jobsListQueryParams =
      (navState?.["jobsListQueryParams"] as Params | undefined) ?? {};

    // Reset and reload the results whenever the selected job changes.
    effect((onCleanup) => {
      this.job();
      this.activeTab.set(this.getDefaultTab());
      this.reportFallback.set(false);
      if (this.hasInteractiveReport()) this.resetReportState();
      else this.loadReport();
      const downloadsRequest = this.loadDownloads();
      onCleanup(() => downloadsRequest?.unsubscribe());
      this.loadSettings();
      this.resetLogsState();
    });
  }

  ngOnInit(): void {
    this.checkSystemHealth();

    const id = this.route.snapshot.paramMap.get("id");
    if (!id) {
      this.error.set("Job not found.");
      return;
    }

    // Already have the job from navigation state and it matches the route.
    if (this.job()?.id === id) {
      return;
    }

    this.loadJob(id);
  }

  /**
   * Check overall system health and surface a warning when any monitored
   * component is not healthy. Best-effort: a failed health check leaves the
   * page untouched.
   */
  private checkSystemHealth(): void {
    this.healthService
      .getComponentsHealth()
      .pipe(
        catchError((err) => {
          console.error("Error checking system health:", err);
          return EMPTY;
        })
      )
      .subscribe((health) => {
        const unhealthy = health.overallStatus !== "healthy";
        this.systemUnhealthy.set(unhealthy);
        this.healthMessage.set(unhealthy ? health.message : null);
      });
  }

  dismissHealthAlert(): void {
    this.systemUnhealthy.set(false);
  }

  private loadJob(id: string): void {
    this.loading.set(true);
    this.error.set(null);
    this.jobsService
      .getJob(id)
      .pipe(
        catchError((err) => {
          console.error("Error loading job:", err);
          this.error.set("Failed to load job. Please try again.");
          this.loading.set(false);
          return EMPTY;
        })
      )
      .subscribe((job) => {
        if (!job) {
          this.error.set("Job not found.");
        } else {
          this.job.set(job);
        }
        this.loading.set(false);
      });
  }

  openDeleteDialog(): void {
    this.deleteError.set(null);
    this.showDeleteDialog.set(true);
  }

  closeDeleteDialog(): void {
    this.showDeleteDialog.set(false);
  }

  confirmDelete(): void {
    const job = this.job();
    if (!job) {
      this.closeDeleteDialog();
      return;
    }

    this.deleteError.set(null);
    this.deleting.set(true);
    this.jobsService
      .deleteJob(job.id)
      .pipe(
        catchError((err) => {
          console.error("Error deleting job:", err);
          this.deleteError.set("Failed to delete job. Please try again.");
          this.deleting.set(false);
          this.closeDeleteDialog();
          return EMPTY;
        })
      )
      .subscribe(() => {
        this.deleting.set(false);
        this.closeDeleteDialog();
        this.router.navigate(["/my-jobs"], {
          queryParams: this.jobsListQueryParams,
        });
      });
  }

  downloadAllFiles(): void {
    const job = this.job();
    if (!job || !this.canDownloadAllFiles() || this.downloadingAllFiles()) {
      return;
    }

    this.downloadingAllFiles.set(true);
    this.resultsService
      .getDownloadAllLink(job.id)
      .pipe(
        catchError((err) => {
          console.error("Error downloading all files:", err);
          return EMPTY;
        }),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.downloadingAllFiles.set(false))
      )
      .subscribe(({ url }) => startBrowserDownloadFromUrl(url));
  }

  downloadCategoryZip(category: string): void {
    const job = this.job();
    if (
      !job ||
      !this.canDownloadCategory(category) ||
      this.downloadingCategory() === category
    ) {
      return;
    }

    this.downloadingCategory.set(category);
    this.resultsService
      .downloadCategory(job.id, category)
      .pipe(
        catchError((err) => {
          console.error(`Error downloading ${category} files:`, err);
          return EMPTY;
        }),
        finalize(() => this.downloadingCategory.set(null))
      )
      .subscribe((response) => {
        if (!response.body) {
          return;
        }

        const filename =
          this.getDownloadFilename(
            response.headers.get("content-disposition")
          ) ?? this.getCategoryZipFilename(category, job.jobName);
        startBrowserDownload(response.body, filename);
      });
  }

  setActiveTab(tab: JobResultsTab): void {
    if (this.isTabDisabled(tab)) {
      return;
    }

    if (tab !== "settings") this.reuseRequest?.unsubscribe();
    this.activeTab.set(tab);
    if (tab === "logs") {
      this.loadLogs();
    }
  }

  reuseSettings(): void {
    const job = this.job();
    const workflow = this.reuseWorkflow();
    if (!job || !this.settingsRequest || this.reusingSettings()) {
      return;
    }

    this.reuseError.set(null);
    this.reusingSettings.set(true);
    this.reuseRequest = this.settingsRequest
      .pipe(
        switchMap((response) => {
          if (this.job()?.id !== job.id) return EMPTY;
          const settings = readReusableJobSettings(response.settingParams);
          if (
            response.runId !== job.id ||
            !workflow ||
            settings?.workflow !== workflow.id
          ) {
            throw new Error(
              "This job did not save all the inputs needed to reuse its settings."
            );
          }
          // Pass settings in memory so entity sequences, FASTA inputs, and PDB
          // filenames and contents stay out of the URL and browser history.
          return this.router.navigate([workflow.href], { info: settings });
        }),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.reusingSettings.set(false))
      )
      .subscribe({
        error: (error: unknown) => this.reuseError.set(getErrorMessage(error)),
      });
  }

  dismissReuseError(): void {
    this.reuseError.set(null);
    this.reuseButton()?.nativeElement.querySelector("button")?.focus();
  }

  isTabDisabled(tab: JobResultsTab): boolean {
    return (tab === "results" || tab === "files") && !this.isTerminalJob();
  }

  private getDefaultTab(): JobResultsTab {
    return this.isTerminalJob() ? "results" : DEFAULT_JOB_RESULTS_TAB;
  }

  getSummaryItems(
    job: JobListItem
  ): Array<{ label: string; value: string; tooltip?: string }> {
    return [
      { label: "Workflow type", value: job.workflow || "N/A" },
      { label: "Tool", value: formatToolName(job.tool) || "N/A" },
      {
        label: "Submitted date",
        value: this.datePipe.transform(job.submittedAt, "dd/MM/yyyy") ?? "",
      },
      {
        label: "Max score",
        tooltip: getMaxScoreHint(job.workflow),
        value:
          job.score === null
            ? "N/A"
            : formatDecimals(job.score, SCORE_DECIMALS),
      },
    ];
  }

  getStatusClass(status: string): string {
    return statusTagClass(status);
  }

  getFiles(job: JobListItem): string[] {
    return [
      `${job.jobName.replace(/\s+/g, "_").toLowerCase()}_summary.json`,
      `${job.id}_metadata.txt`,
      `${job.id}_results_archive.zip`,
    ];
  }

  getCitationKeys(job: JobListItem): readonly string[] {
    return getWorkflowRunCitationKeys(job.workflow, job.tool);
  }

  formatCategoryName(category: string): string {
    // List of known file extensions and abbreviations that should be uppercase
    const uppercaseWords = new Set([
      "pdb",
      "csv",
      "json",
      "xml",
      "html",
      "pdf",
      "zip",
      "txt",
      "tsv",
      "pae",
    ]);

    // Replace underscores with spaces
    const withSpaces = category.replace(/_/g, " ");

    // Split into words and format each
    const words = withSpaces.split(" ");
    const formatted = words.map((word) => {
      const lower = word.toLowerCase();
      if (uppercaseWords.has(lower)) {
        return word.toUpperCase();
      }
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    });

    return formatted.join(" ");
  }

  /** Files grouped by category, excluding hidden ones (offered as a zip
   * instead). `filesItems()` itself stays unfiltered for report components. */
  getFilesByCategory(): Array<{
    category: string;
    files: Array<{ label: string; url: string }>;
  }> {
    const hidden = this.zipCategories();
    const grouped = new Map<string, Array<{ label: string; url: string }>>();

    this.filesItems().forEach((file) => {
      if (hidden.includes(file.category)) {
        return;
      }
      if (!grouped.has(file.category)) {
        grouped.set(file.category, []);
      }
      grouped.get(file.category)!.push({ label: file.label, url: file.url });
    });

    return Array.from(grouped.entries()).map(([category, files]) => ({
      category: this.formatCategoryName(category),
      files,
    }));
  }

  onReportLoad(): void {
    this.reportLoading.set(false);
    this.reportError.set(null);
  }

  onReportError(): void {
    this.reportLoading.set(false);
    this.reportUrl.set(null);
    this.reportError.set("Failed to load report.");
  }

  private getDownloadFilename(
    contentDisposition: string | null
  ): string | null {
    if (!contentDisposition) {
      return null;
    }

    const encodedMatch = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i);
    if (encodedMatch?.[1]) {
      try {
        return decodeURIComponent(encodedMatch[1].trim());
      } catch {
        return encodedMatch[1].trim();
      }
    }

    return (
      contentDisposition.match(/filename="([^"]+)"/i)?.[1]?.trim() ??
      contentDisposition.match(/filename=([^;]+)/i)?.[1]?.trim() ??
      null
    );
  }

  /** Opens a setting's raw text (e.g. the submitted FASTA) as plain text in a
   *  new tab, like the presigned FASTA links of the other workflows. */
  openSettingText(text: string): void {
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const objectUrl = URL.createObjectURL(blob);
    window.open(objectUrl, "_blank", "noopener");
    // The new tab loads the blob asynchronously; give it time before
    // releasing the URL.
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  }

  onInteractiveReportUnavailable(): void {
    if (this.reportFallback()) return;
    this.reportFallback.set(true);
    this.loadReport();
  }

  private resetReportState(): void {
    this.reportUrl.set(null);
    this.reportError.set(null);
    this.reportLoading.set(false);
  }

  private loadReport(): void {
    const job = this.job();
    if (!job) {
      this.resetReportState();
      return;
    }

    this.reportLoading.set(true);
    this.reportError.set(null);
    this.resultsService
      .getJobReport(job.id)
      .pipe(
        catchError((err) => {
          console.error("Error loading job report:", err);
          this.reportLoading.set(false);
          this.reportUrl.set(null);
          this.reportError.set("Failed to load report.");
          return EMPTY;
        })
      )
      .subscribe((reportResourceUrl) => {
        if (reportResourceUrl) {
          // URL fetched successfully; keep reportLoading true until iframe load event fires.
          this.reportUrl.set(reportResourceUrl);
        } else {
          // No report will be loaded into the iframe; stop showing the loading indicator.
          this.reportUrl.set(null);
          this.reportError.set("No report available for this job.");
          this.reportLoading.set(false);
        }
      });
  }

  private loadSettings(): void {
    const job = this.job();
    this.reuseRequest?.unsubscribe();
    this.reuseError.set(null);
    if (!job) {
      this.settingsRequest = undefined;
      this.settingsItems.set([]);
      this.settingsError.set(null);
      this.settingsLoading.set(false);
      return;
    }

    this.settingsLoading.set(true);
    this.settingsError.set(null);
    this.settingsRequest = this.resultsService.getJobSettingParams(job.id).pipe(
      tap((response) => {
        if (this.job()?.id !== job.id) return;
        this.settingsItems.set(this.normalizeSettings(response.settingParams));
        this.settingsError.set(null);
        this.settingsLoading.set(false);
      }),
      takeUntilDestroyed(this.destroyRef),
      shareReplay({ bufferSize: 1, refCount: true })
    );
    this.settingsRequest.subscribe({
      error: (err: unknown) => {
        if (this.job()?.id !== job.id) return;
        console.error("Error loading job settings:", err);
        this.settingsItems.set([]);
        this.settingsError.set("Failed to load settings.");
        this.settingsLoading.set(false);
      },
    });
  }

  private loadDownloads(): Subscription | undefined {
    const job = this.job();
    this.downloadAllStatus.set(undefined);
    if (!job) {
      this.filesItems.set([]);
      this.filesError.set(null);
      this.filesLoading.set(false);
      this.zipCategories.set([]);
      return;
    }

    this.filesLoading.set(true);
    this.filesError.set(null);
    return this.resultsService
      .getJobDownloads(job.id)
      .pipe(
        catchError((err) => {
          console.error("Error loading job downloads:", err);
          this.filesLoading.set(false);
          this.filesItems.set([]);
          this.filesError.set("Failed to load files.");
          this.zipCategories.set([]);
          return EMPTY;
        })
      )
      .subscribe((response) => {
        this.downloadAllStatus.set(response.downloadAllStatus);
        this.filesItems.set(
          response.downloads.map((download) => ({
            label: download.label,
            url: this.normalizeDownloadUrl(download.url),
            key: download.key,
            category: download.category,
          }))
        );
        this.zipCategories.set(response.zipCategories ?? []);
        this.filesLoading.set(false);
      });
  }

  private loadLogs(): void {
    const job = this.job();
    if (!job) {
      this.resetLogsState();
      return;
    }

    this.logsLoading.set(true);
    this.logsError.set(null);
    this.resultsService
      .getJobLogs(job.id)
      .pipe(
        catchError((err) => {
          console.error("Error loading job logs:", err);
          this.logsLoading.set(false);
          this.logsItems.set([]);
          this.logsError.set("Failed to load logs.");
          return EMPTY;
        })
      )
      .subscribe((response) => {
        this.logsItems.set(this.normalizeLogsResponse(response));
        this.logsLoading.set(false);
      });
  }

  private normalizeDownloadUrl(url: string): string {
    return url.startsWith("http") ? url : `${environment.apiBaseUrl}${url}`;
  }

  private resetLogsState(): void {
    this.logsItems.set([]);
    this.logsError.set(null);
    this.logsLoading.set(false);
  }

  private normalizeLogsResponse(response: ResultLogsResponse): string[] {
    const formattedEntries = response.formattedEntries;
    if (Array.isArray(formattedEntries) && formattedEntries.length > 0) {
      return formattedEntries
        .map((entry) => (entry.message || entry.raw || "").trim())
        .filter((line) => line.length > 0);
    }

    if (Array.isArray(response.entries) && response.entries.length > 0) {
      return response.entries
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
    }

    return this.normalizeLogs(response.logs);
  }

  private normalizeLogs(logs: string | string[] | null | undefined): string[] {
    if (!logs) {
      return [];
    }

    if (Array.isArray(logs)) {
      return logs.map((line) => line.trim()).filter((line) => line.length > 0);
    }

    return logs
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  }

  private normalizeSettings(
    settingParams: Record<string, unknown> | null | undefined
  ): JobSettingItem[] {
    if (!settingParams) {
      return [];
    }

    const workflowName = this.workflowName();
    const allowedKeys = ALLOWED_SETTING_KEYS_BY_WORKFLOW[workflowName];

    const isKeyVisible = (key: string): boolean => {
      return allowedKeys
        ? allowedKeys.has(key)
        : !this.shouldHideSettingKey(key);
    };

    // Some fields can appear under more than one key (e.g. a tool setting
    // mirrored into a second field for a downstream consumer); keep only the
    // first occurrence.
    const seenKeys = new Set<string>();

    const items: JobSettingItem[] = [];
    for (const [key, value] of Object.entries(settingParams)) {
      // paramsText is the backend's internal Nextflow launch params — an
      // audit trail of what was actually sent to Seqera, not something the
      // user typed in the form. It re-sends other fields under the
      // pipeline's own parameter names (e.g. num_designs for
      // number_of_final_designs), so showing it just duplicates real rows.
      if (key.startsWith("_") || key === "paramsText" || seenKeys.has(key)) {
        continue;
      }

      if (isKeyVisible(key)) {
        seenKeys.add(key);
        items.push(
          key === "fastaContent" && typeof value === "string" && value
            ? this.fastaContentItem(value, settingParams)
            : this.normalizeSettingItem(key, value)
        );
      }
    }

    if (
      WORKFLOWS_WITH_IMPLICIT_BOLTZ_POTENTIALS.has(workflowName) &&
      settingParams["tool"] === "boltz" &&
      !seenKeys.has("boltz_use_potentials")
    ) {
      items.push(this.normalizeSettingItem("boltz_use_potentials", false));
    }

    return items;
  }

  private static readonly HIDDEN_SETTING_KEYS = new Set([
    "settings_filters",
    "settings_advanced",
    "runname",
    "sample_id",
    "configprofiles",
    // Mirrored from max_trajectories so a downstream QC-pass target never
    // gates the run below the requested count — same value, second key.
    "number_of_final_designs",
    // Copied from the job name, already shown as the page title.
    "binder_name",
    // Derived from target_hotspot_residues to satisfy the Nextflow pipeline's
    // chain-list requirement — not something the user enters directly.
    "chains",
  ]);

  /** The submitted FASTA as a filename link (opened via openSettingText)
   *  rather than the raw sequences inline. */
  private fastaContentItem(
    content: string,
    settingParams: Record<string, unknown>
  ): JobSettingItem {
    const fileUrl = settingParams["fastaFileUrl"];
    const filename =
      typeof fileUrl === "string" && fileUrl
        ? this.extractFilename(fileUrl)
        : "sequences.fasta";
    return {
      label: this.formatSettingLabel("fastaContent"),
      value: filename,
      details: [],
      openableText: content,
    };
  }

  private shouldHideSettingKey(key: string): boolean {
    return JobDetailsComponent.HIDDEN_SETTING_KEYS.has(key.toLowerCase());
  }

  private normalizeSettingItem(key: string, value: unknown): JobSettingItem {
    if (this.isSchemaSettingParam(value)) {
      const details: string[] = [];
      if (value.description) {
        details.push(value.description);
      }
      if (value.helpText) {
        details.push(`Help: ${value.helpText}`);
      }
      if (value.placeholder) {
        details.push(`Placeholder: ${value.placeholder}`);
      }
      if (value.required) {
        details.push("Required");
      }
      details.push(...this.formatValidationDetails(value.validation));
      const rawValue = this.formatSettingValue(value.value);
      const isFileDownload = this.isFileDownloadKey(key);
      return {
        label: value.label || this.formatSettingLabel(key),
        value: isFileDownload ? this.extractFilename(rawValue) : rawValue,
        details,
        ...(isFileDownload && rawValue.startsWith("http")
          ? { url: rawValue, openInline: INLINE_FASTA_KEYS.has(key) }
          : {}),
      };
    }

    const rawValue = this.formatSettingValue(value);
    const isFileDownload = this.isFileDownloadKey(key);
    return {
      label: this.formatSettingLabel(key),
      value: isFileDownload ? this.extractFilename(rawValue) : rawValue,
      details: [],
      ...(isFileDownload && rawValue.startsWith("http")
        ? { url: rawValue, openInline: INLINE_FASTA_KEYS.has(key) }
        : {}),
    };
  }

  private isFileDownloadKey(key: string): boolean {
    const lower = key.toLowerCase();
    // *Content keys hold raw FASTA text, not a path — never trim to a filename.
    if (lower.endsWith("content")) return false;
    return lower.includes("pdb") || lower.includes("fasta");
  }

  private extractFilename(path: string): string {
    if (!path || path === "N/A") return path;
    const withoutQuery = path.split(/[?#]/)[0];
    const parts = withoutQuery.split(/[/\\]/);
    return parts.filter((p) => p.length > 0).pop() ?? path;
  }

  private formatSettingLabel(key: string): string {
    const compact = key.replace(/^_+/, "");
    if (!compact) {
      return key;
    }
    if (SETTING_LABEL_OVERRIDES[compact]) {
      return SETTING_LABEL_OVERRIDES[compact];
    }
    return compact
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (char) => char.toUpperCase());
  }

  private formatSettingValue(value: unknown): string {
    if (value === null || value === undefined) {
      return "N/A";
    }
    if (typeof value === "string") {
      return value.trim() || "N/A";
    }
    if (typeof value === "number" || typeof value === "boolean") {
      return String(value);
    }
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }

  private formatValidationDetails(
    validation: Record<string, unknown> | undefined
  ): string[] {
    if (!validation) {
      return [];
    }

    const details: string[] = [];
    if (validation["min"] !== undefined) {
      details.push(`Min: ${validation["min"]}`);
    }
    if (validation["max"] !== undefined) {
      details.push(`Max: ${validation["max"]}`);
    }
    if (validation["minLength"] !== undefined) {
      details.push(`Min length: ${validation["minLength"]}`);
    }
    if (validation["maxLength"] !== undefined) {
      details.push(`Max length: ${validation["maxLength"]}`);
    }
    if (validation["pattern"]) {
      details.push(`Pattern: ${validation["pattern"]}`);
    }
    if (validation["format"]) {
      details.push(`Format: ${validation["format"]}`);
    }
    return details;
  }

  private isSchemaSettingParam(value: unknown): value is {
    label?: string;
    value?: unknown;
    description?: string;
    placeholder?: string;
    helpText?: string;
    required?: boolean;
    validation?: Record<string, unknown>;
  } {
    return typeof value === "object" && value !== null && "value" in value;
  }
}
