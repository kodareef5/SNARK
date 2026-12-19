// The hold-E wheel on a creature of the tribe (planning/workstreams/ark-parity.md): ride, its inventory, its orders,
// its name and its species' own actions, as glass cells round the crosshair. Its place in the first frame is
// tame-wheel-load.ts. A digit picks a cell, as a press or a tap does. The server decides every order.

import { ANIM_ACTION_SHIFT, CUE_DEAD, CUE_HELD, CUE_OUT } from "../../../shared/anim/pose.ts";
import { mountSeats } from "../../../shared/anim/seat.ts";
import { SHELL_ACTION, SHELL_SPECIES } from "../../../shared/anim/shell.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { makeHandle } from "../../../shared/ids.ts";
import { CMD_NAME, CMD_OPEN, CMD_ORDER, MAX_NAME_BYTES, ORDER_EMERGE, ORDER_FOLLOW, ORDER_LAND, ORDER_MATE, ORDER_RETRACT, ORDER_STANCE, ORDER_STAY, ORDER_UNMATE, ORDER_WANDER, ORDER_YOURS, SESSION_CREATING, SESSION_DEAD } from "../../../shared/net/protocol.ts";
import { youngScale } from "../../../shared/sim/breeding.ts";
import { GEAR_COUNT, GEAR_WORN } from "../../../shared/sim/entities.ts";
import { HIT_NONE, castWorld, rayHit } from "../../../shared/world/ray.ts";
import type { AppFrame } from "../frame.ts";
import type { ClientSession, LookedOrders, RemoteSample } from "../session.ts";
import { WHEEL_BANDS, WHEEL_CODE } from "../tame-wheel-load.ts";
import { lookAt } from "../vehicle-look.ts";
import { K_HOLD, K_IMAGE, K_INPUT, fitText, textWidth, wrapText, type UiFrame, type UiImage, type UiNode } from "./nodes.ts";
import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
import type { Screen, ScreenCtx, ScreenReset } from "./screen.ts";
import { sendSentryOrder, sentryOrderLabel } from "./sentry-order.ts";
import { S_HUD_HIT, S_INPUT, S_LABEL, addStyles } from "./style.ts";
import { fitBytes } from "./tame.ts";
import { clamp, glass, paintPlate, paintWheel, repaint } from "./touch-glass.ts";

export const KEY_WHEEL = WHEEL_BANDS[0].from;
/** A press here, off the wheel, shuts it. */
export const KEY_WHEEL_BACKDROP = KEY_WHEEL;
/** The whole disc, which a press or a move meets by its angle; the hub inside it goes back. */
export const KEY_WHEEL_DISC = KEY_WHEEL + 2;
export const KEY_WHEEL_HUB = KEY_WHEEL + 3;
/** The creature's name over the wheel, and under it the words of the lit cell. */
export const KEY_WHEEL_TITLE = KEY_WHEEL + 6;
export const KEY_WHEEL_FOOT = KEY_WHEEL + 8;
/** One box a cell, in the order listed: KEY_WHEEL_WORD is its word and KEY_WHEEL_STATE the line under it. */
export const KEY_WHEEL_CELL = KEY_WHEEL + 10;
export const KEY_WHEEL_WORD = KEY_WHEEL + 20;
const KEY_DIGIT = KEY_WHEEL + 30;
export const KEY_WHEEL_STATE = KEY_WHEEL + 40;
/** The name panel: its field, Save and Back. */
export const KEY_WHEEL_NAME_INPUT = KEY_WHEEL + 66;
export const KEY_WHEEL_SAVE = KEY_WHEEL + 67;
export const KEY_WHEEL_BACK = KEY_WHEEL + 63;
const NAME_PANEL = KEY_WHEEL + 60, NAME_CAPTION = KEY_WHEEL + 61, NAME_TITLE = KEY_WHEEL + 62, NAME_BODY = KEY_WHEEL + 64, NAME_HINT = KEY_WHEEL + 65;

/** The cells of the wheel. W_STANCE opens the stances' ring. */
export const W_RIDE = 0, W_OPEN = 1, W_FOLLOW = 2, W_WANDER = 3, W_STANCE = 4, W_MATE = 5, W_NAME = 6, W_SHELL = 7, W_LAND = 8, W_SENTRY = 9;
/** The stances' ring, in server/behavior.ts's order: the last is attacking your target. */
const STANCES = ["Passive", "Neutral", "Aggressive", "Your target"] as const;
const STANCE_WORDS = ["Passive: it never fights back", "Neutral: it fights back", "Aggressive: it attacks any enemy near", "Attack your target: it goes for what you hurt"] as const;

const IMAGE_WHEEL = 48, IMAGE_PLATE = 49;
/** Metres: the use key's reach (prompts.ts REACH), and how far a finger's long press looks. */
const REACH = 3.5;
const PICK_RANGE = 40;
/** A bit of the replicated entity flags. */
const VIEW_FLAG_PROP = 8;

const S_WHEEL_NAME = addStyles([
  { fill: 0, ink: 0xeef7ff, font: 13, align: 1, shadow: true, sans: true },
  { fill: 0, ink: 0xb6d4e7, font: 10, align: 1, shadow: true, sans: true },
  { fill: 0, ink: 0xeef7ff, font: 12, align: 1, shadow: true, sans: true },
]);
const S_WHEEL_SMALL = S_WHEEL_NAME + 1, S_WHEEL_WORD = S_WHEEL_NAME + 2;

/** The cells a creature of `kind` lists, in order: digit n + 1 chooses the nth. */
export function actionsOf(reg: Registry, kind: number, watch = 0): number[] {
  const out = [W_OPEN, W_FOLLOW, W_WANDER, W_STANCE, W_MATE, W_NAME];
  // Ride stands first on a species some saddle fits, or one with seats of its own.
  if (reg.speciesSeats[kind] || reg.saddleFits.indexOf(reg.family[kind]!) > 0) out.unshift(W_RIDE);
  if (reg.ids[kind] === SHELL_SPECIES) out.push(W_SHELL);
  if (reg.flies[kind]) out.push(W_LAND);
  if (watch) out.push(W_SENTRY);
  return out;
}

/** The species' name of `kind` as its id says it. */
function speciesOf(reg: Registry, kind: number): string {
  const id = reg.ids[kind] ?? "";
  return id.slice(id.indexOf(":") + 1).replace(/_/g, " ");
}

/** What a cell shows: its word, the line under it, the words under the wheel, and whether it can be chosen. */
interface Cell { word: string; state: string; says: string; able: boolean }

const plate = glass();

/** A picture painted over the box, in CSS pixels. */
function painted(f: UiFrame, key: number, slot: number, image: UiImage, x: number, y: number, w: number, h: number): UiNode {
  f.images[slot] = image;
  const n = f.add(key, K_IMAGE, x / f.unit, y / f.unit, w / f.unit, h / f.unit, S_LABEL);
  n.image = slot;
  return n;
}

/** A transparent box a press or a move meets, in CSS pixels. */
function hit(f: UiFrame, key: number, x: number, y: number, w: number, h: number, label: string, round: boolean): UiNode {
  const n = f.add(key, K_HOLD, x / f.unit, y / f.unit, w / f.unit, h / f.unit, S_HUD_HIT);
  n.interactive = true;
  n.label = label;
  n.round = round;
  return n;
}

/** Words on a plate, centred on `cx` with their top at `y`, in CSS pixels. */
function nameplate(f: UiFrame, key: number, cx: number, y: number, text: string, style: number): void {
  const u = f.unit, w = Math.min((f.width - f.left - f.right) * u - 8, textWidth(text, style) * u + 40);
  const x = clamp(cx - w / 2, f.left * u + 4, Math.max(f.left * u + 4, (f.width - f.right) * u - w - 4));
  repaint(plate, 64, 8, "plate", (c) => paintPlate(c, 64, 8, .2, .1));
  painted(f, key, IMAGE_PLATE, plate.image, x, y, w, 26);
  f.text(key + 1, x / u, (y + 4) / u, w / u, style, fitText(text, (w - 16) / u, style));
}

export class TameWheel implements Screen {
  readonly name = "tame-wheel";
  readonly layer = "modal";
  readonly bands = WHEEL_BANDS;
  /** The body's keys wait while it is open: a digit is a cell's, not the hotbar's. */
  readonly holdsKeys = true;
  open = false;
  /** The creature, by entity index and generation, and the sample it is in. */
  id = -1;
  gen = 0;
  people: RemoteSample | null = null;
  /** 0 the wheel, 1 the stances' ring. */
  ring = 0;
  /** The lit cell of the ring shown. */
  lit = 0;
  /** The name panel is up, and the name typed so far. */
  naming = false;
  typed = "";
  /** What the wheel shows, from the last build: each cell's action and words. */
  actions: number[] = [];
  cells: Cell[] = [];
  /** The orders last told of it (OWN_OVERHEAD), kept while the look is elsewhere. */
  orders: LookedOrders | null = null;
  /** 0 shut to 1 open, as it comes up. */
  private reveal = 0;
  /** Where the wheel stood at the last build, in canvas units: its middle, its rim and its hub. */
  private cx = 0;
  private cy = 0;
  private rim = 1;
  private hub = 0;
  private readonly wheelGlass = glass();

  isOpen(): boolean {
    return this.open;
  }

  keyboard(): boolean {
    return this.open && this.naming;
  }

  typing(): boolean {
    return this.keyboard();
  }

  /** Opens on creature `id` of `people`, if it is there. */
  begin(id: number, people: RemoteSample): boolean {
    const at = people.id.subarray(0, people.count).indexOf(id);
    if (at < 0) return false;
    [this.open, this.id, this.gen, this.people] = [true, id, people.gen[at]!, people];
    [this.ring, this.lit, this.naming, this.typed, this.orders, this.reveal] = [0, 0, false, "", null, 0];
    return true;
  }

  close(): void {
    this.open = this.naming = false;
    this.ring = 0;
  }

  /** Back a step: from the name panel or the stances to the wheel, else shut. */
  dismiss(): void {
    if (this.naming) this.naming = false;
    else if (this.ring) [this.ring, this.lit] = [0, this.actions.indexOf(W_STANCE)];
    else this.close();
  }

  /** A hold or a long press asked for the wheel: it comes up, and every other screen goes. */
  absorb(c: ScreenCtx): boolean {
    const state = c.session?.sessionState;
    if (state === SESSION_DEAD || state === SESSION_CREATING) {
      WHEEL_CODE.want = -1;
      this.close();
      return false;
    }
    const want = WHEEL_CODE.want, people = WHEEL_CODE.people;
    if (want < 0 || !people) return false;
    WHEEL_CODE.want = -1;
    if (!this.begin(want, people)) return false;
    if (!c.session || this.at(c.session) >= 0) return true;
    this.close();
    return false;
  }

  reset(_why: ScreenReset): void {
    this.close();
  }

  /** The creature's place in the sample, or -1 where it has gone or is no longer the tribe's. */
  private at(session: ClientSession): number {
    const r = this.people;
    if (!r) return -1;
    for (let i = 0; i < r.count; i++) {
      if (r.id[i] !== this.id || r.gen[i] !== this.gen) continue;
      return session.tribe.team !== 0 && r.team[i] === session.tribe.team && !(r.cue[i]! & CUE_DEAD) ? i : -1;
    }
    return -1;
  }

  /** The cells of the ring shown, for the creature at `i` of the sample. */
  private list(reg: Registry, session: ClientSession, i: number): void {
    const r = this.people!, kind = r.kind[i]!;
    if (session.looked?.id === this.id && session.looked.orders) this.orders = session.looked.orders;
    const o = this.orders ?? { stance: 1, following: false, wandering: false, mating: false, watch: 0 };
    if (this.ring) {
      this.actions = STANCES.map((_, s) => s);
      this.cells = STANCES.map((word, s) => ({ word, state: s === o.stance ? "now" : "", says: STANCE_WORDS[s]!, able: true }));
      return;
    }
    const name = r.name[i] || `the ${speciesOf(reg, kind)}`;
    const out = (r.cue[i]! & CUE_OUT) !== 0, young = r.grown[i] !== 0;
    const saddled = mountSeats(reg, kind, r.gear[i * GEAR_COUNT + GEAR_WORN]!) != null;
    const tucked = (r.anim[i]! & (SHELL_ACTION << ANIM_ACTION_SHIFT)) !== 0;
    const breeds = reg.breedEgg[kind] !== 0xffff;
    this.actions = actionsOf(reg, kind, o.watch);
    this.cells = this.actions.map((action): Cell => {
      switch (action) {
        case W_RIDE: {
          const why = !saddled ? "no saddle" : young ? "too young" : out ? "unconscious" : "";
          return { word: "Ride", state: why, says: why ? `It cannot be ridden: ${why}` : `Ride ${name}`, able: !why };
        }
        case W_OPEN: return { word: "Inventory", state: "", says: `Open ${name}'s inventory`, able: true };
        case W_FOLLOW: return o.following ? { word: "Stay", state: "following", says: "Stay here", able: true } : { word: "Follow", state: o.wandering ? "wandering" : "staying", says: "Follow me", able: true };
        case W_WANDER: return o.wandering ? { word: "Stop", state: "wandering", says: "Stop wandering and stay", able: true } : { word: "Wander", state: "", says: "Wander about here", able: true };
        case W_STANCE: return { word: "Stance", state: STANCES[o.stance]!.toLowerCase(), says: `Stance: ${STANCE_WORDS[o.stance]}`, able: true };
        case W_MATE: {
          const why = !breeds ? "does not breed" : young ? "too young" : "";
          return { word: "Mating", state: why || (o.mating ? "on" : "off"), says: why ? `No mating: it ${why === "too young" ? "is too young" : why}` : o.mating ? "Forbid mating" : "Allow mating", able: !why };
        }
        case W_NAME: return { word: "Rename", state: "", says: `Rename ${name}`, able: true };
        case W_SHELL: return { word: tucked ? "Emerge" : "Retract", state: "shell", says: tucked ? "Leave the shell" : "Retract into the shell", able: !out };
        case W_SENTRY: {
          const word = sentryOrderLabel(o.watch);
          return { word, state: word === "Off" ? "watch" : "", says: word === "Off" ? "Turn watch off" : word, able: true };
        }
        default: return { word: "Land", state: "", says: "Land where it is", able: true };
      }
    });
  }

  /** `n` indexes the ring shown. The stances' cell opens their ring, and Rename the name panel. */
  choose(n: number, c: ScreenCtx): void {
    const s = c.session, action = this.actions[n];
    if (!this.open || this.naming || !s || action === undefined || !this.cells[n]?.able) return;
    const order = (what: number): void => {
      s.command(CMD_ORDER, (w) => (w.u32(this.id >>> 0), w.u8(what)));
      this.close();
    };
    if (this.ring) return order(action === STANCES.length - 1 ? ORDER_YOURS : ORDER_STANCE + action);
    const o = this.orders, tucked = this.cells[n]!.word === "Emerge";
    switch (action) {
      case W_RIDE:
        // The use key's press rides it, as a tap does: the look has not moved.
        this.close();
        c.pressKey("KeyE");
        return;
      case W_OPEN:
        s.command(CMD_OPEN, (w) => w.u32(this.id >>> 0));
        this.close();
        return;
      case W_FOLLOW: return order(o?.following ? ORDER_STAY : ORDER_FOLLOW);
      case W_WANDER: return order(o?.wandering ? ORDER_STAY : ORDER_WANDER);
      case W_STANCE:
        [this.ring, this.lit] = [1, o?.stance ?? 1];
        return;
      case W_MATE: return order(o?.mating ? ORDER_UNMATE : ORDER_MATE);
      case W_NAME:
        this.naming = true;
        this.typed = this.people && c.session ? (this.people.name[this.at(c.session)] ?? "") : "";
        return;
      case W_SHELL: return order(tucked ? ORDER_EMERGE : ORDER_RETRACT);
      case W_SENTRY:
        if (o?.watch && this.at(s) >= 0) sendSentryOrder(s, this.id, this.gen, o.watch);
        this.close();
        return;
      default: return order(ORDER_LAND);
    }
  }

  /** Sends the name typed, and shuts. */
  private save(c: ScreenCtx): void {
    const s = c.session, name = this.typed.trim();
    if (s && name !== "") s.command(CMD_NAME, (w) => (w.u32(makeHandle(this.id, this.gen)), w.string(name)));
    if (name !== "") this.close();
  }

  key(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    if (!this.open) return false;
    if (this.naming) {
      // The field has the keyboard: Enter saves, Escape goes back, and every other key is typing.
      if (code !== "Enter" && code !== "NumpadEnter" && code !== "Escape") return false;
      if (down && !repeat) code === "Escape" ? this.dismiss() : this.save(c);
      return true;
    }
    if (!down || repeat) return true;
    const digit = /^(?:Digit|Numpad)([1-9])$/.exec(code);
    if (digit) this.choose(Number(digit[1]) - 1, c);
    else if (code === "Escape" || code === "Backspace") this.dismiss();
    // E again shuts it, as it opened it.
    else if (code === "KeyE") this.close();
    else if (code === "ArrowRight" || code === "ArrowDown") this.lit = (this.lit + 1) % Math.max(1, this.cells.length);
    else if (code === "ArrowLeft" || code === "ArrowUp") this.lit = (this.lit + this.cells.length - 1) % Math.max(1, this.cells.length);
    else if (code === "Enter" || code === "NumpadEnter" || code === "Space") this.choose(this.lit, c);
    return true;
  }

  /** The cell at (x, y) canvas units, -1 on the hub and -2 off the wheel. */
  private cellAt(x: number, y: number): number {
    const dx = x - this.cx, dy = y - this.cy, far = Math.hypot(dx, dy), n = this.cells.length;
    if (far > this.rim) return -2;
    if (far < this.hub || n === 0) return -1;
    const turn = (Math.atan2(dy, dx) + Math.PI / 2) / (Math.PI * 2);
    return Math.round((turn - Math.floor(turn)) * n) % n;
  }

  pointer(kind: number, key: number, x: number, y: number, button: number, c: ScreenCtx): boolean {
    if (!this.open) return false;
    if (this.naming) {
      if (kind !== 0 || button !== 0) return false;
      if (key === KEY_WHEEL_BACK) this.dismiss();
      else if (key === KEY_WHEEL_SAVE) this.save(c);
      return key === KEY_WHEEL_BACK || key === KEY_WHEEL_SAVE;
    }
    const cell = key >= KEY_WHEEL_CELL && key < KEY_WHEEL_CELL + this.cells.length ? key - KEY_WHEEL_CELL : key === KEY_WHEEL_DISC ? this.cellAt(x, y) : key === KEY_WHEEL_HUB ? -1 : -2;
    if (kind === 2 && cell >= 0) this.lit = cell;
    if (kind !== 0) return true;
    // The second button, the hub and a press off the wheel go back.
    if (button === 2 || cell === -1) this.dismiss();
    else if (cell === -2) this.close();
    else {
      this.lit = cell;
      this.choose(cell, c);
    }
    return true;
  }

  text(key: number, value: string): boolean {
    if (key !== KEY_WHEEL_NAME_INPUT) return false;
    this.typed = fitBytes(value, MAX_NAME_BYTES);
    return true;
  }

  /** A press on the world beside the wheel shuts it. */
  pressWorld(): boolean {
    if (!this.open) return false;
    this.close();
    return true;
  }

  build(f: UiFrame, c: ScreenCtx): void {
    const s = c.session, reg = c.registry;
    if (!this.open || !s || !reg) return;
    const i = this.at(s);
    if (i < 0) {
      this.close();
      return;
    }
    const r = this.people!, species = speciesOf(reg, r.kind[i]!).replace(/^./, (a) => a.toUpperCase()), name = r.name[i] || species;
    if (this.naming) return this.nameDraw(f, name, c.inputDevice === 2);
    this.list(reg, s, i);
    this.lit = Math.min(this.lit, this.cells.length - 1);
    this.reveal = Math.min(1, this.reveal + .25);
    const u = f.unit, n = this.cells.length;
    const left = f.left * u, top = f.top * u, W = (f.width - f.left - f.right) * u, H = (f.height - f.top - f.bottom) * u;
    // CSS pixels: the rim, with room for the name over it and the words under it.
    const R = clamp(Math.min(W * .43, (H - 68) / 2), 96, 190), cx = left + W / 2, cy = top + H / 2;
    [this.cx, this.cy, this.rim, this.hub] = [cx / u, cy / u, (R - 3) / u, R * .224 / u];
    hit(f, KEY_WHEEL_BACKDROP, left, top, W, H, "Shut the wheel", false);
    const phase = n / 4, reveal = this.reveal, lit = this.lit;
    repaint(this.wheelGlass, 2 * R, 2 * R, `${R.toFixed(1)}/${n}/${lit}/${reveal.toFixed(2)}`, (pen) => paintWheel(pen, R, n, phase, reveal, lit));
    painted(f, KEY_WHEEL + 1, IMAGE_WHEEL, this.wheelGlass.image, cx - R, cy - R, 2 * R, 2 * R);
    hit(f, KEY_WHEEL_DISC, cx - R, cy - R, 2 * R, 2 * R, this.ring ? "Stances" : `${name}'s wheel`, true);
    const hub = Math.max(22, R * .224);
    hit(f, KEY_WHEEL_HUB, cx - hub, cy - hub, 2 * hub, 2 * hub, this.ring ? "Back" : "Shut the wheel", true);
    f.text(KEY_WHEEL_HUB + 1, (cx - hub) / u, (cy - 7) / u, 2 * hub / u, S_WHEEL_SMALL, this.ring ? "Back" : "Close");
    // Each cell's words stand midway across the glass, its box no smaller than a thumb.
    const inner = R * .57 + 1, outer = R - 11.5, station = (inner + outer) / 2;
    const across = Math.max(44, Math.min(outer - inner, 2 * station * Math.sin(Math.PI / n) * .9));
    for (let k = 0; k < n; k++) {
      const cell = this.cells[k]!, angle = (k / n) * Math.PI * 2 - Math.PI / 2;
      const x = cx + Math.cos(angle) * station, y = cy + Math.sin(angle) * station, dim = cell.able ? 1 : .45;
      const box = hit(f, KEY_WHEEL_CELL + k, x - across / 2, y - across / 2, across, across, `${k + 1}  ${cell.says}`, true);
      if (!cell.able) box.label += " (unavailable)";
      const wide = (2 * station * Math.sin(Math.PI / n) - 6) / u;
      f.text(KEY_DIGIT + k, x / u - wide / 2, (y - 24) / u, wide, S_WHEEL_WORD, String(k + 1)).alpha = .8 * dim;
      let { word, state } = cell;
      if (this.actions[k] === W_SENTRY && textWidth(word, S_WHEEL_WORD) > wide) {
        const lines: string[] = [];
        wrapText(word, wide, S_WHEEL_WORD, lines);
        word = lines[0]!;
        state = lines.slice(1).join(" ");
      }
      f.text(KEY_WHEEL_WORD + k, x / u - wide / 2, (y - 9) / u, wide, S_WHEEL_WORD, fitText(word, wide, S_WHEEL_WORD)).alpha = dim;
      if (state) f.text(KEY_WHEEL_STATE + k, x / u - wide / 2, (y + 7) / u, wide, S_WHEEL_SMALL, fitText(state, wide, S_WHEEL_SMALL)).alpha = .85 * dim;
    }
    const title = this.ring ? `${name}: stance` : `${r.name[i] ? `${name}  ·  ` : ""}${species}, level ${r.level[i]}`;
    nameplate(f, KEY_WHEEL_TITLE, cx, Math.max(top + 2, cy - R - 30), title, S_WHEEL_NAME);
    nameplate(f, KEY_WHEEL_FOOT, cx, Math.min(top + H - 28, cy + R + 4), this.cells[lit]?.says ?? "", S_WHEEL_WORD);
  }

  /** The name panel, as the structure menu's: a field, Save, and Back to the wheel. */
  private nameDraw(f: UiFrame, name: string, touch: boolean): void {
    const start = f.count;
    const { x: x0, y: y0, w, u } = panelBox(f, 415, false, f.height * f.unit < 520 ? 12 : Math.min(148, f.height * f.unit * .17));
    const pad = 16 * u, x = x0 + pad, inner = w - 2 * pad, rowH = 44 * u;
    panelField(f, NAME_PANEL, x0, y0, w, 76 * u, true);
    panelWords(f, NAME_CAPTION, x, y0 + 7 * u, inner - 68 * u, "Creature", "muted");
    panelWords(f, NAME_TITLE, x, y0 + 29 * u, inner - 68 * u, `Rename ${name}`, "title");
    panelButton(f, KEY_WHEEL_BACK, x0 + w - pad - 62 * u, y0 + 10 * u, 62 * u, rowH, "Back").label = "Back to the wheel";
    const y = y0 + 76 * u, bottom = y + 144 * u;
    panelField(f, NAME_BODY, x0, y, w, bottom - y);
    panelWords(f, NAME_HINT, x, y + 10 * u, inner, "Name visible to your tribe");
    const field = f.add(KEY_WHEEL_NAME_INPUT, K_INPUT, x, y + 38 * u, inner, rowH, S_INPUT);
    field.text = this.typed;
    field.label = "Creature name";
    field.interactive = field.focus = true;
    field.panelClass = "panel-search";
    panelButton(f, KEY_WHEEL_SAVE, x, y + 87 * u, inner, rowH, "Save name", this.typed.trim() !== "");
    finishPanel(f, "tame-name", "Rename creature", start, bottom, touch);
  }
}

/** A finger's long press from the camera at `from` along `dir`: the tribe's creature it meets within reach gets its wheel. */
export function pickTame(f: AppFrame, from: { x: number; y: number; z: number }, dir: ArrayLike<number>): void {
  const s = f.session, r = f.remote, reg = f.reg, team = s.tribe.team;
  if (team === 0 || s.own.seat || f.holding >= 0) return;
  let best = castWorld(f.world, from.x, from.y, from.z, dir[0]!, dir[1]!, dir[2]!, PICK_RANGE) === HIT_NONE ? PICK_RANGE : rayHit.t, hit = -1;
  for (let i = 0; i < r.count; i++) {
    if ((r.cue[i]! & CUE_HELD) !== 0) continue;
    const size = r.grown[i] !== 0 && (r.flags[i]! & VIEW_FLAG_PROP) === 0 ? youngScale(reg.birthScale[r.kind[i]!]!, r.span[i]!, r.grown[i]!, r.tick) : 1;
    const t = lookAt(reg, r, i, from.x, from.y, from.z, dir, size);
    if (t < best) [best, hit] = [t, i];
  }
  const kind = hit >= 0 ? r.kind[hit]! : 0;
  if (hit < 0 || r.team[hit] !== team || (r.flags[hit]! & VIEW_FLAG_PROP) !== 0 || reg.defs[kind]?.type !== "species" || f.scene.characters.human(kind) || (r.cue[hit]! & CUE_DEAD) !== 0) return;
  // It must be as near the survivor as the use key reaches.
  const room = REACH + reg.bodyRadius[kind]! + .5, dx = r.x[hit]! - s.own.x, dz = r.z[hit]! - s.own.z;
  if (dx * dx + dz * dz > room * room) return;
  [WHEEL_CODE.want, WHEEL_CODE.people] = [r.id[hit]!, r];
}

WHEEL_CODE.screen = () => new TameWheel();
WHEEL_CODE.pick = pickTame;
