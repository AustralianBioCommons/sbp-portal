import type { StructureFormat } from "../../../jobs/shared/prediction-results.utils";

export const BINDER_COLOR = "#ea8b0b";
export const TARGET_COLOR = "#0284c7";

export interface StructureSource {
  content: string;
  format: StructureFormat;
  /** Label shown in the Mol* state tree. */
  label: string;
}
