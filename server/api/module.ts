// The contract between the server and a module. A module imports this file, event.ts and `shared`, and nothing else of
// the server.
// A module is trusted code that runs in the server's process, on the tick thread. It hears events, may refuse or change
// what a "before" event is about to do, and acts on the world only through `act`. It may define kinds of map event,
// which the server runs, saves and sends (event.ts).

import type { Fields } from "../../shared/mapevent/fields.ts";
import type { DeviceDef, DeviceIndex, DeviceSky, Panel } from "./device.ts";
import type { EventKindDef, EventsApi } from "./event.ts";
import type { FieldDef, FieldsApi } from "./fields.ts";
import type { ScreensApi } from "./screens.ts";
import type { MountsApi } from "./mounts.ts";
import type { TeleportsApi } from "./teleport.ts";

export type EventData = Record<string, number | string | boolean>;

export interface ModuleEvent {
  readonly name: string;
  /**
   * What happened, as numbers, text and switches: persistent ids, content ids, amounts. Never an object of the server's.
   * A handler of a "before" event may change the fields the event's catalogue row lists under "may change".
   */
  readonly data: EventData;
  /** Stops what a "before" event is about to do. The first refusal ends the event, and the player is told the reason. */
  refuse(reason: string): void;
}

export interface HandlerOptions {
  /** Handlers run from the highest priority to the lowest. 0 where not given. */
  priority?: number;
  /** What a "before" handler that throws counts as. "allow", the default, is no opinion. */
  onError?: "allow" | "refuse";
}

/** Who ran a command. `pid` is 0, `id` "" and `operator` true for the server's own console. */
export interface Caller {
  readonly pid: number;
  /** The survivor's 17-digit ID, or "" for none. */
  readonly id: string;
  readonly name: string;
  readonly operator: boolean;
}

export interface ModuleCommand {
  readonly name: string;
  /** Argument summary shown by `help`, such as "<name>". */
  readonly usage: string;
  readonly help: string;
  /** Only for sessions with cheats enabled, and the operator. */
  readonly admin: boolean;
  run(by: Caller, args: string[]): string;
}

/** What a module may read. Values only, true at the moment of the call. */
export interface WorldView {
  readonly tick: number;
  /** Survivors with a live connection. */
  online(): { pid: number; id: string; name: string }[];
  /** A survivor, connected or not, or null for a pid that is none. */
  survivor(pid: number): SurvivorView | null;
  /** A tribe, or null for team 0 and a team that is none. */
  tribe(team: number): TribeView | null;
  /** A tribe and its allies are friendly. Team zero has no friends. */
  friendly(a: number, b: number): boolean;
  /** Only the owning tribe manages a device. */
  sameTribe(a: number, b: number): boolean;
  /** Allied tribes may build near each other's foundations. */
  mayBuildNear(a: number, b: number): boolean;
  /** Ticks since the survivor last harmed or was harmed by another tribe; Infinity for never. */
  foughtAgo(pid: number): number;
  /** Whether another team's foundation has its middle within `metres` of (x, z). */
  enemyNear(team: number, x: number, z: number, metres: number): boolean;
  /** The kept-clear cylinders of devices (a pad's) with their middles within `metres` of (x, z): where, how big, whose. */
  clearings(x: number, z: number, metres: number): readonly { x: number; y: number; z: number; radius: number; height: number; team: number }[];
  /**
   * The sky over the point (x, y, z), as a dish with its top there would see it (DeviceSky). Given a structure kind's id,
   * (x, y, z) is the middle of a piece of that kind, as `build.place` names it, and the sky is looked at from its top.
   */
  sky(x: number, y: number, z: number, kind?: string): DeviceSky;
}

/** A survivor as it is now. Its place is its body's, or where it last stood without one. */
export interface SurvivorView {
  readonly pid: number;
  /** Its 17-digit ID, or "" for none. */
  readonly id: string;
  readonly name: string;
  readonly team: number;
  /** Its rank in its tribe: 0 a member, 2 its owner (server/tribes.ts). */
  readonly rank: number;
  readonly online: boolean;
  /** It has a body in the world, awake or asleep. */
  readonly alive: boolean;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** A tribe as it is now. */
export interface TribeView {
  readonly team: number;
  readonly name: string;
  readonly owner: number;
  /** Members' pids in the order they joined, the owner among them. */
  readonly members: readonly number[];
}

/** The server's settings, the module's own rows among them. Read where used: a value may change while the server runs. */
export interface RulesView {
  num(key: string): number;
  on(key: string): boolean;
  text(key: string): string;
  /** A list row's words, in order. */
  list(key: string): readonly string[];
}

/** One setting a module declares, in its own section of GameUserSettings.ini. */
export interface SettingDecl {
  /** The key as written, such as "TeleportCooldown". One owner in the whole server. */
  readonly name: string;
  /** "number" may be fractional; "whole" may not; "list" is words joined by commas on one line. */
  readonly kind: "number" | "whole" | "bool" | "text" | "list";
  readonly default: number | boolean | string | readonly string[];
  /** For a number: 0 where not given. */
  readonly min?: number;
  /** For a number: 100000, or 2147483647 for a whole one, where not given. */
  readonly max?: number;
  /** A sentence, ending with a full stop. */
  readonly doc: string;
  /** A player may know its value. */
  readonly public?: boolean;
  /** It may change while the server runs. */
  readonly live?: boolean;
}

/** A permission a module names. */
export interface PermissionDecl {
  readonly name: string;
  /**
   * The Default group is given it once, the first time the module loads with it in the cluster's store, so an admin's
   * removal stays. A module's permission never holds a cheat: no `*` and nothing under `Cheat.`.
   */
  readonly default: boolean;
  readonly about: string;
}

/**
 * What the cluster's permission groups let a survivor do. Lookups only, true at the moment of the call. For a survivor
 * that is not connected, groups that wait for a sign-in do not count. A pid that is no survivor has nothing.
 */
export interface PermissionsView {
  /** Whether a group that counts for the survivor holds `permission`, such as "Cheat.fly" or one a module names. */
  has(pid: number, permission: string): boolean;
  /** Whether a group of that name counts for the survivor. */
  inGroup(pid: number, group: string): boolean;
  /** The names of the groups that count for the survivor now, Default among them. */
  groups(pid: number): string[];
  /** The survivor's 17-digit ID, or "" for none. */
  id(pid: number): string;
}

/**
 * The only way a module changes anything. A change to the groups is made as an admin named for the module in round
 * brackets: it may fill open, staff and admin groups, never one of the map's or the cluster's rank. Each change is in
 * the admin log under that name and is heard as `perm.changed`.
 */
export interface Actions {
  /** Shows a line to one survivor, if connected. */
  tell(pid: number, text: string): void;
  /** Shows a line to everyone connected. */
  broadcast(text: string): void;
  /** Puts a survivor in a group on this map, for good or for `hours`; more hours lengthen a stay. Answers "" or why not. */
  addToGroup(pid: number, group: string, hours?: number): string;
  /** Takes a survivor out of a group, whether it was in it for good or for a time. Answers "" or why not. */
  removeFromGroup(pid: number, group: string): string;
  /** Writes a line in a tribe's log, of 160 characters at most. A team that is no tribe has no log. */
  tribeLog(team: number, text: string): void;
}

/** Which of a module's devices give their tribe signal (server/coverage.ts). */
export interface LinksApi {
  /** The device links its tribe within `radius` metres, and its allies too where `allies`. Throws for a device not the module's. */
  set(device: number, radius: number, allies: boolean): void;
  clear(device: number): void;
  /** The id of the nearest device of any module that links `team` at (x, z), its own or an ally's shared one, or 0. */
  at(team: number, x: number, z: number): number;
}

export interface ModuleContext {
  readonly screens: ScreensApi;
  /** Hears `event`. Throws if there is no such event (planning/reference/events.md lists them). */
  on(event: string, fn: (e: ModuleEvent) => void, o?: HandlerOptions): void;
  /** Adds a console command. Throws if the name is taken. */
  command(c: ModuleCommand): void;
  /** Runs `fn` once, `ticks` game ticks from now. Returns a handle for `cancel`. Timers are not saved. */
  after(ticks: number, fn: () => void): number;
  /** Runs `fn` every `ticks` game ticks. */
  every(ticks: number, fn: () => void): number;
  cancel(timer: number): void;
  readonly world: WorldView;
  readonly perms: PermissionsView;
  readonly act: Actions;
  log(line: string): void;
  /** Defines a kind of map event (event.ts). Throws, saying every fault, if it cannot be. In setup only. */
  mapEvent<F extends Fields>(def: EventKindDef<F>): void;
  /** Every kind of map event and every event: calls and ends any. Not in setup. */
  readonly mapEvents: EventsApi;
  /** The server's settings. */
  readonly rules: RulesView;
  /** Binds behaviour to kinds of structure (device.ts). In setup only. */
  device(def: DeviceDef): DeviceIndex;
  /** Opens a device's panel to a survivor, or sends it again while open; null closes it. */
  panel(pid: number, device: number, panel: Panel | null): void;
  /** Group moves between pads (teleport.ts). */
  readonly teleports: TeleportsApi;
  /** Every field on the map (fields.ts). */
  readonly fields: FieldsApi;
  /** Hears the fields of one tag. In setup only. */
  field(def: FieldDef): void;
  /** Every mount on the map (mounts.ts). */
  readonly mounts: MountsApi;
  /** Signal from devices that link a tribe. */
  readonly links: LinksApi;
}

export interface ModuleDef {
  /** Lower-case letters, digits and underscores. */
  readonly name: string;
  /** The version of this contract the module was written for. */
  readonly api: 1;
  /** Modules that must be loaded before this one. */
  readonly needs?: readonly string[];
  /** Its settings: static data, read before any module's setup runs. `section` is its heading, such as "Teleporters". */
  readonly settings?: { readonly section: string; readonly rows: readonly SettingDecl[] };
  /** The permissions it names. */
  readonly permissions?: readonly PermissionDecl[];
  /** Called once, as the server starts. Everything is registered here: nothing may be added later. */
  setup(m: ModuleContext): void;
}
