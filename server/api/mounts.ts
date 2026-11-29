// What a module asks of mounts: structures that acquire and fire. The engine wakes them by what comes near, judges each
// shot and tells clients when one starts firing; a module gives the settings and pushes the server's values.

/** A class of target, as one bit of a mode. */
export const TARGET_SURVIVOR = 1;
export const TARGET_RIDDEN = 2;
export const TARGET_TAME = 4;
export const TARGET_WILD = 8;

/** ARK's target modes, by the classes each fires on. Its own tribe is never one. */
export const TARGET_MODES = {
  all: TARGET_SURVIVOR | TARGET_RIDDEN | TARGET_TAME | TARGET_WILD,
  survivors_tamed: TARGET_SURVIVOR | TARGET_RIDDEN | TARGET_TAME,
  survivors_mounted: TARGET_SURVIVOR | TARGET_RIDDEN,
  survivors: TARGET_SURVIVOR,
  tamed: TARGET_RIDDEN | TARGET_TAME,
  wild: TARGET_WILD,
} as const;
/** A target mode by its name. */
export type TargetMode = keyof typeof TARGET_MODES;

/** What one mount's owners set on it. */
export interface MountSettings {
  /** Low, medium or high. */
  readonly range: 0 | 1 | 2;
  readonly mode: TargetMode;
  /** Seconds it waits after it acquires before it fires. */
  readonly warning: 0 | 2 | 4;
  /** Species content ids it fires on only, or never. */
  readonly include?: readonly string[];
  readonly exclude?: readonly string[];
  /** The levels it fires on, lowest and highest. */
  readonly levels?: readonly [number, number];
}

/** What a mount is doing: still, holding a target, firing, or out of ammunition. */
export type MountState = "idle" | "holding" | "firing" | "empty";

/** One mount as it is now. Its id is its device's. */
export interface MountView {
  readonly id: number;
  readonly kind: string;
  readonly team: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly settings: MountSettings;
  readonly state: MountState;
  /** Rounds in its magazine. */
  readonly ammo: number;
  readonly powered: boolean;
  /** The owner switch, independent of the generator supply. */
  readonly enabled: boolean;
  /** Held from firing by the hard limit. */
  readonly limited: boolean;
  /** The entity it holds, -1 for none. */
  readonly target: number;
}

/** The server's values every mount reads, pushed by the module that holds the settings. */
export interface MountTuning {
  readonly damage: number;
  readonly rate: number;
  readonly range: number;
  readonly ammoPerShot: number;
  /** World casts all mounts may make in a tick. */
  readonly castsPerTick: number;
  /** The most mounts that fire on one target, 0 for any. */
  readonly perTarget: number;
  readonly intercepts: boolean;
  readonly harmsStructures: boolean;
  readonly requirePower: boolean;
  /** The classes any mount may fire on (TARGET_ bits). */
  readonly classes: number;
  /** The most mounts within `limitRange` metres of each other that fire, 0 for no limit. */
  readonly limit: number;
  readonly limitRange: number;
  /** The limit holds those already built: the newest over it do not fire. */
  readonly hardLimit: boolean;
  /** Player against environment: mounts fire on wild creatures alone, and shoot down no tribe's rounds. */
  readonly pve: boolean;
}

/** Every mount on the map. A mount is a device with the `mount` facet, armed by its module. */
export interface MountsApi {
  /** Arms a device as a mount. "" or why not. */
  arm(device: number, settings: MountSettings): string;
  disarm(id: number): void;
  set(id: number, settings: Partial<MountSettings>): void;
  get(id: number): MountView | null;
  power(id: number, on: boolean): void;
  enable(id: number, on: boolean): void;
  near(x: number, z: number, r: number): readonly MountView[];
  /** Mounts within `r` metres of (x, z), counted with no view made. */
  count(x: number, z: number, r: number): number;
  tune(values: Partial<MountTuning>): void;
  /**
   * Moves ammunition from a device's inventory, an ammo box's, into the inventories of its tribe's mounts within `r`
   * metres that fire it, the emptiest first, up to `most` items. Answers how many moved.
   */
  refill(box: number, r: number, most: number): number;
  /** Whether a mount of `kind` set down at (x, y, z) would see out: false where six short rays from its pivot all meet something. */
  sees(kind: string, x: number, y: number, z: number): boolean;
}

/** The events mounts raise, after the fact, from the mounts' own row of the tick. */
export const MOUNT_EVENTS = ["mount.kill", "mount.empty", "mount.destroyed"] as const;
