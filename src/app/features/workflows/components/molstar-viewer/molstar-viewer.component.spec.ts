import { TestBed } from "@angular/core/testing";
import type { Viewer } from "molstar/lib/apps/viewer/app";
import { Subject } from "rxjs";
import { parsePDB } from "molstar/lib/mol-io/reader/pdb/parser";
import { trajectoryFromPDB } from "molstar/lib/mol-model-formats/structure/pdb";
import { Structure, StructureElement } from "molstar/lib/mol-model/structure";
import {
  ButtonsType,
  ModifiersKeys,
} from "molstar/lib/mol-util/input/input-observer";
import type { InteractivityManager } from "molstar/lib/mol-plugin-state/manager/interactivity";
import type { ResidueRef } from "../../../jobs/shared/prediction-results.utils";
import { Vec3 } from "molstar/lib/mol-math/linear-algebra";
import { Color } from "molstar/lib/mol-util/color";
import type { PluginUIContext } from "molstar/lib/mol-plugin-ui/context";
import type { StructureComponentManager } from "molstar/lib/mol-plugin-state/manager/structure/component";

import {
  MolstarViewerComponent,
  defaultCameraSnapshot,
} from "./molstar-viewer.component";

interface Token {
  protein: boolean;
  name: string;
  polymer: boolean;
  atoms: string[];
}

type MolstarViewerStatics = {
  toOrderedTokens: (chains: Map<string, Map<number, Token>>) => ResidueRef[];
};

const statics = () => MolstarViewerComponent as unknown as MolstarViewerStatics;

/** A polymer chain: one entry per residue, no atoms. */
const polymer = (...seqs: number[]): Map<number, Token> =>
  new Map(
    seqs.map((seq) => [
      seq,
      { polymer: true, protein: true, name: "VAL", atoms: [] },
    ])
  );

describe("MolstarViewerComponent report picking", () => {
  it("indexes protein, DNA and ligands, skips water, and picks by author residue", async () => {
    const pdb = [
      "ATOM      1  CA  ALA A   8      11.000  12.000  13.000  1.00 80.00           C",
      "ATOM      2  P    DA B   1      15.000  12.000  13.000  1.00 80.00           P",
      "HETATM    3 ZN    ZN C   1      18.000  12.000  13.000  1.00 80.00          ZN",
      "HETATM    4  O   HOH D   1      19.000  12.000  13.000  1.00 80.00           O",
      "END",
    ].join("\n");
    const parsed = await parsePDB(pdb).run();
    if (parsed.isError) throw new Error(parsed.message);
    const model = (await trajectoryFromPDB(parsed.result).run()).representative;
    const structure = Structure.ofModel(model);
    const fixture = TestBed.createComponent(MolstarViewerComponent);
    fixture.componentRef.setInput("isolateSelection", true);
    fixture.componentRef.setInput("enablePicking", false);
    const residues = jasmine.createSpy("residueIndexDetected");
    const pick = jasmine.createSpy("residuePicked");
    fixture.componentInstance.residueIndexDetected.subscribe(residues);
    fixture.componentInstance.residuePicked.subscribe(pick);
    fixture.detectChanges();

    const clicks = new Subject<InteractivityManager.ClickEvent>();
    const internals = fixture.componentInstance as unknown as {
      viewer: Viewer;
      hookSelection(): void;
      emitStructureInfo(): void;
    };
    internals.viewer = {
      dispose: () => undefined,
      plugin: {
        clear: () => Promise.resolve(),
        behaviors: { interaction: { click: clicks } },
        managers: {
          structure: {
            hierarchy: {
              current: { structures: [{ cell: { obj: { data: structure } } }] },
            },
          },
        },
      },
    } as unknown as Viewer;
    fixture.componentInstance.status.set("loaded");
    internals.hookSelection();
    internals.emitStructureInfo();

    expect(residues).toHaveBeenCalledOnceWith([
      { chain: "A", seq: 8, code: "A", name: "ALA", protein: true },
      { chain: "B", seq: 1, code: "A", name: "DA", protein: false },
      {
        chain: "C",
        seq: 1,
        code: "ZN",
        name: "ZN",
        protein: false,
        atom: "ZN",
      },
    ]);
    clicks.next({
      current: {
        loci: StructureElement.Loci.firstElement(
          StructureElement.Loci.all(structure)
        ),
      },
      button: ButtonsType.Flag.Primary,
      buttons: ButtonsType.create(ButtonsType.Flag.Primary),
      modifiers: ModifiersKeys.create({ shift: true }),
    });
    expect(pick).toHaveBeenCalledOnceWith({ token: "A8", shift: true });
  });
});

describe("MolstarViewerComponent structure loading", () => {
  it("names the project link when Mol* replaces it in the viewport", async () => {
    const fixture = TestBed.createComponent(MolstarViewerComponent);
    fixture.detectChanges();
    const viewport = document.createElement("div");
    viewport.className = "msp-viewport";
    document
      .getElementById(fixture.componentInstance.containerId)!
      .append(viewport);
    const logo = document.createElement("a");
    logo.className = "msp-logo";
    viewport.append(logo);
    (
      fixture.componentInstance as unknown as { labelViewportLogo(): void }
    ).labelViewportLogo();
    expect(logo.getAttribute("aria-label")).toBe("Mol* project");
    const replacement = logo.cloneNode() as HTMLAnchorElement;
    replacement.removeAttribute("aria-label");
    logo.replaceWith(replacement);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(replacement.getAttribute("aria-label")).toBe("Mol* project");
  });
});

describe("MolstarViewerComponent coloring", () => {
  it("finishes an active repaint before clearing and skips obsolete queued requests", async () => {
    await TestBed.configureTestingModule({
      imports: [MolstarViewerComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(MolstarViewerComponent);
    const component = fixture.componentInstance as unknown as {
      applyExternalSelection(tokens: string): Promise<void>;
      applySelection(tokens: string): Promise<void>;
    };
    let finishFirst!: () => void;
    const firstPaint = new Promise<void>((resolve) => {
      finishFirst = resolve;
    });
    const paint = spyOn(component, "applySelection").and.callFake((tokens) =>
      tokens === "A1" ? firstPaint : Promise.resolve()
    );
    fixture.detectChanges();

    const first = component.applyExternalSelection("A1");
    await Promise.resolve();
    const obsolete = component.applyExternalSelection("A2");
    const clear = component.applyExternalSelection("");
    expect(paint.calls.allArgs()).toEqual([["A1"]]);

    finishFirst();
    await Promise.all([first, obsolete, clear]);
    expect(paint.calls.allArgs()).toEqual([["A1"], [""]]);

    const abandoned = component.applyExternalSelection("A3");
    fixture.destroy();
    await abandoned;
    expect(paint.calls.allArgs()).toEqual([["A1"], [""]]);
  });

  it("updates every loaded component in place and applies a pending theme after loading", async () => {
    await TestBed.configureTestingModule({
      imports: [MolstarViewerComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(MolstarViewerComponent);
    const component = fixture.componentInstance;
    const components = [{}, {}, {}];
    const updateTheme = jasmine.createSpy("updateTheme").and.resolveTo();
    const plugin = {
      managers: {
        structure: {
          hierarchy: {
            current: {
              structures: [
                { components: components.slice(0, 2) },
                { components: components.slice(2) },
              ],
            },
          },
          component: { updateRepresentationsTheme: updateTheme },
        },
      },
    };
    spyOnProperty(
      component as unknown as { readonly plugin: PluginUIContext },
      "plugin",
      "get"
    ).and.returnValue(plugin as unknown as PluginUIContext);
    const reselect = spyOn(
      component as unknown as {
        applyExternalSelection(tokens: string): Promise<void>;
      },
      "applyExternalSelection"
    ).and.resolveTo();
    fixture.componentRef.setInput("isolateSelection", true);
    fixture.componentRef.setInput("selectionRequest", { tokens: "A1" });
    fixture.detectChanges();

    fixture.componentRef.setInput("colorTheme", "plddt");
    component.status.set("loading");
    fixture.detectChanges();
    expect(updateTheme).not.toHaveBeenCalled();

    fixture.componentRef.setInput("colorTheme", "chain-id");
    fixture.detectChanges();
    expect(updateTheme).not.toHaveBeenCalled();

    component.status.set("loaded");
    fixture.detectChanges();
    await fixture.whenStable();
    expect(updateTheme).toHaveBeenCalledOnceWith(
      components,
      jasmine.any(Function)
    );
    const themeFor = updateTheme.calls.mostRecent().args[1] as (
      component: unknown,
      representation: {
        cell: { transform: { params: { type: { name: string } } } };
      }
    ) => StructureComponentManager.UpdateThemeParams<
      "chain-id" | "element-symbol",
      never
    >;
    const theme = (name: string) =>
      themeFor({}, { cell: { transform: { params: { type: { name } } } } });
    const cartoon = theme("cartoon");
    const params = cartoon.colorParams;
    const palette = params && "palette" in params ? params.palette : undefined;
    expect(cartoon.color).toBe("chain-id");
    expect(
      palette?.name === "colors" ? palette.params.list.colors[0] : undefined
    ).toEqual(Color(0x44af8f));
    expect(theme("ball-and-stick")).toEqual({
      color: "element-symbol",
      colorParams: jasmine.objectContaining({
        lightness: 0,
        carbonColor: { name: "chain-id", params },
      }),
    });
    expect(reselect).not.toHaveBeenCalled();

    fixture.componentRef.setInput("colorTheme", "plddt");
    fixture.detectChanges();
    await fixture.whenStable();
    expect(updateTheme.calls.mostRecent().args).toEqual([
      components,
      { color: "plddt-confidence" },
    ]);
    expect(reselect).not.toHaveBeenCalled();
    expect(component.status()).toBe("loaded");
  });
});

describe("MolstarViewerComponent.toOrderedTokens", () => {
  it("preserves structure chain order and sorts each chain by residue number", () => {
    const chains = new Map([
      ["B", polymer(11, 10)],
      ["A", polymer(2, 1, 3)],
    ]);

    expect(statics().toOrderedTokens(chains)).toEqual([
      { chain: "B", seq: 10, code: "V", name: "VAL", protein: true },
      { chain: "B", seq: 11, code: "V", name: "VAL", protein: true },
      { chain: "A", seq: 1, code: "V", name: "VAL", protein: true },
      { chain: "A", seq: 2, code: "V", name: "VAL", protein: true },
      { chain: "A", seq: 3, code: "V", name: "VAL", protein: true },
    ]);
  });

  it("handles a single chain with non-contiguous numbering", () => {
    expect(
      statics().toOrderedTokens(new Map([["A", polymer(5, 9, 7)]]))
    ).toEqual([
      { chain: "A", seq: 5, code: "V", name: "VAL", protein: true },
      { chain: "A", seq: 7, code: "V", name: "VAL", protein: true },
      { chain: "A", seq: 9, code: "V", name: "VAL", protein: true },
    ]);
  });

  it("expands a ligand into one token per atom, in file order", () => {
    const chains = new Map([
      ["A", polymer(1)],
      [
        "B",
        new Map([
          [
            1,
            {
              polymer: false,
              name: "HEM",
              protein: false,
              atoms: ["PA", "O1A", "O2A"],
            },
          ],
        ]),
      ],
    ]);

    expect(statics().toOrderedTokens(chains)).toEqual([
      { chain: "A", seq: 1, code: "V", name: "VAL", protein: true },
      {
        chain: "B",
        seq: 1,
        code: "HEM",
        name: "HEM",
        protein: false,
        atom: "PA",
      },
      {
        chain: "B",
        seq: 1,
        code: "HEM",
        name: "HEM",
        protein: false,
        atom: "O1A",
      },
      {
        chain: "B",
        seq: 1,
        code: "HEM",
        name: "HEM",
        protein: false,
        atom: "O2A",
      },
    ]);
  });

  it("keeps ligand chains in their structure order between polymers", () => {
    const chains = new Map([
      ["E", polymer(1)],
      [
        "C",
        new Map([
          [
            1,
            {
              polymer: false,
              name: "HEM",
              protein: false,
              atoms: ["C7", "C8"],
            },
          ],
        ]),
      ],
      ["A", polymer(1)],
    ]);

    expect(
      statics()
        .toOrderedTokens(chains)
        .map((token) => token.chain)
    ).toEqual(["E", "C", "C", "A"]);
  });

  it("returns an empty list for an empty map", () => {
    expect(statics().toOrderedTokens(new Map())).toEqual([]);
  });
});

describe("defaultCameraSnapshot", () => {
  const targetDistance = (radius: number) => radius * 4;

  const sphere = { center: Vec3.create(3, 1, -2), radius: 5 };

  it("looks down -Z with +Y up, whichever way the camera was pointing", () => {
    const snapshot = defaultCameraSnapshot(sphere, targetDistance);
    const direction = Vec3.sub(Vec3(), snapshot.target, snapshot.position);
    Vec3.normalize(direction, direction);

    expect([...direction]).toEqual([0, 0, -1]);
    expect([...snapshot.up]).toEqual([0, 1, 0]);
  });

  it("centres on the structure and backs off far enough to frame it", () => {
    const snapshot = defaultCameraSnapshot(sphere, targetDistance);

    expect([...snapshot.target]).toEqual([3, 1, -2]);
    expect([...snapshot.position]).toEqual([3, 1, -2 + 20]);
    expect(snapshot.radius).toBe(5);
  });

  it("keeps a degenerate sphere off the camera's own position", () => {
    const snapshot = defaultCameraSnapshot(
      { center: Vec3.create(0, 0, 0), radius: 0 },
      targetDistance
    );

    expect(snapshot.radius).toBe(0.01);
    expect(snapshot.position[2]).toBeGreaterThan(0);
  });

  it("copies the centre rather than aliasing the scene's own vector", () => {
    const center = Vec3.create(1, 2, 3);
    const snapshot = defaultCameraSnapshot(
      { center, radius: 1 },
      targetDistance
    );
    Vec3.set(center, 9, 9, 9);

    expect([...snapshot.target]).toEqual([1, 2, 3]);
  });
});

/** Called directly: feeding Mol* a bad file would boot a WebGL context. */
describe("MolstarViewerComponent load failures", () => {
  type Failable = { fail: (err: unknown, fallback: string) => void };

  const create = async () => {
    await TestBed.configureTestingModule({
      imports: [MolstarViewerComponent],
    }).compileComponents();

    const fixture = TestBed.createComponent(MolstarViewerComponent);
    return { fixture, component: fixture.componentInstance };
  };

  it("reports a render failure to the caller", async () => {
    const { component } = await create();
    const errors: string[] = [];
    component.loadError.subscribe((message) => errors.push(message));

    (component as unknown as Failable).fail(
      new Error("Invalid CIF: unexpected token"),
      "Could not render the structure."
    );

    expect(errors).toEqual(["Invalid CIF: unexpected token"]);
    expect(component.status()).toBe("error");
    expect(component.errorMessage()).toBe("Invalid CIF: unexpected token");
  });

  it("falls back to a readable message for a non-Error throw", async () => {
    const { component } = await create();
    const errors: string[] = [];
    component.loadError.subscribe((message) => errors.push(message));

    (component as unknown as Failable).fail(
      "boom",
      "Could not render the structure."
    );

    expect(errors).toEqual(["Could not render the structure."]);
    expect(component.errorMessage()).toBe("Could not render the structure.");
  });
});

describe("MolstarViewerComponent keyboard upload", () => {
  it("shows focus on the visible drop zone", async () => {
    await TestBed.configureTestingModule({
      imports: [MolstarViewerComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(MolstarViewerComponent);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    const input =
      element.querySelector<HTMLInputElement>('input[type="file"]')!;
    const label = input.closest("label")!;
    label.style.transition = "none";

    input.focus();

    expect(document.activeElement).toBe(input);
    expect(getComputedStyle(label).outlineStyle).toBe("solid");
    expect(getComputedStyle(label).outlineWidth).toBe("2px");
    expect(getComputedStyle(label).outlineOffset).toBe("-2px");
  });
});

describe("MolstarViewerComponent drag and drop", () => {
  const create = async () => {
    await TestBed.configureTestingModule({
      imports: [MolstarViewerComponent],
    }).compileComponents();

    const fixture = TestBed.createComponent(MolstarViewerComponent);
    return fixture.componentInstance;
  };

  const dragEvent = (files: File[] = []) => {
    const event = {
      preventDefault: jasmine.createSpy("preventDefault"),
      dataTransfer: { files, dropEffect: "" },
    };
    return event as unknown as DragEvent;
  };

  const pdbFile = () => new File(["ATOM"], "structure.pdb");

  it("highlights the drop zone on dragenter and clears it on dragleave", async () => {
    const component = await create();

    component.onDragEnter(dragEvent());
    expect(component.isDraggingOver()).toBeTrue();

    component.onDragLeave(dragEvent());
    expect(component.isDraggingOver()).toBeFalse();
  });

  it("keeps the highlight while a nested dragleave still leaves one dragenter outstanding", async () => {
    const component = await create();

    component.onDragEnter(dragEvent());
    component.onDragEnter(dragEvent());
    component.onDragLeave(dragEvent());
    expect(component.isDraggingOver()).toBeTrue();

    component.onDragLeave(dragEvent());
    expect(component.isDraggingOver()).toBeFalse();
  });

  it("emits the dropped file and clears the highlight", async () => {
    const component = await create();
    const picked: File[] = [];
    component.filePicked.subscribe((file) => picked.push(file));
    const file = pdbFile();

    component.onDragEnter(dragEvent());
    component.onDrop(dragEvent([file]));

    expect(picked).toEqual([file]);
    expect(component.isDraggingOver()).toBeFalse();
  });

  it("ignores drag and drop while disabled", async () => {
    const component = await create();
    (component as unknown as { disabled: () => boolean }).disabled = () => true;
    const picked: File[] = [];
    component.filePicked.subscribe((file) => picked.push(file));

    component.onDragEnter(dragEvent());
    expect(component.isDraggingOver()).toBeFalse();

    component.onDrop(dragEvent([pdbFile()]));
    expect(picked).toEqual([]);
  });
});

describe("MolstarViewerComponent.parseResidueToken", () => {
  it("parses a single residue token", () => {
    expect(MolstarViewerComponent.parseResidueToken("A56")).toEqual({
      chain: "A",
      resStart: 56,
      resEnd: 56,
    });
  });

  it("parses a same-chain range token", () => {
    expect(MolstarViewerComponent.parseResidueToken("A12-A14")).toEqual({
      chain: "A",
      resStart: 12,
      resEnd: 14,
    });
    expect(MolstarViewerComponent.parseResidueToken("A-2-A0")).toEqual({
      chain: "A",
      resStart: -2,
      resEnd: 0,
    });
  });

  it("rejects a range that spans two chains", () => {
    expect(MolstarViewerComponent.parseResidueToken("A12-B14")).toBeNull();
  });

  it("rejects an unrecognised token", () => {
    expect(MolstarViewerComponent.parseResidueToken("nonsense")).toBeNull();
  });
});
