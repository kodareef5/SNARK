import { CUE_DEAD } from "../../../shared/anim/pose.ts";
import { handleIndex } from "../../../shared/ids.ts";
import { TRIBE_INVITE_RANGE } from "../../../shared/net/protocol.ts";
import { F_PLAYER } from "../../../shared/sim/entities.ts";
import type { EmoteBase } from "./emote-base.ts";
import type { ScreenCtx } from "./screen.ts";

function target(c: ScreenCtx, facing: boolean): { id: number; name: string } | null {
  const emote = c.screens.find((s) => s.name === "emotes") as EmoteBase | undefined;
  const people = emote?.people, session = c.session;
  if (!people || !session || !emote) return null;
  const body = session.own, self = handleIndex(session.ownHandle);
  let best = TRIBE_INVITE_RANGE ** 2, picked = -1;
  for (let i = 0; i < people.count; i++) {
    const id = people.id[i]!;
    if (id === self || !(people.flags[i]! & (F_PLAYER >>> 1)) || (people.cue[i]! & CUE_DEAD)) continue;
    if (session.tribe.team && people.team[i] === session.tribe.team) continue;
    if (facing) {
      if (id !== emote.target) continue;
    } else {
      const d = (people.x[i]! - body.x) ** 2 + (people.y[i]! - body.y) ** 2 + (people.z[i]! - body.z) ** 2;
      if (d > TRIBE_INVITE_RANGE ** 2) continue;
      if (id !== emote.target && d > best) continue;
      best = d;
    }
    picked = i;
    if (id === emote.target) break;
  }
  return picked < 0 ? null : { id: people.id[picked]!, name: people.name[picked]! };
}

export const inviteTarget = (c: ScreenCtx) => target(c, false);
export const facingOwnerTarget = (c: ScreenCtx) => target(c, true);
