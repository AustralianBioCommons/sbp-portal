import type { WorkflowCreditConfig } from "../../../../core/services/credits.service";

export const PREDICTION_TOOL_SIZE_MULTIPLIERS: WorkflowCreditConfig["toolSizeMultipliers"] =
  {
    boltz: [
      { minLength: 1, maxLength: 1000, multiplier: 1 },
      { minLength: 1001, maxLength: 2000, multiplier: 3 },
      { minLength: 2001, maxLength: 3000, multiplier: 5 },
      { minLength: 3001, maxLength: 4000, multiplier: 9 },
    ],
    colabfold: [
      { minLength: 1, maxLength: 1000, multiplier: 3 },
      { minLength: 1001, maxLength: 2000, multiplier: 10 },
      { minLength: 2001, maxLength: 3000, multiplier: 20 },
      { minLength: 3001, maxLength: 4000, multiplier: 50 },
    ],
  };
