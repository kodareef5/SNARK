// A frame's triangles are shared in an order, what matters most to a player in a fight first. Everything is drawn at
// the levels its distance asks for and counted, but crowns near take only what the tier's number leaves once all above
// them is drawn, nearest last. They give it up by one dial, the squeeze: first their leaves thin, the sprays least seen
// first (tools/pack/sprays.ts), from the band inward; then their levels are chosen as if they stood farther off, each
// whole step of the squeeze twice as far. Trunks, stones and bushes keep the level their distance asks until the crowns
// have given two whole steps, and then give a step for each of theirs. The squeeze follows the last frame's count: it
// rises while the frame is over, and falls only once the frame has been well under for a second, holding for twenty seconds after
// an overload outside a jump; and a crown's level and share keep a margin before they move. So nothing goes back
// and forth while the count hovers at the limit. Where the tier lets it spend (Tier.budget.spend), the squeeze falls past
// none while the frame is well under: crowns, trunks, stones and bushes are then drawn as if nearer, each whole step half
// as far, so their finer levels reach farther with the triangles the frame leaves.

import type { SpatialCost } from "./spatial-cost.ts";
import type { Tier } from "../assets/tiers.ts";

/**
 * The order, most protected first: the viewer's own body and what it holds; other players and creatures; what a fight
 * shows (shots, hurt layers, and the small details made from cues, client/core/details, which keep their own pool and
 * drop order); what is built, far bases too; the ground; trunks, stones and bushes; crowns near; far trees and the far
 * city; ambient details. Above crowns near only cover gives to the budget, and only once crowns have given much: a body
 * is what a player aims at, what a fight shows says who is hit, walls, trunks, stones and bushes are cover, and the
 * ground is what everything stands on. Far trees and the far city are below crowns near but do not give to the squeeze:
 * a reach that grows makes every far tile again, which no frame can do at no cost. Far trees give by the governor's
 * far trees' step, which takes their reach in; the far city keeps its levels, as changing them lets go of every tile made
 * (farcity.ts). Ambient details come last, and take what the frame leaves.
 */
export const ORDER = ["own", "bodies", "fight", "built", "ground", "cover", "crowns", "far", "ambient"] as const;
export type Share = (typeof ORDER)[number];

/** The share of a crown's leaves left at the squeeze's first whole step. */
export const LEAVES_LEFT = 0.2;
/** The squeeze's most: crowns drawn as if eight times as far, every leaf thinned, and trunks, stones and bushes as if four times. */
export const SQUEEZE_MOST = 4;
/** The squeeze from which trunks, stones and bushes give too, a whole step for each of the crowns'. */
const COVER_FROM = 2;
/** Metres over which the thinning's edge goes from none to all, as it sweeps in from the band. */
const RAMP = 16;
/** Steps of a thinning a crown is drawn at, and how far past a step the thinning must go before it is taken. */
export const STEPS = 16;
const MARGIN = 0.3;
/** The squeeze's change in a frame: up while over, down once under. */
const UP = 0.04;
const DOWN = 0.01;
/** Under while crowns take less than this share of what they may, for this many frames together, before the squeeze falls. */
const LOW = 0.85;
const WAIT = 60;
/**
 * A squeeze found too little is not gone back under for this long, twice as long each time a fall from it was over at
 * once, up to the most; until the squeeze is back to none.
 */
const FORGET_MS = 20000;
const ARRIVAL_MS = 1000;
const FORGET_MOST = 320000;
/** How long a squeeze below none that spent past the tier's spendTo is not spent past again. */
const SPENT_MS = 4000;
/** A frame over within this long of the squeeze falling was over because it fell. */
const FELL_MS = 2000;

/** How many times as far as they stand crowns, and trunks, stones and bushes, are drawn at a squeeze. */
export const crownScale = (squeeze: number): number => (squeeze > 1 ? 2 ** (squeeze - 1) : squeeze < 0 ? 2 ** squeeze : 1);
export const coverScale = (squeeze: number): number => (squeeze > COVER_FROM ? 2 ** (squeeze - COVER_FROM) : squeeze < 0 ? 2 ** squeeze : 1);

/**
 * The thinning of a crown `metres` off at a squeeze, from 0 for none to STEPS for all of LEAVES_LEFT: it sweeps in from
 * `sweep` metres as the squeeze goes to 1. It stays at `was` (255 for none yet) until it is a margin past a step.
 */
export function thinning(squeeze: number, metres: number, sweep: number, was: number): number {
  const edge = sweep * (1 - Math.min(1, squeeze));
  const t = Math.min(1, Math.max(0, (metres - edge) / RAMP)) * STEPS;
  return was <= STEPS && Math.abs(t - was) <= 0.5 + MARGIN ? was : Math.round(t);
}

/** The share of a crown's leaves drawn at a thinning. */
export const leavesAt = (thin: number): number => 1 - ((1 - LEAVES_LEFT) * thin) / STEPS;

export class FrameBudget {
  /** Off, crowns are drawn as their distance asks: for pictures of the whole and the device page's windows. */
  on = true;
  /** Held, the squeeze stays where it is set, for pictures drawn at a squeeze found elsewhere. */
  held = false;
  /** The squeeze the frame being built draws crowns at. */
  squeeze = 0;
  /** The value used this frame, before end moves squeeze for the next. */
  applied = 0;
  /** A bench can switch back to spending by the last frame alone. */
  planning = true;
  cost: SpatialCost | null = null;
  /** The least the squeeze may fall to: the tier's spend, below none; and the triangles a frame spending may come to. */
  least = 0;
  spendTo = 0;
  /**
   * Off, the squeeze never falls below none, as on a phone, whatever the tier lets it spend: for the device page, whose
   * rungs and windows are each judged by what they add, which a squeeze that fills the room left would hide.
   */
  spends = true;
  /** What the tier allows a frame, as the governor leaves it. */
  triangles = 0;
  draws = 0;
  /** Triangle totals so far for near nodes, their crowns and ambient details. */
  nodes = 0;
  crowns = 0;
  ambient = 0;
  /** Triangles of the outgoing tree levels, including their trunks. */
  fading = 0;
  /** The last frame's: everything, crowns near, ambient details, draws, and what crowns near might have taken. */
  readonly last = { triangles: 0, crowns: 0, ambient: 0, draws: 0, room: 0 };
  private under = 0;
  /** The squeeze not gone back under, until when, for how long the next time, and when it last fell. */
  private floor = -Infinity;
  private floorUntil = 0;
  private forget = FORGET_MS;
  private fellAt = -Infinity;

  /** Starts again from no squeeze, as a new scene does. */
  reset(): void {
    this.cost?.clear();
    this.applied = this.squeeze = this.under = this.floorUntil = 0;
    this.floor = -Infinity;
    this.forget = FORGET_MS;
    this.fellAt = -Infinity;
  }

  begin(tier: Tier, bonus = Infinity): void {
    this.triangles = tier.budget.triangles;
    this.draws = tier.budget.draws;
    this.nodes = this.crowns = this.ambient = this.fading = 0;
    this.least = this.spends && tier.budget.spend && bonus > 0 ? -Math.min(tier.budget.spend, bonus) : 0;
    this.spendTo = tier.budget.spendTo ?? this.triangles;
    if (!this.on) this.squeeze = 0;
    else if (!this.held && this.squeeze < this.least) {
      this.squeeze = this.least;
      this.under = 0;
    }
    this.applied = this.squeeze;
  }

  /** What ambient details may spend this frame: what the last frame left under the tier's number once all above them was drawn. */
  get forAmbient(): number {
    return Math.max(0, this.triangles - (this.last.triangles - this.last.ambient));
  }

  /** Ends a frame of `triangles` and `draws` at `now` ms, and moves the squeeze for the next. */
  end(now: number, triangles: number, draws: number): void {
    const above = triangles - this.crowns - this.ambient;
    const room = Math.max(0, this.triangles - above);
    Object.assign(this.last, { triangles, crowns: this.crowns, ambient: this.ambient, draws, room });
    if (!this.on || this.held) return;
    // Levels that overlap during a jump can cost more than either settled view.
    const settling = this.planning && this.cost && now < this.cost.arrived + ARRIVAL_MS;
    const plan = this.planning && this.cost?.ready && !settling ? this.cost : null;
    if (settling || now >= this.floorUntil) this.floor = -Infinity;
    // Below none crowns spend only to the tier's spendTo, which leaves the rest of the budget for what needs it.
    const spending = this.squeeze <= 0, spendRoom = Math.max(0, Math.min(this.spendTo, this.triangles) - above);
    // The whole fade counts against the tier. Only the incoming level needs to fit once settled.
    const over = this.crowns > room;
    const available = this.spendTo - (triangles - this.ambient - this.nodes);
    const overSpent = this.squeeze < 0 && this.crowns > 0 && this.nodes - this.fading > available;
    const blocked = spending && plan && plan.refused > 0 && available * LOW < plan.refused;
    if (over) {
      if (plan) plan.refused = 0;
      this.under = 0;
      if (now - this.fellAt < FELL_MS) this.forget = Math.min(this.forget * 2, FORGET_MOST);
      this.squeeze = Math.min(SQUEEZE_MOST, this.squeeze + UP);
      this.floor = Math.max(this.floor, this.squeeze);
      this.floorUntil = settling ? now : now + this.forget;
    } else if (overSpent) {
      // Retry only when the failed level fits with room to spare or the nearby plan changes.
      if (plan) plan.refused = this.nodes - this.fading;
      this.under = 0;
      this.squeeze = Math.min(0, this.squeeze + UP);
      this.floor = Math.max(this.floor, this.squeeze);
      this.floorUntil = Math.max(this.floorUntil, now + SPENT_MS);
    } else if (!blocked && this.crowns < (spending ? spendRoom : room) * LOW) {
      if (++this.under < WAIT || this.squeeze <= this.floor) return;
      if (plan) plan.refused = 0;
      this.squeeze = Math.max(spending ? this.least : 0, this.floor, this.squeeze - DOWN);
      this.fellAt = now;
      if (this.squeeze <= 0) this.forget = FORGET_MS;
    } else this.under = 0;
  }
}
