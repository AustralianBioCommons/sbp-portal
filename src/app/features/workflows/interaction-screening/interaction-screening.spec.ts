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
import { DatasetUploadService } from "../services/dataset-upload.service";
import { WorkflowSubmissionService } from "../services/workflow-submission.service";
import {
  CreditsService,
  WorkflowCreditsResponse,
} from "../../../core/services/credits.service";
import { PREDICTION_TOOL_SIZE_MULTIPLIERS } from "../shared/testing/prediction-credit-rates.fixture";
import InteractionScreeningComponent from "./interaction-screening";

// ── Constants ──────────────────────────────────────────────────────────────

// At least 10 query×target pairs are required, so the query side lists 10
// unique headers against a single target (10 × 1 = 10).
const VALID_QUERY = Array.from(
  { length: 10 },
  (_, i) => `>querySeq${i}\nARNDCQEGHILKMFPSTWYV`
).join("\n");
const VALID_TARGET = ">targetSeq1\nARNDCQEGHILKMFPSTWYV";

const SCREENING_CREDIT_RESPONSE: WorkflowCreditsResponse = {
  workflows: [
    {
      category: "interaction-screening",
      displayName: "Interaction Screening",
      basis: "fasta_size_per_pair",
      toolMultipliers: {},
      toolSizeMultipliers: PREDICTION_TOOL_SIZE_MULTIPLIERS,
    },
  ],
};

const MOCK_FASTA_RESPONSE: FastaUploadResponse = {
  success: true,
  message: "ok",
  fileId: "input/interaction-screening/querySeq1.fasta",
  fileName: "querySeq1.fasta",
  s3Uri: "s3://bucket/input/interaction-screening/querySeq1.fasta",
  presignedUrl: "https://signed.example/querySeq1.fasta",
};

const MOCK_DATASET_RESPONSE = {
  success: true,
  message: "ok",
  s3Key: "inputs/samplesheets/dataset-123.csv",
};

/** Echo the uploaded file's name back in its S3 URI, so query/target are distinguishable. */
const fastaResponseFor = (file: File): FastaUploadResponse => ({
  ...MOCK_FASTA_RESPONSE,
  fileId: `input/interaction-screening/${file.name}`,
  fileName: file.name,
  s3Uri: `s3://bucket/input/interaction-screening/${file.name}`,
});

// ──────────────────────────────────────────────────────────────────────────

describe("InteractionScreeningComponent", () => {
  let component: InteractionScreeningComponent;
  let fixture: ComponentFixture<InteractionScreeningComponent>;
  let fastaUploadService: jasmine.SpyObj<FastaUploadService>;
  let datasetUploadService: jasmine.SpyObj<DatasetUploadService>;
  let creditsService: jasmine.SpyObj<CreditsService>;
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

  beforeEach(async () => {
    fastaUploadService = jasmine.createSpyObj<FastaUploadService>(
      "FastaUploadService",
      ["uploadFastaFile"]
    );
    fastaUploadService.uploadFastaFile.and.callFake(({ file }) =>
      of(fastaResponseFor(file))
    );

    datasetUploadService = jasmine.createSpyObj<DatasetUploadService>(
      "DatasetUploadService",
      ["uploadInteractionScreeningDataset"]
    );
    datasetUploadService.uploadInteractionScreeningDataset.and.returnValue(
      of(MOCK_DATASET_RESPONSE)
    );

    creditsService = jasmine.createSpyObj<CreditsService>("CreditsService", [
      "getWorkflowCredits",
      "getMyCredit",
    ]);

    creditsService.getWorkflowCredits.and.returnValue(
      of(SCREENING_CREDIT_RESPONSE)
    );
    creditsService.getMyCredit.and.returnValue(
      of({ userId: "u", credit: 500 })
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

    await TestBed.configureTestingModule({
      imports: [InteractionScreeningComponent],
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

    fixture = TestBed.createComponent(InteractionScreeningComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  // ── Helper ─────────────────────────────────────────────────────────────

  function fillValidForm(): void {
    component.form.setValue({
      jobName: "my-job",
      queryFasta: VALID_QUERY,
      targetFasta: VALID_TARGET,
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
    fixture.detectChanges();
    expect(component.isFormValid()).toBe(true);
  });

  it("should start with no selected tool", () => {
    expect(component.form.controls.selectedTool.value).toBeNull();
    expect(component.form.controls.selectedTool.hasError("required")).toBe(
      true
    );
    expect(component.isSectionValid("select-tool")).toBe(false);
  });

  // ── 3. submitWorkflow ──────────────────────────────────────────────────

  it("should return early without calling uploadFastaFile when form is invalid", () => {
    component.submitWorkflow();
    expect(fastaUploadService.uploadFastaFile).not.toHaveBeenCalled();
  });

  it("should upload one query and one target FASTA named after the job", async () => {
    fillValidForm();
    fixture.detectChanges();

    component.submitWorkflow();

    expect(fastaUploadService.uploadFastaFile).toHaveBeenCalledTimes(2);
    const [queryFile, targetFile] = fastaUploadService.uploadFastaFile.calls
      .allArgs()
      .map(([req]) => req.file);
    expect(queryFile.name).toBe("my-job_query.fasta");
    expect(targetFile.name).toBe("my-job_target.fasta");
    expect(await queryFile.text()).toBe(VALID_QUERY);
    expect(await targetFile.text()).toBe(VALID_TARGET);
  });

  it("should send both FASTA S3 URIs to the samplesheet upload and the launch payload", () => {
    fillValidForm();
    fixture.detectChanges();

    component.submitWorkflow();

    const queryUri =
      "s3://bucket/input/interaction-screening/my-job_query.fasta";
    const targetUri =
      "s3://bucket/input/interaction-screening/my-job_target.fasta";
    expect(
      datasetUploadService.uploadInteractionScreeningDataset
    ).toHaveBeenCalledOnceWith({
      runId: "my-job",
      queryFastaS3Uri: queryUri,
      targetFastaS3Uri: targetUri,
    });
    const [payload, s3InputKey] =
      workflowSubmissionService.submitWorkflowWithDataset.calls.mostRecent()
        .args;
    expect(s3InputKey).toBe("inputs/samplesheets/dataset-123.csv");
    expect(payload).toEqual(
      jasmine.objectContaining({
        queryFastaS3Uri: queryUri,
        targetFastaS3Uri: targetUri,
        queryFasta: VALID_QUERY,
        targetFasta: VALID_TARGET,
        fastaContent: `${VALID_QUERY}\n${VALID_TARGET}`,
      })
    );
  });

  it("should set isSubmitting to false on successful upload", () => {
    fillValidForm();
    fixture.detectChanges();

    component.submitWorkflow();

    expect(workflowSubmissionService.isSubmitting()).toBe(false);
  });

  it("should submit sample_id matching the uploaded dataset runId", () => {
    fillValidForm();
    fixture.detectChanges();

    component.submitWorkflow();

    const datasetUploadRequest =
      datasetUploadService.uploadInteractionScreeningDataset.calls.mostRecent()
        .args[0];
    expect(datasetUploadRequest.runId).toBe("my-job");

    const payload =
      workflowSubmissionService.submitWorkflowWithDataset.calls.mostRecent()
        .args[0];
    expect(payload["sample_id"]).toBe(datasetUploadRequest.runId);
  });

  it("should show error alert and set isSubmitting false when upload throws", () => {
    fillValidForm();
    fixture.detectChanges();
    fastaUploadService.uploadFastaFile.and.returnValue(
      throwError(() => new Error("upload failed"))
    );

    component.submitWorkflow();

    expect(workflowSubmissionService.isSubmitting()).toBe(false);
    expect(component.showAlert()).toBe(true);
    expect(component.alertMessage()).toContain("upload failed");
  });

  // ── 4. Sections / isSectionValid ─────────────────────────────────────────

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
    fixture.detectChanges();

    expect(component.isSectionValid("input-config")).toBe(true);
    expect(component.isSectionValid("review")).toBe(true);
  });

  // ── 8. selectTool ──────────────────────────────────────────────────────

  it("should update selectedTool when selectTool is called", () => {
    component.form.controls.selectedTool.setValue("colabfold");
    expect(component.form.controls.selectedTool.value).toBe("colabfold");

    component.form.controls.selectedTool.setValue("boltz");
    expect(component.form.controls.selectedTool.value).toBe("boltz");
  });

  // ── 9. closeAlert ──────────────────────────────────────────────────────

  it("should reset alert state when closeAlert is called", () => {
    component.showAlert.set(true);
    component.alertMessage.set("some error");

    component.closeAlert();

    expect(component.showAlert()).toBe(false);
    expect(component.alertMessage()).toBe("");
  });

  // ── 10. hasJobNameError / getJobNameError ──────────────────────────────

  it("should not show job name error when control is untouched", () => {
    expect(component.hasJobNameError()).toBe(false);
  });

  it("should show job name required error when touched and empty", () => {
    component.form.controls.jobName.markAsTouched();
    component.form.controls.jobName.setValue("");

    expect(component.hasJobNameError()).toBe(true);
    expect(component.getJobNameError()).toBe("Job Name is required");
  });

  it("should show job name maxlength error when touched and too long", () => {
    component.form.controls.jobName.markAsTouched();
    component.form.controls.jobName.setValue("a".repeat(61));

    expect(component.hasJobNameError()).toBe(true);
    expect(component.getJobNameError()).toContain("60 characters or fewer");
  });

  it("should show job name pattern error when touched and starting with a number", () => {
    component.form.controls.jobName.markAsTouched();
    component.form.controls.jobName.setValue("1invalid");

    expect(component.hasJobNameError()).toBe(true);
    expect(component.getJobNameError()).toContain(
      "must not start with a number"
    );
  });

  it("should return empty string from getJobNameError when no errors", () => {
    component.form.controls.jobName.setValue("valid-job");
    expect(component.getJobNameError()).toBe("");
  });

  // ── 11. hasQueryError / getQueryError ─────────────────────────────────

  it("should not show query error when control is untouched", () => {
    expect(component.hasQueryError()).toBe(false);
  });

  it("should show query fasta error when touched and invalid", () => {
    component.form.controls.queryFasta.markAsTouched();
    component.form.controls.queryFasta.setValue("not-valid-fasta!!!");
    fixture.detectChanges();

    expect(component.hasQueryError()).toBe(true);
    expect(component.getQueryError()).toBeTruthy();
  });

  it("should return empty string from getQueryError when no errors", () => {
    component.form.controls.queryFasta.setValue(VALID_QUERY);
    expect(component.getQueryError()).toBe("");
  });

  // ── 12. hasTargetError / getTargetError ───────────────────────────────

  it("should not show target error when control is untouched", () => {
    expect(component.hasTargetError()).toBe(false);
  });

  it("should show target fasta error when touched and invalid", () => {
    component.form.controls.targetFasta.markAsTouched();
    component.form.controls.targetFasta.setValue("not-valid-fasta!!!");
    fixture.detectChanges();

    expect(component.hasTargetError()).toBe(true);
    expect(component.getTargetError()).toBeTruthy();
  });

  it("should return empty string from getTargetError when no errors", () => {
    component.form.controls.targetFasta.setValue(VALID_TARGET);
    expect(component.getTargetError()).toBe("");
  });

  it("should show pair-length error when any query + target pair exceeds 1000 aa", () => {
    // Longest query (600) + longest target (401) = 1001
    const queryFasta = [
      `>short\n${"A".repeat(10)}`,
      `>longq\n${"A".repeat(600)}`,
    ].join("\n");
    const targetFasta = [
      `>longt\n${"A".repeat(401)}`,
      `>tiny\n${"A".repeat(5)}`,
    ].join("\n");
    component.form.controls.queryFasta.setValue(queryFasta);
    component.form.controls.targetFasta.setValue(targetFasta);

    expect(component.hasPairLengthError()).toBe(true);
    const msg = component.getPairLengthError();
    expect(msg).toContain('"longq"');
    expect(msg).toContain('"longt"');
    expect(msg).toContain("1001");
    expect(component.isSectionValid("input-config")).toBe(false);
  });

  it("should allow pairs up to 1000 aa even when the overall total is larger", () => {
    // Every pair is 500 + 500 = 1000; overall total is 10 × 500 + 500 = 5500
    const queryFasta = Array.from(
      { length: 10 },
      (_, i) => `>q${i}\n${"A".repeat(500)}`
    ).join("\n");
    component.form.controls.queryFasta.setValue(queryFasta);
    component.form.controls.targetFasta.setValue(`>t\n${"A".repeat(500)}`);

    expect(component.hasPairLengthError()).toBe(false);
    expect(component.getPairLengthError()).toBe("");
  });

  // ── 13. hasProductError / getProductError ─────────────────────────────

  it("should show product error when query × target >= 1000", () => {
    // 32 × 32 = 1024 >= 1000
    const queryFasta = Array.from(
      { length: 32 },
      (_, i) => `>q${i}\nARNDC`
    ).join("\n");
    const targetFasta = Array.from(
      { length: 32 },
      (_, i) => `>t${i}\nARNDC`
    ).join("\n");

    component.form.controls.jobName.setValue("job");
    component.form.controls.queryFasta.setValue(queryFasta);
    component.form.controls.targetFasta.setValue(targetFasta);
    fixture.detectChanges();

    expect(component.hasProductError()).toBe(true);
    const msg = component.getProductError();
    expect(msg).toContain("1024");
    expect(msg).toContain("999");
  });

  it("should not show product error when combination count is below the limit", () => {
    fillValidForm(); // 10 × 1 = 10
    fixture.detectChanges();

    expect(component.hasProductError()).toBe(false);
    expect(component.getProductError()).toBe("");
  });

  // ── 13b. hasMinProductError / getMinProductError ──────────────────────

  it("should show min-product error when query × target < 10", () => {
    component.form.controls.jobName.setValue("job");
    component.form.controls.queryFasta.setValue(VALID_TARGET); // 1 entry
    component.form.controls.targetFasta.setValue(">t1\nARNDC"); // 1 × 1 = 1
    fixture.detectChanges();

    expect(component.hasMinProductError()).toBe(true);
    const msg = component.getMinProductError();
    expect(msg).toBe(
      "Minimum 10 interactions at once. Please use the Single Prediction workflow for individual predictions."
    );
  });

  it("should not show min-product error when combination count meets the limit", () => {
    fillValidForm(); // 10 × 1 = 10
    fixture.detectChanges();

    expect(component.hasMinProductError()).toBe(false);
    expect(component.getMinProductError()).toBe("");
  });

  // ── 14. selectedToolLabel computed ────────────────────────────────────────

  it("should return the label of the currently selected tool", () => {
    component.form.controls.selectedTool.setValue("boltz");
    expect(component.selectedToolLabel()).toBe("Boltz");
  });

  // ── 16. formSummary computed ──────────────────────────────────────────────

  it("should list job name and both sequence counts when form is valid", () => {
    fillValidForm();
    fixture.detectChanges();
    const summary = component.formSummary();
    expect(summary.find((i) => i.label === "Job Name")?.value).toBe("my-job");
    expect(summary.find((i) => i.label === "Query Sequences")?.value).toContain(
      "10"
    );
    expect(
      summary.find((i) => i.label === "Target Sequences")?.value
    ).toContain("1");
  });

  it("should list all input fields with empty values when form is empty", () => {
    const summary = component.formSummary();
    expect(summary.map((i) => i.fieldName)).toEqual([
      "job_id",
      "query_sequences",
      "target_sequences",
    ]);
    expect(summary.every((i) => i.value === "")).toBe(true);
  });

  // ── 17. getFormValidationSummary ──────────────────────────────────────────

  it("should count 4 field errors when form is empty", () => {
    const s = component.getFormValidationSummary();
    expect(s.valid).toBe(false);
    expect(s.errorCount).toBe(4);
    expect(s.rowCount).toBe(3);
  });

  it("should return errorCount 0 when form is valid", () => {
    fillValidForm();
    fixture.detectChanges();
    const s = component.getFormValidationSummary();
    expect(s.valid).toBe(true);
    expect(s.errorCount).toBe(0);
  });

  it("should count the product error in errorCount", () => {
    const queryFasta = Array.from(
      { length: 32 },
      (_, i) => `>q${i}\nARNDC`
    ).join("\n");
    const targetFasta = Array.from(
      { length: 32 },
      (_, i) => `>t${i}\nARNDC`
    ).join("\n");
    component.form.setValue({
      jobName: "job",
      queryFasta,
      targetFasta,
      selectedTool: "boltz",
    });
    fixture.detectChanges();
    expect(component.getFormValidationSummary().errorCount).toBe(1);
  });

  it("should count the min-product error in errorCount", () => {
    component.form.setValue({
      jobName: "job",
      queryFasta: VALID_TARGET,
      targetFasta: ">t1\nARNDC",
      selectedTool: "boltz",
    });
    fixture.detectChanges();
    expect(component.getFormValidationSummary().errorCount).toBe(1);
  });

  // ── 22. submitWorkflow — "Unknown error" fallback ─────────────────────────

  it("should show 'Unknown error' when the upload error has no message", () => {
    fillValidForm();
    fixture.detectChanges();
    fastaUploadService.uploadFastaFile.and.returnValue(throwError(() => ({})));
    component.submitWorkflow();
    expect(component.alertMessage()).toContain("Unknown error");
  });

  // ── 20b. hasDuplicateSequencesError / getDuplicateSequencesError ──────────

  it("should return false and empty string from duplicate-sequences helpers when no duplicates", () => {
    fillValidForm(); // query and target have different headers
    fixture.detectChanges();
    expect(component.hasDuplicateSequencesError()).toBe(false);
    expect(component.getDuplicateSequencesError()).toBe("");
  });

  it("should return true and an error message when query and target share a header", () => {
    component.form.setValue({
      jobName: "my-job",
      queryFasta: VALID_QUERY,
      targetFasta: VALID_QUERY, // same header as query → duplicate
      selectedTool: "boltz",
    });
    fixture.detectChanges();
    expect(component.hasDuplicateSequencesError()).toBe(true);
    expect(component.getDuplicateSequencesError()).toBeTruthy();
  });

  // ── 23. submitWorkflow — missing s3Key ───────────────────────────────────

  it("should show error and set isSubmitting false when dataset upload returns no s3Key", () => {
    fillValidForm();
    fixture.detectChanges();
    datasetUploadService.uploadInteractionScreeningDataset.and.returnValue(
      of({ success: true, message: "ok" })
    );

    component.submitWorkflow();

    expect(workflowSubmissionService.isSubmitting()).toBe(false);
    expect(component.showAlert()).toBe(true);
    expect(component.alertMessage()).toContain("no S3 key");
  });

  // ── 24. submitWorkflow — workflow launch error callback ───────────────────

  it("should show error when submitWorkflowWithDataset calls the error callback", () => {
    fillValidForm();
    fixture.detectChanges();
    workflowSubmissionService.submitWorkflowWithDataset.and.callFake(
      (
        _options: unknown,
        _s3InputKey: string,
        errorCallback: (err: Error) => void
      ) => {
        errorCallback(new Error("launch failed"));
      }
    );

    component.submitWorkflow();

    expect(component.showAlert()).toBe(true);
    expect(component.alertMessage()).toContain("launch failed");
    expect(workflowSubmissionService.isSubmitting()).toBe(false);
  });

  it("should show 'Unknown error' when the workflow launch error has no message", () => {
    fillValidForm();
    fixture.detectChanges();
    workflowSubmissionService.submitWorkflowWithDataset.and.callFake(
      (
        _options: unknown,
        _s3InputKey: string,
        errorCallback: (err: Error) => void
      ) => {
        errorCallback({} as Error);
      }
    );

    component.submitWorkflow();

    expect(component.alertMessage()).toContain("Unknown error");
  });

  // ── creditCost ─────────────────────────────────────────────────────────

  describe("creditCost", () => {
    for (const [pairLength, boltzCost, colabfoldCost] of [
      [2, 1, 3],
      [1000, 1, 3],
      [1001, 3, 10],
      [2000, 3, 10],
      [2001, 5, 20],
      [3000, 5, 20],
      [3001, 9, 50],
      [4000, 9, 50],
    ]) {
      it(`charges the expected rates for a combined pair length of ${pairLength}`, () => {
        const queryLength = Math.floor(pairLength / 2);
        const targetLength = pairLength - queryLength;
        component.form.patchValue({
          queryFasta: `>q1\n${"A".repeat(queryLength)}`,
          targetFasta: `>t1\n${"G".repeat(targetLength)}`,
          selectedTool: "boltz",
        });
        expect(component.creditCost()).toBe(boltzCost);

        component.form.controls.selectedTool.setValue("colabfold");
        expect(component.creditCost()).toBe(colabfoldCost);
      });
    }

    it("sums the cost of every query and target combination", () => {
      component.form.patchValue({
        queryFasta: `>q1\n${"A".repeat(400)}\n>q2\n${"A".repeat(1400)}`,
        targetFasta: `>t1\n${"G".repeat(600)}\n>t2\n${"G".repeat(1601)}`,
        selectedTool: "boltz",
      });

      // The four combined lengths are 1000, 2001, 2000, and 3001.
      expect(component.creditCost()).toBe(18);

      component.form.controls.selectedTool.setValue("colabfold");
      expect(component.creditCost()).toBe(83);
    });

    it("charges 310 ColabFold credits for the 36-pair example", () => {
      const targetFasta = [
        [400, 10],
        [1400, 5],
        [2400, 2],
        [2900, 1],
      ]
        .flatMap(([length, count]) =>
          Array.from(
            { length: count },
            (_, i) => `>target-${length}-${i}\n${"G".repeat(length)}`
          )
        )
        .join("\n");

      component.form.patchValue({
        queryFasta: `>q1\n${"A".repeat(100)}\n>q2\n${"A".repeat(600)}`,
        targetFasta,
        selectedTool: "colabfold",
      });

      // The 2 × 18 combinations give 20, 10, 5, and 1 pairs in ascending length bins.
      expect(component.creditCost()).toBe(310);
    });

    it("returns null when a pair falls outside the configured size ranges", () => {
      fillValidForm();
      component.form.controls.targetFasta.setValue(`>t1\n${"G".repeat(4000)}`);

      expect(component.creditCost()).toBeNull();
    });

    it("returns null when the selected tool has no configured size ranges", () => {
      fillValidForm();
      component["toolSizeMultipliers"].set({});

      expect(component.creditCost()).toBeNull();
    });

    it("returns null when either FASTA input is empty or invalid", () => {
      fillValidForm();
      component.form.controls.queryFasta.setValue("");
      expect(component.creditCost()).toBeNull();

      component.form.controls.queryFasta.setValue(VALID_QUERY);
      component.form.controls.targetFasta.setValue(">invalid\n123");
      expect(component.creditCost()).toBeNull();
    });

    it("flags insufficient credits when the cost exceeds the balance", () => {
      fillValidForm();
      component.form.controls.selectedTool.setValue("colabfold");
      component.creditsRemaining.set(29);

      expect(component.creditCost()).toBe(30);
      expect(component.creditsInsufficient()).toBe(true);

      component.creditsRemaining.set(30);
      expect(component.creditsInsufficient()).toBe(false);
    });

    it("does not flag insufficient when the balance is unknown", () => {
      fillValidForm();
      component.creditsRemaining.set(null);

      expect(component.creditsInsufficient()).toBe(false);
    });
  });

  // ── loadToolCredits (runs on construction via isAuthenticated$) ────────────

  describe("loadToolCredits", () => {
    it("shows starting prices when per-tool size rates arrive", () => {
      const rates = new Subject<WorkflowCreditsResponse>();
      creditsService.getWorkflowCredits.and.returnValue(rates);
      const fresh = TestBed.createComponent(InteractionScreeningComponent);
      fresh.detectChanges();

      const form = fresh.nativeElement as HTMLElement;
      const toolLabels = () =>
        Array.from(form.querySelectorAll("app-tool-selection label"), (label) =>
          label.textContent.replace(/\s+/g, " ").trim()
        );
      expect(toolLabels()).toEqual(["Boltz", "ColabFold"]);

      rates.next(SCREENING_CREDIT_RESPONSE);
      rates.complete();
      fresh.detectChanges();

      expect(toolLabels()).toEqual([
        "Boltz from 10 credits From 1 credit per prediction · 10 minimum",
        "ColabFold from 30 credits From 3 credits per prediction · 10 minimum",
      ]);
    });

    it("loads size-based rates and the remaining balance when authenticated", () => {
      fillValidForm();
      component.form.controls.selectedTool.setValue("colabfold");

      expect(creditsService.getWorkflowCredits).toHaveBeenCalled();
      expect(creditsService.getMyCredit).toHaveBeenCalled();
      expect(component.creditCost()).toBe(30);
      expect(component.creditsRemaining()).toBe(500);
    });
  });

  // ── onContinueToPreview / onPreviewConfirmed ───────────────────────────────

  describe("preview flow", () => {
    it("does not open the preview when the form is invalid", () => {
      component.onContinueToPreview();
      expect(component.showPreview()).toBe(false);
    });

    it("opens the preview when the form is valid", () => {
      fillValidForm();
      fixture.detectChanges();

      component.onContinueToPreview();

      expect(component.showPreview()).toBe(true);
    });

    it("closes the preview and submits when confirmed", () => {
      fillValidForm();
      fixture.detectChanges();
      component.showPreview.set(true);

      component.onPreviewConfirmed();

      expect(component.showPreview()).toBe(false);
      expect(fastaUploadService.uploadFastaFile).toHaveBeenCalledTimes(2);
    });
  });
});
