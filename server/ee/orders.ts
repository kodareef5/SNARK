// What a player asks of Sir. EE (planning/workstreams/sir-ee.md): the console's `ee` (server/commands/ee.ts) and CMD_EE,
// which his screen sends, call the same functions here. Each answers in words, and says whether it was done.

import { TICK_RATE } from "../../shared/coords.ts";
import type { BitReader } from "../../shared/net/codec.ts";
import { EE_JOB_NONE, EE_OP_BOX, EE_OP_CALL, EE_OP_DISMISS, EE_OP_GO_HOME, EE_OP_GO_LOOK, EE_OP_GO_PIN, EE_OP_STOP, EE_OP_WOOD, EE_OP_WOOD_PIN } from "../../shared/net/ee.ts";
import { CMD_EE, RESULT_DENIED, RESULT_INVALID, RESULT_OK, TEXT_NOTICE } from "../../shared/net/protocol.ts";
import type { Client, GameServer } from "../game.ts";
import { LED_REACH, LED_STATES, type Led } from "../led.ts";
import { PIN_REACH, lookPlace, type Pin, type Pins } from "../pins.ts";
import type { Records } from "../records.ts";
import type { ServerWorld } from "../world.ts";
import type { Ee } from "./ee.ts";
import { JOB_KINDS, type JobKind, type Jobs } from "./jobs.ts";
import { tally } from "./lines.ts";

/** An order's answer: whether it was done, and the words for the one who asked. "" where he says it himself. */
export interface Said {
  readonly ok: boolean;
  readonly text: string;
}

const yes = (text: string): Said => ({ ok: true, text });
const no = (text: string): Said => ({ ok: false, text });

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
    if (r.overflow || op > EE_OP_BOX) return RESULT_INVALID;
    const said =
      op === EE_OP_CALL ? this.call(c) : op === EE_OP_DISMISS ? this.dismiss(c) : op === EE_OP_STOP ? this.stop(c) : op === EE_OP_GO_LOOK ? this.goLook(c, walk) :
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
    if (refused !== "") return no(refused);
    const where = pin ? `at ${pin.label || "your pin"}` : "here";
    return yes(`Sir. EE is ${lower(kind.doing)} for you ${where}; a movement key or Space takes over`);
  }

  /** The storage box `c` looks at becomes its home box. */
  box(c: Client): Said {
    const [yaw, pitch] = this.look(c), box = this.ctx.jobs.setHome(c, yaw, pitch);
    if (typeof box === "string") return no(box);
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
    return yes(`Sir. EE is ${led.flying(c) ? "flying" : "walking"} you to ${where}; a movement key or Space takes over`);
  }
}

/** Words as they stand inside a sentence. */
function lower(words: string): string {
  return words.charAt(0).toLowerCase() + words.slice(1);
}
