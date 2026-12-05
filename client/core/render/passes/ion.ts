// A late pass reserves both its light cards and their draw before the scene spends either.
import { TICK_RATE } from "../../../../shared/coords.ts";
import type { IonKept } from "../../ion.ts";
import type { IonShown } from "../../ion-part.ts";
import { BEAM_SECONDS, ION_DRAWN, IonCards, PIXELS_LEAST, RIPPLE_HIGH, RIPPLE_SECONDS, SKY_HIGH, SKY_WAVES, ionBulge, ionDay, skyLenses, skyRadius, skyWidth } from "../ion-light.ts";
import type { Mirage } from "../mirage.ts";
import { DETAIL, DETAIL_FLOATS, DRAW_BLEND, MIRAGE_AT, PASS_FAR } from "../packet.ts";
import type { Frame } from "../pass.ts";

export { RING_WIDE } from "../ion-light.ts";
export const ION_NONE = 0, ION_WARNING = 1, ION_STRIKING = 2, ION_RIPPLING = 3;
/** Seconds a warning past its time with no strike told is held, then takes to fade; and a called-off warning's fade. */
export const LATE_HOLD = 1.5;
const LATE_FADE = 0.5;
export const OFF_FADE = 0.4;
/** A strike's look at a tick: its stage, the share of its warning run, how much of the warning is left to fade, and seconds since it struck. */
export interface IonLook {
  stage: number;
  u: number;
  left: number;
  since: number;
}

export const newIonLook = (): IonLook => ({ stage: ION_NONE, u: 0, left: 0, since: 0 });

/** What `k` shows at `tick`, into `out`; returns its stage. */
export function ionLook(k: IonKept, tick: number, out: IonLook): number {
  out.u = out.left = out.since = 0;
  out.stage = ION_NONE;
  if (k.struck >= 0 && tick >= k.struck) {
    const since = (tick - k.struck) / TICK_RATE;
    if (since >= RIPPLE_SECONDS) return ION_NONE;
    out.since = since;
    return (out.stage = since < BEAM_SECONDS ? ION_STRIKING : ION_RIPPLING);
  }
  // Told of only as it fell: nothing shows before.
  if (k.warning <= 0 || tick < k.from) return ION_NONE;
  const end = k.from + k.warning;
  let left = 1;
  if (k.off) left = 1 - (tick - Math.max(k.offAt, k.from)) / (OFF_FADE * TICK_RATE);
  else if (k.struck < 0 && tick > end + LATE_HOLD * TICK_RATE) left = 1 - (tick - end - LATE_HOLD * TICK_RATE) / (LATE_FADE * TICK_RATE);
  if (left <= 0) return ION_NONE;
  out.u = Math.max(0, Math.min(1, (tick - k.from) / k.warning));
  out.left = Math.min(1, left);
  return (out.stage = ION_WARNING);
}

export class IonPass {
  shown: IonShown | null = null;
  readonly cards = new IonCards();
  readonly impact = new IonCards(ION_DRAWN);
  warnings = 0;
  strikes = 0;
  ripples = 0;
  draws = 0;
  mirages = 0;
  first = 0;
  private held = 0;
  private impactPasses = 0;
  private readonly chosen = new Int32Array(ION_DRAWN);
  private readonly gap = new Float64Array(ION_DRAWN);
  private readonly lingering = new Uint8Array(ION_DRAWN);
  private readonly look = newIonLook();

  private readonly air: Mirage;

  constructor(air: Mirage) { this.air = air; }

  get count(): number { return this.cards.count + this.impact.count; }

  update(f: Frame): void {
    this.cards.begin();
    this.impact.begin();
    this.impactPasses = 0;
    this.warnings = this.strikes = this.ripples = this.draws = this.mirages = this.held = 0;
    const shown = this.shown;
    if (!shown) return;
    const cam = f.cam, tick = shown.tick, list = shown.strikes;
    const day = ionDay(f.packet.light);
    const pixel = PIXELS_LEAST * 2 * Math.tan(cam.fovY / 2) / Math.max(1, f.viewHeight);
    let count = 0;
    for (let i = 0; i < list.length; i++) {
      const k = list[i]!;
      const stage = ionLook(k, tick, this.look);
      if (stage === ION_NONE) continue;
      const x = k.x - cam.x, y = k.y - cam.y, z = k.z - cam.z;
      const d = Math.hypot(x, y, z);
      const r = Math.max(20, 2 * k.radius + (stage === ION_WARNING ? day * (0.8 * k.radius + 4 * pixel * d) : 0));
      const column = stage !== ION_RIPPLING && cam.boxVisible(x - r, y - r, z - r, x + r, y + SKY_HIGH + r, z + r);
      if (!column) {
        if (stage === ION_WARNING) continue;
        const crest = skyRadius(this.look.since, 0), reach = 1.4 * crest + 2.4 * skyWidth(crest);
        if (!cam.boxVisible(x - reach, y + RIPPLE_HIGH, z - reach, x + reach, y + RIPPLE_HIGH, z + reach)) continue;
      }
      const tail = stage === ION_RIPPLING ? 1 : 0;
      let at = count;
      while (at > 0) {
        const prev = at - 1, gap = this.gap[prev]!;
        if (tail > this.lingering[prev]!) break;
        if (tail === this.lingering[prev] && (d > gap || (d === gap && k.id > list[this.chosen[prev]!]!.id))) break;
        if (at < ION_DRAWN) {
          this.chosen[at] = this.chosen[prev]!;
          this.gap[at] = gap;
          this.lingering[at] = this.lingering[prev]!;
        }
        at--;
      }
      if (at === ION_DRAWN) continue;
      this.lingering[at] = tail;
      this.chosen[at] = i;
      this.gap[at] = d;
      count = Math.min(ION_DRAWN, count + 1);
    }
    for (let i = 0; i < count; i++) {
      const k = list[this.chosen[i]!]!, x = k.x - cam.x, y = k.y - cam.y, z = k.z - cam.z;
      const high = f.eye ? Math.min(SKY_HIGH, Math.max(4, -0.15 * y)) : SKY_HIGH;
      const least = pixel * this.gap[i]!, radius = Math.max(1, k.radius);
      const phase = ((Math.imul(k.id, 0x9e3779b1) >>> 0) / 4294967296) * 2 * Math.PI;
      if (ionLook(k, tick, this.look) === ION_WARNING) {
        this.cards.warning(f, x, y, z, radius, high, least, shown.relief?.get(k.id)?.disc ?? 0,
          this.look.u, this.look.left, (tick - k.from) / TICK_RATE, k.warning / TICK_RATE, phase);
        this.warnings++;
      } else {
        const s = this.look.since;
        const visible = f.eye ? radius : Math.min(radius, Math.max(0.6, 0.55 * Math.hypot(x, z)));
        if (this.look.stage === ION_STRIKING) {
          this.cards.strike(f, x, y, z, visible, high, least, s, phase, this.impact);
          if (f.tier.post?.mirage) {
            const bulge = ionBulge(visible, least, s, day);
            this.bulgeAir(f, x, y + 0.65 * bulge, z, bulge, 0.77 * Math.min(1, (BEAM_SECONDS - s) / 0.12));
          }
          this.strikes++;
        }
        const before = this.cards.count;
        for (let wave = 0; wave < SKY_WAVES; wave++) {
          const r = skyRadius(s, wave);
          if (r <= 0 || !this.cards.sky(f, x, y + RIPPLE_HIGH, z, r, s, wave, phase)) continue;
          if (f.tier.post?.mirage) this.mirages += skyLenses(f, this.air, x, y + RIPPLE_HIGH, z, r, s, wave, phase, 18 - this.mirages);
        }
        if (this.cards.count > before) this.ripples++;
      }
    }
    this.held = this.cards.count ? 2 : 0;
    if (this.impact.count) this.impactPasses = this.impact.passes(cam);
    f.put.hold(this.held + this.impactDraws);
  }

  private get impactDraws(): number { return this.impactPasses === 3 ? 2 : Number(this.impactPasses !== 0); }

  private bulgeAir(f: Frame, x: number, y: number, z: number, radius: number, strength: number): void {
    const cam = f.cam;
    const before = this.air.count;
    this.air.ring(x, y, z, radius, strength);
    if (this.air.count === before) return;
    this.mirages++;
    if (x || z) return;
    const i = before * DETAIL_FLOATS, card = this.air.cards, size = radius / 0.8;
    // Keep the shock's screen-space shift aligned with the crest, including directly overhead.
    const rx = -Math.cos(cam.yaw) * size, rz = Math.sin(cam.yaw) * size, side = y >= 0 ? 1 : -1;
    card[i + DETAIL.across] = rx;
    card[i + DETAIL.across + 2] = rz;
    card[i + DETAIL.along] = -rz * side;
    card[i + DETAIL.along + 1] = 0;
    card[i + DETAIL.along + 2] = rx * side;
  }

  draw(f: Frame): void {
    f.put.release(this.held);
    this.first = f.packet.detailCount;
    if (!this.cards.count) return;
    if (this.mirages && f.packet.mirageCount) {
      const ranges = this.air.passes(f.cam);
      f.packet.frame[MIRAGE_AT] = ranges;
      // The far crest needs the world's full-size depth until the finish.
      if (ranges & (1 << PASS_FAR)) f.packet.farHalf = false;
    }
    this.cards.write(f.packet);
    this.impact.write(f.packet);
    const passes = this.cards.passes(f.cam);
    f.put.drawDetails(this.first, this.cards.count, DRAW_BLEND, passes);
    this.draws = passes === 3 ? 2 : 1;
  }

  /** The sunlit cap shines through the blast's dust and still tests against solid ground and structures. */
  drawImpact(f: Frame): void {
    if (!this.impactPasses) return;
    const draws = this.impactDraws;
    f.put.release(draws);
    f.put.drawDetails(this.first + this.cards.count, this.impact.count, DRAW_BLEND, this.impactPasses);
    this.draws += draws;
  }
}
