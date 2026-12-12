// The dash, placement, the use key's words at a vehicle, the seated aim and air support come with the vehicles' code
// (vehicle-dash.ts fills DASH_CODE). Until it comes: no vehicle, skate or drone widget is drawn, no vehicle is placed,
// a vehicle with seats says "E  get in" and the press still goes to the server, a seated body is aimed at as one standing,
// a drone flown is not predicted and the camera stays with the body, the carriers, pods and drones are not drawn, and
// the air radio has no button or key.

import type { Registry } from "../../shared/content/registry.ts";
import { handleIndex } from "../../shared/ids.ts";
import { CMD_MARK, DRONE_LOOK } from "../../shared/net/protocol.ts";
import type { AirPose, AirSupportView } from "../../shared/sim/air-support.ts";
import type { Pack } from "../../shared/pack/pack.ts";
import type { AirCamera } from "./air-camera.ts";
import type { AirFeed, FeedShown } from "./air-feed.ts";
import type { Details } from "./details/details.ts";
import type { AppFrame, FramePart } from "./frame.ts";
import type { HudModel } from "./hud.ts";
import type { FeedModel } from "./hud/air-feed.ts";
import type { TracksModel } from "./hud/tracks.ts";
import type { Dash, VehicleModel, VehicleTelemetry } from "./hud/vehicle.ts";
import { band, type HudWidget } from "./hud/widget.ts";
import type { KeyRow } from "./key-row.ts";
import type { Assets } from "./assets/assets.ts";
import type { AirSupport } from "./render/passes/air-support.ts";
import { OPTIC_FEED } from "./render/packet.ts";
import type { Frame, Pass } from "./render/pass.ts";
import type { RotorBlur } from "./render/rotor-blur.ts";
import type { SeatedAim } from "./seated-aim.ts";
import { T_CANCEL, T_ROTATE, T_SNAP } from "./touch.ts";
import type { AirRadioScreen } from "./ui/air-radio.ts";
import type { UiFrame } from "./ui/nodes.ts";
import { S_SKATE_GOOD } from "./ui/style.ts";
import { askVehicles } from "./vehicle-load.ts";
import type { VehiclePlacement } from "./vehicle-placement.ts";
import type { nearbyBoard, vehiclePrompt } from "./vehicle-prompt.ts";

export const KEY_VEHICLE = 3500;
export const KEY_SKATE = 3540;
export const KEY_TRICKS = 3800;
export const KEY_FEED = 46000;
export const KEY_TRACKS = 46400;

/** A skater's trick feed (hud/skate.ts): what it shows, and what was seen last frame to tell what changed. */
export class SkateFeed {
  active = false;
  line = "";
  score = "";
  /** -1 to 1 on an edge or in a manual, else NaN. */
  balance = NaN;
  /** The special meter, 0 to 1. */
  special = 0;
  flash = "";
  flashStyle = S_SKATE_GOOD;
  flashAlpha = 0;
  gamepad = false;
  list = false;
  page = 0;
  learned = 0;
  hintFrom = 0;
  hintTurn = 0;
  flashAt = -Infinity;
  banks = -1;
  move = -1;
  landed = 255;
  shape = -1;
  points = -1;
  chain = -1;
}

export interface SkateModel {
  skateFeed: SkateFeed;
}

type Slice<M extends object> = Required<Pick<HudWidget<M>, "name" | "bands" | "make">>;

/** The name, keys and fields of the widgets drawn with the vehicles' code, which the HUD's model holds from the start. */
export const VEHICLE_SLICE: Slice<VehicleModel> = { name: "vehicle instruments", bands: [band(KEY_VEHICLE, 20)], make: () => ({ vehicle: null }) };
export const SKATE_SLICE: Slice<SkateModel> = { name: "skate feed", bands: [band(KEY_SKATE, 9), band(KEY_TRICKS, 100)], make: () => ({ skateFeed: new SkateFeed() }) };
export const TRACKS_SLICE: Slice<TracksModel> = {
  name: "feed tracks",
  bands: [band(KEY_TRACKS, 420)],
  make: () => ({ tracks: [], trackCount: 0, trackLock: -1, trackHealth: -1, trackTribe: "", trackNow: 0, trackSignal: 1, trackMarkedAt: -Infinity }),
};
export const FEED_SLICE: Slice<FeedModel> = {
  name: "drone feed",
  bands: [band(KEY_FEED, 300)],
  make: () => ({ feed: false, feedName: "", feedClock: "", feedFuel: 0, feedSignal: 0, feedSpeed: 0, feedAgl: 0, feedHeading: 0, feedPitch: 0, feedMode: 0, feedZoom: 1, feedFrozen: false, feedNow: 0, feedPost: false, feedLat: 0, feedLon: 0, feedRange: 0 }),
};

/** What poses a seated body for the eye, the crosshair and the lasers (seated-aim.ts). */
export type SeatAim = Pick<SeatedAim, "pose" | "eye" | "facing" | "remoteEye" | "partnerLook" | "pullLook" | "latchLook" | "ray">;
export type Placement = Pick<VehiclePlacement, "active" | "kind" | "pose" | "problem" | "notice" | "begin" | "update" | "key" | "place" | "result">;
export type DroneCamera = Pick<AirCamera, "id" | "receive" | "step" | "sample" | "stats" | "alphaOf">;

/** What the late file gives. */
export interface DashCode {
  readonly widgets: { vehicle: HudWidget<VehicleModel>; skate: HudWidget<SkateModel>; tracks: HudWidget<TracksModel>; feed: HudWidget<FeedModel> };
  buildFeed(f: UiFrame, m: FeedModel & TracksModel, device: number): void;
  dash(): Dash;
  feed(shown: FeedShown): AirFeed;
  camera(): AirCamera;
  airSupport(assets: Assets, blur: () => RotorBlur | null, details: Details): AirSupport;
  placement(): VehiclePlacement;
  seatedAim(reg: Registry, pack: Pack): SeatedAim;
  vehiclePrompt: typeof vehiclePrompt;
  nearbyBoard: typeof nearbyBoard;
  /** The air radio with its drawing, keys and presses, which the first frame's radio becomes (ui/air-support.ts). */
  readonly AirRadio: typeof AirRadioScreen;
}

/** The dash's code, once it has come. */
export const DASH_CODE: { code: DashCode | null } = { code: null };

const quiet = (): void => {};

/** A widget drawn once the code has come; before it `idle` leaves its fields empty and nothing is drawn. */
export function lateWidget<M extends object>(slice: Slice<M>, drawn: (c: DashCode) => HudWidget<M>, idle: (m: HudModel & M) => void): HudWidget<M> {
  return {
    ...slice,
    fill(m, c) {
      const code = DASH_CODE.code;
      if (code) drawn(code).fill?.(m, c);
      else idle(m);
    },
    build(f, m, at) {
      const code = DASH_CODE.code;
      if (code) drawn(code).build?.(f, m, at);
    },
    press(key, m, settings) {
      const code = DASH_CODE.code;
      return !!code && !!drawn(code).press?.(key, m, settings);
    },
  };
}

/** The vehicle driven's instruments (hud/vehicle.ts Dash), read once the code has come. */
export class DashPart implements FramePart {
  private late: Dash | null = null;

  get telemetry(): VehicleTelemetry | null {
    return this.late?.telemetry ?? null;
  }

  step(f: AppFrame): void {
    const late = (this.late ??= DASH_CODE.code?.dash() ?? null);
    if (late) late.step(f);
    else f.dash = null;
  }

  none(m: VehicleModel): void {
    this.late?.none(m);
    m.vehicle = null;
  }
}

/** A drone's feed (air-feed.ts), once the code has come. The feed is only active then, since the camera comes with it. */
export class FeedPart implements FramePart {
  readonly shown: FeedShown = { active: false, mode: OPTIC_FEED, zoom: 1, frozen: false, burst: 0, markedAt: -Infinity, fov: 1 };
  private late: AirFeed | null = null;

  step(f: AppFrame): void {
    (this.late ??= DASH_CODE.code?.feed(this.shown) ?? null)?.step(f);
  }

  cycle(): void {
    this.late?.cycle();
  }

  wheel(notches: number): void {
    this.late?.wheel(notches);
  }
}

/** The drone flown before the code comes: its id, so the inputs fly it, and no camera. */
export class StandInCamera implements DroneCamera {
  id = 0;
  readonly stats = { replays: 0, error: 0 };
  alphaOf = (): number => 1;

  receive(view: AirSupportView): void {
    this.id = view.flight !== 0 && view.drones.some((d) => d.id === view.flight) ? view.flight : 0;
    if (this.id) askVehicles().catch(quiet);
  }

  step(): void {}

  sample(): null {
    return null;
  }
}

/** The carriers, pods and drones (render/passes/air-support.ts), drawn once the code has come. */
export class AirSupportPass implements Pass {
  view: AirSupportView | null = null;
  tick = 0;
  preview: AirPose | null = null;
  private late: AirSupport | null = null;
  private readonly assets: Assets;
  private readonly blur: () => RotorBlur | null;
  private readonly details: Details;

  constructor(assets: Assets, blur: () => RotorBlur | null, details: Details) {
    this.assets = assets;
    this.blur = blur;
    this.details = details;
  }

  draw(f: Frame): void {
    const late = (this.late ??= DASH_CODE.code?.airSupport(this.assets, this.blur, this.details) ?? null);
    if (!late) return;
    late.view = this.view; late.tick = this.tick; late.preview = this.preview;
    late.draw(f);
  }

  /** The `hides` bones of trailer entity `id` to hide: the bays whose drones have launched. */
  hidden(id: number): number {
    for (const row of this.view?.pods ?? []) if (handleIndex(row.ent) === id) return ~row.slots & 63;
    return 0;
  }
}

/** A vehicle being set down (vehicle-placement.ts), once the code has come; before it none is. */
export class PlacementPart implements Placement {
  private late: VehiclePlacement | null = null;
  private readonly still = { x: 0, y: 0, z: 0, yaw: 0 };

  private get code(): VehiclePlacement | null {
    return (this.late ??= DASH_CODE.code?.placement() ?? null);
  }

  get active(): boolean { return this.late?.active ?? false; }
  set active(on: boolean) { if (this.late) this.late.active = on; }
  get kind(): number { return this.late?.kind ?? 0; }
  get pose(): VehiclePlacement["pose"] { return this.late?.pose ?? this.still; }
  get problem(): number { return this.late?.problem ?? 0; }
  get notice(): string { return this.late?.notice ?? ""; }

  begin(slot: number): void {
    const code = this.code;
    if (code) code.begin(slot);
    else askVehicles().catch(quiet);
  }

  update(...a: Parameters<VehiclePlacement["update"]>): void { this.code?.update(...a); }
  key(code: string, down: boolean, repeat: boolean): boolean { return this.late?.key(code, down, repeat) ?? false; }
  place(...a: Parameters<VehiclePlacement["place"]>): number { return this.late?.place(...a) ?? 0; }
  result(seq: number, code: number, nowMs: number): void { this.late?.result(seq, code, nowMs); }
}

/** The seated aim (seated-aim.ts), once the code has come; before it no seated body is posed. */
export class SeatAimPart implements SeatAim {
  private late: SeatedAim | null = null;
  private readonly reg: Registry;
  private readonly pack: Pack;

  constructor(reg: Registry, pack: Pack) {
    this.reg = reg;
    this.pack = pack;
  }

  private get code(): SeatedAim | null {
    return (this.late ??= DASH_CODE.code?.seatedAim(this.reg, this.pack) ?? null);
  }

  pose(...a: Parameters<SeatedAim["pose"]>): boolean { return this.code?.pose(...a) ?? false; }
  eye(...a: Parameters<SeatedAim["eye"]>): void { this.code?.eye(...a); }
  facing(out: Float64Array): void { this.code?.facing(out); }
  remoteEye(...a: Parameters<SeatedAim["remoteEye"]>): boolean { return this.code?.remoteEye(...a) ?? false; }
  partnerLook(...a: Parameters<SeatedAim["partnerLook"]>): boolean { return this.code?.partnerLook(...a) ?? false; }
  pullLook(...a: Parameters<SeatedAim["pullLook"]>): number { return this.code?.pullLook(...a) ?? 0; }
  latchLook(...a: Parameters<SeatedAim["latchLook"]>): number { return this.code?.latchLook(...a) ?? 0; }
  ray(...a: Parameters<SeatedAim["ray"]>): number | null { return this.code ? this.code.ray(...a) : null; }
}

/** While a drone is flown: V turns the feed's view, N (a pad's X) marks what the reticle holds for the tribe. */
export const FEED_KEYS: readonly KeyRow[] = [{
  name: "feed view",
  keys: ["KeyV"],
  when: (c) => c.session.airFeed.active,
  press(c, _code, down, repeat) {
    if (down && !repeat) c.feed.cycle();
    return true;
  },
}, {
  name: "feed mark",
  keys: ["KeyN", "KeyR"],
  when: (c, code, _down, _repeat) => c.session.airFeed.active && (code === "KeyN" || c.ui.inputDevice === 1),
  press(c, _code, down, repeat) {
    const m = c.hud;
    const t = m.trackLock >= 0 ? m.tracks[m.trackLock]! : null;
    if (down && !repeat && t && !t.player && t.far <= DRONE_LOOK) {
      c.session.command(CMD_MARK, (w) => (w.u32(t.id), w.u16(t.gen)));
      c.feed.shown.markedAt = c.nowMs;
    }
    return true;
  },
}];

// While a vehicle is being placed Q and E turn it and Escape leaves off (VehiclePlacement.key), before any screen has the key.
export const PLACEMENT_KEYS: readonly KeyRow[] = [{
  name: "place vehicle",
  keys: ["KeyQ", "KeyE", "Escape"],
  touch: { KeyE: T_ROTATE, KeyQ: T_SNAP, Escape: T_CANCEL },
  when: (c) => !c.ui.captureKeyboard && c.vehiclePlacement.active,
  press: (c, code, down, repeat) => c.vehiclePlacement.key(code, down, repeat) || undefined,
}];
