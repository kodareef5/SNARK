import { deckPoses } from "./deck-pose.ts";
import type { NodeShakes } from "../node-shakes-late.ts";
import type { FigureAsk } from "../ui/nodes.ts";
import { FIGURE } from "../figure-load.ts";
import type { TideEyeSite } from "../../../shared/world/tide-eye.ts";
import type { OrbSite } from "../../../shared/world/orb.ts";
import { writeEyeSky } from "./tide-eye.ts";
import type { TreeFalls } from "../tree-fall.ts";
import { EYE_FROM } from "../optics.ts";
import type { TreePresentationEvent } from "../vehicle-trees.ts";
import { pinned } from "../../../shared/sim/seats.ts";
import { makeHandle } from "../../../shared/ids.ts";
import { remoteVehiclePose } from "../vehicle-view.ts";
// Structures are drawn per chunk and per mesh as instanced batches. A chunk's instance buffer is rebuilt only when a
// piece is added, removed or replaced, and uploaded once. Damage changes nothing that is drawn. Resource nodes are drawn
// the same way, each as the mesh of its form (shared/world/nodes.ts) at its size.

import type { Registry } from "../../../shared/content/registry.ts";
import { TICK_RATE, type MapDims } from "../../../shared/coords.ts";
import { Assets } from "../assets/assets.ts";
import { SAFE_SHARE } from "../memory-check.ts";
import type { AssetPort } from "../assets/port.ts";
import type { Manifest } from "../../../shared/pack/manifest.ts";
import type { Pack } from "../../../shared/pack/pack.ts";
import { atlasBytes, type PackDetails } from "../../../shared/pack/details.ts";
import { SKY_COLOR, WATER_COLOR } from "../../../shared/pack/palette.ts";
import { landmarkKinds } from "../../../shared/world/city.ts";
import type { Heightfield } from "../../../shared/world/heightfield.ts";
import type { StructureStore } from "../../../shared/world/structures.ts";
import { SIZE_UNITS, nodeForms } from "../../../shared/world/nodes.ts";
import { LOOK_BYTES } from "../../../shared/anim/look.ts";
import { youngScale } from "../../../shared/sim/breeding.ts";
import { GEAR_COUNT, GEAR_WORN, WORN_LENGTH } from "../../../shared/sim/entities.ts";
import { dogTrick } from "../../../shared/anim/creature.ts";
import { AnimState, CUE_DEAD, CUE_HELD, PITCH_STEPS, bodySeed } from "../../../shared/anim/pose.ts";
import { SEAT_FLOATS, mountSeat, seatProfile, type SeatLists } from "../../../shared/anim/seat.ts";
import { MAX_VIEW } from "../../../shared/net/view.ts";
import { sortU32 } from "../../../shared/sort.ts";
import { Details } from "../details/details.ts";
import { DEFAULT_FINISH_GLOSS, DEFAULT_ROAD_FINISH } from "../settings.ts";
import { StreetDraws } from "./street-draws.ts";
import { COLUMN_FLOATS, FELL_CORES, PALM, askFell, fellColumn } from "./fell-cut.ts";
import { streetTextureBytes } from "./street-finish.ts";
import { StreetReflections } from "./street-reflections.ts";
import { RoadLighting } from "./passes/road-lighting.ts";
import { StreetLamps } from "./street-lamps.ts";
import type { DamageNumbers } from "./damage-numbers.ts";
import type { DamageSink } from "./damage-kinds.ts";
import type { DustColumns } from "./dust-columns.ts";
import { EFFECTS_CODE, HeldHits, askEffects, type SceneEffects } from "../effects-load.ts";
import { StreetWires } from "./street-wires.ts";
import type { Falling } from "../rubble.ts";
import type { ShotEnd } from "../occasions.ts";
import type { Shots } from "../shots.ts";
import type { SoulShow } from "../soul-show.ts";
import type { SoulStream } from "./soul-stream.ts";
import type { SwordArcs } from "./sword-arcs.ts";
import type { Collector } from "./collector.ts";
import { askFields } from "../fields-load.ts";
import type { FieldsSeen } from "../fields-seen.ts";
import type { WaterHitRing } from "../water-hits.ts";
import type { SupplyView } from "../supply.ts";
import { writeDropSky } from "./supply-sky.ts";
import type { ClientSession, RemoteSample } from "../session.ts";
import type { CameraBody } from "../camera-body.ts";
import { FAR_FROM, farPlane, type Camera } from "./camera.ts";
import type { EyeView } from "./sat-eye.ts";
import { looksFar } from "../assets/tiers.ts";
import { Characters, riderFitScratch, seatScratch, type RiderFit, type VehicleRenderPose, type VehicleSeatPose } from "./characters.ts";
import { exhaustPhase } from "./suit-finish.ts";
import type { Blasts } from "./blasts.ts";
import type { Splashes } from "./splashes.ts";
import type { SplashMeshes } from "./splash-meshes.ts";
import { Fires } from "./fires.ts";
import { FireLights } from "./fire-lights.ts";
import { Mirage } from "./mirage.ts";
import { Clouds } from "./clouds.ts";
import { Dropped } from "./dropped.ts";
import type { FarSource } from "./far.ts";
import { FrameBudget } from "./budget.ts";
import type { FarCity, CitySource } from "./farcity.ts";
import type { CityBlocks, BlocksSource } from "./cityblocks.ts";
import type { FarLandmarks } from "./farlandmarks.ts";
import { CrownCover } from "./cover.ts";
import { FarNodes, familyOf, type FarNodeSource } from "./farnodes.ts";
import { Hiding } from "./hide.ts";
import type { NearCity } from "./nearcity.ts";
import { DRY_AT, DRY_LANES, FAR_LOOK_AT, FAR_LOOK_NEAR, FAR_LOOK_NONE, FAR_LOOK_ON, MADE_AT, OPTIC_AT, OPTIC_HEAT } from "./packet.ts";
import { SLOT_HEAD } from "../../../shared/anim/human.ts";
import { FACE_ROWS } from "../../../shared/people/faces.ts";
import { HAIR_ROWS } from "./hair-motion.ts";
import { BONE_FLOATS, GLASS_AT, DRAW_BENT, DRAW_BLEND, DRAW_EMISSIVE, DRAW_CUTOUT, DRAW_GROUND, DRAW_ONE_BONE, DRAW_PLAIN, DRAW_SKINNED, FRAME, FramePacket, InstanceWriter, MAX_BONES, MAX_TILES, PASS_FAR, PASS_NEAR, TRANSIENT_BUFFER, groupCasters, markJoins, texturedFlags, quadIndexCount, SHORE_AT } from "./packet.ts";
import { MADE_MARK, WorldFinishes, citySurface, finishTaps, surfaceCity } from "./world-surfaces.ts";
import { FIELD_PHASE, fieldPhase } from "./tek-field.ts";
import { madePhase, materialIndex, noMade, texgenBytes } from "../texgen/layers.ts";
import type { Wants } from "../texgen/engine.ts";
import { FinishNear, NEAR_FRONT, NEAR_GLASS, NEAR_MADE, NEAR_WALL } from "./finish-near.ts";
import { FacadeAtlases } from "./facade.ts";
import { UNDERWATER_DIM, UNDERWATER_VIEW } from "./shading.ts";
import { FADE_FROM, FADE_SHARE, SKY_ASKED, SKY_MATERIAL, VIEW_FADE, airFrame } from "./atmosphere.ts";
import type { FarShadow } from "./farshadow.ts";
import { Cascades } from "./shadow.ts";
import { shadowBytes } from "./shadowtext.ts";
import { LampView } from "./lamp.ts";
import { ParkedContacts, contactFrame } from "./contact.ts";
import { feedShare } from "./feed.ts";
import { lightBytes, lightSamples, opticFrame, postFrame, sceneSize, type Optic } from "./post.ts";
import { lampsOn, skyShown } from "./surface.ts";
import { SKY_SIZE, SKY_SLICES, flatLight, skyFrame, theSky } from "./sky.ts";
import { TerrainLod } from "./terrain.ts";
import type { MapLandmark } from "../../../shared/world/mapfile.ts";
import type { MotionSource } from "./motion.ts";
import { EYE_CODE, Frame, walk, type Pass, type PassRow } from "./pass.ts";
import type { Probe } from "../probe.ts";
import { Casting } from "./casting.ts";
import { AirSupportPass } from "../dash-load.ts";
import type { Orbs } from "./passes/orb.ts";
import type { MapEventPass } from "./passes/map-events.ts";
import type { TeleportPass } from "./passes/teleports.ts";
import type { MapEventsCode, MapEventsShown } from "../mapevent/shown.ts";
import type { IonPass } from "./passes/ion.ts";
import type { OrbScreen, writeOrb } from "./orb.ts";
import type { ScreenPlayer } from "../video/player.ts";
import { Water } from "./passes/water.ts";
import { FarLayers } from "./passes/far-layers.ts";
import { LooseEntities } from "./passes/loose-entities.ts";
import { Occlusion } from "./passes/occlusion.ts";
import { CHUNK_CELLS, HIDDEN, NODE_BUFFERS, NearStore } from "./passes/near-store.ts";
import { MovingStatics } from "./passes/moving-statics.ts";
import { Ghost } from "./passes/ghost.ts";
import { Things, type Thing } from "./passes/things.ts";
import type { Screens } from "./passes/screens.ts";
import type { TideEyes } from "./passes/tide-eyes.ts";
import { Prints } from "./prints.ts";
import type { EditionPrint } from "../../../shared/people/doc.ts";
import { CUTOUTS, Draws, NEAR_BUCKETS, type Cutouts } from "./draws.ts";

export interface RenderWorld {
  /** Chooses the data-defined city surface palette; no terrain or geometry changes. */
  readonly mapId?: string;
  readonly tideEyes?: readonly TideEyeSite[];
  /** The map's orbs (shared/world/orb.ts), drawn by their own pass at any distance. */
  readonly orbs?: readonly OrbSite[];
  readonly dims: MapDims;
  readonly hf: Heightfield;
  readonly structs: StructureStore;
  /** Resource nodes, drawn as structures are. */
  readonly nodes?: StructureStore;
  /** Other bases past the near rows, drawn as blocks (far.ts). */
  readonly far?: FarSource;
  /** The word of the cut tree in a slot of `nodes` (shared/world/nodes.ts NodeField.cutAt), or 0. */
  readonly cutAt?: (chunk: number, slot: number) => number;
  /** Trees, rocks and bushes past the near node field (farnodes.ts). */
  readonly farNodes?: FarNodeSource;
  /** The map's own buildings past the near rows (farcity.ts). It may come after the first frame, and is drawn from then on. */
  readonly city?: CitySource;
  /** The map's tops as they come, of which the city past what the far city draws is drawn as blocks (cityblocks.ts). */
  readonly tops?: BlocksSource;
  /** The map's statics that move when used, where it has any (motion.ts). */
  readonly motion?: MotionSource;
  /** The map's landmarks, drawn far from their far meshes with the far city (farlandmarks.ts). */
  readonly landmarks?: readonly MapLandmark[];
}

/** Scene.showFelled, which says what each is. */
export type ShowFelled = (cam: Camera, form: number, x: number, y: number, z: number, yaw: number, word: number, pose: ArrayLike<number>, side: number, heat: number, level: number, rise?: number, leaves?: number) => void;

/**
 * The fields' pass as a scene holds it (passes/fields.ts): what it draws, the light the nearest orb casts (orb.ts
 * OrbCast), and the water's colour seen from under it (`deepColor`).
 */
export interface FieldPass extends Required<Pass> {
  canopies?(f: Frame, bones: Uint16Array, count: number): void;
  seen: FieldsSeen | null;
  orbLight: Float64Array | null;
  deep: ArrayLike<number> | null;
}

/** The viewer's own body, which is not among the remote entities. */
export interface OwnBody {
  kind: number;
  /** World position of its origin. */
  x: number;
  y: number;
  z: number;
  /** Radians. */
  yaw: number;
  readonly state: AnimState;
  /** The moment to pose it at, in ticks. */
  tick: number;
  /** Drawn over everything, without its head. */
  firstPerson: boolean;
  /** Turned as a whole on a stand, as the creator shows it: its feet turn with it. */
  turntable?: boolean;
  /** Six colour regions. Zero leaves the species' own. Used when it has no look. */
  readonly colors: Uint8Array;
  look: Uint8Array | null;
  /** Laid out as EntityStore.gear. */
  readonly gear: Uint16Array;
  id: number;
  generation?: number;
  vehicle?: VehicleRenderPose;
  /** The seated local pilot remains a remote body; hide only its head in cockpit view. */
  cockpitActor?: number;
  attachment?: { host: number; slot: number; generation: number };
  /** Knocked down, lying as its ragdoll. */
  down?: boolean;
  /** What it wears in its wardrobe, WORN_LENGTH numbers as EntityStore.wardrobes, while `dressed`. */
  readonly wardrobe?: Uint32Array;
  dressed?: boolean;
  /** Each armour slot's dye, as Inventory.dyeOf packs it; 0 for none. */
  readonly armorDye?: Uint32Array;
}

/** Metres the far depth range of a frame with one begins at, through a sight: the lit tiers' split (tiers.ts). */
const WINDOW_SPLIT = 384;
/** The zoom from which a sight's focus has the terrain's fine window, the ground round the body unseen (D1087). */
const TERRAIN_FOCUS = 8;
const MISSING_MESH = "core:missing";
const QUAD_INDICES = "quad indices";
const NEAR = 1 << PASS_NEAR;
const FAR = 1 << PASS_FAR;
const NO_SHOTS: readonly ShotEnd[] = [];
const NO_EYES: readonly TideEyeSite[] = [];
/** A body in the viewer's own body's seat or arms (Scene.mountOf). */
const MOUNT_OWN = -2;
/** A survivor that drew its finest level last frame ranks for it as if this share as far, so two near one place do not swap it each frame. */
const FINEST_KEPT = 0.8;
/** The bones a survivor whose head is drawn finest may take past its thirty: its face rows, and long hair's guide rows. */
const EXTRA_ROWS = FACE_ROWS + HAIR_ROWS;

/** The index among the remote entities, which are sorted by id, of the one with this id, or -1. */
export function indexOfId(remote: RemoteSample, id: number): number {
  let lo = 0;
  let hi = remote.count - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const at = remote.id[mid]!;
    if (at === id) return mid;
    if (at < id) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}



export class Scene {
  readonly packet = new FramePacket();
  readonly terrain: TerrainLod;
  /**
   * Metres to the end of the view: the tier's (Tier.viewDistance), or what is set here, as tests and tools hold it. The
   * ground, the sea, lakes, parts and the city's blocks are not drawn past it, the haze and low poly's fog end there, and
   * the camera's far plane is set from it (camera.ts farPlane). The tier's view is a distance along the ground: it grows
   * with the camera's height (alongGround), so flying up does not shrink the ground in view.
   */
  get viewDistance(): number {
    return this.heldView > 0 ? this.heldView : this.alongGround(this.eyeNow ? this.eyeNow.reach : this.assets.tier.viewDistance);
  }

  /**
   * Whether the camera is the uplink's eye straight down (sat-eye.ts), which the app sets: the whole picture is drawn
   * and nothing in it fades, the depth ranges split at half its height, and one shadow cascade, or none, is fitted round
   * the picture. Off, every frame is drawn as before.
   */
  eye = false;
  listener: ClientSession | null = null;
  /** The eye's view this frame, or null. */
  private eyeNow: EyeView | null = null;

  /**
   * The distance from the camera that reaches `metres` along the ground below it. Everything is culled by its distance
   * from the eye, a sphere, which meets the ground in a smaller circle the higher the eye is: from 3 km up a 4 km reach
   * met it 2.6 km out.
   */
  alongGround(metres: number): number {
    return Math.hypot(metres, this.lift);
  }

  /** The camera's height over the ground under it, set each frame. */
  private lift = 0;
  /** Whether the last frame drew its far range at half a side (begin): it keeps to that until the eye is well past the line. */
  private farHalfOn = false;

  /**
   * Metres from the eye where what is drawn starts to fade into the sky, along the ground as the view is: at FADE_SHARE
   * of the tier's view, and no later than FADE_FROM (atmosphere.ts). A view a test or tool holds fades over its last fifth.
   */
  get fadeFrom(): number {
    if (this.heldView > 0) return this.heldView * VIEW_FADE;
    if (this.eyeNow) return this.alongGround(this.eyeNow.fade);
    return this.alongGround(Math.min(this.assets.tier.viewDistance * FADE_SHARE, FADE_FROM));
  }

  set viewDistance(metres: number) {
    this.heldView = metres;
  }

  private heldView = 0;
  /** Hour of the day, 0..24. It sets the sun's position and the brightness. */
  hour = 12;
  /**
   * Where a sight that magnifies is on, x and z (NaN for none), which the app sets: the far trees round it come as if near,
   * and from TERRAIN_FOCUS times the fine ground is round it (D1087).
   */
  focusX = NaN;
  focusZ = NaN;
  /** The near trees' hand-over band's scale this frame: a sight's zoom, else 1 (D1090). */
  private handScale = 1;
  /** What a visor does to the picture this frame (post.ts opticFrame, D1080), which the app sets. */
  readonly optic: Optic = { mode: 0, gain: 1, grain: 0, feed: false, signal: 1, burst: 0 };
  /** The height of the view in pixels. With the field of view, it says how large a level's error is on screen. */
  viewHeight = 720;
  /** The canvas in its own pixels, which the light target takes and bloom's levels are counted from, and whether it draws more than the screen's own (post.ts). */
  canvasWidth = 1280;
  canvasHeight = 720;
  supersampled = false;
  /** The share of the canvas a side a frame with a light target draws its scene at before the governor's steps (post.ts sceneShare). The app sets it. */
  share = 1;
  /** The share of that share the governor leaves (governor.ts `share`): the scene smaller in the same light target. */
  governed = 1;
  /** Whether this frame is drawn with the page's other effects off (FramePacket.alternate). */
  alternate = false;
  /** The time of this frame, in milliseconds, for what the asset library waits on and how far the clouds have blown. */
  now = 0;
  /** The effects, once their code has come (effects-load.ts); null before. Made on the first frame after it has. */
  get fx(): SceneEffects | null { return this.effects(); }
  private made: SceneEffects | null = null;
  /** Frames built, the second of which asks for the effects' code. */
  private builds = 0;
  /** Hits' numbers struck before the damage numbers came. */
  private readonly heldHits = new HeldHits();
  /** Where Feedback strikes a hit's number: the damage numbers, or what keeps it until they come. */
  get damageTo(): DamageSink { return this.effects()?.damage ?? this.heldHits; }
  // For tests and tools, which have the effects' code from the start: the client reads them through `fx`.
  /** Damage numbers (damage-numbers.ts): struck by Feedback, drawn as detail cards over everything else. */
  get damage(): DamageNumbers { return this.effects()!.damage; }
  /** Columns of dust over collapses told from afar, which the app hands on as they come (dust-columns.ts). */
  get dust(): DustColumns { return this.effects()!.dust; }
  /** The scene draws rocket flames, smoke and blasts. */
  get blasts(): Blasts { return this.effects()!.blasts; }
  /** The water each hit throws into the air, among the details. */
  get splashes(): Splashes { return this.effects()!.splashes; }
  /** The screens on props (passes/screens.ts), which the app tells each frame what each type shows. */
  get screens(): Screens { return this.effects()!.screens; }
  /** Trees falling that this client felled or saw fall (tree-fall.ts). */
  get treeFalls(): TreeFalls { return this.effects()!.treeFalls; }
  /** On a lit tier, the dome is drawn as the table alone and nothing is hazed, as the rasterizer draws: for checks that hold a GPU to it. */
  plainSky = false;
  /**
   * Where an opaque step's cut-out draws go among its other draws: "last", after them all, so that a tiled GPU can
   * reject the cut-out pixels an opaque surface hides before it shades them; "made", as they were made; "first", before
   * them all, where it can reject none but those the ground hides; "none", left out. The device page sets them side by
   * side, and prices the cut-outs by the last two.
   */
  get cutouts(): Cutouts {
    return this.put.cutouts;
  }
  set cutouts(to: Cutouts) {
    this.put.cutouts = to;
  }
  /**
   * Whether a frame leaves out what something drawn in it wholly hides (hide.ts), and whether an opaque step's draws go
   * nearest first, the ground after them. A page turns either off for a before and after (passes.ts).
   */
  get hide(): boolean { return this.occlusion.on; }
  set hide(on: boolean) { this.occlusion.on = on; }
  /** Whether the bases' own walls and ceilings hide what is behind them (base-occluders.ts). Off for a before and after. */
  get plating(): boolean { return this.nearStore.plating; }
  set plating(on: boolean) { this.nearStore.plating = on; }
  get nearFirst(): boolean {
    return this.put.nearFirst;
  }
  set nearFirst(on: boolean) {
    this.put.nearFirst = on;
  }
  /** The light of the street lamps that still work (street-lamps.ts). */
  readonly streetLamps: StreetLamps;
  readonly roadLighting: RoadLighting;
  /** Fire that burns where it stands: wrecks ablaze and lit campfires, torches and hearths (fires.ts). */
  readonly fires: Fires;
  /** The light fire throws on what is near it: the fires' and the blasts' (fire-lights.ts). */
  readonly fireLights = new FireLights();
  /** The air's waver over fires and blasts near the eye (mirage.ts). */
  readonly mirage = new Mirage();
  // The particles held back to go between the cooling fires of blasts and before them (showDetails): the next card and
  // the end of them, and the damage numbers' run and depth ranges, which then go over them.
  private readonly veil = { held: false, next: 0, end: 0, numbers: 0, count: 0, passes: 0 };
  /** Draws the particles held back that are `far` metres off or farther, and with `far` 0 the rest of them and the damage numbers. */
  private readonly veiled = (far: number): void => {
    const v = this.veil;
    if (!v.held) return;
    const to = far > 0 ? Math.max(v.next, v.end - this.details.nearer(far)) : v.end;
    this.put.drawDetails(v.next, to - v.next, DRAW_BLEND, NEAR);
    v.next = to;
    if (far > 0) return;
    this.put.drawDetails(v.numbers, v.count, DRAW_BLEND, v.passes);
    v.held = false;
  };
  /** The wires between the utility poles still standing (street-wires.ts). */
  eeLane?: import("./ee-lane.ts").EeLane;
  readonly streetWires: StreetWires;
  /** What hides what this frame. */
  readonly hiding = new Hiding();

  /** Pack mesh index per content index. */
  readonly meshOfKind: Uint16Array;
  /** Region 0 colour per content index. */
  readonly colorOfKind: Uint8Array;
  /** Per node form, its pack mesh or HIDDEN, its region 0 colour, and its size in SIZE_UNITS. */
  private readonly meshOfForm: Uint16Array;
  private readonly colorOfForm: Uint8Array;
  private readonly sizeOfForm: Uint8Array;
  /** Per form, its place among its tree's cut heights, 0 for a form that is no cut tree's (shared/world/nodes.ts). */
  private readonly cutOfForm: Uint8Array;
  /** Per node form, the largest size of its kind, in SIZE_UNITS. */
  private readonly mostOfForm: Uint8Array;
  /** Per mesh a blade may cut, its column (fell-cut.ts fellColumn), COLUMN_FLOATS each: all 0 for any other. */
  private readonly fellOfMesh: Float32Array;
  /**
   * Per mesh, the largest size a node draws it at, as a multiple of its modelled size, or 1. Its shadows' levels and its far
   * textures are chosen for its distance divided by this, as if every node of it were that size.
   */
  private readonly reachOfMesh: Float32Array;
  /** 1 for kinds drawn with their pitch as well as their yaw. */
  private readonly pitched: Uint8Array;
  /** Per mesh, DRAW_GROUND where a kind of paint on the ground is drawn with it, which casts no shadow; else 0. */
  private readonly groundFlags: Uint16Array;
  /** Per mesh, DRAW_BENT where a bent kind is drawn with it (bend.ts), else 0; and per kind, 1 for a bent one. */
  private readonly bentFlags: Uint32Array;
  private readonly bentKind: Uint8Array;
  /** Per mesh, what a static's distance is divided by when its level is chosen: 1, or less for a coarse kind's. */
  private readonly reachOfStatic: Float32Array;
  /** Per species. The size a newborn is drawn at, as a share of a grown one. */
  readonly birthScale: Float32Array;
  /** Shots in the air, and the moment to draw them at, in ticks. The app sets both. Given here, the shots find their meshes among this scene's assets. */
  get shots(): Shots | null { return this.shotsDrawn; }
  set shots(shots: Shots | null) {
    this.shotsDrawn = shots;
    if (shots) {
      shots.bind(this.assets);
      shots.fire = this.made?.blasts ?? null;
    }
  }
  private shotsDrawn: Shots | null = null;
  /** The soul balls' shows (client/core/soul-show.ts), which come after the first frame (soul-late.ts). Until then none is drawn. */
  static soul: { SoulShow: typeof SoulShow } | null = null;
  /** The soul balls' shows, which the app sets once their code has come: drawn after every body is posed, and their light in the details. */
  get soulShow(): SoulShow | null { return this.souled; }
  set soulShow(show: SoulShow | null) {
    this.souled = show;
    show?.bind(this.assets);
    if (show) show.stream.on = this.soulsOn;
  }
  private souled: SoulShow | null = null;
  /** The soul balls' light streams and trails, as cards; null until their code has come. */
  get soulStream(): SoulStream | null { return this.souled?.stream ?? null; }
  /** Whether a soul ball's light is drawn: its stream, its trail and its pops (passes.ts "souls"). */
  get souls(): boolean { return this.soulsOn; }
  set souls(on: boolean) {
    this.soulsOn = on;
    if (this.souled) this.souled.stream.on = on;
  }
  private soulsOn = true;
  /** Things meeting water, which the app finds (water-hits.ts): the passes read them from the frame, the details here. */
  get waterHits(): WaterHitRing | null { return this.hitsRing; }
  set waterHits(ring: WaterHitRing | null) {
    this.hitsRing = ring;
    this.details.hits = ring;
    if (this.made) this.made.splashes.hits = ring;
    if (this.splashMeshes) this.splashMeshes.hits = ring;
  }
  private hitsRing: WaterHitRing | null = null;
  shotTick = 0;
  /**
   * The water mesh pass loads after the first frame.
   * Until then a hit is drawn by its particles alone, whole.
   */
  static splash: { SplashMeshes: typeof SplashMeshes } | null = null;
  /** What draws one side of a cut tree on a bone of its own, once its code has come (fell-late.ts). */
  static felled: ((scene: Scene, ...side: Parameters<ShowFelled>) => void) | null = null;
  /** The water each hit throws up as meshes, on the tiers that draw them, once its code has come. */
  splashMeshes: SplashMeshes | null = null;
  /** Whether hits throw water up, which a page turns off for a before and after (passes.ts "splash"). */
  get splashing(): boolean { return this.splashOn; }
  set splashing(on: boolean) {
    this.splashOn = on;
    if (this.made) this.made.splashes.on = on;
    if (this.splashMeshes) this.splashMeshes.on = on;
  }
  private splashOn = true;
  /** The prints on garments (prints.ts): their pictures on the card, and the layer each wearer's instance names. */
  readonly prints: Prints;
  /** The print of garment edition `edition` (shared/people/doc.ts), null for none or an edition not known here. */
  editionPrint: ((edition: number) => EditionPrint | null) | null = null;
  /** Whether what burns is drawn, which a page turns off for a before and after (passes.ts "bursts"). */
  get bursts(): boolean { return this.burstsOn; }
  set bursts(on: boolean) {
    this.burstsOn = on;
    if (this.made) this.made.blasts.on = on;
    this.details.muting = !on;
  }
  private burstsOn = true;
  /** Whether fire that stands is drawn, its flames, smoke and embers (passes.ts "fires"). */
  get burning(): boolean { return this.fires.on; }
  set burning(on: boolean) { this.fires.on = on; }
  /** What assets there are and which are loaded. */
  readonly assets: Assets;
  private readonly trisOfMesh: readonly (readonly number[])[];
  private readonly radiusOfMesh: Float32Array;
  /** Per material, the flags of a draw with it, and 1 for bark: a tree's trunk and limbs. */
  private readonly materialFlags: Uint8Array;
  /**
   * Per mesh, a standing tree's levels that cut out its leaves, a bit each (a palm's fronds among them); 0 for any other
   * mesh, a car whose glass cuts out or a bush (Scene.castable).
   */
  private readonly foliageOf: Uint16Array;
  private readonly barkOf: Uint8Array;
  /** What a frame may spend, what it has, and the squeeze crowns near are drawn at (budget.ts). */
  readonly budget = new FrameBudget();
  /** Per mesh, 1 for a standing tree's, whose crown gives to the budget and whose trunk does not. */
  private readonly treeOf: Uint8Array;
  /**
   * Per mesh, the flags a draw of it in palette colours carries besides its own: DRAW_PLAIN for a landmark's, whose flat
   * levels are its art's own colours and take neither the world finish nor the checker, and for a vehicle's that a static
   * draws (a marina's moored hulls, content/docks.ts), as the vehicle itself is drawn.
   */
  readonly flatFlags: Uint16Array;
  /** Per structure kind, five bytes: the palette colours of its mesh's regions 1 to 5 (StructureDef.colors), 0 where it gives none. */
  private readonly regionsOfKind: Uint8Array;
  /** Per mesh and level, the triangles of its sections drawn with bark and of its cut-out ones. */
  private readonly trunkTris: number[][];
  private readonly leafTris: number[][];
  private readonly streetDraws: StreetDraws;
  readonly street: StreetReflections;
  finishGloss = DEFAULT_FINISH_GLOSS;
  roadFinish = DEFAULT_ROAD_FINISH;
  private readonly world: RenderWorld;
  /** The most indices of quads the card has been sent levels for, 16-bit and 32-bit, as the shell holds them once for all. */
  private readonly quadIndices = [0, 0];
  private quadsReserved = 0;
  /** The farthest any body's posed vertex gets from where its first bone puts its origin, short of its own mesh and offset. */
  private readonly bodySlack: number;
  readonly transient: InstanceWriter;
  private readonly transientF32: Float32Array;
  private readonly transientU16: Uint16Array;
  /** The materials whose pictures the dome and the sea draw, or -1 where the pack has none. */
  private readonly skyMaterial: number;
  private readonly finishes: WorldFinishes;
  /** How near the eye each finish, wall, front and glass comes, which sizes what the finishes and the facades ask for. */
  readonly finishNear: FinishNear;
  /** The keeper of the slots of the materials made from recipes (texgen/slots.ts), once it has come with the engine; and how near each material is, of the look's distances. */
  wants: Wants | null = null;
  private readonly nearMade: Float32Array;
  private readonly facades: FacadeAtlases;
  readonly characters: Characters;
  private readonly vehicleSeats: (VehicleSeatPose | undefined)[] = new Array(MAX_VIEW);
  /** What vehicleSeats points into, a pose a slot, and the own body's seat. */
  private readonly seatPoses: VehicleSeatPose[] = [];
  private readonly ownSeat = seatScratch();
  private readonly ownRiderFit = riderFitScratch();
  private readonly riderFits: (RiderFit | undefined)[] = [];
  /** Scratch for a remote vehicle's pose, which Characters keeps none of. */
  private readonly vehiclePose: VehicleRenderPose = { pitch: 0, roll: 0, steering: 0, wheelAngle: 0 };
  /** Small details: feathers knocked loose, dust thrown up. */
  readonly details: Details;
  /** Smoke and gas: each prop/cloud drawn as puffs over its reach, with the details (clouds.ts). */
  readonly clouds: Clouds;
  /** A bag of one stack, drawn as its item lying (dropped.ts). */
  private readonly dropped: Dropped;
  /** Null draws no body for the viewer. The app sets it before build(). */
  own: OwnBody | null = null;
  /** What a stat sheet asks of the figure (figure-load.ts), which the app sets before build(); null for none. */
  figure: FigureAsk | null = null;
  /** Index of an entity to leave out of the remote bodies, because `own` is that body as the viewer predicts it (a mount). -1 for none. */
  skip = -1;
  /** A remote body drawn without its head: the viewer's own corpse, which the camera rides (view/fallen.ts). */
  headless = -1;
  private readonly seatAt = new Float64Array(SEAT_FLOATS);
  /** By remote entity this frame: whether it rides in a seat, and the rows of that seat's turn (Characters.seat). */
  /** Per body this frame: 1 for one astride the seat that steers its creature, 2 for a passenger astride, else 0. */
  private readonly seated = new Uint8Array(MAX_VIEW);
  private readonly seats: SeatLists;
  /** A kind's mesh's half length along its way, 0 until its bounds have come: what contact takes a long body's length from. */
  private readonly halfLength = (kind: number): number => {
    const m = this.meshOfKind[kind];
    return m === undefined || m === HIDDEN ? 0 : (this.assets.manifest.meshes[m]?.half[2] ?? 0);
  };
  private readonly hideVehicleContact = (id: number) => (this.souled?.hidden.has(id, this.now) ?? false) || this.characters.formingVehicle(id);
  /** What contact reads of the registry: bodies' sizes and vehicles' (contact.ts). */
  private readonly parkedContacts: ParkedContacts;
  private readonly sizes: Pick<Registry, "bodyRadius" | "bodyHeight" | "tamedMove" | "vehicle" | "sportItem" | "sportBall">;
  private readonly seatTurn = new Float64Array(MAX_VIEW * 9);
  /**
   * The bodies in view this frame: which remote entity each is, its place (x, y, z, yaw), whether it gets only one bone,
   * the remote entity whose seat or arms it is in (-1 for none, MOUNT_OWN for the viewer's own body), and whether it
   * sits astride a saddle there. A body in a seat stands at its mount's place until the seat is found.
   */
  private readonly bodyFrom = new Uint16Array(MAX_VIEW);
  private readonly bodyAt = new Float64Array(MAX_VIEW * 4);
  private readonly bodyRigid = new Uint8Array(MAX_VIEW);
  private readonly bodyMount = new Int16Array(MAX_VIEW);
  private readonly bodyRides = new Uint8Array(MAX_VIEW);
  /** By remote entity: its number among the bodies in view, or -1. */
  private readonly viewed = new Int16Array(MAX_VIEW);
  /** Scratch for sorting them: survivors and the viewer's mount before the rest, then by distance, with the body's number in the low bits. */
  private readonly bodyOrder = new Uint32Array(MAX_VIEW);
  /** Each body's place among the survivors in view, nearest on screen first (rankNear), MAX_VIEW for any other. */
  private readonly bodyRank = new Uint16Array(MAX_VIEW);
  private readonly faceReserve = new Uint8Array(MAX_VIEW);
  private readonly mountState = new AnimState();
  private readonly state = new AnimState();
  /** The characters' draws, given their depth ranges once their instances are written (bodyPasses). A one-bone draw's offset holds its stand-in's first bone. */
  private readonly drawBody = (mesh: number, lod: number, first: number, count: number, flags: number, layer: number, standIn: number, hide: number, made: number, sweep?: number): void => {
    // A body that shimmers or digitizes carries it on its own draw, and no other does.
    const glow = this.characters.glowNow, digit = this.characters.digitNow;
    if (glow > 0) this.characters.glowOf(glow, this.put.glow);
    if (digit > 0) this.characters.digitOf(digit, this.put.digit, this.put.digitBall);
    this.put.draw(mesh, lod, TRANSIENT_BUFFER, first, count, standIn, sweep === undefined ? 0 : 1, sweep ?? 0, flags, NEAR, 0, layer, lod, 1, hide, made);
    if (glow > 0) this.put.glow.fill(0);
    if (digit > 0) {
      this.put.digit.fill(0);
      this.put.digitBall.fill(0);
    }
  };
  /** Per content index, 1 for a kind a landmark brings, which the far city leaves to the landmark's far mesh. */
  private readonly landmarkKinds: Uint8Array;
  /** The city renderers arrive together after the first frame. */
  static get late(): typeof FarLayers.late { return FarLayers.late; }
  static set late(code: typeof FarLayers.late) { FarLayers.late = code; }
  /** The orbs' pass and their frame lanes (orb-late.ts), which come after the first frame. Until then a scene draws no orb. */
  static orb: { Orbs: typeof Orbs; writeOrb: typeof writeOrb; ScreenPlayer: typeof ScreenPlayer } | null = null;
  private orbs: Orbs | null = null;
  /** The scene every orb is held on, its place in ORB_SCENES, or -1 for the programme; and what its level is scaled by, 0 for dark. */
  orbOnly = -1;
  orbGain = 1;
  /** What the nearest orb's screen holds, from its video player (video/player.ts), or null for the scenes alone. */
  orbScreen: OrbScreen | null = null;
  /** Whether the nearest orb's halo is drawn (passes.ts `orbglow`). */
  orbGlow = true;
  /** Bodies out of view whose shadows may fall in it: which remote entity each is, and its place (x, y, z, yaw). */
  private readonly unseenFrom = new Uint16Array(MAX_VIEW);
  private readonly unseenAt = new Float64Array(MAX_VIEW * 4);
  private readonly unseenMount = new Int16Array(MAX_VIEW);
  /** Linear RGB of the open sky and of deep water. */
  private readonly skyColor = new Float32Array(3);
  private readonly deepColor = new Float32Array(3);
  /** The nearest and farthest depth the clouds' puffs reach this frame. */
  private readonly cloudRange = [0, 0];
  /** What the passes read of the frame, filled by `begin`; the passes in the frame's order; and their hooks, each a walk of them. */
  private readonly frame: Frame;
  /** The packet's writer: every draw of the frame goes through it (draws.ts). */
  readonly put: Draws;
  /** Sun shadows: the cascades and the lamp's view fitted this frame, what casts into them, and the casters (casting.ts). */
  readonly casting: Casting;
  /** The tide eyes' clock and directed poses, which the app sets here and their pass draws by (passes/tide-eyes.ts). */
  eyeSeconds = 0;
  eyeIndexOffset = 0;
  sextantScale = 1;
  eyeHold: number | null = null;
  /** The structures and nodes of the chunks held whole (passes/near-store.ts), whose settings tests and tools set through these. */
  private readonly nearStore: NearStore;
  get near(): NearCity | null { return this.nearStore.near; }
  get cover(): CrownCover { return this.nearStore.cover; }
  get chunkCells(): number { return this.nearStore.chunkCells; }
  /** The map's pieces that shimmer for a moment, as a usable vehicle does (near-store.ts `shine`). */
  set shine(of: NearStore["shine"]) { this.nearStore.shine = of; }
  /** Finds the trees whose crowns stand in the view's way, whose leaves are thinned (near-store.ts `inTheWay`). */
  set inTheWay(find: NearStore["inTheWay"]) { this.nearStore.inTheWay = find; }
  set chunkCells(n: number) { this.nearStore.chunkCells = n; }
  get baseMesh(): boolean { return this.nearStore.baseMesh; }
  set baseMesh(on: boolean) { this.nearStore.baseMesh = on; }
  get nearMesh(): boolean { return this.nearStore.nearMesh; }
  set nearMesh(on: boolean) { this.nearStore.nearMesh = on; }
  get structureDistance(): number { return this.nearStore.structureDistance; }
  set structureDistance(metres: number) { this.nearStore.structureDistance = metres; }
  /** Whether a chunk of pieces is laid out only once it may be seen or cast (NearStore.lazy); off lays out every chunk held. */
  get lazyLayout(): boolean { return this.nearStore.lazy; }
  set lazyLayout(on: boolean) { this.nearStore.lazy = on; }
  /** Milliseconds a frame lays out chunks never laid out (near-store.ts LAY_MS); 0 lays out one a frame, Infinity all. */
  set layOutMs(ms: number) { this.nearStore.layOutMs = ms; }
  /** Last frame's first layouts: chunks laid out, chunks left for a later frame, and their ms (near-store.ts). */
  get layStats(): { readonly first: number; readonly left: number; readonly ms: number } { return this.nearStore.layStats; }
  nodeShakes: NodeShakes | null = null;
  shakeNode(ref: number, nx: number, nz: number, now: number): void { this.nodeShakes?.add(ref, nx, nz, now); }
  hideNode(ref: number, hide: boolean): void { this.nearStore.hideNode(ref, hide); }
  /** The chunks' batches and the rooms' finder, which the rooms' tests read. */
  get batches(): NearStore["batches"] { return this.nearStore.batches; }
  get finder(): NearStore["finder"] { return this.nearStore.finder; }
  /** What hides what, found once the near store has drawn (passes/occlusion.ts). */
  private readonly occlusion: Occlusion;
  /** What is drawn far away: the far city, bases as blocks, the city's blocks, far nodes, and the far shadow (passes/far-layers.ts). */
  private readonly layers: FarLayers;
  get city(): FarCity | null { return this.layers.city; }
  get blocks(): CityBlocks | null { return this.layers.blocks; }
  get landmarks(): FarLandmarks | null { return this.layers.landmarks; }
  get nodesFar(): FarNodes | null { return this.layers.nodesFar; }
  get farShadow(): FarShadow | null { return this.layers.farShadow; }
  /** The sea and the lakes (passes/water.ts). */
  private readonly waters: Water;
  /** The map's moving statics' parts (passes/moving-statics.ts). */
  private readonly movingStatics: MovingStatics;
  /** The viewer's death caches, x, y, z each. Their light joins the supply beacons. */
  readonly beams: number[] = [];
  private readonly placing: Ghost;
  private readonly loose: Things;
  get ghost(): Ghost["ghost"] { return this.placing.ghost; }
  /** The pieces set down and awaited, which the app fills each frame (predict-build.ts). */
  get predicted(): Ghost { return this.placing; }
  get things(): Thing[] { return this.loose.things; }
  set things(list: Thing[]) { this.loose.things = list; }
  /** Entities that are one mesh each, and pieces falling after a removal (passes/loose-entities.ts). */
  private readonly looseEntities: LooseEntities;
  get falling(): Falling | null { return this.fallingNow; }
  set falling(f: Falling | null) {
    this.fallingNow = f;
    if (this.made) this.made.rubble.falling = f;
  }
  private fallingNow: Falling | null = null;
  readonly airSupport: AirSupportPass;
  /** The supply drops live on the map, which their pass draws (passes/supply-drops.ts). */
  get supply(): SupplyView | null { return this.supplyView; }
  set supply(view: SupplyView | null) {
    this.supplyView = view;
    if (this.made) this.made.supplyDrops.view = view;
  }
  private supplyView: SupplyView | null = null;
  /** The map events' code (mapevent-late.ts), which comes once a session is told of one. Until then a scene draws none. */
  static mapEvents: MapEventsCode | null = null;
  /** The turrets' heads, once their code has come (mounts-late.ts). */
  mountPass: Pass | null = null;
  /** Things too heavy to carry, once their code has come (heavy-late.ts). */
  heavyPass: Pass | null = null;
  /** The light along a wielded blade's path, which comes with that code. */
  swordArcs: SwordArcs | null = null;
  /** The late companion pass draws the drones and reserves count cards for their lights. */
  drones: { count: number; draw(f: Frame): void } | null = null;
  wyvernLight: import("./wyvern.ts").WyvernLight | null = null;
  collector: Collector | null = null;
  private readonly jellyKind: number;
  private readonly brontoKind: number;
  private readonly carrierKind: number;
  /** Whether chunk `chunk`'s built pieces are drawn near this frame: laid out, and not left to the far blocks. */
  drawnNear(chunk: number): boolean {
    return this.nearStore.batches.has(chunk) && !(this.layers.far?.isFar(chunk) ?? false);
  }
  /** The map events told and the tick to draw them at, which the app sets (mapevent/part.ts); null before any. */
  mapEventsShown: MapEventsShown | null = null;
  private eventPass: MapEventPass | null = null;
  /** The teleports' show (teleport-late.ts), which its code sets once a session is told of one; null before. */
  teleportPass: TeleportPass | null = null;
  /** The ion strikes' pass, which their code makes once a session is told of one (ion-part.ts); null before. */
  ionPass: IonPass | null = null;
  /** The fields' pass (field-sight.ts), which comes with their code. Until then a scene draws no shell. */
  static fields: ((assets: Assets) => FieldPass) | null = null;
  /** What the fields' pass draws where a tool sets it; else the shots' view of the session's (fields-seen.ts). */
  fieldsSeen: FieldsSeen | null = null;
  private fieldsPass: FieldPass | null = null;
  /** The fields' pass once made, for what measures it. */
  get fieldShells(): FieldPass | null { return this.fieldsPass; }
  readonly palette: Uint8Array;
  get cascades(): Cascades {
    return this.casting.cascades;
  }
  get lamp(): LampView {
    return this.casting.lamp;
  }
  get sunAt(): Float64Array {
    return this.casting.sunAt;
  }
  /** Whether the moon casts through the cascades by night where the tier's shadows say it may, which a bench turns off every other frame (`?ab=moon`). */
  get moonShadows(): boolean {
    return this.casting.moonShadows;
  }
  set moonShadows(on: boolean) {
    this.casting.moonShadows = on;
  }
  readonly passes: readonly PassRow[];
  private hooks!: Required<Pass>;
  /** What times the build while the debug bar is on (debug/spans.ts), and its slots: begin, update, draw, order, close. */
  private probe: Probe | null = null;
  private readonly spans = new Int16Array(5);

  /** With `stream`, `pack` is the boot pack and other levels are asked of the port as they are wanted. */
  /** `opts.farPalms`: the far store draws palms as their frond level, not their solid, for a bench's comparison (farLevelOf). */
  constructor(world: RenderWorld, reg: Registry, pack: Pack, stream?: { manifest: Manifest; port: AssetPort; pages?: readonly Uint8Array[] }, opts: { farPalms?: boolean } = {}) {
    this.world = world;
    this.terrain = new TerrainLod(world.hf);
    this.assets = new Assets(reg, pack, stream?.manifest, stream?.port, stream?.pages);
    // The renderer holds the sky table on every tier.
    this.assets.residency.reserve("sky table", SKY_SIZE * SKY_SIZE * SKY_SLICES * 4);
    const { table, bind } = this.assets;
    const missing = Math.max(0, table.find(MISSING_MESH));
    this.meshOfKind = new Uint16Array(reg.defs.length).fill(missing);
    this.colorOfKind = new Uint8Array(reg.defs.length);
    this.pitched = Uint8Array.from(reg.defs, (d) => (d?.type === "prop" && d.pitched ? 1 : 0));
    this.birthScale = reg.birthScale;
    this.seats = reg;
    this.jellyKind = reg.index.get("core:cnidaria") ?? -1;
    this.brontoKind = reg.index.get("core:bronto") ?? -1;
    this.carrierKind = reg.index.get("core:grayzer") ?? -1;
    this.sizes = reg;
    this.parkedContacts = new ParkedContacts(reg);
    this.groundFlags = new Uint16Array(table.count);
    this.bentFlags = new Uint32Array(table.count);
    this.bentKind = Uint8Array.from(reg.defs, (d) => (d?.type === "structure" && d.bent ? 1 : 0));
    this.reachOfStatic = new Float32Array(table.count).fill(1);
    this.regionsOfKind = new Uint8Array(reg.defs.length * 5);
    const vehicleMeshes = new Set<number>();
    for (let k = 1; k < reg.defs.length; k++) {
      const d = reg.defs[k]!;
      if (!("mesh" in d)) continue;
      // A landmark's collision is drawn by its cells, and is nothing itself.
      if (d.type === "structure" && d.mesh === "none") {
        this.meshOfKind[k] = HIDDEN;
        continue;
      }
      // A body drawn in parts has no one mesh. The characters draw it.
      const mesh = bind.mesh(d.id, d.type === "species" ? "body" : "mesh");
      this.meshOfKind[k] = mesh >= 0 ? mesh : missing;
      this.colorOfKind[k] = d.color;
      if (mesh >= 0 && d.type === "structure" && d.paint) this.groundFlags[mesh] = DRAW_GROUND;
      if (mesh >= 0 && d.type === "structure" && d.bent) this.bentFlags[mesh] = DRAW_BENT;
      // A static whose levels are chosen farther off than it stands: every static of its mesh is (StructureDef.coarse).
      if (mesh >= 0 && d.type === "structure" && d.coarse) this.reachOfStatic[mesh] = Math.min(this.reachOfStatic[mesh]!, 1 / d.coarse);
      if (d.type === "structure" && d.colors) this.regionsOfKind.set(d.colors, k * 5);
      // A piece of a material made from a recipe says so in its last two regions (world-surfaces.ts ownVertex).
      if (d.type === "structure" && d.made && !d.colors) {
        this.regionsOfKind[k * 5 + 3] = MADE_MARK;
        this.regionsOfKind[k * 5 + 4] = materialIndex(d.made);
      }
      if (mesh >= 0 && d.type === "structure" && d.mesh !== "shape") {
        const of = reg.defs[reg.index.get(d.mesh) ?? 0];
        if (of?.type === "species" && of.vehicle) vehicleMeshes.add(mesh);
      }
    }
    const forms = nodeForms(reg);
    this.meshOfForm = new Uint16Array(forms.count).fill(HIDDEN);
    this.colorOfForm = new Uint8Array(forms.count);
    this.sizeOfForm = forms.size;
    this.cutOfForm = forms.cut;
    this.mostOfForm = forms.most;
    this.reachOfMesh = new Float32Array(table.count).fill(1);
    this.treeOf = new Uint8Array(table.count);
    this.fellOfMesh = new Float32Array(table.count * COLUMN_FLOATS);
    for (let f = 1; f < forms.count; f++) {
      const kind = forms.kind[f]!;
      // A variant whose mesh no pack has yet stands as its kind's own mesh. What is left of a used-up node is not drawn.
      // A cut tree is drawn as the mesh it stood as, clipped; its cut forms come after the form it stood as.
      const own = forms.mesh[f] === "" ? -1 : table.find(forms.mesh[f]!);
      const mesh = forms.cut[f]! > 0 ? this.meshOfForm[forms.whole[f]!]! : own >= 0 ? own : forms.depleted[f] === 1 ? HIDDEN : this.meshOfKind[kind]!;
      this.meshOfForm[f] = mesh;
      this.colorOfForm[f] = this.colorOfKind[kind]!;
      if (mesh === HIDDEN) continue;
      this.reachOfMesh[mesh] = Math.max(this.reachOfMesh[mesh]!, forms.most[f]! / SIZE_UNITS);
      const def = reg.defs[kind];
      if (def?.type === "node" && familyOf(def) === 0 && forms.depleted[f] === 0) this.treeOf[mesh] = 1;
      if (forms.cutSteps[f]! > 0 && this.fellOfMesh[mesh * COLUMN_FLOATS + 4] === 0) fellColumn(forms.parts.box, forms.parts.start[f]! * 6, forms.parts.start[f + 1]! * 6, forms.size[f]! / SIZE_UNITS, forms.stem[f]!, this.fellOfMesh, mesh * COLUMN_FLOATS, FELL_CORES[forms.mesh[f]!]);
    }
    this.streetDraws = new StreetDraws(stream?.manifest ?? pack.header, pack.header.rigs);
    this.street = new StreetReflections(reg, pack.palette, forms, { meshes: (stream?.manifest ?? pack.header).meshes, kinds: this.meshOfKind, forms: this.meshOfForm });
    // A landmark's definitions and meshes are in its namespace, and its definitions are the map's own (withContent).
    const landmarks = new Set([...reg.own].map((k) => reg.defs[k]!.id.split(":")[0]));
    this.landmarkKinds = landmarkKinds(reg);
    this.flatFlags = Uint16Array.from(this.assets.manifest.meshes, (m, mesh) => (landmarks.has(m.id.split(":")[0]) ? DRAW_PLAIN | (m.seeThrough ? DRAW_BLEND : 0) : vehicleMeshes.has(mesh) ? DRAW_PLAIN : 0));
    this.trisOfMesh = table.tris;
    this.radiusOfMesh = table.radius;
    this.materialFlags = new Uint8Array(table.materials.length);
    this.barkOf = new Uint8Array(table.materials.length);
    this.trunkTris = table.sections.map(() => []);
    this.leafTris = table.sections.map(() => []);
    this.foliageOf = new Uint16Array(table.sections.length);
    this.learn(table.sections.map((_, mesh) => mesh));
    this.casting = new Casting(this.packet, this.assets, this.terrain, this.hiding, { materialFlags: this.materialFlags, bentFlags: this.bentFlags, trisOfMesh: this.trisOfMesh, radiusOfMesh: this.radiusOfMesh, foliageOf: this.foliageOf });
    const jelly = this.assets.manifest.meshes.findIndex(m => m.id === "core:cnidaria");
    if (jelly >= 0) this.flatFlags[jelly] = DRAW_BLEND;
    this.put = new Draws(this.packet, this.assets, this.budget, { groundFlags: this.groundFlags, bentFlags: this.bentFlags, flatFlags: this.flatFlags, materialFlags: this.materialFlags, barkOf: this.barkOf, treeOf: this.treeOf, trisOfMesh: this.trisOfMesh });
    this.transient = new InstanceWriter(this.packet.transient);
    const t = this.packet.transient;
    this.transientF32 = new Float32Array(t.buffer, t.byteOffset, t.byteLength >> 2);
    this.transientU16 = new Uint16Array(t.buffer, t.byteOffset, t.byteLength >> 1);
    this.characters = new Characters(reg, pack, this.assets);
    this.streetLamps = new StreetLamps(reg);
    this.roadLighting = new RoadLighting(reg, this.hideVehicleContact);
    this.casting.join(this.characters, this.streetLamps);
    this.streetWires = new StreetWires(reg);
    this.details = new Details(reg, pack.header.details, pack.palette, (kind) => this.characters.creature(kind), (id, kind, tick) => this.characters.drawnGait(id, kind, tick), (id, kind, tick) => this.characters.drawnPose(id, kind, tick));
    if (pack.header.details) this.assets.residency.reserve("details atlas", atlasBytes(pack.header.details.atlas.side));
    this.clouds = new Clouds(reg, pack.header.details, pack.palette);
    this.waters = new Water(world, reg, this.assets, this.packet, this.put, this.terrain);
    this.movingStatics = new MovingStatics(reg, this.assets, this.flatFlags, this.landmarkKinds);
    const previews = this.meshOfKind.slice();
    for (let k = 1; k < reg.defs.length; k++) {
      const def = reg.defs[k];
      if (def?.type !== "structure") continue;
      const preview = bind.own(def.id, "preview");
      if (preview >= 0) previews[k] = preview;
    }
    this.placing = new Ghost(this.assets, previews, this.colorOfKind);
    this.loose = new Things(this.assets);
    this.airSupport = new AirSupportPass(this.assets, () => this.characters.rideCards()?.rotorBlur ?? null, this.details);
    this.characters.hiddenBones = (_kind, id) => this.airSupport.hidden(id);
    this.characters.wardrobe = (id, out) => this.wardrobeOf(id, out);
    this.characters.armorDye = (id, slot) => (this.own && this.own.id === id ? (this.own.armorDye?.[slot] ?? 0) : 0);
    this.palette = pack.palette;
    this.pictures = pack.header.details;
    this.splashReg = reg;
    this.fires = new Fires(reg, this.assets, this.put);
    this.prints = new Prints(pack.palette);
    this.characters.printByte = (edition, flat) => {
      const print = this.editionPrint?.(edition) ?? null;
      return print ? this.prints.byteOf(print, flat) : 0;
    };
    this.characters.cardPictures = pack.header.details;
    this.dropped = new Dropped(reg, bind);
    this.looseEntities = new LooseEntities(reg, this.assets, this.packet, this.put, this.transient, this.hiding, { meshOfKind: this.meshOfKind, colorOfKind: this.colorOfKind, regionsOfKind: this.regionsOfKind, pitched: this.pitched, characters: this.characters, clouds: this.clouds, dropped: this.dropped });
    let reach = 0;
    for (let k = 1; k < reg.defs.length; k++) if (this.characters.has(k)) reach = Math.max(reach, this.characters.reach(k));
    this.bodySlack = reach * 2;

    this.layers = new FarLayers(world, reg, pack, this.assets, this.packet, this.put, this.casting, { meshOfKind: this.meshOfKind, meshOfForm: this.meshOfForm, sizeOfForm: this.sizeOfForm, colorOfForm: this.colorOfForm, flatFlags: this.flatFlags, landmarkKinds: this.landmarkKinds, missing, farPalms: opts.farPalms ?? false, hidden: (ref) => this.nearStore.hiddenNodes.has(ref) });
    const far = this.layers.farMesh;
    this.nearStore = new NearStore(world, reg, this.assets, this.packet, this.put, this.casting, this.budget, this.hiding, this.street, (stream?.manifest ?? pack.header).meshes, far, { meshOfKind: this.meshOfKind, colorOfKind: this.colorOfKind, meshOfForm: this.meshOfForm, colorOfForm: this.colorOfForm, sizeOfForm: this.sizeOfForm, mostOfForm: this.mostOfForm, cutOfForm: forms.cut, fellOfMesh: this.fellOfMesh, reachOfMesh: this.reachOfMesh, reachOfStatic: this.reachOfStatic, groundFlags: this.groundFlags, bentKind: this.bentKind, regionsOfKind: this.regionsOfKind, treeOf: this.treeOf, trisOfMesh: this.trisOfMesh, radiusOfMesh: this.radiusOfMesh, trunkTris: this.trunkTris, leafTris: this.leafTris, landmarkKinds: this.landmarkKinds, missing });
    if (Scene.late) this.nearStore.startMeshes(Scene.late.NearCity);
    this.placing.looks = this.nearStore.pieces;
    this.looseEntities.pieces = this.nearStore.pieces;
    this.nearStore.far = this.layers.far;
    // A chunk whose rows are whole is drawn far until the near store lays it out (near-store.ts LAY_MS).
    if (this.layers.far) this.layers.far.laid = (chunk) => this.nearStore.batches.has(chunk);
    this.occlusion = new Occlusion(world, this.assets, this.packet, this.put, this.casting, this.terrain, this.hiding, this.nearStore);
    this.layers.onCity = (code) => {
      this.nearStore.startMeshes(code.NearCity);
      this.occlusion.forget();
      this.nearStore.city = this.occlusion.city = this.layers.city;
      this.movingStatics.landmarks = this.nearStore.landmarks = this.layers.landmarks;
    };
    this.layers.startCity();
    this.finishes = new WorldFinishes(table.materials, this.assets.manifest.textures ?? []);
    this.finishNear = new FinishNear(reg, surfaceCity(world.mapId ?? "default") === "las-vegas");
    this.nearMade = this.finishNear.metres.subarray(NEAR_MADE);
    this.facades = new FacadeAtlases(table.materials, world.mapId ?? "default");
    citySurface(this.packet.surfaceCity, world.mapId ?? "default");
    this.skyMaterial = table.materials.findIndex((m) => m.id === SKY_MATERIAL);
    for (let k = 0; k < 3; k++) {
      this.skyColor[k] = pack.palette[SKY_COLOR * 4 + k]! / 255;
      this.deepColor[k] = (pack.palette[WATER_COLOR * 4 + k]! / 255) * UNDERWATER_DIM;
    }
    this.frame = new Frame(this.packet, world, this.assets, this.budget, this.put, this.casting, this.transient);
    this.passes = this.rows();
    this.time(null, -1);
    // Where their code is already here, as in tests and tools, the effects are made with the rest.
    this.effects();
  }

  /** Times each build under slot `parent` while the debug bar's probe is on (debug/spans.ts); null builds untimed. */
  time(probe: Probe | null, parent: number): void {
    this.probe = probe;
    if (probe) ["begin", "update", "draw", "order", "close"].forEach((name, k) => (this.spans[k] = probe.slot(name, parent)));
    this.hooks = probe ? probe.walk(this.passes, this.spans[1]!, this.spans[2]!) : walk(this.passes.map((r) => r[1]));
    this.waters.time(probe, probe ? probe.slot("waters", this.spans[2]!) : -1);
    this.nearStore.time(probe, probe ? probe.slot("near store", this.spans[2]!) : -1);
  }

  /** While the build is timed: its span `k` ran from `from` until now. Returns now, or 0 untimed. */
  private lap(k: number, from: number): number {
    const probe = this.probe;
    if (!probe) return 0;
    const now = probe.now();
    probe.add(this.spans[k]!, from, now);
    return now;
  }

  /** Works out what the scene keeps of the materials, and of each mesh given, whose row is here. */
  private learn(meshes: readonly number[]): void {
    const table = this.assets.table;
    table.materials.forEach((m, k) => {
      this.materialFlags[k] = texturedFlags(m.flags);
      this.barkOf[k] = m.id.endsWith("bark") ? 1 : 0;
    });
    const part = (mesh: number, keep: (material: number) => boolean): number[] => table.sections[mesh]!.map((runs) => runs.reduce((n, _, k) => (k % 3 === 0 && keep(runs[k]!) ? n + runs[k + 2]! / 3 : n), 0));
    for (const mesh of meshes) {
      this.trunkTris[mesh] = part(mesh, (m) => this.barkOf[m] === 1);
      const leaves = (this.leafTris[mesh] = part(mesh, (m) => (this.materialFlags[m]! & DRAW_CUTOUT) !== 0));
      // A standing tree's levels that cut out its leaves, a bit each.
      if (this.treeOf[mesh] === 1) this.foliageOf[mesh] = leaves.reduce((bits, n, l) => (n > 0 ? bits | (1 << l) : bits), 0);
      // A palm is a mesh with a palm's parts: its column says so, for its end grain.
      const core = mesh * COLUMN_FLOATS + 7;
      if (table.sections[mesh]!.some((runs) => runs.some((m, k) => k % 3 === 0 && table.materials[m]!.id.endsWith("palm_parts")))) this.fellOfMesh[core] = (this.fellOfMesh[core]! % PALM) + PALM;
    }
    // A mesh learnt has its extents now, which the crowns' grid is made from. Learnt first before the grid is made.
    if (meshes.length > 0 && this.nearStore) this.nearStore.cover.stale = true;
    this.layers?.nodesFar?.learn();
  }

  /** Counts on the card the indices the shell holds for this frame's levels of quads and every one before. */
  private quadsOnCard(): void {
    const ups = this.packet.assetUploads, most = this.quadIndices;
    for (let k = 0; k < ups.length; k++) {
      const u = ups[k]!;
      if (u.quads) most[u.indexBytes === 2 ? 0 : 1] = Math.max(most[u.indexBytes === 2 ? 0 : 1]!, u.indexCount);
    }
    const bytes = (most[0]! > 0 ? quadIndexCount(most[0]!, 2) * 2 : 0) + (most[1]! > 0 ? quadIndexCount(most[1]!, 4) * 4 : 0);
    if (bytes !== this.quadsReserved) this.assets.residency.reserve(QUAD_INDICES, (this.quadsReserved = bytes));
  }

  /** The card could not take this level or its surface. */
  refused(slot: number): void {
    if (!this.nearStore.refused(slot) && !this.characters.faces.refused(slot)) this.assets.residency.failed(slot);
  }

  /** Every buffer and level goes up again after a lost graphics context. */
  resetUploads(): void {
    this.nearStore.reset();
    this.characters.faces.reset();
    this.quadIndices[0] = this.quadIndices[1] = 0;
    this.assets.residency.reset();
    this.packet.rockBytes = this.packet.rockNear = 0;
    this.assets.residency.reserve("rock grain", 0);
    this.terrain.reset();
    this.layers.far?.reset();
    this.layers.nodesFar?.reset();
    this.layers.city?.reset();
    this.nearStore.near?.reset(this.world.city?.statics);
    this.layers.landmarks?.reset();
    this.waters.reset();
    this.layers.blocks?.reset();
    this.made?.rubble.reset();
    this.casting.cascades.clear();
    this.layers.farShadow?.reset();
  }

  private charactersPrepared = false;

  /** Only the controlled native mount, whose full pose has reserved bones even under frame pressure. */
  prepareCameraBody(own: OwnBody): CameraBody | null {
    if (!this.charactersPrepared) {
      this.characters.clock = this.shotTick;
      // Camera placement precedes the packet reset. Face uploads belong to the drawing pass.
      this.characters.begin(null, this.world);
    }
    this.charactersPrepared = true;
    return this.characters.prepareCameraBody(own.kind, own.id, own.generation ?? 0, own.x, own.y, own.z, own.yaw, own.state, own.tick);
  }

  /**
   * A frame: its values are set and the ground chosen (`begin`), each pass brings what it holds up to date and then each
   * draws, in the order of `passes`; the draws are put in the order of their steps, and the frame is closed.
   */
  build(cam: Camera, remote: RemoteSample | null, focus?: readonly number[], loadTime = this.now): FramePacket {
    let at = this.probe ? this.probe.now() : 0;
    const f = this.begin(cam, remote, focus, loadTime);
    at = this.lap(0, at);
    this.hooks.update(f);
    at = this.lap(1, at);
    this.hooks.draw(f);
    at = this.lap(2, at);
    this.put.order();
    at = this.lap(3, at);
    const p = this.packet;
    FIGURE.code?.flush(this, p);
    this.nodeShakes?.write(this.now, p);
    this.streetDraws.write(p);
    groupCasters(p);
    markJoins(p);
    FIGURE.code?.close(this, p);
    // The frame's count, from which the next frame's crowns near take their squeeze.
    this.budget.end(this.now, p.triangles, p.drawCount);
    this.assets.end(p, loadTime);
    p.gpuBytes = this.assets.residency.ledger + this.assets.residency.reserved;
    p.rockNear = p.gpuBytes <= this.assets.gpuBudget ? this.assets.residency.rockNear : 0;
    p.gpuSafeBytes = this.assets.gpuBudget * SAFE_SHARE;
    this.lap(4, at);
    return p;
  }

  /** Starts the packet and sets what every pass reads: the camera's ranges, the tier, the light, the cascades, the air and the ground in view. */
  private begin(cam: Camera, remote: RemoteSample | null, focus: readonly number[] | undefined, loadTime: number): Frame {
    const p = this.packet;
    p.beginFrame();
    if (++this.builds > 1 && !EFFECTS_CODE.code) askEffects().catch(() => {});
    this.effects()?.supplyDrops.beacons.begin();
    this.mirage.begin();
    this.put.begin();
    FIGURE.code?.begin(this, p);
    this.hiding.on = false;
    this.nearStore.begin();
    // Low poly's one depth range resolves about 2 m at 3 km, which a sight magnifies into the picture: through one, it
    // splits as the lit tiers do (D1077).
    this.lift = Math.max(0, cam.y - this.world.hf.heightAt(cam.x, cam.z));
    const eye = (this.eyeNow = this.eye && EYE_CODE.view ? EYE_CODE.view(this.lift, cam.fovY, cam.aspect, cam.zoom, this.assets.tier.eyeShadow !== false) : null);
    cam.split = p.split = eye ? eye.split : this.assets.tier.split > 0 ? this.assets.tier.split : cam.zoom > EYE_FROM ? WINDOW_SPLIT : 0;
    // High over the ground the far range is most of the view and little stands before it: it is drawn at half a side.
    const halves = this.assets.tier.post !== null && this.assets.tier.farHalf !== false && p.split > 0 && cam.zoom <= 1 && !this.optic.feed && !cam.windowed && !eye;
    this.farHalfOn = halves && this.lift > (this.farHalfOn ? HALF_OFF : HALF_ON);
    p.farHalf = this.farHalfOn;
    cam.farFrom = p.farHalf ? HALF_FROM : FAR_FROM;
    cam.far = farPlane(this.viewDistance);
    cam.update();
    if (this.assets.tier.finish !== "full") p.rockBytes = 0;
    this.assets.residency.reserve("rock grain", p.rockBytes);
    this.assets.begin(loadTime, this.viewHeight, cam.fovY);
    if (focus) for (const mesh of focus) if (this.assets.known(mesh)) this.assets.wantTextured(mesh, 0, 1);
    if (this.assets.residency.learned.length > 0) this.learn(this.assets.residency.learned);
    const budget = this.budget, tier = this.assets.tier;
    const plan = budget.planning && budget.on && !budget.held && budget.spends && tier.budget.spend && this.world.nodes;
    if (plan && Scene.late) budget.cost ??= new Scene.late.SpatialCost();
    else budget.cost?.clear();
    budget.begin(tier, plan ? budget.cost?.bonus(cam, this.assets, this.world, this.batches, this.now) ?? 0 : Infinity);
    p.tier = this.assets.tier;
    p.lit = p.tier.lit;
    p.room = p.tier.post ? this.share : 1; p.share = p.tier.post ? this.share * this.governed * (p.tier.post.scale ?? 1) : 1;
    // A drone's feed is drawn from fewer pixels, which its finish takes up by the nearest (feed.ts).
    if (this.optic.feed && p.tier.post) p.share = feedShare(p.share, this.canvasHeight);
    p.viewProj.set(cam.split > 0 ? cam.ranges[PASS_NEAR] : cam.viewProj);
    const win = cam.window, windowed = cam.windowed;
    for (let k = 0; k < 4; k++) p.window[k] = windowed ? win[k]! * 0.5 + 0.5 : 0;
    p.farViewProj.set(cam.ranges[PASS_FAR]);
    p.nearViewProj.set(cam.nearViewProj);
    p.camX = cam.x;
    p.camY = cam.y;
    p.camZ = cam.z;
    // The sun rises at six, peaks at noon and sets at eighteen. At night the light comes from a fixed moon and is dimmer.
    p.light = flatLight(this.hour, p.sun);
    p.alternate = this.alternate;
    lookFrame(p, cam.zoom);
    // Through a sight the near trees hand over to the far its zoom times as far, so those round what it is on are drawn
    // near (D1090); out of its window none is drawn at all.
    this.handScale = cam.zoom > 1 ? cam.zoom : 1;
    p.frame[FRAME.handFrom] = this.assets.tier.nodes.band[0] * this.handScale;
    p.frame[FRAME.handTo] = this.assets.tier.nodes.band[1] * this.handScale;
    if (this.layers.nodesFar) this.layers.nodesFar.handScale = this.handScale;
    // Lit tiers take their light from the sky table, and the air and the dome's pictures from atmosphere.ts.
    const near = this.finishNear.metres, scale = this.assets.scale;
    if (p.tier.lit) this.finishNear.update(cam.x, cam.y, cam.z, this.world.hf, this.world.structs, scale, finishTaps(p.tier));
    this.finishes.frame(p, this.assets.residency, p.tier, near, scale);
    // The textures the card makes are not fetched (texgen/layers.ts), so their bytes are held apart.
    this.assets.residency.reserve("made textures", texgenBytes(this.finishes.wanted));
    p.texgenWant = this.wants?.want ?? null;
    if (this.wants) this.wants.frame(this.nearMade, p.texgenSide > 0 ? p.texgenHolds : null, p.frame, MADE_AT);
    else noMade(p.frame, MADE_AT);
    madePhase(p.frame, MADE_AT, cam.x, cam.y, cam.z);
    p.frame[MADE_AT + FIELD_PHASE] = fieldPhase(this.now);
    this.facades.frame(p, this.assets.residency, p.tier, near[NEAR_WALL]!, near[NEAR_FRONT]!, near[NEAR_GLASS]!, scale);
    this.characters.heatView = false;
    if (p.tier.lit) {
      skyFrame(this.hour, theSky(), p.frame);
      airFrame(p.frame, theSky(), this.hour, cam.x, cam.z, this.now / 1000, this.viewDistance, this.plainSky ? 0 : p.tier.clouds, this.plainSky, this.fadeFrom);
      postFrame(p.frame, p.tier, this.hour, Math.round(this.canvasHeight * p.room), p.share);
      opticFrame(p.frame, p.tier, this.optic, this.optic.seed ?? Math.floor(this.now / 16));
      this.characters.heatView = p.frame[OPTIC_AT] === OPTIC_HEAT;
      p.lightSamples = lightSamples(this.supersampled);
      // A vehicle's glass covers a share of a pixel's samples where the frame has them: a canvas is drawn antialiased, a
      // light target with samples unless it is supersampled (vehicle-glass.ts).
      p.frame[GLASS_AT] = p.tier.post !== null && p.lightSamples === 0 ? 0 : 1;
      // The bodies nearest the camera, for their contact and, by night where the tier's shadows say so, for the shadows in
      // the lamps' pool cards (lamp.ts poolShade), which a tier without contact reads for nothing else.
      const contacts = p.tier.contact || (p.tier.shadows.pools === true && this.streetLamps.on && this.streetLamps.shaded && lampsOn(p.frame) > 0.004);
      contactFrame(p.frame, contacts, this.sizes, remote, this.own, cam, this.halfLength, this.souled ? this.hideVehicleContact : undefined);
      if (contacts) this.parkedContacts.add(p.frame, this.world.structs, this.assets.manifest.meshes, this.meshOfKind, cam);
      if (!this.plainSky && this.skyMaterial >= 0) this.assets.residency.material(this.skyMaterial, SKY_ASKED.pixels, SKY_ASKED.distance, undefined, true);
    }
    if (!p.lit) p.frame[FRAME.exposure] = 0;
    writeEyeSky(p.frame, this.world.tideEyes ?? [], this.eyeSeconds, cam.x, cam.y, cam.z, this.sextantScale, this.eyeHold);
    writeDropSky(p.frame, this.supply?.list ?? null, this.supply?.tick ?? 0, TICK_RATE, cam.x, cam.y, cam.z, this.world.tideEyes ?? [], this.eyeSeconds);
    if (this.world.orbs) Scene.orb?.writeOrb(p.frame, this.world.orbs, this.world.tideEyes ?? NO_EYES, this.eyeSeconds, this.hour, cam.x, cam.y, cam.z, this.supply?.list ?? null, this.supply?.tick ?? 0, TICK_RATE, this.orbOnly, this.orbGain, this.orbScreen);
    // The street lamps' cards, and the one lamp that lights as a light where the tier lets it, the one by the viewer's own
    // body, before what casts is chosen.
    const shadows = p.tier.shadows;
    this.streetLamps.build(p, cam, this.world.structs, this.world.dims.chunksX, this.world.dims.chunksZ, this.now, p.lit && shadows.cascades > 0 && shadows.lamp === true, this.world.hf, p.lit && shadows.pools === true, this.own ?? cam, Math.round(this.canvasHeight * p.share));
    this.assets.residency.reserve("shadow maps", p.lit ? shadowBytes(p.tier.shadows) : 0);
    if (!this.alternate) this.assets.residency.reserve("light target", p.tier.post ? lightBytes(...sceneSize(this.canvasWidth, this.canvasHeight, p.room), lightSamples(this.supersampled)) : 0);
    this.casting.fit(cam, eye);
    this.casting.fitLamp(cam);

    // Under water, the sea's or a lake's where the camera is, the view is short and the fog is the water's colour, dimmed.
    // Out of it the air is measured from the sea, or from 0 over a map with none. A dry shell holds the water out at the
    // tick the fields are drawn at.
    const sea = this.world.hf.seaLevel, seen = this.fieldsSeen ?? this.shotsDrawn?.fieldsSeen, dry = seen?.table;
    const top = this.world.hf.waterAt(cam.x, cam.z);
    const water = dry && dry.dry > 0 ? dry.waterTop(cam.x, cam.y, cam.z, top, seen!.tick) : top;
    const under = cam.y < water;
    p.frame[FRAME.eyeHeight] = under ? cam.y - water : Math.max(cam.y - (sea > -Infinity ? sea : 0), 0);
    // The lit ground is wet just over the sea, measured from the eye's height over it (bank.ts shoreWet).
    p.frame[SHORE_AT] = under ? -1 : sea > -Infinity ? 1 : 0;
    if (under) {
      for (let k = 0; k < 3; k++) p.sky[k] = this.deepColor[k]! * p.light;
      p.fogStart = 0;
      p.fogEnd = UNDERWATER_VIEW;
    } else {
      for (let k = 0; k < 3; k++) p.sky[k] = this.skyColor[k]! * p.light;
      p.fogStart = eye && this.heldView <= 0 ? this.fadeFrom : this.viewDistance * 0.45;
      p.fogEnd = this.viewDistance;
    }
    skyShown(p);

    const focused = !Number.isNaN(this.focusX) && cam.zoom >= TERRAIN_FOCUS;
    this.terrain.centreX = focused ? this.focusX : NaN;
    this.terrain.centreZ = focused ? this.focusZ : NaN;
    this.terrain.select(cam, p, this.viewDistance, this.assets.residency, this.casting.on ? this.casting.groundCasts : undefined);
    // The selection stops at a full list, so a full list has left tiles out.
    if (p.tileCount === MAX_TILES) p.dropped++;
    const f = this.frame;
    f.cam = cam;
    f.viewHeight = this.viewHeight;
    f.lift = this.lift;
    f.eye = eye;
    f.focusX = this.focusX;
    f.focusZ = this.focusZ;
    f.handScale = this.handScale;
    f.plainSky = this.plainSky;
    f.remote = remote;
    f.own = this.own;
    f.skip = this.skip;
    f.tier = this.assets.tier;
    this.roadLighting.hour = this.hour;
    this.roadLighting.rows = Math.round(this.canvasHeight * p.share);
    f.now = this.now;
    f.tick = this.shotTick;
    f.view = this.viewDistance;
    f.under = under;
    f.waterHits = this.hitsRing;
    f.hider = undefined;
    return f;
  }

  /**
   * The frame's passes, each by the name the debug bar times it by. A pass's place here is its place in both walks: every
   * `update` runs in this order before anything draws, then every `draw` in this order, so what is earlier is in the
   * packet first and takes of the budget first. A new thing drawn is a file under passes/ and a line here. The rows
   * written out here are the scene's own still.
   */
  private rows(): PassRow[] {
    const p = this.packet;
    return [
      ["waters", this.waters],
      // Before the statics, so a full frame leaves out pieces of a chunk rather than a yacht's sails.
      ["tide eyes", { draw: (f) => this.eyePass()?.draw(f) }],
      ["supply drops", { draw: (f) => this.made?.supplyDrops.draw(f) }],
      ["orbs", { update: (f) => this.orbPass(f)?.update(f), draw: (f) => this.orbPass(f)?.draw(f) }],
      ["moving statics", this.movingStatics],
      ["near store", this.nearStore],
      // What the near store's meshes and the ground hide, of what is drawn so far and from here on: the meshes themselves first.
      ["occlusion", this.occlusion],
      ["near meshes", this.nearStore.meshes],
      ...this.layers.rows,
      ["ground casters", this.casting.ground],
      ["loose entities", this.looseEntities],
      ["teleports", { update: (f) => {
        this.teleportPass?.update(f);
        this.characters.sweep = this.teleportPass?.sweeping ? this.teleportPass : null;
      } }],
      ["road lights", this.roadLighting],
      ["bodies", { draw: (f) => this.bodies(f.cam, f.remote) }],
      ["air support", this.airSupport],
      ["mounts", { draw: (f) => this.mountPass?.draw?.(f) }],
      ["heavy", { draw: (f) => this.heavyPass?.draw?.(f) }],
      ["map events", { update: (f) => this.mapEventPass?.update(f), draw: (f) => this.mapEventPass?.draw(f) }],
      ["ion", { update: (f) => this.ionPass?.update(f) }],
      ["beams", { draw: (f) => { if (this.beams.length) this.made?.supplyDrops.beacons.caches(f, this.beams); } }],
      ["rubble", { update: (f) => this.made?.rubble.update(f), draw: (f) => this.made?.rubble.draw(f) }],
      // A tree cut by a blade is stepped before the near store draws, which draws its hot stump (tree-cut-late.ts).
      ["tree falls", { update: (f) => this.made?.treeCuts.update(f), draw: (f) => { const trees = this.made?.treeFalls; if (trees && trees.count > 0) trees.frame(this.now, this.fallTree); this.made?.treeCuts.draw(f); } }],
      ["ghost", this.placing],
      ["things", this.loose],
      // Before the details, so a plunge's drops and mist are drawn over its sheets.
      ["splash meshes", { draw: (f) => this.splashMeshes?.draw(f) }],
      ["details", { draw: this.showDetails }],
      // After the details, so a fire's flames are drawn over its own smoke and what lies round it.
      ["fires", { draw: (f) => this.fires.draw(p, f.cam, f.now) }],
      // After the details, so fire is drawn over the dust and smoke round it.
      ["blasts", { draw: (f) => { this.made?.blasts.draw(p, f.cam, f.now, this.veiled); this.veiled(0); this.ionPass?.drawImpact(f); } }],
      // After what is see-through inside or behind a shell, which it veils.
      ["fields", {
        update: (f) => {
          const pass = this.fieldPass();
          if (pass) pass.update(f);
          else p.frame.fill(0, DRY_AT, DRY_AT + DRY_LANES * 4);
        },
        draw: (f) => {
          const pass = this.fieldPass();
          if (this.characters.canopyCount) {
            if (!pass) void askFields().catch(() => {});
            else pass.canopies?.(f, this.characters.canopyBones, this.characters.canopyCount);
          }
          pass?.draw(f);
        },
      }],
      // Last but the viewer's own body: screens are the least of a frame.
      ["screens", { update: (f) => this.made?.screens.update(f), draw: (f) => this.made?.screens.draw(f) }],
      [
        "own body",
        {
          // The viewer's own body goes over everything else, water included.
          draw: () => {
            this.quadsOnCard();
            this.characters.flush(p, this.transient, true, this.drawBody, this.casting.on ? this.casting.castBody : null);
          },
        },
      ],
      [
        "street",
        {
          draw: (f) => {
            p.frame[FRAME.exhaustPhase] = exhaustPhase(this.now);
            p.frame[FRAME.streetLook] = this.finishGloss - 1;
            p.frame[FRAME.streetLook + 2] = this.roadFinish > 0 ? 1 : 0;
            p.frame[FRAME.streetLook + 3] = this.roadFinish === 2 ? 1 : 0;
            this.street.frame(p, f.cam, this.world, f.remote, this.nearStore.hiddenNodes, this.now, this.own);
            this.assets.residency.reserve("street environment", streetTextureBytes(p.tier.reflectionHz));
          },
        },
      ],
      // After every body is drawn: the prints their instances carry.
      ["prints", this.prints],
    ];
  }

  /** Whether the nearest orb's screen was put in this frame's draws. */
  get orbDrawn(): boolean {
    return this.orbs?.screenDrawn ?? false;
  }

  /** The map events' pass, made once their code has come and the app has handed it events (mapevent/part.ts). */
  get mapEventPass(): MapEventPass | null {
    const shown = this.mapEventsShown;
    if (!shown || !Scene.mapEvents) return null;
    const pass = (this.eventPass ??= new Scene.mapEvents.Pass(this.assets, this.palette));
    pass.shown = shown;
    return pass;
  }

  /** The fields' pass, made once their code has come, with what it draws and the light the nearest orb casts. */
  private fieldPass(): FieldPass | null {
    const seen = this.fieldsSeen ?? this.shotsDrawn?.fieldsSeen ?? null;
    if ((!seen && !this.characters.canopyCount) || !Scene.fields) return null;
    const pass = (this.fieldsPass ??= Scene.fields(this.assets));
    pass.seen = seen;
    pass.orbLight = this.orbs?.cast.shown ?? pass.orbLight;
    pass.deep = this.deepColor;
    return pass;
  }

  /** Start the readers after particles have answered the hits already in the ring. */
  private splashPasses(splashes: Splashes): void {
    const late = Scene.splash;
    if (!late) return;
    if (!this.splashMeshes) {
      this.splashMeshes = new late.SplashMeshes(this.splashReg, this.assets, this.put, (kind) => this.characters.creature(kind));
      this.splashMeshes.hits = this.hitsRing;
      this.splashMeshes.on = this.splashOn;
      splashes.meshShare = (hit) => this.splashMeshes!.claimed(hit);
    }
  }
  private splashReg!: Registry;
  private pictures: PackDetails | undefined;

  /** The effects, made the first time they are asked for once their code has come, with what was set for them before. */
  private effects(): SceneEffects | null {
    if (this.made || !EFFECTS_CODE.code) return this.made;
    const fx = (this.made = EFFECTS_CODE.code.sceneEffects({ scene: this, reg: this.splashReg, assets: this.assets, put: this.put, details: this.details, palette: this.palette, hf: this.world.hf, pictures: this.pictures, loose: this.looseEntities }));
    fx.rubble.falling = this.fallingNow;
    fx.blasts.on = this.burstsOn;
    fx.splashes.on = this.splashOn;
    fx.splashes.hits = this.hitsRing;
    fx.supplyDrops.view = this.supplyView;
    this.looseEntities.capsuleKind = fx.supplyDrops.kind;
    if (this.shotsDrawn) this.shotsDrawn.fire = fx.blasts;
    this.heldHits.give(fx.damage, this.now);
    return fx;
  }

  /** The tide eyes' pass, set to the clock and poses the app gave. */
  private eyePass(): TideEyes | null {
    const eyes = this.made?.eyes;
    if (!eyes) return null;
    eyes.seconds = this.eyeSeconds;
    eyes.indexOffset = this.eyeIndexOffset;
    eyes.sextantScale = this.sextantScale;
    eyes.hold = this.eyeHold;
    return eyes;
  }

  /** The orbs' pass, made once its code has come (orb-late.ts), where the map has an orb. */
  private orbPass(f: Frame): Orbs | null {
    if (!f.world.orbs || !Scene.orb) return null;
    const pass = (this.orbs ??= new Scene.orb.Orbs(this.assets));
    pass.glow = this.orbGlow;
    return pass;
  }

  /** Small details (client/core/details/): the cut-out ones with the near opaque, the see-through ones after the sea. */
  private readonly showDetails = (f: Frame): void => {
    const { cam, remote, packet: p } = f;
    const windscreens = this.characters.windscreens, cards = this.characters.rideCards();
    const { streetLamps, streetWires, fires, fireLights, souled } = this, fx = this.made;
    const soulStream = souled?.stream ?? null;
    fireLights.begin(cam.x, cam.y, cam.z);
    if (souled) {
      souled.stream.begin(p.tier.details.pool);
      souled.cards(souled.stream, cam);
    }
    fires.hour = this.hour;
    const mirage = this.mirage;
    fires.mirage = p.tier.post?.mirage ? mirage : null;
    fires.build(p, cam, this.world.structs, this.world.dims.chunksX, this.world.dims.chunksZ, this.now, this.assets.tier, this.viewHeight, fireLights);
    const fields = this.shots?.tekImpacts;
    fields?.build(this.world.structs, cam, this.now);
    const orbCards = this.world.orbs ? (this.orbs?.cards ?? null) : null;
    this.eeLane?.build(cam);
    streetWires.build(p, cam, this.world.structs, this.world.dims.chunksX, this.world.dims.chunksZ);
    cards?.tireContacts.build(p, this.world, this.now);
    cards?.tireContacts.marks.build(cam, this.now);
    const blasts = fx?.blasts;
    if (fx) {
      const listener = this.eye || this.optic.feed ? null : this.listener;
      fx.generator.build(listener, cam, this.now, p.tier.lit);
      fx.damage.build(cam, this.now);
      fx.dust.build(cam, this.now);
      fx.blasts.viewHeight = this.viewHeight;
      fx.blasts.cards(cam, this.now, this.own?.firstPerson);
      fx.blasts.light(fireLights, cam, this.now);
      fx.supplyDrops.light(fireLights);
    }
    this.soulShow?.light(fireLights, p.tier, cam);
    if (p.tier.post?.mirage) blasts?.waver(mirage, cam, this.now);
    deckPoses(f, this.characters, this.carrierKind, this.brontoKind);
    this.nearStore.rotors?.decks(fireLights, fires.mirage);
    fireLights.write(p.frame, p.tier.lit ? p.tier.fires.lights : 0, this.now, lampsOn(p.frame));
    const roadLenses = this.roadLighting.lenses;
    const beacons = fx?.supplyDrops.beacons, teleports = this.teleportPass?.cards;
    if (fx) {
      fx.splashes.frame(this.now, this.assets.tier);
      this.splashPasses(fx.splashes);
    }
    if (fx) {
      const listener = this.eye || this.optic.feed ? null : this.listener;
      fx.readouts.build(this.world.structs, listener?.tekStorage, listener?.tekStorageVersion ?? 0, cam, this.now, this.viewHeight, p);
    }
    this.collector?.prepare(f, this.characters);
    this.wyvernLight?.prepare(f);
    fx?.healing.prepare(f, this.listener, this.characters);
    const cut = this.details.frame(p, cam, remote, this.characters.fallen, this.shots?.ends ?? NO_SHOTS, this.own, this.world.hf, this.assets.tier, this.now, this.world, (beacons?.count ?? 0) + (cards ? cards.tireContacts.count + cards.tireContacts.marks.count + cards.rotorBlur.count + cards.patrolLights.count + cards.thrusterPlumes.count : 0) + windscreens.count + roadLenses.count + streetLamps.count + streetWires.count + (this.eeLane?.count ?? 0) + (fx?.damage.count ?? 0) + fires.count + (soulStream?.count ?? 0) + mirage.count + (this.ionPass?.count ?? 0) + (this.swordArcs?.count ?? 0) + (this.drones?.count ?? 0) + (this.collector?.count ?? 0) + (this.wyvernLight?.count ?? 0) + (fx?.dust.count ?? 0) + (blasts?.count ?? 0) + (orbCards?.count ?? 0) + (fields?.count ?? 0) + (teleports?.count ?? 0) + (fx?.generator.count ?? 0) + (fx?.readouts.count ?? 0) + (fx?.healing.count ?? 0));
    const particles = p.detailCount;
    // An orb's halo first of the cards, so what is nearer is drawn over it.
    orbCards?.write(p);
    const shafts = p.detailCount;
    beacons?.write(p);
    const blurs = p.detailCount;
    cards?.rotorBlur.write(p);
    const lamps = p.detailCount;
    cards?.patrolLights.write(p);
    const road = p.detailCount;
    roadLenses.write(p);
    const plumes = p.detailCount;
    cards?.thrusterPlumes.write(p);
    const wires = p.detailCount;
    streetWires.write(p);
    const lane = p.detailCount;
    this.eeLane?.write(p);
    const street = p.detailCount;
    streetLamps.write(p);
    const burning = p.detailCount;
    fires.write(p);
    const souls = p.detailCount;
    soulStream?.write(p);
    const dust = p.detailCount;
    fx?.dust.write(p);
    const smoke = p.detailCount;
    blasts?.write(p);
    const wheelsAndGlass = p.detailCount;
    p.burstFirst = smoke;
    p.burstCount = wheelsAndGlass - smoke;
    cards?.tireContacts.marks.write(p);
    cards?.tireContacts.write(p);
    windscreens.write(p);
    fields?.write(p);
    teleports?.write(p);
    fx?.generator.write(p);
    fx?.readouts.write(p);
    // The damage numbers' cards, drawn last of all below, over the clouds too.
    const numbers = p.detailCount;
    fx?.damage.write(p);
    const glassAndNumbers = p.detailCount;
    // The hot air, in no draw: a shell with a light target draws it apart (mirage.ts). Before the clouds, which take
    // every card that is left, so its cards are within the room kept for them above.
    mirage.frame(p, p.tier, this.now, this.viewHeight);
    this.ionPass?.draw(f);
    this.swordArcs?.draw(f);
    this.drones?.draw(f);
    this.wyvernLight?.draw(f);
    fx?.healing.draw(f);
    this.collector?.draw(f);
    // The clouds' puffs after them, in the depth ranges they reach, as they may be seen from far off (clouds.ts).
    const seen = p.detailCount;
    const solid = this.clouds.write(p, cam, remote, this.cloudRange);
    const far = seen < p.detailCount ? cam.passesOf(this.cloudRange[0]!, this.cloudRange[1]!) : NEAR;
    this.put.drawDetails(0, cut, DRAW_CUTOUT, NEAR);
    // The smoke nearer than a cooling fire of a blast is held back for the blasts' draws, so a fire is seen in its smoke.
    const veil = this.veil;
    veil.end = particles;
    veil.next = blasts ? particles - this.details.nearer(blasts.veilFrom(cam, this.now)) : particles;
    veil.held = veil.next < particles;
    this.put.drawDetails(cut, veil.next - cut, DRAW_BLEND, NEAR);
    if (orbCards) this.put.drawDetails(particles, shafts - particles, DRAW_BLEND, orbCards.passes(cam));
    if (beacons?.count) this.put.drawDetails(shafts, blurs - shafts, DRAW_BLEND, beacons.passes(cam));
    if (cards) this.put.drawDetails(blurs, lamps - blurs, DRAW_BLEND, cards.rotorBlur.passes(cam));
    if (cards) this.put.drawDetails(lamps, road - lamps, DRAW_BLEND, cards.patrolLights.passes(cam));
    this.put.drawDetails(road, plumes - road, DRAW_BLEND, roadLenses.passes(cam));
    if (cards) this.put.drawDetails(plumes, wires - plumes, DRAW_BLEND, cards.thrusterPlumes.passes(cam));
    this.put.drawDetails(wires, lane - wires, DRAW_BLEND, streetWires.passes(cam));
    if (this.eeLane?.count) this.put.drawDetails(lane, street - lane, DRAW_BLEND | DRAW_EMISSIVE, this.eeLane.passes(cam));
    this.put.drawDetails(street, burning - street, DRAW_BLEND, streetLamps.passes(cam));
    if (fires.count > 0) this.put.drawDetails(burning, souls - burning, DRAW_BLEND, fires.passes(cam));
    if (soulStream && soulStream.count > 0) this.put.drawDetails(souls, dust - souls, DRAW_BLEND, soulStream.passes(cam));
    if (fx) {
      this.put.drawDetails(dust, smoke - dust, DRAW_BLEND, fx.dust.passes(cam));
      this.put.drawDetails(smoke, wheelsAndGlass - smoke, DRAW_BLEND, fx.blasts.passes(cam));
    }
    // The room kept for the teleports' light is theirs now, in this draw (TeleportPass.update).
    this.put.release(this.teleportPass?.held ?? 0);
    this.put.drawDetails(wheelsAndGlass, numbers - wheelsAndGlass, DRAW_BLEND, (cards ? cards.tireContacts.marks.passes(cam) | cards.tireContacts.passes(cam) : 0) | windscreens.passes(cam) | (fields?.count ? fields.passes(cam) : 0) | (teleports?.count ? teleports.passes(cam) : 0) | (fx?.generator.count || fx?.readouts.count ? NEAR : 0));
    this.put.drawDetails(seen, solid, DRAW_CUTOUT, far);
    this.put.drawDetails(seen + solid, p.detailCount - seen - solid, DRAW_BLEND, far);
    veil.numbers = numbers;
    veil.count = glassAndNumbers - numbers;
    veil.passes = fx ? fx.damage.passes(cam) : 0;
    if (!veil.held) this.put.drawDetails(numbers, veil.count, DRAW_BLEND, veil.passes);
  };

  /**
   * The wardrobe of body `id` into `out`, from the viewer's own body or the remote entities being drawn; false for one
   * that wears none. A survivor's corpse is a remote entity, and wears what it died in.
   */
  private wardrobeOf(id: number, out: Uint32Array): boolean {
    const own = this.own;
    if (own && own.id === id) {
      if (!own.dressed || !own.wardrobe) return false;
      out.set(own.wardrobe);
      return true;
    }
    const r = this.drawing, i = r ? indexOfId(r, id) : -1;
    if (i < 0 || r!.hasWardrobe[i] === 0) return false;
    for (let q = 0, at = i * WORN_LENGTH; q < WORN_LENGTH; q++) out[q] = r!.wardrobe[at + q]!;
    return true;
  }

  /** The remote entities whose bodies are being drawn (wardrobeOf). */
  private drawing: RemoteSample | null = null;

  private bodies(cam: Camera, remote: RemoteSample | null): void {
    const p = this.packet;
    const ch = this.characters;
    const st = this.state;
    const own = this.own;
    this.drawing = remote;
    ch.ownBodyId = own?.id ?? -1;
    if (!this.charactersPrepared) {
      ch.clock = this.shotTick;
      ch.begin(p, this.world);
    } else ch.faces.begin(p.tier, p.assetUploads, p.assetDrops);
    this.charactersPrepared = false;
    FIGURE.code?.pose(this, p, remote);
    let unseen = 0;
    if (remote) {
      // Loose things and the dead first: they keep their bones, and the living share what is left.
      for (let i = 0; i < remote.count; i++) {
        const kind = remote.kind[i]!;
        // A thing thrown flies along its length, as an arrow is drawn, until it lies (server/loose.ts).
        const flying = this.dropped.flying(kind, remote.anim[i]!);
        if (this.pitched[kind] === 0 && !flying) continue;
        const x = remote.x[i]! - cam.x;
        const y = remote.y[i]! - cam.y;
        const z = remote.z[i]! - cam.z;
        if (!cam.boxVisible(x - 1, y - 1, z - 1, x + 1, y + 1, z + 1)) continue;
        remote.pose(st, i);
        const sport = this.sizes.sportBall[this.sizes.sportItem[kind]!];
        if (sport) {
          const heading = st.pitch * Math.PI / PITCH_STEPS;
          ch.loose(p, this.meshOfKind[kind]!, x, y + sport.radius, z, Math.cos(heading), 0, -Math.sin(heading), 1, 1, 0, remote.yaw[i]!);
          continue;
        }
        const pitch = (st.pitch / PITCH_STEPS) * (Math.PI / 2);
        const level = Math.cos(pitch);
        const lies = flying ? this.dropped.item(kind, remote.gear, i * GEAR_COUNT) : 0;
        ch.loose(p, lies !== 0 ? this.dropped.mesh(lies) : this.meshOfKind[kind]!, x, y, z, Math.sin(remote.yaw[i]!) * level, Math.sin(pitch), Math.cos(remote.yaw[i]!) * level, 1);
      }
      ch.corpses(p, cam, remote, this.world, own ? makeHandle(own.id, own.generation ?? 0) : 0, own?.down === true);
    }
    // Then the shots in the air, and the supply drops' shafts and capsules.
    this.shots?.draw(ch, p, cam, this.shotTick, this.viewHeight);
    this.supply?.draw(ch, p, cam);
    if (remote) {
      this.vehicleSeats.fill(undefined, 0, remote.count);
      this.seated.fill(0, 0, remote.count);
      this.viewed.fill(-1, 0, remote.count);
      // First which bodies are in view and where, then which of them the frame has the bones to pose, then where those in
      // a seat or in arms are, as their mounts are drawn.
      const from = this.bodyFrom;
      const place = this.bodyAt;
      let n = 0;
      let wanted = 0;
      for (let i = 0; i < remote.count; i++) {
        const kind = remote.kind[i]!;
        if (kind === this.jellyKind && p.frame[FRAME.eyeHeight]! >= 0 &&
            this.world.hf.waterAt(remote.x[i]!, remote.z[i]!) - remote.y[i]! >= 4.25) continue;
        // A dead creature's body is drawn where it lies, by ch.corpses; a survivor's here, as its ragdoll lies.
        if (!ch.has(kind) || remote.id[i] === this.skip || this.souled?.hidden.has(remote.id[i]!, this.now) || ((remote.cue[i]! & CUE_DEAD) !== 0 && !ch.lyingHuman(remote.id[i]!))) continue;
        let x = remote.x[i]! - cam.x;
        let y = remote.y[i]! - cam.y;
        let z = remote.z[i]! - cam.z;
        let r = ch.reach(kind);
        // A rider is drawn on its mount's seat, and a creature held in someone's arms in them, so it is culled about its mount.
        const mount = this.mountOf(remote, i);
        if (mount !== -1) {
          x = (mount === MOUNT_OWN ? own!.x : remote.x[mount]!) - cam.x;
          y = (mount === MOUNT_OWN ? own!.y : remote.y[mount]!) - cam.y;
          z = (mount === MOUNT_OWN ? own!.z : remote.z[mount]!) - cam.z;
          r += ch.reach(mount === MOUNT_OWN ? own!.kind : remote.kind[mount]!);
        }
        const top = y + (r > 2.2 ? r : 2.2);
        if (!cam.boxVisible(x - r, y - 0.3, z - r, x + r, top, z + r) || this.hiding.hidesOver(x - r, y - 0.3, z - r, x + r, top, z + r)) {
          // Out of view, a body whose shadow may fall in it is posed after those in view, while bones are left.
          if (this.casting.on && this.casting.bodyShadows.body(x, y, z, r) !== 0) {
            this.unseenFrom[unseen] = i;
            this.unseenMount[unseen] = mount;
            this.unseenAt[unseen * 4] = x;
            this.unseenAt[unseen * 4 + 1] = y;
            this.unseenAt[unseen * 4 + 2] = z;
            this.unseenAt[unseen * 4 + 3] = remote.yaw[i]!;
            unseen++;
          }
          continue;
        }
        from[n] = i;
        place[n * 4] = x;
        place[n * 4 + 1] = y;
        place[n * 4 + 2] = z;
        place[n * 4 + 3] = remote.yaw[i]!;
        this.bodyMount[n] = mount;
        this.bodyRides[n] = !pinned(remote.seatSlot[i]) && mount !== -1 && (remote.cue[i]! & CUE_HELD) === 0 && !ch.vehicle(mount === MOUNT_OWN ? own!.kind : remote.kind[mount]!) ? 1 : 0;
        this.viewed[i] = n;
        wanted += ch.bones(kind);
        n++;
      }
      // Which survivors may draw their finest level is known before their bones are counted, and those may take rows more.
      const finest = p.tier.finestBodies[SLOT_HEAD] ?? 0;
      wanted += this.rankNear(remote, n, finest);
      // The tier's bones less those taken, and those of the viewer's own body, which comes last.
      const ownFace = own?.look && !own.firstPerson && ch.human(own.kind) && finest > 0 ? EXTRA_ROWS : 0;
      const budget = Math.min(p.tier.bones, MAX_BONES) - p.boneCount - (own && ch.has(own.kind) ? ch.bones(own.kind) + ownFace : 0) - ch.ghostBones();
      this.bodyRigid.fill(0, 0, n);
      if (wanted > budget) this.thin(remote, n, wanted, budget);
      for (let k = 0; k < n; k++) if (this.bodyMount[k] !== -1) this.seatIn(remote, from[k]!, this.bodyMount[k]!, place, k);
      for (let k = 0; k < n; k++) this.addRemote(remote, from[k]!, place, k, this.bodyRigid[k] !== 0, false, this.bodyRank[k]!);
    }
    if (own && ch.has(own.kind)) {
      ch.ownCamera = cam;
      ch.eye.pitch = cam.pitch;
      ch.eye.half = cam.fovY / 2;
      ch.eye.aspect = cam.aspect;
      let seat: VehicleSeatPose | undefined;
      let saddled = false, impaled = false;
      this.ownRiderFit.profile = 0;
      const at = this.seatAt;
      const j = own.attachment && remote ? indexOfId(remote, own.attachment.host) : -1;
      if (j >= 0 && remote!.gen[j] === own.attachment!.generation) {
        const vehicle = ch.vehicle(remote!.kind[j]!) ? remoteVehiclePose(remote!, j, this.vehiclePose) : undefined, ms = this.mountState;
        remote!.pose(ms, j);
        ms.seed = bodySeed(remote!.id[j]!);
        const v = this.viewed[j]!;
        if (ch.seat(remote!.kind[j]!, remote!.x[j]! - cam.x, remote!.y[j]! - cam.y, remote!.z[j]! - cam.z, remote!.yaw[j]!, ms, remote!.tick, at, own.attachment!.slot, vehicle, remote!.gear[j * GEAR_COUNT + GEAR_WORN]!, remote!.id[j]!, v >= 0 && this.bodyRigid[v] !== 0, remote!.grown[j] ? youngScale(this.birthScale[remote!.kind[j]!]!, remote!.span[j]!, remote!.grown[j]!, remote!.tick) : 1, this.ownRiderFit)) {
          // A passenger in a car is posed in the car's frame; on a creature, astride in its seat's.
          if (pinned(own.attachment!.slot)) { impaled = true; at[1]! -= ch.impaleDrop(own.kind); }
          else if (vehicle) seat = ch.seatPose(remote!.kind[j]!, own.attachment!.slot, vehicle, at, remote!.yaw[j]!, own.yaw, this.ownSeat);
          else saddled = true;
        }
      }
      if (impaled) ch.add(p, own.kind, at[0]!, at[1]!, at[2]!, remote!.yaw[j]!, own.state, own.tick, own.look, 0, own.colors, 0, own.gear, 0, own.id, own.firstPerson, own.firstPerson, 1, false, false, null, 0, undefined, undefined, false, true);
      else if (saddled) ch.add(p, own.kind, at[0]!, at[1]!, at[2]!, own.yaw, own.state, own.tick, own.look, 0, own.colors, 0, own.gear, 0, own.id, own.firstPerson, own.firstPerson, 1, false, false, at, 3, undefined, undefined, false, false, this.ownRiderFit);
      else {
        ch.turntable = own.turntable === true;
        ch.add(p, own.kind, own.x - cam.x, own.y - cam.y, own.z - cam.z, own.yaw, own.state, own.tick, own.look, 0, own.colors, 0, own.gear, 0, own.id, own.firstPerson, own.firstPerson, 1, false, false, null, 0, own.vehicle, seat, true, false, undefined, -1, own.generation);
      }
    }
    this.shots?.poseOnGuns(ch, p, cam);
    // Every body is posed: a soul ball meets the palm drawn this frame, and its still copies are drawn digitizing.
    this.souled?.pose(ch, p, cam, remote, this.world, this.soulsOn ? this.details : null, this.now, own?.firstPerson ? own.id : -1);
    if (remote && unseen > 0) this.poseUnseen(remote, unseen);
    if (remote) ch.unseenCorpses(p, cam);
    const from = p.drawCount;
    ch.flush(p, this.transient, false, this.drawBody, this.casting.on ? this.casting.castBody : null);
    if (cam.split > 0) this.bodyPasses(cam, from);
  }

  /** The remote entity in whose seat or arms entity `i` is, MOUNT_OWN for the viewer's own body, or -1. */
  private mountOf(remote: RemoteSample, i: number): number {
    const on = remote.seat[i]! - 1;
    if (on < 0) return -1;
    const own = this.own;
    if (own && own.id === on && (remote.seatSlot[i] === 0 || own.generation === remote.seatGen[i])) return MOUNT_OWN;
    const j = indexOfId(remote, on);
    return j >= 0 && (remote.seatSlot[i] === 0 || remote.seatGen[i] === remote.gen[j]) ? j : -1;
  }

  /** Ranks survivors by distance on screen and counts the extra rows their visible faces may use. */
  private rankNear(remote: RemoteSample, n: number, finest: number): number {
    const ch = this.characters;
    const place = this.bodyAt;
    const order = this.bodyOrder;
    this.faceReserve.fill(0, 0, n);
    let m = 0;
    for (let k = 0; k < n; k++) {
      const i = this.bodyFrom[k]!;
      this.bodyRank[k] = MAX_VIEW;
      if (!ch.human(remote.kind[i]!)) continue;
      const size = remote.grown[i] !== 0 ? youngScale(this.birthScale[remote.kind[i]!]!, remote.span[i]!, remote.grown[i]!, remote.tick) : 1;
      const far = (Math.hypot(place[k * 4]!, place[k * 4 + 1]!, place[k * 4 + 2]!) / size) * (ch.finestKept(remote.id[i]!) ? FINEST_KEPT : 1);
      order[m++] = Math.min(Math.floor(far * 256), 0xfffff) * MAX_VIEW + k;
    }
    sortU32(order, m);
    let rows = 0;
    for (let r = 0; r < m; r++) {
      const k = order[r]! % MAX_VIEW;
      this.bodyRank[k] = r;
      if (r >= finest) continue;
      const i = this.bodyFrom[k]!;
      if (remote.hasLook[i] && remote.id[i] !== this.headless && remote.id[i] !== this.own?.cockpitActor) {
        this.faceReserve[k] = EXTRA_ROWS;
        rows += EXTRA_ROWS;
      }
    }
    return rows;
  }

  /**
   * Leaves on one bone those of the `n` bodies in view, which want `wanted` bones, that `budget` has no room to pose:
   * survivors and the viewer's mount are posed first, then the nearest, and those left take a bone each and the bones of
   * the poses they stand in (Characters.standInBones).
   */
  private thin(remote: RemoteSample, n: number, wanted: number, budget: number): void {
    const ch = this.characters;
    const st = this.state;
    const place = this.bodyAt;
    const from = this.bodyFrom;
    const order = this.bodyOrder;
    const host = this.own?.attachment?.host ?? -1;
    for (let k = 0; k < n; k++) {
      const far = Math.sqrt(place[k * 4]! * place[k * 4]! + place[k * 4 + 1]! * place[k * 4 + 1]! + place[k * 4 + 2]! * place[k * 4 + 2]!);
      const first = ch.human(remote.kind[from[k]!]!) || remote.id[from[k]!] === host;
      order[k] = (first ? 0 : 0x80000000) + Math.min(Math.floor(far * 256), 0xfffff) * MAX_VIEW + k;
    }
    sortU32(order, n);
    let need = wanted;
    for (let o = n - 1; o >= 0 && need > budget; o--) {
      const k = order[o]! % MAX_VIEW;
      const i = from[k]!;
      remote.pose(st, i);
      // An open panel needs its live hinge: a shared closed pose would put cover back in the doorway.
      if (remote.vehicleDoors[i] && this.sizes.vehicle[remote.kind[i]!]?.breakablePanels) continue;
      const mount = this.bodyMount[k]!, slot = remote.seatSlot[i]!;
      const saddle = mount === MOUNT_OWN ? this.own!.gear[GEAR_WORN]! : mount >= 0 ? remote.gear[mount * GEAR_COUNT + GEAR_WORN]! : 0;
      const on = mount === MOUNT_OWN ? this.own!.kind : mount >= 0 ? remote.kind[mount]! : 0;
      // Missing authored sockets can only over-reserve; valid seats match add()'s separate fitted stand-in exactly.
      const profile = this.bodyRides[k] && mountSeat(this.seats, on, saddle, slot)?.rider ? seatProfile(on, saddle, slot) : 0;
      const kind = remote.kind[i]!;
      const size = remote.grown[i] ? youngScale(this.birthScale[kind]!, remote.span[i]!, remote.grown[i]!, remote.tick) : 1;
      if (dogTrick(ch.creature(kind, size), st, remote.tick)) continue;
      need -= ch.bones(remote.kind[i]!) + this.faceReserve[k]! - 1 - ch.standInBones(remote.kind[i]!, remote.hasLook[i] !== 0 ? remote.look : null, i * LOOK_BYTES, st, this.bodyRides[k] !== 0, pinned(slot), profile, remote.gear, i * GEAR_COUNT, remote.id[i]!, remote.tick, remote.vehicleMissingPanels[i], size);
      this.bodyRigid[k] = 1;
    }
  }

  /**
   * Puts body `i`, in the seat or arms of `mount` (mountOf), at `k` of `place`, where its mount holds it as that is drawn
   * this frame; or where it is, facing its mount's way, if there is no such seat.
   */
  private seatIn(remote: RemoteSample, i: number, mount: number, place: Float64Array, k: number): void {
    const ch = this.characters;
    const p = this.packet;
    const at = this.seatAt;
    const held = (remote.cue[i]! & CUE_HELD) !== 0;
    const impaled = pinned(remote.seatSlot[i]);
    const rider = (this.riderFits[i] ??= riderFitScratch());
    rider.profile = 0;
    let found: boolean;
    let saddle: number;
    let yaw: number;
    if (mount === MOUNT_OWN) {
      const own = this.own!;
      const x = own.x - p.camX, y = own.y - p.camY, z = own.z - p.camZ;
      saddle = own.gear[GEAR_WORN]!;
      found = held ? ch.heldAt(remote.id[i]!, remote.kind[i]!, own.id, own.kind, x, y, z, own.yaw, own.state, at) : ch.seat(own.kind, x, y, z, own.yaw, own.state, own.tick, at, remote.seatSlot[i]!, own.vehicle, saddle, own.id, false, 1, rider);
      yaw = own.yaw;
      if (found && !held && ch.vehicle(own.kind)) this.vehicleSeats[i] = ch.seatPose(own.kind, remote.seatSlot[i]!, own.vehicle!, at, yaw, remote.yaw[i]!, (this.seatPoses[i] ??= seatScratch()));
    } else {
      const j = mount;
      const x = remote.x[j]! - p.camX, y = remote.y[j]! - p.camY, z = remote.z[j]! - p.camZ;
      const ms = this.mountState;
      remote.pose(ms, j);
      ms.seed = bodySeed(remote.id[j]!);
      const vehicle = ch.vehicle(remote.kind[j]!) ? remoteVehiclePose(remote, j, this.vehiclePose) : undefined;
      saddle = remote.gear[j * GEAR_COUNT + GEAR_WORN]!;
      const v = this.viewed[j]!;
      found = held ? ch.heldAt(remote.id[i]!, remote.kind[i]!, remote.id[j]!, remote.kind[j]!, x, y, z, remote.yaw[j]!, ms, at) : ch.seat(remote.kind[j]!, x, y, z, remote.yaw[j]!, ms, remote.tick, at, remote.seatSlot[i]!, vehicle, saddle, remote.id[j]!, v >= 0 && this.bodyRigid[v] !== 0, remote.grown[j] ? youngScale(this.birthScale[remote.kind[j]!]!, remote.span[j]!, remote.grown[j]!, remote.tick) : 1, rider);
      yaw = remote.yaw[j]!;
      if (found && !held && vehicle) this.vehicleSeats[i] = ch.seatPose(remote.kind[j]!, remote.seatSlot[i]!, vehicle, at, yaw, remote.yaw[i]!, (this.seatPoses[i] ??= seatScratch()));
    }
    if (found && impaled) at[1]! -= ch.impaleDrop(remote.kind[i]!, remote.grown[i] ? youngScale(this.birthScale[remote.kind[i]!]!, remote.span[i]!, remote.grown[i]!, remote.tick) : 1);
    place[k * 4] = found ? at[0]! : remote.x[i]! - p.camX;
    place[k * 4 + 1] = found ? at[1]! : remote.y[i]! - p.camY;
    place[k * 4 + 2] = found ? at[2]! : remote.z[i]! - p.camZ;
    place[k * 4 + 3] = yaw;
    // A rider sits in its seat's whole frame; one in a vehicle's seat is posed in the vehicle's (vehicleSeats).
    if (!found || held || impaled || this.vehicleSeats[i]) return;
    const steers = remote.seatSlot[i] === 0 || mountSeat(this.seats, mount === MOUNT_OWN ? this.own!.kind : remote.kind[mount]!, saddle, remote.seatSlot[i]!)?.driver === true;
    this.seated[i] = steers ? 1 : 2;
    for (let q = 0; q < 9; q++) this.seatTurn[i * 9 + q] = at[3 + q]!;
    // A passenger looks and aims as it will: its own facing turns it within the seat.
    if (!steers) place[k * 4 + 3] = remote.yaw[i]!;
  }

  /**
   * Poses remote entity `i` at the place `at` holds at `k` (x, y, z camera-relative, and yaw), for the view or, `unseen`, for
   * its shadow alone; `rank` is its place among the survivors in view (rankNear).
   */
  private addRemote(remote: RemoteSample, i: number, at: Float64Array, k: number, rigid: boolean, unseen: boolean, rank = MAX_VIEW): void {
    const st = this.state;
    const kind = remote.kind[i]!;
    remote.pose(st, i);
    st.seed = bodySeed(remote.id[i]!);
    const look = remote.hasLook[i] !== 0 ? remote.look : null;
    const size = remote.grown[i] !== 0 ? youngScale(this.birthScale[kind]!, remote.span[i]!, remote.grown[i]!, remote.tick) : 1;
    this.characters.hairFrom = remote.hairFrom[i]!;
    this.characters.hairRate = remote.hairRate;
    this.characters.add(this.packet, kind, at[k * 4]!, at[k * 4 + 1]!, at[k * 4 + 2]!, at[k * 4 + 3]!, st, remote.tick, look, i * LOOK_BYTES, remote.colors, i * 6, remote.gear, i * GEAR_COUNT, remote.id[i]!, false, this.own?.cockpitActor === remote.id[i]! || this.headless === remote.id[i]!, size, rigid, unseen, this.seated[i] !== 0 ? this.seatTurn : null, i * 9, this.characters.vehicle(kind) ? remoteVehiclePose(remote, i, this.vehiclePose) : undefined, this.vehicleSeats[i], this.seated[i] !== 2, pinned(remote.seatSlot[i]), this.seated[i] ? this.riderFits[i] : undefined, rank, remote.gen[i]!);
  }

  /**
   * Poses the bodies out of view whose shadows may fall in it, nearest first, by the same call as a body in view, so a
   * shadow matches its body when it walks in. They take the tier's bones those in view leave, and stand in a pose on one
   * bone when there are too few for theirs.
   */
  private poseUnseen(remote: RemoteSample, count: number): void {
    const p = this.packet;
    const place = this.unseenAt;
    const order = this.bodyOrder;
    for (let k = 0; k < count; k++) order[k] = Math.min(Math.floor(Math.hypot(place[k * 4]!, place[k * 4 + 1]!, place[k * 4 + 2]!) * 256), 0xfffff) * MAX_VIEW + k;
    sortU32(order, count);
    const limit = Math.min(p.tier.bones, MAX_BONES);
    for (let o = 0; o < count; o++) {
      const k = order[o]! % MAX_VIEW;
      const i = this.unseenFrom[k]!;
      const rigid = p.boneCount + this.characters.bones(remote.kind[i]!) > limit;
      if (rigid && p.boneCount >= limit) break;
      if (rigid && remote.vehicleDoors[i] && this.sizes.vehicle[remote.kind[i]!]?.breakablePanels) continue;
      if (this.unseenMount[k] !== -1) this.seatIn(remote, i, this.unseenMount[k]!, place, k);
      this.addRemote(remote, i, place, k, rigid, true);
    }
  }

  /** A falling tree's draw, made once for `treeFalls.frame`. */
  private readonly fallTree = (event: TreePresentationEvent, pose: Float64Array): void => this.showTreeFall(this.frame.cam, event, pose);

  private showTreeFall(cam: Camera, event: TreePresentationEvent, pose: Float64Array): void {
    const p = this.packet, mesh = this.meshOfForm[event.form]!;
    // A cut stump that goes has no top to fall.
    if (this.cutOfForm[event.form] !== 0) return;
    if (mesh === HIDDEN || p.boneCount + 2 > Math.min(p.tier.bones, MAX_BONES) || p.transientCount >= p.transientIds.length) return;
    const x = event.x - cam.x, y = event.y - cam.y, z = event.z - cam.z, size = this.sizeOfForm[event.form]! / SIZE_UNITS;
    const radius = this.radiusOfMesh[mesh]! * size, distance = Math.hypot(x, y, z);
    if (distance > 72 || !cam.boxVisible(x - radius, y - radius, z - radius, x + radius, y + radius, z + radius)) return;
    const bone = p.boneCount++, b = bone * BONE_FLOATS;
    for (let i = 0; i < 12; i++) p.bones[b + i] = i % 4 === 3 ? pose[i]! - (i === 3 ? cam.x : i === 7 ? cam.y : cam.z) : pose[i]! * size;
    const first = p.transientCount++; this.transient.setSkinned(first, bone, this.colorOfForm[event.form]!); p.transientIds[first] = 0;
    const level = this.assets.choose(this.assets.table.error[mesh]!, Math.max(0, distance - radius), -1);
    this.assets.wantTextured(mesh, level, distance);
    this.put.draw(mesh, level, TRANSIENT_BUFFER, first, 1, this.stillBone(), 0, 0, DRAW_SKINNED | DRAW_ONE_BONE, cam.passes(x - radius, y - radius, z - radius, x + radius, y + radius, z + radius));
  }

  /** A bone that leaves a vertex where its mesh has it: the pose a tree on one bone stands in, which the frame's first bone is not. */
  private stillBone(): number {
    const p = this.packet, bone = p.boneCount++, b = bone * BONE_FLOATS;
    for (let i = 0; i < BONE_FLOATS; i++) p.bones[b + i] = i % 5 === 0 ? 1 : 0;
    return bone;
  }

  /**
   * Draws one side of a cut tree as a thing of its own, and casts its shadow (fell-late.ts showFelled, once that code
   * has come). `form` is the form it stood as, at (x, y, z) turned `yaw`, a sixteen-bit turn, and `word` its cut
   * (nodes.ts cutWord). `pose` is how it has moved from there, three rows of four in the world: all of it at rest is
   * the standing tree. `side` is FELL_STUMP, FELL_TOP or FELL_EATEN (fell-cut.ts), `heat` the cut's light, 0 to 1,
   * `level` the level it holds, `rise` the metres the plane of a top being eaten is over the cut's, up the tree, and
   * `leaves` the share of its leaves drawn.
   */
  showFelled(...side: Parameters<ShowFelled>): void {
    askFell();
    Scene.felled?.(this, ...side);
  }

  /**
   * The depth ranges of the characters' draws from `from` on, which are drawn on bones. Each instance is placed by its
   * first bone, and nothing of it reaches farther from where that bone puts its origin than its mesh, its offset and
   * `bodySlack`, stretched as the bone stretches. A draw found to be in both takes the room of two, or stays near.
   */
  private bodyPasses(cam: Camera, from: number): void {
    const p = this.packet;
    const b = p.bones;
    const f32 = this.transientF32;
    const u16 = this.transientU16;
    const fx = cam.viewProj[3]!, fy = cam.viewProj[7]!, fz = cam.viewProj[11]!;
    for (let d = from; d < p.drawCount; d++) {
      const first = p.drawFirst[d]!;
      // The sections of a level are drawn from the same instances.
      if (d > from && first === p.drawFirst[d - 1] && p.drawMesh[d] === p.drawMesh[d - 1]) {
        this.put.passOf[d] = this.put.passOf[d - 1]!;
        this.put.nearOf[d] = this.put.nearOf[d - 1]!;
        continue;
      }
      const r = this.radiusOfMesh[p.drawMesh[d]!]! + this.bodySlack;
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = first; i < first + p.drawInstances[d]!; i++) {
        const o = u16[i * 10 + 6]! * BONE_FLOATS;
        const w = fx * b[o + 3]! + fy * b[o + 7]! + fz * b[o + 11]!;
        const gx = fx * b[o]! + fy * b[o + 4]! + fz * b[o + 8]!;
        const gy = fx * b[o + 1]! + fy * b[o + 5]! + fz * b[o + 9]!;
        const gz = fx * b[o + 2]! + fy * b[o + 6]! + fz * b[o + 10]!;
        const reach = Math.sqrt(gx * gx + gy * gy + gz * gz) * (r + Math.hypot(f32[i * 5]!, f32[i * 5 + 1]!, f32[i * 5 + 2]!));
        if (w - reach < lo) lo = w - reach;
        if (w + reach > hi) hi = w + reach;
      }
      let passes = cam.passesOf(lo, hi);
      this.put.nearOf[d] = Math.max(0, lo);
      if (passes === (NEAR | FAR)) {
        let sections = 1;
        while (d + sections < p.drawCount && p.drawFirst[d + sections] === first && p.drawMesh[d + sections] === p.drawMesh[d]) sections++;
        if (p.drawCount + this.put.doubled + sections > this.put.limit) {
          p.dropped++;
          passes = NEAR;
        } else {
          this.put.doubled += sections;
          p.triangles += this.trisOfMesh[p.drawMesh[d]!]![p.drawLod[d]!]! * p.drawInstances[d]!;
        }
      }
      this.put.passOf[d] = passes;
    }
  }
}

export { bodySeed, CHUNK_CELLS, CUTOUTS, NEAR_BUCKETS, NODE_BUFFERS, type Cutouts, type Thing };

/**
 * Metres over the ground the eye must rise past for the far range to be drawn at half a side, and fall under for it to
 * stop; and the share of the split the far range then begins at, so that its picture holds the ground short of the split
 * that the near range draws, and no texel of it there is sky when it is taken up to the whole.
 */
const HALF_ON = 110;
const HALF_OFF = 80;
const HALF_FROM = 0.9;
/** Where the near programs fade into the far look, as a share of the split, and the zoom past which a sight keeps the far range's detail. */
const LOOK_FROM = 0.65;
const LOOK_ZOOM = 1.5;

/**
 * The frame's far look (packet.ts FAR_LOOK_AT): the near programs fade into it over the band from LOOK_FROM of the
 * split to where the far range begins, and the far range draws in it. Through a sight past LOOK_ZOOM the band moves out
 * by the zoom and the far range draws with the near programs, so what it magnifies keeps its detail.
 */
function lookFrame(p: FramePacket, zoom: number): void {
  const on = looksFar(p.tier), near = on && zoom > LOOK_ZOOM, scale = near ? zoom : 1;
  const from = p.split * LOOK_FROM * scale, to = p.split * FAR_FROM * scale;
  p.frame[FAR_LOOK_AT] = on ? from : 1e30;
  p.frame[FAR_LOOK_AT + 1] = on ? 1 / (to - from) : 0;
  p.frame[FAR_LOOK_AT + 2] = !on ? FAR_LOOK_NONE : near ? FAR_LOOK_NEAR : FAR_LOOK_ON;
  p.frame[FAR_LOOK_AT + 3] = 1 / Math.max(zoom, 1);
}
