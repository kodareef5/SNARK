// Playing as a tame through its soul ball (server/play.ts). With a full ball of a playable species in hand, R switches
// its throw between loose and play; the server takes the session to the tame as the catch ends, and tells it the tame's
// vitals by OWN_PLAY. Here are the throw's mode, what the server told, and the words for both. The server judges all.

import type { Registry } from "../../shared/content/registry.ts";
import { handleGen, handleIndex } from "../../shared/ids.ts";
import { CMD_PLAY, OWN_PLAY, PLAY_LOOSE, PLAY_PLAY, RESULT_OK } from "../../shared/net/protocol.ts";
import { recallReach } from "../../shared/sim/balls.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import { HIT_NONE, castWorld, rayHit } from "../../shared/world/ray.ts";
import { keptName, loosePrompt, type Kept } from "./balls.ts";
import type { AppFrame, FramePart } from "./frame.ts";
import type { KeyRow } from "./key-row.ts";
import { ownKinds } from "./readers.ts";
import type { ClientSession, RemoteSample } from "./session.ts";
import { T_RELOAD } from "./touch.ts";

export class PlayState {
  /** What OWN_PLAY last said: whether the session plays a tame, and its health, food and torpor as shares, 0 to 1. */
  on = false;
  health = 0;
  food = 0;
  torpor = 0;
  /** The throw of the full ball in hand is Play. The client's own, told to the server by CMD_PLAY. */
  armed = false;
  /** The tame in the ball last armed, as OWN_KEPT named it, for the words once it is played. */
  kept: Kept | null = null;
  /** Whether a recall would reach, as the frame last worked it out. */
  reach = false;
  /** The sequence of the last CMD_PLAY, whose refusal flips the mode back. */
  private asked = 0;

  /** Sends the mode `armed`, and takes it at once. */
  send(s: ClientSession, armed: boolean): void {
    this.armed = armed;
    this.asked = s.command(CMD_PLAY, (w) => w.u8(armed ? PLAY_PLAY : PLAY_LOOSE));
  }

  /** A command's answer: a refusal of the last CMD_PLAY flips the mode back. */
  result(seq: number, code: number): void {
    if (seq === 0 || seq !== this.asked) return;
    this.asked = 0;
    if (code !== RESULT_OK) this.armed = !this.armed;
  }

  /** A new connection starts at Loose, playing nothing. */
  reset(): void {
    this.on = this.armed = this.reach = false;
    this.health = this.food = this.torpor = 0;
    this.kept = null;
    this.asked = 0;
  }
}

ownKinds.add({
  kind: OWN_PLAY,
  read(s, r) {
    const on = r.bool();
    const health = on ? r.bits(10) : 0, food = on ? r.bits(10) : 0, torpor = on ? r.bits(10) : 0;
    if (r.overflow) return;
    const p = s.play;
    p.on = on;
    p.health = Math.min(1, health / 1000);
    p.food = Math.min(1, food / 1000);
    p.torpor = Math.min(1, torpor / 1000);
    // The server let go of the armed throw as play began.
    if (on) p.armed = false;
  },
});

/** Whether a survivor may play as creatures of `kind`. */
export function playable(reg: Registry, kind: number): boolean {
  const def = reg.defs[kind];
  return def?.type === "species" && def.playable === true;
}

/** The tame in the full ball in hand, where its species is playable and the hand is the survivor's own on its feet; else null. */
export function playableInHand(s: ClientSession): Kept | null {
  const inv = s.inventory, reg = s.registry;
  if (!inv || s.held < 0 || inv.hotbar < 0 || s.driving >= 0 || s.own.seat > 0) return null;
  const slot = inv.hotbar + s.held;
  if (reg.ballEmpty[inv.item[slot]!] === 0) return null;
  const kept = s.kept[0].get(slot);
  return kept && playable(reg, kept.kind) ? kept : null;
}

/** The words beside the crosshair with a full ball in hand: a play throw names the tame, else the loose's. */
export function throwPrompt(reg: Registry, s: ClientSession, kept: Kept | undefined): string {
  return s.play.armed && kept && playable(reg, kept.kind) ? `click  play as ${keptName(reg, kept)}` : loosePrompt(reg, kept);
}

/** The throw's mode in words, "Loose" or "Play", with a playable ball in hand; else "". */
export function throwStyle(s: ClientSession): string {
  return playableInHand(s) ? (s.play.armed ? "Play" : "Loose") : "";
}

/** The name of the tame played: its row's, else the ball's, else its species'. */
export function tameName(s: ClientSession, r: RemoteSample): string {
  for (let i = 0; i < r.count; i++) if (r.id[i] === s.driving && r.name[i] !== "") return r.name[i]!;
  const kept = s.play.kept;
  return keptName(s.registry, kept && kept.kind === s.bodyKind ? kept : { kind: s.bodyKind, level: 0, name: "" });
}

/** Whether R would recall the tame: the body in view, an empty ball in its hand, its eye in reach of the tame and clear. */
export function recallReaches(s: ClientSession, r: RemoteSample, world: CollisionWorld): boolean {
  if (!s.play.on || s.driving < 0 || s.ownHandle === 0) return false;
  const reg = s.registry, inv = s.inventory;
  if (!inv || s.held < 0 || inv.hotbar < 0 || reg.ballFull[inv.item[inv.hotbar + s.held]!] === 0) return false;
  const id = handleIndex(s.ownHandle), gen = handleGen(s.ownHandle);
  let body = -1;
  for (let i = 0; i < r.count && body < 0; i++) if (r.id[i] === id && r.gen[i] === gen) body = i;
  const move = body >= 0 ? reg.move[r.kind[body]!] : null;
  if (!move) return false;
  const ex = r.x[body]!, ey = r.y[body]! + move.eyeHeight, ez = r.z[body]!;
  const t = s.own, kind = s.bodyKind;
  const dx = t.x - ex, dy = t.y + reg.bodyHeight[kind]! / 2 - ey, dz = t.z - ez, d = Math.hypot(dx, dy, dz);
  const radius = reg.bodyRadius[kind]!;
  const def = reg.defs[kind];
  if (d - radius > recallReach(def?.type === "species" && def.aquatic === true)) return false;
  if (d < 1e-3) return true;
  const hit = castWorld(world, ex, ey, ez, dx / d, dy / d, dz / d, Math.max(0, d - radius));
  return hit === HIT_NONE || rayHit.t >= d - radius;
}

/** The use prompt of the tame driven, `said`, while it is played: E goes back to the body, and R in reach recalls it. */
export function playPrompt(s: ClientSession, r: RemoteSample, said: string, device: number): string {
  if (!s.play.on) return said;
  const back = said.endsWith("get off") ? `${said.slice(0, -"get off".length)}back to your body` : "E  back to your body";
  return s.play.reach ? `${back}   ${device === 1 ? "X" : "R"}  return ${tameName(s, r)} to its ball` : back;
}

/** What R's touch button says: the throw's mode with a playable ball in hand, the recall in reach while playing, else "". */
export function playButton(s: ClientSession, r: RemoteSample): string {
  const style = throwStyle(s);
  if (style) return `Change throw · ${style}`;
  return s.play.on && s.play.reach ? `Return ${tameName(s, r)} to its ball` : "";
}

/** Before the prompts: Play is let go when the hand changes, the tame armed is kept for the words, and the recall judged. */
export const PLAY_PART: FramePart = {
  step(f: AppFrame): void {
    const s = f.session, p = s.play;
    const kept = playableInHand(s);
    if (kept) p.kept = kept;
    else if (p.armed) p.send(s, false);
    p.reach = f.alive && recallReaches(s, f.remote, f.world);
  },
};

/** R, X on a pad or a finger's Change throw, with a playable full ball in hand: switches its throw between loose and play. */
export const PLAY_KEYS: readonly KeyRow[] = [{
  name: "play throw",
  keys: ["KeyR"],
  touch: { KeyR: T_RELOAD },
  pad: { KeyR: 2 },
  when: (c) => c.ui.playingField && playableInHand(c.session) !== null,
  press(c, _code, down, repeat) {
    if (down && !repeat) c.session.play.send(c.session, !c.session.play.armed);
    return true;
  },
}];
