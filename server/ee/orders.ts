import { collection, requestKind } from "./catalogue.ts";
import { TAMEABLE } from "./collect.ts";
// What a player asks of Sir. EE (planning/workstreams/sir-ee.md): the console's `ee` (server/commands/ee.ts) and CMD_EE,
// which his screen sends, call the same functions here. Each answers in words, and says whether it was done.

import { parseNumber } from "../../shared/console.ts";
import { find } from "../../shared/content/find.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { fitBytes, type BitReader } from "../../shared/net/codec.ts";
import { EE_DEFAULTS, EE_LABEL_BYTES, EE_PAD_PAGE, EE_PATROL_MAX, EE_JOB_NONE, EE_OP_ORDER, EE_ORDER_BYTES, EE_OP_CALL, EE_OP_DISMISS, EE_OP_STOP } from "../../shared/net/ee.ts";
import { CMD_EE, RESULT_DENIED, RESULT_INVALID, RESULT_OK, TEXT_NOTICE } from "../../shared/net/protocol.ts";
import { eeChart, eePlaces } from "../../shared/world/ee-places.ts";
import type { MapLandmark } from "../../shared/world/mapfile.ts";
import { destination } from "./destination.ts";
import type { Client, GameServer } from "../game.ts";
import { LED_REACH, LED_STATES, type Led } from "../led.ts";
import { PIN_REACH, lookPlace, type Pin, type Pins } from "../pins.ts";
import type { Records } from "../records.ts";
import type { ServerWorld } from "../world.ts";
import { playerOrders } from "./saved-work.ts";
import { resetDamagedPreferences } from "./memory.ts";
import { order } from "./guide.ts";
import { changedPolicy } from "./settings.ts";
import { EE, EE_PAD_MARKS, type Ee, type EeState } from "./ee.ts";
import type { Jobs } from "./jobs.ts";
import type { Plans } from "../plans.ts";
import { describe, type Assignment, type Work } from "./work.ts";
import { VAULT } from "./consolidate.ts";
import { tally } from "./lines.ts";

/** An order's answer: whether it was done, and the words for the one who asked. "" where he says it himself. */
export interface Said {
  readonly ok: boolean;
  readonly text: string;
}

const yes = (text: string): Said => ({ ok: true, text });
const no = (text: string): Said => ({ ok: false, text });

const NO_BODY = "Sir. EE cannot lead you: you have no living body";

export interface OrdersContext {
  readonly world: ServerWorld;
  readonly game: GameServer;
  readonly records: Records;
  readonly pins: Pins;
  readonly led: Led;
  readonly ee: Ee;
  readonly jobs: Jobs;
  readonly work: Work;
  readonly plans: Plans;
  readonly landmarks?: readonly MapLandmark[];
}

/** How long ago, in words: "40 seconds", "14 minutes", "2 hours". */
export function ago(ticks: number): string {
  const s = Math.max(0, Math.floor(ticks / TICK_RATE));
  const [n, unit] = s < 60 ? [s, "second"] : s < 3600 ? [Math.floor(s / 60), "minute"] : [Math.floor(s / 3600), "hour"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

export class Orders {
  private readonly ctx: OrdersContext;

  constructor(ctx: OrdersContext) {
    this.ctx = ctx;
    ctx.game.handle(CMD_EE, (c, r) => this.command(c, r));
  }

  /** CMD_EE: an order from his screen. One refused is told why as a notice. */
  private command(c: Client, r: BitReader): number {
    const op = r.bits(4);
    const order = op === EE_OP_ORDER ? r.string(EE_ORDER_BYTES) : "";
    if (r.overflow || op > EE_OP_ORDER) return RESULT_INVALID;
    const said = op === EE_OP_CALL ? this.call(c) : op === EE_OP_DISMISS ? this.dismiss(c)
      : op === EE_OP_STOP ? this.stop(c) : this.request(c, order, true);
    if (said.ok) return RESULT_OK;
    if (said.text !== "") this.ctx.game.sendText(c, TEXT_NOTICE, said.text);
    return RESULT_DENIED;
  }

  /** What he is doing for `c`, or what his last job did and why it ended. */
  status(c: Client): string {
    const { led, ee, world } = this.ctx, st = ee.state(c), s = led.state(c);
    const home = st?.anchored ? ` Home is at ${Math.round(st.homeX)}, ${Math.round(st.homeZ)}.` : st && st.home !== 0 ? ` His home box is at ${Math.round(st.homeX)}, ${Math.round(st.homeZ)}.` : "";
    if (st?.active) return ["Autopilot", st.doing || st.note, st.stage].filter(Boolean).join(" · ") + home;
    if (st?.queue.length && st.queue[0]!.mode !== "trip" && (st.queue[0]!.mode !== "gather" || st.queue[0]!.amount || st.queue[0]!.material === "all")) {
      return `${st.leading ? st.doing : st.note}. ${st.queue.map(describe).join(" → ")}.${home}`;
    }
    if (st?.note && !st.queue.length && !st.leading) return st.note + "." + home;
    if (st?.job) return `Sir. EE is ${lower(st.job.kind.doing)} for you: trip ${st.trips + 1}, ${st.stored.toLocaleString("en-US")} stored so far.${home}`;
    if (s) return `Sir. EE is leading you: ${LED_STATES[s.state]}${s.why !== "" ? `, ${s.why}` : ""}`;
    if (st && st.jobKind !== EE_JOB_NONE) return `Sir. EE stopped ${ago(world.tick - st.jobAt)} ago: ${st.jobWhy}. ${tally(st.trips, st.stored)}${home}`;
    return `Sir. EE is not leading you${home === "" ? "" : `.${home}`}`;
  }

  call(c: Client): Said {
    const ee = this.ctx.ee, was = ee.state(c)?.out === true, text = ee.call(c);
    return { ok: !was && ee.state(c)?.out === true, text };
  }

  dismiss(c: Client): Said {
    const text = this.ctx.ee.dismiss(c);
    return { ok: text === "", text };
  }

  stop(c: Client): Said {
    if (!this.ctx.led.has(c) && !this.ctx.ee.state(c)?.active) return no("Sir. EE is not leading you");
    this.ctx.ee.stop(c);
    return yes("Sir. EE has stopped");
  }

  /** `c`'s pin of this id: its team's, and shared or its own. */
  pin(c: Client, id: number): Pin | null {
    const me = this.ctx.records.byPid.get(c.pid), pin = me ? this.ctx.pins.find(me.team, id) : null;
    return pin && (pin.shared || pin.author === me!.pid) ? pin : null;
  }

  /** `c`'s pin of this label, whatever its case. */
  pinCalled(c: Client, label: string): Pin | null {
    const me = this.ctx.records.byPid.get(c.pid), low = label.toLowerCase();
    return (me && this.ctx.pins.of(me.team).find((p) => (p.shared || p.author === me.pid) && p.label.toLowerCase() === low)) ?? null;
  }

  /** The look `c` holds: while its body is led, the one its own input carries. */
  private look(c: Client): [yaw: number, pitch: number] {
    const k = c.newestInput & c.inputs.mask;
    return this.ctx.led.has(c) && c.inputs.has(c.newestInput) ? [c.inputs.yaw[k]!, c.inputs.pitch[k]!] : [c.heldYaw, c.heldPitch];
  }

  private pads(c: Client, st: EeState, words: string[]): Said {
    const { led, ee } = this.ctx;
    const all = [...led.pads(c)].sort((a, b) => Number(b.here) - Number(a.here) || Number(b.tribe) - Number(a.tribe) ||
      a.name.localeCompare(b.name) || a.pid - b.pid);
    let page = 0, message = "";
    if (words[0] === "pad") {
      const mark = words.at(-1);
      if (!["safe", "avoid", "clear"].includes(mark!) || words.length > 3) return no("Choose safe, avoid or clear");
      const row = words.length === 2 ? all.find(d => d.here) : all.find(d => d.pid === Number(words[1]) && st.listed?.get(d.pid) === d.team);
      if (!row) return no("Stand on an accessible pad or refresh the teleporter list");
      const marks = st.pads?.filter(d => d.pid !== row.pid) ?? [];
      if (mark !== "clear") {
        if (marks.length >= EE_PAD_MARKS) {
          // Only pads still in the directory can be cleared by hand.
          const owners = new Map(all.map(d => [d.pid, d.team]));
          const lost = marks.findIndex(d => owners.get(d.pid) !== d.team);
          if (lost < 0) return no("Clear an older teleporter mark first");
          marks.splice(lost, 1);
        }
        marks.push({ pid: row.pid, team: row.team, safe: mark === "safe" });
      }
      st.pads = marks;
      page = Math.floor(all.indexOf(row) / EE_PAD_PAGE);
      message = mark === "clear" ? "Teleporter mark cleared" : "Teleporter marked " + mark;
    } else if (words[1]) {
      if (!/^\d+$/.test(words[1])) return no("Choose a teleporter page");
      page = Math.max(0, Number(words[1]) - 1);
    }
    const pages = Math.max(1, Math.ceil(all.length / EE_PAD_PAGE));
    page = Math.min(page, pages - 1);
    const slice = all.slice(page * EE_PAD_PAGE, (page + 1) * EE_PAD_PAGE);
    st.listed = new Map(slice.map(d => [d.pid, d.team]));
    st.directory = { page, pages, rows: slice.map(d => {
      const mark = st.pads?.find(p => p.pid === d.pid && p.team === d.team);
      return { ...d, name: fitBytes(d.name || "Teleporter", EE_LABEL_BYTES), mark: !mark ? "unknown" : mark.safe ? "safe" : "avoid" };
    }) };
    ee.touch(c);
    return yes(message || st.directory.rows.map(d => d.name + " #" + d.pid + " · " + d.mark).join(" / ") || "No accessible teleporters");
  }

  /** Both the menu and typed requests use this small grammar. No request runs a console command. */
  request(c: Client, input: string, menu = false): Said {
    const { work, ee, led, jobs, records, plans, world } = this.ctx, { reg, ents } = world;
    const st = ee.state(c);
    const answer = (why: string, ok: string): Said => why ? no(why) : yes(ok);
    if (input.length > EE_ORDER_BYTES || /[\u0000-\u001f;]/.test(input)) return no("Use one short order at a time");
    const words = input.trim().toLowerCase().replace(/^(?:please |can you )/, "").replace(/[.?!]$/, "").split(/\s+/);
    const name = words.join(" ");
    if (!name || name === "status") return yes(this.status(c));
    if (name === "help") return yes("Try ee auto, ee gather all, ee gather 100 wood, ee store, ee sort, ee make 2 picks, ee build wood or ee home. Use ee then to queue, ee why to hear what he is at and what failed, ee dinos for the animals he tamed and wants, ee contacts, ee trust #1 or ee avoid #1, ee visitors pass or leave, ee bags or ee skip bag, ee stop to pause and ee resume to continue.");
    const failures = () => st?.failures?.map(f => f.key + " · " + f.why + " (" + ago(world.tick - f.tick) + " ago)").join(" / ") || "No recent failures";
    if (name === "failures") return yes(failures());
    // What he does now, and what he gave up lately.
    if (name === "why") return yes(this.status(c) + " Lately: " + failures());
    // The animals he has seen and would have, and those he has tamed.
    if (name === "dinos" || name === "collection") return yes(work.production.collector.list(st?.site));
    // The bags on the ground he leaves, and one his player does not want.
    if (name === "bags") return yes(work.production.bags.list(c));
    if (name === "skip bag" || name === "leave bag") {
      const what = work.production.bags.skip(c);
      return what ? yes(`I leave that bag: ${what}`) : no("No bag within 12 m");
    }
    if (name === "call") return this.call(c);
    if (name === "dismiss") return this.dismiss(c);
    if (name === "box") return this.box(c);
    if (name === "auto off") return st?.active ? this.stop(c) : yes("Autopilot is paused");
    if (name === "stop" || name === "pause") return this.stop(c);
    if (name === "resume" || name === "continue") return answer(work.restart(c, menu), "Sir. EE resumed work");
    if (name === "unstick" || name === "retry") {
      if (ee.care?.busy(c)) return no("Sir. EE is getting you to safety");
      if (!led.has(c)) return answer(work.restart(c), "Sir. EE is trying again");
      return led.unstick(c) || jobs.unstick(c) || work.retryNow(c) ? yes("Trying a different approach") : no("No safe detour right now");
    }
    if (name === "queue" || name === "list") {
      const queue = st && playerOrders(st);
      return yes(queue?.length ? queue.map((a, i) => `${i + 1}. ${describe(a)}`).join(" · ") : "No work queued");
    }
    if (name === "cancel" || name === "skip" || /^cancel [1-8]$/.test(name)) {
      const at = name === "cancel" ? -1 : name === "skip" ? 0 : Number(words[1]) - 1;
      return answer(work.cancel(c, at), at < 0 ? "Queue cleared" : "Order removed");
    }
    if (c.ent < 0) return no(NO_BODY);
    const rec = records.byPid.get(c.pid);
    if (!rec) return no(NO_BODY);
    if (name === "reset preferences") {
      if (!resetDamagedPreferences(rec)) return no("No damaged preferences to reset");
      records.dirty.add(rec.pid);
      ee.touch(c);
      return yes("Restore protected items and avoided places before starting autopilot");
    }
    if (words[0] === "fetch" || /^collection [1-9]\d{0,2}$/.test(name)) {
      if (words[0] === "fetch" && !requestKind(world, rec, [...TAMEABLE.keys()], words.slice(1).join("_")))
        return no("Choose a kind on the collection page");
      const at = words[0] === "collection" ? Number(words[1]) - 1 : undefined;
      const book = collection(world, rec, rec.own(EE).site, [...TAMEABLE.keys()], at);
      ee.touch(c);
      return yes(at !== undefined ? "Collection page " + ((book?.page ?? 0) + 1) :
        book?.wish ? "Looking for " + book.wish.split(":").pop()!.replaceAll("_", " ") : "Collection priority cleared");
    }
    if (name === "contacts" || ["trust", "neutral"].includes(words[0]!) ||
        words[0] === "avoid" && !["here", "at"].includes(words[1]!)) {
      const text = work.mind.danger.people.order(c, rec, words[0]!, words.slice(1).join(" "));
      return text.startsWith("Choose ") || text === "Contact list full" ? no(text) : yes(text);
    }
    if (words[0] === "pads" || words[0] === "pad") return this.pads(c, rec.own(EE), words);
    const interior = words[0] === "interior";
    if ((name === "packup preview" || name === "interior preview") && menu) {
      work.outings.preview(c, rec.own(EE), interior);
      return yes("Review the pieces");
    }
    if (menu && /^(packup|interior) confirm [1-9]\d*$/.test(name)) {
      return answer(work.depart(c, work.outings.pack(c, rec.own(EE), Number(words[2]), interior)), interior ? "Clearing the interior" : "Packing the base");
    }
    if (name === "hunt drops" || name === "check cars" || name === "collect cars") {
      const mode = name === "hunt drops" ? "drops" : name === "check cars" ? "cars" : "garage";
      return answer(work.depart(c, work.trips.plan(c, rec.own(EE), mode)), "Starting the outing");
    }
    if (words[0] === "patrol") {
      const ids = words.slice(1).map(id => /^#?[1-9]\d*$/.test(id) ? Number(id.replace("#", "")) : 0);
      if (ids.length < 2 || ids.length > EE_PATROL_MAX || ids.includes(0) || new Set(ids).size !== ids.length) {
        return no("Choose 2 to 12 different pins");
      }
      return answer(work.depart(c, work.outings.patrol(c, ids, id => this.pin(c, id))), "Patrolling");
    }
    if (name === "auto" || name === "auto on") return answer(work.automatic(c), "Autopilot started");
    if (name === "auto home") {
      const state = rec.own(EE), old = state.policy, active = state.active;
      state.policy = { ...(old ?? EE_DEFAULTS), build: true, stock: true };
      const why = work.automatic(c);
      if (why) {
        state.policy = old;
        return no(why);
      }
      for (const key of ["wood", "storage", "empty"]) work.pilot.retry(state, key);
      if (active) work.reconsider(c);
      ee.touch(c);
      return yes("Building and storage on");
    }
    if (words[0] === "auto") {
      const state = rec.own(EE);
      const policy = words.length === 3 && changedPolicy(state, words[1]!, words[2]!);
      if (!policy) return no("Choose a valid autopilot setting");
      if (policy.build && !state.policy?.build) work.pilot.retry(state, "wood");
      if (policy.stock && !state.policy?.stock) {
        work.pilot.retry(state, "storage");
        work.pilot.retry(state, "empty");
      }
      state.policy = policy;
      if (state.proposal?.order.auto) delete state.proposal;
      ee.touch(c);
      if (state.active) work.reconsider(c);
      return yes("Autopilot updated");
    }
    if (name === "approve") return answer(work.approve(c), "Order approved");
    if (name === "home here" || name === "set home") {
      const state = rec.own(EE);
      if (state.queue.some(a => a.house) || state.paused?.house || state.active) return no("Finish or cancel the house before moving home");
      state.home = 0;
      state.anchored = true;
      state.homeX = ents.x[c.ent]!;
      state.homeZ = ents.z[c.ent]!;
      state.boxes = [];
      delete state.site;
      ee.touch(c);
      return yes(`Home set at ${Math.round(state.homeX)}, ${Math.round(state.homeZ)}`);
    }
    if (words[0] === "engram" || words[0] === "engrams") {
      const policy = words[1];
      if (policy !== "ask" && policy !== "auto" && policy !== "never" && policy !== "default") return no("Choose ee engram default, ask, auto or never");
      const state = rec.own(EE);
      state.engram = policy === "default" ? undefined : policy;
      work.revoke(c);
      if (state.active) {
        work.pilot.clearApprovals(state);
        work.reconsider(c);
      }
      return yes("Engram spending set to " + policy);
    }
    if (name === "wipe") return no("This resets learned engrams and spent stats. Stop first, then use ee wipe confirm.");
    if (name === "wipe confirm") {
      if (led.has(c)) return no("Stop Sir. EE before resetting points");
      const why = work.production.learning.wipe(rec);
      if (!why) work.revoke(c);
      return answer(why, "Your engrams and stats have been reset");
    }
    if (name === "carrier off") {
      if (st) st.carrier = 0;
      ee.touch(c);
      return yes("Released the assigned carrier");
    }
    if (name === "carrier") {
      const [yaw, pitch] = this.look(c), target = jobs.setCarrier(c, yaw, pitch);
      return typeof target === "string" ? no(target) : yes(`Assigned ${target.name || "carrier"} for storage`);
    }
    const add = words[0] === "queue" || words[0] === "then";
    if (add) words.shift();
    const limit = words[0] === "approve" && /^\d+$/.test(words[1] ?? "") ? Number(words.splice(0, 2)[1]) : 0;
    let verb = words.shift();
    if (verb === "fly") verb = "go";
    const short = verb && jobs.kind(verb);
    if (short) {
      if (words.length && !/^\d+$/.test(words[0]!) && !["here", "home", "at"].includes(words[0]!)) words.unshift("at");
      words.unshift(short.name);
      verb = "gather";
    }
    const home = st && (st.home || st.anchored) ? { x: st.homeX, z: st.homeZ } : undefined;
    let x = ents.x[c.ent]!, z = ents.z[c.ent]!;
    const pinAt = (label: string) => /^#\d+$/.test(label) ? this.pin(c, Number(label.slice(1))) : this.pinCalled(c, label);
    const at = words.indexOf("at");
    if (at !== -1 && verb !== "go" && verb !== "walk") {
      const place = words.splice(at).slice(1).join(" ");
      const pin = pinAt(place);
      if (!pin) return no(place.startsWith("#") ? "you have no such pin" : `you have no pin called "${place}"`);
      x = pin.x;
      z = pin.z;
    }
    if (["view", "visitors", "first", "normal", "pause", "protect", "release"].includes(verb!) ||
      ["settle", "explore", "avoid", "allow"].includes(verb!) && (at !== -1 || words[0] === "here") || name === "cancel survey") {
      const item = verb === "protect" || verb === "release" ? this.item(words.join(" ")) : 0;
      const command = at !== -1 ? verb + " here" : name;
      if (!order(rec, world.mapHash, command, { x, z }, item ? reg.ids[item] : undefined))
        return no("Choose a listed project, a valid item or a place with room in your list");
      rec.own(EE);
      ee.touch(c);
      return yes("Autopilot preference saved");
    }
    const submit = (a: Assignment, spoken?: string): Said => {
      if (menu) a.menu = true;
      const queued = add && !!st?.queue.length && !st.queue[0]?.failed;
      const why = work.submit(c, a, add, limit, spoken, a.plan ? plans.byId.get(a.plan) : undefined);
      if (why) return no(why);
      if (queued) return yes("Queued " + describe(a));
      const hint = "; a movement key or Space takes over";
      if (a.mode === "trip" && !a.landmark) {
        const where = a.label === "where you pointed" ? "where you look" : a.label;
        return yes(`Sir. EE is ${led.transport(c)} you to ${where}${hint}`);
      }
      if (a.mode === "gather" && !a.amount && a.material !== "all") {
        return yes(`Sir. EE is ${lower(jobs.kind(a.material!)!.doing)} for you ${at === -1 ? "here" : "at the pin"}${hint}`);
      }
      return yes("Starting " + describe(a));
    };
    if (verb === "go" || verb === "walk" || verb === "home") {
      if (verb === "home" && words.length) return no("Choose ee home or ee home here");
      if (words[0] === "to" && words.length > 1 && !this.pinCalled(c, words.join(" "))) words.shift();
      const label = words.join(" "), fly = verb !== "walk";
      const trip = (x: number, z: number, label: string, y?: number, reach = LED_REACH, spoken?: string) =>
        submit({ mode: "trip", x, z, label, y, reach, fly }, spoken);
      if (words.length === 2) {
        const tx = parseNumber(words[0]!), tz = parseNumber(words[1]!), hf = world.hf;
        if (!Number.isNaN(tx) && !Number.isNaN(tz)) {
          if (!(tx >= 0 && tx <= hf.sizeX && tz >= 0 && tz <= hf.sizeZ)) return no(`the map is ${hf.sizeX} by ${hf.sizeZ} metres`);
          return trip(tx, tz, `${Math.round(tx)}, ${Math.round(tz)}`);
        }
      }
      if (label === "look") {
        const to = { x: 0, y: 0, z: 0 }, [yaw, pitch] = this.look(c);
        if (!lookPlace(world, c.ent, PIN_REACH, to, yaw, pitch)) return no(`look at somewhere within ${PIN_REACH} m`);
        return trip(to.x, to.z, "where you pointed", to.y);
      }
      if (verb === "home" || label === "home") {
        if (!home || !st) return no("Sir. EE has no home yet. Say ee home here or make a delivery");
        const box = st.home && jobs.stores.box(c, st.home);
        return box && !st.anchored ? trip(box.x, box.z, "your home box", box.y - reg.halfY[box.kind]!) : trip(home.x, home.z, "home");
      }
      if (!label) return no("Choose a pin, landmark, coordinates, home or look");
      const pin = label.startsWith("@") ? null : pinAt(label);
      if (pin) return trip(pin.x, pin.z, pin.label || `${Math.round(pin.x)}, ${Math.round(pin.z)}`, undefined,
        Math.max(pin.radius, LED_REACH), pin.shared && pin.label ? pin.label : "your pin");
      if (label.startsWith("#")) return no("you have no such pin");
      const places = eePlaces({ tideEyes: world.tideEyes, orbs: world.orbs, landmarks: this.ctx.landmarks });
      places.push(...eeChart(world, world.spawns));
      const site = places.find(p => p.key === label || p.label.toLowerCase() === label);
      if (!site) return no(label.startsWith("@") || label.endsWith("obelisk") ? "No such landmark on this map" : `you have no pin called "${label}"`);
      const route = destination(world, c, site, fly);
      return route ? submit(route) : no("No safe approach to " + site.label);
    }
    if (verb === "build" && ["storage", "box"].includes(words.join(" "))) {
      return submit({ mode: "storage", label: "Build a storage box", x, z, y: at < 0 ? ents.y[c.ent]! : undefined });
    }
    if (verb === "settle" || verb === "build" && ["wood", "stone", "metal", "auto"].includes(words[0]!)) {
      const tier = words.join(" ") === "auto" ? "metal" : words.join(" ") || "wood";
      if (tier !== "wood" && tier !== "stone" && tier !== "metal") return no("Choose wood, stone or metal");
      return submit({ mode: "settle", tier, label: "Build a 2×2 " + tier + " home", x, z });
    }
    if (verb === "build") {
      const plan = plans.byId.get(Number(words.join(" ")));
      if (!plan || !plan.left || !world.trust.sameTribe(rec.team, plan.team)) return no("Choose an active plan your tribe placed with the hammer");
      return submit({ mode: "build", plan: plan.id, label: "Build plan " + plan.id, amount: plan.left, x, z });
    }
    if (verb === "repair" && !words.length) {
      return submit({ mode: "repair", label: home ? "Repair near home" : "Repair nearby", ...(home ?? { x, z }) });
    }
    if (verb === "add" && words.join(" ") === "storage") {
      return submit({ mode: "storage", label: "Add storage", x, z, y: at < 0 ? ents.y[c.ent]! : undefined });
    }
    if ((verb === "sort" || verb === "organize") && !words.length) {
      return submit({ mode: "sort", label: "Sort the boxes", ...(home ?? { x, z }) });
    }
    if (verb === "consolidate" && !words.length) {
      if (!home || !st?.site) return no("Set a home with a vault first");
      return submit({ mode: "sort", material: VAULT, label: "Move the chests into the vault", ...home });
    }
    if ((verb === "store" || verb === "unload") && (!words.length || words.join(" ") === "all" || words.join(" ") === "carrier")) {
      const carrier = words[0] === "carrier" ? st?.carrier : undefined;
      if (words[0] === "carrier" && !carrier) return no("Assign a carrier first");
      return submit({ mode: "empty", label: carrier ? "Empty carrier" : "Empty pack", carrier, x, z });
    }
    const mode = verb === "craft" || verb === "cook" ? "make" : verb === "chop" || verb === "harvest" || verb === "collect" || verb === "get" ? "gather"
      : verb === "maintain" ? "keep" : verb === "store" || verb === "unload" ? "haul" : verb;
    if (mode !== "make" && mode !== "pack" && mode !== "gather" && mode !== "clear" && mode !== "stock" && mode !== "keep" && mode !== "haul") {
      return no("Try ee gather 50 wood, ee make 2 picks, ee keep 100 stone or ee queue");
    }
    if (words[0] === "me") words.shift();
    if (mode === "gather" && at < 0) {
      const area = words.at(-1);
      if (area === "here" || area === "home") words.pop();
      if (area === "home" && !home) return no("Set home with ee home here first");
      if (home && (area === "home" || area !== "here" && Math.hypot(x - home.x, z - home.z) <= 30)) ({ x, z } = home);
    }
    const quantity = /^\d+$/.test(words[0] ?? "") ? words.shift() : /^\d+$/.test(words.at(-1) ?? "") ? words.pop() : undefined;
    const asked = words.join(" ").replace(/^all resources$/, "all");
    const material = jobs.kind(asked === "berry" ? "berries" : asked === "fibre" ? "fiber" : asked === "ore" ? "metal" : asked);
    if (material?.name === "all" && mode !== "gather") return no("Choose gather all or a single material");
    const item = material ? jobs.material(material.id) : this.item(asked);
    if (mode === "pack" && (!quantity || !material)) return no("Try ee pack 10 berries");
    if (mode === "gather" || mode === "clear") {
      if (!material) return no("Gather wood, thatch, stone, flint, fiber, berries or metal");
      if (mode === "clear" && quantity) return no("Use gather for a fixed amount");
      const amount = quantity === undefined ? undefined : Number(quantity);
      if (amount !== undefined && !(amount >= 1 && amount <= 10000)) return no("Choose a quantity from 1 to 10,000");
      return submit({ mode, label: (mode === "clear" ? "Clear " : "Gather ") + material.name, material: material.name, x, z, amount });
    }
    if (!item) return no("Name one item or use its full item ID");
    const def = reg.defs[item];
    if (def?.type !== "item") return no("That item is unavailable");
    if (mode === "make" && !def.craft && !reg.cooksInto.includes(item)) return no("That item has no recipe");
    if (verb === "unload") {
      if (!st?.carrier || !material) return no("Assign a carrier and choose a raw material");
      if (!quantity) return no("Choose an amount to unload from the carrier");
    }
    const amount = quantity === undefined ? mode === "haul" ? this.ctx.work.bag(c, item) : 1 : Number(quantity);
    if (mode === "haul" && verb !== "unload" && !add && work.bag(c, item) < (amount || 1)) return no("Your pack does not hold that much " + asked);
    if (!(amount >= 1 && amount <= 10000)) return no("Choose a quantity from 1 to 10,000 that you can supply");
    const title = material?.name ?? def.label ?? reg.ids[item]!.split(":").at(-1)!.replaceAll("_", " ");
    const label = (verb === "unload" ? "Unload" : mode[0]!.toUpperCase() + mode.slice(1)) + " " + title;
    const carrier = verb === "unload" ? st!.carrier : undefined;
    return submit({ mode, label, x, z, carrier, material: material?.name, item: reg.ids[item]!, amount });
  }

  private item(asked: string): number {
    const reg = this.ctx.world.reg;
    for (const word of [asked, asked.replace(/(?:es|s)$/, ""), asked.replace(/s$/, "")]) {
      const found = find(reg, word.replaceAll(" ", "_"), "item");
      if (found.kinds.length === 1) return found.kinds[0]!;
      let match = 0;
      for (let k = 1; k < reg.defs.length; k++) {
        const def = reg.defs[k];
        if (!(def?.type === "item" || def?.type === "engram") || def.label?.toLowerCase() !== word) continue;
        const item = def.type === "engram" ? reg.index.get(def.item) ?? 0 : k;
        if (match && item !== match) return 0;
        match = item;
      }
      if (match) return match;
    }
    return 0;
  }

  /** The storage box `c` looks at becomes its home box. */
  box(c: Client): Said {
    const [yaw, pitch] = this.look(c), box = this.ctx.jobs.setHome(c, yaw, pitch);
    if (typeof box === "string") return no(box);
    const st = this.ctx.ee.state(c);
    if (st?.site && !st.boxes.includes(box.pid)) {
      if (st.queue.some(a => a.house)) {
        st.site.boxes = st.boxes = [box.pid];
      } else {
        delete st.site;
        st.boxes = [];
      }
    }
    return yes(`Sir. EE will store what he gathers in this ${box.name || "box"}, at ${Math.round(box.x)}, ${Math.round(box.z)}`);
  }

}

/** Words as they stand inside a sentence. */
function lower(words: string): string {
  return words.charAt(0).toLowerCase() + words.slice(1);
}
