// Only the worker's shortlist leaves the server. It contains no player text or positions.
import { chosen, Decider, openRouterAsk, type Ask, type Moment } from "../../shared/autopilot/index.ts";
import type { Rules } from "../settings/rules.ts";

const WAIT_MS = 800;

interface Seat {
  id: number;
  mind: Decider;
  version: number;
  used: WeakSet<object>;
}

export class Advice {
  readonly totals = {
    calls: 0, replies: 0, refused: 0, failed: 0, ms: 0, slow: 0, cost: 0,
    picks: 0, disagreements: 0, reused: 0, progress: 0,
  };
  private readonly hour: { at: number; id: number }[] = [];
  private readonly seats = new WeakMap<object, Seat>();
  private readonly rules: Rules;
  private readonly clock: () => number;
  private readonly transport?: Ask;
  private readonly say?: (line: string) => void;
  private nextReport = -Infinity;
  private inFlight = 0;

  constructor(rules: Rules, transport?: Ask, clock = Date.now, say?: (line: string) => void) {
    this.rules = rules;
    this.transport = transport;
    this.clock = clock;
    this.say = say;
  }

  /** Only server counters reach the log. The provider can include private data in errors. */
  private report(): void {
    if (!this.say) return;
    const now = this.clock();
    if (now < this.nextReport) return;
    this.nextReport = now + 60_000;
    const t = this.totals, average = Math.round(t.ms / Math.max(1, t.replies + t.failed));
    this.say(`Sir. EE Jev totals requests=${t.calls} replies=${t.replies} picks=${t.picks} changed=${t.disagreements}` +
      ` reused=${t.reused} failed=${t.failed} refused=${t.refused} avgMs=${average} over${WAIT_MS}ms=${t.slow}`);
  }

  private allow(id: number): boolean {
    const now = this.clock();
    while (this.hour.length && this.hour[0]!.at <= now - 3600000) this.hour.shift();
    if (this.inFlight >= 3 || this.hour.length >= this.rules.num("SirEECallsPerHour") ||
        this.hour.filter(x => x.id === id).length >= this.rules.num("SirEEPlayerCallsPerHour")) {
      this.totals.refused++;
      return false;
    }
    this.hour.push({ at: now, id });
    this.totals.calls++;
    return true;
  }

  // Null means the first answer is on its way. Undefined immediately lets local rules decide.
  pick(owner: object, id: number, m: Moment, question: string, fallback: string): string | null | undefined {
    const rules = this.rules;
    if (!rules.on("SirEEJev")) return;
    let seat = this.seats.get(owner);
    if (!seat || seat.id !== id || seat.version !== rules.version) {
      const key = rules.text("SirEEModelKey") || process.env.OPENROUTER_API_KEY;
      const ask = this.transport ?? (key && openRouterAsk(key));
      if (!ask) return;
      // Each seat has at most one outstanding decision, including a local refusal.
      let admitted = false;
      const used = new WeakSet<object>();
      const mind = new Decider(async (moment, signal) => {
        admitted = this.allow(id);
        if (!admitted) throw new Error("Decision budget reached");
        this.inFlight++;
        try {
          const r = ask(moment, signal);
          const reply = r instanceof Promise ? await r : { answers: r };
          used.delete(reply.answers);
          return reply;
        } finally {
          this.inFlight--;
        }
      }, {
        maxInFlight: 1, clock: this.clock,
        trace: d => {
          if (admitted) {
            const t = this.totals, ms = Math.max(0, Number(d.ms));
            t.ms += ms;
            if (ms >= WAIT_MS) t.slow++;
            if (d.answers) t.replies++;
            else t.failed++;
            if (typeof d.cost === "number" && Number.isFinite(d.cost)) t.cost += d.cost;
          }
          if (admitted || this.totals.replies || this.totals.failed || !this.totals.calls) this.report();
        },
      });
      seat = { id, version: rules.version, mind, used };
      this.seats.set(owner, seat);
    }
    const answers = seat.mind.answers(m);
    if (!answers) return seat.mind.pending(m, WAIT_MS) ? null : undefined;
    const pick = chosen(answers, question);
    if (pick && Object.hasOwn(m.questions[question]!.criteria ?? {}, pick)) {
      this.totals.picks++;
      if (pick !== fallback) this.totals.disagreements++;
      if (seat.used.has(answers)) this.totals.reused++;
      else seat.used.add(answers);
      this.report();
      return pick;
    }
    this.report();
  }
}
