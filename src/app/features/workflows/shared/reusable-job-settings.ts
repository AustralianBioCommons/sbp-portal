import { z } from "zod";
import { DE_NOVO_LENGTH_RANGE } from "./workflow.interfaces";

const nonBlankText = z.string().regex(/\S/);
const predictionTool = z.enum(["boltz", "colabfold"]);

const entity = z.object({
  sequence: nonBlankText,
  moleculeType: z.enum(["protein", "rna", "dna", "ligand", "ccd"]),
  copyNumber: z.int().positive(),
});

const singlePrediction = z.object({
  workflow: z.literal("single-prediction"),
  jobName: nonBlankText,
  entities: z.array(entity).min(1),
  random_seed: z.int(),
});

const reusableJobSettings = z.discriminatedUnion("workflow", [
  z.discriminatedUnion("selectedTool", [
    singlePrediction.extend({
      selectedTool: z.literal("alphafold2"),
      alphafold2_full_dbs: z.boolean(),
    }),
    singlePrediction.extend({
      selectedTool: z.literal("colabfold"),
      colabfold_num_recycles: z.int(),
    }),
    singlePrediction.extend({
      selectedTool: z.literal("boltz"),
      boltz_use_potentials: z.boolean(),
    }),
  ]),
  z.object({
    workflow: z.literal("bulk-prediction"),
    jobName: nonBlankText,
    selectedTool: predictionTool,
    fasta: nonBlankText,
  }),
  z.object({
    workflow: z.literal("interaction-screening"),
    jobName: nonBlankText,
    selectedTool: predictionTool,
    queryFasta: nonBlankText,
    targetFasta: nonBlankText,
  }),
  z
    .object({
      workflow: z.literal("de-novo-design"),
      jobName: nonBlankText,
      selectedTool: z.enum(["bindcraft", "rfdiffusion"]),
      pdbFilename: z.string().regex(/\.pdb$/i),
      pdbContent: nonBlankText,
      target_hotspot_residues: nonBlankText,
      min_length: z.int().min(DE_NOVO_LENGTH_RANGE.min),
      max_length: z.int().max(DE_NOVO_LENGTH_RANGE.max),
      max_trajectories: z.int().positive(),
    })
    .refine(({ min_length, max_length }) => min_length < max_length),
]);

export type ReusableJobSettings = z.infer<typeof reusableJobSettings>;

export function readReusableJobSettings(
  params: Record<string, unknown> | null
): ReusableJobSettings | null {
  if (!params) return null;
  const result = reusableJobSettings.safeParse({
    ...params,
    jobName: params.runName,
    selectedTool: params.tool,
    fasta: params.fastaContent,
    pdbFilename: params._pdbFilename,
    pdbContent: params._pdbContent,
  });
  return result.success ? result.data : null;
}
