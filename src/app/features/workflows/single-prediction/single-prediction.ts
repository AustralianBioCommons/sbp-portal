import { switchMap, map, startWith } from "rxjs";
import { CommonModule } from "@angular/common";
import {
  CdkDragDrop,
  DragDropModule,
  moveItemInArray,
} from "@angular/cdk/drag-drop";
import {
  Component,
  computed,
  inject,
  Signal,
  signal,
  ChangeDetectionStrategy,
} from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import {
  FormControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from "@angular/forms";
import { NgIconComponent, provideIcons } from "@ng-icons/core";
import { bootstrapGripVertical } from "@ng-icons/bootstrap-icons";
import { heroTrash } from "@ng-icons/heroicons/outline";
import {
  JOB_NAME_VALIDATORS,
  jobNameErrorMessage,
} from "../shared/job-name.validators";
import { ButtonComponent } from "../../../components/button/button.component";
import { CreditSummaryComponent } from "../components/credit-summary/credit-summary.component";
import { WorkflowPreviewModalComponent } from "../components/workflow-preview-modal/workflow-preview-modal.component";
import {
  ListboxSelectComponent,
  ListboxSelectOption,
} from "../components/listbox-select/listbox-select.component";
import { SinglePredictionAboutComponent } from "./components/single-prediction-about/single-prediction-about.component";
import { SinglePredictionExampleOutputComponent } from "./components/single-prediction-example-output/single-prediction-example-output.component";
import { SinglePredictionPapersComponent } from "./components/single-prediction-papers/single-prediction-papers.component";
import { StepContentComponent } from "../components/step-content/step-content.component";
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
import { DatasetUploadService } from "../services/dataset-upload.service";
import { FastaUploadService } from "../services/fasta-upload.service";
import { getErrorMessage } from "../../../core/utils/error.utils";
import {
  CCD_COMPOUNDS,
  isValidSmiles,
  lookupCcdCompound,
  normalizeSequencePaste,
  validateDnaSequence,
  validateProteinSequence,
  validateRnaSequence,
} from "../shared/fasta.utils";
import {
  SinglePredictionPayload,
  EntityRow as SubmittedEntity,
  SinglePredictionToolSettingsPayload,
  WorkflowTool,
} from "../shared/workflow.interfaces";
import { parsePositiveInteger } from "../shared/number-input.utils";
import { WorkflowPageBase } from "../shared/workflow-page-base";
import { TooltipComponent } from "../../../components/tooltip/tooltip.component";

type MoleculeType = SubmittedEntity["moleculeType"];
type SinglePredictionTool = Extract<
  WorkflowTool,
  "colabfold" | "alphafold2" | "boltz"
>;

interface ToolChip extends ToolOption {
  id: SinglePredictionTool;
}

interface EntityRow {
  id: number;
  sequence: string;
  copyNumber: string;
  moleculeType: MoleculeType;
  touched: {
    sequence: boolean;
    copyNumber: boolean;
    moleculeType: boolean;
  };
}

interface EntityRowErrors {
  sequence?: string;
  copyNumber?: string;
  tool?: string;
}

interface ToolSettingErrors {
  colabfoldNumRecycles?: string;
}

/** Minimum distance (in residues) between ruler labels so multi-digit labels don't overlap. */
const SEQUENCE_RULER_MIN_LABEL_GAP = 3;

interface SequenceCell {
  char: string;
  label: string;
}

/** Maximum number of entities (copies included) Proteinfold can run. */
const MAX_TOTAL_ENTITIES = 52;

/** Fixed prediction size counted for every ligand copy (SMILES or CCD). */
const LIGAND_FIXED_SIZE = 30;

/** Total prediction size limits (exclusive upper bound) per tool. */
const PREDICTION_SIZE_LIMIT_DEFAULT = 4000;
const PREDICTION_SIZE_LIMIT_ALPHAFOLD2 = 1000;
const PREDICTION_SIZE_LIMIT_BOLTZ_POTENTIALS = 2000;

const MAX_COLABFOLD_NUM_RECYCLES = 10;

/** ColabFold recycle count used until the user changes it. */
const DEFAULT_COLABFOLD_NUM_RECYCLES = 3;

@Component({
  selector: "app-single-prediction",
  imports: [
    CommonModule,
    DragDropModule,
    ReactiveFormsModule,
    ButtonComponent,
    ToolSelectionComponent,
    ListboxSelectComponent,
    WorkflowFormComponent,
    WorkflowLayoutComponent,
    SinglePredictionAboutComponent,
    SinglePredictionExampleOutputComponent,
    SinglePredictionPapersComponent,
    StepContentComponent,
    NgIconComponent,
    CreditSummaryComponent,
    WorkflowPreviewModalComponent,
    TooltipComponent,
  ],
  providers: [provideIcons({ bootstrapGripVertical, heroTrash })],
  host: {
    class: "block w-full single-prediction-bg",
  },
  templateUrl: "./single-prediction.html",
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: "./single-prediction.scss",
})
export default class SinglePredictionComponent extends WorkflowPageBase {
  private datasetUploadService = inject(DatasetUploadService);
  private fastaUploadService = inject(FastaUploadService);

  protected readonly workflowCategory = "single-prediction" as const;

  private readonly fb = inject(NonNullableFormBuilder);
  readonly form = this.fb.group({
    jobName: ["", JOB_NAME_VALIDATORS],
    selectedTool: new FormControl<SinglePredictionTool | null>(
      null,
      Validators.required
    ),
  });
  private readonly formStatus = toSignal(
    this.form.statusChanges.pipe(startWith(this.form.status)),
    { requireSync: true }
  );
  private readonly formValue: Signal<{
    jobName: string;
    selectedTool: SinglePredictionTool | null;
  }> = toSignal(
    this.form.valueChanges.pipe(
      startWith(null),
      map(() => this.form.getRawValue())
    ),
    { initialValue: this.form.getRawValue() }
  );
  readonly jobName = toSignal(
    this.form.controls.jobName.valueChanges.pipe(
      startWith(this.form.controls.jobName.value)
    ),
    { initialValue: this.form.controls.jobName.value }
  );

  /** Credit cost of the run: tool multiplier × 1 (a single prediction). */
  readonly creditCost = computed<number | null>(() => {
    const tool = this.formValue().selectedTool;
    if (!tool) return null;
    const multiplier = this.toolMultipliers()[tool];
    return multiplier == null ? null : multiplier;
  });

  readonly ccdOptions: ListboxSelectOption[] = Object.entries(
    CCD_COMPOUNDS
  ).map(([code, name]) => ({ value: code, label: `${code} - ${name}` }));

  private nextRowId = 1;
  ccdLookupState = signal<Record<number, "idle" | "valid" | "invalid">>({});
  ccdLookupNames = signal<Record<number, string>>({}); // compound name resolved from the local CCD dictionary via lookupCcdCompound()
  ccdLookupErrors = signal<Record<number, string>>({}); // validation error message produced by the local CCD dictionary lookup
  private preparedFastaContent = signal<string | null>(null);
  private preparedFastaUrl = signal<string | null>(null);
  private preparedSamplesheetS3Key = signal<string | null>(null);
  private preparedSamplesheetId = signal<string | null>(null);
  private get samplesheetId(): string {
    return this.jobName().trim();
  }

  readonly tools: ToolChip[] = [
    { id: "colabfold", label: "ColabFold" },
    { id: "alphafold2", label: "AlphaFold2" },
    { id: "boltz", label: "Boltz" },
  ];
  isToolAvailable = signal(true);
  selectedToolLabel: Signal<string> = computed(() =>
    getToolLabel(this.tools, this.formValue().selectedTool)
  );

  readonly moleculeTypes: { value: MoleculeType; label: string }[] = [
    { value: "protein", label: "Protein" },
    { value: "rna", label: "RNA" },
    { value: "dna", label: "DNA" },
    { value: "ligand", label: "Ligand (SMILES)" },
    { value: "ccd", label: "Ligand (CCD)" },
  ];
  readonly moleculeTypeOptions: ListboxSelectOption[] = this.moleculeTypes.map(
    (item) => ({ value: item.value, label: item.label })
  );

  entityRows = signal<EntityRow[]>([this.createEntityRow()]);
  stepOneTouched = signal(false);
  stepTwoTouched = signal(false);

  hasJobNameError(): boolean {
    const ctrl = this.form.controls.jobName;
    return ctrl.touched && ctrl.invalid;
  }

  getJobNameError(): string {
    return jobNameErrorMessage(this.form.controls.jobName.errors);
  }

  private readonly randomSeed: number;
  alphafold2FullDbs = signal(false);
  colabfoldNumRecycles = signal(String(DEFAULT_COLABFOLD_NUM_RECYCLES));
  boltzUsePotentials = signal(false);
  colabfoldNumRecyclesTouched = signal(false);

  constructor() {
    super();
    const settings = this.reusedSettings;
    if (settings?.workflow !== this.workflowCategory) {
      this.randomSeed = Math.floor(Math.random() * 90000000) + 10000000;
      return;
    }

    this.randomSeed = settings.random_seed;
    this.form.patchValue(settings);
    this.entityRows.set(
      settings.entities.map(({ sequence, moleculeType, copyNumber }) => {
        const row = this.createEntityRow();
        if (moleculeType === "ccd") this.triggerCcdLookup(row.id, sequence);
        return {
          ...row,
          sequence,
          moleculeType,
          copyNumber: String(copyNumber),
        };
      })
    );
    switch (settings.selectedTool) {
      case "alphafold2":
        this.alphafold2FullDbs.set(settings.alphafold2_full_dbs);
        break;
      case "boltz":
        this.boltzUsePotentials.set(settings.boltz_use_potentials);
        break;
      case "colabfold":
        this.colabfoldNumRecycles.set(String(settings.colabfold_num_recycles));
        break;
    }
  }

  // Single-page form sections (rendered + tracked by app-workflow-form)
  readonly sections: WorkflowSection[] = [
    { id: "select-tool", label: "Select a Tool", mobileLabel: "Tool" },
    { id: "input-config", label: "Input Configuration", mobileLabel: "Input" },
    { id: "tool-settings", label: "Tool Settings", mobileLabel: "Settings" },
    { id: "review", label: "Review & Submit", mobileLabel: "Review" },
  ];

  readonly entityValidationResults = computed(() =>
    this.entityRows().map((row) => this.validateEntityRow(row))
  );
  readonly toolSettingErrors = computed(() => this.validateToolSettings());

  /** Total number of entities to predict, counting copies. */
  readonly totalEntityCount = computed(() =>
    this.entityRows().reduce(
      (sum, row) => sum + this.getParsedCopyNumber(row.copyNumber),
      0
    )
  );

  /** Combined prediction size (residues + fixed ligand size), counting copies. */
  readonly totalPredictionSize = computed(() =>
    this.entityRows().reduce(
      (sum, row) => sum + this.getEntityPredictionSize(row),
      0
    )
  );

  /** Upper limit on the total prediction size for the selected tool. */
  readonly predictionSizeLimit = computed<number | null>(() => {
    const tool = this.formValue().selectedTool;
    if (!tool) return null;
    if (tool === "boltz" && this.boltzUsePotentials()) {
      return PREDICTION_SIZE_LIMIT_BOLTZ_POTENTIALS;
    }
    if (tool === "alphafold2") {
      return PREDICTION_SIZE_LIMIT_ALPHAFOLD2;
    }
    return PREDICTION_SIZE_LIMIT_DEFAULT;
  });

  readonly hasProteinInput = computed(() =>
    this.entityRows().some((row) => row.moleculeType === "protein")
  );

  /** Form validation errors. */
  readonly inputSummaryErrors = computed<string[]>(() => {
    const errors: string[] = [];

    const totalEntities = this.totalEntityCount();
    if (totalEntities > MAX_TOTAL_ENTITIES) {
      errors.push(
        `Too many entities: ${totalEntities} including copies. The maximum allowed is ${MAX_TOTAL_ENTITIES}.`
      );
    }

    if (!this.hasProteinInput()) {
      errors.push(
        "At least one entity must be a protein. This workflow cannot run without a protein input."
      );
    }

    const limit = this.predictionSizeLimit();
    const size = this.totalPredictionSize();
    if (limit !== null && size >= limit) {
      errors.push(
        `Total prediction size (${size}) must be less than ${limit} for ${this.selectedToolLabel()}. Reduce sequence length or the number of copies.`
      );
    }

    return errors;
  });
  readonly isStep1Valid = computed(() => {
    this.jobName();
    return (
      this.form.controls.jobName.valid &&
      this.entityRows().length > 0 &&
      this.entityValidationResults().every(
        (errors) => !errors.sequence && !errors.copyNumber && !errors.tool
      ) &&
      this.inputSummaryErrors().length === 0
    );
  });
  readonly isStep2Valid = computed(
    () => Object.keys(this.toolSettingErrors()).length === 0
  );
  readonly isFormValid = computed(
    () =>
      this.formStatus() === "VALID" &&
      this.isStep1Valid() &&
      this.isStep2Valid() &&
      this.isToolAvailable()
  );

  /** Per-section validity — drives the progress-bar colours. */
  isSectionValid = (id: string): boolean => {
    switch (id) {
      case "select-tool":
        return this.form.controls.selectedTool.valid && this.isToolAvailable();
      case "input-config":
        return this.isStep1Valid();
      case "tool-settings":
        return this.isStep2Valid();
      case "review":
        return this.isFormValid();
      default:
        return true;
    }
  };

  readonly formSummary = computed(() => [
    { label: "Job Name", value: this.jobName().trim(), fieldName: "job_id" },
  ]);

  readonly entitySummary = computed(() =>
    this.entityRows().map((row, index) => ({
      type: `${this.getMoleculeTypeLabel(
        row.moleculeType
      )} x${this.getParsedCopyNumber(row.copyNumber)}`,
      name: this.getEntityName(index),
      sequence: this.getNormalizedSequence(row),
    }))
  );

  private getEntityName(index: number): string {
    return `seq${index + 1}`;
  }

  readonly generatedFastaContent = computed(() => {
    if (!this.isStep1Valid()) {
      return "";
    }

    const fastaRecords: string[] = [];

    this.entityRows().forEach((row, index) => {
      const copies = this.getParsedCopyNumber(row.copyNumber);
      const sequence = this.getNormalizedSequence(row);
      const name = this.getEntityName(index);
      const type = this.getFastaMoleculeType(row.moleculeType);

      for (let copyIndex = 0; copyIndex < copies; copyIndex += 1) {
        const headerId = copies > 1 ? `${name}_${copyIndex + 1}` : name;
        fastaRecords.push(`>${headerId}|${type}\n${sequence}`);
      }
    });

    return fastaRecords.join("\n");
  });

  addEntityRow(): void {
    this.entityRows.update((rows) => [...rows, this.createEntityRow()]);
  }

  dropEntityRow(event: CdkDragDrop<EntityRow[]>): void {
    if (event.previousIndex === event.currentIndex) {
      return;
    }

    this.entityRows.update((rows) => {
      const nextRows = [...rows];
      moveItemInArray(nextRows, event.previousIndex, event.currentIndex);
      return nextRows;
    });
  }

  removeEntityRow(id: number): void {
    this.entityRows.update((rows) => {
      if (rows.length === 1) {
        return rows;
      }
      return rows.filter((row) => row.id !== id);
    });
    this.ccdLookupState.update((s) => {
      const next = { ...s };
      delete next[id];
      return next;
    });
    this.ccdLookupNames.update((s) => {
      const next = { ...s };
      delete next[id];
      return next;
    });
    this.ccdLookupErrors.update((s) => {
      const next = { ...s };
      delete next[id];
      return next;
    });
  }

  updateRowSequence(id: number, value: string): void {
    const row = this.entityRows().find((r) => r.id === id);
    const sequence =
      row && row.moleculeType !== "ccd" && row.moleculeType !== "ligand"
        ? normalizeSequencePaste(value)
        : value;
    this.patchRow(id, { sequence });
    if (row?.moleculeType === "ccd") {
      this.triggerCcdLookup(id, sequence);
    }
  }

  updateRowCopyNumber(id: number, value: string): void {
    this.patchRow(id, { copyNumber: value });
  }

  updateRowMoleculeType(id: number, value: string): void {
    this.patchRow(id, { moleculeType: value as MoleculeType });
    if (value === "ccd") {
      const row = this.entityRows().find((r) => r.id === id);
      if (row?.sequence) {
        this.triggerCcdLookup(id, row.sequence);
      }
    } else {
      // Clear CCD state when switching away from ccd type
      this.ccdLookupState.update((s) => {
        const next = { ...s };
        delete next[id];
        return next;
      });
      this.ccdLookupNames.update((s) => {
        const next = { ...s };
        delete next[id];
        return next;
      });
      this.ccdLookupErrors.update((s) => {
        const next = { ...s };
        delete next[id];
        return next;
      });
    }
  }

  touchRowField(id: number, field: keyof EntityRow["touched"]): void {
    this.entityRows.update((rows) =>
      rows.map((row) =>
        row.id === id
          ? { ...row, touched: { ...row.touched, [field]: true } }
          : row
      )
    );
  }

  getRowErrors(index: number): EntityRowErrors {
    return this.entityValidationResults()[index] ?? {};
  }

  shouldShowRowFieldError(
    row: EntityRow,
    field: keyof EntityRow["touched"]
  ): boolean {
    if (field === "sequence" && row.sequence.trim().length > 0) {
      return true;
    }
    return this.stepOneTouched() || row.touched[field];
  }

  shouldShowRowToolError(row: EntityRow): boolean {
    return (
      this.stepOneTouched() ||
      row.touched.sequence ||
      row.touched.copyNumber ||
      row.touched.moleculeType
    );
  }

  getToolSettingsSummaryItems(): {
    label: string;
    value: string;
    fieldName: string;
  }[] {
    switch (this.formValue().selectedTool) {
      case "alphafold2":
        return [
          {
            label: "alphafold2_full_dbs",
            value: this.alphafold2FullDbs() ? "true" : "false",
            fieldName: "alphafold2_full_dbs",
          },
        ];
      case "colabfold":
        return [
          {
            label: "colabfold_num_recycles",
            value: this.colabfoldNumRecycles(),
            fieldName: "colabfold_num_recycles",
          },
        ];
      case "boltz":
        return [
          {
            label: "boltz_use_potentials",
            value: this.boltzUsePotentials() ? "true" : "false",
            fieldName: "boltz_use_potentials",
          },
        ];
    }

    return [];
  }

  getFormValidationSummary(): {
    valid: boolean;
    errorCount: number;
    rowCount: number;
  } {
    const entityErrorCount = this.entityValidationResults().reduce(
      (count, rowErrors) =>
        count +
        Object.values(rowErrors).filter((value) => Boolean(value)).length,
      0
    );
    const toolErrorCount = Object.values(this.toolSettingErrors()).filter(
      (value) => Boolean(value)
    ).length;

    return {
      valid: this.isFormValid(),
      errorCount: entityErrorCount + toolErrorCount,
      rowCount: this.entityRows().length,
    };
  }

  updateColabfoldNumRecycles(value: string): void {
    this.colabfoldNumRecycles.set(value);
  }

  setColabfoldNumRecyclesTouched(): void {
    this.colabfoldNumRecyclesTouched.set(true);
  }

  protected override guardSubmission(): boolean {
    if (!this.isToolAvailable()) {
      this.showError(
        "Tools are currently not available. Submission is disabled."
      );
      return false;
    }
    return true;
  }

  protected validateAll(): void {
    this.touchAllEntityRows();
    this.touchToolSettings();
  }

  protected performSubmit(): void {
    const tool = this.form.getRawValue().selectedTool;
    if (!tool) return;

    this.workflowSubmission.isSubmitting.set(true);

    this.prepareSinglePredictionInput((fastaUrl, s3InputKey) => {
      this.submitPreparedWorkflow(s3InputKey, fastaUrl, tool);
    });
  }

  getMoleculeTypeLabel(type: MoleculeType): string {
    return (
      this.moleculeTypes.find((item) => item.value === type)?.label ?? type
    );
  }

  /** Maps an entity's molecule type to the FASTA header type tag (e.g. `>name|protein`). */
  private getFastaMoleculeType(type: MoleculeType): string {
    return type === "ligand" ? "smiles" : type;
  }

  private createEntityRow(): EntityRow {
    const id = this.nextRowId++;
    return {
      id,
      sequence: "",
      copyNumber: "1",
      moleculeType: "protein",
      touched: {
        sequence: false,
        copyNumber: false,
        moleculeType: false,
      },
    };
  }

  private patchRow(id: number, patch: Partial<EntityRow>): void {
    this.entityRows.update((rows) =>
      rows.map((row) => (row.id === id ? { ...row, ...patch } : row))
    );
  }

  private triggerCcdLookup(id: number, code: string): void {
    if (!code.trim()) {
      this.ccdLookupState.update((s) => ({ ...s, [id]: "idle" }));
      this.ccdLookupNames.update((s) => {
        const next = { ...s };
        delete next[id];
        return next;
      });
      this.ccdLookupErrors.update((s) => {
        const next = { ...s };
        delete next[id];
        return next;
      });
      return;
    }

    const result = lookupCcdCompound(code);
    this.ccdLookupState.update((s) => ({
      ...s,
      [id]: result.valid ? "valid" : "invalid",
    }));
    if (result.valid && result.name) {
      this.ccdLookupNames.update((s) => ({ ...s, [id]: result.name! }));
      this.ccdLookupErrors.update((s) => {
        const next = { ...s };
        delete next[id];
        return next;
      });
    } else if (!result.valid && result.errorMessage) {
      const errorMessage = result.errorMessage;
      this.ccdLookupErrors.update((s) => ({
        ...s,
        [id]: errorMessage,
      }));
      this.ccdLookupNames.update((s) => {
        const next = { ...s };
        delete next[id];
        return next;
      });
    }
  }

  private touchAllEntityRows(): void {
    this.stepOneTouched.set(true);
    this.form.markAllAsTouched();
    this.entityRows.update((rows) =>
      rows.map((row) => ({
        ...row,
        touched: {
          sequence: true,
          copyNumber: true,
          moleculeType: true,
        },
      }))
    );
  }

  private touchToolSettings(): void {
    this.stepTwoTouched.set(true);
    this.colabfoldNumRecyclesTouched.set(true);
  }

  private validateEntityRow(row: EntityRow): EntityRowErrors {
    const errors: EntityRowErrors = {};

    const normalizedSequence = this.getNormalizedSequence(row);

    if (!normalizedSequence) {
      errors.sequence = "Sequence is required";
    } else {
      const sequenceValidation = this.validateSequenceByMoleculeType(
        normalizedSequence,
        row.moleculeType
      );
      if (!sequenceValidation.valid) {
        errors.sequence = sequenceValidation.errorMessage;
      } else if (row.moleculeType === "ccd") {
        const lookupState = this.ccdLookupState()[row.id];
        if (lookupState === "invalid") {
          errors.sequence =
            this.ccdLookupErrors()[row.id] ?? "CCD code is invalid";
        }
      }
    }

    if (parsePositiveInteger(row.copyNumber) === null) {
      errors.copyNumber =
        "Copy number must be a whole number greater than or equal to 1";
    }

    const tool = this.formValue().selectedTool;
    if (
      (tool === "colabfold" || tool === "alphafold2") &&
      row.moleculeType !== "protein"
    ) {
      errors.tool = `${this.selectedToolLabel()} tool only accepts protein input`;
    }

    return errors;
  }

  private validateToolSettings(): ToolSettingErrors {
    const errors: ToolSettingErrors = {};

    const recycles = parsePositiveInteger(this.colabfoldNumRecycles());
    if (
      this.formValue().selectedTool === "colabfold" &&
      (recycles === null || recycles > MAX_COLABFOLD_NUM_RECYCLES)
    ) {
      errors.colabfoldNumRecycles = `Should be an integer between 1-${MAX_COLABFOLD_NUM_RECYCLES}. Default value is ${DEFAULT_COLABFOLD_NUM_RECYCLES}.`;
    }

    return errors;
  }

  private buildToolSettingsPayload(
    tool: SinglePredictionTool
  ): SinglePredictionToolSettingsPayload {
    const random_seed = this.randomSeed;

    switch (tool) {
      case "alphafold2":
        return {
          random_seed,
          alphafold2_full_dbs: this.alphafold2FullDbs(),
        };
      case "colabfold":
        return {
          random_seed,
          colabfold_num_recycles:
            parsePositiveInteger(this.colabfoldNumRecycles()) ??
            DEFAULT_COLABFOLD_NUM_RECYCLES,
        };
      case "boltz":
        return {
          random_seed,
          boltz_use_potentials: this.boltzUsePotentials(),
        };
    }

    return {};
  }

  /**
   * 1-based position labels for the sequence ruler overlay: every 10th character
   * and the last one. SMILES (ligand) is excluded. The last label is dropped when
   * it sits too close to the preceding 10th label, or the two would overlap
   * (e.g. "460" and "461").
   */
  getSequenceCells(
    sequence: string,
    moleculeType: MoleculeType
  ): SequenceCell[] {
    const showLabels = moleculeType !== "ligand";
    const length = sequence.length;
    const showLastLabel =
      length < 10 || length % 10 >= SEQUENCE_RULER_MIN_LABEL_GAP;
    return Array.from(sequence, (char, index) => {
      const position = index + 1;
      const isLabelled =
        position % 10 === 0 || (position === length && showLastLabel);
      const label = showLabels && isLabelled ? String(position) : "";
      return { char, label };
    });
  }

  /** Keeps the decorative position-ruler layer scrolled in sync with the real textarea beneath it. */
  syncSequenceOverlayScroll(event: Event): void {
    const textarea = event.target as HTMLTextAreaElement;
    const overlay = textarea.previousElementSibling as HTMLElement | null;
    if (overlay) {
      overlay.scrollTop = textarea.scrollTop;
    }
  }

  getNormalizedSequence(row: EntityRow): string {
    if (row.moleculeType === "ligand") {
      return row.sequence.trim();
    }
    if (row.moleculeType === "ccd") {
      return row.sequence.trim().toUpperCase();
    }

    return row.sequence.replace(/\s+/g, "").toUpperCase();
  }

  private getParsedCopyNumber(value: string): number {
    return parsePositiveInteger(value) ?? 1;
  }

  /**
   * Prediction size an entity contributes, counting copies. Protein, RNA and DNA
   * count one per residue; SMILES and CCD ligands use a fixed size per copy.
   */
  private getEntityPredictionSize(row: EntityRow): number {
    const copies = this.getParsedCopyNumber(row.copyNumber);
    if (row.moleculeType === "ligand" || row.moleculeType === "ccd") {
      return LIGAND_FIXED_SIZE * copies;
    }
    return this.getNormalizedSequence(row).length * copies;
  }

  private prepareSinglePredictionInput(
    onPrepared: (fastaUrl: string, s3InputKey: string) => void
  ): void {
    const fastaContent = this.generatedFastaContent();
    const samplesheetId = this.samplesheetId;
    const cachedS3InputKey = this.preparedSamplesheetS3Key();
    const cachedFastaUrl = this.preparedFastaUrl();
    if (
      cachedS3InputKey &&
      cachedFastaUrl &&
      this.preparedFastaContent() === fastaContent &&
      this.preparedSamplesheetId() === samplesheetId
    ) {
      onPrepared(cachedFastaUrl, cachedS3InputKey);
      return;
    }

    const fastaFile = new File([fastaContent], `${samplesheetId}.fasta`, {
      type: "text/plain",
    });

    this.fastaUploadService
      .uploadFastaFile({
        file: fastaFile,
        folder: this.workflowInputDir,
      })
      .pipe(
        switchMap((response) => {
          if (!response.s3Uri) {
            throw new Error(
              "FASTA upload succeeded but no S3 URI was returned."
            );
          }
          return this.datasetUploadService
            .uploadDataset({
              formData: { id: samplesheetId, fasta: response.s3Uri },
            })
            .pipe(
              map((datasetResponse) => ({
                fastaUrl: response.s3Uri,
                datasetResponse,
              }))
            );
        })
      )
      .subscribe({
        next: ({ fastaUrl, datasetResponse }) => {
          const s3InputKey = datasetResponse.s3Key;
          if (!s3InputKey) {
            this.workflowSubmission.isSubmitting.set(false);
            this.showError(
              "Dataset upload succeeded but no S3 key was returned."
            );
            return;
          }
          this.preparedFastaContent.set(fastaContent);
          this.preparedFastaUrl.set(fastaUrl);
          this.preparedSamplesheetS3Key.set(s3InputKey);
          this.preparedSamplesheetId.set(samplesheetId);
          onPrepared(fastaUrl, s3InputKey);
        },
        error: (error: unknown) => {
          this.workflowSubmission.isSubmitting.set(false);
          this.showError(getErrorMessage(error));
        },
      });
  }

  private submitPreparedWorkflow(
    s3InputKey: string,
    fastaUrl: string,
    tool: SinglePredictionTool
  ): void {
    this.workflowSubmission.submitWorkflowWithDataset(
      {
        ...this.buildWorkflowPayload(tool),
        fastaFileUrl: fastaUrl,
        sample_id: this.samplesheetId,
      },
      s3InputKey,
      (error) => {
        this.workflowSubmission.isSubmitting.set(false);
        this.showError(
          `Workflow launch failed: ${error.message || "Unknown error"}`
        );
      }
    );
  }

  private buildWorkflowPayload(
    tool: SinglePredictionTool
  ): Omit<SinglePredictionPayload, "fastaFileUrl" | "sample_id"> {
    return {
      workflow: "single-prediction",
      tool,
      runName: this.jobName().trim(),
      entities: this.entityRows().map((row, index) => ({
        id: this.getEntityName(index),
        moleculeType: row.moleculeType,
        copyNumber: this.getParsedCopyNumber(row.copyNumber),
        sequence: this.getNormalizedSequence(row),
      })),
      fastaContent: this.generatedFastaContent(),
      ...this.buildToolSettingsPayload(tool),
    };
  }

  private validateSequenceByMoleculeType(
    value: string,
    moleculeType: MoleculeType
  ): { valid: boolean; errorMessage?: string } {
    switch (moleculeType) {
      case "protein":
        return validateProteinSequence(value);
      case "dna":
        return validateDnaSequence(value);
      case "rna":
        return validateRnaSequence(value);
      case "ligand":
        return isValidSmiles(value)
          ? { valid: true }
          : {
              valid: false,
              errorMessage: "Ligand sequence must be a valid SMILES string",
            };
      case "ccd":
        return { valid: true };
    }

    return {
      valid: false,
      errorMessage: "Sequence format is invalid",
    };
  }
}
