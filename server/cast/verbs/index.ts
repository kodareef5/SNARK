// The stage's verbs, one per kind of script step. A new verb is its file beside this one and its line here.

import type { Step } from "../../../shared/cast/catalogue.ts";
import type { StepKind, StepOf } from "../../../shared/cast/verbs.ts";
import { add } from "./add.ts";
import { again } from "./again.ts";
import { follow_up } from "./follow_up.ts";
import { give } from "./give.ts";
import { luck } from "./luck.ts";
import { menace } from "./menace.ts";
import { notice } from "./notice.ts";
import { rumour } from "./rumour.ts";
import { pin } from "./pin.ts";
import { set } from "./set.ts";
import { take } from "./take.ts";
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
import { follow } from "./follow.ts";
import { carry } from "./carry.ts";
import { pick_up } from "./pick_up.ts";
import { drop } from "./drop.ts";
import { harvest } from "./harvest.ts";
import { mine } from "./mine.ts";
import { hunt } from "./hunt.ts";
import { butcher } from "./butcher.ts";
import { sail } from "./sail.ts";
import { fly } from "./fly.ts";
import { guard } from "./guard.ts";
import { sound } from "./sound.ts";
import { fetch } from "./fetch.ts";
import { command } from "./command.ts";
import { mount } from "./mount.ts";
import { dismount } from "./dismount.ts";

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
  sail,
  fly,
  attack,
  shoot,
  sync,
  again,
  leave,
  give,
  take,
  set,
  add,
  follow_up,
  pin,
  notice,
  luck,
  follow,
  carry,
  pick_up,
  drop,
  harvest,
  mine,
  hunt,
  butcher,
  menace,
  rumour,
  guard,
  sound,
  fetch,
  command,
  mount,
  dismount,
};

/** The verb that runs a step; undefined for a kind there is none of. */
export function verbOf(st: Step): Verb | undefined {
  return Object.hasOwn(VERBS, st.do) ? (VERBS[st.do] as Verb) : undefined;
}
