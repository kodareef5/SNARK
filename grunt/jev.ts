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

/** A way to get an item, as the planner found it. `describe` says what it costs in plain words with rounded numbers. */
export interface Way {
  id: string;
  describe: string;
}

/** Which of the viable ways to get an item. */
/** When each way is the right one, added to its description. */
const WHEN: Record<string, string> = {
  store: "Best when the box is near and holds enough.",
  peek: "Best when nothing known holds the item and the box is near.",
  craft: "Best when the inputs are in the bag or easy to fetch.",
  here: "Best when the node is near and the bag has room.",
  source: "Best when nothing nearer gives the item.",
  land: "Needed when nothing else works.",
  hunt: "Best when healthy, armed, and no box holds the item.",
};

export function wayMoment(item: string, need: number, ways: Way[], s: Situation): Moment {
  return {
    kind: "way",
    key: `${item}:${roundMetres(need)}:${ways.map((w) => `${w.id}=${w.describe}`).join("|")}:${s.carrying}:${s.danger}`,
    state: { goal: `get ${need} ${item}`, carrying: `${Math.round(s.carrying * 100)}% of the carry limit`, health: `${Math.round(s.health * 100)}%`, ...(s.danger ? { danger: "a hostile creature is near" } : {}) },
    questions: {
      way: {
        type: "choice",
        instructions: `Which way gets ${need} ${item} soonest, with the least walking and risk? A heavy load slows walking, and gathering adds weight.`,
        criteria: Object.fromEntries(ways.map((w) => [w.id, `${w.describe} ${WHEN[w.id] ?? ""}`.trim()])),
      },
    },
  };
}

/** Which goal the survivor takes up next, when no one has set one. */
export function goalMoment(options: { key: string; why: string }[], facts: { level: number | null; built: string[]; stock: Record<string, number> }, s: Situation): Moment {
  const stock = Object.fromEntries(Object.entries(facts.stock).map(([i, n]) => [i, roundMetres(n)]));
  return {
    kind: "goal",
    key: `${options.map((o) => o.key).join("|")}:${facts.level}:${facts.built.join(",")}:${JSON.stringify(stock)}`,
    state: { level: facts.level, built: facts.built.length ? facts.built : "nothing yet", tribe_stores: stock, health: `${Math.round(s.health * 100)}%` },
    questions: {
      goal: {
        type: "choice",
        instructions: "A survivor builds up a base: tools, a thatch shelter, then a wood base, then stone, with stocked boxes. Which goal should it work on next?",
        criteria: Object.fromEntries(options.map((o) => [o.key, `${o.why}.`])),
      },
    },
  };
}

/** What to do with a goal of the survivor's own that got stuck. */
export function stuckMoment(want: string, why: string, others: number, s: Situation): Moment {
  return {
    kind: "stuck",
    key: `${want}:${why}`,
    state: { goal: want, stuck_because: why, other_goals: others, health: `${Math.round(s.health * 100)}%` },
    questions: {
      next: {
        type: "choice",
        instructions: "The survivor's own goal is stuck. What should it do with the goal?",
        criteria: {
          keep: "Keep it and try again later: the block will likely clear by itself (a wait, a level, a ban that expires).",
          drop: "Drop it: it is not worth it now, and other goals can go on.",
          ask: "Ask the player's mind (a slower, smarter model) to decide: the block needs judgment or a new plan.",
        },
      },
    },
  };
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
