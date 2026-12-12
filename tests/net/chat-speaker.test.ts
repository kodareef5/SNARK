// Who said a line aloud: the server names the body in S_CHAT, and the client keeps the line by that body for its bubble.

import { expect, test } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import { COMPANION } from "../../client/core/speech.ts";
import { EE_RANGE } from "../../server/ee/ee.ts";
import { LOCAL_RANGE } from "../../server/chat.ts";
import { handleIndex } from "../../shared/ids.ts";
import { TEXT_GLOBAL, TEXT_LOCAL } from "../../shared/net/protocol.ts";
import { flatGround } from "../fixtures/arena.ts";
import { Harness } from "../fixtures/net.ts";

function pair() {
  const h = new Harness({}, 1, 60, { dev: true });
  const ada = h.join("ada");
  const bob = h.join("bob");
  h.run(600);
  for (const s of [ada, bob]) h.say(s, "enablecheats");
  const g = flatGround(h, 16, 24);
  h.say(ada, `tp ${g.x + 8} ${g.z + 4}`);
  h.say(bob, `tp ${g.x + 8} ${g.z + 6}`);
  h.run(300);
  return { h, ada, bob, g };
}

const last = (s: ClientSession) => s.log[s.log.length - 1]!;

test("a survivor's local line names their body, and a global line names none", () => {
  const { h, ada, bob } = pair();
  const body = h.host.game.world.ents.handleOf(h.client(ada)!.ent);
  ada.chat(TEXT_LOCAL, "over here");
  h.run(300);
  expect(last(bob)).toMatchObject({ channel: TEXT_LOCAL, speaker: body });
  expect(bob.speech.get(handleIndex(body))?.text).toBe("over here");
  ada.chat(TEXT_GLOBAL, "hello all");
  h.run(300);
  expect([last(bob).text, "speaker" in last(bob)]).toEqual(["ada: hello all", false]);
  expect(bob.speech.get(handleIndex(body))?.text).toBe("over here");
});

test("one of the world's people speaks from the body of its name where it stands", () => {
  const { h, bob, g } = pair();
  const ents = h.host.game.world.ents;
  // Two of one name: the line is the one's that stands where it is said.
  const one = h.host.spawnCreature("core:dodo", g.x + 4, g.z + 8, 1);
  const two = h.host.spawnCreature("core:dodo", g.x + 12, g.z + 8, 1);
  for (const e of [one, two]) ents.setLook(e, 1, null, "Scout");
  h.run(100);
  expect(h.host.chat.npcSay("Scout", ents.x[two]!, ents.y[two]!, ents.z[two]!, "anyone about?")).toBe(2);
  h.run(300);
  expect(last(bob)).toMatchObject({ text: "Scout: anyone about?", speaker: ents.handleOf(two) });
  expect([...bob.speech.keys()]).toContain(two);
  // Said where no body of that name stands, it is still heard, from no one.
  h.host.chat.npcSay("Scout", g.x + 8, ents.y[two]!, g.z + 2, "who said that?");
  h.run(300);
  expect([last(bob).text, "speaker" in last(bob)]).toEqual(["Scout: who said that?", false]);
});

test("a companion's line is its owner's to read and a bubble to those near; further off it is nothing", () => {
  const { h, ada, bob, g } = pair();
  const cid = h.join("cid");
  h.run(600);
  h.say(cid, "enablecheats");
  // Bob stands 20 m from ada, and cid 45 m: within what local chat carries, past what a companion's line does.
  expect([20 < EE_RANGE, 45 > EE_RANGE, 45 < LOCAL_RANGE]).toEqual([true, true, true]);
  h.say(bob, `tp ${g.x + 8} ${g.z + 24}`);
  h.say(cid, `tp ${g.x + 8} ${g.z + 49}`);
  h.run(300);
  const body = h.host.game.world.ents.handleOf(h.client(ada)!.ent), at = handleIndex(body) + COMPANION;
  const rows = (s: ClientSession): number => s.log.filter((l) => l.text.startsWith("Sir. EE: ")).length;
  expect(h.say(ada, "ee call")).toHaveLength(1);
  h.run(300);
  // The owner has the row, said by its own body's companion, and the bubble kept apart from its own.
  expect(last(ada)).toMatchObject({ channel: TEXT_LOCAL, speaker: body, companion: true });
  expect([last(ada).text.startsWith("Sir. EE: "), ada.speech.get(at)?.text, ada.speech.has(handleIndex(body))]).toEqual([true, last(ada).text.slice(9), false]);
  expect([rows(bob), bob.speech.get(at)?.text]).toEqual([0, last(ada).text.slice(9)]);
  expect([rows(cid), cid.speech.size]).toEqual([0, 0]);
  // What the survivor says itself is a row for all three, and a bubble of its own beside the companion's.
  ada.chat(TEXT_LOCAL, "over here");
  h.run(300);
  expect([last(bob).text, last(cid).text, bob.speech.get(handleIndex(body))?.text, bob.speech.has(at)]).toEqual(["ada: over here", "ada: over here", "over here", true]);
});
