import { signal } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideHttpClient, withXhr } from "@angular/common/http";
import { provideRouter } from "@angular/router";
import { provideHttpClientTesting } from "@angular/common/http/testing";
import { Observable, of, Subject, throwError } from "rxjs";
import { AuthService } from "../../../core/services/auth.service";
import {
  FastaUploadResponse,
  FastaUploadService,
} from "../services/fasta-upload.service";
import {
  DatasetUploadResponse,
  DatasetUploadService,
} from "../services/dataset-upload.service";
import { WorkflowSubmissionService } from "../services/workflow-submission.service";
import {
  CreditsService,
  WorkflowCreditsResponse,
} from "../../../core/services/credits.service";
import { PREDICTION_TOOL_SIZE_MULTIPLIERS } from "../shared/testing/prediction-credit-rates.fixture";
import BulkPredictionComponent from "./bulk-prediction";

// ── Constants ──────────────────────────────────────────────────────────────

// At least 10 entries are required, so "valid" fixtures below list 10 unique headers.
const VALID_FASTA = Array.from(
  { length: 10 },
  (_, i) => `>seq${i}\nARNDCQEGHILKMFPSTWYV`
).join("\n");
const VALID_MULTIMER_FASTA =
  Array.from({ length: 9 }, (_, i) => `>seq${i}\nARNDCQEGHILKMFPSTWYV`).join(
    "\n"
  ) + "\n>multimer1\nARNDCQ:EGHILK";

const BULK_CREDIT_RESPONSE: WorkflowCreditsResponse = {
  workflows: [
    {
      category: "bulk-prediction",
      displayName: "Bulk Prediction",
      basis: "fasta_size_per_entry",
      toolMultipliers: {},
      toolSizeMultipliers: PREDICTION_TOOL_SIZE_MULTIPLIERS,
    },
  ],
};

const MOCK_FASTA_RESPONSE: FastaUploadResponse = {
  success: true,
  message: "ok",
  fileId: "input/bulk-prediction/sequences.fasta",
  fileName: "sequences.fasta",
  s3Uri: "s3://bucket/input/bulk-prediction/sequences.fasta",
  presignedUrl: "https://signed.example/sequences.fasta",
};

const MOCK_DATASET_RESPONSE: DatasetUploadResponse = {
  success: true,
  message: "ok",
  s3Key: "inputs/samplesheets/dataset-456.csv",
};

// ──────────────────────────────────────────────────────────────────────────

describe("BulkPredictionComponent", () => {
  let component: BulkPredictionComponent;
  let fixture: ComponentFixture<BulkPredictionComponent>;
  let fastaUploadService: jasmine.SpyObj<FastaUploadService>;
  let datasetUploadService: jasmine.SpyObj<DatasetUploadService>;
  let workflowSubmissionService: {
    isSubmitting: ReturnType<typeof signal<boolean>>;
    showSuccessDialog: ReturnType<typeof signal<boolean>>;
    successDialogData: ReturnType<
      typeof signal<{ runId: string; status: string } | null>
    >;
    submitWorkflowWithDataset: jasmine.Spy;
    goToJobs: jasmine.Spy;
  };
  let authService: {
    isAuthenticated$: Observable<boolean>;
    canExecuteWorkflows$: Observable<boolean>;
    profileUrl: string;
    login: jasmine.Spy;
  };
  let creditsService: jasmine.SpyObj<CreditsService>;

  beforeEach(async () => {
    fastaUploadService = jasmine.createSpyObj<FastaUploadService>(
      "FastaUploadService",
      ["uploadFastaFile"]
    );
    fastaUploadService.uploadFastaFile.and.returnValue(of(MOCK_FASTA_RESPONSE));

    datasetUploadService = jasmine.createSpyObj<DatasetUploadService>(
      "DatasetUploadService",
      ["uploadBulkPredictionDataset"]
    );
    datasetUploadService.uploadBulkPredictionDataset.and.returnValue(
      of(MOCK_DATASET_RESPONSE)
    );

    workflowSubmissionService = {
      isSubmitting: signal(false),
      showSuccessDialog: signal(false),
      successDialogData: signal(null),
      submitWorkflowWithDataset: jasmine
        .createSpy("submitWorkflowWithDataset")
        .and.callFake(() => {
          workflowSubmissionService.isSubmitting.set(false);
        }),
      goToJobs: jasmine.createSpy("goToJobs"),
    };

    authService = {
      isAuthenticated$: of(true),
      canExecuteWorkflows$: of(true),
      profileUrl: "https://example.com/profile",
      login: jasmine.createSpy("login"),
    };

    creditsService = jasmine.createSpyObj<CreditsService>("CreditsService", [
      "getWorkflowCredits",
      "getMyCredit",
    ]);
    creditsService.getWorkflowCredits.and.returnValue(of(BULK_CREDIT_RESPONSE));
    creditsService.getMyCredit.and.returnValue(
      of({ userId: "u1", credit: 100 })
    );

    await TestBed.configureTestingModule({
      imports: [BulkPredictionComponent],
      providers: [
        provideHttpClient(withXhr()),
        provideRouter([]),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: authService },
        { provide: FastaUploadService, useValue: fastaUploadService },
        { provide: DatasetUploadService, useValue: datasetUploadService },
        {
          provide: WorkflowSubmissionService,
          useValue: workflowSubmissionService,
        },
        { provide: CreditsService, useValue: creditsService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(BulkPredictionComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  // ── Helper ─────────────────────────────────────────────────────────────

  function fillValidForm(): void {
    component.form.setValue({
      jobName: "bulk-job",
      fasta: VALID_FASTA,
      selectedTool: "boltz",
    });
  }

  // ── 1. Creation ────────────────────────────────────────────────────────

  it("should create", () => {
    expect(component).toBeTruthy();
  });

  // ── 2. isFormValid ─────────────────────────────────────────────────────

  it("should report form invalid when empty", () => {
    expect(component.isFormValid()).toBe(false);
  });

  it("should report form valid when all fields are filled correctly", () => {
    fillValidForm();
    expect(component.isFormValid()).toBe(true);
  });

  // ── 3. Tool selection ──────────────────────────────────────────────────

  it("should start with no selected tool", () => {
    expect(component.form.controls.selectedTool.value).toBeNull();
    expect(component.form.controls.selectedTool.hasError("required")).toBe(
      true
    );
    expect(component.isSectionValid("select-tool")).toBe(false);
  });

  it("should update selected tool through the form control", () => {
    component.form.controls.selectedTool.setValue("colabfold");
    expect(component.form.controls.selectedTool.value).toBe("colabfold");
    expect(component.selectedToolLabel()).toBe("ColabFold");
  });

  it("should fall back to an empty label when the selected tool is unknown", () => {
    component.form.controls.selectedTool.setValue("unknown" as never);
    expect(component.selectedToolLabel()).toBe("");
  });

  // ── 4. FASTA validation — unique headers ───────────────────────────────

  it("should be invalid when FASTA has duplicate headers", () => {
    component.form.setValue({
      jobName: "bulk-job",
      fasta: ">seq1\nARNDCQ\n>seq1\nEGHILK",
      selectedTool: "boltz",
    });
    expect(component.isFormValid()).toBe(false);
    expect(component.form.controls.fasta.errors?.["fasta"]).toContain(
      "Duplicate sequence ID"
    );
  });

  // ── 5. FASTA validation — entry limit ─────────────────────────────────

  it("should be invalid when FASTA exceeds 1000 entries", () => {
    const entries = Array.from(
      { length: 1001 },
      (_, i) => `>seq${i}\nARNDCQ`
    ).join("\n");
    component.form.setValue({
      jobName: "bulk-job",
      fasta: entries,
      selectedTool: "boltz",
    });
    expect(component.isFormValid()).toBe(false);
    expect(component.form.controls.fasta.errors?.["fasta"]).toContain(
      "Too many FASTA entries"
    );
  });

  // ── 6. FASTA validation — sequence length ─────────────────────────────

  for (const selectedTool of ["boltz", "colabfold"] as const) {
    it(`should accept 4000 amino acids per entry for ${selectedTool}`, () => {
      component.form.setValue({
        jobName: "bulk-job",
        fasta: `${VALID_FASTA}\n>longseq\n${"A".repeat(4000)}`,
        selectedTool,
      });
      expect(component.isFormValid()).toBe(true);
    });

    it(`should reject 4001 amino acids per entry for ${selectedTool}`, () => {
      component.form.setValue({
        jobName: "bulk-job",
        fasta: `${VALID_FASTA}\n>longseq\n${"A".repeat(4001)}`,
        selectedTool,
      });
      expect(component.isFormValid()).toBe(false);
      expect(component.form.controls.fasta.errors?.["fasta"]).toContain(
        "exceeding the maximum of 4000"
      );
    });
  }

  // ── 7. FASTA validation — multimer delimiter ───────────────────────────

  it("should accept a valid multimer sequence with : delimiter", () => {
    component.form.setValue({
      jobName: "bulk-job",
      fasta: VALID_MULTIMER_FASTA,
      selectedTool: "boltz",
    });
    expect(component.isFormValid()).toBe(true);
  });

  it("should reject a sequence with a leading colon", () => {
    component.form.setValue({
      jobName: "bulk-job",
      fasta: ">bad\n:ARNDCQ",
      selectedTool: "boltz",
    });
    expect(component.isFormValid()).toBe(false);
  });

  it("should reject a sequence with consecutive colons", () => {
    component.form.setValue({
      jobName: "bulk-job",
      fasta: ">bad\nARNDCQ::EGHILK",
      selectedTool: "boltz",
    });
    expect(component.isFormValid()).toBe(false);
  });

  // ── 8. FASTA validation — invalid characters ──────────────────────────

  it("should be invalid when sequence contains non-canonical amino acids", () => {
    component.form.setValue({
      jobName: "bulk-job",
      fasta: ">seq1\nARNDCQXYZ",
      selectedTool: "boltz",
    });
    expect(component.isFormValid()).toBe(false);
    expect(component.form.controls.fasta.errors?.["fasta"]).toContain(
      "invalid characters"
    );
  });

  // ── 9. Sections / isSectionValid ───────────────────────────────────────

  it("should define the four uniform workflow sections", () => {
    expect(component.sections.map((s) => s.id)).toEqual([
      "select-tool",
      "input-config",
      "tool-settings",
      "review",
    ]);
  });

  it("should require select-tool while tool-settings has no params", () => {
    expect(component.isSectionValid("select-tool")).toBe(false);
    component.form.controls.selectedTool.setValue("boltz");
    expect(component.isSectionValid("select-tool")).toBe(true);
    expect(component.isSectionValid("tool-settings")).toBe(true);
  });

  it("should mark input-config and review invalid until the form is valid", () => {
    expect(component.isSectionValid("input-config")).toBe(false);
    expect(component.isSectionValid("review")).toBe(false);

    fillValidForm();
    expect(component.isSectionValid("input-config")).toBe(true);
    expect(component.isSectionValid("review")).toBe(true);
  });

  // ── 10. Submission ─────────────────────────────────────────────────────

  it("should not submit when form is invalid", () => {
    component.submitWorkflow();
    expect(fastaUploadService.uploadFastaFile).not.toHaveBeenCalled();
  });

  it("should upload FASTA and dataset then submit workflow on valid submission", () => {
    fillValidForm();
    const originalInput = VALID_FASTA + "\n";
    component.form.controls.fasta.setValue(originalInput);
    component.submitWorkflow();

    expect(fastaUploadService.uploadFastaFile).toHaveBeenCalledWith(
      jasmine.objectContaining({ folder: "input/bulk-prediction" })
    );
    expect(
      datasetUploadService.uploadBulkPredictionDataset
    ).toHaveBeenCalledWith({
      runId: "bulk-job",
      fastaS3Uri: MOCK_FASTA_RESPONSE.s3Uri,
    });
    const [submittedFormData] =
      workflowSubmissionService.submitWorkflowWithDataset.calls.mostRecent()
        .args;
    expect("splitOutputDir" in submittedFormData).toBeFalse();
    expect(
      workflowSubmissionService.submitWorkflowWithDataset
    ).toHaveBeenCalledWith(
      jasmine.objectContaining({
        runName: "bulk-job",
        fastaS3Uri: MOCK_FASTA_RESPONSE.s3Uri,
        fastaContent: originalInput,
      }),
      "inputs/samplesheets/dataset-456.csv",
      jasmine.any(Function)
    );
  });

  it("should show error alert when FASTA upload fails", () => {
    fillValidForm();
    fastaUploadService.uploadFastaFile.and.returnValue(
      throwError(() => new Error("Upload failed"))
    );
    component.submitWorkflow();
    expect(component.showAlert()).toBe(true);
  });

  it("should show error alert when dataset upload fails", () => {
    fillValidForm();
    datasetUploadService.uploadBulkPredictionDataset.and.returnValue(
      throwError(() => new Error("Dataset upload failed"))
    );
    component.submitWorkflow();
    expect(component.showAlert()).toBe(true);
  });

  // ── 11. Alert ──────────────────────────────────────────────────────────

  it("should dismiss the alert when closeAlert is called", () => {
    component["showError"]("Something went wrong");
    expect(component.showAlert()).toBe(true);
    component.closeAlert();
    expect(component.showAlert()).toBe(false);
  });

  // ── 12. formSummary ────────────────────────────────────────────────────

  it("should include job name and entry count in formSummary", () => {
    fillValidForm();
    const summary = component.formSummary();
    expect(summary.some((item) => item.fieldName === "job_id")).toBe(true);
    expect(summary.some((item) => item.fieldName === "fasta_entries")).toBe(
      true
    );
  });

  it("should leave job name value empty in formSummary when jobName is empty", () => {
    component.form.setValue({
      jobName: "",
      fasta: VALID_FASTA,
      selectedTool: "boltz",
    });
    const summary = component.formSummary();
    const jobItem = summary.find((item) => item.fieldName === "job_id");
    expect(jobItem?.value).toBe("");
  });

  // ── 13. Submission — missing s3Key branch ─────────────────────────────

  it("should show error when dataset upload returns no s3Key", () => {
    fillValidForm();
    datasetUploadService.uploadBulkPredictionDataset.and.returnValue(
      of({ success: true, message: "ok" })
    );
    component.submitWorkflow();

    expect(component.showAlert()).toBe(true);
    expect(component.alertMessage()).toContain("no S3 key");
  });

  // ── 14. getJobNameError ───────────────────────────────────────────────

  it("should return a non-empty string for getJobNameError when jobName is invalid", () => {
    component.form.controls.jobName.setValue("");
    component.form.controls.jobName.markAsTouched();
    expect(component.getJobNameError()).toBeTruthy();
  });

  // ── 17. submitWorkflowWithDataset error callback ──────────────────────

  it("should show error when submitWorkflowWithDataset calls error callback", () => {
    fillValidForm();
    workflowSubmissionService.submitWorkflowWithDataset.and.callFake(
      (_params: unknown, _id: string, onError: (e: Error) => void) => {
        onError(new Error("Launch failed"));
      }
    );
    component.submitWorkflow();

    expect(component.showAlert()).toBe(true);
    expect(component.alertMessage()).toContain("Workflow launch failed");
  });

  it("should use 'Unknown error' when error has no message", () => {
    fillValidForm();
    workflowSubmissionService.submitWorkflowWithDataset.and.callFake(
      (
        _params: unknown,
        _id: string,
        onError: (e: { message?: string }) => void
      ) => {
        onError({});
      }
    );
    component.submitWorkflow();

    expect(component.alertMessage()).toContain("Unknown error");
  });

  // ── 18. formSummary — plural and invalid FASTA ────────────────────────

  it("should use plural 'sequences' when FASTA has more than one entry", () => {
    component.form.setValue({
      jobName: "bulk-job",
      fasta: VALID_FASTA,
      selectedTool: "boltz",
    });
    const summary = component.formSummary();
    const fastaItem = summary.find(
      (item) => item.fieldName === "fasta_entries"
    );
    expect(fastaItem?.value).toBe("10 sequences");
  });

  it("should leave fasta_entries value empty in formSummary when FASTA is invalid", () => {
    component.form.setValue({
      jobName: "bulk-job",
      fasta: "",
      selectedTool: "boltz",
    });
    const summary = component.formSummary();
    const fastaItem = summary.find(
      (item) => item.fieldName === "fasta_entries"
    );
    expect(fastaItem?.value).toBe("");
  });

  // ── 22. hasJobNameError / hasFastaError ───────────────────────────────

  it("should return true for hasJobNameError when control is touched and invalid", () => {
    component.form.controls.jobName.markAsTouched();
    expect(component.hasJobNameError()).toBe(true);
  });

  it("should return false for hasJobNameError when control is untouched", () => {
    expect(component.hasJobNameError()).toBe(false);
  });

  it("should return true for hasFastaError when control is touched and invalid", () => {
    component.form.controls.fasta.markAsTouched();
    expect(component.hasFastaError()).toBe(true);
  });

  it("should return false for hasFastaError when control is untouched", () => {
    expect(component.hasFastaError()).toBe(false);
  });

  it("should return a non-empty string for getFastaError when FASTA is invalid", () => {
    component.form.controls.fasta.setValue(">bad\nXXX123");
    expect(component.getFastaError()).toBeTruthy();
  });

  it("should return an empty string for getFastaError when FASTA is valid", () => {
    component.form.controls.fasta.setValue(VALID_FASTA);
    expect(component.getFastaError()).toBe("");
  });

  // ── 25. creditCost ───────────────────────────────────────────────────

  describe("creditCost", () => {
    function setFastaLengths(lengths: number[]): void {
      component.form.controls.fasta.setValue(
        lengths.map((length, i) => `>seq${i}\n${"A".repeat(length)}`).join("\n")
      );
    }

    for (const [length, boltzCost, colabfoldCost] of [
      [1, 1, 3],
      [1000, 1, 3],
      [1001, 3, 10],
      [2000, 3, 10],
      [2001, 5, 20],
      [3000, 5, 20],
      [3001, 9, 50],
      [4000, 9, 50],
    ]) {
      it(`charges the expected rates for FASTA entries of length ${length}`, () => {
        setFastaLengths(Array<number>(10).fill(length));
        component.form.controls.selectedTool.setValue("boltz");
        expect(component.creditCost()).toBe(10 * boltzCost);

        component.form.controls.selectedTool.setValue("colabfold");
        expect(component.creditCost()).toBe(10 * colabfoldCost);
      });
    }

    it("sums the per-entry costs across a mixed-length FASTA batch", () => {
      setFastaLengths([
        ...Array<number>(20).fill(1000),
        ...Array<number>(10).fill(2000),
        ...Array<number>(5).fill(3000),
        4000,
      ]);
      component.form.controls.selectedTool.setValue("boltz");
      expect(component.creditCost()).toBe(84);

      component.form.controls.selectedTool.setValue("colabfold");
      expect(component.creditCost()).toBe(310);
    });

    it("combines multimer chains and excludes separators and line breaks from length", () => {
      component.form.controls.selectedTool.setValue("boltz");
      component.form.controls.fasta.setValue(
        VALID_FASTA +
          `\n>multimer\n${"A".repeat(500)}:\n${"G".repeat(500)}\n` +
          `>longmultimer\n${"A".repeat(1000)}:${"G".repeat(1000)}`
      );
      expect(component.creditCost()).toBe(14);
    });

    it("returns null when size ranges are unavailable or an entry is outside them", () => {
      component.form.controls.selectedTool.setValue("boltz");
      component.form.controls.fasta.setValue(VALID_FASTA);
      component["toolSizeMultipliers"].set({});
      expect(component.creditCost()).toBeNull();

      component["toolSizeMultipliers"].set({
        boltz: [{ minLength: 1001, maxLength: 2000, multiplier: 3 }],
      });
      expect(component.creditCost()).toBeNull();
    });

    it("returns null when no tool is selected", () => {
      component.form.controls.fasta.setValue(VALID_FASTA);
      expect(component.creditCost()).toBeNull();
    });

    it("returns null when the FASTA input is empty or invalid", () => {
      component.form.controls.selectedTool.setValue("boltz");
      component.form.controls.fasta.setValue("");
      expect(component.creditCost()).toBeNull();

      component.form.controls.fasta.setValue(VALID_FASTA + "\n>invalid\n123");
      expect(component.creditCost()).toBeNull();
    });

    it("flags insufficient credits when the cost exceeds the balance", () => {
      fillValidForm();
      component.creditsRemaining.set(9);

      expect(component.creditCost()).toBe(10);
      expect(component.creditsInsufficient()).toBe(true);

      component.creditsRemaining.set(10);
      expect(component.creditsInsufficient()).toBe(false);
    });

    it("does not flag insufficient when the balance is unknown", () => {
      fillValidForm();
      component.creditsRemaining.set(null);

      expect(component.creditsInsufficient()).toBe(false);
    });
  });

  // ── 26. loadToolCredits ────────────────────────────────────────────────

  describe("loadToolCredits", () => {
    it("shows starting prices and updates the total using per-tool size rates", () => {
      const rates = new Subject<WorkflowCreditsResponse>();
      creditsService.getWorkflowCredits.and.returnValue(rates);
      const fresh = TestBed.createComponent(BulkPredictionComponent);
      fresh.detectChanges();

      const form = fresh.nativeElement as HTMLElement;
      const tools = form.querySelector("app-tool-selection")!;
      const fasta = form.querySelector<HTMLTextAreaElement>("#bulk-fasta")!;
      const summary = form.querySelector("app-credit-summary")!;
      form.querySelector<HTMLInputElement>('input[value="boltz"]')!.click();
      fasta.value = VALID_FASTA;
      fasta.dispatchEvent(new Event("input"));
      fresh.detectChanges();
      expect(summary.textContent).toContain("Total: — Credits");

      rates.next(BULK_CREDIT_RESPONSE);
      rates.complete();
      fresh.detectChanges();
      expect(tools.textContent).toContain("from 10 credits");
      expect(tools.textContent).toContain("from 30 credits");
      expect(summary.textContent).toContain("Total: 10 Credits");

      fasta.value += `\n>longer\n${"A".repeat(1001)}`;
      fasta.dispatchEvent(new Event("input"));
      fresh.detectChanges();
      expect(summary.textContent).toContain("Total: 13 Credits");

      form.querySelector<HTMLInputElement>('input[value="colabfold"]')!.click();
      fresh.detectChanges();
      expect(summary.textContent).toContain("Total: 40 Credits");
    });

    it("loads size-based rates and the remaining balance when authenticated", () => {
      fillValidForm();

      expect(creditsService.getWorkflowCredits).toHaveBeenCalled();
      expect(creditsService.getMyCredit).toHaveBeenCalled();
      expect(component.creditCost()).toBe(10);
      expect(component.creditsRemaining()).toBe(100);
    });

    it("ignores the response when no matching workflow config is returned", () => {
      creditsService.getWorkflowCredits.and.returnValue(of({ workflows: [] }));
      const fresh = TestBed.createComponent(BulkPredictionComponent);
      fresh.detectChanges();
      fresh.componentInstance.form.setValue({
        jobName: "bulk-job",
        fasta: VALID_FASTA,
        selectedTool: "boltz",
      });
      expect(fresh.componentInstance.creditCost()).toBeNull();
    });

    it("warns and continues when the credit requests fail", () => {
      const warnSpy = spyOn(console, "warn");
      creditsService.getWorkflowCredits.and.returnValue(
        throwError(() => new Error("credits down"))
      );
      creditsService.getMyCredit.and.returnValue(
        throwError(() => new Error("balance down"))
      );

      const fresh = TestBed.createComponent(BulkPredictionComponent);
      fresh.detectChanges();

      expect(warnSpy).toHaveBeenCalled();
    });
  });
});
