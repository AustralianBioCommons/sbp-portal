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
  ValidatorFn,
  Validators,
} from "@angular/forms";
import {
  JOB_NAME_VALIDATORS,
  jobNameErrorMessage,
} from "../shared/job-name.validators";
import { forkJoin } from "rxjs";
import { map, startWith, switchMap } from "rxjs/operators";
import { CreditSummaryComponent } from "../components/credit-summary/credit-summary.component";
import { WorkflowPreviewModalComponent } from "../components/workflow-preview-modal/workflow-preview-modal.component";
import { StepContentComponent } from "../components/step-content/step-content.component";
import { InteractionScreeningAboutComponent } from "./components/interaction-screening-about/interaction-screening-about.component";
import { InteractionScreeningExampleOutputComponent } from "./components/interaction-screening-example-output/interaction-screening-example-output.component";
import { InteractionScreeningPapersComponent } from "./components/interaction-screening-papers/interaction-screening-papers.component";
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
  validateUniqueHeadersAcrossInputs,
  parseMultiFasta,
  validateMultiFastaProtein,
} from "../shared/fasta.utils";
import { FastaUploadService } from "../services/fasta-upload.service";
import { DatasetUploadService } from "../services/dataset-upload.service";
import { getErrorMessage } from "../../../core/utils/error.utils";
import { InteractionScreeningPayload } from "../shared/workflow.interfaces";
import { WorkflowPageBase } from "../shared/workflow-page-base";
import { TooltipComponent } from "../../../components/tooltip/tooltip.component";

function multiFastaValidator(
  control: AbstractControl
): ValidationErrors | null {
  const result = validateMultiFastaProtein(control.value ?? "");
  return result.valid ? null : { fasta: result.errorMessage };
}

/** Maximum combined amino-acid length of each query × target pair. */
const MAX_PAIR_AA_LENGTH = 4000;

/**
 * Every query × target pair is predicted as one complex, so each pair's
 * combined length must stay within `max`. Checking the longest query against
 * the longest target covers all combinations.
 */
function maxPairLengthValidator(max: number): ValidatorFn {
  return (group: AbstractControl): ValidationErrors | null => {
    const queryVal = group.get("queryFasta")?.value ?? "";
    const targetVal = group.get("targetFasta")?.value ?? "";
    if (
      !validateMultiFastaProtein(queryVal).valid ||
      !validateMultiFastaProtein(targetVal).valid
    ) {
      return null;
    }
    const longest = (fasta: string) =>
      parseMultiFasta(fasta).reduce((a, b) =>
        b.sequence.length > a.sequence.length ? b : a
      );
    const query = longest(queryVal);
    const target = longest(targetVal);
    const actual = query.sequence.length + target.sequence.length;
    return actual > max
      ? {
          maxPairLength: {
            query: query.header,
            target: target.header,
            actual,
            max,
          },
        }
      : null;
  };
}

const MAX_SEQUENCE_PRODUCT = 1000;
const MIN_SEQUENCE_PRODUCT = 10;

function maxProductValidator(max: number): ValidatorFn {
  return (group: AbstractControl): ValidationErrors | null => {
    const queryVal = group.get("queryFasta")?.value ?? "";
    const targetVal = group.get("targetFasta")?.value ?? "";
    const queryResult = validateMultiFastaProtein(queryVal);
    const targetResult = validateMultiFastaProtein(targetVal);
    if (!queryResult.valid || !targetResult.valid) return null;
    const product = queryResult.sequenceCount * targetResult.sequenceCount;
    return product >= max ? { maxProduct: { actual: product, max } } : null;
  };
}

/** The marginal cost only gets cheap in a large batch; smaller ones belong in Single Prediction. */
function minProductValidator(min: number): ValidatorFn {
  return (group: AbstractControl): ValidationErrors | null => {
    const queryVal = group.get("queryFasta")?.value ?? "";
    const targetVal = group.get("targetFasta")?.value ?? "";
    const queryResult = validateMultiFastaProtein(queryVal);
    const targetResult = validateMultiFastaProtein(targetVal);
    if (!queryResult.valid || !targetResult.valid) return null;
    const product = queryResult.sequenceCount * targetResult.sequenceCount;
    return product < min ? { minProduct: { actual: product, min } } : null;
  };
}

function uniqueSequencesValidator(
  group: AbstractControl
): ValidationErrors | null {
  const queryVal = group.get("queryFasta")?.value ?? "";
  const targetVal = group.get("targetFasta")?.value ?? "";
  if (
    !validateMultiFastaProtein(queryVal).valid ||
    !validateMultiFastaProtein(targetVal).valid
  ) {
    return null;
  }
  const result = validateUniqueHeadersAcrossInputs(queryVal, targetVal);
  return result.valid ? null : { duplicateSequences: result.errorMessage };
}

interface ToolChip extends ToolOption {
  id: "boltz" | "colabfold";
}

@Component({
  selector: "app-interaction-screening",
  imports: [
    CommonModule,
    ReactiveFormsModule,
    ToolSelectionComponent,
    WorkflowFormComponent,
    WorkflowLayoutComponent,
    InteractionScreeningAboutComponent,
    InteractionScreeningExampleOutputComponent,
    InteractionScreeningPapersComponent,
    StepContentComponent,
    CreditSummaryComponent,
    WorkflowPreviewModalComponent,
    TooltipComponent,
  ],
  host: {
    class: "block w-full interaction-screening-bg",
  },
  templateUrl: "./interaction-screening.html",
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: "./interaction-screening.scss",
})
export default class InteractionScreeningComponent extends WorkflowPageBase {
  // FASTA upload service
  private fastaUploadService = inject(FastaUploadService);
  // Dataset upload service
  private datasetUploadService = inject(DatasetUploadService);
  // Form
  private fb = inject(NonNullableFormBuilder);

  protected readonly workflowCategory = "interaction-screening" as const;
  protected override readonly minimumQuantity = MIN_SEQUENCE_PRODUCT;

  readonly form = this.fb.group(
    {
      jobName: ["", JOB_NAME_VALIDATORS],
      queryFasta: ["", multiFastaValidator],
      targetFasta: ["", multiFastaValidator],
      selectedTool: new FormControl<ToolChip["id"] | null>(
        null,
        Validators.required
      ),
    },
    {
      validators: [
        maxProductValidator(MAX_SEQUENCE_PRODUCT),
        maxPairLengthValidator(MAX_PAIR_AA_LENGTH),
        minProductValidator(MIN_SEQUENCE_PRODUCT),
        uniqueSequencesValidator,
      ],
    }
  );
  private formStatus = toSignal(
    this.form.statusChanges.pipe(startWith(this.form.status)),
    { requireSync: true }
  );
  private formValue: Signal<{
    jobName: string;
    queryFasta: string;
    targetFasta: string;
    selectedTool: ToolChip["id"] | null;
  }> = toSignal(
    this.form.valueChanges.pipe(
      startWith(null),
      map(() => this.form.getRawValue())
    ),
    { initialValue: this.form.getRawValue() }
  );

  /**
   * Credit cost of the run: sum of costs for each combination of query:target.
   */
  readonly creditCost = computed<number | null>(() => {
    const tool = this.formValue().selectedTool;
    if (!tool) return null;
    const multipliers = this.toolSizeMultipliers()[tool];
    if (!multipliers) return null;
    const val = this.formValue();
    const query = validateMultiFastaProtein(val?.queryFasta ?? "");
    const target = validateMultiFastaProtein(val?.targetFasta ?? "");
    if (!query.valid || !target.valid) return null;
    let totalCost = 0;
    for (const queryLength of query.sequenceLengths) {
      for (const targetLength of target.sequenceLengths) {
        const combined = queryLength + targetLength;
        const cost = multipliers.find(
          (band) => band.minLength <= combined && combined <= band.maxLength
        )?.multiplier;
        if (cost === undefined) return null;
        totalCost += cost;
      }
    }
    return totalCost;
  });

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

  // ─── Sections ────────────────────────────────────────────────────────────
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
          this.form.controls.jobName.valid &&
          this.form.controls.queryFasta.valid &&
          this.form.controls.targetFasta.valid &&
          !this.form.errors?.["maxProduct"] &&
          !this.form.errors?.["minProduct"] &&
          !this.form.errors?.["maxPairLength"] &&
          !this.form.errors?.["duplicateSequences"]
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
    const queryResult = validateMultiFastaProtein(val?.queryFasta ?? "");
    const targetResult = validateMultiFastaProtein(val?.targetFasta ?? "");
    return [
      {
        label: "Job Name",
        value: val?.jobName ?? "",
        fieldName: "job_id",
      },
      {
        label: "Query Sequences",
        value: queryResult.valid
          ? `${queryResult.sequenceCount} sequence${
              queryResult.sequenceCount !== 1 ? "s" : ""
            }`
          : "",
        fieldName: "query_sequences",
      },
      {
        label: "Target Sequences",
        value: targetResult.valid
          ? `${targetResult.sequenceCount} sequence${
              targetResult.sequenceCount !== 1 ? "s" : ""
            }`
          : "",
        fieldName: "target_sequences",
      },
    ];
  });

  // Form validation summary for FormStatusComponent
  getFormValidationSummary(): {
    valid: boolean;
    errorCount: number;
    rowCount: number;
  } {
    const productError = !!this.form.errors?.["maxProduct"];
    const minProductError = !!this.form.errors?.["minProduct"];
    const pairLengthError = !!this.form.errors?.["maxPairLength"];
    const errorCount =
      (this.form.controls.selectedTool.valid ? 0 : 1) +
      (this.form.controls.jobName.valid ? 0 : 1) +
      (this.form.controls.queryFasta.valid ? 0 : 1) +
      (this.form.controls.targetFasta.valid ? 0 : 1) +
      (productError ? 1 : 0) +
      (minProductError ? 1 : 0) +
      (pairLengthError ? 1 : 0);
    return { valid: this.isFormValid(), errorCount, rowCount: 3 };
  }

  // ─── Field error helpers ──────────────────────────────────────────────────

  hasJobNameError(): boolean {
    const ctrl = this.form.controls.jobName;
    return ctrl.touched && ctrl.invalid;
  }

  getJobNameError(): string {
    return jobNameErrorMessage(this.form.controls.jobName.errors);
  }

  hasQueryError(): boolean {
    const ctrl = this.form.controls.queryFasta;
    return ctrl.touched && ctrl.invalid;
  }

  getQueryError(): string {
    return this.form.controls.queryFasta.errors?.["fasta"] ?? "";
  }

  hasTargetError(): boolean {
    const ctrl = this.form.controls.targetFasta;
    return ctrl.touched && ctrl.invalid;
  }

  getTargetError(): string {
    return this.form.controls.targetFasta.errors?.["fasta"] ?? "";
  }

  hasProductError(): boolean {
    return !!this.form.errors?.["maxProduct"];
  }

  getProductError(): string {
    const err = this.form.errors?.["maxProduct"];
    if (!err) return "";
    return `Too many sequence combinations: ${
      err.actual
    } pairs (query × target). The maximum is ${err.max - 1}`;
  }

  hasMinProductError(): boolean {
    return !!this.form.errors?.["minProduct"];
  }

  getMinProductError(): string {
    const err = this.form.errors?.["minProduct"];
    if (!err) return "";
    return `Minimum ${err.min} interactions at once. Please use the Single Prediction workflow for individual predictions.`;
  }

  hasPairLengthError(): boolean {
    return !!this.form.errors?.["maxPairLength"];
  }

  getPairLengthError(): string {
    const err = this.form.errors?.["maxPairLength"];
    if (!err) return "";
    return `Query "${err.query}" and target "${err.target}" have ${err.actual} amino acids combined. Each query and target pair must not exceed ${err.max} amino acids.`;
  }

  hasDuplicateSequencesError(): boolean {
    return !!this.form.errors?.["duplicateSequences"];
  }

  getDuplicateSequencesError(): string {
    return this.form.errors?.["duplicateSequences"] ?? "";
  }

  protected validateAll(): void {
    this.form.markAllAsTouched();
  }

  constructor() {
    super();
    if (this.reusedSettings?.workflow === this.workflowCategory) {
      this.form.patchValue(this.reusedSettings);
    }
  }

  // ─── Submission ───────────────────────────────────────────────────────────

  private buildFastaText(fasta: string): string {
    return parseMultiFasta(fasta)
      .map((e) => `>${e.id}\n${e.sequence}`)
      .join("\n");
  }

  private uploadGroupFasta(
    jobName: string,
    group: "query" | "target",
    text: string
  ) {
    const file = new File([text], `${jobName}_${group}.fasta`, {
      type: "text/plain",
    });
    return this.fastaUploadService.uploadFastaFile({
      file,
      folder: this.workflowInputDir,
    });
  }

  protected performSubmit(): void {
    const raw = this.form.getRawValue();
    const jobName = raw.jobName;
    const tool = raw.selectedTool;
    if (!tool) return;
    const queryFasta = this.buildFastaText(raw.queryFasta);
    const targetFasta = this.buildFastaText(raw.targetFasta);
    const combinedFasta = `${queryFasta}\n${targetFasta}`;

    this.workflowSubmission.isSubmitting.set(true);

    let queryFastaS3Uri = "";
    let targetFastaS3Uri = "";

    forkJoin({
      query: this.uploadGroupFasta(jobName, "query", queryFasta),
      target: this.uploadGroupFasta(jobName, "target", targetFasta),
    })
      .pipe(
        switchMap(({ query, target }) => {
          queryFastaS3Uri = query.s3Uri;
          targetFastaS3Uri = target.s3Uri;
          return this.datasetUploadService.uploadInteractionScreeningDataset({
            runId: jobName,
            queryFastaS3Uri,
            targetFastaS3Uri,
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
          const payload: InteractionScreeningPayload = {
            tool,
            runName: jobName,
            workflow: "interaction-screening",
            sample_id: jobName,
            queryFastaS3Uri,
            targetFastaS3Uri,
            fastaContent: combinedFasta,
            queryFasta: raw.queryFasta,
            targetFasta: raw.targetFasta,
          };
          this.workflowSubmission.submitWorkflowWithDataset(
            payload,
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
