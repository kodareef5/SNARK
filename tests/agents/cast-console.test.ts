import { expect, test } from "bun:test";
import { sceneNamed } from "../../server/commands/cast.ts";
import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import { camp, look, survivor } from "../kit/kit.ts";

test("cast from the console: on, a crowd where you look, who one is, and clearing it", () => {
  const { h } = camp();
  const ana = survivor(h, "Ana");
  expect(h.say(ana, "cast")[0]).toMatch(/^Cast is off: 0 people/);
  expect(h.say(ana, "cast here busy")[0]).toMatch(/^the region about \d+, \d+ is busy \(.+, set by an admin\): 200 people in a view there, before activity$/);
  expect(h.say(ana, "cast")[0]).toContain("Here: busy (");
  expect(h.say(ana, "cast here auto")[0]).toContain("by its places and the hour");
  expect(h.say(ana, "cast here loud")[0]).toBe("a level is one of none, rare, slow, medium, busy, or auto");
  expect(h.say(ana, "cast play beach 20 now")[0]).toBe("Cast is off: cast on first");
  expect(h.say(ana, "cast on")[0]).toContain("Cast is on");
  const played = h.say(ana, "cast play beach 20 doing=dance now")[0]!;
  expect(played).toMatch(/^Beach crowd: 20 people there now, \d+ m away \(.*doing=dance.*\); story s\d+$/);
  h.run(3000);
  // The director plays scenes of its own about her too.
  expect(h.say(ana, "cast")[0]).toMatch(/^Cast is on: \d+ people out of 400 at most\. Here: (none|rare|slow|medium|busy) \(.+, by its places and the hour\), asking \d+ within 150 m of you, \d+ there and \d+ walking \(100 at most\)\. \d+ scenes? playing near you; [\d.]+ ms a tick; \d+% of your updates late; the governor asks 100%: nothing is over budget\.$/);
  // Look at one of them and ask who it is.
  const cast = h.host.cast, body = cast.stage.list()[0]!;
  look(h, ana, h.host.records.entOf.get(body.pid)!);
  const who = h.say(ana, "cast who").join("\n");
  expect(who).toContain("in Beach crowd");
  expect(who).toContain("doing=dance");
  expect(who).toContain("has not met you");
  expect(h.say(ana, "cast clear 400")[0]).toMatch(/^ended \d+ scenes? within 400 m: their people walk off$/);
  expect(h.say(ana, "cast clear 400")[0]).toBe("no scene is playing within 400 m");
});

test("cast play explains a bad scene, choice or count in plain words", () => {
  const { h } = camp();
  const ana = survivor(h, "Ana");
  h.say(ana, "cast on");
  expect(h.say(ana, "cast play nothing")[0]).toBe('no scene "nothing": cast list names them');
  expect(h.say(ana, "cast play beach vibe=rave")[0]).toBe("vibe is one of lazy, party");
  expect(h.say(ana, "cast play beach mood=sad")[0]).toContain("has no choice mood");
  expect(h.say(ana, "cast play beach 9000")[0]).toContain("not a count from 1 to 400");
  expect(h.say(ana, "cast play lost_family")[0]).toContain("Lost tourists is a placeholder still");
  expect(h.say(ana, "cast list beach")[0]).toMatch(/^beach_crowd: Beach crowd, 20 to 200 people/);
  const world = h.host.cast.cast.world;
  world.defended = () => true;
  world.exposure = () => 8;
  expect(h.say(ana, "cast play beach")[0]).toContain("Turrets cover");
  expect(h.say(ana, "cast play beach now")[0]).toContain("there now");
});

test("a scene is named by id, by id without its pack, by name, or by a part only it has", () => {
  const scenes = CAST_CATALOGUE.scenes;
  expect((sceneNamed(scenes, "cast:jog_by") as { id: string }).id).toBe("cast:jog_by");
  expect((sceneNamed(scenes, "flash_mob") as { id: string }).id).toBe("cast:flash_mob");
  expect((sceneNamed(scenes, "Food cart") as { id: string }).id).toBe("cast:cart_queue");
  expect(sceneNamed(scenes, "gang")).toContain("say which");
});
