// Only the worker's shortlist leaves the server. It contains no player text or positions.
import { chosen, Decider, openRouterAsk, type Ask, type Moment } from "../../shared/autopilot/index.ts";
import type { Rules } from "../settings/rules.ts";

interface Seat {
  id: number;
  mind: Decider;
  version: number;
}

export class Advice {
  readonly totals = { calls: 0, refused: 0, failed: 0, ms: 0, cost: 0, picks: 0, disagreements: 0, progress: 0 };
  private readonly hour: { at: number; id: number }[] = [];
  private readonly seats = new WeakMap<object, Seat>();
  private readonly rules: Rules;
  private readonly clock: () => number;
  private readonly transport?: Ask;
  private inFlight = 0;

  constructor(rules: Rules, transport?: Ask, clock = Date.now) {
    this.rules = rules;
    this.transport = transport;
    this.clock = clock;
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
      const mind = new Decider(async (moment, signal) => {
        if (!this.allow(id)) throw new Error("Decision budget reached");
        this.inFlight++;
        try {
          const r = ask(moment, signal);
          return r instanceof Promise ? await r : { answers: r };
        } finally {
          this.inFlight--;
        }
      }, {
        maxInFlight: 1, clock: this.clock,
        trace: d => {
          this.totals.ms += Number(d.ms);
          if (d.error) this.totals.failed++;
          if (typeof d.cost === "number") this.totals.cost += d.cost;
        },
      });
      seat = { id, version: rules.version, mind };
      this.seats.set(owner, seat);
    }
    const answers = seat.mind.answers(m);
    if (!answers && seat.mind.pending(m, 800)) return null;
    const pick = chosen(answers, question);
    if (pick && Object.hasOwn(m.questions[question]!.criteria ?? {}, pick)) {
      this.totals.picks++;
      if (pick !== fallback) this.totals.disagreements++;
      return pick;
    }
  }
}
