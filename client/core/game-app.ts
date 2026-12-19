// One whole client without a browser. The shell owns the renderer, socket and DOM, forwards events
// here, and draws what frame() returns. Tests drive this class directly.

import { heldScene } from "../../shared/video/screen.ts";
import { zoomMinimap } from "./hud/minimap.ts";
import { installFieldIcons } from "./ui/field-icons.ts";
import { Icons } from "./assets/icons.ts";
import { Visor } from "./visor.ts";
import { Glass } from "./glass.ts";
import type { OpticFacet } from "../../shared/content/defs.ts";
import { GamepadInput, type PadSample, type PadTarget } from "./gamepad.ts";
import type { AssetPort } from "./assets/port.ts";
import { canvasRatio, forTouch, ownRatio, tierOf, type Tier } from "./assets/tiers.ts";
import { DETAILS_DRAWN, EYE_DRAWN, Governor, PHONE_MS, TARGET_MS, ladder, workMs } from "./governor.ts";
import { Pacer } from "./pacer.ts";
import type { FrameRing } from "./assets/frames.ts";
import type { Effect } from "./passes.ts";
import { RESOLUTIONS, sceneShare } from "./render/post.ts";
import { toggleDebug } from "./settings.ts";
import type { DebugPort } from "./debug/port.ts";
import { collect, loadCollector } from "./render/collector-load.ts";
import type { Manifest } from "../../shared/pack/manifest.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { JET_CUIRASS, MF_LED, MODE_FLYER, MODE_WALK } from "../../shared/sim/character.ts";
import { PI, TAU } from "../../shared/math/scalar.ts";
import { CARRY_THROW, CMD_CARRY, EVENT_CLASH, EVENT_COLLECT, MARKER_DEATH, REJECT_DENIED, REJECT_FULL, REJECT_NAME, REJECT_PASSWORD, REJECT_SIGNIN, REJECT_TRAVEL, REJECT_VERSION, RESULT_LOCKED, RESULT_OK, RESULT_WAIT, SESSION_ALIVE, RESULT_NO_SNAP, TEXT_NOTICE } from "../../shared/net/protocol.ts";
import { HIT_NONE, HIT_STRUCTURE, castWorld, lookDirection, rayHit } from "../../shared/world/ray.ts";
import { BUILD_REACH } from "../../shared/world/snap.ts";
import type { Pack } from "../../shared/pack/pack.ts";
import type { BreakEffects } from "./break-effects.ts";
import { HEARD_RUMBLE, hearStructures } from "./break-heard.ts";
import { Controls } from "./controls.ts";
import { pressKey } from "./key-row.ts";
import { KEY_ROWS } from "./keys.ts";
import { PLAY_PART } from "./play.ts";
import { HudModel, fillHud, fillOverhead, fillSpeech, type VehicleTelemetry } from "./hud.ts";
import { HudFill } from "./hud/widget.ts";
import { AppFrame, type FramePart, type PartRow } from "./frame.ts";
import { JET_CODE } from "./jet-load.ts";
import { IMAGE_FIGURE, askFigure } from "./figure-load.ts";
import type { Probe } from "./probe.ts";
import { GLIDER_KEY_TICKS, Prompts } from "./prompts.ts";
import { Shimmer } from "./shimmer.ts";
import { Shine } from "./shine.ts";
import { Sight } from "./sight.ts";
import { SkyPart } from "./sky-load.ts";
import { WHEEL_CODE, askWheel } from "./tame-wheel-load.ts";
import { Director } from "./view/director.ts";
import { FallenPart } from "./ragdoll-load.ts";
import { askVehicles, seatedOrDriving, waitForVehicles } from "./vehicle-load.ts";
import { ToolHooks, autopilot, type ToolOrders } from "./tool-hooks.ts";
import type { Mark } from "./stress.ts";

import { Chart } from "./tactical.ts";
import { Camera } from "./render/camera.ts";
import { SQUEEZE_MOST } from "./render/budget.ts";
import { FRAME, WATER_HIT_COUNT, WATER_MARK_COUNT, type FramePacket } from "./render/packet.ts";
import { Scene, type OwnBody } from "./render/scene.ts";
import type { ScreenPlayer, VideoHost } from "./video/player.ts";
import type { FaceScreens } from "./video/faces.ts";
import type { PrintHost } from "./render/prints.ts";
import { Feedback } from "./feedback.ts";
import type { Shots } from "./shots.ts";
import { EFFECTS_CODE, HeldShots, wantEffects } from "./effects-load.ts";
import type { SoulShow } from "./soul-show.ts";
import { SupplyView } from "./supply.ts";
import type { Falling } from "./rubble.ts";
import { isWheelVehicle, isSkateboard, thrustersOf } from "../../shared/sim/vehicle.ts";
import { BTN_CROUCH, BTN_MELEE, BTN_PRIMARY, BTN_PRONE, BTN_RELOAD, BTN_SECONDARY } from "../../shared/sim/character.ts";
import { HOLD_WIELD } from "../../shared/sim/creature-actions.ts";
import { CUE_HELD } from "../../shared/anim/pose.ts";
import type { HarvestContact } from "./harvest-contact.ts";
import { handleIndex } from "../../shared/ids.ts";
import { DashPart, FeedPart, PlacementPart, SeatAimPart } from "./dash-load.ts";
import { SeatNotice, type Ridden } from "./seat-notice.ts";
import { Lasers } from "./render/laser.ts";
import { Viewpoint } from "./viewpoint.ts";
import { ledStep } from "./led-load.ts";
import { Orbit } from "./orbit.ts";
import { CLOSED_BAD_CONTENT, CLOSED_BAD_VERSION, RemoteSample, type ClientSession } from "./session.ts";
import type { Builder } from "./build.ts";
import { chooseBuild, firstPiece, makeBuildChoice } from "./build-choice.ts";
import { FALL_FADE, FALL_NEAR, GHOST_BAD, GHOST_OK, GHOST_SLOT, OTHERS_FADE, buildReason } from "./build-words.ts";
import { askEditor, editorNow, editsWith, plansWaiting, readHeldPlans, type EditorCode } from "./editor-load.ts";
import { MapEventPart } from "./mapevent/part.ts";
import { IonPart } from "./ion-load.ts";
import { TeleportPart } from "./teleport/part.ts";
import { MountsPart } from "./mounts-load.ts";
import { HeavyPart } from "./heavy-load.ts";
import { SoarPart } from "./soar-load.ts";
import type { Hammer } from "./hammer.ts";
import { PredictBuild } from "./predict-build.ts";
import { STRUCT_REASONS, structName, type StructBase } from "./ui/structure-base.ts";
import { STRUCT_UNITS, TICK_RATE } from "../../shared/coords.ts";
import type { VoicePort } from "./voice/port.ts";
import { Heard } from "./voice/heard.ts";
import { MODE_TALK, MODE_WHISPER, MODE_YELL } from "../../shared/voice/packet.ts";
import type { SoundSink } from "./sound/packet.ts";
import type { Sounds } from "./sound/sounds.ts";
import type { SoundDecoder } from "./sound/library.ts";
import type { MusicTrack } from "./sound/music.ts";
import type { RadioData } from "./sound/radio.ts";
import { SkyClock } from "./sky.ts";
import type { SoundCode } from "./sound-late.ts";
import { SplitPort } from "./sound/split.ts";

import { IMAGE_MAP, IMAGE_MINIMAP, pressHud } from "./ui/hud.ts";
import { canvasHeight, textWidth, wrapText } from "./ui/nodes.ts";
import { glass } from "./ui/skin.ts";
import type { EmoteBase } from "./ui/emote-base.ts";
import type { HammerBase } from "./ui/hammer-base.ts";
import type { StripBase } from "./ui/strip-base.ts";
import type { AirRadio } from "./ui/air-support.ts";
import type { InventoryScreen } from "./ui/inventory.ts";
import type { FieldDock } from "./ui/field-dock.ts";
import type { MenuScreen } from "./ui/menu-screen.ts";
import { wheelNotches } from "./ui/screen.ts";
import { KEY_ZONE_LOOK, KEY_ZONE_MOVE, TouchPlay, type TouchTarget } from "./touch.ts";
import type { GameUi } from "./ui/game-ui.ts";
import { TRAVEL_REFRESH_MS, type TravelBase } from "./ui/travel-base.ts";
import { arrivalAddress, joinAddress, serverAddress, siteLinks, type ClusterList, type Page } from "./travel.ts";
import type { WaterHits } from "./water-bodies.ts";

/** What hands round a creature cannot do, so a body holding one neither sends nor predicts them (server/carry.ts). */
const HANDS_FULL = BTN_PRIMARY | BTN_MELEE | BTN_RELOAD | BTN_PRONE;
const NO_NAMES: readonly string[] = [];

/** No effect turned off: the game's own frame. */
const NO_EFFECTS: ReadonlySet<Effect> = new Set();

export type ClientAssets = { manifest: Manifest; port: AssetPort };

/** A microphone level this many times over opens the mouth all the way; another's voice opens it at least this far, this fast. */
const MOUTH_GAIN = 4;
const MOUTH_LEAST = 0.35;
const MOUTH_RATE = 0.9;

/** What the app makes of the effects' code once it has come (effects-load.ts). */
interface EffectsMade {
  readonly shots: Shots;
  readonly water: WaterHits;
  readonly breaks: BreakEffects;
  readonly Falling: typeof Falling;
}

export class GameApp {
  readonly session: ClientSession;
  readonly ui: GameUi;
  readonly controls = new Controls();
  readonly cam = new Camera();
  readonly hud = new HudModel();
  /** What the HUD's widgets fill from (hud/widget.ts): made once, set each frame. */
  private readonly hudFill = new HudFill();
  /** How open a survivor's mouth is as it is heard: the viewer's own by its microphone, another's while its voice plays. */
  private readonly mouthOf = (id: number, own: boolean, tick: number): number => {
    const v = this.voice;
    if (!v) return 0;
    if (own) return v.sending ? Math.min(1, v.level * MOUTH_GAIN) : 0;
    for (const s of v.speakers.values()) if (s.speaking && handleIndex(s.handle) === id) return MOUTH_LEAST + (1 - MOUTH_LEAST) * Math.abs(Math.sin(tick * MOUTH_RATE));
    return 0;
  };
  /** The frame's values and its parts in their order (frame.ts): made once, the values set each frame. */
  private readonly f: AppFrame;
  private parts: readonly FramePart[];
  /** The hour the sky shows: the server's, swept when it is set, or the one in an admin's hand on the sundial. */
  readonly sky = new SkyClock();
  /** The dash's readings of the vehicle driven, which its part of the frame reads (hud/vehicle.ts). */
  private readonly dash = new DashPart();
  private missileTrail: FramePart | null = null;
  /** A guided missile's smoke, once the jet's code has come (jet-load.ts). */
  private readonly missileTrails: FramePart = { step: (f) => (this.missileTrail ??= JET_CODE.code?.trail() ?? null)?.step(f) };
  /** Tells the voice port where each speaker is (voice/heard.ts). */
  private readonly heard = new Heard();
  /** Finds what meets water each frame, into the frame's ring (water-bodies.ts), once the effects' code has come. */
  private readonly waterHits: FramePart = { step: (f) => this.effects()?.water.step(f) };
  /** The server's SplashSensitivity, kept for the finder. */
  private splashSensitivity = 1;
  get vehicleTelemetry(): VehicleTelemetry | null { return this.dash.telemetry; }
  readonly feedback = new Feedback();
  /** Laser dots this frame (client/core/render/laser.ts). */
  readonly lasers = new Lasers();
  private readonly shotSample = new RemoteSample();
  /** Shots told before the effects' code came (effects-load.ts). */
  private readonly heldShots = new HeldShots();
  /** For tests and tools, which have the effects' code from the start. */
  get shots(): Shots { return this.effects()!.shots; }
  /** The soul balls thrown, opened, streaming and caught (soul-show.ts), made once their code has come (soul-late.ts); null before. */
  souls: SoulShow | null = null;
  readonly supply: SupplyView;
  /** Dust, chips and sounds for what breaks, a cell of pieces at a time (break-effects.ts). */
  get breaks(): BreakEffects { return this.effects()!.breaks; }
  /** Null until the world arrives. */
  falling: Falling | null = null;
  private swapsHeard = false;
  /** The aim and any sight raised: a scope, the spyglass, a helmet's visor (sight.ts). What the keys' rows and the tests read of it is forwarded. */
  readonly sight = new Sight();
  private sportPreview: FramePart | null = null;
  private sportLoading = false;
  /** A launched drone's camera feed while it is flown (air-feed.ts). */
  readonly feed = new FeedPart();
  /** The map events told, read once their code has come (mapevent/part.ts). */
  readonly mapEvents = new MapEventPart(() => this.sounds);
  /** The ion strikes told, drawn and heard once their code has come (ion-load.ts). */
  readonly ion = new IonPart(() => this.sounds);
  /** The teleports told, shown once their code has come (teleport/part.ts). */
  readonly teleports = new TeleportPart(() => this.sounds);
  /** The turrets told, their heads, shots and sounds once their code has come (mounts-load.ts). */
  readonly mounts = new MountsPart(this);
  /** Things too heavy to carry: their code fetched when one is in view (heavy-load.ts). */
  readonly heavy = new HeavyPart();
  /** A flyer with moves: its code fetched when one is in view (soar-load.ts). */
  readonly soar = new SoarPart(() => this.sounds);
  get visor(): Visor { return this.sight.visor; }
  get glass(): Glass { return this.sight.glass; }
  get visorOptic(): OpticFacet | null { return this.sight.visorOptic; }
  set visorOptic(optic: OpticFacet | null) { this.sight.visorOptic = optic; }
  get sightZoom(): number { return this.sight.sightZoom; }
  set sightZoom(zoom: number) { this.sight.sightZoom = zoom; }
  get sightZero(): number { return this.sight.sightZero; }
  set sightZero(metres: number) { this.sight.sightZero = metres; }
  get nDownAt(): number { return this.sight.nDownAt; }
  set nDownAt(at: number) { this.sight.nDownAt = at; }
  get nLong(): boolean { return this.sight.nLong; }
  set nLong(on: boolean) { this.sight.nLong = on; }
  get nPulse(): number { return this.sight.nPulse; }
  set nPulse(frames: number) { this.sight.nPulse = frames; }
  readonly remote = new RemoteSample();
  /**
   * Who the camera follows and from where (view/director.ts). The view, the orbit camera on K and what the tests and
   * the debug bar read of them are forwarded.
   */
  readonly director = new Director();
  /** The view of the own survivor knocked down or dying, and the red and black over it. */
  readonly fallen = new FallenPart();
  /** The view from the sky (sky-view.ts): opened from the visor's SAT row, and its jumps keep the governor still. */
  readonly skyView = new SkyPart(this.sight, () => this.governor.pause(this.nowMs));
  get view(): Viewpoint { return this.director.view; }
  get orbit(): Orbit { return this.director.orbit; }
  get orbitFree(): boolean { return this.director.orbitFree; }
  get wasOnFoot(): boolean { return this.director.wasOnFoot; }
  protected get eye(): number { return this.director.eye; }
  protected get body(): OwnBody { return this.director.own; }
  scene: Scene | null = null;
  /** Show the asset library's state on the status line. */
  debug = false;
  /** The manifest and the asset port the scene is made with once the session has a world. */
  stream: { manifest: Manifest; port: AssetPort } | undefined;
  /** The asset port shared with the sounds, once there is a scene and a device to play on. */
  private split: SplitPort | null = null;
  /** Smoothed. */
  fps = 60;
  /** What a page that measures asks of the frame (tool-hooks.ts): null in the game, made when a tool first asks. */
  private tools: ToolHooks | null = null;
  /** Keeps the frame steady under the tier chosen (governor.ts). The shell tells it what each frame took. */
  readonly governor = new Governor();
  /** Which animation frames are drawn, so frames come at an even interval (pacer.ts). The shell asks it. */
  readonly pacer = new Pacer();
  /** What each frame took and what came in it (assets/frames.ts), once the shell has fetched it. */
  frames: FrameRing | null = null;
  /** The page's map as its parts come (mapload.ts), for the debug bar's count of what it holds. */
  mapLoader: import("./mapload.ts").MapLoader | null = null;
  /** The textures the card makes (texgen/engine.ts), once their file has come: how far they have come up, which the shell draws them by. */
  texgen: import("./texgen/engine.ts").Texgen | null = null;
  /** The world's sounds' code (sound-late.ts), which comes after the first frame, as the sounds' rows do (D1107). */
  static late: SoundCode | null = null;
  private soundAsked = false;
  private soundWanted = false;
  /** What fetches the debug bar's part that needs the browser, which the shell sets (client/debug/debug-port.ts). */
  debugPort: (() => Promise<DebugPort>) | null = null;
  private debugAsked = false;
  /**
   * Whether the card has linked every program a tier draws with, beginning those it has not (the shell's `ready`). A
   * tier chosen or stepped to is drawn once it has, and the one before until then; null draws it at once.
   */
  tierReady: ((tier: Tier) => boolean) | null = null;
  /** The tier chosen whose governor's steps are begun, those still to begin, a step a frame, and whether a tier was drawn yet. */
  private warmedBase: Tier | null = null;
  private readonly warming: Tier[] = [];
  private tierShown = false;

  /** The tier the first frame is drawn at, as the settings and the page's address have it: the card may begin on it while the world loads. */
  firstTier(): Tier {
    const chosen = forTouch(tierOf(this.ui.settings.tier), this.ui.settings.touchFirst);
    return this.tools ? this.tools.tier(chosen) : chosen;
  }
  /** The screen's device pixels a CSS pixel. */
  dpr = 1;
  private interval = 0;
  /**
   * What the frame before this one asked and took, for the governor. An animation frame's interval is measured as it
   * starts, so it is the time the frame before it took: its uploads, its code and its draws. Handed with this frame's
   * own, a frame that uploaded was let off and the slow one after it counted as a miss.
   */
  private prior: Parameters<Governor["frame"]> | null = null;
  /** Whether the player flies the mount, and the last tick stepped before its wing was last wanted. */
  private flyingByHand = false;
  private wingFrom = 0;
  private wingWas = false;

  /** The registry last handed to the UI and shots. frame() swaps it when the session's changes. */
  private shown: Registry;
  private readonly pad = new GamepadInput();
  private readonly padTarget: PadTarget;
  /** Play by touch: its state, and what it drives. */
  readonly touch = new TouchPlay();
  private readonly touchTarget: TouchTarget = {
    tapWorld: (finger, x, y) => this.ui.fieldPress(finger, x * this.unit / this.f.width, y * this.unit / this.f.height),
    cancelPrimary: () => {
      if (this.earlySource === 2) this.earlyTap = 0;
      this.builder?.cancel();
      this.cancelPulses();
      this.controls.mouseButton(0, false, 2);
    },
    key: (code, down) => { this.key(code, down, false, 2); }, mouse: (button, down) => this.mouseButton(button, down, 2),
    move: (x, z) => this.controls.touchMove(x, z), look: (dx, dy) => this.look(dx, dy, 2),
    longPress: (x, y) => this.pickAt(x, y),
  };
  /** What the screen's edges take from each side, in CSS pixels: left, top, right, bottom. The shell sets them. */
  readonly insets = [0, 0, 0, 0];
  /** CSS pixels to a canvas unit, this frame. */
  private unit = 1;
  private readonly pack: Pack;
  private last = -1;
  /** Adopt the welcome's authored/saved facing once, before the first input overwrites it. */
  private facing = false;
  /** World frames drawn. */
  private worldFrames = 0;
  private readonly dir = [0, 0, 0];

  /** The session's registry. It is content as written until the welcome, then as the server tuned it. */
  get reg(): Registry {
    return this.session.registry;
  }

  /** With `stream`, `pack` is the boot pack and other levels are fetched through the port as they are wanted. */
  constructor(session: ClientSession, reg: Registry, pack: Pack, ui: GameUi, stream?: ClientAssets) {
    this.ui = ui;
    this.stream = stream;
    this.session = session;
    this.shown = reg;
    this.pack = pack;
    this.f = new AppFrame(session, this.controls, this.ui, this.hud, this.cam, this.remote, pack, this.sky, this.director.view, this.lasers, new SeatAimPart(reg, pack));
    this.f.feed = this.feed.shown;
    this.prompts = new Prompts(reg, this.builder, this.vehiclePlacement);
    this.shimmer.aimed = () => this.prompts.target;
    this.shine.aimed = () => this.prompts.searchAimed;
    this.shine.spent = (ref) => this.prompts.searched(ref);
    session.shotOrigin = (out, tick, yaw, pitch) => {
      if (!session.world || session.driving >= 0 || !session.own.seat) return false;
      session.sampleRemote(this.shotSample);
      return this.f.seatEye(session.world, this.shotSample, tick, yaw, pitch, out, true, tick);
    };
    this.ui.registry = reg;
    this.ui.palette = pack.palette;
    this.ui.touchPlay = this.touch;
    this.ui.screen<FieldDock>("dock").toggleVisor = () => {
      if (!this.hud.visorReady) return;
      this.touch.more = false;
      this.visor.held = !this.visor.held;
    };
    this.ui.startBuilding = (item) => this.startBuilding(item);
    this.ui.pressKey = (code) => { this.key(code, true, false, this.ui.inputDevice); this.key(code, false, false, this.ui.inputDevice); };
    this.ui.holdKey = (code, down) => { this.key(code, down, false, this.ui.inputDevice); };
    const app = this;
    this.padTarget = {
      get inMenu() { return !app.ui.wantsPointerLock; },
      get inspecting() { return app.ui.inspect; },
      get swimming() { return app.controls.onSwimmer; },
      get flying() { return app.controls.onFlyer; },
      get drivingCar() {
        const vehicle = app.reg.vehicle[app.session.own.kind];
        return app.session.driving >= 0 && !!vehicle && isWheelVehicle(vehicle) && !isSkateboard(vehicle);
      },
      get skating() { return app.controls.onBoard; },
      get wielding() { return app.controls.onWield; },
      get jet() { return app.controls.onJet; },
      get airRadio() { return app.ui.screen<AirRadio>("air").available(app.session); },
      get airMarking() { return app.ui.screen<AirRadio>("air").marking; },
      get patrol() { return app.session.driving >= 0 && (app.vehicleTelemetry?.lightMode ?? -1) >= 0; },
      get zooming() { return app.zooming; },
      get building() { return (!!app.builder?.active || !!app.hammer?.active) && app.session.driving < 0; },
      get felt() { return app.scene?.fx?.blasts.shake ?? null; },
      get rumble() { return app.ui.settings.viewShake; },
      rotate: (by) => (this.hammer?.active ? this.hammer.rotate(by) : this.builder?.rotate(by, this.reg)),
      zoom: (notches, alt) => void this.zoomBy(notches, alt),
      adjust: by => this.ui.adjustFocused(by),
      key: (code, down) => { this.key(code, down, false, 1); }, mouse: (button, down) => this.mouseButton(button, down, 1),
      move: (x, z) => this.controls.padMove(x, z), look: (x, y) => this.look(x,y), used: () => { this.ui.inputDevice = 1; },
      navigate: (direction, press) => {
        const key = this.ui.navigate(direction), n = this.ui.frame.find(key);
        if (press && n) this.pointer(press === 1 ? 0 : 1, key, n.x+n.w/2, n.y+n.h/2, 0);
      },
    };
    // Within the press that chose it, which is when a browser lets a page open another.
    this.ui.screen<MenuScreen>("menu").openLink = (url) => this.page?.open?.(url);
    this.ui.local = (line) => this.debugWord(line) ?? (this.sounds ? GameApp.late!.soundCommand(line, this.sounds, this.session.own, this.controls.yaw, this.nowMs) : null);
    this.ui.chat.local = (line) => this.ui.opensBy(line, this.session) ?? this.debugWord(line);
    // The inventory pictures the build drew, fetched as they are first shown.
    if (stream?.manifest.icons) new Icons(stream.manifest, reg.defs).install(this.ui.frame);
    installFieldIcons(this.ui.frame);
    this.supply = new SupplyView(reg, pack);
    // Whoever else follows structure rows adds itself the same way; each is told in the order it was added.
    hearStructures(session, (was, kind, x, y, z, hpWas, hp, cause) => {
      if (this.effectsMade) this.effectsMade.breaks.row(this.reg, session.serverTick, was, kind, x, y, z, hpWas, hp, cause);
      else wantEffects();
    });
    const nodeSpot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 };
    session.onNode = (chunk, index, used, crushed, priorForm, word = 0, wordBefore = 0) => {
      const field = session.nodeField;
      if (!field || !this.scene) return;
      const ref = chunk * 65536 + index;
      if (session.predictedTrees?.hidden(ref)) return;
      field.source.at(chunk, index, nodeSpot);
      // A blade's cut is its show's, which keeps its own limits (tree-cut-late.ts). A tree grown back ends its show.
      if ((word | wordBefore) !== 0) {
        const cuts = this.scene.fx?.treeCuts;
        if (!cuts) wantEffects();
        if (used) cuts?.told(ref, nodeSpot, word, wordBefore, session.fellOf(ref), session.driving, this.scene.now);
        else cuts?.drop(ref);
        if (word !== 0) return;
      }
      if (Math.hypot(nodeSpot.x - session.own.x, nodeSpot.y - session.own.y, nodeSpot.z - session.own.z) > 64) return;
      const def = this.reg.defs[nodeSpot.kind];
      if (def?.type !== "node") return;
      if (!used || def.material !== "wood") {
        if (def.material) this.harvest?.impacts.blow(nodeSpot.kind, 0, nodeSpot.x, nodeSpot.y + .25, nodeSpot.z, 0, 1, 0,
          this.scene.now, false, used ? "deplete" : "regrow");
        return;
      }
      const direction = this.harvest?.fallDirection(ref, session.serverTick);
      const form = priorForm || nodeSpot.form;
      const trees = this.scene.fx?.treeFalls;
      if (!trees) wantEffects();
      // A cut stump that goes drops nothing.
      if (wordBefore === 0) trees?.add({ action: "break", ref, kind: nodeSpot.kind, form, x: nodeSpot.x, y: nodeSpot.y, z: nodeSpot.z, yaw: nodeSpot.yaw, dx: direction?.dx ?? nodeSpot.x - session.own.x, dz: direction?.dz ?? nodeSpot.z - session.own.z, tick: session.serverTick }, this.scene.now);
      this.scene.details.nodeBreak(nodeSpot.kind, chunk * 256 + index, nodeSpot.x, nodeSpot.y, nodeSpot.z,
        session.renderClock - session.remoteDelay, field.forms.size[form]! / 64);
    };
    this.ui.screen<InventoryScreen>("inventory").onDeploy = slot => { session.adminGun?.stow(); this.vehiclePlacement.begin(slot); };
    session.onResult = (seq, code) => {
      // The answer to an undo; else a placement the server never judged, whose predicted piece goes.
      const undone = this.predict.result(seq, code, this.nowMs);
      if (undone > RESULT_OK) this.builder?.say(undone === RESULT_WAIT ? "Too late to take it back" : (STRUCT_REASONS[undone] ?? "It cannot be taken back"), this.nowMs);
      this.builder?.result(seq, code, this.nowMs);
      this.hammer?.result(seq, code);
      this.vehiclePlacement.result(seq, code, this.nowMs);
      // An unasked result answers the last press of the use key: on a seat it is the seat's, else the built piece's.
      // A search's answer is the prompt's; a refusal's reason is said as a piece's is.
      if (this.prompts.searchResult(seq, code)) {
        if (code !== RESULT_OK) this.ui.screen<StructBase>("structure").answer(0, code, this.nowMs);
      } else if (!this.seatNotice.result(seq, code, this.nowMs)) this.ui.screen<StructBase>("structure").answer(seq, code, this.nowMs, this.session, this.aimed);
      else if (this.seatNotice.refused) this.ui.hear?.("error");
      this.ui.results(seq, code);
      if (code === RESULT_LOCKED) this.ui.hear?.("door/locked");
    };
    session.onPlaced = (p) => {
      // A fill of the hammer's is its own to answer.
      if (this.hammer?.placed(p)) return;
      this.predict.placed(p, session, this.nowMs);
      // A piece that went with the one it stood on has been shown going: its own refusal says nothing new.
      const quiet = this.predict.quiet(p.seq) && p.code !== RESULT_OK;
      this.builder?.answered(p.seq, quiet ? RESULT_OK : p.code, p.code === RESULT_OK || quiet ? "" : buildReason(this.reg, session, p.code, p, (entity) => this.nameOf(entity)), this.nowMs);
    };
    session.onRow = (ref) => this.predict.row(ref);
    this.ui.screen<StructBase>("structure").onUndo = () => this.undo();
    this.parts = this.listed();
    const editor = editorNow();
    if (editor) this.takeEditor(editor);
  }

  /** Build mode, once the editor's code has come (editor-load.ts), and the piece it builds. */
  builder: Builder | null = null;
  readonly choice = makeBuildChoice();
  /** The template hammer, with the editor: templates copied and kept, the one being set down, and the plans being filled (hammer.ts). */
  hammer: Hammer | null = null;
  /** The templates kept on this device, which the hammer is given when it comes, and how it gives one out. */
  savedTemplates: string | null = null;
  copyText: (text: string) => void = () => {};
  /** A press of the first button while the editor's code was still coming: 1 pressed, 2 pressed and let go. */
  private earlyTap = 0;
  private pulseMount = -1;
  private mountButton = 0;
  private sportPress = false;
  private sportCancel = false;
  private sportCycle = false;
  private earlySource = 0;

  /**
   * Asks for the editor's code once a piece or the hammer is carried, so it has mostly come by the time one is built, or
   * once a piece is chosen or a plan has been sent. The inventory is looked through again only when it changes.
   */
  private wantEditor(session: ClientSession): void {
    const inv = session.inventory;
    let wanted = plansWaiting(session) || this.choice.item !== 0;
    if (this.editorAsked || (!wanted && (!inv || (inv === this.seenInv && inv.version === this.seenVersion)))) return;
    [this.seenInv, this.seenVersion] = [inv, inv?.version ?? 0];
    for (let s = 0; inv && !wanted && s < inv.cap; s++) wanted = inv.count[s]! > 0 && editsWith(this.reg, inv.item[s]!);
    if (!wanted) return;
    this.editorAsked = true;
    void askEditor().then((code) => this.takeEditor(code), () => (this.editorAsked = false, this.seenInv = null));
  }
  private editorAsked = false;
  private seenInv: ClientSession["inventory"] = null;
  private seenVersion = 0;

  /** Builds `item`, or with 0 the last piece chosen that is still carried, else the first carried. A menu that calls it closes itself. */
  startBuilding(item: number): void {
    const inv = this.session.inventory, last = this.choice.recent[0];
    item ||= last && inv?.total(last) ? last : firstPiece(this.reg, inv);
    if (!this.reg.places[item]) return;
    chooseBuild(this.choice, this.session, item);
    this.wantEditor(this.session);
  }

  /** The builder and hammer, made from the editor's code and joined to the rest of the app. */
  takeEditor(code: EditorCode): void {
    if (this.builder) return;
    const session = this.session, builder = new code.Builder(), hammer = new code.Hammer();
    builder.predict = this.predict;
    builder.onSnap = () => this.ui.hear?.("ghost/snap");
    hammer.heard = (cue) => this.ui.hear?.(cue);
    this.predict.heard = (kind, x, y, z) => this.sounds?.build.refused(kind, x, y, z);
    builder.planSlot = (forms, team, ox, oy, oz, dx, dy, dz, reach) => (session.world ? hammer.slots.find(session, session.world, this.reg, forms, team, ox, oy, oz, dx, dy, dz, reach) : null);
    builder.choice = this.choice;
    hammer.copyText = (text) => this.copyText(text);
    try { hammer.templates.restore(this.savedTemplates, code.pieceBook(this.reg)); } catch {}
    this.builder = builder;
    this.hammer = hammer;
    this.prompts.builder = builder;
    this.ui.screen<HammerBase>("hammer").hammer = hammer;
    this.ui.screen<StripBase>("strip").builder = builder;
    readHeldPlans(session);
  }

  /** Whether the first button, pressed now, is the editor's: a piece is chosen, or a piece or the hammer is in hand, and its code is on its way. */
  private editorComing(): boolean {
    if (this.builder || this.session.driving >= 0 || !this.ui.wantsPointerLock) return false;
    const inv = this.session.inventory, slot = inv && inv.hotbar >= 0 && this.session.held >= 0 ? inv.hotbar + this.session.held : -1;
    return this.choice.item !== 0 || (slot >= 0 && inv!.count[slot]! > 0 && editsWith(this.reg, inv!.item[slot]!));
  }
  /** The pieces set down that the server has not yet sent as rows (predict-build.ts). */
  readonly predict = new PredictBuild();

  /** Takes back the piece last set down, through its pickup. */
  undo(): void {
    if (this.predict.undo(this.session) === 0) this.builder?.say("Nothing to undo", this.nowMs);
  }

  /** The name of the body with entity index `entity` as the last sample has it: its own, or its kind's; "" for one not in view. */
  private nameOf(entity: number): string {
    const r = this.remote;
    for (let i = 0; i < r.count; i++) {
      if (r.id[i] !== entity) continue;
      const id = this.reg.ids[r.kind[i]!] ?? "";
      return r.name[i] || `a ${id.slice(id.indexOf(":") + 1).replaceAll("_", " ")}`;
    }
    return "";
  }
  readonly vehiclePlacement = new PlacementPart();
  /** What the use key would act on, and the words that say so (prompts.ts). */
  readonly prompts: Prompts;
  /** The vehicles worth walking to that shimmer for a moment. */
  readonly shimmer = new Shimmer();
  /** The things that hold loot, shining for a moment as they are come upon. */
  readonly shine = new Shine();
  /** The page, for travel between the servers of a cluster. The shell sets it; without one nobody travels. */
  page: Page | null = null;
  /** The page is on its way to another server, or has said it arrived. */
  private leaving = false;
  private arrived = false;
  /** The travel list was opened for a survivor turned away. */
  private turnedAway = false;
  /** Time of the last frame. */
  nowMs = 0;
  /** Entity index of the creature in the arms of the viewer's own body, as the last frame's remote sample says, or -1. */
  holding = -1;

  /** What the prompts keep of the use key and of what the look is on, for the keys' rows and the tests (prompts.ts). */
  get lookedAt(): number { return this.prompts.lookedAt; }
  get aimedBoat(): number { return this.prompts.aimedBoat; }
  get target(): number { return this.prompts.target; }
  get searchAimed(): number { return this.prompts.searchAimed; }
  get aimedCar(): number { return this.prompts.aimedCar; }
  get aimed(): number { return this.prompts.aimed; }
  set aimed(at: number) { this.prompts.aimed = at; }
  get eggAimed(): number { return this.prompts.eggAimed; }
  set eggAimed(at: number) { this.prompts.eggAimed = at; }
  get terminalAimed(): number { return this.prompts.terminalAimed; }
  set terminalAimed(at: number) { this.prompts.terminalAimed = at; }
  get seatNotice(): SeatNotice { return this.prompts.seatNotice; }
  get useDownAt(): number { return this.prompts.useDownAt; }
  set useDownAt(at: number) { this.prompts.useDownAt = at; }
  get useKept(): boolean { return this.prompts.useKept; }
  set useKept(on: boolean) { this.prompts.useKept = on; }
  get usePulse(): number { return this.prompts.usePulse; }
  set usePulse(frames: number) { this.prompts.usePulse = frames; }
  get eggKept(): boolean { return this.prompts.eggKept; }
  set eggKept(on: boolean) { this.prompts.eggKept = on; }
  /** What a press of the use key now would get into or out of: the seat the session is in, or what the prompt is on. */
  seatPress(): Ridden | null { return this.prompts.seatPress(this.session, this.remote); }
  /** The look as the prompts last cast it, and how far along it body `i` is met: the debug bar's (assets/look.ts). */
  protected get aim(): readonly number[] { return this.prompts.aim; }
  protected lookHit(i: number, ox: number, oy: number, oz: number, use = false): number { return this.prompts.lookHit(this.f, i, ox, oy, oz, use); }

  voice: VoicePort | null = null;
  /** Plays the world's sounds. Null in tests and wherever there is no audio: then no sound work is done at all. */
  sound: SoundSink | null = null;
  /** Made with the scene, where there is a sink and the assets stream. */
  sounds: Sounds | null = null;
  /** The browser sets up its worker before asking for sound. Null decodes inline. */
  soundDecoder: SoundDecoder | null = null;
  /** The music tracks the build lists (assets/music/music.json), once fetched; null for none. */
  musicTracks: readonly MusicTrack[] | null = null;
  /** The radio's stations and the songs and jingles the build has (assets/radio/), once fetched; null for no radio. */
  radioData: RadioData | null = null;
  radioSongs: readonly { id: string; seconds: number }[] = [];
  /** The radio's files came: stations.json, and songs.json's tracks (none where it is missing). */
  radioArrived(data: RadioData | null, songs: readonly { id: string; seconds: number }[]): void {
    if (!data || !Array.isArray(data.stations)) return;
    this.radioData = data;
    this.radioSongs = songs;
  }
  /** The page's side of the screens' video (client/shell/screen-video.ts), set on a map with an orb, and the player made with it. */
  screenHost: VideoHost | null = null;
  private screenPlayer: ScreenPlayer | null = null;
  /** Loads the prop screen player after a frame with a screen in reach. */
  loadFaces: (() => Promise<FaceScreens>) | null = null;
  /** The page's side of the prints on garments (client/shell/picture-array.ts), set before the first frame. */
  printHost: PrintHost | null = null;
  /** The volumes the sounds play at, as the settings have them this frame. */
  private readonly volumes = { master: 0, effects: 0, ambience: 0, music: 0, interface: 0, radio: 0 };
  /** Tames already heard of the session's queue, which the naming prompt empties. */
  private tamedHeard = 0;
  talking = false;
  private talkMode = MODE_TALK;
  /** With the talk key, Alt whispers and Shift yells. */
  alt = false;
  shift = false;

  talk(on: boolean): void {
    if (on === this.talking) return;
    this.talking = on;
    if (on) this.talkMode = this.alt ? MODE_WHISPER : this.shift ? MODE_YELL : MODE_TALK;
    this.voice?.talk(on, this.talkMode, this.ui.settings.toggleTalk);
  }

  /** Returns true if the page should not also act on the key. The rows of keys.ts say what each key does, first row first. */
  key(code: string, down: boolean, repeat = false, source = 0): boolean {
    if (down && !repeat) this.ui.inputDevice = source;
    if (code === "KeyC" && this.ui.playingField && this.session.driving >= 0 &&
      (this.reg.ids[this.session.bodyKind] === "core:yutyrannus" || this.reg.ids[this.session.bodyKind] === "core:basilisk" || this.reg.combat[this.session.bodyKind]?.pack)) {
      if (down && !repeat) {
        this.pulseMount = this.session.driving;
        this.mountButton = BTN_CROUCH;
      }
      return true;
    }
    if (down && !repeat && code === "KeyR" && !this.session.adminGun?.mode && this.ui.playingField && this.reg.sportBall[this.session.own.held]) this.sportCycle = true;
    return pressKey(KEY_ROWS, this, code, down, repeat, source);
  }

  mouseButton(button: number, down: boolean, source = 0): void {
    if (down && source !== 1) this.ui.inputDevice = source;
    if (source === 0 && button === 0 && down && this.ui.wantsPointerLock && this.ui.fieldPress(0, 0.5, 0.5)) return;
    const field = source === 2 ? this.ui.playingField : this.ui.wantsPointerLock;
    const gun = this.session.adminGun;
    if (gun?.mode && (button === 0 || button === 2)) {
      if (down && field) gun.press(this.session, button, this.cam, this.nowMs);
      if (!down) this.controls.mouseButton(button, false, source);
      return;
    }
    // The first press with a piece or the hammer in hand, before the editor has come, is given to it once it has.
    if (button === 0 && (this.earlyTap !== 0 || this.editorComing())) {
      if (down) [this.earlyTap, this.earlySource] = [1, source];
      else if (this.earlyTap === 1) this.earlyTap = 2;
      return;
    }
    const builder = this.builder, hammer = this.hammer;
    const building = !!builder?.active && this.session.driving < 0 && field;
    // The middle button holds a helmet's visor up (visor.ts). With a piece in hand it picks the built piece looked at.
    if (button === 1) {
      // With the template hammer it fills the plan, as F does: a pad's d-pad right presses it.
      if (hammer?.active && this.session.driving < 0 && field) { if (down) hammer.fill(); }
      else if (building && down) builder!.pick(this.session, this.reg);
      else this.visor.held = down && field;
      return;
    }
    // The mouse's own secondary button puts the piece in hand away. A pad's aim and a finger's do not.
    if (button === 2 && building && source === 0) {
      // A row being dragged is given up; with none, the piece is put away.
      if (down && !builder!.cancel()) builder!.putAway(this.session);
      return;
    }
    if (!field) { if (!down) this.controls.mouseButton(button, false, source); return; }
    if (button === 0 && this.vehiclePlacement.active) {
      if (down) this.vehiclePlacement.place(this.session);
      return;
    }
    // With the template hammer the first button copies or sets down, and the mouse's second puts the template away.
    if (hammer?.active && this.session.driving < 0 && (button === 0 || (button === 2 && source === 0 && hammer.chosen >= 0))) {
      if (down && button === 0) hammer.act();
      else if (down) hammer.choose(-1);
      return;
    }
    if (button === 0 && builder?.active) {
      // A place already asked for is not asked for twice. A piece the preview finds nothing wrong with is drawn at once:
      // one that goes down in rows when the button comes up, with the row the look swept out meanwhile.
      if (down) builder.press(this.session, this.reg, this.nowMs);
      else builder.release(this.session, this.reg, this.nowMs);
      return;
    }
    // The button that would strike throws what is in the arms, where the body looks.
    if (button === 0 && down && this.holding >= 0) {
      this.session.command(CMD_CARRY, (w) => w.u8(CARRY_THROW));
      return;
    }
    // Keep a quick tap until the server can see the rising edge.
    if (button === 2 && down && this.session.driving >= 0) {
      const id = this.reg.ids[this.session.bodyKind];
      if (id === "core:arthropluera" || id === "core:basilisk" || id === "core:tek_anky" || id === "core:ankylo" || id === "core:allosaur" || id === "core:deinonychus" || id === "core:direbear" || id === "core:daeodon" || id === "core:baryonyx" || id === "core:yutyrannus") {
        this.pulseMount = this.session.driving;
        this.mountButton = BTN_SECONDARY;
      }
    }
    if (button === 0 && down && this.reg.sportBall[this.session.own.held]) this.sportPress = true;
    this.controls.mouseButton(button, down, source, source === 2 && button === 0 && this.touch.pendingPrimary);
  }

  /**
   * A finger held still on the view at (x, y) canvas units: with a piece in hand, picks the built piece under it. Without
   * one, opens the wheel of the tribe's creature under it.
   */
  private pickAt(x: number, y: number): void {
    const world = this.session.world, b = this.builder, frame = this.ui.frame;
    if (!world || this.session.driving >= 0 || !this.ui.wantsPointerLock) return;
    this.cam.ray(x / Math.max(frame.width, 1), y / Math.max(frame.height, 1), this.dir);
    if (!b?.active && WHEEL_CODE.pick) WHEEL_CODE.pick(this.f, this.cam, this.dir);
    else if (!b?.active) {
      const from = { x: this.cam.x, y: this.cam.y, z: this.cam.z }, dir = [...this.dir];
      // The wheel's file is not here yet: the press waits for it.
      void askWheel().then(() => WHEEL_CODE.pick?.(this.f, from, dir), () => {});
    } else if (castWorld(world, this.cam.x, this.cam.y, this.cam.z, this.dir[0]!, this.dir[1]!, this.dir[2]!, BUILD_REACH + 4) === HIT_STRUCTURE) b.pick(this.session, this.reg, rayHit.ref);
  }

  gamepads(pads: readonly (PadSample | null)[], now: number): void {
    if (this.steer) this.pad.update(pads, now, this.padTarget);
  }

  look(dx: number, dy: number, source = 0): void {
    if (!(source === 2 ? this.ui.playingField : this.ui.wantsPointerLock)) return;
    // With the forms' wheel open the look chooses a form, and the view stays where it was.
    if (this.builder?.wheelOpen) this.builder.turnWheel(dx, dy);
    else this.director.look(this.f, dx, dy);
  }

  /** Whether a raised sight takes zoom steps: a scope that zooms, a glass, a visor. */
  get zooming(): boolean {
    return this.sight.zooming || this.session.airFeed.active;
  }

  /**
   * The mouse wheel's `deltaY` in pixels, lines or pages (`mode` 0, 1 or 2), and its sideways `deltaX`, as a browser gives
   * them. True when it was used.
   */
  wheel(deltaY: number, mode = 0, deltaX = 0): boolean {
    if (!this.ui.wantsPointerLock) return false;
    const notches = wheelNotches(deltaY, mode);
    // While building the wheel chooses the piece, and is no sight's zoom.
    if (this.builder?.active && this.session.driving < 0) {
      this.builder.scroll(notches, wheelNotches(deltaX, mode), this.shift, this.nowMs);
      return true;
    }
    if (this.hammer?.active && this.hammer.chosen >= 0 && this.session.driving < 0) {
      this.hammer.scroll(notches);
      return true;
    }
    return this.zoomBy(notches) || this.orbit.wheel(notches);
  }

  /** `notches` of zoom to the raised sight, down (positive) to widen: the wheel's, a pad's d-pad's, a finger's. True when one took them. */
  zoomBy(notches: number, alt = this.alt): boolean {
    if (this.session.airFeed.active) {
      this.feed.wheel(notches);
      return true;
    }
    return this.sight.zoomBy(notches, alt);
  }

  private cancelPulses(): void {
    this.pulseMount = -1;
    if ((this.sportPress || this.session.own.sportGrip) && this.reg.sportBall[this.session.own.held]) this.sportCancel = true;
    this.sportPress = this.sportCycle = false;
  }

  blur(): void {
    this.cancelPulses();
    if (this.touch.primary) this.touchTarget.cancelPrimary?.();
    this.controls.release();
    this.ui.cancelPresses();
    this.touch.reset();
    if (this.ui.touch) this.visor.held = false;
    this.builder?.strip.letGo();
    this.prompts.release();
    this.alt = this.shift = this.ui.shift = false;
    if (!this.ui.settings.toggleTalk) this.talk(false);
  }

  /**
   * A measurement run's steering, `ms` into its measured frames, the view held below 0; and the run's clock `run`, which
   * the scene's timers follow from the frame before it begins, in place of the page's (tool-hooks.ts).
   */
  autopilot(ms: number, run = -1): void {
    if (run >= 0 || this.tools) this.tooled().run(run, this.last);
    autopilot(this.controls, ms);
  }

  textInput(key: number, value: string): void {
    this.ui.input(key, value);
  }

  /**
   * `kind` is 0 for down, 1 for up, 2 for move, 3 for cancel and 4 for a lift (ui/events.ts). The position is in canvas
   * units. `finger` is 0 for a mouse, and a touch's own number, 1 or more, for a finger. `mods` holds the MOD_ bits.
   */
  pointer(kind: number, key: number, x: number, y: number, button: number, finger = 0, mods = 0): void {
    if (finger > 0) this.ui.inputDevice = 2;
    if (kind === 0 && (key === KEY_ZONE_MOVE || key === KEY_ZONE_LOOK)) {
      if (!this.ui.playingField) return;
      const onStick = key === KEY_ZONE_MOVE && !this.touch.floatingPad && this.touch.onPad(x, y, this.unit);
      if (!onStick && this.ui.screen<FieldDock>("dock").nearRim(x, y, this.ui.frame)) return;
    }
    if (this.touch.pointer(kind, key, x, y, finger, this.nowMs, this.touchTarget, this.unit)) return;
    if ((this.ui.playingField || this.ui.inspect) && kind === 0 && button === 0) pressHud(this.hud, key, this.ui.settings);
    this.ui.pointer(kind, key, x, y, button, this.session, finger, mods);
    if (this.ui.screen<MenuScreen>("menu").menu || this.ui.opened("air")) this.blur();
  }

  zoomMini(turn: number): void {
    zoomMinimap(this.hud, this.ui.settings, turn);
  }

  /** The entity index of the creature the server shows in the arms of the viewer's own body, or -1. */
  private heldInArms(): number {
    const r = this.remote;
    const seat = handleIndex(this.session.ownHandle) + 1;
    if (this.session.ownHandle === 0) return -1;
    // A thing too heavy to carry is dragged, not held in the arms.
    for (let i = 0; i < r.count; i++) if (r.seat[i] === seat && (r.cue[i]! & CUE_HELD) !== 0 && this.reg.heavyItem[r.kind[i]!] === 0) return r.id[i]!;
    return -1;
  }

  /**
   * Gives the keys a flyer's meaning while the predicted body is a mount that flies, and notes the tick its wing was asked
   * for. Returns whether they have it.
   */
  private flyerKeys(): boolean {
    const s = this.session;
    const c = this.controls;
    const flyer = s.sessionState === SESSION_ALIVE && s.driving >= 0 && this.reg.flies[s.own.kind] === 1;
    // A tab can first see the mount aloft. Holding jump for it would take control from Sir. EE.
    const byHand = flyer && (s.own.mflags & MF_LED) === 0;
    if (flyer !== c.onFlyer || byHand !== this.flyingByHand) c.fly(flyer, byHand && s.own.mode === MODE_FLYER, flyer && !!this.reg.groundActions[s.own.kind]?.soar);
    this.flyingByHand = byHand;
    const deck = s.sessionState === SESSION_ALIVE && s.driving >= 0 && this.reg.ids[s.own.kind] === "core:grayzer";
    c.deck(deck || (s.sessionState === SESSION_ALIVE && s.driving >= 0 && this.reg.ids[s.own.kind] === "core:bronto"));
    if (deck) void loadCollector();
    c.swim(s.sessionState === SESSION_ALIVE && s.driving >= 0 && !!this.reg.tamedMove[s.own.kind]?.breach);
    // A mount with its sword in its jaws takes Space, Q and C for its moves, until it lets the sword go.
    c.wield(s.sessionState === SESSION_ALIVE && s.driving >= 0 && s.mountHold === HOLD_WIELD);
    c.heli(s.sessionState === SESSION_ALIVE && s.driving >= 0 && this.reg.vehicle[s.own.kind]?.movement === "rotor");
    // A jet taken at rest or in the hover starts with VTOL on, so it lifts straight out of its hangar.
    c.jet(s.sessionState === SESSION_ALIVE && s.driving >= 0 && this.reg.vehicle[s.own.kind]?.movement === "jet", s.own.grounded || Math.hypot(s.own.vx, s.own.vy, s.own.vz) < 40);
    c.skate(s.sessionState === SESSION_ALIVE && s.driving >= 0 && isSkateboard(this.reg.vehicle[s.own.kind]));
    c.thrusterCar(s.sessionState === SESSION_ALIVE && s.driving >= 0 && thrustersOf(this.reg.vehicle[s.own.kind]) !== undefined);
    if (c.wing && !this.wingWas) this.wingFrom = s.simTick;
    this.wingWas = c.wing;
    // On foot and a fifth of a second into the air with a glider carried, C is the glider's (planning/workstreams/glider.md).
    const own = s.own;
    const falling = s.sessionState === SESSION_ALIVE && s.driving < 0 && !own.seat && own.mode === MODE_WALK && !own.grounded && own.glideGear !== 0;
    if (!falling) this.airFrom = s.simTick;
    c.glider(falling && (own.glide !== 0 || s.simTick - this.airFrom >= GLIDER_KEY_TICKS), s.simTick);
    c.suit(s.sessionState === SESSION_ALIVE && s.driving < 0 && !own.seat && own.mode === MODE_WALK && !own.grounded && (own.jetGear & JET_CUIRASS) !== 0);
    return flyer;
  }
  /** The tick the predicted body was last on the ground, in water or in a seat. */
  private airFrom = 0;

  /**
   * What the page's address asks of the frame (ToolHooks.address): effects off, and for a page that measures or is a
   * tool's look, its tier, volume, lines and view. An ordinary page's address asks nothing, and no hook is made for it.
   */
  address(get: (name: string) => string | null, pinned: boolean, orders: ToolOrders | null = null): void {
    if (pinned || get("off") !== null || get("ab") !== null || this.tools) this.tooled().address(get, pinned, orders, this.governor, this.ui.settings);
  }

  /** The tools' hooks, made and given their rows in the frame the first time one is asked for. */
  private tooled(): ToolHooks {
    if (!this.tools) {
      this.tools = new ToolHooks(this.supply);
      this.parts = this.listed();
    }
    return this.tools;
  }

  /** A tool's settings, which stand on its hooks (tool-hooks.ts). One left as the game has it makes no hooks. */
  get stress(): boolean { return this.tools?.stress ?? false; }
  set stress(on: boolean) { if (on || this.tools) this.tooled().stress = on; }
  get marks(): Mark[] { return this.tools?.marks ?? []; }
  get steer(): boolean { return this.tools?.steer ?? true; }
  set steer(on: boolean) { if (!on || this.tools) this.tooled().steer = on; }
  get plainSky(): boolean { return this.tools?.plainSky ?? false; }
  set plainSky(on: boolean) { if (on || this.tools) this.tooled().plainSky = on; }
  get fromEye(): boolean { return this.tools?.fromEye ?? false; }
  set fromEye(on: boolean) { if (on || this.tools) this.tooled().fromEye = on; }
  get off(): ReadonlySet<Effect> { return this.tools?.off ?? NO_EFFECTS; }
  set off(off: ReadonlySet<Effect>) { if (off.size > 0 || this.tools) this.tooled().off = off; }
  /** The obelisks' clock a picture tool holds, null for none; and a film's frame holding it at `seconds` (tool-hooks.ts). */
  get eyeHeld(): number | null { return this.tools?.eyeHeld ?? null; }
  holdEye(seconds: number): void { this.tooled().holdEye(seconds); }
  /** A picture tool's view held at `yaw` and `pitch` (tool-hooks.ts). */
  holdLook(yaw: number, pitch: number): void { this.tooled().holdLook(yaw, pitch); }

  /**
   * After the frame is handed to WebGL: our code took `ours` ms of it, `uploadMs` of them handing the assets' bytes to
   * the card and `buildMs` in frame(), on a canvas of `width` by `height` device pixels.
   */
  drawn(packet: FramePacket, ours: number, width = 0, height = 0, uploadMs = 0, buildMs = 0): void {
    this.worldFrames++;
    this.frames?.record(this.nowMs, this.interval, ours, uploadMs, this.scene?.assets.residency ?? null, this.sounds?.library ?? null);
    // The debug bar's picture is the canvas as just drawn, and its record takes the row above (debug/debug.ts).
    this.ui.debug?.drawn(packet, ours, width, height, uploadMs, buildMs);
    const budget = this.scene?.budget;
    const crowns = budget && budget.squeeze < SQUEEZE_MOST ? budget.last.crowns : 0;
    const work = workMs(packet.triangles, packet.drawCount, packet.castTriangles, packet.castDraws, packet.tier.shadows.size);
    const city = (this.scene?.city?.drawn.reduce((n, t) => n + t, 0) ?? 0) + (this.scene?.blocks?.stats.triangles ?? 0);
    this.pacer.hz = this.ui.settings.frameRate;
    this.governor.target = Math.max(TARGET_MS, this.pacer.hz > 0 ? this.pacer.interval : 0);
    this.governor.shares = true;
    const detail = packet.detailCount || packet.frame[WATER_MARK_COUNT] || packet.frame[WATER_HIT_COUNT] || packet.frame[FRAME.reflection + 3];
    const prior = this.prior;
    this.prior = [this.nowMs, 0, ours, packet.assetUploads.length + packet.texUploads.length > 0, work, crowns * PHONE_MS.triangle, city * PHONE_MS.triangle, (this.scene?.fx?.screens.mask ?? 0) | (this.scene?.prints.mask ?? 0) | (this.scene?.eye ? EYE_DRAWN : 0) | (detail ? DETAILS_DRAWN : 0)];
    if (prior && this.interval > 0) this.governor.frame(this.nowMs, this.interval, prior[2], prior[3], prior[4], prior[5], prior[6], prior[7]);
    this.session.prediction.page(ours, packet, this.scene?.assets.residency, this.governor, this.dpr, width, height);
  }

  /** The shell says the graphics card ran out of memory or lost everything. On every third time the graphics tier falls by one. */
  pressure(): void {
    // What follows is the uploads of all that was lost, or of what failed, which are no reason to step.
    this.governor.pause(this.nowMs);
    if (!this.scene?.assets.pressure()) return;
    [this.ui.settings.tier, this.ui.settings.chosen] = [this.scene.assets.tier.name, true];
    this.ui.chat.print(TEXT_NOTICE, `The graphics card keeps running out of memory, so the graphics setting is now ${this.ui.settings.tier}.`, this.session.serverTick);
  }

  /**
   * Asks for the cluster's servers while the travel list is open, and goes where a ticket or a choice says: with a ticket to
   * the server the survivor left for, without one to a server chosen once this one closed. A survivor turned away, or a
   * server full, shows the list, and the server it left is on it.
   */
  private travel(nowMs: number): void {
    const { page, session } = this;
    const t = this.ui.screen<TravelBase>("travel");
    if (!page || this.leaving) return;
    if (session.state === "active" && !this.arrived) {
      this.arrived = true;
      page.arrived();
      // Asked for once the world is in, so the first frame waits for nothing more.
      page.json("links.json").then((answer) => (this.ui.screen<MenuScreen>("menu").links = siteLinks(answer)), () => {});
    }
    if (session.state === "closed" && (session.closeReason === REJECT_TRAVEL || session.closeReason === REJECT_FULL) && !this.turnedAway) {
      this.turnedAway = t.open = true;
      t.askedAt = -Infinity;
    }
    const trip = session.travelled;
    if ((t.open || trip) && nowMs - t.askedAt >= TRAVEL_REFRESH_MS) {
      t.askedAt = nowMs;
      page.json("cluster.json").then(
        (list) => {
          t.list = list as ClusterList;
          t.note = "";
        },
        () => {
          t.note = "this server did not say which servers are in its cluster";
        },
      );
    }
    const list = t.list;
    if (!list) return;
    const to = trip ? list.servers.find((s) => s.world === trip.world) : t.goTo;
    if (!to) return;
    this.leaving = true;
    page.go(trip ? arrivalAddress(serverAddress(list, to, page), session.name, trip.ticket) : joinAddress(serverAddress(list, to, page), session.name));
  }

  /**
   * Where the shell's frame was on the page's clock, which the shell writes each frame for the debug bar (debug/spans.ts
   * SpanRing.close): its start, just before frame(), just after it, once the interface is applied, and once it is drawn.
   */
  readonly shellMarks = new Float64Array(5);
  /** What times the frame while the debug bar is on, and the slots of the app's own spans. */
  private timer: Probe | null = null;
  private readonly spans = { app: -1, measure: -1, turn: -1, update: -1, sample: -1, build: -1 };

  /**
   * What times the frame while the debug bar is on (debug/spans.ts): measure, turn and each part under "app", and the
   * scene's build under the part "build". Null, as in the game, runs the parts as rows() has them, with no wrappers.
   */
  get probe(): Probe | null {
    return this.timer;
  }
  set probe(probe: Probe | null) {
    this.timer = probe;
    const s = this.spans;
    if (probe) {
      s.app = probe.slot("app", probe.slot("frame", -1));
      s.measure = probe.slot("measure", s.app);
      s.turn = probe.slot("turn", s.app);
      s.update = probe.slot("update", s.turn);
      s.sample = probe.slot("sample", s.turn);
      s.build = probe.slot("build", s.app);
    }
    this.parts = this.listed();
    this.scene?.time(probe, s.build);
  }

  /** While the frame is timed: `slot` ran from `from` until now. Returns now, or 0 untimed. */
  private lap(slot: number, from: number): number {
    const probe = this.timer;
    if (!probe) return 0;
    const now = probe.now();
    probe.add(slot, from, now);
    return now;
  }

  /** Returns what to draw in the world, or null until the world has arrived. `ui.frame` is always ready. */
  frame(nowMs: number, width: number, height: number): FramePacket | null {
    const f = this.f, probe = this.timer, from = probe ? probe.now() : 0;
    probe?.begin(this.shellMarks[0] || from);
    this.measure(f, nowMs, width, height);
    const measured = this.lap(this.spans.measure, from), turned = this.turn(f);
    this.lap(this.spans.turn, measured);
    const parts = this.parts;
    if (turned) for (let i = 0; i < parts.length; i++) parts[i]!.step(f);
    this.lap(this.spans.app, from);
    return turned ? f.packet : null;
  }

  /** The frame's parts in rows()'s order, each timed by its name while the debug bar's probe is on. */
  private listed(): FramePart[] {
    const rows = this.rows();
    return this.timer ? this.timer.parts(rows, this.spans.app) : rows.map((r) => r[1]);
  }

  /**
   * The frame's parts, once the session has had its turn and there is a world, each by the name the debug bar times it
   * by. A part's place here is its place in the frame. A new part is a file of its own and a line here. The rows written
   * out here are the app's own still.
   */
  private rows(): PartRow[] {
    const tools = this.tools;
    return [
      // A tool's lines are typed and its look held before anything reads the look.
      ...(tools ? [["tool lines", tools.lines] as const] : []),
      // The camera's subject and its view; the instruments of a vehicle driven, whose speed widens the view; the aim and any sight.
      ["director", this.director],
      ["harvest", { step: f => this.harvest?.step(f) }],
      ["dash", this.dash],
      ["sight", this.sight],
      // A teleport's show, which widens the view a traveller has from the lock.
      ["teleports", this.teleports],
      // Who drags a heavy thing in its mouth, before any creature is posed, the own mount first among them.
      ["heavy", this.heavy],
      ["soar", this.soar],
      // With the view decided: the own body as it is drawn, then the camera placed.
      ["body", this.director.body],
      // A body the server leads, drawn between its last server bodies, before the camera is placed on it.
      ["led", { step: (f) => ledStep(f, this.director) }],
      ["fallen", this.fallen],
      // The view from the sky: its middle, zoom and look, before the camera is placed over it.
      ["sky view", this.skyView],
      ["place", this.director.place],
      // A drone flown: its feed's zoom, view and interference, over the camera placed at it.
      ["feed", this.feed],
      // The map events told, read and handed to the scene at the tick the remote bodies are shown at.
      ["map events", this.mapEvents],
      // The ion strikes told, handed to the scene at the render clock.
      ["ion", this.ion],
      ["mounts", this.mounts],
      // The vehicles that would start, marked for a moment as they come near or are aimed at.
      ["shimmer", this.shimmer],
      ["shine", this.shine],
      // What the session brought is handed to what draws it, and the frame is built at the tier chosen.
      ["absorb", { step: (f) => this.absorb(f) }],
      // The soul balls' events, kept for their shows, which the bodies' pass draws.
      ["soul show", { step: (f) => this.soulShow()?.step(f) }],
      // What met the water this frame, for the water, the details and the sound to read.
      ["water hits", this.waterHits],
      // A guided missile's smoke, from the missile drawn.
      ["missile trails", this.missileTrails],
      ...(tools ? [["tool stage", tools.stage] as const] : []),
      ["build", { step: (f) => this.build(f) }],
      ...(tools ? [["tool finish", tools.finish] as const] : []),
      ["sound", this.guarded("sound", { step: (f) => this.hear(f) })],
      ["ghost", { step: (f) => this.ghost(f) }],
      // The soul ball's play throw let go of when the hand changes, and whether a recall would reach.
      ["play", PLAY_PART],
      // What the use key is on, and the voice port told where speakers are. Then the HUD, which reads all of the above.
      ["prompts", this.guarded("prompts", this.prompts)],
      ["voice", this.guarded("voice", this.heard)],
      ["hud", this.guarded("hud", { step: (f) => this.fillHud(f) })],
      ["interface", { step: (f) => this.interface(f) }],
    ];
  }

  /** The frame's time and window, the interface's canvas for it, and the modules a setting first asks for. */
  private measure(f: AppFrame, nowMs: number, width: number, height: number): void {
    const dt = this.last < 0 ? 16 : nowMs - this.last;
    this.interval = this.last < 0 ? 0 : dt;
    this.last = nowMs;
    this.frames?.target.frame(this.interval);
    this.fps += (1000 / Math.max(dt, 1) - this.fps) * 0.05;
    f.nowMs = nowMs;
    f.sceneMs = this.tools ? this.tools.sceneMs(nowMs) : nowMs;
    f.dt = dt;
    f.width = width;
    f.height = height;
    f.aspect = width / Math.max(height, 1);
    f.steer = this.steer;
    f.fromEye = this.fromEye;
    f.voice = this.voice;
    f.talking = this.talking;
    f.talkMode = this.talkMode;
    // The interface's canvas for this window: shorter for a short one, with the screen's edges kept clear.
    const ui = this.ui, units = canvasHeight(width, height);
    this.unit = Math.max(height, 1) / units;
    ui.canvasHeight = units;
    ui.frame.unit = this.unit;
    ui.frame.left = this.insets[0]! / this.unit; ui.frame.top = this.insets[1]! / this.unit; ui.frame.right = this.insets[2]! / this.unit; ui.frame.bottom = this.insets[3]! / this.unit;
    ui.flyer = this.controls.onFlyer;
    ui.swimmer = this.controls.onSwimmer;
    ui.building = this.builder?.active ?? false;
    ui.placing = this.vehiclePlacement.active;
    ui.canTalk = this.voice !== null && this.voice.notice === "";
    ui.creatureAhead = this.lookedAt >= 0;
    ui.aimed = this.target >= 0;
    this.touch.frame(nowMs, ui.touch ? ui.touchShown : 0, this.touchTarget, ui.touch && ui.playingField && !!ui.frame.find(KEY_ZONE_LOOK));
    if (ui.touch && this.visor.held && (!ui.playingField || !this.hud.visorReady)) this.visor.held = false;
    ui.screen<MenuScreen>("menu").storage?.step(ui, forTouch(tierOf(ui.settings.tier), ui.settings.touchFirst), this.stream?.port ?? null, this.scene?.assets.residency ?? null, this.sounds?.library ?? null, nowMs);
    this.nowMs = nowMs;
    // The debug bar is a file of its own, fetched once Settings.debug is first on.
    if (!ui.settings.debug || this.session.state === "closed") {
      if (ui.debug) {
        ui.debug.stop();
        ui.debug = null;
      }
    } else if (!ui.debug && !this.debugAsked) {
      this.debugAsked = true;
      void import("./debug/debug.ts").then((m) => {
        this.debugAsked = false;
        if (ui.settings.debug && this.session.state !== "closed") ui.debug = new m.DebugBar(this);
      }, () => (this.debugAsked = false));
    }
  }

  /**
   * The session's turn: the keys' pulses and meanings, the input sent and the own body predicted, the others sampled.
   * False until there is a world, and once the session has closed: then the interface is built and nothing is drawn.
   */
  private turn(f: AppFrame): boolean {
    const session = this.session, hud = this.hud, c = this.controls, nowMs = f.nowMs;
    if (!this.facing && session.state === "active") {
      // Mouse movement while connecting is an offset from the arrival view, not a reason to face +Z.
      c.yaw += session.ownYaw;
      c.pitch += session.ownPitch;
      this.facing = true;
    }

    this.travel(nowMs);
    const menu = this.ui.screen<MenuScreen>("menu");
    if (menu.leftWorld) { menu.leftWorld = false; this.page?.go("./?screen=roster"); }
    if (menu.reconnectRequested) { menu.reconnectRequested = false; this.page?.reload?.(); }
    if (session.state === "closed") {
      this.dash.none(hud);
      // Only the reasons a player can act on are spelled out.
      // A page the server sent to wait, or one that lost it, says so: it comes back by itself (waiting.ts).
      hud.status = session.waiting !== "" ? session.waiting : session.leaving ? "The server is restarting. One moment." : session.lost ? "The server went away. Waiting for it to come back." : session.travelled ? "travelling to another server" : session.closeReason === REJECT_TRAVEL ? `turned away: ${session.closeText}` : session.closeReason === REJECT_FULL ? "turned away: this server is full" : session.closeReason === REJECT_PASSWORD ? "disconnected: this server asks a password, and that was not it" : session.closeReason === REJECT_SIGNIN ? "disconnected: this server asks you to sign in; open its start page" : session.closeReason === REJECT_DENIED ? "disconnected: this survivor belongs to another account or browser" : session.closeReason === REJECT_NAME ? "disconnected: that name is taken in this world" : session.closeReason === CLOSED_BAD_CONTENT ? "disconnected: this client's content is not this server's" : session.closeReason === REJECT_VERSION || session.closeReason === CLOSED_BAD_VERSION ? "disconnected: this page is not the server's version; reload it" : `disconnected (reason ${session.closeReason})`;
      this.ui.build(f.aspect, hud, session);
      if (this.sound) this.sounds?.hush(this.sound);
      return false;
    }
    if (this.ui.screen<MenuScreen>("menu").menu || this.ui.inspect) this.blur();
    this.prompts.pulse(c);
    this.sight.hold(nowMs, c);
    f.holding = this.holding = this.heldInArms();
    if (session.adminGun?.mode) {
      session.adminGun.step(f);
      this.choice.item = 0;
      this.orbit.cut();
    }
    const flyer = this.flyerKeys();
    f.airFrom = this.airFrom;
    this.director.airControls(f);
    if (!session.airCamera.id) this.director.cockpitNow(f);
    const updating = this.timer ? this.timer.now() : 0;
    const previousTick = session.simTick;
    const sport = this.reg.sportBall[session.own.held];
    const pulse = this.pulseMount >= 0 && this.pulseMount === session.driving ? this.mountButton
      : sport ? (this.sportCancel ? BTN_MELEE : (this.sportPress ? BTN_PRIMARY : 0) | (this.sportCycle ? BTN_RELOAD : 0)) : 0;
    if (f.steer) {
      const buttons = pulse | this.sight.buttons(this.holding >= 0 ? c.buttons & ~HANDS_FULL : c.buttons);
      const once = (this.touch.pendingPrimary ? c.touchOnly & BTN_PRIMARY : 0) | (pulse & ~c.buttons);
      session.update(nowMs, c.moveX, c.moveZ, c.yaw, c.pitch, buttons, once);
    } else session.update(nowMs, 0, 0, c.yaw, c.pitch, sport ? BTN_MELEE : 0);
    if (session.simTick !== previousTick) {
      this.sportPress = this.sportCancel = this.sportCycle = false;
      this.pulseMount = -1;
      this.touch.sampled(this.touchTarget);
    }
    this.lap(this.spans.update, updating);
    // Once a tick has stepped with its jump held, a flyer not in the air came down or would not go up.
    if (flyer && c.wing && session.simTick > this.wingFrom && session.own.mode !== MODE_FLYER) c.land();
    const world = session.world;
    if (session.state !== "active" || !world || this.waitsForVehicles()) {
      this.dash.none(hud);
      hud.status = "connecting";
      this.ui.build(f.aspect, hud, session);
      if (this.sound) this.sounds?.hush(this.sound);
      return false;
    }
    f.world = world;
    this.arrive(f, world);
    return true;
  }

  /** A seated player already has the drive. A shot may already have asked for the effects. */
  askLate(): void {
    void askVehicles().catch(() => {});
    wantEffects();
    void import("./ui/storage.ts").then((m) => (this.ui.screen<MenuScreen>("menu").storage = new m.StoragePage({ textWidth, wrapText, glass })), () => {});
  }

  /** Start the module alongside the catalogue. A failed import can be retried next frame. */
  askSounds(): void {
    this.soundWanted = true;
    if (!this.split || GameApp.late || this.soundAsked) return;
    this.soundAsked = true;
    void import("./sound-late.ts").catch(() => (this.soundAsked = false));
  }

  /** Asks for the vehicles' code once a world frame is drawn; the first frame waits for it while the own body is seated. */
  private waitsForVehicles(): boolean {
    const s = this.session;
    return waitForVehicles(this.worldFrames, seatedOrDriving(s.own.seat, s.driving, !!s.registry.vehicle[s.own.kind]));
  }
  /** The shots and what finds the water, made once the effects' code has come; the shots handed to the scene once there is one. */
  private effects(): EffectsMade | null {
    let made = this.effectsMade;
    if (!made) {
      const code = EFFECTS_CODE.code;
      if (!code) return null;
      this.hud.combat.harvest = new code.HarvestHud();
      const shots = new code.Shots(this.shown), water = new code.WaterHits(this.f.waterHits);
      water.sensitivity = this.splashSensitivity;
      shots.onWater = water.shot;
      shots.onEnd = (x, y, z, ammo, body) => this.sounds?.actions.ended(x, y, z, ammo, body);
      made = this.effectsMade = { shots, water, breaks: new code.BreakEffects(this.reg, this.pack.palette), Falling: code.Falling };
    }
    const world = this.session.world, session = this.session;
    if (this.scene && world && !this.falling) {
      this.falling = this.scene.falling = new made.Falling(this.reg.halfY, (x, z) => world.hf.heightAt(x, z), {
        reg: this.reg,
        floorUnder: (x, y, z) => (castWorld(world, x, y, z, 0, -1, 0, 512, true) === HIT_NONE ? world.hf.heightAt(x, z) : y - rayHit.t),
        structs: world.structs,
        mapKind: (chunk, slot) => session.mapKind(chunk, slot),
      });
    }
    if (this.scene && this.scene.shots !== made.shots) {
      this.scene.shots = made.shots;
      // What shots strike, and where a vehicle's gun is, come in a file the first frame does not wait for.
      this.harvest = new EFFECTS_CODE.code!.HarvestContact(this, this.f, made.shots);
    }
    return made;
  }
  harvest: HarvestContact | null = null;
  private effectsMade: EffectsMade | null = null;

  /** The soul balls' shows, made once their code has come and handed to the scene once there is one. */
  private soulShow(): SoulShow | null {
    if (!this.souls && Scene.soul) {
      this.souls = new Scene.soul.SoulShow(this.shown);
      this.souls.heard = (moment, keep, x, y, z) => this.sounds?.actions.ball(moment, keep, x, y, z);
    }
    if (this.souls && this.scene && this.scene.soulShow !== this.souls) this.scene.soulShow = this.souls;
    return this.souls;
  }

  /** With a world: the scene made for it once, the sounds once their code has come, and the others sampled for the frame. */
  private arrive(f: AppFrame, world: NonNullable<ClientSession["world"]>): void {
    const session = this.session, hud = this.hud;
    if (this.shown !== session.registry) {
      this.shown = session.registry;
      f.seatedAim = new SeatAimPart(this.shown, this.pack);
      this.ui.registry = this.shown;
      if (this.effectsMade) this.effectsMade.shots.reg = this.shown;
      if (this.souls) this.souls.reg = this.shown;
    }
    if (!this.scene) {
      // Sounds share the asset port, each side taking only what it asked for.
      this.split = this.sound && this.stream ? new SplitPort(this.stream.port) : null;
      f.scene = this.scene = new Scene(world, this.reg, this.pack, this.split ? { manifest: this.stream!.manifest, port: this.split.assets } : this.stream, { farPalms: this.tools?.farPalms ?? false });
      this.effects();
      this.scene.listener = session;
      this.scene.waterHits = this.f.waterHits;
      this.scene.supply = this.supply;
      this.scene.characters.edition = session.peopleBook.editionColours;
      this.scene.characters.voice = this.mouthOf;
      this.scene.editionPrint = (edition) => session.peopleBook.edition(edition)?.print ?? null;
      this.scene.prints.host = this.printHost;
      this.ui.screen<EmoteBase>("emotes").has = (n) => this.scene!.characters.emoteKnown(n);
      this.tools?.dress(this.scene, world);
      if (this.timer) this.scene.time(this.timer, this.spans.build);
      this.effects();
      // A city piece taking a form in place throws what leaves it.
      if (!this.swapsHeard) hearStructures(session, (was, kind, x, y, z, _hpWas, _hp, cause) => this.falling?.swap(was, kind, x, y, z, cause));
      this.swapsHeard = true;
      const chart = (hud.chart = new Chart(world.hf, this.pack.palette));
      this.ui.frame.images[IMAGE_MINIMAP] = chart.mini.image;
      this.ui.frame.images[IMAGE_MAP] = chart.full.image;
    }
    const scene = (f.scene = this.scene);
    // The sound library starts once the sounds' rows and its code have come; a code that failed to come is asked for again.
    if (this.soundWanted && !GameApp.late) this.askSounds();
    const code = GameApp.late;
    if (this.split && code && !this.sounds && this.stream!.manifest.sounds) {
      this.sounds = new code.Sounds(this.stream!.manifest, this.split.sounds, this.reg, (kind) => this.scene!.characters.creature(kind), this.soundDecoder ?? undefined, this.pack.header.details?.sheets ?? []);
      code.hearSession(session, this.sounds);
      this.sounds.waterHits = this.f.waterHits;
      this.ui.hear = (key) => this.sounds?.hearUi(code.cueKey(key));
    }
    const trees = session.predictedTrees;
    if (trees) for (const event of trees.present()) {
      scene.hideNode(event.ref, event.action === "break");
      const fell = scene.fx?.treeFalls;
      if (!fell) wantEffects();
      fell?.add(event, f.sceneMs);
      if (event.action === "break") {
        const size = session.nodeField!.forms.size[event.form]! / 64;
        scene.details.nodeBreak(event.kind, event.ref, event.x, event.y, event.z, session.renderClock - session.remoteDelay, size);
        this.sounds?.build.treeImpact(event.kind, event.x, event.y, event.z);
      }
    }
    hud.status = this.debug ? `${scene.assets.line()}${this.sounds ? `; ${this.sounds.line()}` : ""}` : "";
    // Sampled before the camera, which puts a passenger in its seat on the vehicle as it is drawn.
    const sampling = this.timer ? this.timer.now() : 0;
    session.sampleRemote(this.remote);
    this.lap(this.spans.sample, sampling);
  }

  /** What the session brought this frame is handed to what draws it, and the scene is told the time. */
  private absorb(f: AppFrame): void {
    const session = this.session, hud = this.hud, cam = this.cam, world = f.world, scene = f.scene, sceneMs = f.sceneMs;
    // A blow on a wreck is told by no row within a rung: its hit says what it landed on, for its sparks and its sound.
    let waiting = 0;
    for (const hit of session.crashes.pending) {
      if (!session.feelsCrash(hit) && hit.tick > this.remote.tick) {
        session.crashes.pending[waiting++] = hit;
        continue;
      }
      this.sounds?.vehicles.crash(hit, this.sounds.hear);
      scene.details.carCrash(hit);
      if (this.ui.settings.viewKick && session.feelsCrash(hit)) this.sight.jolt(Math.min(.85, hit.speed / 45));
    }
    session.crashes.pending.length = waiting;
    const made = this.effects();
    this.harvest?.contacts.frame(f, this.harvest.impacts, this.governor.level > 0);
    made?.breaks.blows(session.events, session.serverTick);
    // Two blades that met throw sparks where they met.
    for (const e of session.events) {
      if (e.kind === EVENT_COLLECT && !e.blown) { e.blown = true; collect(scene, e); }
      if (e.kind !== EVENT_CLASH || e.blown) continue;
      e.blown = true;
      scene.details.clash(e.x, e.y, e.z, Math.round(e.x * 7 + e.z * 13));
    }
    // Sound takes the shots, hits, tames and blows on bodies before the tracers, hit marks and scene use them up; the tracers
    // then write on each shot what it met, which sound reads this frame.
    made?.shots.pilot.frame(session);
    this.sounds?.absorb(session.events, session.fired, session.tamed.slice(this.tamedHeard).map((t) => t.handle), session.impacts);
    this.tamedHeard = session.tamed.length;
    const shots = made?.shots;
    if (shots) {
      this.heldShots.give(session, sceneMs);
      shots.absorb(session, world, sceneMs, this.remote);
      shots.step(world, this.remote, session.tickClock, sceneMs);
    } else this.heldShots.hold(session, sceneMs);
    this.harvest?.impacts.flush();
    scene.shotTick = session.tickClock;
    // Blows that landed on bodies near: each is drawn snapping back where it was struck (render/impact-springs.ts).
    if (session.impacts.length > 0) {
      const r = this.remote, own = handleIndex(session.ownHandle), ch = scene.characters;
      for (const im of session.impacts) {
        if (im.id === own) ch.impact(session.ownKind, own, f.body.yaw, im.bone, im.dx, im.dy, im.dz, im.strength);
        else for (let j = 0; j < r.count; j++) if (r.id[j] === im.id) { ch.impact(r.kind[j]!, im.id, r.yaw[j]!, im.bone, im.dx, im.dy, im.dz, im.strength); break; }
      }
      session.impacts.length = 0;
    }
    // Pieces set down and awaited are drawn from the frame of the click, and the preview gives way to one where it stood.
    this.predict.step(session, f.nowMs);
    this.predict.fill(scene.predicted, GHOST_BAD, f.nowMs);
    if (scene.ghost.kind !== 0 && this.predict.covers(scene.ghost.x, scene.ghost.y, scene.ghost.z)) scene.ghost.kind = 0;
    const air = this.ui.screen<AirRadio>("air");
    air.update(session, this.remote, world, cam);
    scene.airSupport.preview = air.marking ? air.spot : null;
    scene.airSupport.view = session.airSupport;
    scene.airSupport.tick = session.tickClock;
    this.supply.list = session.supply;
    this.supply.tick = session.tickClock;
    if (!made && session.rubble.length + session.groans.length > 0) wantEffects();
    made?.breaks.take(session.rubble);
    // A building about to come down is heard where it gave, as a collapse's rumble is.
    for (const gave of session.groans) this.sounds?.build.breaking(HEARD_RUMBLE, 0, gave.x, gave.y, gave.z, 0.5);
    session.groans.length = 0;
    made?.breaks.flush(scene.details, scene.assets.tier, session.renderClock - session.remoteDelay, cam.x, cam.y, cam.z, this.sounds?.build ?? null, this.sight);
    // Fragments count from their break's tick by the clock this client hears the server's ticks on.
    if (this.falling) this.falling.absorb(session.rubble, sceneMs, cam.x, cam.y, cam.z, session.renderClock);
    else session.rubble.length = 0;
    // Collapses told from afar: a column of dust over each (render/dust-columns.ts).
    const dust = scene.fx?.dust;
    if (dust) for (const fell of session.collapses) dust.add(fell, sceneMs);
    session.collapses.length = 0;
    this.falling?.step(sceneMs, session.renderClock);
    if (this.falling) {
      if (this.sounds) this.sounds.build.debris(this.falling.landed);
      else this.falling.landed.length = 0;
    }
    const beams = scene.beams;
    beams.length = 0;
    if (session.corpseLocator) for (const m of session.markers) if (m.kind === MARKER_DEATH && m.kit) beams.push(m.x, m.y, m.z);
    hud.dpr = this.dpr;
    scene.hour = this.hud.hour = this.sky.step(session.serverTick, session.dayOffset, session.clock, this.interval, this.ui.screen<MenuScreen>("menu").held.hour, session.creative);
    scene.viewHeight = f.height;
    scene.now = sceneMs;
    scene.eyeSeconds = session.renderClock / TICK_RATE;
  }

  /** The tier the frame is drawn at and its canvas, what the session is asked to send for it, and the frame built. */
  private build(f: AppFrame): void {
    const session = this.session, scene = f.scene, nowMs = f.nowMs, width = f.width, height = f.height, tools = this.tools;
    scene.finishGloss = this.ui.settings.finishGloss;
    scene.roadFinish = this.ui.settings.roadFinish;
    scene.assets.residency.holdBack = this.session.behind;
    const chosen = forTouch(tierOf(this.ui.settings.tier), this.ui.settings.touchFirst);
    const governor = this.governor.tier(chosen, this.ui.settings.steady, this.dpr, nowMs), governed = tools ? tools.tier(governor) : governor;
    if (this.tierReady && chosen !== this.warmedBase) this.warming.splice(0, Infinity, ...ladder((this.warmedBase = chosen), this.dpr).map((l) => (tools ? tools.tier(l.tier) : l.tier)));
    if (this.tierReady && this.warming.length > 0) this.tierReady(this.warming.shift()!);
    if (!this.tierShown || governed === scene.assets.tier || !this.tierReady || this.tierReady(governed)) {
      scene.assets.tier = governed;
      this.tierShown = true;
    }
    const ratio = canvasRatio(scene.assets.tier, this.dpr, width, height);
    scene.canvasWidth = Math.floor(width * ratio);
    scene.canvasHeight = Math.floor(height * ratio);
    scene.supersampled = ratio > ownRatio(scene.assets.tier, this.dpr);
    // The scene's share is of the canvas the chosen tier draws at the screen's own pixels; the governor's steps take
    // their shares of it (governor.ts).
    const own = width * height * ownRatio(chosen, this.dpr) ** 2;
    scene.share = sceneShare(chosen, (tools ? tools.shareAsked : 0) || (RESOLUTIONS[this.ui.settings.resolution]?.share ?? 0), own);
    this.ui.settings.autoShare = sceneShare(chosen, 0, own);
    const auto = this.ui.settings.resolution === 0 && !scene.eye && !scene.optic.feed && (scene.assets.tier.post?.scale ?? 1) === 1;
    scene.governed = tools ? 1 : this.governor.turnShare(nowMs, this.cam, auto);
    session.view(scene.assets.tier.view, this.ui.settings.snapshotBytes);
    // The map's own city is drawn to the end of the view, as blocks past the far city, so that is how far its pieces gone are asked for.
    session.askFar(scene.assets.tier.reach.bases, scene.assets.tier.reach.city > 0 ? scene.assets.tier.viewDistance : 0);
    session.holdNodes(scene.assets.tier.nodes.chunks);
    scene.characters.corpseMotions = session.corpseMotions;
    // Damage numbers are drawn with the world, where the server's rule and the reader's setting let them.
    if (scene.fx) scene.fx.damage.enabled = session.damageNumbers && this.ui.settings.damageNumbers;
    // A scene the Screens page holds the ball to comes before the world's own setting.
    scene.orbOnly = heldScene(session.screens[0], session.orbOnly);
    scene.orbGain = session.orbGain;
    this.splashSensitivity = session.splashSensitivity;
    if (this.effectsMade) this.effectsMade.water.sensitivity = session.splashSensitivity;
    if (scene.fx) scene.fx.splashes.strength = session.splashStrength;
    if (scene.splashMeshes) scene.splashMeshes.least = session.splashMeshSize;
    const player = this.screenHost && Scene.orb ? (this.screenPlayer ??= new Scene.orb.ScreenPlayer(this.screenHost)) : null;
    scene.orbScreen = player?.step({ state: session.screens[0], tick: session.renderClock, option: this.ui.settings.videoScreens, tierVideo: scene.assets.tier.orb.video, sites: session.world?.orbs, cam: this.cam, height, now: nowMs, artIdle: scene.assets.residency.flying + scene.assets.residency.waiting === 0 }) ?? null;
    const screens = scene.fx?.screens;
    if (screens) {
      screens.states = session.screens;
      screens.tick = session.renderClock;
      screens.option = this.ui.settings.videoScreens;
      if (this.loadFaces) screens.request(this.loadFaces, nowMs);
    }
    scene.wants = this.texgen?.wants ?? null;
    scene.roadLighting.distant = session.roadLights;
    scene.roadLighting.clock = session.renderClock;
    // A stat sheet's figure as the interface asked for it last frame, drawn on its own stage and read back into its image.
    if ((scene.figure = this.ui.frame.figure)) askFigure(session, this.unit * Math.min(this.dpr, 1.5));
    f.packet = scene.build(this.cam, this.remote);
    this.ui.frame.images[IMAGE_FIGURE] = f.packet.figure?.image ?? null;
    player?.upload(f.packet, scene.orbDrawn, this.cam.fovY / Math.max(1, scene.canvasHeight));
    session.requestCorpseMotions(scene.characters.corpseCheckpointRequests);
  }

  /**
   * The HUD, last before the interface is built: each widget fills its slice of the model from the session and from what
   * the parts before left in the frame (hud/widgets.ts). Hit marks and marks over creatures have fills of their own.
   */
  private fillHud(f: AppFrame): void {
    const session = this.session, hud = this.hud, cam = this.cam, c = this.controls, alive = f.alive, nowMs = f.nowMs;
    const fill = this.hudFill, body = f.body;
    f.menu = this.ui.screen<MenuScreen>("menu").menu; f.inCar = alive && !!f.car; f.rivalry = f.riding && body.state.rivalry && !body.state.out; f.building = this.builder?.active ?? false; f.device = this.ui.inputDevice;
    // The count shows without the pieces on their way down, and without a dragged row's while it is held.
    const b = this.builder;
    f.spendItem = b?.inHand ?? 0; f.spend = this.predict.pending(f.spendItem) + (b?.row.on ? b.row.ok : 0);
    f.buildSays = b?.active ? b.says() : "";
    f.buildTitle = b?.active ? structName(this.reg,b.kind) : "";
    f.buildStatus = b?.active ? b.notice || (b.problem ? "Position unavailable" : "Ready to place") : "";
    if (b) b.strip.touch = this.ui.inputDevice === 2;
    f.buildStock = b?.active ? b.strip.stock : ""; f.buildMaking = b?.active ? b.strip.making : "";
    f.formsOpen = !!b?.active && b.wheelOpen; f.formAt = b?.wheelAt ?? 0; f.formNames = b?.wheelNames ?? NO_NAMES;
    f.steady = this.governor.level > 0 ? ` (${this.governor.level} down: ${this.governor.name})` : "";
    fill.session = session; fill.remote = this.remote; fill.fps = this.fps; fill.scale = this.unit; fill.nowMs = nowMs; fill.frame = f;
    fillHud(hud, fill);
    if (hud.combat.harvest) {
      hud.combat.harvest.now = f.sceneMs;
      for (const ev of session.events) hud.combat.harvest.event(ev, this.reg, f.sceneMs);
    }
    this.feedback.absorb(session, this.reg, f.sceneMs, f.scene.damageTo);
    this.feedback.fill(hud.combat, cam, c.yaw, alive, f.sceneMs, session.hitMarkers);
    fillOverhead(hud.overhead, session, this.remote, cam, f.scene.characters, alive && !hud.out && !hud.feed ? f.eyeNow : -1, c.yaw, c.pitch, f.lookReach);
    fillSpeech(hud.overhead, session, this.remote, cam, f.scene.characters, !body.firstPerson);
  }

  /** The sound device is told what to play. */
  private hear(f: AppFrame): void {
    const vol = this.ui.settings, scene = f.scene;
    if (this.sounds && this.musicTracks && !this.sounds.music) this.sounds.setMusic(this.musicTracks);
    if (this.sounds && this.radioData && !this.sounds.radio) this.sounds.setRadio(this.radioData, this.radioSongs);
    if (this.sounds) this.sounds.assetsIdle = scene.assets.residency.flying === 0 && scene.assets.residency.waiting === 0;
    if (!this.sound || !this.sounds) return;
    const set = this.volumes;
    set.master = vol.muted ? 0 : vol.masterVolume; set.effects = vol.soundVolume; set.ambience = vol.ambienceVolume; set.music = vol.musicVolume; set.interface = vol.interfaceVolume; set.radio = vol.radioVolume;
    const view = GameApp.late!.soundView(this.session, this.sky);
    view.drive = f.dash;
    this.ui.debug?.audio.bind(this.sounds);
    this.sounds.frame(this.sound, f.nowMs, this.remote, f.world.hf, this.cam, set, view, scene.characters.fallen);
  }

  /** The first fault each guarded part met, by its name. */
  readonly faults = new Map<string, string>();

  /**
   * A part that never changes what happens (sound, prompts, the HUD's fill): a fault in it is kept once by `name` and the
   * frame goes on without it, so it cannot stop the game being drawn.
   */
  private guarded(name: string, part: FramePart): FramePart & { readonly part: FramePart } {
    return {
      part,
      step: (f) => {
        try {
          part.step(f);
        } catch (e) {
          if (!this.faults.has(name)) this.faults.set(name, (e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e)).slice(0, 2000));
        }
      },
    };
  }

  /** A piece in hand, or a vehicle to set down, is tried where the look is on, and drawn there from the next frame. */
  private ghost(f: AppFrame): void {
    const session = this.session, c = this.controls, world = f.world, nowMs = f.nowMs, eyeNow = f.eyeNow;
    const ghost = f.scene.ghost, marks = f.scene.predicted;
    ghost.kind = 0;
    marks.clear();
    if (this.sportPreview) this.sportPreview.step(f);
    else if (f.reg.sportBall[session.own.held] && !this.sportLoading) {
      this.sportLoading = true;
      void import("./sport-preview.ts").then(({ SportPreview }) => { this.sportPreview = new SportPreview(); }, () => {})
        .finally(() => { this.sportLoading = false; });
    }
    const v = this.vehiclePlacement;
    if (!this.builder) this.wantEditor(session);
    const b = this.builder, h = this.hammer;
    if (f.alive && session.driving < 0 && !session.adminGun?.mode) {
      lookDirection(Math.round((c.yaw / TAU) * 65536) & 0xffff, Math.round((c.pitch / (PI / 2)) * 16384), this.dir);
      b?.update(session, world, this.reg, session.own.x, session.own.y + eyeNow, session.own.z, this.dir[0]!, this.dir[1]!, this.dir[2]!, c.yaw, nowMs);
      v.update(session, world, this.reg, session.own.x, session.own.y + eyeNow, session.own.z, this.dir[0]!, this.dir[1]!, this.dir[2]!, c.yaw, nowMs);
      h?.update(session, world, this.reg, session.own.x, session.own.y + eyeNow, session.own.z, this.dir[0]!, this.dir[1]!, this.dir[2]!, c.yaw, nowMs);
      // A press made while the editor was coming, now that it has seen where the look is.
      if (b && this.earlyTap !== 0) {
        const tap = this.earlyTap;
        this.earlyTap = 0;
        this.mouseButton(0, true, this.earlySource);
        if (tap === 2) this.mouseButton(0, false, this.earlySource);
      }
    } else {
      if (b) b.active = false;
      if (h) h.active = false;
      v.active = false;
      this.earlyTap = 0;
      if (!f.alive) this.choice.item = 0;
    }
    h?.holograms(marks, session, this.pack.palette, this.cam.x, this.cam.y, this.cam.z, nowMs);
    const predict = this.predict;
    this.ui.screen<StructBase>("structure").undoable = !!b?.active && predict.undoable;
    // Where a piece just set down stands, the preview has nothing to add.
    if (b?.active && b.problem !== RESULT_NO_SNAP && !predict.covers(b.pose.x / STRUCT_UNITS, b.pose.y / STRUCT_UNITS, b.pose.z / STRUCT_UNITS)) {
      ghost.kind = b.kind;
      ghost.x = b.pose.x / STRUCT_UNITS;
      ghost.y = b.pose.y / STRUCT_UNITS;
      ghost.z = b.pose.z / STRUCT_UNITS;
      ghost.yaw = b.pose.yaw;
      ghost.tw = b.tw;
      ghost.color = b.color;
    }
    // A row being dragged: each piece after the first in the colour of how it would stand, and the one that would not in the refused colour.
    if (b?.active && b.row.on) {
      const row = b.row;
      for (let i = 1; i < row.ok; i++) marks.piece(row.kind, row.x[i]!, row.y[i]!, row.z[i]!, row.yaw[i]!, row.tw[i]!, b.colorOf(row.stab[i]!));
      if (row.code !== 0 && row.ok > 0) marks.piece(row.kind, row.x[row.ok]!, row.y[row.ok]!, row.z[row.ok]!, row.yaw[row.ok]!, row.tw[row.ok]!, GHOST_BAD);
    }
    // With a piece's list open, the pieces that would fall with it, each drawn over itself a little toward the eye.
    const menu = this.ui.screen<StructBase>("structure");
    for (let i = 0; menu.open && i < menu.falling; i++) {
      const ref = menu.falls[i]!, t = world.structs.chunks[Math.floor(ref / 65536)], k = ref & 0xffff;
      if (!t || k >= t.high || t.kind[k] === 0) continue;
      const ex = this.cam.x - t.x[k]!, ey = this.cam.y - t.y[k]!, ez = this.cam.z - t.z[k]!, near = FALL_NEAR / Math.max(1, Math.hypot(ex, ey, ez));
      marks.piece(t.kind[k]!, t.x[k]! + ex * near, t.y[k]! + ey * near, t.z[k]! + ez * near, t.yaw[k]!, t.twAt(k), GHOST_BAD, FALL_FADE);
    }
    // The slot it would go in, and faintly the others the look offers.
    if (b?.active && b.slotMark.cls >= 0) {
      const at = b.slotMark;
      marks.slot(at.cls, at.x, at.y, at.z, at.yaw, GHOST_SLOT, 0, at.tw);
      for (let i = 0; i < b.others; i++) {
        const o = b.otherMarks[i]!;
        marks.slot(o.cls, o.x, o.y, o.z, o.yaw, GHOST_SLOT, OTHERS_FADE, o.tw);
      }
    }
    if (v.active) {
      ghost.kind = v.kind; ghost.x = v.pose.x; ghost.y = v.pose.y; ghost.z = v.pose.z; ghost.yaw = v.pose.yaw; ghost.tw = 0;
      ghost.color = v.problem === RESULT_OK ? GHOST_OK : GHOST_BAD;
    }
  }

  /** The interface is built over the HUD. */
  private interface(f: AppFrame): void {
    this.ui.build(f.aspect, this.hud, this.session);
  }

  /** The console's and chat's `debug`: the bar on or off; `debug save [words]` saves what it holds. Null for any other line. */
  private debugWord(line: string): string | null {
    if (line === "debug") return toggleDebug(this.ui.settings);
    const save = /^debug\s+save(?:\s+(.*))?$/s.exec(line);
    if (!save) return null;
    if (!this.ui.debug || !this.ui.settings.debug) return "the debug bar is off: /debug turns it on";
    return this.ui.debug.save(save[1] ?? "");
  }

}
