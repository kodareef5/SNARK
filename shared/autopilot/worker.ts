// Hosts offer actions they can perform and check the effect on the next observation.
export type NeedMode = "off" | "critical" | "auto";
export const RECOVER = { food: 0.8, water: 0.9 } as const;

export function needStatus(value: number, mode: NeedMode): "critical" | "nearby" | null {
  if (mode === "off" || !Number.isFinite(value)) return null;
  if (value <= 0.05) return "critical";
  return mode === "auto" && value < 0.5 ? "nearby" : null;
}

export interface Attention {
  danger: boolean;
  critical: boolean;
  overloaded?: boolean;
  needs: boolean;
  working: boolean;
}

export function priority(s: Attention) {
  if (s.danger) return "flee";
  if (s.critical) return "critical";
  if (s.overloaded) return "unload";
  if (s.needs) return "need";
  return s.working ? "work" : "idle";
}

export interface TravelOption {
  id: string;
  seconds: number;
  personal?: boolean;
}

export function chooseTravel(options: readonly TravelOption[]): string | undefined {
  let best: TravelOption | undefined, own: TravelOption | undefined;
  for (const o of options) {
    if (!Number.isFinite(o.seconds) || o.seconds < 0) continue;
    if (!best || o.seconds < best.seconds) best = o;
    if (o.personal && (!own || o.seconds < own.seconds)) own = o;
  }
  return own && best && own.seconds <= best.seconds * 1.1 ? own.id : best?.id;
}

export function chooseGoal(options: readonly { key: string; score: number }[], advice?: string): string | undefined {
  let best: (typeof options)[number] | undefined;
  for (const o of options) {
    if (!Number.isFinite(o.score)) continue;
    if (o.key === advice) return o.key;
    if (!best || o.score > best.score) best = o;
  }
  return best?.key;
}

// Hosts order ways by availability, with stock already in reach first.
export function chooseWay(options: readonly { id: string }[], advice?: string): string | undefined {
  return options.find((o) => o.id === advice)?.id ?? options[0]?.id;
}

export type Next<W, S> =
  | { kind: "met" }
  | { kind: "step"; step: S; side?: boolean }
  | { kind: "need"; wants: W[] }
  | { kind: "wait"; until: number; why: string }
  | { kind: "stuck"; why: string };

export interface Plan<S> {
  met: boolean;
  body?: S;
  side: S[];
  wait?: { until: number; why: string };
  stuck?: string;
  path: string[];
}

export interface Rules<W, S> {
  key(w: W): string;
  label(w: W): string;
  met(w: W): boolean;
  next(w: W): Next<W, S>;
}

// Visit each missing dependency. One blocked branch must not hide work on another.
export function resolveGoal<W, S>(root: W, rules: Rules<W, S>): Plan<S> {
  const out: Plan<S> = { met: false, side: [], path: [] };
  const seen = new Set<string>(), chain: string[] = [];
  const mark = () => { if (!out.path.length) out.path = [...chain]; };
  const walk = (w: W): boolean => {
    if (rules.met(w)) return true;
    const key = rules.key(w), label = rules.label(w);
    if (seen.has(key) || chain.length > 8) {
      out.stuck ??= `the plan loops at "${label}"`;
      return false;
    }
    seen.add(key);
    chain.push(label);
    const n = rules.next(w);
    if (n.kind === "step") {
      if (n.side) out.side.push(n.step);
      else if (out.body === undefined) {
        out.body = n.step;
        out.path = [...chain];
      }
    } else if (n.kind === "need") {
      if (n.wants.map(walk).every(Boolean) && out.body === undefined && !out.side.length) {
        out.stuck ??= `no step found for "${label}" but it is not met`;
        mark();
      }
    } else if (n.kind === "wait") {
      if (!out.wait || n.until < out.wait.until) out.wait = { until: n.until, why: n.why };
      mark();
    } else if (n.kind === "stuck") {
      out.stuck ??= n.why;
      mark();
    }
    chain.pop();
    return n.kind === "met";
  };
  out.met = walk(root);
  return out;
}

const BAR_MS = [60_000, 240_000, 960_000];
const RETRY_MS = [4_000, 8_000, 16_000];
const WINDOW = 600_000;
const MAX_REPEATS = 8;

// Each survivor owns one record. The clock and measured work left come from its host.
export class Progress {
  private readonly strikes = new Map<string, { n: number; until: number; retry: number; why: string }>();
  private readonly starts = new Map<string, { times: number[]; left: number }>();
  private nextRetry = 0;

  barred(sig: string, nowMs: number): boolean {
    return (this.strikes.get(sig)?.until ?? 0) > nowMs;
  }

  failure(sig: string): string | undefined {
    return this.strikes.get(sig)?.why;
  }

  // Only an otherwise idle host may try a failed step early.
  retryWeight(sig: string, nowMs: number): number {
    const st = this.strikes.get(sig);
    if (!st || st.until <= nowMs || nowMs < this.nextRetry || nowMs < st.retry) return 0;
    return 1 / (1 + st.n);
  }

  start(sig: string, nowMs: number, left: number, retry = false): boolean {
    if (retry) {
      if (!this.retryWeight(sig, nowMs)) return false;
      this.nextRetry = nowMs + RETRY_MS[0]!;
    } else if (this.barred(sig, nowMs)) return false;
    const prev = this.starts.get(sig);
    const times = prev && left >= prev.left ? prev.times.filter((t) => nowMs - t < WINDOW) : [];
    if (times.length >= MAX_REPEATS && !retry) {
      this.strike(sig, nowMs, `started ${times.length} times in 10 minutes`);
      return false;
    }
    if (times.length >= MAX_REPEATS) times.shift();
    times.push(nowMs);
    this.starts.set(sig, { times, left });
    return true;
  }

  cancel(sig: string): void {
    this.starts.get(sig)?.times.pop();
  }

  strike(sig: string, nowMs: number, why: string): number {
    const n = (this.strikes.get(sig)?.n ?? 0) + 1;
    const retry = nowMs + RETRY_MS[Math.min(n, RETRY_MS.length) - 1]!;
    this.strikes.set(sig, { n, until: nowMs + BAR_MS[Math.min(n, BAR_MS.length) - 1]!, retry, why: why.slice(0, 140) });
    return n;
  }

  /** Bars a step for a short time with no strike: what stopped it was not the step's fault. An idle host tries it sooner. */
  defer(sig: string, nowMs: number, ms: number, why: string): void {
    const st = this.strikes.get(sig);
    if (st && st.until > nowMs + ms) return;
    this.strikes.set(sig, { n: st?.n ?? 0, until: nowMs + ms, retry: nowMs + Math.min(ms, RETRY_MS[0]!), why: why.slice(0, 140) });
  }

  gain(sig: string): void {
    this.strikes.delete(sig);
    this.starts.delete(sig);
  }

  /** A new box stands: what stopped for want of room in one may start again at once. */
  roomier(): void {
    for (const [sig, st] of this.strikes) if (/storage is full|box is full/i.test(st.why)) this.gain(sig);
  }

  lighter(): void {
    for (const [sig, st] of this.strikes) if (st.why.startsWith("too heavy")) this.gain(sig);
  }

  settle(sig: string, nowMs: number, before: number, after: number, why: string): boolean {
    if (after < before) {
      this.gain(sig);
      return true;
    }
    this.strike(sig, nowMs, why);
    return false;
  }
}

export const PAR: Record<string, number> = { wood: 1000, thatch: 1000, fiber: 1000, stone: 1000, flint: 200 };

export function nextStage(finished: "wood" | "stone" | "metal" | undefined,
  options: { expand: boolean; upgrade: boolean; vault?: boolean; compound?: boolean }): "wood" | "stone" | "metal" | "vault" | "compound" | undefined {
  if (!finished) return "wood";
  if (!options.expand) return;
  if (finished === "metal") return !options.vault ? "vault" : !options.compound ? "compound" : undefined;
  if (options.upgrade) return finished === "wood" ? "stone" : "metal";
}
