// People are heard: each in a voice of the bank chosen from who it is, barking at what it says and does, within its
// cooldowns and a cap on voices at once; a crowd's murmur by how many stand near; another survivor's pain and going out.

import { expect, test } from "bun:test";
import { RemoteSample } from "../../client/core/session.ts";
import { barkOfGesture, barkOfLine } from "../../client/core/sound/barks.ts";
import { BodySounds, type Hear } from "../../client/core/sound/bodies.ts";
import { BARK_CAP, BARK_MS, PEOPLE_LOOPS, PeopleSounds, WALLA_MARKETS, WALLA_PANIC, WALLA_SMALL, WALLA_STREETS, voiceOfRow, type PeopleView } from "../../client/core/sound/people.ts";
import type { OwnedLoop } from "../../client/core/sound/sounds.ts";
import { EMOTE_NUMBER } from "../../shared/anim/emotes.ts";
import { LOOK_AGE, LOOK_BYTES, LOOK_SEX } from "../../shared/anim/look.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { JACKED_OUT, packSeatMove } from "../../shared/anim/reactions.ts";
import { buildProvingHeightfield } from "../../shared/world/proving.ts";
import { makeHandle } from "../../shared/ids.ts";
import { EVENT_SHOT } from "../../shared/net/protocol.ts";
import { KEYS } from "../../shared/sound/cues.ts";
import { MEN, OLD_MEN, OLD_WOMEN, WOMEN, nameSeed, voiceFor } from "../../shared/sound/voices.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const CIVILIAN = reg.index.get("core:civilian")!;
const SURVIVOR = reg.index.get("core:survivor")!;
const RAPTOR = reg.defs.findIndex((d, k) => d?.type === "species" && d.class === "creature" && reg.temper[k] === 2);

interface Said { key: string; entity: number; level: number; lift: number }

/** A world of people about an ear at the origin, and what it hears. */
function street() {
  const remote = new RemoteSample();
  const owners: string[] = [];
  const ownerOf = (id: string): number => (owners.includes(id) ? owners.indexOf(id) : owners.push(id) - 1);
  const people = new PeopleSounds(reg, ownerOf);
  const said: Said[] = [];
  const hear: Hear = (_o, key, entity, _x, _y, _z, lift, level) => said.push({ key: KEYS[key]!.key, entity, level, lift });
  const loops = new Map<number, { key: string; level: number; on: boolean }>();
  const loop: OwnedLoop = (id, _o, key, _x, _y, _z, level, on) => loops.set(id, { key: KEYS[key]!.key, level, on });
  const speech = new Map<number, { gen: number; text: string; at: number }>();
  const view: PeopleView & { talk: { speaker: number } | null } = { ownId: 1, speech, talk: null, outs: [] };
  const st = new AnimState();
  let ms = 0;
  /** Puts a body in row `i`: a person unless `kind` says otherwise, standing unless it moves at `speed` m/s. */
  const put = (i: number, id: number, x: number, z: number, more: { kind?: number; female?: boolean; age?: number; name?: string; speed?: number } = {}): void => {
    remote.count = Math.max(remote.count, i + 1);
    remote.id[i] = id;
    remote.gen[i] = 1;
    remote.kind[i] = more.kind ?? CIVILIAN;
    remote.x[i] = x;
    remote.y[i] = 0;
    remote.z[i] = z;
    remote.name[i] = more.name ?? "";
    remote.hasLook[i] = 1;
    remote.look[i * LOOK_BYTES + LOOK_SEX] = more.female ? 1 : 0;
    remote.look[i * LOOK_BYTES + LOOK_AGE] = Math.round((more.age ?? 0) * 127) & 255;
    st.setMotion(more.speed ?? 0, 0, 0, 0);
    remote.anim[i] = st.pack();
  };
  const frame = (dt = 1000 / 30, night = false): void => {
    ms += dt;
    remote.tick = (ms / 1000) * 30;
    people.update(ms, remote, 0, 1.6, 0, view, night, 0, (k) => k === SURVIVOR, hear, loop);
  };
  const run = (seconds: number): void => {
    for (let t = 0; t < seconds * 30; t++) frame();
  };
  const say = (id: number, text: string): void => void speech.set(id, { gen: 1, text, at: remote.tick });
  return { remote, people, said, loops, view, speech, put, frame, run, say, now: () => ms };
}

test("a voice is chosen from who a person is: the same every time, of its sex, an elder's when old", () => {
  for (let seed = 0; seed < 200; seed++) {
    expect(voiceFor(seed, false)).toBe(voiceFor(seed, false));
    expect(MEN).toContain(voiceFor(seed, false));
    expect(WOMEN).toContain(voiceFor(seed, true));
    expect(OLD_MEN).toContain(voiceFor(seed, false, 0.8));
    expect(OLD_WOMEN).toContain(voiceFor(seed, true, 0.8));
  }
  // Every accent is heard in a crowd of a hundred.
  expect(new Set(Array.from({ length: 100 }, (_, k) => voiceFor(nameSeed(`person ${k}`), false))).size).toBe(MEN.length);
  // A row's voice is by its name where it has one, so a character keeps it after it comes back as another body.
  const s = street();
  s.put(0, 10, 5, 0, { name: "Rosa Diaz", female: true });
  s.put(1, 11, 6, 0, { name: "Rosa Diaz", female: true });
  s.put(2, 12, 7, 0, { female: true, age: 0.9 });
  expect(voiceOfRow(s.remote, 0)).toBe(voiceOfRow(s.remote, 1));
  expect(voiceOfRow(s.remote, 0)).toBe(voiceFor(nameSeed("Rosa Diaz"), true));
  expect(OLD_WOMEN).toContain(voiceOfRow(s.remote, 2));
});

test("lines and gestures map to barks: catalogue lines by their kind, others by their words and how they end", () => {
  const lines: [string, string][] = [
    ["Hey!", "greet"], ["Run!", "flee"], ["Help! Somebody help!", "help"], ["Watch it!", "annoyed"], ["Enjoy! Anything else?", "deal"],
    ["Thank you! Take this.", "thanks"], ["I know who you are. Go away.", "decline"], ["Can't stop, sorry.", "decline"],
    ["Is this South Beach?", "question"], ["Take my jerky and go!", "help"], ["Oh my god!", "surprise"],
    // Lines no catalogue holds: a card's, a planner's.
    ["Whoa, did you see that?", "question"], ["That was close!", "surprise"], ["Lovely weather.", "chatter"], ["Somebody help me", "help"],
  ];
  for (const [text, bark] of lines) expect(`${text} ${barkOfLine(text)}`).toBe(`${text} ${bark}`);
  const gestures: [string, string | null][] = [["wave", "greet"], ["thumbs_up", "deal"], ["nod", "yes"], ["head_shake", "no"], ["laugh", "laugh"], ["cower", "scream"], ["point", null]];
  for (const [emote, bark] of gestures) expect(barkOfGesture(EMOTE_NUMBER.get(emote)!)).toBe(bark as never);
});

test("a person barks at a line said, a talk opened, a trade, its end, a run from shots and a blow, at its head", () => {
  const s = street();
  s.put(0, 20, 3, 0, { name: "Vendor" });
  s.put(1, 21, -10, 10, { name: "Walker" });
  s.run(1);
  const voice = voiceOfRow(s.remote, 0);
  // A scene begins with a question.
  s.say(21, "Which way is the beach?");
  s.run(0.2);
  expect(s.said.map((x) => x.key)).toEqual([`person/question/${voiceOfRow(s.remote, 1)}`]);
  expect(s.said[0]!.lift).toBeCloseTo(1.6);
  s.said.length = 0;
  // The player opens a talk: a greeting. A trade: a thumbs up and a deal. The talk ends: thanks, after the deal.
  s.view.talk = { speaker: makeHandle(20, 1) };
  s.run(0.5);
  s.remote.emote[0] = EMOTE_NUMBER.get("thumbs_up")!;
  s.run(0.1);
  s.view.talk = null;
  s.run(4);
  expect(s.said.map((x) => x.key)).toEqual(["greet", "deal", "thanks"].map((b) => `person/${b}/${voice}`));
  s.said.length = 0;
  // Another talk, ended with nothing bought and a wave: a goodbye, and the wave is no greeting.
  s.remote.emote[0] = 0;
  s.run(5);
  s.view.talk = { speaker: makeHandle(20, 1) };
  s.run(3);
  s.view.talk = null;
  s.remote.emote[0] = EMOTE_NUMBER.get("wave")!;
  s.run(3);
  expect(s.said.map((x) => x.key)).toEqual(["greet", "bye"].map((b) => `person/${b}/${voice}`));
  s.said.length = 0;
  // Shots close by, and the walker runs: it screams. A blow lands on the vendor: it cries out.
  s.run(5);
  s.people.absorb([{ kind: EVENT_SHOT, x: -8, z: 10 }], [], [{ id: 20, strength: 0.5 }]);
  s.put(1, 21, -10, 10, { name: "Walker", speed: 5.5 });
  s.run(0.2);
  expect(s.said.map((x) => x.key).sort()).toEqual([`person/hurt/${voice}`, `person/scream/${voiceOfRow(s.remote, 1)}`].sort());
  s.said.length = 0;
  // A shot further off: a cry to flee, from one that starts to run.
  s.put(2, 22, 20, -5, { name: "Jogger" });
  s.run(6);
  s.people.absorb([{ kind: EVENT_SHOT, x: 0, z: -5 }], [], []);
  s.put(2, 22, 20, -5, { name: "Jogger", speed: 5.5 });
  s.run(0.2);
  expect(s.said.map((x) => x.key)).toEqual([`person/flee/${voiceOfRow(s.remote, 2)}`]);
});

test("a person waits between barks, a voice is not heard twice at once, and a crowd is a few voices", () => {
  const s = street();
  s.put(0, 30, 2, 0);
  s.run(1);
  s.say(30, "Hey!");
  s.run(0.5);
  s.say(30, "Morning.");
  s.run(0.5);
  expect(s.said.length).toBe(1);
  s.run(4);
  s.say(30, "Oh, hi.");
  s.run(0.2);
  expect(s.said.length).toBe(2);
  // Twenty people shout at once: as many voices as the cap.
  // Four metres apart, so none chatters to another.
  const t = street();
  for (let k = 0; k < 20; k++) t.put(k, 100 + k, (k % 5) * 4 - 8, 4 + Math.floor(k / 5) * 4, { name: `shouter ${k}`, female: k % 2 === 1 });
  t.run(1);
  for (let k = 0; k < 20; k++) t.say(100 + k, "Look at that!");
  t.run(0.1);
  expect(t.said.length).toBe(BARK_CAP);
  // As those end, more may speak; a person whose voice another just used waits for it.
  t.run(BARK_MS / 1000);
  for (let k = 0; k < 20; k++) t.say(100 + k, "Oh my god!");
  t.run(0.1);
  expect(t.said.length).toBe(BARK_CAP * 2);
  const twins = street();
  const a = { name: "", female: false }, b = { ...a };
  // Two names that give one voice.
  let n = 0;
  while (voiceFor(nameSeed(`twin ${n}`), false) !== voiceFor(nameSeed("twin a"), false) || `twin ${n}` === "twin a") n++;
  twins.put(0, 40, 2, 0, { ...a, name: "twin a" });
  twins.put(1, 41, -2, 0, { ...b, name: `twin ${n}` });
  twins.run(1);
  twins.say(40, "Look at that!");
  twins.say(41, "Look at that!");
  twins.run(0.1);
  expect(twins.said.length).toBe(1);
});

test("two people standing together chatter now and then, about half of it in no tongue", () => {
  const s = street();
  s.put(0, 50, 4, 4);
  s.put(1, 51, 5, 5);
  // One alone, and one walking past, say nothing.
  s.put(2, 52, -15, 0);
  s.put(3, 53, -10, 10, { speed: 1.5 });
  s.run(600);
  const keys = s.said.map((x) => x.key);
  expect(s.said.every((x) => x.entity === 50 || x.entity === 51)).toBe(true);
  expect(keys.length).toBeGreaterThan(40);
  const gibberish = keys.filter((k) => k.startsWith("person/gibberish/")).length;
  expect(gibberish / keys.length).toBeWithin(0.35, 0.65);
  expect(keys.length - gibberish).toBe(keys.filter((k) => k.startsWith("person/chatter/")).length);
  // Each chatters quieter than a call, and never over the other.
  expect(s.said.every((x) => x.level < 1)).toBe(true);
});

test("the crowd's murmur follows how many people are near and how near, and fades when none are", () => {
  const s = street();
  const layer = (): number => [WALLA_SMALL, WALLA_STREETS, WALLA_MARKETS, WALLA_PANIC].find((l) => s.loops.get(PEOPLE_LOOPS + l)?.on) ?? -1;
  s.frame();
  expect(layer()).toBe(-1);
  const levels: number[] = [];
  for (const [n, want] of [[1, -1], [3, WALLA_SMALL], [8, WALLA_STREETS], [20, WALLA_MARKETS]] as const) {
    for (let k = 0; k < n; k++) s.put(k, 200 + k, 3 + (k % 5), 3 + Math.floor(k / 5));
    s.frame();
    expect(`${n} ${layer()}`).toBe(`${n} ${want}`);
    if (want >= 0) levels.push(s.people.walla.level);
  }
  expect(levels[0]!).toBeLessThan(levels[1]!);
  expect(levels[1]!).toBeLessThan(levels[2]!);
  expect(s.loops.get(PEOPLE_LOOPS + WALLA_MARKETS)!.key).toBe("walla/market/day");
  // By night, quieter.
  const day = s.people.walla.level;
  s.frame(1000 / 30, true);
  expect(s.loops.get(PEOPLE_LOOPS + WALLA_MARKETS)!.key).toBe("walla/market/night");
  expect(s.people.walla.level).toBeLessThan(day);
  // Farther off, quieter; all gone, nothing.
  for (let k = 0; k < 20; k++) s.put(k, 200 + k, 20 + (k % 5), 3);
  s.frame();
  expect(s.people.walla.level).toBeLessThan(day);
  s.remote.count = 0;
  s.frame();
  expect(layer()).toBe(-1);
  expect([...s.loops.values()].every((l) => !l.on)).toBe(true);
  // People running from shots: panic.
  for (let k = 0; k < 4; k++) s.put(k, 300 + k, 3 + k, 3);
  s.run(1);
  s.people.absorb([{ kind: EVENT_SHOT, x: 5, z: 3 }], [], []);
  for (let k = 0; k < 4; k++) s.put(k, 300 + k, 3 + k, 3, { speed: 6 });
  s.frame();
  expect(layer()).toBe(WALLA_PANIC);
});

test("the player's own lines and every survivor's are not voiced; another survivor's pain and going out are, in its voice", () => {
  const s = street();
  s.put(0, 1, 0, 0, { kind: SURVIVOR });
  s.put(1, 60, 5, 0, { kind: SURVIVOR, female: true });
  s.run(1);
  s.say(1, "Hello there!");
  s.say(60, "Help me!");
  s.run(0.5);
  expect(s.said).toEqual([]);
  // A blow on another survivor and on the player: only the other's is heard here, placed at its head.
  s.people.absorb([], [], [{ id: 60, strength: 0.7 }, { id: 1, strength: 0.7 }]);
  s.run(0.1);
  s.view.outs!.push({ id: 60, out: true }, { id: 1, out: true }, { id: 60, out: false });
  s.run(0.1);
  expect(s.said.map((x) => [x.key, x.entity])).toEqual([["voice/female/hurt/other", 60], ["voice/female/knocked_out/other", 60]]);
  expect(s.view.outs).toEqual([]);
});

test("a person walks as a survivor does: its steps are heard, but its gestures speak only in its own voice", () => {
  const heard: string[] = [];
  const hear: Hear = (_o, key) => heard.push(KEYS[key]!.key);
  const b = new BodySounds();
  const remote = new RemoteSample();
  const st = new AnimState();
  const hf = buildProvingHeightfield();
  const z = 380;
  remote.count = 1;
  remote.id[0] = 70;
  remote.kind[0] = CIVILIAN;
  remote.z[0] = z;
  st.setMotion(2.5, 0, 0, 0);
  remote.anim[0] = st.pack();
  remote.emote[0] = EMOTE_NUMBER.get("wave")!;
  let x = 380;
  for (let k = 0; k < 60; k++) {
    x += 2.5 / 30;
    remote.x[0] = x;
    remote.y[0] = hf.heightAt(x, z);
    b.update(1 / 30, remote, hf, 380, hf.heightAt(380, z) + 1.6, z, -1, null, false, 0, () => false, hear, (k) => k === CIVILIAN);
  }
  expect(heard.filter((h) => h.startsWith("step/")).length).toBeGreaterThan(2);
  expect(heard.some((h) => h.startsWith("voice/"))).toBe(false);
});

test("a hunter near a person that runs is a danger as shots are", () => {
  const s = street();
  s.put(0, 80, 5, 5);
  s.put(1, 81, 9, 5, { kind: RAPTOR });
  s.run(1);
  s.put(0, 80, 5, 5, { speed: 6 });
  s.run(0.1);
  expect(s.said.map((x) => x.key)).toEqual([`person/scream/${voiceOfRow(s.remote, 0)}`]);
});

test("a person pulled from its seat cries out in its own voice, angry or for help", () => {
  const s = street();
  s.put(0, 90, 4, 0);
  s.put(1, 91, -4, 0);
  s.run(1);
  s.remote.react[0] = s.remote.react[1] = packSeatMove(JACKED_OUT, 90, 1);
  s.run(0.5);
  expect(s.said.map((x) => x.key).sort()).toEqual([`person/annoyed/${voiceOfRow(s.remote, 0)}`, `person/help/${voiceOfRow(s.remote, 1)}`].sort());
});
