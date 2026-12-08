// The item menu's stage (inventory.ts): an open creature's details and orders, and a vehicle's service. Lines are made
// again only when what they say changes.

import type { Registry } from "../../../shared/content/registry.ts";
import { CUE_HURT_SHIFT } from "../../../shared/anim/pose.ts";
import { makeHandle } from "../../../shared/ids.ts";
import { CMD_ORDER, CMD_VEHICLE, ORDER_EMERGE, ORDER_FOLLOW, ORDER_LEVEL, ORDER_MATE, ORDER_RETRACT, ORDER_STANCE, ORDER_STAY, ORDER_UNMATE, ORDER_UNSADDLE, ORDER_WANDER, ORDER_YOURS, RESULT_BUSY, RESULT_DENIED, RESULT_FAR, RESULT_FULL, RESULT_NO_SUPPORT, RESULT_NOT_YOURS, RESULT_OBSTRUCTED, RESULT_OK, RESULT_SHORT, VEHICLE_FLIP, VEHICLE_PULL, VEHICLE_RECOVER, VEHICLE_REFUEL, VEHICLE_REPAIR } from "../../../shared/net/protocol.ts";
import { jetSpoolAt } from "../../../shared/sim/jet-gauge.ts";
import type { Inventory } from "../../../shared/sim/items.ts";
import { VEHICLE_FUEL_PER_GASOLINE, VEHICLE_REPAIR_BILL, VEHICLE_REPAIR_STEP } from "../../../shared/sim/vehicle-maintenance.ts";
import { isSkateboard } from "../../../shared/sim/vehicle.ts";
import { RemoteSample, type ClientSession } from "../session.ts";
import { waitWords } from "./item-words.ts";
import { K_BUTTON, fitText, lineHeight, wrapText, type UiFrame } from "./nodes.ts";
import { S_BUTTON, S_LABEL } from "./style.ts";

/** An owned creature's orders: follow or stay, then its stance; one button per stat a level can go into from KEY_OPEN_LEVEL. */
export const KEY_OPEN_ORDER = 270;
export const KEY_OPEN_LEVEL = 272;
export const KEY_OPEN_UNSADDLE = 279;
/** The stage's lines: a creature's or a vehicle's, from here. */
export const KEY_STAGE_LINE = 280;
export const KEY_OPEN_WANDER = 288;
export const KEY_OPEN_SHELL = 289;
export const KEY_OPEN_MATE = 295;
export const KEY_VEHICLE_SERVICE = 2860;
export const KEY_VEHICLE_REFUEL = 2898;
export const KEY_VEHICLE_REPAIR = 2899;
export const KEY_VEHICLE_RECOVER = 2902;
export const KEY_VEHICLE_FLIP = 2903;
export const KEY_VEHICLE_PULL = 2904;
/** Service lines drawn at the most. */
const SERVICE_LINES = 38;

export const shellOrderLabel = (shell: number): string => shell === 2 ? "Leave shell" : "Retract into shell";
const LEVEL_STATS: readonly [stat: number, mark: string][] = [[0, "health"], [1, "stamina"], [2, "oxygen"], [3, "food"], [5, "weight"], [6, "melee"], [7, "speed"]];
const STANCE_WORDS: readonly string[] = ["Passive", "Neutral", "Aggressive", "Attack your target"];
const STAGE_WORDS: readonly string[] = ["baby", "juvenile", "adolescent"];

const SERVICE_REFUSAL: Readonly<Partial<Record<number, string>>> = {
  [RESULT_BUSY]: "Wait for the vehicle to settle or the recovery cooldown to end.",
  [RESULT_DENIED]: "Check occupancy and recovery conditions.",
  [RESULT_FAR]: "Stand beside the hull.", [RESULT_OBSTRUCTED]: "Clear the recovery path.",
  [RESULT_NO_SUPPORT]: "Push toward deeper water on a clear shore.",
  [RESULT_NOT_YOURS]: "Access requires the owner's tribe.", [RESULT_SHORT]: "Missing supplies.",
  [RESULT_FULL]: "Already serviced.",
};

type Subject = NonNullable<ClientSession["subject"]>;
const pct = (v: number): string => `${Math.round(v * 100)}%`;

/** A row of buttons, `bh` high, as many across as fit at least `least` wide each. Returns the height they took. */
function buttons(f: UiFrame, keys: readonly number[], words: readonly string[], on: readonly boolean[], n: number, x: number, y: number, w: number, bh: number, least: number): number {
  if (n === 0) return 0;
  const gap = 4, across = Math.max(1, Math.min(n, Math.floor((w + gap) / (least + gap)))), bw = (w - gap * (across - 1)) / across;
  for (let i = 0; i < n; i++) {
    const b = f.add(keys[i]!, K_BUTTON, x + (i % across) * (bw + gap), y + Math.floor(i / across) * (bh + gap), bw, bh, S_BUTTON);
    b.text = fitText(words[i]!, bw - 8, S_BUTTON);
    b.label = words[i]!;
    b.interactive = on[i]!;
    b.alpha = on[i] ? 1 : 0.45;
  }
  return Math.ceil(n / across) * (bh + gap);
}

/** An open creature's details: its lines, and an owned one's orders. */
export class CreatureStage {
  private subject: Subject | null = null;
  private readonly lines: string[] = [];
  private readonly keys: number[] = [];
  private readonly words: string[] = [];
  private readonly on: boolean[] = [];
  private count = 0;
  private levels = 0;

  /** Makes the lines and buttons again when the server has sent a new state. */
  private read(s: Subject): void {
    if (s === this.subject) return;
    this.subject = s;
    const grown = s.stage >= STAGE_WORDS.length, sex = s.breeds ? (s.female ? " · female" : " · male") : "";
    const age = grown ? "" : ` · ${STAGE_WORDS[s.stage]} ${pct(s.maturity)}`;
    this.lines.length = 0;
    this.lines.push(s.taming ? `Taming ${pct(s.progress)} · effectiveness ${pct(s.te)} · torpor ${pct(s.torpor)} · food ${pct(s.food)}` : `Level ${s.level}${sex}${age} · torpor ${pct(s.torpor)} · food ${pct(s.food)}`);
    if (s.mating) this.lines.push(s.mate > 0 ? `Mating ${pct(s.mate)}` : s.wait > 0 ? `Rests ${waitWords(s.wait)}` : "Ready to mate");
    if (s.owned && s.points > 0) this.lines.push(`${s.points} level${s.points === 1 ? "" : "s"} to spend`);
    this.count = 0;
    const add = (key: number, word: string): void => {
      this.keys[this.count] = key;
      this.words[this.count] = word;
      this.on[this.count++] = true;
    };
    if (s.owned) {
      add(KEY_OPEN_ORDER, s.following ? "Stay" : "Follow");
      add(KEY_OPEN_ORDER + 1, STANCE_WORDS[s.stance] ?? "Neutral");
      add(KEY_OPEN_WANDER, s.wandering ? "Stop wandering" : "Wander");
      if (s.breeds && grown) add(KEY_OPEN_MATE, s.mating ? "Mating on" : "Mating off");
      if (s.saddled) add(KEY_OPEN_UNSADDLE, "Unsaddle");
      if (s.shell) add(KEY_OPEN_SHELL, shellOrderLabel(s.shell));
    }
    this.levels = s.owned && s.points > 0 ? LEVEL_STATS.length : 0;
  }

  /** The height its details take `w` wide with buttons `bh` high. */
  height(s: Subject, w: number, bh: number, least: number): number {
    this.read(s);
    const gap = 4, across = (n: number, at: number): number => Math.max(1, Math.min(n, Math.floor((w + gap) / (at + gap))));
    const rows = (n: number, at: number): number => n === 0 ? 0 : Math.ceil(n / across(n, at)) * (bh + gap);
    return this.lines.length * lineHeight(S_LABEL) + 4 + rows(this.count, least) + rows(this.levels, Math.min(least, 64));
  }

  draw(f: UiFrame, s: Subject, x: number, y: number, w: number, bh: number, least: number): void {
    this.read(s);
    const lh = lineHeight(S_LABEL);
    for (let i = 0; i < this.lines.length; i++) f.text(KEY_STAGE_LINE + i, x, y + i * lh, w, S_LABEL, fitText(this.lines[i]!, w, S_LABEL));
    y += this.lines.length * lh + 4;
    y += buttons(f, this.keys, this.words, this.on, this.count, x, y, w, bh, least);
    buttons(f, LEVEL_KEYS, LEVEL_WORDS, ALL_ON, this.levels, x, y, w, bh, Math.min(least, 64));
  }

  /** A press on one of its buttons: the order it gives. */
  press(key: number, session: ClientSession): boolean {
    const s = session.subject;
    if (!s?.owned || s.id < 0) return false;
    let what = -1;
    if (key === KEY_OPEN_ORDER) what = s.following ? ORDER_STAY : ORDER_FOLLOW;
    else if (key === KEY_OPEN_ORDER + 1) {
      const next = (s.stance + 1) % STANCE_WORDS.length;
      what = next === STANCE_WORDS.length - 1 ? ORDER_YOURS : ORDER_STANCE + next;
    } else if (key >= KEY_OPEN_LEVEL && key < KEY_OPEN_LEVEL + LEVEL_STATS.length) what = ORDER_LEVEL + LEVEL_STATS[key - KEY_OPEN_LEVEL]![0];
    else if (key === KEY_OPEN_UNSADDLE) what = ORDER_UNSADDLE;
    else if (key === KEY_OPEN_WANDER) what = s.wandering ? ORDER_STAY : ORDER_WANDER;
    else if (key === KEY_OPEN_SHELL && s.shell) what = s.shell === 2 ? ORDER_EMERGE : ORDER_RETRACT;
    else if (key === KEY_OPEN_MATE) what = s.mating ? ORDER_UNMATE : ORDER_MATE;
    if (what < 0) return false;
    session.command(CMD_ORDER, (w) => (w.u32(s.id), w.u8(what)));
    return true;
  }
}

const LEVEL_KEYS: readonly number[] = LEVEL_STATS.map((_, i) => KEY_OPEN_LEVEL + i);
const LEVEL_WORDS: readonly string[] = LEVEL_STATS.map(([, mark]) => "+" + mark);
const ALL_ON: readonly boolean[] = LEVEL_STATS.map(() => true);
const SERVICE_KEYS: readonly number[] = [KEY_VEHICLE_REFUEL, KEY_VEHICLE_REPAIR, KEY_VEHICLE_RECOVER, KEY_VEHICLE_PULL, KEY_VEHICLE_FLIP];

/** An open vehicle's service: what it needs, the refuel and repair it offers, and a car's or a boat's recovery. */
export class VehicleStage {
  /** True while the open creature is a vehicle: the stage shows this, not a creature's details. */
  active = false;
  /** A skateboard says only its deck's condition. */
  board = "";
  private readonly sample = new RemoteSample();
  private readonly lines: string[] = [];
  private readonly words: string[] = ["Refuel", "Repair", "Push", "Pull", "Flip"];
  private readonly on: boolean[] = [false, false, false, false, true];
  private buttons = 0;
  private handle = 0;
  private seq = 0;
  private feedback = "";
  private madeAt = -1e9;

  reset(): void {
    this.active = false;
    this.seq = this.handle = 0;
    this.feedback = "";
    this.madeAt = -1e9;
  }

  /** Reads the open vehicle, at most four times a second: the lines change with its gauges. */
  read(session: ClientSession, reg: Registry, own: Inventory, now: number, width: number): void {
    const subject = session.subject;
    this.active = false;
    this.board = "";
    if (!subject || typeof session.sampleRemote !== "function") return;
    session.sampleRemote(this.sample);
    const r = this.sample;
    let index = -1;
    for (let i = 0; i < r.count && index < 0; i++) if (r.id[i] === subject.id) index = i;
    const def = index >= 0 ? reg.vehicle[r.kind[index]!] : null;
    if (!def) return;
    this.active = true;
    const health = session.looked?.id === subject.id && session.looked.health >= 0 ? pct(session.looked.health) : ["75–100%", "50–75%", "25–50%", "under 25%"][(r.cue[index]! >>> CUE_HURT_SHIFT) & 3]!;
    if (isSkateboard(def)) {
      this.board = "Deck condition " + health;
      return;
    }
    const handle = makeHandle(subject.id, r.gen[index]!);
    if (this.handle !== handle) {
      this.handle = handle;
      this.seq = 0;
      this.feedback = "";
      this.madeAt = -1e9;
    }
    if (now - this.madeAt < 250 && now >= this.madeAt) return;
    this.madeAt = now;
    const fuel = r.vehicleFuel[index]!, engine = r.vehicleEngineCondition[index]!, rotor = r.vehicleRotorCondition[index]!;
    const boat = def.movement === "boat", car = def.movement === undefined || def.movement === "wheeled", jet = def.movement === "jet";
    // A jet's spool is a share of its thrust, which the same limit at a thirtieth says has wound down.
    const wound = !r.vehicleEngineOn[index] && (jet ? jetSpoolAt(r, index) <= .02 : r.vehicleRotorRpm[index]! <= 30);
    const stopped = boat ? !r.vehicleEngineOn[index] && r.vehicleRpm[index]! <= 30 : r.vehicleGrounded[index] !== 0 && ((def.movement !== "rotor" && !jet) || wound);
    const haveFuel = own.total(reg.index.get("core:gasoline")!);
    const have = VEHICLE_REPAIR_BILL.map(([id]) => own.total(reg.index.get(id)!));
    const most = VEHICLE_REPAIR_BILL.map(([, n]) => Math.ceil(n * VEHICLE_REPAIR_STEP));
    const hull = boat || car ? pct(r.vehicleHullCondition[index]!) : health;
    const all = [`Hull ${hull} · fuel ${(fuel * def.spec.fuelCapacity).toFixed(1)}/${def.spec.fuelCapacity}`];
    if (boat || car) all.push(`Health ${health}`);
    if (def.movement === "rotor") all.push(`Engine ${pct(engine)} · rotor ${pct(rotor)}`);
    if (jet) all.push(`Engine ${pct(engine)} · repair also rearms`);
    if (boat || car) all.push(`Engine ${pct(engine)} · ${boat ? "bilge" : "flooding"} ${pct(r.vehicleFlooding[index]!)}`);
    all.push(boat ? "To service: release throttle, exit and let boat settle" : car ? "To service: stop and get out; recover from water before repair" : stopped ? "Service available when stationary" : jet ? "To service: land, exit and let the engine wind down" : "To service: land, exit and wait for rotors");
    if (car) all.push("Stand beside a stopped car to flip it. Push or pull a flooded car.");
    all.push(`Refuel: ${VEHICLE_FUEL_PER_GASOLINE} fuel per gasoline · carrying ${haveFuel}`);
    all.push(`Repair: up to ${VEHICLE_REPAIR_STEP * 100}%; at most ${most[0]} ingots, ${most[1]} polymer, ${most[2]} electronics`);
    all.push(`Materials: ${have[0]} ingots, ${have[1]} polymer, ${have[2]} electronics`);
    if (this.feedback) all.push(this.feedback);
    this.lines.length = 0;
    for (const line of all) wrapText(line, width, S_LABEL, this.lines);
    if (this.lines.length > SERVICE_LINES) this.lines.length = SERVICE_LINES;
    const recover = (boat && stopped) || (car && r.vehicleFlooding[index]! > 0);
    this.on[0] = stopped && fuel < .9999 && haveFuel > 0;
    this.on[1] = stopped && have.every((n) => n > 0);
    this.on[2] = this.on[3] = recover;
    this.words[1] = boat ? "Repair / pump" : "Repair up to 25%";
    this.words[2] = boat ? "Push toward water" : "Push";
    this.buttons = car ? 5 : boat ? 3 : 2;
  }

  /** The height it takes `w` wide with buttons `bh` high. */
  height(w: number, bh: number, least: number): number {
    if (this.board) return lineHeight(S_LABEL);
    const across = Math.max(1, Math.min(this.buttons, Math.floor((w + 4) / (least + 4))));
    return Math.ceil(this.buttons / across) * (bh + 4) + Math.min(this.lines.length, 4) * lineHeight(S_LABEL);
  }

  /** Its buttons, then as many lines as `h` holds. */
  draw(f: UiFrame, x: number, y: number, w: number, h: number, bh: number, least: number): void {
    const lh = lineHeight(S_LABEL);
    if (this.board) {
      f.text(KEY_STAGE_LINE, x, y, w, S_LABEL, this.board);
      return;
    }
    const used = buttons(f, SERVICE_KEYS, this.words, this.on, this.buttons, x, y, w, bh, least);
    const fit = Math.max(0, Math.floor((h - used) / lh));
    for (let i = 0; i < this.lines.length && i < fit; i++) f.text(KEY_VEHICLE_SERVICE + i, x, y + used + i * lh, w, S_LABEL, this.lines[i]!);
  }

  /** A press on one of its buttons: a service asked of the server. */
  press(key: number, session: ClientSession): boolean {
    const i = SERVICE_KEYS.indexOf(key);
    if (i < 0 || !this.active || this.board) return false;
    if (i >= this.buttons || !this.on[i]) return true;
    const handle = this.handle, op = [VEHICLE_REFUEL, VEHICLE_REPAIR, VEHICLE_RECOVER, VEHICLE_PULL, VEHICLE_FLIP][i]!;
    this.seq = session.command(CMD_VEHICLE, (w) => {
      w.u8(op);
      w.u32(handle);
      if (op === VEHICLE_REFUEL) w.u8(0);
    });
    return true;
  }

  result(seq: number, code: number): void {
    if (!this.seq || seq !== this.seq) return;
    this.seq = 0;
    this.feedback = code === RESULT_OK ? "" : SERVICE_REFUSAL[code] ?? "Service unavailable.";
    this.madeAt = -1e9;
  }
}
