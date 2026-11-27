// Who said a line aloud: the server names the body in S_CHAT, and the client keeps the line by that body for its bubble.

import { expect, test } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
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
