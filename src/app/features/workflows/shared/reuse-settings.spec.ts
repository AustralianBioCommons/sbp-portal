import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { signal, Type } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { provideRouter, Router } from "@angular/router";
import { RouterTestingHarness } from "@angular/router/testing";
import { of } from "rxjs";
import { AuthService } from "../../../core/services/auth.service";
import BulkPredictionComponent from "../bulk-prediction/bulk-prediction";
import DeNovoDesignComponent from "../de-novo-design/de-novo-design";
import InteractionScreeningComponent from "../interaction-screening/interaction-screening";
import { WorkflowSubmissionService } from "../services/workflow-submission.service";
import SinglePredictionComponent from "../single-prediction/single-prediction";
import { readReusableJobSettings } from "./reusable-job-settings";

describe("reusing settings in a workflow form", () => {
  let harness: RouterTestingHarness;
  let submit: jasmine.Spy;

  beforeEach(async () => {
    submit = jasmine.createSpy("submitWorkflowWithDataset");
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { isAuthenticated$: of(false) } },
        {
          provide: WorkflowSubmissionService,
          useValue: {
            isSubmitting: signal(false),
            submitWorkflowWithDataset: submit,
          },
        },
      ],
    });
    for (const component of [
      BulkPredictionComponent,
      DeNovoDesignComponent,
      InteractionScreeningComponent,
      SinglePredictionComponent,
    ]) {
      TestBed.overrideComponent(component, {
        set: { template: "", templateUrl: undefined, imports: [] },
      });
    }
    harness = await RouterTestingHarness.create();
  });

  async function open<T>(
    page: Type<T>,
    params: Record<string, unknown>
  ): Promise<T> {
    const settings = readReusableJobSettings(params);
    if (!settings) throw new Error("Expected reusable job settings");
    const router = TestBed.inject(Router);
    router.resetConfig([{ path: settings.workflow, component: page }]);
    await router.navigate([settings.workflow], { info: settings });
    harness.detectChanges();
    expect(submit).not.toHaveBeenCalled();
    return harness.routeDebugElement!.injector.get(page);
  }

  it("restores single-prediction entities, copy numbers and tool settings", async () => {
    const page = await open(SinglePredictionComponent, {
      workflow: "single-prediction",
      tool: "boltz",
      runName: "original",
      entities: [
        { sequence: "ACD", moleculeType: "protein", copyNumber: 2 },
        { sequence: "ATP", moleculeType: "ccd", copyNumber: 1 },
      ],
      boltz_use_potentials: true,
      random_seed: 0,
    });
    expect(page.selectedToolLabel()).toBe("Boltz");
    expect(page.jobName()).toBe("original");
    expect(page.boltzUsePotentials()).toBeTrue();
    const [protein, ligand] = page.entityRows();
    expect(protein.copyNumber).toBe("2");
    expect(page.ccdLookupState()[ligand.id]).toBe("valid");
    page.updateRowSequence(protein.id, "EFG");
    expect(page.generatedFastaContent()).toContain(">seq1_2|protein\nEFG");
    expect(page.generatedFastaContent()).toContain(">seq2|ccd\nATP");
    page.onContinueToPreview();
    expect(page.showPreview()).toBeTrue();
    expect(submit).not.toHaveBeenCalled();
    page.onPreviewConfirmed();
    const http = TestBed.inject(HttpTestingController);
    http
      .expectOne((req) => req.url.endsWith("/fasta/upload"))
      .flush({
        s3Uri: "s3://bucket/new.fasta",
      });
    http
      .expectOne((req) => req.url.endsWith("/datasets/upload"))
      .flush({
        s3Key: "new.csv",
      });
    expect(submit).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({
        random_seed: 0,
        boltz_use_potentials: true,
        fastaContent: page.generatedFastaContent(),
      }),
      "new.csv",
      jasmine.any(Function)
    );
  });

  it("restores bulk input as editable FASTA with normal validation", async () => {
    const fasta = Array.from({ length: 10 }, (_, i) => `>s${i}\nACD`).join(
      "\n"
    );
    const form = { selectedTool: "colabfold", jobName: "bulk", fasta } as const;
    const page = await open(BulkPredictionComponent, {
      workflow: "bulk-prediction",
      tool: form.selectedTool,
      runName: form.jobName,
      fastaContent: fasta,
    });
    expect(page.form.getRawValue()).toEqual(form);
    expect(page.isFormValid()).toBeTrue();
    page.form.controls.fasta.setValue("");
    expect(page.isFormValid()).toBeFalse();
  });

  it("restores query and target inputs to their own screening fields", async () => {
    const queryFasta = ">query\nACD";
    const targetFasta = Array.from(
      { length: 10 },
      (_, i) => `>target${i}\nEFG`
    ).join("\n");
    const form = {
      selectedTool: "boltz",
      jobName: "screen",
      queryFasta,
      targetFasta,
    } as const;
    const page = await open(InteractionScreeningComponent, {
      workflow: "interaction-screening",
      tool: form.selectedTool,
      runName: form.jobName,
      queryFasta,
      targetFasta,
    });
    expect(page.form.getRawValue()).toEqual(form);
    expect(page.isFormValid()).toBeTrue();
    page.form.controls.targetFasta.setValue(">target\nEFG");
    expect(page.form.hasError("minProduct")).toBeTrue();
  });

  it("restores the design structure and submits edits only after confirmation", async () => {
    const settings = {
      workflow: "de-novo-design",
      tool: "rfdiffusion",
      runName: "design",
      _pdbFilename: "target.pdb",
      _pdbContent: "HEADER    TEST\nEND\n",
      target_hotspot_residues: "A5,A9",
      min_length: 65,
      max_length: 90,
      max_trajectories: 3,
    } as const;
    const page = await open(DeNovoDesignComponent, settings);
    expect(page.localPdbFile()?.name).toBe(settings._pdbFilename);
    expect(await page.localPdbFile()?.text()).toBe(settings._pdbContent);
    expect(page.programmaticViewerSelection()).toBe("A5,A9");
    page.onStructureResiduesDetected(new Map([["A", new Set([5])]]));
    expect(page.isFormValid()).toBeFalse();
    expect(page.getFieldError("target_hotspot_residues")).toContain(
      "not found"
    );
    page.onStructureResiduesDetected(new Map([["A", new Set([5, 9])]]));
    expect(page.isFormValid()).toBeTrue();
    expect(page.numberOfDesigns()).toBe(3);
    expect(page.minLength()).toBe(settings.min_length);
    expect(page.maxLength()).toBe(settings.max_length);
    page.onLengthRangeChange({ min: 70, max: 90 });
    expect(page.form.getRawValue()).toEqual({
      jobName: "design",
      selectedTool: "rfdiffusion",
    });
    page.form.controls.jobName.setValue("edited");
    page.onNumberOfDesignsChange(2);
    page.onContinueToPreview();
    expect(page.showPreview()).toBeTrue();
    expect(submit).not.toHaveBeenCalled();
    const launched = new Promise<void>((resolve) =>
      submit.and.callFake(() => resolve())
    );
    page.onPreviewConfirmed();
    const upload = TestBed.inject(HttpTestingController).expectOne((req) =>
      req.url.endsWith("/pdb/upload")
    );
    const uploadedFile: File = upload.request.body.get("file");
    expect(uploadedFile.name).toBe(settings._pdbFilename);
    expect(await uploadedFile.text()).toBe(settings._pdbContent);
    const newFileUri = "s3://bucket/new-target.pdb";
    upload.flush({ success: true, s3Uri: newFileUri });
    await launched;
    expect(submit).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({
        runName: "edited",
        starting_pdb: newFileUri,
        target_hotspot_residues: "A5,A9",
        min_length: 70,
        max_length: 90,
        max_trajectories: 2,
      }),
      newFileUri,
      jasmine.any(Function)
    );
  });
});
