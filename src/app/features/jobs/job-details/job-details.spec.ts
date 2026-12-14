import {
  Component,
  input,
  output,
  ChangeDetectionStrategy,
} from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { HttpHeaders, HttpResponse } from "@angular/common/http";
import { By, DomSanitizer } from "@angular/platform-browser";
import {
  ActivatedRoute,
  Navigation,
  provideRouter,
  Router,
} from "@angular/router";
import { defer, of, Subject, throwError } from "rxjs";

import JobDetailsComponent from "./job-details";
import {
  ResultLogsResponse,
  ResultSettingParamsResponse,
  ResultsService,
} from "../services/results.service";
import { JobListItem, JobsService } from "../services/jobs.service";
import { HealthService } from "../services/health.service";
import { SinglePredictionReportComponent } from "../components/single-prediction-report/single-prediction-report.component";
import { JobResultsReportComponent } from "../components/job-results-report/job-results-report.component";
import { ResultFileRef } from "../shared/prediction-results.utils";
import { environment } from "../../../../environments/environment";

type JobDetailsPrivateApi = {
  normalizeLogsResponse: (response: ResultLogsResponse) => string[];
  normalizeLogs: (logs: string | string[] | null | undefined) => string[];
  normalizeSettings: (
    settingParams: Record<string, unknown> | null | undefined
  ) => Array<{
    label: string;
    value: string;
    details: string[];
    url?: string;
    openInline?: boolean;
    openableText?: string;
  }>;
  formatSettingLabel: (key: string) => string;
  formatSettingValue: (value: unknown) => string;
  formatValidationDetails: (
    validation: Record<string, unknown> | undefined
  ) => string[];
  isFileDownloadKey: (key: string) => boolean;
  extractFilename: (path: string) => string;
};

/** Stands in for the report view: only its `unavailable` output matters here. */
@Component({
  selector: "app-single-prediction-report",
  changeDetection: ChangeDetectionStrategy.Eager,
  template: "",
})
class SinglePredictionReportStubComponent {
  runId = input.required<string>();
  files = input<readonly ResultFileRef[]>([]);
  filesLoading = input(false);
  filesError = input<string | null>(null);
  unavailable = output<void>();
}

@Component({
  selector: "app-job-results-report",
  changeDetection: ChangeDetectionStrategy.Eager,
  template: "",
})
class JobResultsReportStubComponent {
  runId = input.required<string>();
  workflow = input("");
  tool = input("");
  files = input<readonly ResultFileRef[]>([]);
  filesLoading = input(false);
  filesError = input<string | null>(null);
  unavailable = output<void>();
}

const deNovoDesignJob: JobListItem = {
  id: "job-dn",
  jobName: "BindCraft run",
  tool: "Bindcraft",
  workflow: "De Novo Design",
  status: "Completed",
  submittedAt: "2026-03-12T09:00:00Z",
  score: 0.85,
  finalDesignCount: 5,
};

const singlePredictionJob: JobListItem = {
  id: "job-sp",
  jobName: "Boltz run",
  tool: "Boltz",
  workflow: "Single Prediction",
  status: "Completed",
  submittedAt: "2026-03-12T10:00:00Z",
  score: 0.9,
  finalDesignCount: null,
};

const bulkPredictionJob: JobListItem = {
  id: "job-bp",
  jobName: "Colabfold bulk run",
  tool: "Colabfold",
  workflow: "Bulk Prediction",
  status: "Completed",
  submittedAt: "2026-03-12T12:00:00Z",
  score: 0.8,
  finalDesignCount: null,
};

describe("JobDetailsComponent", () => {
  let component: JobDetailsComponent;
  let fixture: ComponentFixture<JobDetailsComponent>;
  let mockJobsService: jasmine.SpyObj<JobsService>;
  let resultsService: jasmine.SpyObj<ResultsService>;
  let mockHealthService: jasmine.SpyObj<HealthService>;
  let sanitizer: DomSanitizer;
  let routeId: string | null;

  const mockJob: JobListItem = {
    id: "job-1",
    jobName: "Example job",
    tool: "Boltz",
    workflow: "Interaction Screening",
    status: "Completed",
    submittedAt: "2026-03-12T10:00:00Z",
    score: 0.95,
    finalDesignCount: 3,
  };

  /** Every workflow the portal names now renders its own report, so the
   *  packaged iframe is what a run it does not recognise falls back to. */
  const packagedReportJob: JobListItem = {
    ...mockJob,
    id: "job-packaged",
    jobName: "Unrecognised run",
    workflow: "Some Other Workflow",
  };

  const fallbackJob: JobListItem = {
    id: "job-2",
    jobName: "Queued job",
    tool: "",
    workflow: "",
    status: "In queue",
    submittedAt: "2026-03-12T11:00:00Z",
    score: null,
    finalDesignCount: null,
  };

  const failedJob: JobListItem = {
    ...mockJob,
    id: "job-failed",
    jobName: "Failed job",
    status: "Failed",
    score: null,
  };

  const stoppedJob: JobListItem = {
    ...mockJob,
    id: "job-stopped",
    jobName: "Stopped job",
    status: "Stopped",
    score: null,
  };

  const privateApi = () => component as unknown as JobDetailsPrivateApi;

  beforeEach(async () => {
    routeId = mockJob.id;

    mockJobsService = jasmine.createSpyObj("JobsService", [
      "getJob",
      "deleteJob",
      "normalizeJob",
      "listJobs",
    ]);
    mockJobsService.normalizeJob.and.callFake((job) => job);
    mockJobsService.getJob.and.returnValue(of(mockJob));
    mockJobsService.deleteJob.and.returnValue(
      of({
        runId: mockJob.id,
        deleted: true,
        cancelledBeforeDelete: false,
        message: "Deleted",
      })
    );

    resultsService = jasmine.createSpyObj<ResultsService>("ResultsService", [
      "getJobReport",
      "getJobDownloads",
      "getDownloadAllLink",
      "downloadCategory",
      "getJobSettingParams",
      "getJobLogs",
    ]);

    mockHealthService = jasmine.createSpyObj("HealthService", [
      "getComponentsHealth",
    ]);
    mockHealthService.getComponentsHealth.and.returnValue(
      of({
        overallStatus: "healthy",
        checkedAt: "2026-06-25T03:12:55Z",
        message: null,
      })
    );

    await TestBed.configureTestingModule({
      imports: [JobDetailsComponent],
      providers: [
        provideRouter([]),
        { provide: JobsService, useValue: mockJobsService },
        { provide: ResultsService, useValue: resultsService },
        { provide: HealthService, useValue: mockHealthService },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { paramMap: { get: () => routeId } },
          },
        },
      ],
    })
      .overrideComponent(JobDetailsComponent, {
        remove: {
          imports: [SinglePredictionReportComponent, JobResultsReportComponent],
        },
        add: {
          imports: [
            SinglePredictionReportStubComponent,
            JobResultsReportStubComponent,
          ],
        },
      })
      .compileComponents();

    sanitizer = TestBed.inject(DomSanitizer);
    resultsService.getJobReport.and.returnValue(
      of(
        sanitizer.bypassSecurityTrustResourceUrl(
          "https://example.test/report.html"
        )
      )
    );
    resultsService.getJobDownloads.and.returnValue(
      of({ runId: mockJob.id, downloads: [] })
    );
    resultsService.downloadCategory.and.returnValue(
      of(
        new HttpResponse({
          body: new Blob(["zip"], { type: "application/zip" }),
          headers: new HttpHeaders({
            "content-disposition": 'attachment; filename="alignment.zip"',
          }),
        })
      )
    );
    resultsService.getJobSettingParams.and.returnValue(
      of({
        runId: mockJob.id,
        settingParams: {
          binder_name: {
            label: "Binder Name",
            value: "PDL1",
            required: true,
            description: "Target binder name",
          },
          settings_filters: "https://example.test/default_filters.json",
          settings_advanced: "https://example.test/default_advanced.json",
          _source: "fallback_local",
          min_length: {
            label: "Min Length",
            value: 60,
            validation: { min: 1 },
          },
          max_length: {
            label: "Max Length",
            value: 120,
            validation: { max: 500 },
          },
        },
      })
    );
    resultsService.getJobLogs.and.returnValue(
      of({
        runId: mockJob.id,
        entries: ["raw line that should not render first"],
        formattedEntries: [
          {
            index: 0,
            raw: "Loading nextflow/25.10.3",
            message: "Loading nextflow/25.10.3",
            level: "INFO",
          },
          {
            index: 1,
            raw: " Loading requirement: java/jdk-17.0.2",
            message: "Loading requirement: java/jdk-17.0.2",
            level: "INFO",
          },
        ],
        logs: "fallback line",
      })
    );

    fixture = TestBed.createComponent(JobDetailsComponent);
    component = fixture.componentInstance;
  });

  /** Loads a job whose results tab is the packaged report iframe. */
  const usePackagedReportJob = () => {
    mockJobsService.getJob.and.returnValue(of(packagedReportJob));
    routeId = packagedReportJob.id;
  };

  /** Flush ngOnInit, the job-loading subscription, and the results effect. */
  const render = () => {
    fixture.detectChanges();
    fixture.detectChanges();
  };

  // --- Page behaviour -------------------------------------------------------

  it("should create", () => {
    expect(component).toBeTruthy();
  });

  it("opens the matching workflow from the Settings tab with the original inputs", () => {
    const navigate = spyOn(TestBed.inject(Router), "navigate").and.resolveTo(
      true
    );
    const settings = {
      workflow: "interaction-screening",
      jobName: "my-run",
      selectedTool: "boltz",
      queryFasta: ">q\nACD",
      targetFasta: ">t\nEFG",
    } as const;
    resultsService.getJobSettingParams.and.returnValue(
      of({
        runId: mockJob.id,
        settingParams: {
          workflow: settings.workflow,
          runName: settings.jobName,
          tool: settings.selectedTool,
          queryFasta: settings.queryFasta,
          targetFasta: settings.targetFasta,
        },
      })
    );
    render();
    const reuseButton = () =>
      Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll("button")
      ).find((button) => button.textContent?.trim() === "Reuse Settings");
    expect(reuseButton()).toBeUndefined();
    component.setActiveTab("settings");
    fixture.detectChanges();
    reuseButton()!.click();
    expect(resultsService.getJobSettingParams).toHaveBeenCalledOnceWith(
      mockJob.id
    );
    expect(navigate).toHaveBeenCalledOnceWith(
      ["/structure-prediction/interaction-screening"],
      { info: settings }
    );
  });

  it("shows a dismissible alert and stays on Settings when the original inputs are missing", () => {
    const navigate = spyOn(TestBed.inject(Router), "navigate");
    resultsService.getJobSettingParams.and.returnValue(
      of({
        runId: mockJob.id,
        settingParams: {
          workflow: "interaction-screening",
          runName: "older-job",
          tool: "boltz",
          fastaContent: ">q\nACD\n>t\nEFG",
        },
      })
    );
    render();
    component.setActiveTab("settings");
    component.reuseSettings();
    fixture.detectChanges();
    const alert = fixture.debugElement.query(By.css('app-alert[role="alert"]'));
    expect(alert?.nativeElement.textContent).toContain(
      "This job did not save all the inputs needed to reuse its settings."
    );
    expect(alert.componentInstance.position()).toBe("fixed");
    expect(component.activeTab()).toBe("settings");
    const close = alert.nativeElement.querySelector("button");
    close.focus();
    close.click();
    fixture.detectChanges();
    expect(document.activeElement?.textContent?.trim()).toBe("Reuse Settings");
    expect(component.reuseError()).toBeNull();
    expect(component.reusingSettings()).toBeFalse();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("shows the API error when the settings request fails", () => {
    spyOn(console, "error");
    const navigate = spyOn(TestBed.inject(Router), "navigate");
    resultsService.getJobSettingParams.and.returnValue(
      throwError(() => ({ error: { detail: "Original input unavailable." } }))
    );
    render();
    component.setActiveTab("settings");
    component.reuseSettings();
    expect(component.reuseError()).toBe("Original input unavailable.");
    expect(navigate).not.toHaveBeenCalled();
  });

  it("clears the settings load error when reuse retries successfully", () => {
    spyOn(console, "error");
    let unavailable = true;
    resultsService.getJobSettingParams.and.returnValue(
      defer(() =>
        unavailable
          ? throwError(() => new Error("Temporarily unavailable"))
          : of({ runId: mockJob.id, settingParams: { tool: "boltz" } })
      )
    );
    render();
    component.setActiveTab("settings");
    expect(component.settingsError()).toBeTruthy();
    unavailable = false;
    component.reuseSettings();
    expect(component.settingsError()).toBeNull();
    expect(component.settingsItems().length).toBeGreaterThan(0);
    expect(component.reuseError()).toContain("did not save all the inputs");
  });

  it("cancels pending reuse when the user leaves the Settings tab", () => {
    const pending = new Subject<ResultSettingParamsResponse>();
    resultsService.getJobSettingParams.and.returnValue(pending);
    const navigate = spyOn(TestBed.inject(Router), "navigate");
    render();
    component.setActiveTab("settings");
    component.reuseSettings();
    expect(component.reusingSettings()).toBeTrue();
    component.setActiveTab("citations");
    expect(component.reusingSettings()).toBeFalse();
    pending.next({
      runId: mockJob.id,
      settingParams: {
        workflow: "interaction-screening",
        runName: "example",
        tool: "boltz",
        queryFasta: ">q\nACD",
        targetFasta: ">t\nEFG",
      },
    });
    pending.complete();
    expect(navigate).not.toHaveBeenCalled();
    expect(component.reuseError()).toBeNull();
  });

  it("should fetch the job by route id when no navigation state is present", () => {
    render();

    expect(mockJobsService.getJob).toHaveBeenCalledWith(mockJob.id);
    expect(component.job()).toEqual(mockJob);
  });

  it("should show an error when the job cannot be found", () => {
    mockJobsService.getJob.and.returnValue(of(null));
    render();

    expect(component.error()).toBe("Job not found.");
  });

  it("should surface an error when fetching the job fails", () => {
    spyOn(console, "error");
    mockJobsService.getJob.and.returnValue(throwError(() => new Error("boom")));
    render();

    expect(component.error()).toBe("Failed to load job. Please try again.");
    expect(component.loading()).toBeFalse();
  });

  it("should delete the job and navigate back to the jobs list", () => {
    render();
    const router = TestBed.inject(Router);
    const navigateSpy = spyOn(router, "navigate");

    const deleteButton = fixture.nativeElement.querySelector(
      'button[aria-label="Delete job"]'
    ) as HTMLButtonElement;
    deleteButton.click();
    expect(component.showDeleteDialog()).toBeTrue();

    component.confirmDelete();

    expect(mockJobsService.deleteJob).toHaveBeenCalledWith(mockJob.id);
    expect(navigateSpy).toHaveBeenCalledWith(["/my-jobs"], {
      queryParams: {},
    });
    expect(component.showDeleteDialog()).toBeFalse();
  });

  it("keeps job details and the delete action available after a failed deletion", () => {
    spyOn(console, "error");
    const navigateSpy = spyOn(TestBed.inject(Router), "navigate");
    mockJobsService.deleteJob.and.returnValues(
      throwError(() => new Error("delete failed")),
      of({
        runId: mockJob.id,
        deleted: true,
        cancelledBeforeDelete: false,
        message: "Deleted",
      })
    );
    render();

    const host = fixture.nativeElement as HTMLElement;
    const deleteButton = () =>
      host.querySelector<HTMLButtonElement>('button[aria-label="Delete job"]');
    const confirmButton = () =>
      host.querySelector<HTMLButtonElement>(
        'app-dialog app-button[variant="primary"] button'
      )!;

    deleteButton()!.click();
    fixture.detectChanges();
    expect(host.querySelector("dialog")!.open).toBeTrue();
    confirmButton().click();
    fixture.detectChanges();

    expect(component.error()).toBeNull();
    expect(component.job()).toEqual(mockJob);
    expect(component.deleting()).toBeFalse();
    expect(component.showDeleteDialog()).toBeFalse();
    expect(host.querySelector("h1")?.textContent).toContain(mockJob.jobName);
    expect(host.textContent).toContain("Workflow type");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Failed to delete job. Please try again."
    );
    expect(deleteButton()?.disabled).toBeFalse();
    expect(navigateSpy).not.toHaveBeenCalled();

    deleteButton()?.click();
    fixture.detectChanges();
    expect(host.querySelector("dialog")!.open).toBeTrue();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    confirmButton().click();
    fixture.detectChanges();

    expect(mockJobsService.deleteJob).toHaveBeenCalledTimes(2);
    expect(mockJobsService.deleteJob).toHaveBeenCalledWith(mockJob.id);
    expect(navigateSpy).toHaveBeenCalledWith(["/my-jobs"], {
      queryParams: {},
    });
    expect(component.deleting()).toBeFalse();
    expect(component.showDeleteDialog()).toBeFalse();
  });

  it("should return to the jobs list with the page and filters it came from", () => {
    const router = TestBed.inject(Router);
    const jobsListQueryParams = { page: "2", status: "Failed" };
    spyOn(router, "getCurrentNavigation").and.returnValue({
      extras: { state: { jobsListQueryParams } },
    } as unknown as Navigation);
    fixture = TestBed.createComponent(JobDetailsComponent);
    component = fixture.componentInstance;
    render();
    const navigateSpy = spyOn(router, "navigate");

    const backLink: HTMLAnchorElement = fixture.nativeElement.querySelector(
      'a[href^="/my-jobs"]'
    );
    expect(backLink.getAttribute("href")).toBe("/my-jobs?page=2&status=Failed");

    component.confirmDelete();
    expect(navigateSpy).toHaveBeenCalledWith(["/my-jobs"], {
      queryParams: jobsListQueryParams,
    });
  });

  it("should show download all files only on the files tab", () => {
    resultsService.getJobDownloads.and.returnValue(
      of({
        runId: mockJob.id,
        downloadAllStatus: "ready",
        downloads: [
          {
            label: "Results CSV",
            key: "results_csv",
            url: "https://cdn.test/results.csv",
            category: "stat_csv",
          },
        ],
      })
    );
    render();

    const downloadButtonSelector =
      'app-button[data-testid="download-all-files"] button';
    expect(
      fixture.nativeElement.querySelector(downloadButtonSelector)
    ).toBeNull();

    component.setActiveTab("files");
    fixture.detectChanges();

    const downloadLink = fixture.nativeElement.querySelector(
      'a[title="Download all files"]'
    ) as HTMLAnchorElement;
    const downloadButton = fixture.nativeElement.querySelector(
      'app-button[data-testid="download-all-files"] button'
    ) as HTMLButtonElement;

    expect(downloadLink).toBeNull();
    expect(downloadButton.disabled).toBeFalse();
    expect(downloadButton.textContent).toContain("Download all files");

    const downloadAllFilesSpy = spyOn(component, "downloadAllFiles");
    downloadButton.click();
    expect(downloadAllFilesSpy).toHaveBeenCalled();

    component.setActiveTab("results");
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector(downloadButtonSelector)
    ).toBeNull();
  });

  for (const downloadAllStatus of ["pending", "building"] as const) {
    it(`should disable download all files while the archive is ${downloadAllStatus}`, () => {
      resultsService.getJobDownloads.and.returnValue(
        of({
          runId: mockJob.id,
          downloadAllStatus,
          downloads: [
            {
              label: "Results CSV",
              key: "results_csv",
              url: "https://cdn.test/results.csv",
              category: "stat_csv",
            },
          ],
        })
      );
      render();
      component.setActiveTab("files");
      fixture.detectChanges();

      const host = fixture.nativeElement as HTMLElement;
      const downloadButton = host.querySelector<HTMLButtonElement>(
        'app-button[data-testid="download-all-files"] button'
      )!;
      expect(downloadButton.disabled).toBeTrue();
      expect(downloadButton.textContent).toContain("Downloads: Preparing");
      expect(
        host.querySelector('a[href="https://cdn.test/results.csv"]')
      ).not.toBeNull();

      component.downloadAllFiles();
      expect(resultsService.getDownloadAllLink).not.toHaveBeenCalled();
    });
  }

  it("should start a native download from the presigned archive URL", () => {
    const url = "https://s3.example.test/results.zip?signature=abc%2Fdef";
    const downloadLink = new Subject<{ url: string }>();
    resultsService.getDownloadAllLink.and.returnValue(downloadLink);
    resultsService.getJobDownloads.and.returnValue(
      of({
        runId: mockJob.id,
        zipCategories: ["pdb"],
        downloads: [
          {
            label: "Results CSV",
            key: "results_csv",
            url: "https://cdn.test/results.csv",
            category: "stat_csv",
          },
        ],
      })
    );
    const createObjectUrlSpy = spyOn(URL, "createObjectURL");
    const clickSpy = spyOn(HTMLAnchorElement.prototype, "click");
    render();
    component.setActiveTab("files");
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    const downloadButton = host.querySelector<HTMLButtonElement>(
      'app-button[data-testid="download-all-files"] button'
    )!;
    downloadButton.click();
    fixture.detectChanges();

    expect(resultsService.getDownloadAllLink).toHaveBeenCalledWith(mockJob.id);
    expect(component.downloadingAllFiles()).toBeTrue();
    expect(downloadButton.disabled).toBeTrue();
    expect(clickSpy).not.toHaveBeenCalled();

    downloadLink.next({ url });
    downloadLink.complete();

    expect(clickSpy).toHaveBeenCalledTimes(1);
    const link = clickSpy.calls.mostRecent().object as HTMLAnchorElement;
    expect(link.href).toBe(url);
    expect(link.hasAttribute("download")).toBeFalse();
    expect(createObjectUrlSpy).not.toHaveBeenCalled();
    expect(component.downloadingAllFiles()).toBeFalse();
  });

  it("should render a disabled download all files button when no files are available", () => {
    render();
    component.setActiveTab("files");
    fixture.detectChanges();

    const downloadLink = fixture.nativeElement.querySelector(
      'a[title="Download all files"]'
    ) as HTMLAnchorElement | null;
    const downloadButton = fixture.nativeElement.querySelector(
      'app-button[data-testid="download-all-files"] button'
    ) as HTMLButtonElement;

    expect(downloadLink).toBeNull();
    expect(downloadButton.disabled).toBeTrue();
  });

  // --- Results panel --------------------------------------------------------

  it("should build and render the job report iframe", () => {
    usePackagedReportJob();
    render();

    expect(resultsService.getJobReport).toHaveBeenCalledWith(
      packagedReportJob.id
    );
    const iframe = fixture.nativeElement.querySelector(
      "iframe"
    ) as HTMLIFrameElement;
    expect(iframe).not.toBeNull();
    expect(iframe.title).toContain(packagedReportJob.jobName);
  });

  it("should show results by default for terminal jobs", () => {
    render();

    expect(component.activeTab()).toBe("results");

    component.job.set(failedJob);
    fixture.detectChanges();

    expect(component.activeTab()).toBe("results");

    component.job.set(stoppedJob);
    fixture.detectChanges();

    expect(component.activeTab()).toBe("results");
  });

  it("should show settings by default for incomplete jobs", () => {
    mockJobsService.getJob.and.returnValue(of(fallbackJob));
    routeId = fallbackJob.id;
    render();

    expect(component.activeTab()).toBe("settings");
  });

  it("should disable results and files tabs until the job is terminal", () => {
    mockJobsService.getJob.and.returnValue(of(fallbackJob));
    routeId = fallbackJob.id;
    render();

    const tabButtons = Array.from(
      fixture.nativeElement.querySelectorAll(
        'nav[aria-label="Job result tabs"] button'
      )
    ) as HTMLButtonElement[];

    expect(tabButtons[0].textContent).toContain("Results");
    expect(tabButtons[0].disabled).toBeTrue();
    expect(tabButtons[1].textContent).toContain("Files");
    expect(tabButtons[1].disabled).toBeTrue();
    expect(tabButtons[2].textContent).toContain("Settings");
    expect(tabButtons[2].disabled).toBeFalse();

    component.setActiveTab("files");
    expect(component.activeTab()).toBe("settings");

    component.job.set(failedJob);
    fixture.detectChanges();

    expect(component.isTabDisabled("results")).toBeFalse();
    expect(component.isTabDisabled("files")).toBeFalse();

    component.job.set(stoppedJob);
    fixture.detectChanges();

    expect(component.isTabDisabled("results")).toBeFalse();
    expect(component.isTabDisabled("files")).toBeFalse();
  });

  it("should switch tabs and reset when the job changes", () => {
    render();

    component.setActiveTab("logs");
    expect(component.activeTab()).toBe("logs");
    expect(resultsService.getJobLogs).toHaveBeenCalledWith(mockJob.id);

    component.job.set(fallbackJob);
    fixture.detectChanges();

    expect(component.activeTab()).toBe("settings");
    expect(resultsService.getJobReport.calls.mostRecent().args).toEqual([
      fallbackJob.id,
    ]);
    expect(resultsService.getJobSettingParams.calls.mostRecent().args).toEqual([
      fallbackJob.id,
    ]);
  });

  it("should reset the active tab when the selected job is cleared", () => {
    render();
    component.setActiveTab("citations");

    component.job.set(null);
    fixture.detectChanges();

    expect(component.activeTab()).toBe("settings");
  });

  it("should clear report state when the selected job is cleared", () => {
    render();
    component.reportUrl.set(
      sanitizer.bypassSecurityTrustResourceUrl(
        "https://example.test/ready.html"
      )
    );
    component.reportError.set("error");

    component.job.set(null);
    fixture.detectChanges();

    expect(component.reportUrl()).toBeNull();
    expect(component.reportError()).toBeNull();
    expect(component.reportLoading()).toBeFalse();
    expect(component.settingsItems()).toEqual([]);
    expect(component.settingsError()).toBeNull();
    expect(component.settingsLoading()).toBeFalse();
    expect(component.logsItems()).toEqual([]);
    expect(component.logsError()).toBeNull();
    expect(component.logsLoading()).toBeFalse();
  });

  it("should render logs tab content", () => {
    render();
    component.setActiveTab("logs");
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain(
      "Loading nextflow/25.10.3"
    );
    expect(fixture.nativeElement.textContent).toContain(
      "Loading requirement: java/jdk-17.0.2"
    );
    expect(fixture.nativeElement.textContent).not.toContain(
      "raw line that should not render first"
    );
  });

  it("should handle logs fetch errors", () => {
    spyOn(console, "error");
    render();
    resultsService.getJobLogs.and.returnValue(
      throwError(() => new Error("logs failed"))
    );

    component.setActiveTab("logs");
    fixture.detectChanges();

    expect(component.logsItems()).toEqual([]);
    expect(component.logsError()).toBe("Failed to load logs.");
    expect(component.logsLoading()).toBeFalse();
  });

  it("should stop loading when the report iframe loads", () => {
    usePackagedReportJob();
    render();
    const iframe = fixture.nativeElement.querySelector(
      "iframe"
    ) as HTMLIFrameElement;

    iframe.dispatchEvent(new Event("load"));
    fixture.detectChanges();

    expect(component.reportLoading()).toBeFalse();
    expect(component.reportError()).toBeNull();
  });

  it("should handle report iframe loading errors", () => {
    usePackagedReportJob();
    render();
    const iframe = fixture.nativeElement.querySelector(
      "iframe"
    ) as HTMLIFrameElement;

    iframe.dispatchEvent(new Event("error"));
    fixture.detectChanges();

    expect(component.reportError()).toBe("Failed to load report.");
    expect(fixture.nativeElement.textContent).toContain(
      "Failed to load report."
    );
  });

  it("should handle report fetch errors", () => {
    spyOn(console, "error");
    resultsService.getJobReport.and.returnValue(
      throwError(() => new Error("report failed"))
    );
    usePackagedReportJob();
    render();

    expect(component.reportUrl()).toBeNull();
    expect(component.reportError()).toBe("Failed to load report.");
    expect(component.reportLoading()).toBeFalse();
  });

  it("should set reportError when getJobReport returns null", () => {
    resultsService.getJobReport.and.returnValue(of(null));
    usePackagedReportJob();
    render();

    expect(component.reportUrl()).toBeNull();
    expect(component.reportError()).toBe("No report available for this job.");
    expect(component.reportLoading()).toBeFalse();
  });

  it("should render API-backed settings values", () => {
    // De Novo Design has no settings allowlist, so it falls back to the
    // hidden-keys blocklist exercised by this schema-param mock data.
    mockJobsService.getJob.and.returnValue(of(deNovoDesignJob));
    routeId = deNovoDesignJob.id;
    render();
    component.setActiveTab("settings");
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain("Min Length");
    expect(fixture.nativeElement.textContent).toContain("60");
    expect(fixture.nativeElement.textContent).toContain("Max: 500");
    expect(fixture.nativeElement.textContent).not.toContain("Binder Name");
    expect(fixture.nativeElement.textContent).not.toContain("PDL1");
    expect(fixture.nativeElement.textContent).not.toContain("Settings Filters");
    expect(fixture.nativeElement.textContent).not.toContain(
      "Settings Advanced"
    );
    expect(fixture.nativeElement.textContent).not.toContain(
      "default_filters.json"
    );
    expect(fixture.nativeElement.textContent).not.toContain(
      "default_advanced.json"
    );
    expect(fixture.nativeElement.textContent).not.toContain("fallback_local");
    expect(fixture.nativeElement.textContent).not.toContain("Source");
  });

  it("should handle settings fetch errors", () => {
    spyOn(console, "error");
    resultsService.getJobSettingParams.and.returnValue(
      throwError(() => new Error("settings failed"))
    );
    render();

    expect(component.settingsItems()).toEqual([]);
    expect(component.settingsError()).toBe("Failed to load settings.");
    expect(component.settingsLoading()).toBeFalse();
  });

  it("should populate filesItems from getJobDownloads response", () => {
    resultsService.getJobDownloads.and.returnValue(
      of({
        runId: mockJob.id,
        downloads: [
          {
            label: "Results CSV",
            key: "results_csv",
            url: "https://cdn.test/results.csv",
            category: "stat_csv",
          },
          {
            label: "Structure PDB",
            key: "structure_pdb",
            url: "https://cdn.test/struct.pdb",
            category: "pdb_files",
          },
        ],
      })
    );
    render();

    expect(component.filesItems().length).toBe(2);
    expect(component.filesItems()[0].label).toBe("Results CSV");
    expect(component.filesItems()[0].category).toBe("stat_csv");
    expect(component.filesLoading()).toBeFalse();
    expect(component.filesError()).toBeNull();
  });

  it("should prefix relative download URLs with the API base URL", () => {
    resultsService.getJobDownloads.and.returnValue(
      of({
        runId: mockJob.id,
        downloads: [
          {
            label: "Results CSV",
            key: "results_csv",
            url: "/api/results/job-1/downloads/results.csv",
            category: "stat_csv",
          },
        ],
      })
    );
    render();

    expect(component.filesItems()[0].url).toBe(
      `${environment.apiBaseUrl}/api/results/job-1/downloads/results.csv`
    );
  });

  it("should handle downloads fetch errors", () => {
    spyOn(console, "error");
    resultsService.getJobDownloads.and.returnValue(
      throwError(() => new Error("downloads failed"))
    );
    render();

    expect(component.filesItems()).toEqual([]);
    expect(component.filesError()).toBe("Failed to load files.");
    expect(component.filesLoading()).toBeFalse();
  });

  it("should show empty state on files tab when downloads list is empty", () => {
    render();
    component.filesItems.set([]);
    component.filesLoading.set(false);
    component.setActiveTab("files");
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain(
      "No files available for this run."
    );
  });

  it("should show files error on files tab", () => {
    render();
    component.filesError.set("Failed to load files.");
    component.filesLoading.set(false);
    component.setActiveTab("files");
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain(
      "Failed to load files."
    );
  });

  it("should render a download link in the settings tab for an HTTP PDB value", () => {
    // starting_pdb belongs to De Novo Design's schema-driven settings, which
    // have no allowlist restricting them.
    mockJobsService.getJob.and.returnValue(of(deNovoDesignJob));
    routeId = deNovoDesignJob.id;
    resultsService.getJobSettingParams.and.returnValue(
      of({
        runId: deNovoDesignJob.id,
        settingParams: {
          starting_pdb: "https://api.example.com/uploads/target.pdb",
        },
      })
    );
    render();
    component.setActiveTab("settings");
    fixture.detectChanges();

    const anchors = Array.from(
      fixture.nativeElement.querySelectorAll("a[download]")
    ) as HTMLAnchorElement[];
    const anchor = anchors.find((link) =>
      link.href.includes("api.example.com/uploads/target.pdb")
    );
    expect(anchor).not.toBeNull();
    expect(anchor?.textContent?.trim()).toBe("target.pdb");
    expect(anchor?.href).toContain("api.example.com/uploads/target.pdb");
  });

  it("should reset logs without loading when there is no selected job", () => {
    render();
    component.job.set(null);
    fixture.detectChanges();
    component.logsItems.set(["existing"]);
    component.logsError.set("error");
    resultsService.getJobLogs.calls.reset();

    component.setActiveTab("logs");

    expect(component.logsItems()).toEqual([]);
    expect(component.logsError()).toBeNull();
    expect(component.logsLoading()).toBeFalse();
    expect(resultsService.getJobLogs).not.toHaveBeenCalled();
  });

  // --- Helpers --------------------------------------------------------------

  it("explains Max score on hover and keyboard focus, and dismisses on Escape", async () => {
    render();
    await fixture.whenStable();
    const host: HTMLElement = fixture.nativeElement;
    const trigger =
      host.querySelector<HTMLButtonElement>("app-tooltip button")!;

    trigger.parentElement!.dispatchEvent(new MouseEvent("mouseenter"));
    fixture.detectChanges();
    expect(host.querySelector('[role="tooltip"]')?.textContent).toContain(
      "Maximum ipTM score of all predictions."
    );
    expect(trigger.getAttribute("aria-describedby")).toBe(
      host.querySelector('[role="tooltip"]')!.id
    );

    trigger.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
    );
    fixture.detectChanges();
    expect(host.querySelector('[role="tooltip"]')).toBeNull();

    trigger.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    fixture.detectChanges();
    expect(host.querySelector('[role="tooltip"]')).not.toBeNull();
    trigger.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    fixture.detectChanges();
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
  });

  it("leaves Max score without a tooltip for an unknown workflow", () => {
    mockJobsService.getJob.and.returnValue(of(packagedReportJob));
    render();

    expect(fixture.nativeElement.querySelector("app-tooltip")).toBeNull();
  });

  it("should provide fallback values for helper methods", () => {
    const summaryItems = component.getSummaryItems(fallbackJob);
    const files = component.getFiles(fallbackJob);
    const citationKeys = component.getCitationKeys(fallbackJob);

    const valueOf = (label: string) =>
      summaryItems.find((item) => item.label === label)?.value;

    expect(valueOf("Tool")).toBe("N/A");
    expect(valueOf("Max score")).toBe("N/A");
    expect(files[0]).toBe("queued_job_summary.json");
    expect(citationKeys).toEqual([]);
  });

  it("should normalize tool casing regardless of how the API sent it", () => {
    const valueOf = (job: JobListItem) =>
      component.getSummaryItems(job).find((item) => item.label === "Tool")
        ?.value;

    expect(valueOf(deNovoDesignJob)).toBe("BindCraft");
    expect(valueOf(bulkPredictionJob)).toBe("ColabFold");
    expect(component.getCitationKeys(deNovoDesignJob)).toEqual([
      "proteindj",
      "bindcraft",
      "proteinmpnn",
      "solublempnn",
      "openmm",
      "alphafold2relax",
      "alphafold2",
    ]);
    expect(
      component.getCitationKeys({
        ...deNovoDesignJob,
        tool: "RFdiffusion",
      })
    ).toEqual([
      "proteindj",
      "rfdiffusion",
      "proteinmpnn",
      "solublempnn",
      "openmm",
      "alphafold2relax",
      "alphafold2",
    ]);
    expect(component.getCitationKeys(bulkPredictionJob)).toEqual([
      "colabfold",
      "alphafold2",
      "structuralbiologyai",
    ]);
    expect(
      component.getCitationKeys({
        ...bulkPredictionJob,
        tool: "Boltz",
      })
    ).toEqual(["boltz2", "colabfold", "structuralbiologyai"]);
    expect(component.getCitationKeys(singlePredictionJob)).toEqual([
      "lmi4boltz",
      "boltz2",
      "colabfold",
      "proteinfold",
      "structuralbiologyai",
    ]);
    expect(
      component.getCitationKeys({
        ...singlePredictionJob,
        tool: "AlphaFold-2",
      })
    ).toEqual(["alphafold2", "proteinfold", "structuralbiologyai"]);
    expect(
      component.getCitationKeys({
        ...singlePredictionJob,
        tool: "ColabFold",
      })
    ).toEqual([
      "colabfold",
      "alphafold2",
      "proteinfold",
      "structuralbiologyai",
    ]);
    expect(component.getCitationKeys(mockJob)).toEqual([
      "boltz2",
      "colabfold",
      "structuralbiologyai",
    ]);
    expect(
      component.getCitationKeys({
        ...mockJob,
        tool: "ColabFold",
      })
    ).toEqual(["colabfold", "alphafoldmultimer", "structuralbiologyai"]);
  });

  it("should render the selected job workflow citations in the citations tab", () => {
    render();

    component.setActiveTab("citations");
    fixture.detectChanges();

    const element: HTMLElement = fixture.nativeElement;
    const citationLink = element.querySelector<HTMLAnchorElement>(
      'a[href="https://doi.org/10.1101/2025.06.14.659707"]'
    );

    expect(element.textContent).toContain(
      "Boltz-2: Towards Accurate and Efficient Binding Affinity Prediction"
    );
    expect(element.textContent).toContain(
      "ColabFold: making protein folding accessible to all"
    );
    expect(element.textContent).toContain(
      "Structural Biology AI Reference Collection"
    );
    expect(element.textContent).not.toContain(
      "Protein complex prediction with AlphaFold-Multimer"
    );
    expect(element.textContent).not.toContain(
      "MMseqs2 enables sensitive protein sequence searching"
    );
    expect(citationLink).not.toBeNull();
  });

  it("should render selected Interaction Screening ColabFold citations in the citations tab", () => {
    render();

    component.job.set({
      ...mockJob,
      tool: "ColabFold",
    });
    fixture.detectChanges();
    component.setActiveTab("citations");
    fixture.detectChanges();

    const element: HTMLElement = fixture.nativeElement;

    expect(element.textContent).toContain(
      "ColabFold: making protein folding accessible to all"
    );
    expect(element.textContent).toContain(
      "Protein complex prediction with AlphaFold-Multimer"
    );
    expect(element.textContent).toContain(
      "Structural Biology AI Reference Collection"
    );
    expect(element.textContent).not.toContain(
      "Boltz-2: Towards Accurate and Efficient Binding Affinity Prediction"
    );
    expect(element.textContent).not.toContain(
      "Highly accurate protein structure prediction with AlphaFold"
    );
  });

  it("should render selected Single Prediction tool citations in the citations tab", () => {
    render();

    component.job.set(singlePredictionJob);
    fixture.detectChanges();
    component.setActiveTab("citations");
    fixture.detectChanges();

    const element: HTMLElement = fixture.nativeElement;

    expect(element.textContent).toContain(
      "LMI4Boltz: Optimising VRAM utilisation to predict large macromolecular complexes with consumer grade hardware"
    );
    expect(element.textContent).toContain(
      "Boltz-2: Towards Accurate and Efficient Binding Affinity Prediction"
    );
    expect(element.textContent).toContain(
      "ColabFold: making protein folding accessible to all"
    );
    expect(element.textContent).toContain(
      "nf-core/proteinfold: Protein 3D structure prediction pipeline"
    );
    expect(element.textContent).toContain(
      "Structural Biology AI Reference Collection"
    );
    expect(element.textContent).not.toContain(
      "Protein complex prediction with AlphaFold-Multimer"
    );
  });

  it("should render selected Bulk Prediction tool citations in the citations tab", () => {
    render();

    component.job.set({
      ...bulkPredictionJob,
      tool: "Boltz",
    });
    fixture.detectChanges();
    component.setActiveTab("citations");
    fixture.detectChanges();

    const element: HTMLElement = fixture.nativeElement;

    expect(element.textContent).toContain(
      "Boltz-2: Towards Accurate and Efficient Binding Affinity Prediction"
    );
    expect(element.textContent).toContain(
      "ColabFold: making protein folding accessible to all"
    );
    expect(element.textContent).toContain(
      "Structural Biology AI Reference Collection"
    );
    expect(element.textContent).not.toContain(
      "Highly accurate protein structure prediction with AlphaFold"
    );
    expect(element.textContent).not.toContain(
      "MMseqs2 enables sensitive protein sequence searching"
    );
  });

  it("should show a citation fallback when the job workflow has no citations", () => {
    render();

    component.job.set(fallbackJob);
    fixture.detectChanges();
    component.setActiveTab("citations");
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain(
      "No citations are available for this workflow yet."
    );
  });

  it("should group files by category with formatted names via getFilesByCategory", () => {
    component.filesItems.set([
      {
        label: "File A",
        url: "https://cdn.test/a.csv",
        key: "run/a.csv",
        category: "stat_csv",
      },
      {
        label: "File B",
        url: "https://cdn.test/b.pdb",
        key: "run/b.pdb",
        category: "pdb_files",
      },
      {
        label: "File C",
        url: "https://cdn.test/c.csv",
        key: "run/c.csv",
        category: "stat_csv",
      },
    ]);

    const groups = component.getFilesByCategory();
    expect(groups.length).toBe(2);
    expect(groups[0].category).toBe("Stat CSV");
    expect(groups[0].files.length).toBe(2);
    expect(groups[1].category).toBe("PDB Files");
    expect(groups[1].files.length).toBe(1);
  });

  it("should format category names with uppercase extensions and capitalized words", () => {
    expect(component.formatCategoryName("stat_csv")).toBe("Stat CSV");
    expect(component.formatCategoryName("pdb_files")).toBe("PDB Files");
    expect(component.formatCategoryName("result_json")).toBe("Result JSON");
    expect(component.formatCategoryName("pae_files")).toBe("PAE Files");
    expect(component.formatCategoryName("simple")).toBe("Simple");
  });

  it("should normalize logs from entries when formatted entries are not available", () => {
    const lines = privateApi().normalizeLogsResponse({
      runId: mockJob.id,
      entries: ["  first  ", "", " second"],
      formattedEntries: [],
      logs: null,
    });

    expect(lines).toEqual(["first", "second"]);
  });

  it("should normalize logs from string fallback when entries are missing", () => {
    const lines = privateApi().normalizeLogsResponse({
      runId: mockJob.id,
      logs: "line 1\n\n line 2 ",
    });

    expect(lines).toEqual(["line 1", "line 2"]);
  });

  it("should normalize logs from array fallback", () => {
    expect(privateApi().normalizeLogs([" a ", "", "b "])).toEqual(["a", "b"]);
  });

  it("should return empty normalized logs for nullish input", () => {
    expect(privateApi().normalizeLogs(null)).toEqual([]);
  });

  it("should normalize settings labels and schema details", () => {
    const items = privateApi().normalizeSettings({
      _internal: "ignore",
      settings_filters: "ignore",
      simple_key: "value",
      schema_key: {
        label: "Schema Label",
        value: 7,
        description: "desc",
        helpText: "help",
        placeholder: "placeholder",
        required: true,
        validation: {
          min: 1,
          max: 10,
          minLength: 2,
          maxLength: 20,
          pattern: "^[A-Z]+$",
          format: "uri",
        },
      },
    });

    expect(items.length).toBe(2);
    expect(items[0].label).toBe("Simple Key");
    expect(items[0].value).toBe("value");
    expect(items[1].label).toBe("Schema Label");
    expect(items[1].value).toBe("7");
    expect(items[1].details).toContain("desc");
    expect(items[1].details).toContain("Help: help");
    expect(items[1].details).toContain("Placeholder: placeholder");
    expect(items[1].details).toContain("Required");
    expect(items[1].details).toContain("Min: 1");
    expect(items[1].details).toContain("Max: 10");
    expect(items[1].details).toContain("Min length: 2");
    expect(items[1].details).toContain("Max length: 20");
    expect(items[1].details).toContain("Pattern: ^[A-Z]+$");
    expect(items[1].details).toContain("Format: uri");
  });

  it("should return empty settings for null setting params", () => {
    expect(privateApi().normalizeSettings(null)).toEqual([]);
  });

  it("never surfaces paramsText — the backend's internal Nextflow launch params", () => {
    const items = privateApi().normalizeSettings({
      target_hotspot_residues: "A54",
      // Real proteindj paramsText content (see sbp-backend's
      // get_proteindj_default_params): re-sends other fields under the
      // pipeline's own parameter names.
      paramsText: {
        out_dir: "s3://bucket/publish/x",
        input_pdb: "s3://bucket/staged/target.pdb",
        hotspot_residues: "A54",
        num_designs: 1,
        design_length: "65-150",
      },
    });

    expect(items.map((item) => item.label)).toEqual([
      "Target Hotspot Residues",
    ]);
  });

  it("hides binder_name and chains — copied/derived, not entered by the user", () => {
    const items = privateApi().normalizeSettings({
      target_hotspot_residues: "A54",
      binder_name: "PDL1",
      chains: "A",
    });

    expect(items.map((item) => item.label)).toEqual([
      "Target Hotspot Residues",
    ]);
  });

  it("hides number_of_final_designs — it's max_trajectories mirrored under a second key", () => {
    const items = privateApi().normalizeSettings({
      target_hotspot_residues: "A54",
      max_trajectories: 1,
      number_of_final_designs: 1,
    });

    expect(items.map((item) => item.label)).toEqual([
      "Target Hotspot Residues",
      "Number of Designs",
    ]);
  });

  it("should format setting label edge cases", () => {
    expect(privateApi().formatSettingLabel("___")).toBe("___");
    expect(privateApi().formatSettingLabel("starting-pdb_file")).toBe(
      "Starting Pdb File"
    );
  });

  it("should format setting value branches including stringify fallback", () => {
    const api = privateApi();
    expect(api.formatSettingValue(undefined)).toBe("N/A");
    expect(api.formatSettingValue("   ")).toBe("N/A");
    expect(api.formatSettingValue(10)).toBe("10");
    expect(api.formatSettingValue(true)).toBe("true");
    expect(api.formatSettingValue({ a: 1 })).toBe('{"a":1}');

    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    expect(api.formatSettingValue(circular)).toBe("[object Object]");
  });

  it("should return empty validation details when no validation is provided", () => {
    expect(privateApi().formatValidationDetails(undefined)).toEqual([]);
  });

  describe("isFileDownloadKey", () => {
    it("should return true for keys containing 'pdb'", () => {
      const api = privateApi();
      expect(api.isFileDownloadKey("starting_pdb")).toBeTrue();
      expect(api.isFileDownloadKey("PDB_input")).toBeTrue();
      expect(api.isFileDownloadKey("my_pdb_file")).toBeTrue();
    });

    it("should return true for keys containing 'fasta'", () => {
      const api = privateApi();
      expect(api.isFileDownloadKey("fastaS3Uri")).toBeTrue();
      expect(api.isFileDownloadKey("fastaFileUrl")).toBeTrue();
      expect(api.isFileDownloadKey("FASTA_input")).toBeTrue();
    });

    it("should return false for keys that do not contain 'pdb' or 'fasta'", () => {
      const api = privateApi();
      expect(api.isFileDownloadKey("binder_name")).toBeFalse();
      expect(api.isFileDownloadKey("min_length")).toBeFalse();
      expect(api.isFileDownloadKey("chains")).toBeFalse();
    });
  });

  describe("extractFilename", () => {
    it("should return the path unchanged when empty or N/A", () => {
      const api = privateApi();
      expect(api.extractFilename("")).toBe("");
      expect(api.extractFilename("N/A")).toBe("N/A");
    });

    it("should extract filename from an HTTP URL", () => {
      expect(
        privateApi().extractFilename("https://api.example.com/files/target.pdb")
      ).toBe("target.pdb");
    });

    it("should extract filename from an S3 URI", () => {
      expect(
        privateApi().extractFilename("s3://my-bucket/uploads/2026/target.pdb")
      ).toBe("target.pdb");
    });

    it("should extract filename from a plain file path", () => {
      expect(privateApi().extractFilename("/data/inputs/target.pdb")).toBe(
        "target.pdb"
      );
    });

    it("should return the value unchanged when there is no path separator", () => {
      expect(privateApi().extractFilename("target.pdb")).toBe("target.pdb");
    });

    it("should extract filename from a presigned S3 URL with query parameters", () => {
      expect(
        privateApi().extractFilename(
          "https://my-bucket.s3.amazonaws.com/uploads/target.pdb?X-Amz-Signature=abc123&X-Amz-Expires=3600"
        )
      ).toBe("target.pdb");
    });
  });

  describe("normalizeSettings — PDB field handling", () => {
    it("should show only filename and set url for a PDB key with an HTTP value", () => {
      const items = privateApi().normalizeSettings({
        starting_pdb: "https://api.example.com/uploads/target.pdb",
      });

      expect(items.length).toBe(1);
      expect(items[0].value).toBe("target.pdb");
      expect(items[0].url).toBe("https://api.example.com/uploads/target.pdb");
    });

    it("should show only filename and omit url for a PDB key with an S3 URI", () => {
      const items = privateApi().normalizeSettings({
        starting_pdb: "s3://my-bucket/uploads/target.pdb",
      });

      expect(items.length).toBe(1);
      expect(items[0].value).toBe("target.pdb");
      expect(items[0].url).toBeUndefined();
    });

    it("should show only filename and set url for a schema-wrapped PDB key with an HTTP value", () => {
      const items = privateApi().normalizeSettings({
        starting_pdb: {
          label: "Starting PDB",
          value: "https://api.example.com/uploads/target.pdb",
        },
      });

      expect(items.length).toBe(1);
      expect(items[0].value).toBe("target.pdb");
      expect(items[0].url).toBe("https://api.example.com/uploads/target.pdb");
    });

    it("should show only filename and omit url for a schema-wrapped PDB key with an S3 URI", () => {
      const items = privateApi().normalizeSettings({
        starting_pdb: {
          label: "Starting PDB",
          value: "s3://my-bucket/uploads/target.pdb",
        },
      });

      expect(items.length).toBe(1);
      expect(items[0].value).toBe("target.pdb");
      expect(items[0].url).toBeUndefined();
    });

    it("should not set url on non-PDB settings keys", () => {
      const items = privateApi().normalizeSettings({
        target_hotspot_residues: "A54",
      });

      expect(items.length).toBe(1);
      expect(items[0].value).toBe("A54");
      expect(items[0].url).toBeUndefined();
    });
  });

  // --- Settings tab allowlist (SBP-560) --------------------------------------

  describe("normalizeSettings — per-workflow allowlist", () => {
    it("keeps only the form-facing fields for single prediction", () => {
      component.job.set(singlePredictionJob);
      const items = privateApi().normalizeSettings({
        workflow: "single-prediction",
        tool: "boltz",
        configProfiles: ["singularity"],
        runName: "sarm1-nad",
        sample_id: "sarm1-nad",
        entities: [
          {
            id: "seq1",
            moleculeType: "protein",
            copyNumber: 1,
            sequence: "MV",
          },
        ],
        fastaContent: ">seq1|protein\nMV",
        boltz_use_potentials: false,
        paramsText: {
          mode: "boltz",
          input: "s3://bucket/samplesheet.csv",
          outDir: "s3://bucket/publish",
          randomSeed: 123,
        },
      });

      expect(items.map((item) => item.label)).toEqual([
        "Workflow",
        "Tool",
        "FASTA Content",
        "Use Potentials",
      ]);
      const fastaItem = items.find((item) => item.label === "FASTA Content");
      expect(fastaItem?.value).toBe("sequences.fasta");
      expect(fastaItem?.openableText).toBe(">seq1|protein\nMV");
    });

    it("shows each colabfold tool setting once, even when the backend echoes it twice", () => {
      component.job.set(singlePredictionJob);
      const items = privateApi().normalizeSettings({
        workflow: "single-prediction",
        tool: "colabfold",
        fastaContent: ">seq1|protein\nMV",
        random_seed: 17046274,
        colabfold_num_recycles: 3,
        // Backend also echoes the same submitted values into the internal
        // pipeline launch params under identical key names.
        paramsText: {
          random_seed: 17046274,
          colabfold_num_recycles: 3,
        },
      });

      const labels = items.map((item) => item.label);
      expect(labels.filter((label) => label === "Random Seed").length).toBe(1);
      expect(labels.filter((label) => label === "Recycles").length).toBe(1);
      expect(labels).toEqual([
        "Workflow",
        "Tool",
        "FASTA Content",
        "Random Seed",
        "Recycles",
      ]);
    });

    it("shows single prediction's FASTA content as a filename link, never the download link", () => {
      component.job.set(singlePredictionJob);
      const items = privateApi().normalizeSettings({
        workflow: "single-prediction",
        tool: "boltz",
        fastaContent: ">seq1|protein\nMV",
        fastaFileUrl: "https://api.example.com/uploads/sarm1-nad.fasta",
      });

      const fastaItems = items.filter((item) => item.label.startsWith("FASTA"));
      expect(fastaItems).toEqual([
        {
          label: "FASTA Content",
          value: "sarm1-nad.fasta",
          details: [],
          openableText: ">seq1|protein\nMV",
        },
      ]);
    });

    it("opens the submitted FASTA text as plain text in a new tab", () => {
      const createSpy = spyOn(URL, "createObjectURL").and.returnValue(
        "blob:fasta"
      );
      const openSpy = spyOn(window, "open");

      component.openSettingText(">seq1|protein\nMV");

      const blob = createSpy.calls.mostRecent().args[0] as Blob;
      expect(blob.type).toBe("text/plain;charset=utf-8");
      expect(openSpy).toHaveBeenCalledWith("blob:fasta", "_blank", "noopener");
    });

    it("falls back to a download link for older interaction screening jobs with no fastaContent", () => {
      component.job.set(mockJob); // workflow: "Interaction Screening"
      const items = privateApi().normalizeSettings({
        workflow: "interaction-screening",
        tool: "boltz",
        configProfiles: ["singularity"],
        runName: "run-1",
        sample_id: "run-1",
        fastaS3Uri: "https://api.example.com/uploads/sequences.fasta",
      });

      expect(items.map((item) => item.label)).toEqual([
        "Workflow",
        "Tool",
        "FASTA File",
        "Use Potentials",
      ]);
      const fastaItem = items.find((item) => item.label === "FASTA File");
      expect(fastaItem?.value).toBe("sequences.fasta");
      expect(fastaItem?.url).toBe(
        "https://api.example.com/uploads/sequences.fasta"
      );
    });

    it("shows an older interaction screening job's combined FASTA as a link, not inline content", () => {
      component.job.set(mockJob); // workflow: "Interaction Screening"
      const items = privateApi().normalizeSettings({
        workflow: "interaction-screening",
        tool: "boltz",
        fastaContent: ">query1|protein\nMV\n>target1|protein\nAK",
        fastaS3Uri: "https://api.example.com/uploads/sequences.fasta",
      });

      const fastaItems = items.filter((item) => item.label.includes("FASTA"));
      expect(fastaItems).toEqual([
        {
          label: "FASTA File",
          value: "sequences.fasta",
          details: [],
          url: "https://api.example.com/uploads/sequences.fasta",
          openInline: true,
        },
      ]);
    });

    it("shows query and target FASTA as separate inline links for interaction screening", () => {
      component.job.set(mockJob); // workflow: "Interaction Screening"
      const items = privateApi().normalizeSettings({
        workflow: "interaction-screening",
        tool: "boltz",
        fastaContent: ">query1|protein\nMV\n>target1|protein\nAK",
        queryFastaS3Uri:
          "https://bucket.s3.example.com/input/my-job_query.fasta?X-Amz-Signature=a",
        targetFastaS3Uri:
          "https://bucket.s3.example.com/input/my-job_target.fasta?X-Amz-Signature=b",
      });

      const fastaItems = items.filter((item) => item.label.includes("FASTA"));
      expect(fastaItems).toEqual([
        {
          label: "Query FASTA",
          value: "my-job_query.fasta",
          details: [],
          url: "https://bucket.s3.example.com/input/my-job_query.fasta?X-Amz-Signature=a",
          openInline: true,
        },
        {
          label: "Target FASTA",
          value: "my-job_target.fasta",
          details: [],
          url: "https://bucket.s3.example.com/input/my-job_target.fasta?X-Amz-Signature=b",
          openInline: true,
        },
      ]);
    });

    it("shows Use Potentials (defaulted false) for a boltz job even though interaction screening's form has no such control", () => {
      component.job.set(mockJob); // workflow: "Interaction Screening"
      const items = privateApi().normalizeSettings({
        workflow: "interaction-screening",
        tool: "boltz",
        fastaS3Uri: "https://api.example.com/uploads/sequences.fasta",
      });

      const item = items.find((i) => i.label === "Use Potentials");
      expect(item?.value).toBe("false");
    });

    it("does not show Use Potentials for a colabfold job in interaction screening", () => {
      component.job.set(mockJob);
      const items = privateApi().normalizeSettings({
        workflow: "interaction-screening",
        tool: "colabfold",
        fastaS3Uri: "https://api.example.com/uploads/sequences.fasta",
      });

      expect(items.some((i) => i.label === "Use Potentials")).toBeFalse();
    });

    it("falls back to a download link for older bulk prediction jobs with no fastaContent", () => {
      const bulkJob: JobListItem = { ...mockJob, workflow: "Bulk Prediction" };
      component.job.set(bulkJob);
      const items = privateApi().normalizeSettings({
        workflow: "bulk-prediction",
        tool: "colabfold",
        runName: "run-1",
        sample_id: "run-1",
        fastaS3Uri: "https://api.example.com/uploads/sequences.fasta",
      });

      expect(items.map((item) => item.label)).toEqual([
        "Workflow",
        "Tool",
        "FASTA File",
      ]);
    });

    it("shows bulk prediction's FASTA as a single inline link, not inline content", () => {
      const bulkJob: JobListItem = { ...mockJob, workflow: "Bulk Prediction" };
      component.job.set(bulkJob);
      const items = privateApi().normalizeSettings({
        workflow: "bulk-prediction",
        tool: "colabfold",
        fastaContent: ">seq1|protein\nMV",
        fastaS3Uri: "https://api.example.com/uploads/sequences.fasta",
      });

      const fastaItems = items.filter((item) => item.label.includes("FASTA"));
      expect(fastaItems.length).toBe(1);
      expect(fastaItems[0].label).toBe("FASTA File");
      expect(fastaItems[0].openInline).toBeTrue();
    });

    it("renders inline FASTA links without the download attribute", () => {
      render();
      component.setActiveTab("settings");
      component.settingsLoading.set(false);
      component.settingsError.set(null);
      component.settingsItems.set([
        {
          label: "Query FASTA",
          value: "q.fasta",
          details: [],
          url: "https://signed/q.fasta",
          openInline: true,
        },
        {
          label: "Starting PDB",
          value: "s.pdb",
          details: [],
          url: "https://signed/s.pdb",
        },
      ]);
      fixture.detectChanges();

      const links: HTMLAnchorElement[] = Array.from(
        fixture.nativeElement.querySelectorAll("a[href^='https://signed/']")
      );
      expect(
        links.map((a) => [a.textContent?.trim(), a.hasAttribute("download")])
      ).toEqual([
        ["q.fasta", false],
        ["s.pdb", true],
      ]);
    });
  });

  // --- HTML report fallback for single prediction ----------------------------

  const renderSinglePrediction = () => {
    mockJobsService.getJob.and.returnValue(of(singlePredictionJob));
    routeId = singlePredictionJob.id;
    fixture = TestBed.createComponent(JobDetailsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  };

  it("does not fetch the packaged report for a healthy single prediction", () => {
    renderSinglePrediction();

    expect(component.isSinglePrediction()).toBeTrue();
    expect(component.reportFallback()).toBeFalse();
    expect(resultsService.getJobReport).not.toHaveBeenCalled();
  });

  it("falls back to the packaged report when the interactive view cannot render", () => {
    renderSinglePrediction();

    const report = fixture.debugElement.query(
      By.directive(SinglePredictionReportStubComponent)
    );
    report.componentInstance.unavailable.emit();
    fixture.detectChanges();

    expect(component.reportFallback()).toBeTrue();
    expect(resultsService.getJobReport).toHaveBeenCalledWith(
      singlePredictionJob.id
    );
    expect(
      fixture.debugElement.query(
        By.directive(SinglePredictionReportStubComponent)
      )
    ).toBeNull();
    expect(fixture.nativeElement.querySelector("iframe")).not.toBeNull();
  });

  it("fetches the packaged report only once however often the view reports in", () => {
    renderSinglePrediction();

    const report = fixture.debugElement.query(
      By.directive(SinglePredictionReportStubComponent)
    );
    report.componentInstance.unavailable.emit();
    component.onInteractiveReportUnavailable();
    component.onInteractiveReportUnavailable();

    expect(resultsService.getJobReport).toHaveBeenCalledTimes(1);
  });

  // --- The de novo design view -----------------------------------------------

  const renderDeNovoDesign = () => {
    mockJobsService.getJob.and.returnValue(of(deNovoDesignJob));
    routeId = deNovoDesignJob.id;
    fixture = TestBed.createComponent(JobDetailsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  };

  const renderBulkPrediction = () => {
    mockJobsService.getJob.and.returnValue(of(bulkPredictionJob));
    routeId = bulkPredictionJob.id;
    fixture = TestBed.createComponent(JobDetailsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  };

  const resultsReport = () =>
    fixture.debugElement.query(By.directive(JobResultsReportStubComponent));

  it("shows the de novo view, not the packaged report, for a de novo run", () => {
    renderDeNovoDesign();

    expect(component.workflowName()).toBe("de novo design");
    expect(component.hasResultsReport()).toBeTrue();
    expect(component.isSinglePrediction()).toBeFalse();
    expect(resultsReport()).not.toBeNull();
    expect(resultsService.getJobReport).not.toHaveBeenCalled();
  });

  it("hands the de novo view the run, its tool and its files", () => {
    renderDeNovoDesign();
    const report = resultsReport().componentInstance;

    expect(report.runId()).toBe(deNovoDesignJob.id);
    expect(report.workflow()).toBe("de novo design");
    expect(report.tool()).toBe("Bindcraft");
    expect(report.files()).toEqual(component.filesItems());
  });

  // --- The interaction screening view ----------------------------------------

  it("shows the same report for an interaction screening run", () => {
    render();

    expect(component.workflowName()).toBe("interaction screening");
    expect(component.hasResultsReport()).toBeTrue();
    expect(resultsReport()).not.toBeNull();
    expect(resultsService.getJobReport).not.toHaveBeenCalled();
  });

  it("hands that view the normalised workflow, so it picks the right adapter", () => {
    render();
    const report = resultsReport().componentInstance;

    expect(report.workflow()).toBe("interaction screening");
    expect(report.tool()).toBe("Boltz");
    expect(report.runId()).toBe(mockJob.id);
  });

  // --- The bulk prediction view ----------------------------------------------
  it("shows the same report for a bulk prediction run", () => {
    renderBulkPrediction();

    expect(component.workflowName()).toBe("bulk prediction");
    expect(component.hasResultsReport()).toBeTrue();
    expect(resultsReport()).not.toBeNull();
    expect(resultsService.getJobReport).not.toHaveBeenCalled();
  });

  it("hands that view the normalised bulk workflow and its tool", () => {
    renderBulkPrediction();
    const report = resultsReport().componentInstance;

    expect(report.workflow()).toBe("bulk prediction");
    expect(report.tool()).toBe("Colabfold");
    expect(report.runId()).toBe(bulkPredictionJob.id);
  });

  it("falls back to the packaged report when the de novo view cannot render", () => {
    renderDeNovoDesign();

    resultsReport().componentInstance.unavailable.emit();
    fixture.detectChanges();

    expect(component.reportFallback()).toBeTrue();
    expect(resultsService.getJobReport).toHaveBeenCalledWith(
      deNovoDesignJob.id
    );
    expect(resultsReport()).toBeNull();
    expect(fixture.nativeElement.querySelector("iframe")).not.toBeNull();
  });

  // --- Downloading hidden categories (bindcraft structures, WISPS
  // structures/PAE) as a zip ---------------------------------------------

  it("shows a disabled PDB bundle button on a de novo design (bindcraft) run", () => {
    resultsService.getJobDownloads.and.returnValue(
      of({
        runId: deNovoDesignJob.id,
        downloads: [
          {
            label: "report.html",
            key: "report",
            url: "https://cdn.test/report.html",
            category: "report",
          },
        ],
        zipCategories: ["pdb"],
      })
    );
    renderDeNovoDesign();

    expect(component.zipCategories()).toEqual(["pdb"]);

    component.setActiveTab("files");
    fixture.detectChanges();

    const downloadButton = fixture.nativeElement.querySelector(
      'button[data-testid="download-category-pdb"]'
    ) as HTMLButtonElement;
    expect(downloadButton).not.toBeNull();
    expect(downloadButton.textContent).toContain("PDB files");
    expect(downloadButton.disabled).toBeTrue();
  });

  it("disables PDB and PAE bundles on an interaction screening (boltz) run", () => {
    // mockJob is workflow "Interaction Screening" / tool "Boltz".
    resultsService.getJobDownloads.and.returnValue(
      of({
        runId: mockJob.id,
        downloads: [
          {
            label: "multiqc_report.html",
            key: "report",
            url: "https://cdn.test/multiqc_report.html",
            category: "report",
          },
        ],
        zipCategories: ["pdb", "pae"],
      })
    );
    render();

    expect(component.zipCategories()).toEqual(["pdb", "pae"]);

    component.setActiveTab("files");
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector(
        'button[data-testid="download-category-pdb"]:disabled'
      )
    ).not.toBeNull();
    expect(
      fixture.nativeElement.querySelector(
        'button[data-testid="download-category-pae"]:disabled'
      )
    ).not.toBeNull();

    component.downloadCategoryZip("pdb");
    component.downloadCategoryZip("pae");
    expect(resultsService.downloadCategory).not.toHaveBeenCalled();
  });

  it("offers a zip download for a hidden category on a bulk prediction (colabfold) run", () => {
    resultsService.getJobDownloads.and.returnValue(
      of({
        runId: bulkPredictionJob.id,
        downloads: [
          {
            label: "multiqc_report.html",
            key: "report",
            url: "https://cdn.test/multiqc_report.html",
            category: "report",
          },
        ],
        zipCategories: ["pdb", "pae"],
      })
    );
    renderBulkPrediction();

    expect(component.zipCategories()).toEqual(["pdb", "pae"]);

    component.setActiveTab("files");
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector(
        'button[data-testid="download-category-pdb"]'
      )
    ).not.toBeNull();
  });

  it("does not offer any hidden-category zip download for a single prediction run", () => {
    resultsService.getJobDownloads.and.returnValue(
      of({
        runId: singlePredictionJob.id,
        downloads: [
          {
            label: "T1024.pdb",
            key: "structure",
            url: "https://cdn.test/T1024.pdb",
            category: "pdb",
          },
        ],
        zipCategories: [],
      })
    );
    renderSinglePrediction();

    expect(component.zipCategories()).toEqual([]);

    component.setActiveTab("files");
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector('[data-testid^="download-category-"]')
    ).toBeNull();
  });

  it("downloads a hidden category's zip through the results service", () => {
    resultsService.getJobDownloads.and.returnValue(
      of({
        runId: deNovoDesignJob.id,
        downloads: [
          {
            label: "report.html",
            key: "report",
            url: "https://cdn.test/report.html",
            category: "report",
          },
        ],
        zipCategories: ["alignment"],
      })
    );
    const createObjectUrlSpy = spyOn(URL, "createObjectURL").and.returnValue(
      "blob:alignments"
    );
    const revokeObjectUrlSpy = spyOn(URL, "revokeObjectURL");
    const clickSpy = spyOn(HTMLAnchorElement.prototype, "click");
    renderDeNovoDesign();

    component.downloadCategoryZip("alignment");

    expect(resultsService.downloadCategory).toHaveBeenCalledWith(
      deNovoDesignJob.id,
      "alignment"
    );
    expect(createObjectUrlSpy).toHaveBeenCalled();
    expect(clickSpy).toHaveBeenCalled();
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith("blob:alignments");
    expect(component.downloadingCategory()).toBeNull();
  });

  it("does not download a category zip when it is not offered", () => {
    renderSinglePrediction();

    component.downloadCategoryZip("alignment");

    expect(resultsService.downloadCategory).not.toHaveBeenCalled();
  });

  it("keeps hidden-category files out of the Files tab list but in filesItems for report components", () => {
    // Backend still returns hidden items individually; only the Files
    // tab list should leave them out.
    resultsService.getJobDownloads.and.returnValue(
      of({
        runId: deNovoDesignJob.id,
        downloads: [
          {
            label: "report.html",
            key: "report",
            url: "https://cdn.test/report.html",
            category: "report",
          },
          {
            label: "1_design_model1.pdb",
            key: "ranker/demo_Ranked/1_design_model1.pdb",
            url: "https://cdn.test/1_design_model1.pdb",
            category: "pdb",
          },
        ],
        zipCategories: ["pdb"],
      })
    );
    renderDeNovoDesign();

    expect(component.filesItems().map((file) => file.category)).toEqual([
      "report",
      "pdb",
    ]);
    expect(
      component.getFilesByCategory().map((group) => group.category)
    ).toEqual(["Report"]);

    const report = resultsReport().componentInstance;
    expect(report.files()).toEqual(component.filesItems());
  });
});
