export type WorkflowName =
  | "single-prediction"
  | "de-novo-design"
  | "interaction-screening"
  | "bulk-prediction";
export type WorkflowTool =
  "alphafold2" | "bindcraft" | "boltz" | "colabfold" | "rfdiffusion";

/**
 * Workflow form data
 */
export interface WorkflowLaunchForm {
  workflow: WorkflowName;
  tool: WorkflowTool;
  configProfiles?: string[];
  runName?: string;
}

/**
 * Workflow launch payload
 */
export interface WorkflowLaunchPayload {
  launch: WorkflowLaunchForm;
  s3InputKey: string;
  formData: WorkflowFormData;
}

/**
 * Workflow launch response
 */
export interface WorkflowLaunchResponse {
  message: string;
  runId: string;
  status: string;
  submitTime: string;
}

/**
 * Workflow run information
 */
export interface RunInfo {
  runId: string;
  runName: string;
  status: "SUBMITTED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELLED";
  workflowId: string;
  submitTime: string;
  startTime?: string;
  completeTime?: string;
}

export interface EntityRow {
  id: string;
  moleculeType: "protein" | "rna" | "dna" | "ligand" | "ccd";
  copyNumber: number;
  sequence: string;
}

export interface DefaultWorkflowPayload {
  workflow: WorkflowName;
  tool: WorkflowTool;
  runName: string;
  configProfiles?: string[];
  sample_id: string;
}

export interface InteractionScreeningPayload extends DefaultWorkflowPayload {
  queryFastaS3Uri: string;
  targetFastaS3Uri: string;
  /** Original editable inputs. */
  queryFasta?: string;
  targetFasta?: string;
  /** Both FASTAs combined (query then target), read by the results report. */
  fastaContent?: string;
}

export interface BulkPredictionPayload extends DefaultWorkflowPayload {
  fastaS3Uri: string;
  /** Combined FASTA text, already in memory from the fasta textarea — sent
   *  alongside fastaS3Uri purely so the results page can show it inline
   *  instead of only a download link. */
  fastaContent?: string;
}

export interface SinglePredictionPayload extends DefaultWorkflowPayload {
  entities: EntityRow[];
  fastaContent: string;
  fastaFileUrl: string;
  random_seed?: number;
  alphafold2_full_dbs?: boolean;
  colabfold_num_recycles?: number;
  boltz_use_potentials?: boolean;
}

export type SinglePredictionToolSettingsPayload = Partial<
  Pick<
    SinglePredictionPayload,
    | "random_seed"
    | "alphafold2_full_dbs"
    | "colabfold_num_recycles"
    | "boltz_use_potentials"
  >
>;

export const DE_NOVO_LENGTH_RANGE = { min: 65, max: 150 } as const;

export type ReusableJobSettings = { jobName: string } & (
  | ({
      workflow: "single-prediction";
      selectedTool: "alphafold2" | "boltz" | "colabfold";
      entities: Omit<EntityRow, "id">[];
    } & SinglePredictionToolSettingsPayload)
  | {
      workflow: "bulk-prediction";
      selectedTool: "boltz" | "colabfold";
      fasta: string;
    }
  | {
      workflow: "interaction-screening";
      selectedTool: "boltz" | "colabfold";
      queryFasta: string;
      targetFasta: string;
    }
  | {
      workflow: "de-novo-design";
      selectedTool: "bindcraft" | "rfdiffusion";
      pdbFilename: string;
      pdbContent: string;
      target_hotspot_residues: string;
      min_length: number;
      max_length: number;
      max_trajectories: number;
    }
);

// de novo design payload includes fields that are loaded from the schema dynamically,
// can't be specified fully
export interface DeNovoDesignPayload
  extends DefaultWorkflowPayload, Record<string, unknown> {
  id: string;
  binder_name: string;
}

export type WorkflowFormData =
  | SinglePredictionPayload
  | DeNovoDesignPayload
  | InteractionScreeningPayload
  | BulkPredictionPayload;

/**
 * List runs response
 */
export interface ListRunsResponse {
  runs: RunInfo[];
  totalCount: number;
  page: number;
  pageSize: number;
}

/**
 * Workflow logs response
 */
export interface LaunchLogs {
  runId: string;
  logs: string;
  lastUpdated: string;
}

/**
 * Workflow details response
 */
export interface LaunchDetails {
  runId: string;
  runName: string;
  status: string;
  workflowId: string;
  pipeline: string;
  revision?: string;
  configProfiles?: string[];
  workDir?: string;
  computeEnv?: string;
  submitTime: string;
  startTime?: string;
  completeTime?: string;
  duration?: string;
  exitStatus?: number;
  errorMessage?: string;
  params?: Record<string, unknown>;
}

/**
 * Cancel workflow response
 */
export interface CancelWorkflowResponse {
  message: string;
  runId: string;
  status: string;
}
