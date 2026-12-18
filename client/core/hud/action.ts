// The bar below the crosshair follows a weapon action or a pull at the driver's seat.

import { JACK_HELD, JACK_WIND, jackFraction, seatMoveOf } from "../../../shared/anim/reactions.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import type { CreatureGroundActions, ItemDef } from "../../../shared/content/defs.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { MF_WINDED, MODE_SWIM } from "../../../shared/sim/character.ts";
import { HOLD_WIELD, actionsOf } from "../../../shared/sim/creature-actions.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_RELOAD } from "../../../shared/sim/weapon.ts";
import type { HudModel } from "../hud.ts";
import { playButton, throwStyle } from "../play.ts";
import type { ClientSession } from "../session.ts";
import { K_BAR, type UiFrame } from "../ui/nodes.ts";
import { S_HEALTH, S_OXYGEN, S_STAMINA } from "../ui/style.ts";
import { SOAR_CODE } from "../soar-load.ts";
import type { SwordModel } from "./sword.ts";
import { band, type HudLayout, type HudWidget } from "./widget.ts";

import { sportCharge, sportGripOf } from "../../../shared/sim/sport-action.ts";
import { SPORT_GRIPS } from "../../../shared/sim/sport-profile.ts";

const HEALER_BUTTONS = ["Bite", "Heal"] as const;
export const KEY_ACTION = 34;
/** Sword play's panel under the crosshair (hud/sword.ts), and how many keys it draws with. */
export const KEY_SWORD = 3570;
export const SWORD_KEYS = 30;

/** Values of ActionModel.actionKind. */
export const ACTION_NONE = 0;
export const ACTION_DRAW = 1;
export const ACTION_RELOAD = 2;
export const ACTION_PULL = 3;
export const ACTION_PULLED = 4;

/** What the hotbar's line says with a piece in hand: the builder's keys, and a pad's buttons. A finger's buttons say their own. */
export const BUILD_HINT = "Wheel piece   G make   R turn   T form   Q next place   X put away   Z undo";
export const BUILD_HINT_PAD = "RB turn   Y form   D-pad left next place   B put away";

/**
 * Sword play's bars and words (hud/sword.ts), which come with the sword's code. `fill` is false for a wield without
 * moves. Until the code comes, and for such a wield, a wielder shows a mount's own lines.
 */
export const SWORD_HUD: {
  code: {
    fill(m: ActionModel & { ammo: string }, session: ClientSession, c: CreatureGroundActions): boolean;
    build(f: UiFrame, m: HudModel, at: HudLayout): void;
  } | null;
} = { code: null };

export interface ActionModel {
  /** What sword play shows while the rider's mount has its sword in its jaws. The sword's code makes it. */
  sword?: SwordModel;
  sportStyle?: string;
  /** A playable soul ball's throw, "Loose" or "Play", and what R's touch button says for play (client/core/play.ts). */
  playStyle?: string;
  playButton?: string;
  sharkPulse?: boolean;
  /** A mount names its attack, secondary action and optional crouch action for touch. */
  mountSays?: readonly string[] | null;
  /** An ACTION_ kind, and how far along it is, 0 to 1. */
  actionKind: number;
  actionFraction: number;
}

export function fillAction(m: ActionModel & { ammo: string; buildSays?: string }, session: ClientSession | null, reg: Registry): void {
  if (m.buildSays !== undefined) m.buildSays = "";
  m.sportStyle = m.playStyle = "";
  m.sharkPulse = false;
  m.mountSays = null;
  m.actionKind = ACTION_NONE;
  m.actionFraction = 0;
  m.ammo = "";
  if (m.sword) m.sword.on = false;
  if (!session) return;
  const word = session.survivorReact, move = seatMoveOf(word);
  if (move === JACK_WIND || move === JACK_HELD) {
    const fraction = jackFraction(word, session.renderClock, move === JACK_HELD ? word : session.heldDriverReact);
    m.actionKind = move === JACK_WIND ? ACTION_PULL : ACTION_PULLED;
    m.actionFraction = move === JACK_WIND ? fraction : 1 - fraction;
    return;
  }
  const b = session.own;
  const moveParams = session.driving >= 0 ? reg.tamedMove[b.kind] : null;
  if (session.driving >= 0 && reg.ids[b.kind] === "core:daeodon" && !session.play.on) m.mountSays = HEALER_BUTTONS;
  if (moveParams?.breach) {
    m.sharkPulse = session.saddleTrigger !== 0;
    if (b.mode !== MODE_SWIM) m.ammo = b.grounded ? "Beached" : "Airborne";
    else if (b.rollWait > 0) m.ammo = `Recovering · ${Math.ceil(b.rollWait / TICK_RATE)} s`;
    else if (Math.hypot(b.vx, b.vy, b.vz) > moveParams.swimSpeed * moveParams.swimSprintMul + .05) m.ammo = "Surging";
    else if ((b.mflags & MF_WINDED) || b.stamina < moveParams.breach.surgeCost) m.ammo = "Too tired to surge";
    return;
  }
  if (!session.weaponsAllowed) return;
  const creature = session.driving >= 0 ? actionsOf(reg, b.kind, session.mountHold) : null;
  if (creature) {
    if (session.mountHold === HOLD_WIELD && SWORD_HUD.code?.fill(m, session, creature)) return;
    if (creature.soar) return SOAR_CODE.code?.fill(m, session, creature);
    const charge = creature.charge, impale = creature.secondary?.impale;
    if (b.act === ACT_DRAW && charge) {
      m.actionKind = ACTION_DRAW; m.actionFraction = Math.min(1, b.actTicks / charge.windup);
      m.ammo = "Charging · release RMB to run";
    } else if (b.act === ACT_HOLD && charge) {
      m.actionKind = ACTION_DRAW; m.actionFraction = Math.max(0, 1 - b.actTicks / charge.duration);
      m.ammo = "Charging · LMB to stop";
    } else if (b.act === ACT_HOLD && impale) {
      m.actionKind = ACTION_DRAW; m.actionFraction = Math.max(0, 1 - b.actTicks / (impale.seconds * TICK_RATE));
      m.ammo = "Impaling · RMB to release";
    } else if (b.act === ACT_EQUIP) {
      m.actionKind = ACTION_RELOAD; m.actionFraction = b.actTicks / (creature.switchTicks ?? 1);
      m.ammo = "Changing plates";
    } else if (b.act === ACT_COOL || b.creatureCooldown > 0) m.ammo = b.creatureCooldown > 0 ? `Recovering · ${Math.ceil(b.creatureCooldown / TICK_RATE)} s` : "Recovering";
    else if (creature.modes) m.ammo = `${creature.modes[b.creatureMode]?.name ?? creature.modes[0]!.name} · R change plates`;
    return;
  }
  const w = reg.weapon[b.held];
  if (w?.sport) {
    const style = SPORT_GRIPS[sportGripOf(b, w.sport)]!;
    m.sportStyle = style;
    m.ammo = style;
    if (b.act === ACT_DRAW || b.act === ACT_HOLD) {
      m.actionKind = ACTION_DRAW;
      m.actionFraction = sportCharge(b, w.sport);
    }
    return;
  }
  m.playStyle = throwStyle(session);
  if (m.playStyle) m.ammo = m.playStyle;
  if (!w || w.clip === 0) return;
  if (b.act === ACT_DRAW || b.act === ACT_HOLD) {
    m.actionKind = ACTION_DRAW;
    m.actionFraction = b.act === ACT_HOLD || w.drawTicks === 0 ? 1 : b.actTicks / w.drawTicks;
  } else if (b.act === ACT_RELOAD) {
    m.actionKind = ACTION_RELOAD;
    m.actionFraction = w.reloadTicks === 0 ? 1 : b.actTicks / w.reloadTicks;
  }
  const inv = session.inventory;
  const slot = inv && inv.hotbar >= 0 && session.held >= 0 ? inv.hotbar + session.held : -1;
  const kind = slot >= 0 ? inv!.ammo[slot]! : 0;
  const def = kind !== 0 ? (reg.defs[kind] as ItemDef | null) : null;
  m.ammo = def ? `${def.label ?? def.id.slice(def.id.indexOf(":") + 1)}  ${b.rounds} / ${inv!.total(kind)}` : "not loaded";
}

export const ACTION: HudWidget<ActionModel> = {
  name: "action",
  bands: [band(KEY_ACTION, 1), band(KEY_SWORD, SWORD_KEYS)],
  make: () => ({ actionKind: ACTION_NONE, actionFraction: 0 }),
  fill(m, c) {
    const a = c.frame;
    if (!a) return;
    fillAction(m, a.alive ? c.session : null, a.reg);
    const style = m.sportStyle || m.playStyle;
    if (style && a.device !== 2) m.ammo = `${style} · ${a.device === 1 ? "X / □" : "R"} change throw`;
    m.playButton = a.alive ? playButton(c.session, c.remote) : "";
    if (a.alive && a.inCar) m.ammo = "";
    // With a piece in hand the line says the builder's keys.
    if (a.building) m.ammo = a.device === 2 ? "" : a.device === 1 ? BUILD_HINT_PAD : BUILD_HINT;
    if (a.building) m.buildSays = a.buildSays;
  },
  build(f, m, at) {
    const { W, H } = at;
    SWORD_HUD.code?.build(f, m, at);
    const kind = m.actionKind;
    if (kind === ACTION_NONE || !m.crosshair && kind !== ACTION_PULL && kind !== ACTION_PULLED) return;
    const style = kind === ACTION_PULLED ? S_HEALTH : kind === ACTION_RELOAD ? S_OXYGEN : S_STAMINA;
    f.add(KEY_ACTION, K_BAR, W / 2 - 40, H / 2 + 38, 80, 5, style).value = m.actionFraction;
  },
};
