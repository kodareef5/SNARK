// The stage's verbs, one per kind of script step. A new verb is its file beside this one and its line here.

import type { Step } from "../../../shared/cast/catalogue.ts";
import type { StepKind, StepOf } from "../../../shared/cast/verbs.ts";
import { again } from "./again.ts";
import type { Verb } from "./api.ts";
import { attack } from "./attack.ts";
import { drive } from "./drive.ts";
import { emote } from "./emote.ts";
import { face } from "./face.ts";
import { goto } from "./goto.ts";
import { hold } from "./hold.ts";
import { leave } from "./leave.ts";
import { queue } from "./queue.ts";
import { ride } from "./ride.ts";
import { say } from "./say.ts";
import { serve } from "./serve.ts";
import { shoot } from "./shoot.ts";
import { sync } from "./sync.ts";
import { wait } from "./wait.ts";

export const VERBS: { readonly [K in StepKind]: Verb<StepOf<K>> } = {
  goto,
  wait,
  face,
  emote,
  say,
  hold,
  queue,
  serve,
  drive,
  ride,
  attack,
  shoot,
  sync,
  again,
  leave,
};

/** The verb that runs a step; undefined for a kind there is none of. */
export function verbOf(st: Step): Verb | undefined {
  return Object.hasOwn(VERBS, st.do) ? (VERBS[st.do] as Verb) : undefined;
}
