// Only fixed categories and server counters reach the log. Orders and failure text can include player input.
import { TICK_RATE } from "../../shared/coords.ts";
import type { Inventory } from "../../shared/sim/items.ts";
import type { Client } from "../game.ts";
import { visited } from "./atlas.ts";
import { Headway } from "./headway.ts";
import type { Led } from "../led.ts";
import type { Records } from "../records.ts";
import type { ServerWorld } from "../world.ts";

const STILL = 20;
/** Seconds between the lines that say where his time went and what the home holds. */
const LEDGER = 300;
interface Context {
  world: ServerWorld;
  led?: Led;
  records: Records;
  say?: (line: string) => void;
}

/**
 * What his time goes to, by the job it was on: putting the home up, working its stations, bringing it what it is short
 * of, looking for what may not be there, and keeping himself going. The log tells them apart so that an hour of walking
 * that changed nothing reads as one, where a count of stalls would not show it.
 */
const KINDS = ["build", "works", "supply", "search", "upkeep"] as const;
type Kind = (typeof KINDS)[number];
const kinds: Record<string, Kind> = {
  wood: "build", stone: "build", metal: "build", vault: "build", compound: "build", outpost: "build", storage: "build",
  "extra-vault": "build", "tek-store": "build", "tek-vault": "build", "retire-forges": "build", consolidate: "build", repair: "build", station: "build", project: "build",
  works: "works", workshop: "works", meals: "works",
  stock: "supply", street: "supply", relay: "supply", away: "supply", salvage: "supply", clams: "supply", trap: "supply", tame: "supply", deliver: "supply", loot: "supply", prey: "supply", drops: "supply", hunt: "supply", crystal: "supply", outing: "supply",
  scout: "search", survey: "search", recon: "search", collection: "supply", camp: "build", link: "build",
};

const jobs = new Set(["wood", "stone", "metal", "vault", "compound", "outpost", "pick", "hatchet", "empty",
  "survey", "recon", "collection", "camp", "link", "storage", "extra-vault", "tek-store", "tek-vault", "retire-forges", "consolidate", "repair", "home", "scout", "recover", "meals", "vessel", "crystal", "water", "drops", "outing", "station", "works", "street", "salvage", "clams", "trap", "tame", "deliver", "loot", "prey", "away", "project", "relay"]);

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

/**
 * What stopped a job, as one word for the log. `reason` sorts failures into a few kinds, and most of a finished home's
 * fell into "blocked": a hunt that ended so after 71 seconds could not be explained afterwards. Only the phrases this
 * code itself says are known here, and what is not known is "other": the words may hold what a player typed.
 */
const WHYS: readonly (readonly [RegExp, string])[] = [
  [/^No progress/, "no-progress"], [/found no way/, "no-way"], [/was stopped at/, "stopped"],
  [/^Route (home )?blocked/, "route-blocked"], [/not safe|unsafe/i, "unsafe"],
  [/^Waiting for animals around the pen/, "crowded-pen"],
  [/takes no pen/, "no-pen-ground"], [/does not stand alone/, "not-alone"], [/^Nothing to pen/, "no-prey"], [/^No safe prey/, "no-prey"],
  [/clear shot/, "no-shot"], [/^It was gone/, "prey-gone"], [/out before the pen closed/, "escaped"], [/^The pen took too long/, "pen-late"],
  [/^I ran out of arrows/, "no-arrows"], [/^I was hurt/, "hurt"], [/^It would not go down/, "too-tough"], [/ no harm$/, "no-harm"],
  [/^I am not fit to hunt/, "unfit"], [/^I could not take the crossbow/, "no-hands"],
  [/^No clear ground|^I need clear ground/, "no-ground"], [/was refused here$/, "plan-refused"], [/^Something stands where/, "occupied"],
  [/^I cannot place/, "place-refused"], [/^No floor yet/, "no-floor"], [/^No wreck I could work/, "no-wreck"],
  [/^I can't reach|^I cannot reach/, "out-of-reach"], [/^Close the other inventory/, "other-window"], [/storage is full|box is full/i, "storage-full"],
  [/carry weight|too heavy/i, "too-heavy"], [/pack slots|pack slot/i, "no-slot"], [/regrow/i, "regrowing"],
  [/no measurable gain/i, "no-gain"], [/engram|^Earning level/i, "engram"], [/died/i, "died"],
];

function whyOf(words: string): string {
  return WHYS.find(([is]) => is.test(words))?.[1] ?? "other";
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
  found?: Map<number, number>;
  redirect?: number;
  /** Whether the last sample was of a trip, a walk or a job, and the tick the first such sample was taken. */
  moving?: boolean;
  going?: number;
  restingSince?: number;
  sent: Map<string, number>;
  /** Since the last ledger line: the tick it was written, the ticks each kind of job took, and the pieces he set down. */
  ledger: number;
  spent: Record<Kind, number>;
  permanent: number;
  pieces: number;
  /** Of a pen, which he takes up again (trap.ts). */
  passing: number;
  travel: number;
  waiting: number;
  /** Seconds he stood while a thing was being made, by his hands or at a station. */
  standing: number;
  searchWindow: number;
  searchSeconds: number;
  trail: { x: number; z: number }[];
  stuck: number;
  escapes: number;
}

export class Activity {
  private readonly pilots = new WeakMap<Client, Session>();
  private readonly byPid = new Map<number, Client>();
  private readonly ctx: Context;
  /** What the home holds, as counts for the ledger line. */
  private readonly stock?: (c: Client) => string;

  constructor(ctx: Context, stock?: (c: Client) => string) {
    this.ctx = ctx;
    this.stock = stock;
    ctx.led?.onRoom.on((c, event, fields) => this.line(c, event, fields));
  }

  /** A survivor set a piece down. `passing`: it is taken up again when its work is done, and is no part of what he builds. */
  placed(pid: number, passing = false): void {
    const c = this.byPid.get(pid), s = c && this.pilots.get(c);
    if (s && c && !passing) this.ctx.led?.headway.get(c)?.gain(this.ctx.world.tick);
    if (s) {
      if (passing) s.passing++;
      else { s.pieces++; s.permanent++; }
    }
  }

  built(c: Client): number {
    return this.pilots.get(c)?.permanent ?? 0;
  }

  /** Books the time of the job under way up to `tick`. */
  private book(s: Session, tick: number, from: number): void {
    if (s.job) s.spent[kinds[s.job] ?? "upkeep"] += tick - Math.max(from, s.start);
  }

  /** Every five minutes: where the time went, what he set down, and what the home holds. */
  private account(c: Client, s: Session, tick: number): void {
    if (tick - s.ledger < LEDGER * TICK_RATE) return;
    this.book(s, tick, s.ledger);
    const seconds = Math.round((tick - s.ledger) / TICK_RATE), took = KINDS.map(k => Math.round(s.spent[k] / TICK_RATE));
    const idle = Math.max(0, seconds - took.reduce((n, t) => n + t, 0)), stock = this.stock?.(c);
    this.line(c, "ledger", `seconds=${seconds} ${KINDS.map((k, i) => `${k}_s=${took[i]}`).join(" ")} idle_s=${idle} pieces=${s.pieces} pens=${s.passing} travel_s=${s.travel} route_wait_s=${s.waiting} stand_s=${s.standing}` + (stock ? " " + stock : ""));
    s.ledger = tick;
    s.pieces = s.passing = s.travel = s.waiting = s.standing = 0;
    for (const k of KINDS) s.spent[k] = 0;
  }

  milestone(c: Client, key: string): void {
    if (/^[a-z0-9:_-]{1,80}$/.test(key)) this.line(c, "milestone", "project=" + key);
  }

  voyage(c: Client, source: string, project: string, item: string, got: number, wanted: number, seconds: number, state: string): void {
    this.line(c, "voyage", `job=${source} project=${project} item=${item} amount=${got} wanted=${wanted} seconds=${Math.ceil(seconds)} state=${state}`);
    if (got) this.advance(c, project, "deliver", item, Math.min(got, wanted));
  }

  advance(c: Client, project: string, result: string, item: string | undefined, amount: number): void {
    const job = this.pilots.get(c)?.job;
    if (job) this.line(c, "advance", `job=${job} project=${project} result=${result} item=${item ?? "-"} amount=${amount}`);
  }

  private line(c: Client, event: string, fields: string): void {
    this.ctx.say?.(`Sir. EE pilot=${c.pid} event=${event} ${fields}`);
  }

  enter(c: Client): void {
    const { tick, ents } = this.ctx.world, bag = this.ctx.records.byPid.get(c.pid)?.inv;
    const current = this.pilots.get(c);
    if (!current) this.ctx.led?.headway.set(c, new Headway());
    const s = current ?? { began: tick, start: tick, job: "", starts: 0, done: 0, failed: 0,
      total: 0, longest: 0, muted: 0, sent: new Map<string, number>(),
      ledger: tick, searchWindow: tick, searchSeconds: 0, trail: [], stuck: 0, escapes: 0, permanent: 0, pieces: 0, passing: 0, travel: 0, waiting: 0, standing: 0, spent: { build: 0, works: 0, supply: 0, search: 0, upkeep: 0 } };
    this.pilots.set(c, { ...s, x: ents.x[c.ent]!, y: ents.y[c.ent]!, z: ents.z[c.ent]!,
      version: bag?.version ?? 0, hash: stackHash(bag), since: tick, next: tick + TICK_RATE, quiet: 0, report: STILL });
    this.byPid.set(c.pid, c);
  }

  private event(c: Client, s: Session, event: string, cause: string, more = ""): void {
    const { tick } = this.ctx.world, key = event + "/" + s.job + "/" + cause;
    if (tick < (s.sent.get(key) ?? 0)) {
      s.muted++;
      return;
    }
    s.sent.set(key, tick + 30 * TICK_RATE);
    this.line(c, event, `job=${s.job} cause=${cause} seconds=${Math.floor((tick - s.start) / TICK_RATE)}${more}`);
  }

  /** What stopped a job and where he stood: a thing he is short of by its id and the count, else a word of WHYS. */
  private stopped(c: Client, why: string): string {
    const { ents, reg } = this.ctx.world, short = /^(?:Looking for|I need|Gathering) (\d+) more (.+?)(?: in my pack or home box)?$/.exec(why);
    if (short && !this.names) {
      this.names = new Map();
      for (const [i, d] of reg.defs.entries()) if (d?.type === "item") this.names.set(d.label ?? d.id.slice(d.id.indexOf(":") + 1).replaceAll("_", " "), reg.ids[i]!);
    }
    const item = short && this.names!.get(short[2]!);
    return (item ? ` why=short item=${item} lack=${short[1]}` : ` why=${whyOf(why)}`) + (c.ent < 0 ? "" : ` x=${Math.round(ents.x[c.ent]!)} z=${Math.round(ents.z[c.ent]!)}`);
  }
  /** Items by what he calls them, for `stopped`. */
  private names?: Map<string, string>;

  diversion(c: Client, cause: "start" | "return" | "rest"): void {
    const s = this.pilots.get(c);
    if (s) this.event(c, s, "diversion", cause);
  }

  begin(c: Client, key: string): void {
    const s = this.pilots.get(c);
    if (!s) return;
    if (s.job) this.end(c, "", "paused");
    s.job = job(key);
    s.start = this.ctx.world.tick;
    delete s.found;
    s.starts++;
    this.event(c, s, "start", "auto");
  }

  end(c: Client, why = "", outcome: "complete" | "cooking" | "replan" | "paused" = "complete"): void {
    const s = this.pilots.get(c);
    if (!s?.job) return;
    if (why) s.failed++;
    else if (outcome === "complete") {
      s.done++;
      this.ctx.led?.headway.get(c)?.gain(this.ctx.world.tick);
    }
    this.event(c, s, why ? "failed" : "finish", why ? reason(why, "blocked") : outcome, why && this.stopped(c, why));
    this.book(s, this.ctx.world.tick, s.ledger);
    s.job = "";
  }

  /** A queued job resumes after a temporary diversion without a fresh planner decision. */
  resume(c: Client, key: string): void {
    const s = this.pilots.get(c);
    if (!s || s.job) return;
    s.job = job(key);
    s.start = this.ctx.world.tick;
    this.event(c, s, "resume", "auto");
  }

  leg(c: Client, why: string, leg: { from: number; to: number; item: number; count: number; x: number; z: number; tick: number }, retry: boolean): void {
    const { tick, ents } = this.ctx.world;
    const x = ents.x[c.ent]!, z = ents.z[c.ent]!;
    this.line(c, "transfer", `cause=${reason(why, "blocked")} from=${leg.from} to=${leg.to} item=${leg.item} count=${leg.count}` +
      ` x=${x.toFixed(1)} z=${z.toFixed(1)} target_x=${leg.x.toFixed(1)} target_z=${leg.z.toFixed(1)} distance=${Math.hypot(x-leg.x, z-leg.z).toFixed(1)}` +
      ` seconds=${Math.floor((tick-leg.tick)/TICK_RATE)} retry=${Number(retry)}`);
  }

  // A new assignment can still be stuck behind the very same wall.
  stalled(c: Client, tick: number): boolean {
    const s = this.pilots.get(c);
    // Time stood before the trip began is not a stall of the trip, nor is a trip not yet sampled.
    if (!s || !s.moving || tick - Math.max(s.since, s.redirect ?? 0, s.going ?? 0) < 8 * TICK_RATE) return false;
    s.redirect = tick;
    return true;
  }

  /** A long route can strand every assignment at the same point. Retrace part of the actual approach first. */
  backtrack(c: Client): { x: number; z: number } | undefined {
    const s = this.pilots.get(c);
    if (!s || s.stuck < 15 || s.escapes >= 8) return;
    const turn = s.escapes++;
    s.stuck = 0;
    const previous = turn < 3 && s.trail.find(p => Math.hypot(p.x - s.x, p.z - s.z) >= 5 + turn * 5);
    if (previous) return previous;
    // A reconnect can start with no trail. Probe a short leg in a fresh direction, using the normal walker.
    const angle = turn * 3 * Math.PI / 4;
    return { x: s.x + 6 * Math.cos(angle), z: s.z + 6 * Math.sin(angle) };
  }

  /** Limit speculative trips to five minutes per hour. Known resources stay eligible. */
  searchSpent(c: Client): boolean {
    const s = this.pilots.get(c);
    if (!s) return false;
    if (this.ctx.world.tick - s.searchWindow >= 3600 * TICK_RATE) {
      s.searchSeconds = 0;
      s.searchWindow = this.ctx.world.tick;
    }
    return s.searchSeconds >= 300;
  }

  /** Waking again is not progress. Count only this assignment and exclude travel, care and actual crafting. */
  idleWait(c: Client, tick: number): boolean {
    const s = this.pilots.get(c);
    return !!s?.job && s.restingSince !== undefined && tick - Math.max(s.start, s.restingSince, s.since) >= 45 * TICK_RATE;
  }

  still(c: Client): number {
    return this.pilots.get(c)?.total ?? 0;
  }

  sample(c: Client, tick: number, phase: "ready" | "trip" | "walk" | "job" | "care" | "craft", words: string): void {
    const s = this.pilots.get(c);
    if (!s || tick < s.next || c.ent < 0) return;
    s.next = tick + TICK_RATE;
    if (phase === "ready" && s.job) s.restingSince ??= tick;
    else delete s.restingSince;
    const moving = phase === "trip" || phase === "walk" || phase === "job";
    if (moving && !s.moving) s.going = tick;
    s.moving = moving;
    const { ents } = this.ctx.world, bag = this.ctx.records.byPid.get(c.pid)?.inv, version = bag?.version ?? 0;
    const hash = version === s.version ? s.hash : stackHash(bag);
    const x = ents.x[c.ent]!, y = ents.y[c.ent]!, z = ents.z[c.ent]!;
    const me = this.ctx.records.byPid.get(c.pid);
    if (me) visited(this.ctx.world, this.ctx.records, me, x, z);
    if (me && bag && kinds[s.job] === "supply" && (!s.found || hash !== s.hash)) {
      const w = this.ctx.world, held = new Map<number, number>();
      for (const k of ["silica_pearls", "chitin", "keratin", "oil", "crystal", "polymer", "ore", "electronics", "element"]) {
        const item = w.reg.index.get("core:" + k);
        if (!item) continue;
        const count = bag.total(item);
        held.set(item, count);
        const n = count - (s.found?.get(item) ?? count);
        if (n > 0 && s.job !== "relay" && s.job !== "deliver") {
          // Pickups remain visible in the ledger. Only a whole trip teaches a delivery rate.
          this.line(c, "yield", `job=${s.job} item=${k} amount=${n} region=${Math.floor(x / 512)},${Math.floor(z / 512)}`);
        }
      }
      s.found = held;
    }
    const headway = this.ctx.led?.headway.get(c);
    headway?.sample(tick, { x, y, z }, false);
    if (hash !== s.hash) headway?.gain(tick);
    s.version = version;
    const moved = (x - s.x) ** 2 + (y - s.y) ** 2 + (z - s.z) ** 2 >= 1;
    // These samples overlap the assignment budgets. A stationary craft isn't a route wait.
    if (s.job === "scout") s.searchSeconds++;
    if (moved) {
      s.stuck = s.escapes = 0;
      const prev = s.trail[0];
      if (!prev || Math.hypot(x - prev.x, z - prev.z) >= 4) {
        s.trail.unshift({ x, z });
        if (s.trail.length > 8) s.trail.pop();
      }
    } else if (moving && hash === s.hash) s.stuck++;
    if (s.job && moved) s.travel++;
    else if (s.job && (phase === "trip" || phase === "walk") && hash === s.hash) s.waiting++;
    if (s.job && !moved && /^(Making|Waiting to make) /.test(words)) s.standing++;
    this.account(c, s, tick);
    if (hash !== s.hash || moved) {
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

  /** His body was held at (x, z) and pushed off in the suit (server/led-burst.ts): told each time, as a place to look at. */
  pushed(c: Client, out: boolean, x: number, z: number): void {
    const s = this.pilots.get(c);
    if (s) this.line(c, "unstuck", `job=${s.job || "none"} cause=${out ? "out" : "held"} x=${Math.round(x)} z=${Math.round(z)}`);
  }

  stop(c: Client): void {
    const s = this.pilots.get(c);
    if (!s) return;
    this.end(c, "", "paused");
    this.line(c, "summary", `seconds=${Math.floor((this.ctx.world.tick - s.began) / TICK_RATE)} still_s=${s.total}` +
      ` longest_s=${s.longest} starts=${s.starts} done=${s.done} failed=${s.failed} suppressed=${s.muted}`);
    this.ctx.led?.headway.delete(c);
    this.pilots.delete(c);
    if (this.byPid.get(c.pid) === c) this.byPid.delete(c.pid);
  }
}
