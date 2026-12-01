import { CommonModule } from "@angular/common";
import {
  Component,
  computed,
  inject,
  Signal,
  ChangeDetectionStrategy,
} from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import {
  AbstractControl,
  FormControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from "@angular/forms";
import {
  JOB_NAME_VALIDATORS,
  jobNameErrorMessage,
} from "../shared/job-name.validators";
import { map, startWith, switchMap } from "rxjs/operators";
import { CreditSummaryComponent } from "../components/credit-summary/credit-summary.component";
import { WorkflowPreviewModalComponent } from "../components/workflow-preview-modal/workflow-preview-modal.component";
import { StepContentComponent } from "../components/step-content/step-content.component";
import { BulkPredictionAboutComponent } from "./components/bulk-prediction-about/bulk-prediction-about.component";
import { BulkPredictionExampleOutputComponent } from "./components/bulk-prediction-example-output/bulk-prediction-example-output.component";
import { BulkPredictionPapersComponent } from "./components/bulk-prediction-papers/bulk-prediction-papers.component";
import { WorkflowLayoutComponent } from "../layout/workflow-layout/workflow-layout.component";
import {
  WorkflowFormComponent,
  WorkflowSection,
} from "../components/workflow-form/workflow-form.component";
import {
  getToolLabel,
  ToolOption,
  ToolSelectionComponent,
} from "../components/tool-selection/tool-selection.component";
import {
  MIN_BULK_ENTRIES,
  parseMultiFasta,
  validateBulkFastaProtein,
} from "../shared/fasta.utils";
import { FastaUploadService } from "../services/fasta-upload.service";
import { DatasetUploadService } from "../services/dataset-upload.service";
import { BulkPredictionPayload } from "../shared/workflow.interfaces";
import { getErrorMessage } from "../../../core/utils/error.utils";
import { WorkflowPageBase } from "../shared/workflow-page-base";
import { TooltipComponent } from "../../../components/tooltip/tooltip.component";

function bulkFastaValidator(control: AbstractControl): ValidationErrors | null {
  const result = validateBulkFastaProtein(control.value ?? "");
  return result.valid ? null : { fasta: result.errorMessage };
}

interface ToolChip extends ToolOption {
  id: "boltz" | "colabfold";
}

@Component({
  selector: "app-bulk-prediction",
  imports: [
    CommonModule,
    ReactiveFormsModule,
    ToolSelectionComponent,
    WorkflowFormComponent,
    WorkflowLayoutComponent,
    BulkPredictionAboutComponent,
    BulkPredictionExampleOutputComponent,
    BulkPredictionPapersComponent,
    StepContentComponent,
    CreditSummaryComponent,
    WorkflowPreviewModalComponent,
    TooltipComponent,
  ],
  host: {
    class: "block w-full bulk-prediction-bg",
  },
  templateUrl: "./bulk-prediction.html",
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: "./bulk-prediction.scss",
})
export default class BulkPredictionComponent extends WorkflowPageBase {
  // FASTA upload service
  private fastaUploadService = inject(FastaUploadService);
  // Dataset upload service
  private datasetUploadService = inject(DatasetUploadService);
  // Form
  private fb = inject(NonNullableFormBuilder);

  protected readonly workflowCategory = "bulk-prediction" as const;
  protected override readonly minimumQuantity = MIN_BULK_ENTRIES;

  readonly form = this.fb.group({
    jobName: ["", JOB_NAME_VALIDATORS],
    fasta: ["", bulkFastaValidator],
    selectedTool: new FormControl<ToolChip["id"] | null>(
      null,
      Validators.required
    ),
  });
  private formStatus = toSignal(
    this.form.statusChanges.pipe(startWith(this.form.status)),
    { requireSync: true }
  );
  private formValue: Signal<{
    jobName: string;
    fasta: string;
    selectedTool: ToolChip["id"] | null;
  }> = toSignal(
    this.form.valueChanges.pipe(
      startWith(null),
      map(() => this.form.getRawValue())
    ),
    { initialValue: this.form.getRawValue() }
  );

  /** Sum of the selected tool's credit rates for each FASTA entry. */
  readonly creditCost = computed<number | null>(() => {
    const tool = this.formValue().selectedTool;
    if (!tool) return null;
    const fasta = this.formValue().fasta;
    const result = validateBulkFastaProtein(fasta);
    if (!result.valid || !result.sequenceCount) return null;
    const multipliers = this.toolSizeMultipliers()[tool];
    if (!multipliers) return null;
    let totalCost = 0;
    for (const entry of parseMultiFasta(fasta)) {
      const length = entry.sequence.replace(/:/g, "").length;
      const band = multipliers.find(
        (range) => range.minLength <= length && length <= range.maxLength
      );
      if (!band) return null;
      totalCost += band.multiplier;
    }
    return totalCost;
  });

  // Tools
  readonly tools: ToolChip[] = [
    { id: "boltz", label: "Boltz" },
    { id: "colabfold", label: "ColabFold" },
  ];
  readonly toolOptions = computed(() => {
    const toolRates = this.toolSizeMultipliers();
    return this.tools.map((tool) => {
      const bands = toolRates[tool.id];
      if (!bands?.length) return tool;
      const startingRate = Math.min(...bands.map((band) => band.multiplier));
      return {
        ...tool,
        credits: startingRate * this.minimumQuantity,
        description: `From ${startingRate} ${
          startingRate === 1 ? "credit" : "credits"
        } per prediction · ${this.minimumQuantity} minimum`,
      };
    });
  });
  selectedToolLabel: Signal<string> = computed(() =>
    getToolLabel(this.tools, this.formValue().selectedTool)
  );

  // Single-page form sections (rendered + tracked by app-workflow-form)
  readonly sections: WorkflowSection[] = [
    { id: "select-tool", label: "Select a Tool", mobileLabel: "Tool" },
    { id: "input-config", label: "Input Configuration", mobileLabel: "Input" },
    { id: "tool-settings", label: "Tool Settings", mobileLabel: "Settings" },
    { id: "review", label: "Review & Submit", mobileLabel: "Review" },
  ];

  readonly isFormValid = computed(() => this.formStatus() === "VALID");

  /** Per-section validity — drives the progress-bar colours. */
  isSectionValid = (id: string): boolean => {
    switch (id) {
      case "select-tool":
        return this.form.controls.selectedTool.valid;
      case "input-config":
        return (
          this.form.controls.jobName.valid && this.form.controls.fasta.valid
        );
      case "review":
        return this.isFormValid();
      default:
        // tool-settings has no params.
        return true;
    }
  };

  // Review step summary
  formSummary = computed(() => {
    const val = this.formValue();
    const fastaResult = validateBulkFastaProtein(val?.fasta ?? "");
    return [
      {
        label: "Job Name",
        value: val?.jobName ?? "",
        fieldName: "job_id",
      },
      {
        label: "FASTA Entries",
        value: fastaResult.valid
          ? `${fastaResult.sequenceCount} sequence${
              fastaResult.sequenceCount !== 1 ? "s" : ""
            }`
          : "",
        fieldName: "fasta_entries",
      },
    ];
  });

  // Field error helpers
  hasJobNameError(): boolean {
    const ctrl = this.form.controls.jobName;
    return ctrl.touched && ctrl.invalid;
  }

  getJobNameError(): string {
    return jobNameErrorMessage(this.form.controls.jobName.errors);
  }

  hasFastaError(): boolean {
    const ctrl = this.form.controls.fasta;
    return ctrl.touched && ctrl.invalid;
  }

  getFastaError(): string {
    return this.form.controls.fasta.errors?.["fasta"] ?? "";
  }

  // Submission
  private buildBulkPayload(): { id: string; sequence: string }[] {
    const entries = parseMultiFasta(this.form.getRawValue().fasta);
    return entries.map((e) => ({ id: e.id, sequence: e.sequence }));
  }

  protected validateAll(): void {
    this.form.markAllAsTouched();
  }

  protected performSubmit(): void {
    const jobName = this.form.getRawValue().jobName;
    const tool = this.form.getRawValue().selectedTool;
    if (!tool) return;
    const sequences = this.buildBulkPayload();

    this.workflowSubmission.isSubmitting.set(true);

    const combinedFasta = sequences
      .map((seq) => `>${seq.id}\n${seq.sequence}`)
      .join("\n");
    const blob = new Blob([combinedFasta], { type: "text/plain" });
    const file = new File([blob], "sequences.fasta", { type: "text/plain" });

    const upload$ = this.fastaUploadService.uploadFastaFile({
      file,
      folder: this.workflowInputDir,
    });

    let fastaS3Uri = "";

    upload$
      .pipe(
        switchMap((uploadResp) => {
          fastaS3Uri = uploadResp.s3Uri;
          return this.datasetUploadService.uploadBulkPredictionDataset({
            runId: jobName,
            fastaS3Uri,
          });
        })
      )
      .subscribe({
        next: (datasetResponse) => {
          const s3InputKey = datasetResponse.s3Key;
          if (!s3InputKey) {
            this.workflowSubmission.isSubmitting.set(false);
            this.showError(
              "Dataset upload succeeded but no S3 key was returned."
            );
            return;
          }
          const formData: BulkPredictionPayload = {
            workflow: "bulk-prediction",
            tool,
            runName: jobName,
            sample_id: jobName,
            fastaS3Uri,
            fastaContent: combinedFasta,
          };
          this.workflowSubmission.submitWorkflowWithDataset(
            formData,
            s3InputKey,
            (error) => {
              this.workflowSubmission.isSubmitting.set(false);
              this.showError(
                `Workflow launch failed: ${error.message || "Unknown error"}`
              );
            }
          );
        },
        error: (error) => {
          this.workflowSubmission.isSubmitting.set(false);
          this.showError(getErrorMessage(error));
        },
      });
  }
}
