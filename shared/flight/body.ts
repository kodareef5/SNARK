// A craft flown on foot: a body stepped by the game's own walking step (shared/sim/character.ts stepBody) with a player's
// move keys, view and buttons, as the suit and the glider are. Their crafts share this state and these keys, so the
// server flies either with the same row (server/flight.ts).

import { Body } from "../sim/character.ts";
import type { Craft, CraftState } from "./craft.ts";
import { EVEN, type Traits } from "./traits.ts";

export class BodyState implements CraftState {
  readonly body = new Body();
  /** The buttons sent last tick: what is held, so a press is told from a hold. */
  buttons = 0;
  /** The burst the manoeuvre in hand asked for has gone off. */
  fired = false;
  /** The manoeuvre asks to come down: touching the ground is then no contact. */
  landing = false;
  /** The view's pitch sent last tick, 65536ths of a turn, so that it turns no faster than fairness allows. */
  pitch = 0;
  /** The view's turn last tick, 65536ths of a turn, for a craft whose view swings no faster than it can smoothly. */
  turn = 0;
  /** The manoeuvre in hand chases a body or flees one. */
  chasing = false;
  /** Metres a second down at which a touchdown begins to hurt, as the server's rules say; Infinity where nothing says. */
  safeLanding = Infinity;
  /** The pilot's character (Pilot.traits), for what a craft's programs and prices make of it. */
  traits: Traits = EVEN;
}

export class BodyKeys {
  moveX = 0;
  moveZ = 0;
  yaw = 0;
  pitch = 0;
  buttons = 0;
}

export interface BodyCraft extends Craft<BodyState, BodyKeys> {
  /**
   * After a step of `s.body` with `buttons` (the game's or a look's): what it remembers of the keys, and the speed of
   * anything it struck, given its vertical speed and footing before the step.
   */
  after(s: BodyState, buttons: number, vy0: number, grounded0: boolean): number;
}
