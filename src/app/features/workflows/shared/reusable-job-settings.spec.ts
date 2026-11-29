import { readReusableJobSettings } from "./reusable-job-settings";

describe("readReusableJobSettings", () => {
  const single = {
    workflow: "single-prediction",
    runName: "example",
    entities: [{ sequence: "ACD", moleculeType: "protein", copyNumber: 1 }],
    random_seed: 0,
  };

  it("preserves false tool options and the original recycle count", () => {
    for (const fields of [
      { tool: "alphafold2", alphafold2_full_dbs: false },
      { tool: "colabfold", colabfold_num_recycles: 2 },
      { tool: "boltz", boltz_use_potentials: false },
    ]) {
      const { tool, ...options } = fields;
      expect(readReusableJobSettings({ ...single, ...fields })).toEqual(
        jasmine.objectContaining<Record<string, unknown>>({
          selectedTool: tool,
          random_seed: 0,
          ...options,
        })
      );
    }
  });

  it("rejects incomplete settings instead of opening a partially filled form", () => {
    const base = { runName: "example", tool: "boltz" };
    for (const settings of [
      null,
      { ...base, workflow: "unknown" },
      { ...base, workflow: "bulk-prediction", fastaS3Uri: "files/input" },
      { ...base, workflow: "interaction-screening", queryFasta: ">q\nACD" },
      { ...base, workflow: "de-novo-design", starting_pdb: "files/input" },
      { ...single, tool: "boltz" },
      { ...single, tool: "boltz", boltz_use_potentials: true, entities: [] },
      { ...single, tool: "colabfold", colabfold_num_recycles: "2" },
    ]) {
      expect(readReusableJobSettings(settings)).toBeNull();
    }
  });

  it("rejects a saved range the current form cannot display", () => {
    expect(
      readReusableJobSettings({
        workflow: "de-novo-design",
        tool: "rfdiffusion",
        runName: "older-job",
        _pdbFilename: "input.pdb",
        _pdbContent: "HEADER    TEST\nEND\n",
        target_hotspot_residues: "A5",
        min_length: 60,
        max_length: 90,
        max_trajectories: 3,
      })
    ).toBeNull();
  });
});
