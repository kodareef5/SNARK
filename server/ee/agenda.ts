// The priorities are ordered. Only alternatives in the same group compete for minutes.
import type { Goal } from "./goals.ts";
import type { Candidate } from "./itinerary.ts";
import type { Assignment } from "./work.ts";
import type { Look } from "./industry.ts";
import { resolveGoal } from "../../shared/autopilot/index.ts";

export const order = ["survive", "recover", "prerequisite", "finish", "supply", "reserve", "optional"] as const;
export type Purpose = typeof order[number];
export type Intent = {
  project: string;
  purpose: Purpose;
  result: "deliver" | "build" | "produce" | "reach" | "restore";
  item?: string;
  amount: number;
  minutes?: number;
  via?: string;
};

export function compare(a: Candidate, b: Candidate): number {
  // Player preferences can choose between two projects but never displace recovery.
  const x = a.estimate, y = b.estimate;
  const benefit = (e: typeof x) => e ? e.chance * Math.max(1, e.projects) / Math.max(.1, e.minutes) : 0;
  return order.indexOf(a.purpose) - order.indexOf(b.purpose)
    || Number(!!b.first) - Number(!!a.first)
    || (b.override ?? 0) - (a.override ?? 0)
    || (b.retry ?? 1) - (a.retry ?? 1)
    || (b.shortage ?? 0) - (a.shortage ?? 0)
    || (b.shared ?? 0) - (a.shared ?? 0)
    || (a.distance ?? 0) - (b.distance ?? 0)
    || (x && y ? benefit(y) - benefit(x) || y.amount / y.minutes - x.amount / x.minutes : 0);
}

/** Look up the actual recipe walk first. An intermediate can unblock a different order. */
export function intent(bid: Candidate, open: readonly Goal[], works?: Pick<Look, "production">): Intent {
  const { key, action: a, estimate: e } = bid;
  const item = e?.item ?? a.item;
  const input = key === "works" ? works?.production : undefined;
  const cause = input?.minimum && open.filter(g => g.missing.some(([k]) => k === "core:chitin"))
    .sort((a, b) => Number(b.key === "upgrade" || b.priority === "first") - Number(a.key === "upgrade" || a.priority === "first"))[0];
  const matching = open.filter(g => g.key === key || g.key === input?.key ||
    item && (g.item === item || g.missing.some(([k]) => k === item)));
  const goal = cause || matching.find(g => g.priority === "first") || matching.find(g => g.key === input?.key) || matching[0];
  const result = key === "works" ? "produce" : a.mode === "settle" || a.mode === "storage" ||
    a.task?.mode === "project" || key === "station" ? "build" :
    a.mode === "empty" || e && item ? "deliver" : a.mode === "trip" ? "reach" : "restore";
  const need = goal?.missing.find(([k]) => k === item)?.[1];
  return { project: goal?.key ?? input?.key ?? key, purpose: bid.purpose, result, via: cause ? input?.key : undefined,
    item: input?.item ?? item, amount: Math.max(1, Math.ceil(input?.amount ?? need ?? a.amount ?? 1)), minutes: e?.minutes };
}

export function connect(options: Candidate[], open: readonly Goal[], works?: Look): void {
  for (const bid of options) {
    const plan = bid.action.intent = intent(bid, open, works);
    bid.first = !!bid.estimate?.first || open.some(g => g.key === plan.project && g.priority === "first");
  }
  options.sort(compare);
}

/** Resolve only steps which survived the permission and availability checks. */
export function prerequisite(options: Candidate[], choice: Candidate): Candidate | undefined {
  const plan = resolveGoal<string, Assignment>(choice.key, {
    key: k => k, label: k => k, met: () => false,
    next(k) {
      const option = options.find(o => o.key === k);
      if (!option) return { kind: "stuck", why: "No available task" };
      const needs = option.action.mode === "settle" ? ["empty", "repair", "pick", "hatchet"] :
        k === "hatchet" && !option.action.target ? ["pick"] : [];
      const wants = needs.filter(job => options.some(o => o.key === job));
      return wants.length ? { kind: "need", wants } : { kind: "step", step: option.action };
    },
  });
  return options.find(o => o.action === plan.body);
}
