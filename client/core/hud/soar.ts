// What a ridden flyer with moves (shared/sim/soar.ts) says on the HUD: the action line under the crosshair and its bar,
// the prompt's words for each device, and its touch buttons' names. It comes with that flyer's late code
// (soar-late.ts) and hands itself to the action widget and the prompts as it loads (SOAR_CODE).

import type { CreatureGroundActions } from "../../../shared/content/defs.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import { MF_NO_JUMP, MF_WINDED, MODE_FLYER, STAMINA_UNITS } from "../../../shared/sim/character.ts";
import { SOAR_GLIDE, SOAR_SINK } from "../../../shared/sim/soar.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_SWING } from "../../../shared/sim/weapon.ts";
import type { ClientSession } from "../session.ts";
import { SOAR_CODE } from "../soar-load.ts";
import { textWidth } from "../ui/nodes.ts";
import { S_PROMPT } from "../ui/style.ts";
import { ACTION_DRAW, ACTION_RELOAD, type ActionModel } from "./action.ts";

/** The prompt's line (hud/prompt.ts), in units. */
const PROMPT_WIDE = 300;
/** Past this share of its flying sprint a blow is a swoop's, as the step counts it (shared/sim/soar-late.ts). */
const SWOOPS = 1.1;

/**
 * The line and its bar. In a take-off the bar fills to the end of its clip. In a stoop it fills to the stoop's top
 * speed, and the line says the speed. On the ground the line says each wait: the pounce's, and the stamina's after a flight.
 */
function fill(m: ActionModel & { ammo: string }, session: ClientSession, c: CreatureGroundActions): void {
  const b = session.own, s = c.soar!, p = session.registry.tamedMove[b.kind];
  const flying = b.mode === MODE_FLYER, speed = Math.hypot(b.vx, b.vy, b.vz);
  const sprint = p ? p.flySpeed * (b.speedQ / 1000) * p.flySprintMul : Infinity;
  m.mountSays = s.breath ? [flying ? s.rake.name : c.primary!.name, s.breath.element === "fire" ? "Fireball / hold jet" : s.breath.name, (flying ? s.whip : c.secondary)?.name ?? ""] : flying ? [s.rake.name, "", ""] : [c.primary?.name ?? "Attack", c.secondary?.name ?? "", c.pounce ? "Pounce" : ""];
  if (s.breath && b.act === ACT_DRAW) {
    m.actionKind = ACTION_DRAW;
    m.actionFraction = Math.min(1, b.actTicks / s.breath.ticks);
    m.ammo = s.breath.element === "fire" && !b.creatureSide ? "Fireball" : s.breath.name;
    return;
  }
  if (s.breath && b.creatureCooldown > 0) {
    m.ammo = (s.breath.element === "fire" ? "Fire" : s.breath.name) + " · " + (b.creatureCooldown / TICK_RATE).toFixed(1) + " s";
    return;
  }
  if (flying) {
    if (b.act === ACT_EQUIP) {
      m.actionKind = ACTION_RELOAD;
      m.actionFraction = Math.min(1, b.actTicks / s.takeOff.ticks);
      m.ammo = "Taking off";
    } else if (b.act === ACT_HOLD) {
      m.actionKind = ACTION_DRAW;
      m.actionFraction = Math.min(1, speed / s.stoop.top);
      m.ammo = `Stoop · ${Math.round(speed)} m/s`;
    } else if (b.act === ACT_SWING) m.ammo = b.creatureSide ? "Swoop" : "";
    else if (b.act === ACT_COOL && b.creatureMode === SOAR_SINK) m.ammo = "Alighting";
    else if ((b.mflags & MF_WINDED) !== 0) m.ammo = "Spent · coming down";
    else if (speed > sprint * SWOOPS) m.ammo = `Swoop · ${Math.round(speed)} m/s`;
    else if (b.creatureMode === SOAR_SINK) m.ammo = "Coming down";
    else if (b.creatureMode === SOAR_GLIDE) m.ammo = "Gliding";
    return;
  }
  if (b.act === ACT_DRAW) m.ammo = "Pouncing";
  else if ((b.mflags & MF_NO_JUMP) !== 0) m.ammo = "Too heavy to fly";
  else if ((b.mflags & MF_WINDED) !== 0) m.ammo = "Spent · cannot fly";
  else if (b.creatureCooldown > 0) m.ammo = `Pounce · ${Math.ceil(b.creatureCooldown / TICK_RATE)} s`;
  else if (b.regenWait > 0 && b.stamina < b.staminaMax * STAMINA_UNITS) m.ammo = `Stamina returns in ${Math.ceil(b.regenWait / TICK_RATE)} s`;
}

/** Each device's names for the attack, the second attack, the pounce, the wing, the sprint, the brake and the use key: keys, then a pad. */
const NAMES = [["LMB/G", "RMB/Q", "C", "Space", "Shift", "X", "E"], ["RT", "LT", "RS", "A", "LS", "LB + RS", "Y"]] as const;

/**
 * The prompt while it is ridden: on the ground its three attacks and the take-off, in the air its rake, its stoop,
 * its brake and the landing, each by the device's name for it, then `inv` and the key that gets off. A finger
 * (device 2) is told only of getting off: its buttons say the moves. In a take-off or a stoop it is one line: the
 * action's bar is drawn where a second would be.
 */
function words(c: CreatureGroundActions, flying: boolean, inv: string, device: number, act: number): string {
  if (device === 2) return "E get off";
  const k = NAMES[device]!, s = c.soar!, name = (n: string | undefined): string => (n ?? "attack").toLowerCase();
  if (s.breath) {
    const attacks = [k[0], name(flying ? s.rake.name : c.primary?.name), " ", k[1], s.breath.element === "fire" ? "fireball / hold jet" : name(s.breath.name), " ", k[2], name(flying ? s.whip?.name : c.secondary?.name)].join(" ");
    const movement = flying ? `${k[4]} + look down stoop   ${k[5]} brake   ${k[3]} land` : `${k[3]} take off   ${inv}${k[6]} get off`;
    return attacks + "\n" + movement;
  }
  const first = flying
    ? `${k[0]} ${name(s.rake.name)}   ${k[4]} + look down stoop   ${k[5]} brake   ${k[3]} land`
    : `${k[0]} ${name(c.primary?.name)}   ${c.secondary ? `${k[1]} ${name(c.secondary.name)}   ` : ""}${c.pounce ? `${k[2]} pounce   ` : ""}${k[3]} take off`;
  const last = `${inv}${k[6]} get off`;
  if (flying && (act === ACT_EQUIP || act === ACT_HOLD)) return first;
  return textWidth(`${first}   ${last}`, S_PROMPT) <= PROMPT_WIDE ? `${first}   ${last}` : `${first}\n${last}`;
}

SOAR_CODE.code = { fill, words };
