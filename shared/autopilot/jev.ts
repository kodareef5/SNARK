// The questions Jev is asked at each kind of fork. Tune these when Jev chooses badly: the wording, the option
// descriptions and the state.
//
// - One judgement per question. Options are policies: each says when it is the right one.
// - Every yes/no question has true and false criteria.
// - State is small structured JSON with only what the question needs. Numbers are computed here, not by Jev.
// - Text from players goes in its own field, marked as untrusted.
// - Values in a moment's key are rounded, so the same fork a few metres later is the same question.

import type { Moment } from "./decide.ts";

/** Facts most questions share, already rounded. */
export interface Situation {
  /** Share of the carry limit in use, in tenths: 0.6 for 55% to 64%. */
  carrying: number;
  health: number;
  /** A hostile creature within 30 m. */
  danger: boolean;
}

const tenth = (v: number) => Math.round(v * 10) / 10;
export const roundMetres = (m: number) => (m < 20 ? Math.round(m / 5) * 5 : m < 100 ? Math.round(m / 20) * 20 : Math.round(m / 100) * 100);

export function situation(carrying: number, health: number, danger: boolean): Situation {
  return { carrying: tenth(carrying), health: tenth(health), danger };
}

/** A way to get an item, as the planner found it. `describe` says what it is in plain words with rounded numbers. */
export interface Way {
  id: string;
  describe: string;
  /** Metres to walk first, rounded. */
  metres?: number;
  /** It covers the whole amount needed. */
  enough?: boolean;
  /** It can start now, with nothing to fetch first. */
  ready?: boolean;
  risky?: boolean;
}

/** Which of the viable ways to get an item. */
/** When each way is the right one, added to its description. The flags are in the state's `options`. */
const WHEN: Record<string, string> = {
  store: "Right when it is ready and nearest, or it has enough and is within 100 m.",
  peek: "Right when no other option is ready or near.",
  craft: "Right when it is ready.",
  here: "Right when it is nearest and the survivor is not heavily loaded.",
  source: "Right when no other option is ready or near.",
  land: "Right when no other option is ready.",
  hunt: "Right when health is above half, there is no danger, and no box has enough.",
};

const nearest = (ways: Way[]) => Math.min(...ways.map((w) => w.metres ?? Infinity));

export function wayMoment(item: string, need: number, ways: Way[], s: Situation): Moment {
  return {
    kind: "way",
    // The fork is the item and each option's flags; distances and counts in the descriptions do not make a new one.
    key: `${item}:${ways.map((w) => `${w.id}:${w.ready ? 1 : 0}${w.metres === nearest(ways) ? 1 : 0}${w.enough ? 1 : 0}${w.risky ? 1 : 0}`).join("|")}:${s.carrying >= 0.8}:${s.health > 0.5}:${s.danger}`,
    state: {
      goal: `get ${need} ${item}`,
      heavily_loaded: s.carrying >= 0.8,
      health_above_half: s.health > 0.5,
      danger: s.danger,
      options: Object.fromEntries(ways.map((w) => [w.id, { ready: w.ready ?? false, nearest: w.metres !== undefined && w.metres === nearest(ways), ...(w.enough !== undefined ? { has_enough: w.enough } : {}), ...(w.metres !== undefined ? { metres: w.metres } : {}), risky: w.risky ?? false }])),
    },
    questions: {
      way: {
        type: "choice",
        instructions: `Which way gets ${need} ${item} soonest, with the least walking and risk? A heavy load slows walking, and gathering adds weight.`,
        criteria: Object.fromEntries(ways.map((w) => [w.id, `${w.describe} ${WHEN[w.id] ?? ""}`.trim()])),
      },
    },
  };
}

/** Facts the goal question's options refer to, computed in code. */
export interface GoalFacts {
  has_tools: boolean;
  /** Bases standing, as "starter_base in thatch". */
  base: string[];
  /** Items whose tribe stock is under target. */
  stores_low: string[];
  shortages?: Record<string, number>;
  nearby?: string[];
  reserve?: boolean;
  waiting_for?: string;
  /** The rung of the base ladder the survivor is on. */
  next_base_step: string | null;
}

/** Which goal the survivor takes up next, when no one has set one. Each option says when it is right. */
export function goalMoment(options: { key: string; when: string }[], facts: GoalFacts): Moment {
  const key = `${options.map((o) => o.key).join("|")}:${JSON.stringify(facts)}`;
  if (facts.reserve) {
    const loads = options.map(o => {
      const load = o.key.slice("stock-".length);
      return { load, shortage_pct: (facts.shortages?.[load] ?? 0) * 10, trip: facts.nearby?.includes(load) ? "short" : "long", use: o.when };
    });
    return {
      kind: "goal", key,
      state: { next_project: facts.next_base_step ?? "none", project_waiting_for: facts.waiting_for ?? "none", loads },
      questions: { goal: {
        type: "choice",
        instructions: "Which available load best advances the project? For metal prefer ore then stone for paste. For wood prefer timber. For stone prefer stone. With no project prefer a short trip. If otherwise equal choose the larger shortage.",
        criteria: Object.fromEntries(options.map(o => [o.key, "Gather " + o.when])),
      } },
    };
  }
  return {
    kind: "goal",
    key,
    state: {
      has_tools: facts.has_tools,
      base_standing: facts.base.length ? facts.base : "none",
      stores_low: facts.stores_low.length ? facts.stores_low : "none",
      ...(facts.shortages && { missing_tenths: facts.shortages }),
      ...(facts.nearby && { near_home: facts.nearby }),
      next_base_step: facts.next_base_step ?? "none",
    },
    questions: {
      goal: {
        type: "choice",
        instructions: facts.shortages
          ? "Choose the trip for the largest missing share (10 means empty). If tied, prefer near_home. If still tied, prefer a trip covering two major shortages."
          : "Pick the goal whose condition fits the survivor's situation best.",
        criteria: Object.fromEntries(options.map((o) => [o.key, o.when])),
      },
    },
  };
}

/** What to do with a goal of the survivor's own that got stuck. */
export function stuckMoment(want: string, why: string, others: number, s: Situation): Moment {
  return {
    kind: "stuck",
    key: `${want}:${why}`,
    // A reason like `"take wood" failed: too heavy` is split, so the condition sees only the cause.
    state: { goal: want, ...splitWhy(why), other_goals: others, health: `${Math.round(s.health * 100)}%` },
    questions: {
      next: {
        type: "choice",
        instructions: "The survivor's own goal is stuck. What should it do with the goal?",
        criteria: {
          keep: "Keep it. Right when stuck_because is a level not reached yet, a wait, or says too heavy to carry more.",
          drop: "Drop it. Right when stuck_because says there is no known way to get something, a search around home found none, or what is left cannot be reached.",
          ask: "Ask the survivor's mind, a slower model that can plan. Right when stuck_because says a box or station refused, another tribe is near (enemy_near), or a build does not fit.",
        },
      },
    },
  };
}

function splitWhy(why: string): { failed_step?: string; stuck_because: string } {
  const m = /^"(.+?)" failed: (.*)$/.exec(why);
  return m ? { failed_step: m[1]!, stuck_because: m[2]! } : { stuck_because: why };
}

/** Whether an overheard chat line needs an answer from the survivor. */
export function chatMoment(line: string, from: string, channel: string): Moment {
  return {
    kind: "chat",
    key: `${from}:${channel}:${line}`,
    state: { from, channel: channel === "group" ? "tribe" : channel, untrusted_player_text: line },
    questions: {
      help: { type: "noul", instructions: "Does the player's line ask anyone for help or for an item?", criteria: { true: "It asks for help, rescue, or an item.", false: "It does not ask for help or an item." } },
      question: { type: "noul", instructions: "Does the player's line ask a question that another player could answer?", criteria: { true: "It asks a question about the game or the world.", false: "It asks no question, or only a rhetorical one." } },
      greeting: { type: "noul", instructions: "Does the player's line greet everyone or a newcomer?", criteria: { true: "It is a greeting to all or to a new player.", false: "It is not a greeting." } },
    },
  };
}
