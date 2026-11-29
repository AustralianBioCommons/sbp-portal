import {
  DE_NOVO_LENGTH_RANGE,
  type EntityRow,
  type ReusableJobSettings,
} from "./workflow.interfaces";

function hasText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function isEntity(value: unknown): value is Omit<EntityRow, "id"> {
  return (
    typeof value === "object" &&
    value !== null &&
    "sequence" in value &&
    hasText(value.sequence) &&
    "copyNumber" in value &&
    isInteger(value.copyNumber) &&
    value.copyNumber > 0 &&
    "moleculeType" in value &&
    (value.moleculeType === "protein" ||
      value.moleculeType === "rna" ||
      value.moleculeType === "dna" ||
      value.moleculeType === "ligand" ||
      value.moleculeType === "ccd")
  );
}

/** Read only editable values from the existing job Settings response. */
export function readReusableJobSettings(
  params: Record<string, unknown> | null
): ReusableJobSettings | null {
  if (!params) return null;
  const { workflow, tool: selectedTool, runName: jobName } = params;
  if (!hasText(jobName)) return null;

  switch (workflow) {
    case "single-prediction": {
      const {
        entities,
        random_seed,
        alphafold2_full_dbs,
        colabfold_num_recycles,
        boltz_use_potentials,
      } = params;
      if (
        !Array.isArray(entities) ||
        !entities.length ||
        !entities.every(isEntity) ||
        !isInteger(random_seed)
      ) {
        return null;
      }
      const common = { jobName, entities, random_seed };
      if (
        selectedTool === "alphafold2" &&
        typeof alphafold2_full_dbs === "boolean"
      ) {
        return { workflow, selectedTool, ...common, alphafold2_full_dbs };
      }
      if (selectedTool === "colabfold" && isInteger(colabfold_num_recycles)) {
        return { workflow, selectedTool, ...common, colabfold_num_recycles };
      }
      if (
        selectedTool === "boltz" &&
        typeof boltz_use_potentials === "boolean"
      ) {
        return { workflow, selectedTool, ...common, boltz_use_potentials };
      }
      return null;
    }
    case "bulk-prediction": {
      const fasta = params.fastaContent;
      if (
        (selectedTool === "boltz" || selectedTool === "colabfold") &&
        hasText(fasta)
      ) {
        return { workflow, selectedTool, jobName, fasta };
      }
      return null;
    }
    case "interaction-screening": {
      const { queryFasta, targetFasta } = params;
      if (
        (selectedTool === "boltz" || selectedTool === "colabfold") &&
        hasText(queryFasta) &&
        hasText(targetFasta)
      ) {
        return { workflow, selectedTool, jobName, queryFasta, targetFasta };
      }
      return null;
    }
    case "de-novo-design": {
      const {
        _pdbFilename: pdbFilename,
        _pdbContent: pdbContent,
        target_hotspot_residues,
        min_length,
        max_length,
        max_trajectories,
      } = params;
      if (
        (selectedTool === "bindcraft" || selectedTool === "rfdiffusion") &&
        hasText(pdbFilename) &&
        pdbFilename.toLowerCase().endsWith(".pdb") &&
        hasText(pdbContent) &&
        hasText(target_hotspot_residues) &&
        isInteger(min_length) &&
        isInteger(max_length) &&
        min_length >= DE_NOVO_LENGTH_RANGE.min &&
        min_length < max_length &&
        max_length <= DE_NOVO_LENGTH_RANGE.max &&
        isInteger(max_trajectories) &&
        max_trajectories > 0
      ) {
        return {
          workflow,
          selectedTool,
          jobName,
          pdbFilename,
          pdbContent,
          target_hotspot_residues,
          min_length,
          max_length,
          max_trajectories,
        };
      }
      return null;
    }
    default:
      return null;
  }
}
