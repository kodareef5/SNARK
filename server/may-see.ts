// What a session whose eye is away from its body may be sent of a stranger (server/remote-eye.ts). Every far eye is
// refused what stands in a closed room of a stranger's base (server/sight-feed.ts). An eye that looks straight down is
// also refused what has something built over it, and what stands in a stranger's standing shield; it sees into a room
// through a hole in its roof, and is sent a stranger with no name or level unless its source names them. The viewer's
// tribe and allies are exempt; a rider takes its carrier's answer; trees hide nobody.

import { OWNER_WORLD } from "../shared/sim/field-flags.ts";
import type { Fields } from "../shared/sim/fields.ts";
import { SentView, UNNAMED } from "../shared/net/view.ts";
import { stanceHeight } from "../shared/sim/character.ts";
import { F_PLAYER, F_PROP } from "../shared/sim/entities.ts";
import { HIT_NONE, castWorld } from "../shared/world/ray.ts";
import type { CollisionWorld } from "../shared/world/collide.ts";
import type { Client } from "./game.ts";
import type { RemoteEyes } from "./remote-eye.ts";
import type { SightFeed } from "./sight-feed.ts";
import type { ServerWorld } from "./world.ts";

/** Metres a body moves, or ticks pass, before what is over it is asked again. */
export const SKY_MOVE = 1;
export const SKY_TICKS = 15;
/** Metres a cell's top may stand over a head and still count as open: the grid's tops are a little high. */
const HEAD_ROOM = 0.05;
/** Metres over a body's feet its head is taken to be at the least: clear of the ground it lies on. */
const LOWEST_HEAD = 0.3;
/** Seats deep a rider's carrier is looked for. */
const CARRIED_MOST = 4;

export class SkySight {
  private readonly world: ServerWorld;
  private readonly sight: SightFeed;
  private readonly eyes: RemoteEyes;
  private readonly fields: Fields;
  private readonly teamOf: (c: Client) => number;
  /** The ground and what is built: no trees. */
  private readonly built: CollisionWorld;
  /** By entity, what was last found over it: where, how it stood, the tick, its life, and 1 where the sky is open (2 for none found). */
  private coverX = new Float32Array(0);
  private coverY = new Float32Array(0);
  private coverZ = new Float32Array(0);
  private coverTick = new Int32Array(0);
  private coverGen = new Uint16Array(0);
  private coverStance = new Uint8Array(0);
  private coverOpen = new Uint8Array(0);
  /** By entity, a view's answer this tick for one viewing tribe, so eyes of a tribe over one place ask once: tick, tribe, life, 1 hidden. */
  private hideTick = new Int32Array(0);
  private hideTeam = new Float64Array(0);
  private hideGen = new Uint16Array(0);
  private hideAns = new Uint8Array(0);
  private readonly masked = new SentView();
  private viewer = 0;
  private readonly strange = (owner: number): boolean => owner !== OWNER_WORLD && owner !== 0 && !this.world.trust.maySeeInside(this.viewer, owner);
  /** For the bench and the tests: lookups, upward casts, bodies left out of a view. */
  readonly stats = { asked: 0, cast: 0, hidden: 0 };

  constructor(world: ServerWorld, sight: SightFeed, eyes: RemoteEyes, fields: Fields, teamOf: (c: Client) => number) {
    this.world = world;
    this.sight = sight;
    this.eyes = eyes;
    this.fields = fields;
    this.teamOf = teamOf;
    this.built = { hf: world.hf, structs: world.structs };
  }

  /** Whether nothing built and no ground stands over (x, y, z): one grid lookup where nothing is taller, else one cast up. */
  skyOpenAt(x: number, y: number, z: number): boolean {
    this.stats.asked++;
    const top = this.world.structs.topIn(x, z, x, z);
    if (top <= y + HEAD_ROOM) return true;
    this.stats.cast++;
    const up = Math.max(top - y, 0) + 1;
    return castWorld(this.built, x, y, z, 0, 1, 0, up, true) === HIT_NONE;
  }

  /** The per-entity rows as long as the entity store's, the new ones holding no answer. */
  private grow(): void {
    const n = this.world.ents.gen.length, had = this.coverOpen.length;
    if (had >= n) return;
    const wider = <T extends Float32Array | Float64Array | Int32Array | Uint16Array | Uint8Array>(a: T, make: new (n: number) => T): T => {
      const b = new make(n);
      b.set(a);
      return b;
    };
    this.coverX = wider(this.coverX, Float32Array);
    this.coverY = wider(this.coverY, Float32Array);
    this.coverZ = wider(this.coverZ, Float32Array);
    this.coverTick = wider(this.coverTick, Int32Array);
    this.coverGen = wider(this.coverGen, Uint16Array);
    this.coverStance = wider(this.coverStance, Uint8Array);
    this.coverOpen = wider(this.coverOpen, Uint8Array);
    this.coverOpen.fill(2, had);
    this.hideTick = wider(this.hideTick, Int32Array);
    this.hideTick.fill(-1, had);
    this.hideTeam = wider(this.hideTeam, Float64Array);
    this.hideGen = wider(this.hideGen, Uint16Array);
    this.hideAns = wider(this.hideAns, Uint8Array);
  }

  /** Whether the sky is open over entity `e`'s head, kept until it moves SKY_MOVE or SKY_TICKS pass. */
  private open(e: number, tick: number): boolean {
    if (e >= this.coverOpen.length) this.grow();
    const ents = this.world.ents;
    const x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!, gen = ents.gen[e]!, stance = ents.stance[e]!;
    const was = this.coverOpen[e]!, at = this.coverTick[e]!;
    if (was !== 2 && this.coverGen[e] === gen && this.coverStance[e] === stance && tick >= at && tick - at < SKY_TICKS) {
      const dx = x - this.coverX[e]!, dy = y - this.coverY[e]!, dz = z - this.coverZ[e]!;
      if (dx * dx + dy * dy + dz * dz < SKY_MOVE * SKY_MOVE) return was === 1;
    }
    // The head as the body stands now: one lying down fits under what a standing one would reach through.
    const kind = ents.kind[e]!, move = this.world.reg.move[kind];
    const head = y + Math.max(LOWEST_HEAD, move ? stanceHeight(move, stance) : this.world.reg.bodyHeight[kind]!);
    const open = this.skyOpenAt(x, head, z);
    this.coverX[e] = x;
    this.coverY[e] = y;
    this.coverZ[e] = z;
    this.coverTick[e] = tick;
    this.coverGen[e] = gen;
    this.coverStance[e] = stance;
    this.coverOpen[e] = open ? 1 : 0;
    return open;
  }

  /** The body `e` rides on, through seats, or `e` itself. */
  private carrier(e: number): number {
    const ents = this.world.ents;
    for (let k = 0; k < CARRIED_MOST; k++) {
      const parent = ents.seat[e]! - 1;
      if (parent < 0 || ents.seatGen[e] !== ents.gen[parent]) break;
      e = parent;
    }
    return e;
  }

  /** Whether an eye looking straight down for `c` is refused entity `e`: under cover, or in a stranger's shield. */
  skyHides(c: Client, e: number, tick: number, team = this.teamOf(c)): boolean {
    const ents = this.world.ents;
    if (e === c.ent || e === c.drive || (c.admin && !c.strangerSight) || this.world.trust.maySeeInside(team, ents.team[e]!)) return false;
    const at = this.carrier(e);
    if (!this.open(at, tick)) return true;
    this.viewer = team;
    return this.fields.ownedAt(ents.x[at]!, ents.y[at]! + 0.3, ents.z[at]!, tick, this.strange);
  }

  /** skyHides as a view asks it: one answer an entity a tick for each tribe, so a tribe's eyes over one place ask once. */
  private viewHides(c: Client, e: number, tick: number, team: number): boolean {
    if (e === c.ent || e === c.drive || (c.admin && !c.strangerSight)) return false;
    if (e >= this.hideTick.length) this.grow();
    const gen = this.world.ents.gen[e]!;
    if (this.hideTick[e] === tick && this.hideTeam[e] === team && this.hideGen[e] === gen) return this.hideAns[e] === 1;
    const hid = this.skyHides(c, e, tick, team);
    this.hideTick[e] = tick;
    this.hideTeam[e] = team;
    this.hideGen[e] = gen;
    this.hideAns[e] = hid ? 1 : 0;
    return hid;
  }

  /**
   * Whether `c` may be sent entity `e` as its eye stands now. With its eye home, base sight answers. With its eye away,
   * the far rule: no closed room of a stranger's base, and, for an eye looking down, open sky and no stranger's shield.
   */
  maySee(c: Client, e: number, tick = this.world.tick): boolean {
    return this.eyes.away(c) ? !this.farHides(c, e, this.eyes.holder(c)!.sky === true, tick) : !this.sight.hidesBody(c, e, tick);
  }

  /** Share the room lookup and the sky cast across viewers of one event in this tick. */
  pointView(x: number, y: number, z: number, owner: number): (c: Client) => boolean {
    const room = this.sight.pointView(x, y, z);
    let open: boolean | undefined;
    return c => {
      if (room && !room(c)) return false;
      if (this.eyes.holder(c)?.sky !== true || !this.eyes.away(c) || (c.admin && !c.strangerSight)) return true;
      const team = this.teamOf(c);
      if (this.world.trust.maySeeInside(team, owner)) return true;
      this.viewer = team;
      return (open ??= this.skyOpenAt(x, y, z)) && !this.fields.ownedAt(x, y, z, this.world.tick, this.strange);
    };
  }

  /** The far rule for `c` alone, eye home or not: what a mark made from far is held to while it lasts. */
  farHides(c: Client, e: number, sky: boolean, tick = this.world.tick): boolean {
    return this.sight.inStrangeRoom(c, e, tick, undefined, sky) || (sky && this.skyHides(c, e, tick));
  }

  /**
   * Whether entity `e` is a stranger `c` is not to be sent the name and level of: another tribe's survivor or tame, or a
   * thing lying there (a body, a cache), which is of no tribe and named for the one who left it.
   */
  private nameless(c: Client, e: number, team: number): boolean {
    const ents = this.world.ents, owner = ents.team[e]!;
    if (e === c.ent || (c.admin && !c.strangerSight) || this.world.trust.maySeeInside(team, owner)) return false;
    return owner !== 0 || (ents.flags[e]! & (F_PLAYER | F_PROP)) !== 0;
  }

  /** The same question as base sight's, for the feeds that ask it (road lights). */
  hidesBody(c: Client, e: number, tick: number): boolean {
    return !this.maySee(c, e, tick);
  }

  /**
   * The view as an eye looking down for `c` may be sent it, its strangers unnamed unless its source names them; `cur`
   * itself for every other session, or where nothing is changed.
   */
  view(c: Client, cur: SentView, tick: number): SentView {
    const s = this.eyes.holder(c);
    if (!s?.sky || !this.eyes.away(c)) return cur;
    const team = this.teamOf(c), named = s.named?.(c) === true;
    let k = 0;
    while (k < cur.count && !this.viewHides(c, cur.id[k]!, tick, team) && (named || !this.nameless(c, cur.id[k]!, team))) k++;
    if (k === cur.count) return cur;
    const out = this.masked;
    out.count = 0;
    out.tick = cur.tick;
    for (let i = 0; i < cur.count; i++) {
      const e = cur.id[i]!;
      if (i >= k && this.viewHides(c, e, tick, team)) {
        this.stats.hidden++;
        continue;
      }
      out.copyFrom(cur, i);
      const n = out.count - 1;
      out.urgent[n] = cur.urgent[i]!;
      if (!named && this.nameless(c, e, team)) out.identityRev[n] = cur.identityRev[i]! + UNNAMED;
    }
    return out;
  }

}
