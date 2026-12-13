// Jev-style decisions at the worker's forks, through OpenRouter's Decisions API.
//
// - A moment is one fork: a few questions and the small state they need. Moments are asked when the worker meets
//   them, never on a timer.
// - Answers are cached by the moment's key. The same fork is not asked again while its answer is fresh.
// - A call that errors or takes longer than the timeout backs that moment kind off: 2, 4, 8 up to 60 s. The rules
//   decide meanwhile. One success resets it.
// - At most a few calls are in flight at once. A late answer is still cached for the next time.
// - `ask` may answer synchronously (tests) or with a promise (the API).

const web = globalThis as unknown as {
  fetch(url: string, init: { method: string; signal: Signal; headers: Record<string, string>; body: string }): Promise<{ ok: boolean; status: number; text(): Promise<string>; json(): Promise<unknown> }>;
  AbortController: new () => { signal: Signal; abort(): void };
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
};

interface Signal { readonly aborted: boolean }

export type Question =
  | { type: "choice"; instructions: string; criteria: Record<string, string> }
  | { type: "noul"; instructions: string; criteria?: { true: string; false: string } }
  | { type: "score"; instructions: string; criteria: string[] };

export interface Answer {
  type: string;
  choice?: string;
  probabilities?: Record<string, number>;
  confidence?: number;
  noul?: number;
  score?: number;
}

export interface Moment {
  /** The kind of fork: way, goal, stuck, chat. */
  kind: string;
  /** Names this fork. Equal keys share an answer: keep it free of values that change every second. */
  key: string;
  state: unknown;
  questions: Record<string, Question>;
}

export type Answers = Record<string, Answer>;
export type Ask = (m: Moment, signal: Signal) => Answers | Promise<{ answers: Answers; cost?: number; model?: string }>;

export interface DeciderOptions {
  timeoutMs?: number;
  maxInFlight?: number;
  /** How long an answer stays fresh, ms. */
  ttlMs?: number;
  /** Records each call: kind, ms, answers or error, cost. */
  trace?: (data: Record<string, unknown>) => void;
  /** Wall-clock ms. Backoff, timeouts and freshness use it. */
  clock?: () => number;
}

const BACKOFF_MS = [2_000, 4_000, 8_000, 16_000, 32_000, 60_000];
const MAX_CACHE = 300;

export class Decider {
  private readonly cache = new Map<string, { answers: Answers; at: number }>();
  private readonly flying = new Map<string, number>();
  private readonly backoff = new Map<string, { until: number; n: number }>();
  private readonly timeoutMs: number;
  private readonly maxInFlight: number;
  private readonly ttlMs: number;
  private readonly trace: (data: Record<string, unknown>) => void;
  private readonly clock: () => number;
  /** Totals for the report and status. */
  readonly stats = { calls: 0, answered: 0, failed: 0, cost: 0, ms: 0 };

  private readonly ask: Ask;

  constructor(ask: Ask, o: DeciderOptions = {}) {
    this.ask = ask;
    this.timeoutMs = o.timeoutMs ?? 1_500;
    this.maxInFlight = o.maxInFlight ?? 3;
    this.ttlMs = o.ttlMs ?? 120_000;
    this.trace = o.trace ?? (() => {});
    this.clock = o.clock ?? Date.now;
  }

  private cacheKey(m: Moment): string {
    return `${m.kind}:${m.key}`;
  }

  /** The cached answers for a moment, or undefined. With none cached, starts a call unless one is not allowed now. */
  answers(m: Moment): Answers | undefined {
    const key = this.cacheKey(m), now = this.clock();
    const hit = this.cache.get(key);
    if (hit && now - hit.at < this.ttlMs && valid(m, hit.answers)) return hit.answers;
    if (hit) this.cache.delete(key);
    this.start(m);
    return this.cache.get(key)?.answers;
  }

  /** The answers to a moment, waited for. Undefined if Jev is off for this kind, fails or is slow. */
  async wait(m: Moment): Promise<Answers | undefined> {
    const now = this.clock(), hit = this.cache.get(this.cacheKey(m));
    if (hit && now - hit.at < this.ttlMs && valid(m, hit.answers)) return hit.answers;
    const call = this.start(m);
    if (!call) return undefined;
    return Promise.race([call, new Promise<undefined>((r) => web.setTimeout(() => r(undefined), this.timeoutMs))]);
  }

  /** True while a call for this moment is in flight and younger than `ms`. The worker holds the body that long. */
  pending(m: Moment, ms: number): boolean {
    const since = this.flying.get(this.cacheKey(m));
    return since !== undefined && this.clock() - since < ms;
  }

  private start(m: Moment): Promise<Answers | undefined> | null {
    const key = this.cacheKey(m), now = this.clock();
    if (this.flying.has(key) || this.flying.size >= this.maxInFlight) return null;
    if ((this.backoff.get(m.kind)?.until ?? 0) > now) return null;
    this.flying.set(key, now);
    this.stats.calls++;
    const controller = new web.AbortController();
    const timer = web.setTimeout(() => controller.abort(), this.timeoutMs * 4);
    const done = (answers: Answers | undefined, cost: number | undefined, error?: string, model?: string) => {
      web.clearTimeout(timer);
      this.flying.delete(key);
      const ms = this.clock() - now;
      this.stats.ms += ms;
      if (answers && !valid(m, answers)) {
        answers = undefined;
        error = "invalid decision";
      }
      if (answers) {
        this.stats.answered++;
        this.stats.cost += cost ?? 0;
        this.cache.set(key, { answers, at: this.clock() });
        if (this.cache.size > MAX_CACHE) this.cache.delete(this.cache.keys().next().value!);
        // A slow answer is kept, but the kind backs off as if it failed.
        if (ms > this.timeoutMs) this.fail(m.kind);
        else this.backoff.delete(m.kind);
      } else this.fail(m.kind);
      this.trace({ moment: m.kind, key: m.key, ms, ...(answers ? { answers: brief(answers) } : { error }), ...(cost ? { cost } : {}), ...(model ? { model } : {}) });
      return answers;
    };
    try {
      const r = this.ask(m, controller.signal);
      if (!(r instanceof Promise)) return Promise.resolve(done(r, 0));
      return r.then((x) => done(x.answers, x.cost, undefined, x.model), (err) => done(undefined, undefined, err instanceof Error ? err.message : String(err)));
    } catch (err) {
      return Promise.resolve(done(undefined, undefined, err instanceof Error ? err.message : String(err)));
    }
  }

  private fail(kind: string): void {
    this.stats.failed++;
    const n = (this.backoff.get(kind)?.n ?? 0) + 1;
    this.backoff.set(kind, { n, until: this.clock() + BACKOFF_MS[Math.min(n, BACKOFF_MS.length) - 1]! });
  }
}

function valid(m: Moment, answers: Answers): boolean {
  if (typeof answers !== "object" || Object.keys(answers).some(key => !Object.hasOwn(m.questions, key))) return false;
  return Object.entries(m.questions).every(([key, question]) => {
    const a = answers[key];
    if (!a || a.type !== question.type) return false;
    if (question.type === "noul") return yes(answers, key) !== undefined;
    if (question.type === "score") return Number.isFinite(a.score);
    return typeof a.choice === "string" && Object.hasOwn(question.criteria, a.choice) &&
      !!a.probabilities && Object.keys(a.probabilities).every(k => Object.hasOwn(question.criteria, k));
  });
}

/** The answers without their full probability tables, for the trace. */
function brief(a: Answers): Record<string, unknown> {
  return Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v.choice !== undefined ? { choice: v.choice, confidence: v.confidence } : v.noul !== undefined ? { noul: v.noul } : v.score !== undefined ? { score: v.score } : { type: v.type }]));
}

/** The chosen option of a choice question, or undefined when Jev is unsure: confidence under the floor, or the top
 * two options within 0.1 of each other. The floor is a first guess until there is data to calibrate it. */
export function chosen(a: Answers | undefined, question: string, minConfidence = 0.6): string | undefined {
  const x = a?.[question];
  if (x?.type !== "choice" || !x.choice) return undefined;
  const confidence = x.confidence ?? 1;
  if (!Number.isFinite(confidence) || confidence < minConfidence || confidence > 1) return undefined;
  const scores = Object.entries(x.probabilities ?? {});
  if (scores.some(([, p]) => !Number.isFinite(p) || p < 0 || p > 1)) return undefined;
  const [first, second] = scores.sort((p, q) => q[1] - p[1]);
  if (!first || first[0] !== x.choice || first[1] - (second?.[1] ?? 0) < 0.1) return undefined;
  return x.choice;
}

/** The probability a yes/no question is true, or undefined. */
export function yes(a: Answers | undefined, question: string): number | undefined {
  const x = a?.[question];
  return x?.type === "noul" && typeof x.noul === "number" && x.noul >= 0 && x.noul <= 1 ? x.noul : undefined;
}

/** The OpenRouter Decisions API as an `ask`. The model is pinned: a new version needs its thresholds checked again. */
export function openRouterAsk(key: string, model = "typesafe/jev-1.14"): Ask {
  return async (m, signal) => {
    const r = await web.fetch("https://openrouter.ai/api/alpha/decisions", {
      method: "POST", signal,
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, state: m.state, questions: m.questions }),
    });
    if (!r.ok) throw new Error(`decisions ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j = (await r.json()) as { answers?: Answers; usage?: { cost?: number }; model?: string };
    if (!j.answers) throw new Error("decisions: no answers");
    return { answers: j.answers, ...(j.usage?.cost ? { cost: j.usage.cost } : {}), ...(j.model ? { model: j.model } : {}) };
  };
}
