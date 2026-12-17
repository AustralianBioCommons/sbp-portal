import {
  AfterViewInit,
  Component,
  NgZone,
  OnDestroy,
  ViewEncapsulation,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  ChangeDetectionStrategy,
} from "@angular/core";
import { CommonModule } from "@angular/common";
import { NgIconComponent, provideIcons } from "@ng-icons/core";
import { LoadingComponent } from "../../../../components/loading/loading.component";
import {
  heroArrowUpTray,
  heroExclamationCircle,
  heroFolder,
} from "@ng-icons/heroicons/outline";
import { Viewer } from "molstar/lib/apps/viewer/app";
import { PluginUIContext } from "molstar/lib/mol-plugin-ui/context";
import { StructureSelectionManager } from "molstar/lib/mol-plugin-state/manager/structure/selection";
import { InteractivityManager } from "molstar/lib/mol-plugin-state/manager/interactivity";
import {
  StructureSelection,
  StructureElement,
  StructureProperties,
  QueryContext,
  Structure,
  Unit,
} from "molstar/lib/mol-model/structure";
import {
  clearStructureOverpaint,
  setStructureOverpaint,
} from "molstar/lib/mol-plugin-state/helpers/structure-overpaint";
import { PluginCommands } from "molstar/lib/mol-plugin/commands";
import { Mat4, Vec3 } from "molstar/lib/mol-math/linear-algebra";
import {
  CaAtom,
  chainResidueCounts,
  findBinderChain,
  superposeOnTargetChains,
  targetChains,
} from "../../../jobs/shared/design-superposition.utils";
import { Camera } from "molstar/lib/mol-canvas3d/camera";
import { StateTransforms } from "molstar/lib/mol-plugin-state/transforms";
import { Color } from "molstar/lib/mol-util/color";
import { getColorListFromName } from "molstar/lib/mol-util/color/lists";
import {
  ChainIdColorTheme,
  ChainIdColorThemeProvider,
} from "molstar/lib/mol-theme/color/chain-id";
import { MolScriptBuilder as MS } from "molstar/lib/mol-script/language/builder";
import { compile } from "molstar/lib/mol-script/runtime/query/compiler";
import { Loci } from "molstar/lib/mol-model/loci";
import { ButtonsType } from "molstar/lib/mol-util/input/input-observer";
import {
  getNucleicOneLetterCode,
  getProteinOneLetterCode,
} from "molstar/lib/mol-model/sequence/constants";
import {
  isPolymer,
  isProtein,
  WaterNames,
} from "molstar/lib/mol-model/structure/model/types";
import { OrderedSet } from "molstar/lib/mol-data/int";
import {
  formatResidueToken,
  parseSelectionToken,
  type ResidueRef,
} from "../../../jobs/shared/prediction-results.utils";
import {
  BINDER_COLOR,
  TARGET_COLOR,
  type StructureSource,
} from "./structure-viewer.model";

/** An extension theme, so it falls outside the colour union `addRepresentation`
 *  is typed with — hence the cast. */
const PLDDT_COLOR_THEME = "plddt-confidence" as "uniform";

const CHAIN_COLOR_PARAMS = {
  ...ChainIdColorThemeProvider.defaultValues,
  palette: {
    name: "colors",
    params: {
      list: {
        kind: "set",
        colors: getColorListFromName("many-distinct").list.map((entry) =>
          Color.interpolate(
            Color.fromColorListEntry(entry),
            Color(0xffffff),
            0.18
          )
        ),
      },
    },
  },
} satisfies typeof ChainIdColorThemeProvider.defaultValues;

/** gray-400, for everything outside an isolated selection. */
const MUTED_STRUCTURE_COLOR = Color(0x99a1af);

/** The `binder-target` colours: orange for the binder, blue for the target. */
const BINDER_STRUCTURE_COLOR = Color.fromHexStyle(BINDER_COLOR);
const TARGET_STRUCTURE_COLOR = Color.fromHexStyle(TARGET_COLOR);

/** Selects the named chain, or everything else, depending on the relation. */
function chainQuery(relation: typeof MS.core.rel.eq, chainId: string) {
  return MS.struct.generator.atomGroups({
    "chain-test": relation([MS.ammp("auth_asym_id"), chainId]),
  });
}

const MIN_CAMERA_RADIUS = 0.01;

/**
 * Mol*'s default orientation — looking down -Z with +Y up — pointed at the
 * given structure. Built from constants, not captured from the viewer, because
 * Mol*'s own default aims at the origin rather than at the structure.
 */
export function defaultCameraSnapshot(
  sphere: { center: Vec3; radius: number },
  targetDistance: (radius: number) => number
): { target: Vec3; position: Vec3; up: Vec3; radius: number } {
  const radius = Math.max(sphere.radius, MIN_CAMERA_RADIUS);
  return {
    target: Vec3.clone(sphere.center),
    position: Vec3.add(
      Vec3(),
      sphere.center,
      Vec3.create(0, 0, targetDistance(radius))
    ),
    up: Vec3.create(0, 1, 0),
    radius,
  };
}

/**
 * One component per part, because Mol*'s `polymer` is protein, RNA and DNA only
 * and the rest must be named. Sticks for them: a cartoon has no chain to trace.
 */
const STRUCTURE_PARTS = [
  { key: "polymer", label: "Polymer", type: "cartoon" },
  { key: "ligand", label: "Ligand", type: "ball-and-stick" },
  { key: "ion", label: "Ion", type: "ball-and-stick" },
  { key: "branched", label: "Carbohydrate", type: "ball-and-stick" },
  { key: "lipid", label: "Lipid", type: "ball-and-stick" },
] as const;

/** Mol*'s defaults (8 and 4) frame a few residues far too close. */
const ISOLATE_FOCUS = { minRadius: 18, extraRadius: 8, durationMs: 250 };

/** One residue while the index is being built; `atoms` is empty for a polymer. */
interface ResidueToken {
  name: string;
  protein: boolean;
  polymer: boolean;
  atoms: string[];
}

@Component({
  selector: "app-molstar-viewer",
  imports: [CommonModule, NgIconComponent, LoadingComponent],
  providers: [
    provideIcons({
      heroArrowUpTray,
      heroExclamationCircle,
      heroFolder,
    }),
  ],
  encapsulation: ViewEncapsulation.None,
  templateUrl: "./molstar-viewer.component.html",
  styleUrl: "./molstar-viewer.component.scss",
  changeDetection: ChangeDetectionStrategy.Eager,
  host: { class: "block" },
})
export class MolstarViewerComponent implements AfterViewInit, OnDestroy {
  pdbFile = input<File | null>(null);
  /** Render in-memory content instead of a picked file; wins over `pdbFile`. */
  structureSource = input<StructureSource | null>(null);
  /** Disables the file picker embedded in the idle placeholder. */
  disabled = input(false);
  /** Show the idle upload placeholder. */
  enableUpload = input(true);
  /** The parent is still fetching the file: same overlay, one phase earlier. */
  sourceLoading = input(false);
  /** Residues to select, in the tokens the viewer emits ("A56,B12"); "" clears. */
  externalSelection = input("");
  /** As `externalSelection`, but a new object re-applies the same tokens. Wins
   *  when set. */
  selectionRequest = input<{ tokens: string } | null>(null);
  /** Round the canvas's own bottom-right corner. An ancestor's clip cannot round
   *  WebGL. */
  roundBottomRight = input(false);
  /** Overlay hint shown once a structure is on screen. Empty hides it. */
  hint = input("Click residues in the viewer to add them as hotspots.");
  /** The default adds the stick overlay residues are picked from; "cartoon" is
   *  the plain fold view. */
  representation = input<"cartoon" | "cartoon-and-sticks">(
    "cartoon-and-sticks"
  );
  /** "plddt" is the AlphaFold confidence palette; "chain-id" distinguishes
   *  chains. "binder-target" paints `binderChainId` as the binder and the rest
   *  as the target. */
  colorTheme = input<"default" | "plddt" | "chain-id" | "binder-target">(
    "default"
  );
  /** The chain the pipeline writes the binder to, when its length cannot say. */
  binderChainId = input("A");
  /** Binder length, which names the chain when exactly one matches. */
  designLength = input<number | null>(null);
  /**
   * Lines each structure up on the first one loaded under this key, by their
   * shared target chains, and leaves the camera alone. A new key starts over;
   * empty turns it off and lets Mol* frame every structure.
   */
  superposeKey = input("");
  /** Off leaves a click to Mol*'s own focus, which zooms rather than selects. */
  enablePicking = input(true);
  /** Show a selection by muting the rest and zooming to it, not by marking it. */
  isolateSelection = input(false);
  showSequencePanel = input(true);

  /** The selection as "A42,A43,B11", on every change. */
  residuesSelected = output<string>();
  /** A direct pick in a report whose selection is controlled by its parent. */
  residuePicked = output<{ token: string; shift: boolean }>();
  /** The file picked from the idle placeholder. */
  filePicked = output<File>();
  /** Residue count of the loaded structure. */
  sequenceLengthDetected = output<number>();
  /** chain→residue numbers, so a parent can validate without re-parsing the file. */
  structureResiduesDetected = output<Map<string, Set<number>>>();
  /** Polymer residues in sequence order; positions line up with PAE rows and columns. */
  residueIndexDetected = output<ResidueRef[]>();
  chainColorsDetected = output<ReadonlyMap<string, string>>();
  /** A malformed or unsupported file, which the caller cannot see from the fetch. */
  loadError = output<string>();

  readonly status = signal<"idle" | "loading" | "loaded" | "error">("idle");
  readonly errorMessage = signal("");
  readonly selectedResidues = signal<string[]>([]);
  /** A file is being dragged over the viewer; drives the drop-zone highlight. */
  readonly isDraggingOver = signal(false);
  /** Counts nested dragenter/dragleave pairs so a child element's dragleave
   *  does not clear the highlight while still over the host. */
  private dragDepth = 0;

  private viewer: Viewer | null = null;
  private selectionSub: { unsubscribe(): void } | null = null;
  private selectionUpdate = Promise.resolve();
  private selectionRequestId = 0;
  private formSubmitAbortCtrl: AbortController | null = null;
  private logoObserver?: MutationObserver;
  private readonly zone = inject(NgZone);
  /** Suppresses residuesSelected while a programmatic selection is applied, so
   *  it cannot echo back to the parent. */
  private _applyingExternalSelection = false;
  private _viewInitialized = false;
  /** First structure of the current `superposeKey`, and its target chains. */
  private superposeReference: {
    key: string;
    atoms: readonly CaAtom[];
    targetChains: readonly string[];
  } | null = null;

  private static instanceCount = 0;
  readonly containerId = `molstar-viewer-${++MolstarViewerComponent.instanceCount}`;

  constructor() {
    effect(() => {
      this.structureSource();
      this.pdbFile();
      untracked(() => {
        if (!this._viewInitialized) return;
        void this.loadRequestedStructure();
      });
    });

    effect(() => {
      const sel = this.externalSelection();
      untracked(() => {
        if (!this._viewInitialized) return;
        if (this.status() === "loaded") {
          this.zone.runOutsideAngular(
            () => void this.applyExternalSelection(sel)
          );
        }
      });
    });

    effect(() => {
      const request = this.selectionRequest();
      untracked(() => {
        if (!this._viewInitialized || !request) return;
        if (this.status() === "loaded") {
          this.zone.runOutsideAngular(
            () => void this.applyExternalSelection(request.tokens)
          );
        }
      });
    });

    effect(() => {
      const theme = this.colorTheme();
      const loaded = this.status() === "loaded";
      untracked(() => {
        if (!loaded || (theme !== "plddt" && theme !== "chain-id")) return;
        this.zone.runOutsideAngular(() => void this.updateColorTheme(theme));
      });
    });
  }

  // ── File input (idle placeholder) ────────────────────────────────────────

  onFileInputChange(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      this.filePicked.emit(file);
      // Reset so the same file can be re-picked after an external clear.
      input.value = "";
    }
  }

  // ── Drag and drop (idle placeholder and loaded viewer alike) ────────────────

  private canAcceptDrop(): boolean {
    return this.enableUpload() && !this.disabled();
  }

  onDragEnter(event: DragEvent): void {
    if (!this.canAcceptDrop()) return;
    event.preventDefault();
    this.dragDepth++;
    this.isDraggingOver.set(true);
  }

  onDragOver(event: DragEvent): void {
    if (!this.canAcceptDrop()) return;
    // Required so the browser fires `drop` instead of rejecting it.
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  }

  onDragLeave(event: DragEvent): void {
    if (!this.canAcceptDrop()) return;
    event.preventDefault();
    this.dragDepth = Math.max(0, this.dragDepth - 1);
    if (this.dragDepth === 0) this.isDraggingOver.set(false);
  }

  onDrop(event: DragEvent): void {
    this.dragDepth = 0;
    this.isDraggingOver.set(false);
    if (!this.canAcceptDrop()) return;
    event.preventDefault();
    const file = event.dataTransfer?.files?.[0];
    if (file) this.filePicked.emit(file);
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  ngAfterViewInit(): void {
    this._viewInitialized = true;
    void this.loadRequestedStructure();
  }

  ngOnDestroy(): void {
    this.selectionRequestId++;
    this.cleanupSubscription();
    this.formSubmitAbortCtrl?.abort();
    this.logoObserver?.disconnect();
    this.formSubmitAbortCtrl = null;
    void this.viewer?.plugin?.clear();
  }

  // ── Public API ─────────────────────────────────────────────────────────────

  /** Reset the structure again based on the orientation it loaded in */
  resetCamera(): void {
    const canvas3d = this.plugin?.canvas3d;
    if (!canvas3d) return;

    canvas3d.requestCameraReset({
      snapshot: (scene, camera) =>
        defaultCameraSnapshot(scene.boundingSphereVisible, (radius) =>
          camera.getTargetDistance(radius)
        ),
    });
  }

  /** Null until the camera has framed something. */
  private cameraSnapshot(): Camera.Snapshot | null {
    const camera = this.plugin?.canvas3d?.camera;
    // A camera that has not framed anything yet has a zero radius, and putting
    // that back would leave the run's first design off screen.
    if (!camera || camera.state.radius <= MIN_CAMERA_RADIUS) return null;
    return Camera.copySnapshot(Camera.createDefaultSnapshot(), camera.state);
  }

  private restoreCamera(snapshot: Camera.Snapshot): void {
    const canvas3d = this.plugin?.canvas3d;
    if (!canvas3d) return;
    try {
      canvas3d.camera.setState(snapshot, 0);
      canvas3d.requestDraw();
    } catch {
      /* non-critical — the default framing still shows the structure */
    }
  }

  /** The binder chain for what is loaded: by length when that is decisive. */
  private resolvedBinderChain(): string {
    const counts = chainResidueCounts(this.collectCaAtoms());
    return findBinderChain(counts, this.designLength(), this.binderChainId());
  }

  /** Alpha carbons of the loaded structure, read straight from Mol*. */
  private collectCaAtoms(): CaAtom[] {
    const atoms: CaAtom[] = [];
    const structures =
      this.plugin?.managers.structure.hierarchy.current?.structures ?? [];

    for (const s of structures) {
      const structure = s.cell.obj?.data as Structure | undefined;
      if (!structure) continue;
      for (const unit of structure.units) {
        if (!Unit.isAtomic(unit)) continue;
        const { atomicHierarchy } = unit.model;
        const residueIdx = atomicHierarchy.residueAtomSegments.index;
        const chainIdx = atomicHierarchy.chainAtomSegments.index;
        const seqIdVal = atomicHierarchy.residues.auth_seq_id.value;
        const chainIdVal = atomicHierarchy.chains.auth_asym_id.value;
        const atomIdVal = atomicHierarchy.atoms.label_atom_id.value;
        // x/y/z are declared with an explicit `this`, so keep them on the object.
        const conformation = unit.conformation;

        OrderedSet.forEach(unit.elements, (atomIdx) => {
          if (atomIdVal(atomIdx) !== "CA") return;
          atoms.push({
            chain: chainIdVal(chainIdx[atomIdx]),
            seq: seqIdVal(residueIdx[atomIdx]),
            x: conformation.x(atomIdx),
            y: conformation.y(atomIdx),
            z: conformation.z(atomIdx),
          });
        });
      }
    }

    return atoms;
  }

  /**
   * Works out where the structure just loaded sits against the run's first one.
   * The first under a key becomes that reference and is left where it is.
   */
  private superpositionFor(key: string): Mat4 | null {
    const atoms = this.collectCaAtoms();
    if (atoms.length === 0) return null;

    if (this.superposeReference?.key !== key) {
      const counts = chainResidueCounts(atoms);
      const binder = findBinderChain(
        counts,
        this.designLength(),
        this.binderChainId()
      );
      this.superposeReference = {
        key,
        atoms,
        targetChains: targetChains(counts, binder),
      };
      return null;
    }

    return superposeOnTargetChains(
      this.superposeReference.atoms,
      atoms,
      this.superposeReference.targetChains
    );
  }

  /** True only if the structure was really moved, so the camera can be kept. */
  private async applySuperposition(transform: Mat4): Promise<boolean> {
    if (!this.plugin) return false;
    try {
      const structures =
        this.plugin.managers.structure.hierarchy.current?.structures ?? [];
      if (structures.length === 0) return false;
      for (const structure of structures) {
        const update = this.plugin.state.data
          .build()
          .to(structure.cell)
          .insert(StateTransforms.Model.TransformStructureConformation, {
            transform: {
              name: "matrix",
              params: { data: transform, transpose: false },
            },
          });
        await this.plugin.runTask(this.plugin.state.data.updateTree(update));
      }
      return true;
    } catch (e) {
      console.warn("Mol* superposition failed:", e);
      return false;
    }
  }

  clearSelection(): void {
    try {
      const lociSelects = this.plugin?.managers.interactivity.lociSelects as
        InteractivityManager.LociSelectManager | undefined;
      lociSelects?.deselectAll();
    } catch {
      // best-effort
    }
    this.selectedResidues.set([]);
    this.residuesSelected.emit("");
  }

  // ── Viewer management ──────────────────────────────────────────────────────

  /** Load whichever structure input is set, preferring in-memory content. */
  private async loadRequestedStructure(): Promise<void> {
    const source = this.structureSource();
    if (source) {
      await this.loadStructure(source);
      return;
    }

    const file = this.pdbFile();
    if (file) {
      await this.loadFile(file);
      return;
    }

    this.clearViewer();
  }

  private async loadFile(file: File): Promise<void> {
    this.status.set("loading");
    this.errorMessage.set("");

    try {
      const content = await file.text();
      await this.loadStructure({ content, format: "pdb", label: file.name });
    } catch (err) {
      this.fail(err, "Could not read PDB file.");
    }
  }

  private async loadStructure(source: StructureSource): Promise<void> {
    this.selectionRequestId++;
    this.status.set("loading");
    this.errorMessage.set("");
    this.cleanupSubscription();
    const superposeKey = this.superposeKey();

    try {
      if (!this.viewer) {
        this.viewer = await Viewer.create(this.containerId, {
          layoutIsExpanded: false,
          layoutShowControls: true,
          layoutShowSequence: this.showSequencePanel(),
          layoutShowRemoteState: false,
          layoutShowLeftPanel: false,
          collapseRightPanel: true,
          layoutShowLog: false,
          viewportShowSelectionMode: true,
          viewportShowControls: false,
          viewportShowAnimation: false,
          viewportShowTrajectoryControls: false,
        });
        try {
          this.plugin?.managers.interactivity.setProps({
            granularity: "residue",
          });
        } catch {
          /* non-critical */
        }
        try {
          // Selection mode makes a plain click pick a residue, and moves camera
          // focus onto right-click — so picking and click-to-zoom are exclusive.
          this.plugin!.selectionMode = this.enablePicking();
        } catch {
          /* non-critical */
        }
        this.hookSelection();
        this.preventButtonFormSubmit();
        this.labelViewportLogo();
      } else {
        await this.viewer.plugin.clear();
        this.cleanupSubscription();
        this.hookSelection();
      }

      // Grab this first, since loading would otherwise re-frame the scene.
      const keptCamera = superposeKey ? this.cameraSnapshot() : null;

      await this.viewer.loadStructureFromData(source.content, source.format, {
        dataLabel: source.label,
      });

      const transform = superposeKey
        ? this.superpositionFor(superposeKey)
        : null;
      const placed = transform
        ? await this.applySuperposition(transform)
        : false;
      await this.applyRepresentation();
      // Only a placed structure keeps the old camera; anything else is framed
      // afresh, since leaving it would point the camera away from it.
      if (keptCamera && placed) this.restoreCamera(keptCamera);
      await this.relaxCameraClipping();
      this.applyTopRegion();
      this.status.set("loaded");
      this.emitStructureInfo();
      // A selection that arrived before the structure finished loading.
      const pendingSel =
        this.selectionRequest()?.tokens ?? this.externalSelection();
      if (pendingSel) {
        void this.applyExternalSelection(pendingSel);
      }
    } catch (err) {
      this.fail(err, "Could not render the structure.");
    }
  }

  /**
   * Mol* sets the far plane and the fog from the focused radius, so zooming to a
   * selection clips or fades the rest. Measure both from the scene instead.
   */
  private async relaxCameraClipping(): Promise<void> {
    if (!this.plugin || !this.isolateSelection()) return;
    try {
      await PluginCommands.Canvas3D.SetSettings(this.plugin, {
        settings: (old) => ({
          cameraClipping: { ...old.cameraClipping, radius: 0, far: false },
          cameraFog: { name: "off", params: {} },
        }),
      });
    } catch {
      /* non-critical */
    }
  }

  /**
   * Mute everything but `selected` and zoom to it; an empty list restores the
   * lot. Overpaint, not a colour theme, so the selection keeps its own colours.
   */
  private async isolate(selected: StructureElement.Loci[]): Promise<void> {
    if (!this.plugin) return;

    const components =
      this.plugin.managers.structure.hierarchy.current?.structures.flatMap(
        (structure) => structure.components
      ) ?? [];

    // A native focus representation can outlive the residue that was clicked.
    this.plugin.managers.structure.focus.clear();
    // Camera first, so a failed or impossible repaint still leaves it zoomed.
    if (selected.length === 0) {
      this.plugin.managers.camera.reset();
    } else {
      this.plugin.managers.camera.focusLoci(selected, ISOLATE_FOCUS);
    }
    if (components.length === 0) return;

    try {
      await clearStructureOverpaint(this.plugin, components);
      if (selected.length === 0) return;

      const byStructure = new Map<Structure, StructureElement.Loci>();
      for (const loci of selected) {
        const found = byStructure.get(loci.structure);
        byStructure.set(
          loci.structure,
          found ? StructureElement.Loci.union(found, loci) : loci
        );
      }

      await setStructureOverpaint(
        this.plugin,
        components,
        MUTED_STRUCTURE_COLOR,
        async (structure) => {
          const keep = byStructure.get(structure);
          const all = StructureElement.Loci.all(structure);
          // Paint the complement, so what is left keeps its own colours.
          return keep ? StructureElement.Loci.subtract(all, keep) : all;
        }
      );
    } catch (e) {
      console.warn("Mol* isolate failed:", e);
    }
  }

  /** Loading runs outside Angular's zone, so the emit re-enters it. */
  private fail(err: unknown, fallback: string): void {
    const message = err instanceof Error ? err.message : fallback;
    this.errorMessage.set(message);
    this.status.set("error");
    this.zone.run(() => this.loadError.emit(message));
  }

  private clearViewer(): void {
    this.selectionRequestId++;
    this.cleanupSubscription();
    void this.viewer?.plugin?.clear();
    this.selectedResidues.set([]);
    this.status.set("idle");
  }

  // ── Selection ──────────────────────────────────────────────────────────────

  /** Reports own their selection. Hotspot forms use the Mol* selection manager. */
  private hookSelection(): void {
    if (!this.viewer) return;
    try {
      if (this.isolateSelection() && !this.enablePicking()) {
        const clicks = this.viewer.plugin.behaviors.interaction.click;
        this.selectionSub = clicks.subscribe(
          ({ current, button, modifiers }) => {
            if (
              this.status() !== "loaded" ||
              button !== ButtonsType.Flag.Primary ||
              modifiers.control ||
              modifiers.alt ||
              modifiers.meta
            ) {
              return;
            }
            const loci = Loci.normalize(current.loci, "element", true);
            const location = StructureElement.Loci.is(loci)
              ? StructureElement.Loci.getFirstLocation(loci)
              : undefined;
            if (location && !Unit.isAtomic(location.unit)) return;
            const token = location
              ? formatResidueToken({
                  chain: StructureProperties.chain.auth_asym_id(location),
                  seq: StructureProperties.residue.auth_seq_id(location),
                })
              : "";
            this.zone.run(() =>
              this.residuePicked.emit({ token, shift: modifiers.shift })
            );
          }
        );
        return;
      }
      const selMgr = this.selectionManager;
      this.selectionSub = selMgr.events.changed.subscribe(() => {
        if (this._applyingExternalSelection) return;
        const residues = this.readCurrentSelection(selMgr);
        this.zone.run(() => {
          this.selectedResidues.set(residues);
          this.residuesSelected.emit(residues.join(","));
        });
      });
    } catch {
      console.warn(
        "Mol* selection hook unavailable; hotspot auto-fill disabled."
      );
    }
  }

  /** Keep async repaints ordered so a late selection cannot undo a clear. */
  private applyExternalSelection(residueString: string): Promise<void> {
    const request = ++this.selectionRequestId;
    this.selectionUpdate = this.selectionUpdate.then(() => {
      if (request !== this.selectionRequestId) return;
      return this.applySelection(residueString);
    });
    return this.selectionUpdate;
  }

  /** Select residues without emitting residuesSelected back to the parent. */
  private async applySelection(residueString: string): Promise<void> {
    if (!this.plugin || this.status() !== "loaded") return;

    this._applyingExternalSelection = true;
    try {
      const lociSelects = this.plugin.managers.interactivity
        .lociSelects as InteractivityManager.LociSelectManager;
      lociSelects.deselectAll();

      if (!residueString.trim()) {
        if (this.isolateSelection()) await this.isolate([]);
        return;
      }

      const targetResidues = new Map<string, Set<number>>();
      for (const token of residueString
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)) {
        const parsed = parseSelectionToken(token);
        if (!parsed) continue;
        if (!targetResidues.has(parsed.chain))
          targetResidues.set(parsed.chain, new Set());
        for (let i = parsed.resStart; i <= parsed.resEnd; i++)
          targetResidues.get(parsed.chain)!.add(i);
      }
      if (targetResidues.size === 0) return;

      // Build one MolScript atomGroups expression per chain, then merge.
      const chainExprs = Array.from(targetResidues.entries()).map(
        ([chain, residues]) =>
          MS.struct.generator.atomGroups({
            "chain-test": MS.core.rel.eq([MS.ammp("auth_asym_id"), chain]),
            "residue-test": MS.core.set.has([
              MS.set(...Array.from(residues)),
              MS.ammp("auth_seq_id"),
            ]),
          })
      );
      const expr =
        chainExprs.length === 1
          ? chainExprs[0]
          : MS.struct.combinator.merge(chainExprs);
      const query = compile<StructureSelection>(expr);

      const structures =
        this.plugin.managers.structure.hierarchy.current?.structures ?? [];
      const selected: StructureElement.Loci[] = [];

      for (const s of structures) {
        const structure = s.cell.obj?.data as Structure | undefined;
        if (!structure) continue;
        const sel = query(new QueryContext(structure));
        const loci = StructureSelection.toLociWithSourceUnits(sel);
        if (StructureElement.Loci.isEmpty(loci)) continue;
        selected.push(loci);

        if (!this.isolateSelection()) {
          // Only lociSelects.select marks the representation and sequence
          // panel. False: these loci are whole residues already.
          lociSelects.select({ loci }, false);
        }
      }

      if (this.isolateSelection()) {
        await this.isolate(selected);
      }
    } catch (e) {
      console.warn("Mol* external selection failed:", e);
    } finally {
      setTimeout(() => {
        this._applyingExternalSelection = false;
      }, 120);
    }
  }

  private readCurrentSelection(selMgr: StructureSelectionManager): string[] {
    const residueAtomIndex = new Map<string, number>();
    try {
      for (const entry of selMgr.entries.values()) {
        const structure = entry.structure;
        if (structure) this.visitStructureUnits(structure, residueAtomIndex);
      }
    } catch {
      /* swallow */
    }

    return Array.from(residueAtomIndex.keys()).sort((a, b) => {
      const pa = this.parseResidueLabel(a) ?? { chain: a, seq: 0 };
      const pb = this.parseResidueLabel(b) ?? { chain: b, seq: 0 };
      const cmp = pa.chain.localeCompare(pb.chain);
      return cmp !== 0 ? cmp : pa.seq - pb.seq;
    });
  }

  /**
   * Collect chain+seqId labels from a sub-Structure. `unit.elements` holds
   * global atom indices into the model hierarchy, not unit-local ones.
   */
  private visitStructureUnits(
    structure: Structure,
    out: Map<string, number>
  ): void {
    for (const unit of structure.units) {
      if (!Unit.isAtomic(unit)) continue;
      try {
        const { atomicHierarchy } = unit.model;
        const residueIdx = atomicHierarchy.residueAtomSegments.index;
        const chainIdx = atomicHierarchy.chainAtomSegments.index;
        const seqIdVal = atomicHierarchy.residues.auth_seq_id.value;
        const chainIdVal = atomicHierarchy.chains.auth_asym_id.value;

        OrderedSet.forEach(unit.elements, (atomIdx) => {
          const label = `${chainIdVal(chainIdx[atomIdx])}${seqIdVal(
            residueIdx[atomIdx]
          )}`;
          if (!out.has(label)) out.set(label, atomIdx);
        });
      } catch {
        /* skip unit on hierarchy mismatch */
      }
    }
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  /** Update the theme while preserving the camera and muted selection context. */
  private async updateColorTheme(theme: "plddt" | "chain-id"): Promise<void> {
    if (!this.plugin) return;
    const { hierarchy, component } = this.plugin.managers.structure;
    const components = hierarchy.current.structures.flatMap(
      (structure) => structure.components
    );
    try {
      if (theme === "plddt") {
        await component.updateRepresentationsTheme(components, {
          color: PLDDT_COLOR_THEME,
        });
      } else {
        await component.updateRepresentationsTheme<
          "chain-id" | "element-symbol",
          never
        >(components, (_, representation) =>
          representation.cell.transform.params?.type.name === "cartoon"
            ? { color: "chain-id", colorParams: CHAIN_COLOR_PARAMS }
            : {
                color: "element-symbol",
                colorParams: {
                  lightness: 0,
                  carbonColor: {
                    name: "chain-id",
                    params: CHAIN_COLOR_PARAMS,
                  },
                },
              }
        );
      }
    } catch (e) {
      console.warn("Mol* structure colouring failed:", e);
    }
  }

  /**
   * `layoutIsExpanded: false` hides every region, so the sequence bar only gets
   * space once the top one is forced back to 'full'.
   */
  private applyTopRegion(): void {
    if (!this.plugin || !this.showSequencePanel()) return;
    try {
      const regionState = this.plugin.layout.state.regionState;
      this.plugin.layout.setProps({
        regionState: { ...regionState, top: "full" },
      });
    } catch {
      /* non-critical */
    }
  }

  /** Cartoon in place of Mol*'s default, plus sticks unless plain cartoon. */
  private async applyRepresentation(): Promise<void> {
    if (!this.plugin) return;
    try {
      const { hierarchy, component: componentMgr } =
        this.plugin.managers.structure;
      const reprBuilder = this.plugin.builders.structure.representation;
      const structures = hierarchy.current?.structures ?? [];

      // The theme reads pLDDT from ma_qa_metric_local (mmCIF) or the B-factor
      // column (PDB), and throws for a file carrying neither.
      const usePlddt = this.colorTheme() === "plddt";

      for (const s of structures) {
        await componentMgr.removeRepresentations(s.components);

        for (const part of STRUCTURE_PARTS) {
          const component =
            await this.plugin.builders.structure.tryCreateComponentStatic(
              s.cell,
              part.key,
              { label: part.label }
            );
          if (!component) continue;

          let coloured = false;
          if (usePlddt) {
            try {
              await reprBuilder.addRepresentation(component, {
                type: part.type,
                color: PLDDT_COLOR_THEME,
              });
              coloured = true;
            } catch {
              coloured = false;
            }
          }
          if (!coloured) {
            await reprBuilder.addRepresentation(component, { type: part.type });
          }

          if (
            part.key === "polymer" &&
            this.representation() === "cartoon-and-sticks"
          ) {
            await reprBuilder.addRepresentation(component, {
              type: "ball-and-stick",
              typeParams: { sizeFactor: 0.18, sizeAspectRatio: 0.7 },
            });
          }
        }
      }

      if (this.colorTheme() === "binder-target") await this.applyChainColors();
    } catch {
      /* non-critical — default visual still shows */
    }
  }

  private async applyChainColors(): Promise<void> {
    if (!this.plugin) return;

    const components =
      this.plugin.managers.structure.hierarchy.current?.structures.flatMap(
        (structure) => structure.components
      ) ?? [];
    if (components.length === 0) return;

    const binderChain = this.resolvedBinderChain();
    const layers = [
      {
        color: BINDER_STRUCTURE_COLOR,
        expression: chainQuery(MS.core.rel.eq, binderChain),
      },
      {
        color: TARGET_STRUCTURE_COLOR,
        expression: chainQuery(MS.core.rel.neq, binderChain),
      },
    ];

    try {
      await clearStructureOverpaint(this.plugin, components);

      for (const layer of layers) {
        const query = compile<StructureSelection>(layer.expression);
        await setStructureOverpaint(
          this.plugin,
          components,
          layer.color,
          async (structure) =>
            StructureSelection.toLociWithSourceUnits(
              query(new QueryContext(structure))
            )
        );
      }
    } catch (e) {
      console.warn("Mol* chain colouring failed:", e);
    }
  }

  /** One walk of the structure for all three outputs: map, count and index. */
  private emitStructureInfo(): void {
    try {
      const structures =
        this.plugin?.managers.structure.hierarchy.current?.structures ?? [];
      const residueMap = new Map<string, Set<number>>();
      const tokens = new Map<string, Map<number, ResidueToken>>();
      const chainColors = new Map<string, string>();

      for (const s of structures) {
        const structure = s.cell.obj?.data as Structure | undefined;
        if (!structure) continue;
        const chainTheme = ChainIdColorTheme({ structure }, CHAIN_COLOR_PARAMS);
        const location = StructureElement.Location.create(structure);
        for (const unit of structure.units) {
          if (!Unit.isAtomic(unit)) continue;
          try {
            location.unit = unit;
            const { atomicHierarchy } = unit.model;
            const residueIdx = atomicHierarchy.residueAtomSegments.index;
            const chainIdx = atomicHierarchy.chainAtomSegments.index;
            const seqIdVal = atomicHierarchy.residues.auth_seq_id.value;
            const chainIdVal = atomicHierarchy.chains.auth_asym_id.value;
            const atomIdVal = atomicHierarchy.atoms.label_atom_id.value;
            const moleculeType = atomicHierarchy.derived.residue.moleculeType;
            OrderedSet.forEach(unit.elements, (atomIdx) => {
              const chain = chainIdVal(chainIdx[atomIdx]);
              const resIdx = residueIdx[atomIdx];
              const resNum = seqIdVal(resIdx);
              if (!residueMap.has(chain)) {
                residueMap.set(chain, new Set());
                location.element = atomIdx;
                chainColors.set(
                  chain,
                  Color.toHexStyle(chainTheme.color(location, false))
                );
              }
              residueMap.get(chain)!.add(resNum);

              const name = atomicHierarchy.atoms.label_comp_id.value(atomIdx);
              if (WaterNames.has(name)) return;
              if (!tokens.has(chain)) tokens.set(chain, new Map());
              const chainTokens = tokens.get(chain)!;
              const existing = chainTokens.get(resNum);
              if (!existing) {
                const type = moleculeType[resIdx];
                const polymer = isPolymer(type);
                const protein = isProtein(type);
                chainTokens.set(resNum, {
                  polymer,
                  protein,
                  name,
                  atoms: polymer ? [] : [atomIdVal(atomIdx)],
                });
              } else if (!existing.polymer) {
                existing.atoms.push(atomIdVal(atomIdx));
              }
            });
          } catch {
            /* skip unit */
          }
        }
      }

      if (residueMap.size > 0) {
        const total = [...residueMap.values()].reduce((n, s) => n + s.size, 0);
        const residueIndex = MolstarViewerComponent.toOrderedTokens(tokens);
        this.zone.run(() => {
          this.structureResiduesDetected.emit(residueMap);
          this.sequenceLengthDetected.emit(total);
          this.residueIndexDetected.emit(residueIndex);
          this.chainColorsDetected.emit(chainColors);
        });
      }
    } catch {
      /* non-critical */
    }
  }

  /**
   * Structure order: chains in file order, residues ascending, and one token
   * per ligand atom. PAE headers may supply a separate chain order.
   */
  private static toOrderedTokens(
    chains: Map<string, Map<number, ResidueToken>>
  ): ResidueRef[] {
    return [...chains.entries()].flatMap(([chain, residues]) =>
      [...residues.entries()]
        .sort(([a], [b]) => a - b)
        .flatMap(([seq, token]) => {
          const code = token.protein
            ? getProteinOneLetterCode(token.name)
            : getNucleicOneLetterCode(token.name);
          const residue = {
            chain,
            seq,
            name: token.name,
            code: token.polymer && code !== "X" ? code : token.name,
            protein: token.protein,
          };
          return token.polymer
            ? [residue]
            : token.atoms.map((atom) => ({ ...residue, atom }));
        })
    );
  }

  /** Mol* recreates its image-only project link when the viewport empties. */
  private labelViewportLogo(): void {
    const viewport = document
      .getElementById(this.containerId)
      ?.querySelector(".msp-viewport");
    if (!viewport) return;
    const label = () =>
      viewport
        .querySelector("a.msp-logo")
        ?.setAttribute("aria-label", "Mol* project");
    label();
    this.logoObserver = new MutationObserver(label);
    this.logoObserver.observe(viewport, { childList: true });
  }

  /** Prevent any <button> inside the viewer from submitting the parent form. */
  private preventButtonFormSubmit(): void {
    if (this.formSubmitAbortCtrl) return;
    const container = document.getElementById(this.containerId);
    if (!container) return;
    this.formSubmitAbortCtrl = new AbortController();
    container.addEventListener(
      "click",
      (event) => {
        const btn = (event.target as Element | null)?.closest?.("button");
        if (btn && container.contains(btn)) {
          const t = (btn.getAttribute("type") ?? "").toLowerCase();
          if (!t || t === "submit") {
            btn.setAttribute("type", "button");
            event.preventDefault();
          }
        }
      },
      { capture: true, signal: this.formSubmitAbortCtrl.signal }
    );
  }

  private cleanupSubscription(): void {
    this.selectionSub?.unsubscribe();
    this.selectionSub = null;
  }

  /** "A56" or a same-chain range "A12-A14"; null if it is neither. */
  static parseResidueToken(
    token: string
  ): { chain: string; resStart: number; resEnd: number } | null {
    // Hotspot form values use the workflow's alphabetic chain notation.
    return token.includes(":") ? null : parseSelectionToken(token);
  }

  private parseResidueLabel(
    label: string
  ): { chain: string; seq: number } | null {
    const m = label.match(/^([A-Za-z]+)(-?\d+)$/);
    return m ? { chain: m[1], seq: parseInt(m[2], 10) } : null;
  }

  private get plugin(): PluginUIContext | undefined {
    return this.viewer?.plugin;
  }

  private get selectionManager(): StructureSelectionManager {
    return this.plugin!.managers.structure.selection;
  }
}
