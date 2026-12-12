// What a player asks of Sir. EE (planning/workstreams/sir-ee.md): the console's `ee` (server/commands/ee.ts) and CMD_EE,
// which his screen sends, call the same functions here. Each answers in words, and says whether it was done.

import { find } from "../../shared/content/find.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import type { BitReader } from "../../shared/net/codec.ts";
import { EE_JOB_NONE, EE_OP_ORDER, EE_ORDER_BYTES, EE_OP_CALL, EE_OP_DISMISS, EE_OP_GO_HOME, EE_OP_GO_LOOK, EE_OP_GO_PIN, EE_OP_STOP, EE_OP_WOOD, EE_OP_WOOD_PIN } from "../../shared/net/ee.ts";
import { CMD_EE, RESULT_DENIED, RESULT_INVALID, RESULT_OK, TEXT_NOTICE } from "../../shared/net/protocol.ts";
import { eeChart, eePlaces } from "../../shared/world/ee-places.ts";
import type { MapLandmark } from "../../shared/world/mapfile.ts";
import { destination } from "./destination.ts";
import type { Client, GameServer } from "../game.ts";
import { LED_REACH, LED_STATES, type Led } from "../led.ts";
import { PIN_REACH, lookPlace, type Pin, type Pins } from "../pins.ts";
import type { Records } from "../records.ts";
import type { ServerWorld } from "../world.ts";
import type { Ee } from "./ee.ts";
import { JOB_KINDS, type JobKind, type Jobs } from "./jobs.ts";
import type { Plans } from "../plans.ts";
import { describe, type Assignment, type Work } from "./work.ts";
import { tally } from "./lines.ts";

/** An order's answer: whether it was done, and the words for the one who asked. "" where he says it himself. */
export interface Said {
  readonly ok: boolean;
  readonly text: string;
}

const yes = (text: string): Said => ({ ok: true, text });
const no = (text: string): Said => ({ ok: false, text });

export const QUEUE_WARNING = "Your queue is unchanged. Use ee queue to add an order or ee replace to start over.";
const NO_BODY = "this needs a body; you have none right now";
/** Why a job is over when its player sent him somewhere. */
const SENT_OFF = "you sent him elsewhere";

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
    const walk = (op === EE_OP_GO_LOOK || op === EE_OP_GO_PIN || op === EE_OP_GO_HOME) && r.bool();
    const pin = op === EE_OP_GO_PIN || op === EE_OP_WOOD_PIN ? r.varint() : 0;
    const order = op === EE_OP_ORDER ? r.string(EE_ORDER_BYTES) : "";
    if (r.overflow || op > EE_OP_ORDER) return RESULT_INVALID;
    const said =
      op === EE_OP_ORDER ? this.request(c, order, true) : op === EE_OP_CALL ? this.call(c) : op === EE_OP_DISMISS ? this.dismiss(c) : op === EE_OP_STOP ? this.stop(c) : op === EE_OP_GO_LOOK ? this.goLook(c, walk) :
      op === EE_OP_GO_PIN ? this.goPin(c, this.pin(c, pin), walk) : op === EE_OP_GO_HOME ? this.goHome(c, walk) : op === EE_OP_WOOD ? this.work(c, JOB_KINDS[0]!) :
      op === EE_OP_WOOD_PIN ? this.work(c, JOB_KINDS[0]!, this.pin(c, pin)) : this.box(c);
    if (said.ok) return RESULT_OK;
    if (said.text !== "") this.ctx.game.sendText(c, TEXT_NOTICE, said.text);
    return RESULT_DENIED;
  }

  /** What he is doing for `c`, or what his last job did and why it ended. */
  status(c: Client): string {
    const { led, ee, world } = this.ctx, st = ee.state(c), s = led.state(c);
    const home = st && st.home !== 0 ? ` His home box is at ${Math.round(st.homeX)}, ${Math.round(st.homeZ)}.` : "";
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
    if (!this.ctx.led.has(c)) return no("Sir. EE is not leading you");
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

  goLook(c: Client, walk: boolean): Said {
    if (c.ent < 0) return no(NO_BODY);
    const to = { x: 0, y: 0, z: 0 }, [yaw, pitch] = this.look(c);
    if (!lookPlace(this.ctx.world, c.ent, PIN_REACH, to, yaw, pitch)) return no(`look at somewhere within ${PIN_REACH} m`);
    return this.trip(c, to.x, to.y, to.z, LED_REACH, walk, "where you look", "where you pointed");
  }

  goPin(c: Client, pin: Pin | null, walk: boolean): Said {
    if (!pin) return no("you have no such pin");
    const label = pin.label || `${Math.round(pin.x)}, ${Math.round(pin.z)}`;
    return this.trip(c, pin.x, NaN, pin.z, Math.max(LED_REACH, pin.radius), walk, label, label, pin.shared && pin.label ? pin.label : "your pin");
  }

  /** To a place by the map's metres. */
  goPlace(c: Client, x: number, z: number, walk: boolean): Said {
    const hf = this.ctx.world.hf;
    if (!(x >= 0 && x <= hf.sizeX && z >= 0 && z <= hf.sizeZ)) return no(`the map is ${hf.sizeX} by ${hf.sizeZ} metres`);
    return this.trip(c, x, NaN, z, LED_REACH, walk, `${Math.round(x)}, ${Math.round(z)}`);
  }

  /** To the home box: a trip, not a job. */
  goHome(c: Client, walk: boolean): Said {
    const st = this.ctx.ee.state(c);
    if (!st || st.home === 0) return no("Sir. EE has no home box: look at a storage box of yours and say ee box");
    const box = this.ctx.jobs.home(c, st);
    if (typeof box === "string") return no(`Sir. EE cannot take you home: ${box}`);
    return this.trip(c, box.x, box.y - this.ctx.world.reg.halfY[box.kind]!, box.z, LED_REACH, walk, "your home box");
  }

  /** A job of `kind` where `c` stands, or at a pin of its own. */
  work(c: Client, kind: JobKind, pin?: Pin | null): Said {
    if (c.ent < 0) return no(NO_BODY);
    if (pin === null) return no("you have no such pin");
    const ents = this.ctx.world.ents, x = pin ? pin.x : ents.x[c.ent]!, z = pin ? pin.z : ents.z[c.ent]!;
    const refused = this.ctx.jobs.begin(c, kind, x, z);
    const a: Assignment = { mode: "gather", started: true, label: kind.doing, material: kind.name, x, z };
    if (refused && !this.ctx.work.bootstrap(c, a, kind, refused)) return no(refused);
    if (!refused) this.ctx.work.track(c, a);
    const where = pin ? `at ${pin.label || "your pin"}` : "here";
    return yes(`Sir. EE is ${lower(kind.doing)} for you ${where}; a movement key or Space takes over`);
  }

  /** Both the menu and typed requests use this small grammar. No request runs a console command. */
  request(c: Client, input: string, confirmed = false): Said {
    const { work, ee, led, jobs, records, plans, world } = this.ctx, { reg, ents } = world;
    const st = ee.state(c);
    const answer = (why: string, ok: string): Said => why ? no(why) : yes(ok);
    if (input.length > EE_ORDER_BYTES || /[\u0000-\u001f;]/.test(input)) return no("Use one short order at a time");
    const words = input.trim().toLowerCase().replace(/^(?:please |can you )/, "").replace(/[.?!]$/, "").split(/\s+/);
    const name = words.join(" ");
    if (name === "stop" || name === "pause") return this.stop(c);
    if (name === "resume" || name === "continue") return answer(work.restart(c), "Sir. EE resumed work");
    if (name === "unstick" || name === "retry") {
      if (ee.care?.busy(c)) return no("Sir. EE is getting you to safety");
      if (!led.has(c)) return answer(work.restart(c), "Sir. EE is trying again");
      return led.unstick(c) || jobs.unstick(c) || work.retryNow(c) ? yes("Trying a different approach") : no("No safe detour right now");
    }
    if (name === "queue" || name === "list") {
      return yes(st?.queue.length ? st.queue.map((a, i) => `${i + 1}. ${describe(a)}`).join(" · ") : "No work queued");
    }
    if (name === "cancel" || name === "skip" || /^cancel [1-8]$/.test(name)) {
      const at = name === "cancel" ? -1 : name === "skip" ? 0 : Number(words[1]) - 1;
      return answer(work.cancel(c, at), at < 0 ? "Queue cleared" : "Order removed");
    }
    if (c.ent < 0) return no(NO_BODY);
    const rec = records.byPid.get(c.pid);
    if (!rec) return no(NO_BODY);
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
    const replace = words[0] === "replace";
    if (add || replace) words.shift();
    if (!add && !replace && !confirmed && st?.queue.length) return no(QUEUE_WARNING);
    const action = words.shift(), verb = action === "fly" ? "go" : action;
    let x = ents.x[c.ent]!, z = ents.z[c.ent]!;
    const at = words.indexOf("at");
    if (at !== -1 && verb !== "go" && verb !== "walk") {
      const place = words.splice(at).slice(1).join(" ");
      const pin = /^#\d+$/.test(place) ? this.pin(c, Number(place.slice(1))) : this.pinCalled(c, place);
      if (!pin) return no("You have no such pin");
      x = pin.x;
      z = pin.z;
    }
    const submit = (a: Assignment) => answer(work.order(c, a, add), (add && st?.queue.length ? "Queued " : "Starting ") + describe(a));
    if (replace && verb === "home" && !words.length) return this.goHome(c, false);
    const repeat = replace && verb && verb !== "all" && jobs.kind(verb);
    if (repeat) return this.work(c, repeat, words.length ? this.pinCalled(c, words.join(" ")) : undefined);
    if (verb === "go" || verb === "walk") {
      if (replace && words.length === 2 && words.every(w => Number.isFinite(Number(w)))) return this.goPlace(c, Number(words[0]), Number(words[1]), verb === "walk");
      if (replace && words.join(" ") === "look") return this.goLook(c, verb === "walk");
      if (words[0] === "to" && words.length > 1 && !this.pinCalled(c, words.join(" "))) words.shift();
      const label = words.join(" "), fly = verb === "go";
      const pin = label.startsWith("@") ? null : this.pinCalled(c, label);
      if (pin) return submit({ mode: "trip", x: pin.x, z: pin.z, reach: Math.max(pin.radius, LED_REACH), fly, label: pin.label || "Your pin" });
      const places = eePlaces({ tideEyes: world.tideEyes, orbs: world.orbs, landmarks: this.ctx.landmarks });
      places.push(...eeChart(world, world.spawns));
      const site = places.find(p => p.key === label || p.label.toLowerCase() === label);
      if (!site) return no(label.startsWith("@") || label.endsWith("obelisk") ? "No such landmark on this map" : `you have no pin called "${label}"`);
      const trip = destination(world, c, site, fly);
      return trip ? submit(trip) : no("No safe approach to " + site.label);
    }
    if (verb === "settle" || verb === "build" && (words[0] === "wood" || words[0] === "stone")) {
      const tier = words.join(" ") || "wood";
      if (tier !== "wood" && tier !== "stone") return no("Choose ee settle wood or ee settle stone");
      return submit({ mode: "settle", tier, label: "Build a 2×2 " + tier + " home", x, z });
    }
    if (verb === "build") {
      const plan = plans.byId.get(Number(words.join(" ")));
      if (!plan || !plan.left || !world.trust.sameTribe(rec.team, plan.team)) return no("Choose an active plan your tribe placed with the hammer");
      return submit({ mode: "build", plan: plan.id, label: "Build plan " + plan.id, amount: plan.left, x, z });
    }
    if (verb === "repair" && !words.length) {
      return submit({ mode: "repair", label: st?.home ? "Repair near home" : "Repair nearby", x: st?.home ? st.homeX : x, z: st?.home ? st.homeZ : z });
    }
    const mode = verb === "craft" || verb === "cook" ? "make" : verb === "harvest" || verb === "collect" || verb === "get" ? "gather"
      : verb === "maintain" ? "keep" : verb === "store" || verb === "unload" ? "haul" : verb;
    if (mode !== "make" && mode !== "pack" && mode !== "gather" && mode !== "clear" && mode !== "stock" && mode !== "keep" && mode !== "haul") {
      return no("Try ee gather 50 wood, ee make 2 picks, ee keep 100 stone or ee queue");
    }
    if (words[0] === "me") words.shift();
    if (mode === "gather" && words[0] === "all") {
      const area = words.slice(words[1] === "resources" ? 2 : 1).join(" ");
      if (area && (at !== -1 || area !== "home" && area !== "here")) return no("Choose gather all home, here or at a pin");
      const home = at === -1 && area !== "here" && (area === "home" || !!st?.home);
      if (home && !st?.home) return no("Set your home box first or choose gather all here");
      return submit({ mode: "gather", material: "all", label: home ? "Gather all near home" : "Gather all",
        x: home ? st!.homeX : x, z: home ? st!.homeZ : z });
    }
    const quantity = /^\d+$/.test(words[0] ?? "") ? words.shift() : /^\d+$/.test(words.at(-1) ?? "") ? words.pop() : undefined;
    const asked = words.join(" ");
    const material = jobs.kind(asked === "berry" ? "berries" : asked === "fibre" ? "fiber" : asked === "ore" ? "metal" : asked);
    if (material?.name === "all") return no("Use gather all without a quantity");
    const item = material ? jobs.material(material.id) : this.item(asked);
    if (mode === "pack" && (!quantity || !material)) return no("Try ee pack 10 berries");
    if (mode === "gather" || mode === "clear") {
      if (!material) return no("Gather wood, thatch, stone, flint, fiber, berries or metal");
      if (mode === "clear" && quantity) return no("Use gather for a fixed amount");
      if (!quantity) return submit({ mode: "clear", label: "Clear " + material.name, material: material.name, x, z });
    }
    if (!item) return no("Name one item or use its full item ID");
    const def = reg.defs[item];
    if (def?.type !== "item") return no("That item is unavailable");
    if (mode === "make" && !def.craft && !reg.cooksInto.includes(item)) return no("That item has no recipe");
    if ((mode === "stock" || mode === "keep" || mode === "haul") && !st?.home) return no("Set your home box first");
    if (verb === "unload") {
      if (!st?.carrier || !material) return no("Assign a carrier and choose a raw material");
      if (!quantity) return no("Choose an amount to unload from the carrier");
    }
    const amount = quantity === undefined ? mode === "haul" ? this.ctx.work.bag(c, item) : 1 : Number(quantity);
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

  /** The nearby players hear the spoken destination. The full name stays on the owner's page. */
  private trip(c: Client, x: number, y: number, z: number, reach: number, walk: boolean, where: string, chip = where, spoken = chip): Said {
    const { led, ee, jobs } = this.ctx;
    jobs.drop(c, SENT_OFF);
    const refused = led.take(c) || led.go(c, x, y, z, { run: true, reach, fly: !walk });
    if (refused !== "") {
      led.release(c, refused);
      return no(`Sir. EE cannot lead you: ${refused}`);
    }
    ee.leads(c, chip, spoken);
    this.ctx.work.track(c, { mode: "trip", label: chip, x, y, z, reach, fly: !walk });
    return yes(`Sir. EE is ${led.flying(c) ? "flying" : "walking"} you to ${where}; a movement key or Space takes over`);
  }
}

/** Words as they stand inside a sentence. */
function lower(words: string): string {
  return words.charAt(0).toLowerCase() + words.slice(1);
}
