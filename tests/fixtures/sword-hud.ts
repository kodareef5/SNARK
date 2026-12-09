// A rider's sword play as the HUD shows it, with no server and no client: a body stepped by the rules
// (shared/sim/wield-late.ts) with the Rex's moves (sword-moves.ts), and the sword's panel filled and drawn from it
// (client/core/hud/sword.ts).

import { HudModel } from "../../client/core/hud.ts";
import { KEY_SWORD, SWORD_HUD } from "../../client/core/hud/action.ts";
import "../../client/core/hud/sword.ts";
import type { HudLayout } from "../../client/core/hud/widget.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { UiFrame, type UiNode } from "../../client/core/ui/nodes.ts";
import type { CreatureGroundActions, WieldMovesDef } from "../../shared/content/defs.ts";
import { Body } from "../../shared/sim/character.ts";
import { stepWieldAct } from "../../shared/sim/wield-late.ts";
import { REX_MOVES, movesRegistry } from "./sword-moves.ts";

/** The panel's nodes after KEY_SWORD: the move's name, the word beside it, the bar, the line across it, the press, the first span's top. */
export const SWORD_TITLE = KEY_SWORD + 1, SWORD_WORD = KEY_SWORD + 2, SWORD_BAR = KEY_SWORD + 3, SWORD_JOIN = KEY_SWORD + 4, SWORD_PRESS = KEY_SWORD + 5, SWORD_SPAN = KEY_SWORD + 6;
/** Keys from one span's top to the next's. */
export const SPAN_KEYS = 4;

export interface SwordRider {
  readonly b: Body;
  readonly hud: HudModel;
  readonly actions: CreatureGroundActions;
  /** The look, 65536 to a turn, up positive. */
  pitch: number;
  /** One tick with `buttons` held, then a frame filled `into` the tick after it (0 to 1). */
  tick(buttons?: number, into?: number): void;
  /** The panel drawn from the last frame filled. */
  draw(): UiFrame;
  /** The tick of the move the bar's end stands at: the act's ticks and how far the frame was into the next. */
  head(): number;
  /** Where on a bar of `ticks` a node of the last frame drawn stands, in ticks: its left edge and its right. */
  span(n: UiNode, ticks: number): [number, number];
}

/** A Rex at rest with its sword, free of stamina, and its HUD. */
export function swordRider(moves: WieldMovesDef = REX_MOVES): SwordRider {
  const reg = movesRegistry(moves), actions = reg.wield[reg.index.get("core:rex")!]!.actions;
  const b = new Body(), hud = new HudModel(), f = new UiFrame();
  const session = { own: b, simTick: 0, tickClock: 0 } as unknown as ClientSession;
  let held = 0, into = 0;
  const r: SwordRider = {
    b, hud, actions, pitch: 0,
    tick(buttons = 0, at = 0.5) {
      stepWieldAct(b, r.pitch, buttons, buttons & ~held, actions, false);
      held = buttons;
      into = at;
      session.simTick++;
      session.tickClock = session.simTick + at;
      hud.ammo = "";
      SWORD_HUD.code!.fill(hud, session, actions);
    },
    draw() {
      f.begin(16 / 9);
      SWORD_HUD.code!.build(f, hud, { W: f.width, H: f.height } as HudLayout);
      return f;
    },
    head: () => b.actTicks + into,
    span(n, ticks) {
      const bar = f.find(SWORD_BAR)!;
      return [((n.x - bar.x) / bar.w) * ticks, ((n.x + n.w - bar.x) / bar.w) * ticks];
    },
  };
  return r;
}
