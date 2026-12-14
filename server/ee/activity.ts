// Only fixed categories and server counters reach the log. Orders and failure text can include player input.
import { TICK_RATE } from "../../shared/coords.ts";
import type { Inventory } from "../../shared/sim/items.ts";
import type { Client } from "../game.ts";
import type { Records } from "../records.ts";
import type { ServerWorld } from "../world.ts";

const STILL = 20;
interface Context {
  world: ServerWorld;
  records: Records;
  say?: (line: string) => void;
}

const jobs = new Set(["wood", "stone", "metal", "vault", "compound", "outpost", "pick", "hatchet", "empty",
  "storage", "extra-vault", "repair", "home", "scout", "recover", "meals", "vessel", "crystal", "water", "drops", "outing", "station", "works", "salvage", "away"]);

function job(key: string): string {
  return jobs.has(key) ? key : key.startsWith("stock-") ? "stock" : key.startsWith("workshop-") ? "workshop"
    : key.startsWith("hunt-") ? "hunt" : key.startsWith("mend-") ? "mend" : "other";
}

function reason(words: string, fallback: string): string {
  if (/died|death/i.test(words)) return "death";
  if (/home site|clear ground|plot|unclaimed ground/i.test(words)) return "site";
  if (/place|support|obstruct|foundation|no room to build/i.test(words)) return "placement";
  if (/engram|level|approve/i.test(words)) return "learning";
  if (/storage|box|unload/i.test(words)) return "storage";
  if (/weight|heavy|pack|carry|laden/i.test(words)) return "capacity";
  if (/supplies|harvest|resources|regrow|gather/i.test(words)) return "supplies";
  if (/stuck|reach|route|path|walk/i.test(words)) return "route";
  if (/unsafe|danger|enemy/i.test(words)) return "safety";
  if (/no measurable gain/i.test(words)) return "no-gain";
  if (/disabled|turned off/i.test(words)) return "disabled";
  return fallback;
}

// An equipment clock can change the inventory version every second without changing a stack.
export function stackHash(bag?: Inventory | null): number {
  let hash = 0;
  if (bag) for (let i = 0; i < bag.cap; i++) hash = Math.imul(hash ^ (bag.item[i]! << 16) ^ bag.count[i]!, 16777619);
  return hash;
}

interface Session {
  began: number; start: number; job: string; starts: number; done: number; failed: number;
  x: number; y: number; z: number; version: number; hash: number; since: number; next: number;
  total: number; longest: number; quiet: number; report: number; muted: number;
  redirect?: number;
  /** Whether the last sample was of a trip, a walk or a job, and the tick the first such sample was taken. */
  moving?: boolean;
  going?: number;
  sent: Map<string, number>;
}

export class Activity {
  private readonly pilots = new WeakMap<Client, Session>();
  private readonly ctx: Context;

  constructor(ctx: Context) {
    this.ctx = ctx;
  }

  private line(c: Client, event: string, fields: string): void {
    this.ctx.say?.(`Sir. EE pilot=${c.pid} event=${event} ${fields}`);
  }

  enter(c: Client): void {
    const { tick, ents } = this.ctx.world, bag = this.ctx.records.byPid.get(c.pid)?.inv;
    const current = this.pilots.get(c);
    const s = current ?? { began: tick, start: tick, job: "", starts: 0, done: 0, failed: 0,
      total: 0, longest: 0, muted: 0, sent: new Map<string, number>() };
    this.pilots.set(c, { ...s, x: ents.x[c.ent]!, y: ents.y[c.ent]!, z: ents.z[c.ent]!,
      version: bag?.version ?? 0, hash: stackHash(bag), since: tick, next: tick + TICK_RATE, quiet: 0, report: STILL });
  }

  private event(c: Client, s: Session, event: string, cause: string): void {
    const { tick } = this.ctx.world, key = event + "/" + s.job + "/" + cause;
    if (tick < (s.sent.get(key) ?? 0)) {
      s.muted++;
      return;
    }
    s.sent.set(key, tick + 30 * TICK_RATE);
    this.line(c, event, `job=${s.job} cause=${cause} seconds=${Math.floor((tick - s.start) / TICK_RATE)}`);
  }

  begin(c: Client, key: string): void {
    const s = this.pilots.get(c);
    if (!s) return;
    s.job = job(key);
    s.start = this.ctx.world.tick;
    s.starts++;
    this.event(c, s, "start", "auto");
  }

  end(c: Client, why = "", outcome: "complete" | "cooking" | "replan" | "paused" = "complete"): void {
    const s = this.pilots.get(c);
    if (!s?.job) return;
    if (why) s.failed++;
    else if (outcome === "complete") s.done++;
    this.event(c, s, why ? "failed" : "finish", why ? reason(why, "blocked") : outcome);
    s.job = "";
  }

  // A new assignment can still be stuck behind the very same wall.
  stalled(c: Client, tick: number): boolean {
    const s = this.pilots.get(c);
    // Time stood before the trip began is not a stall of the trip, nor is a trip not yet sampled.
    if (!s || !s.moving || tick - Math.max(s.since, s.redirect ?? 0, s.going ?? 0) < 8 * TICK_RATE) return false;
    s.redirect = tick;
    return true;
  }

  still(c: Client): number {
    return this.pilots.get(c)?.total ?? 0;
  }

  sample(c: Client, tick: number, phase: "ready" | "trip" | "walk" | "job" | "care" | "craft", words: string): void {
    const s = this.pilots.get(c);
    if (!s || tick < s.next || c.ent < 0) return;
    s.next = tick + TICK_RATE;
    const moving = phase === "trip" || phase === "walk" || phase === "job";
    if (moving && !s.moving) s.going = tick;
    s.moving = moving;
    const { ents } = this.ctx.world, bag = this.ctx.records.byPid.get(c.pid)?.inv, version = bag?.version ?? 0;
    const hash = version === s.version ? s.hash : stackHash(bag);
    const x = ents.x[c.ent]!, y = ents.y[c.ent]!, z = ents.z[c.ent]!;
    s.version = version;
    if (hash !== s.hash || (x - s.x) ** 2 + (y - s.y) ** 2 + (z - s.z) ** 2 >= 1) {
      s.x = x; s.y = y; s.z = z; s.hash = hash; s.since = tick; s.quiet = 0; s.report = STILL;
      return;
    }
    const seconds = Math.floor((tick - s.since) / TICK_RATE);
    if (seconds < STILL) return;
    s.total += seconds - s.quiet;
    s.quiet = seconds;
    s.longest = Math.max(s.longest, seconds);
    if (seconds < s.report) return;
    s.report = seconds + 60;
    const cause = phase === "ready" ? reason(words, s.job ? "waiting" : "no-assignment") : phase;
    this.line(c, "still", `job=${s.job || "none"} cause=${cause} seconds=${seconds} still_s=${s.total}`);
  }

  stop(c: Client): void {
    const s = this.pilots.get(c);
    if (!s) return;
    this.end(c, "", "paused");
    this.line(c, "summary", `seconds=${Math.floor((this.ctx.world.tick - s.began) / TICK_RATE)} still_s=${s.total}` +
      ` longest_s=${s.longest} starts=${s.starts} done=${s.done} failed=${s.failed} suppressed=${s.muted}`);
    this.pilots.delete(c);
  }
}
