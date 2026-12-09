// The music director: the track follows what the player does (under water, on a ride), the danger, and the place and
// the hour; the layer follows how near the danger is, rising on a bar line and stepping down slowly; calm music plays a
// pass and rests; the theme greets and the lament mourns once; a menu plays the title; stingers duck the music.

import { expect, test } from "bun:test";
import { Rng } from "../../shared/rng.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { ZONE_TORSO } from "../../shared/anim/human.ts";
import { EVENT_HIT } from "../../shared/net/protocol.ts";
import { V_COUNT, Vitals } from "../../shared/sim/vitals.ts";
import { ACT_HOLD, ACT_NONE, ACT_SWING, HOLD_HANDS, HOLD_RIFLE } from "../../shared/sim/weapon.ts";
import { RemoteSample, type CombatEvent } from "../../client/core/session.ts";
import { MusicDirector, type MusicPlan, type MusicState, type MusicTrack } from "../../client/core/sound/music.ts";
import { Sounds, type SoundProducer, type SoundView } from "../../client/core/sound/sounds.ts";
import { ArmedThreats } from "../../client/core/sound/threats.ts";
import { flatWorld } from "../fixtures/world.ts";

const LAYERS = ["calm", "tense", "combat", "climax"];
const track = (id: string, layers: readonly string[], bpm = 90, seconds = 120): MusicTrack => ({ id, bpm, seconds, layers });
/** The eleven tracks the game had before the score. */
const OLD: MusicTrack[] = [
  { id: "dawn", bpm: 80, seconds: 120, layers: ["theme", "full"], once: true },
  track("dread", LAYERS, 96),
  track("primeval", LAYERS),
  track("nightfall", LAYERS, 80),
  track("hunted", ["tense", "combat", "climax"], 140),
  track("apex", ["tense", "combat", "climax"], 110),
  track("shoreline", ["calm", "tense", "combat"], 84),
  track("ruins", LAYERS),
  track("deep", ["calm", "tense"], 60),
  track("hearth", ["calm", "tense"], 80),
  { id: "last_breath", bpm: 60, seconds: 45, layers: ["lament"], once: true },
];
const STINGS = ["tame", "kill", "supply", "ufo", "ion", "discover"].map((s) => track(`sting_${s}`, ["hit"], 120, 8));
/** The score's new tracks, then the old. */
const SCORE: MusicTrack[] = [
  track("title", ["theme", "menu"], 72, 90),
  track("stalk", LAYERS, 96),
  track("onslaught", ["tense", "combat", "climax"], 150),
  track("abyss", ["calm", "tense", "combat"], 60),
  track("city_day", ["calm", "tense", "combat"]),
  track("camp", ["calm", "tense"], 80),
  track("drive", ["calm", "tense", "combat"], 120),
  track("flight", ["calm", "tense", "combat"], 110),
  track("skate", ["calm", "combat"], 120),
  track("city_night", LAYERS, 84),
  track("wilds", LAYERS),
  track("tek", ["calm", "tense", "combat"], 100),
  ...STINGS,
  ...OLD,
];
const noDawn = (list: MusicTrack[]) => list.filter((t) => t.id !== "dawn");

function calm(): MusicState {
  return { alive: true, menu: false, place: "grass", night: false, city: false, travel: "", tek: false, home: false, hunters: 0, chasers: 0, apex: false, sinceHurt: Infinity, sinceFight: Infinity, health: 1 };
}

/** A director and a runner that steps it `seconds` at `fps`. */
function director(list: MusicTrack[], seed = 1, fps = 60) {
  const d = new MusicDirector(list, new Rng(seed));
  let now = 0;
  const run = (s: MusicState, seconds: number): MusicPlan => {
    for (let k = 0; k < seconds * fps; k++) d.update((now += 1000 / fps), s);
    return d.plan;
  };
  return { d, run, now: () => now };
}

test("intensity: a hunter is tense, a chase or fight combat, near death the climax", () => {
  expect(MusicDirector.intensity(calm())).toBe(0);
  expect(MusicDirector.intensity({ ...calm(), hunters: 2 })).toBe(1);
  expect(MusicDirector.intensity({ ...calm(), hunters: 2, chasers: 1 })).toBe(2);
  expect(MusicDirector.intensity({ ...calm(), sinceHurt: 3 })).toBe(2);
  expect(MusicDirector.intensity({ ...calm(), sinceFight: 20 })).toBe(0);
  expect(MusicDirector.intensity({ ...calm(), sinceHurt: 1, health: 0.2 })).toBe(3);
  expect(MusicDirector.intensity({ ...calm(), hunters: 1, chasers: 1, apex: true })).toBe(3);
});

test("the old eleven: the track follows the place, the hour and the danger", () => {
  const d = new MusicDirector(OLD, new Rng(1));
  expect(d.choose(calm(), 0)).toBe("primeval");
  expect(d.choose({ ...calm(), place: "beach" }, 0)).toBe("shoreline");
  expect(d.choose({ ...calm(), night: true }, 0)).toBe("nightfall");
  expect(d.choose({ ...calm(), home: true }, 0)).toBe("hearth");
  expect(d.choose({ ...calm(), place: "ruins" }, 0)).toBe("ruins");
  expect(d.choose({ ...calm(), city: true, night: true }, 0)).toBe("nightfall");
  expect(d.choose({ ...calm(), place: "under" }, 2)).toBe("deep");
  expect(d.choose({ ...calm(), hunters: 1 }, 1)).toBe("dread");
  expect(d.choose({ ...calm(), hunters: 1, chasers: 1 }, 2)).toBe("hunted");
  expect(d.choose({ ...calm(), hunters: 1, apex: true }, 1)).toBe("apex");
  expect(d.choose({ ...calm(), alive: false }, 0)).toBe("last_breath");
});

test("the score: travel, city, Tek and base each pick their own track", () => {
  const d = new MusicDirector(SCORE, new Rng(1));
  expect(d.choose(calm(), 0)).toBe("wilds");
  expect(d.choose({ ...calm(), night: true }, 0)).toBe("nightfall");
  expect(d.choose({ ...calm(), place: "sea" }, 0)).toBe("shoreline");
  expect(d.choose({ ...calm(), city: true }, 0)).toBe("city_day");
  expect(d.choose({ ...calm(), place: "ruins" }, 0)).toBe("city_day");
  expect(d.choose({ ...calm(), city: true, night: true }, 0)).toBe("city_night");
  expect(d.choose({ ...calm(), tek: true }, 0)).toBe("tek");
  expect(d.choose({ ...calm(), home: true }, 0)).toBe("camp");
  expect(d.choose({ ...calm(), home: true, tek: true }, 0)).toBe("camp");
  expect(d.choose({ ...calm(), travel: "drive" }, 0)).toBe("drive");
  expect(d.choose({ ...calm(), travel: "flight", night: true }, 0)).toBe("flight");
  expect(d.choose({ ...calm(), travel: "skate", city: true }, 0)).toBe("skate");
  // A ride and the deep hold their own pieces through danger.
  expect(d.choose({ ...calm(), travel: "drive", hunters: 2, chasers: 1 }, 2)).toBe("drive");
  expect(d.choose({ ...calm(), place: "under", hunters: 1, chasers: 1 }, 2)).toBe("abyss");
  expect(d.choose({ ...calm(), hunters: 1 }, 1)).toBe("stalk");
  expect(d.choose({ ...calm(), hunters: 1, chasers: 1 }, 2)).toBe("onslaught");
  expect(d.choose({ ...calm(), hunters: 1, apex: true }, 1)).toBe("apex");
  expect(d.choose({ ...calm(), alive: false, menu: true }, 0)).toBe("title");
});

test("missing tracks are skipped: never a track music.json does not list", () => {
  const states: MusicState[] = [];
  for (const place of ["beach", "jungle", "grass", "sea", "under", "ruins"] as const)
    for (const travel of ["", "drive", "flight", "skate"] as const)
      for (const flag of [0, 1, 2, 3, 4, 5, 6, 7])
        states.push({ ...calm(), place, travel, night: (flag & 1) !== 0, city: (flag & 2) !== 0, tek: (flag & 4) !== 0, home: flag > 4, hunters: flag & 3, chasers: flag >> 2, apex: flag === 7, alive: flag !== 6, menu: place === "sea" });
  const few = SCORE.filter((t) => ["wilds", "drive", "stalk"].includes(t.id));
  for (const list of [OLD, few]) {
    const ids = new Set(list.map((t) => t.id));
    const d = new MusicDirector(list, new Rng(4));
    for (const s of states) {
      const id = d.choose(s, MusicDirector.intensity(s));
      expect(id === "" || ids.has(id)).toBe(true);
    }
  }
  const old = new MusicDirector(OLD, new Rng(1));
  expect(old.choose({ ...calm(), travel: "drive" }, 0)).toBe("primeval");
  expect(old.choose({ ...calm(), city: true }, 0)).toBe("ruins");
  expect(old.choose({ ...calm(), tek: true }, 0)).toBe("primeval");
  expect(old.choose({ ...calm(), alive: false, menu: true }, 0)).toBe("");
  const some = new MusicDirector(few, new Rng(1));
  expect(some.choose({ ...calm(), night: true, place: "beach" }, 0)).toBe("wilds");
  expect(some.choose({ ...calm(), travel: "flight" }, 0)).toBe("wilds");
  expect(some.choose({ ...calm(), hunters: 1, chasers: 1, apex: true }, 3)).toBe("stalk");
  expect(some.choose({ ...calm(), alive: false }, 0)).toBe("");
});

test("the theme greets once; a chase cuts it, and its piece stays while hunters do", () => {
  const { d, run } = director(OLD);
  expect(run(calm(), 1).track).toBe("dawn");
  expect(d.plan.gains).toEqual([1, 0]);
  expect(run({ ...calm(), hunters: 2, chasers: 1 }, 0.1).track).toBe("hunted");
  expect(d.plan.gains.indexOf(1)).toBe(1);
  expect(run({ ...calm(), hunters: 1 }, 1).track).toBe("hunted");
});

test("danger rises to its layer on a bar line and steps down one each 12 s", () => {
  const { d, run } = director(noDawn(OLD));
  expect(run({ ...calm(), hunters: 1 }, 1).track).toBe("dread");
  expect(d.plan.gains.indexOf(1)).toBe(1);
  run({ ...calm(), hunters: 1, sinceHurt: 0 }, (4 * 60) / 96 + 0.1);
  expect(d.plan.gains.indexOf(1)).toBe(2);
  run({ ...calm(), hunters: 1 }, 10);
  expect(d.plan.gains.indexOf(1)).toBe(2);
  run({ ...calm(), hunters: 1 }, 4);
  expect(d.plan.gains.indexOf(1)).toBe(1);
});

test("calm music plays a pass and rests a minute or more; danger breaks the rest", () => {
  const { run } = director(noDawn(OLD), 2, 30);
  expect(run(calm(), 1).track).toBe("primeval");
  expect(run(calm(), 121).track).toBe("");
  expect(run(calm(), 40).track).toBe("");
  expect(run({ ...calm(), hunters: 1 }, 0.1).track).toBe("dread");
});

test("a ride begun brings its piece at once, which rises in a fight", () => {
  const { d, run } = director(noDawn(SCORE));
  expect(run(calm(), 1).track).toBe("wilds");
  expect(run({ ...calm(), travel: "drive" }, 0.1).track).toBe("drive");
  expect(run({ ...calm(), travel: "drive", hunters: 2, chasers: 1 }, 2.1).track).toBe("drive");
  expect(d.plan.gains.indexOf(1)).toBe(2);
});

test("under water abyss plays and rises to its combat layer in a fight", () => {
  const { d, run } = director(noDawn(SCORE));
  expect(run({ ...calm(), place: "under" }, 1).track).toBe("abyss");
  expect(d.plan.gains.indexOf(1)).toBe(0);
  expect(run({ ...calm(), place: "under", hunters: 1, chasers: 1 }, 4.1).track).toBe("abyss");
  expect(d.plan.gains.indexOf(1)).toBe(2);
});

test("a death is mourned once with the lament, which plays to its end", () => {
  const { d, run } = director(noDawn(OLD), 3, 30);
  run({ ...calm(), hunters: 2, chasers: 1 }, 2);
  expect(run({ ...calm(), alive: false }, 1).track).toBe("last_breath");
  expect(d.plan.loop).toBe(false);
  expect(run({ ...calm(), alive: false }, 30).track).toBe("last_breath");
  expect(run({ ...calm(), alive: false }, 20).track).toBe("");
});

test("a menu plays the title's menu layer, looped, until a body comes into play", () => {
  const { d, run } = director(SCORE);
  const menu = { ...calm(), alive: false, menu: true };
  expect(run(menu, 1).track).toBe("title");
  expect(d.plan.gains).toEqual([0, 1]);
  expect(d.plan.loop).toBe(true);
  expect(run(menu, 100).track).toBe("title");
  expect(run(calm(), 0.1).track).toBe("dawn");
  const late = director(noDawn(SCORE));
  late.run(menu, 1);
  expect(late.run(calm(), 0.1).track).toBe("wilds");
});

test("a stinger is planned once, ducks the music while it plays, then waits", () => {
  const { d, run, now } = director(noDawn(SCORE));
  expect(d.sting("sting_tame", now())).toBe(false);
  run(calm(), 1);
  expect(d.sting("sting_tame", now())).toBe(true);
  expect(d.plan.sting).toBe("sting_tame");
  expect(d.plan.stingLayer).toBe("hit");
  expect(d.plan.stings).toBe(1);
  expect(run(calm(), 0.1).duck).toBeCloseTo(0.35);
  expect(d.plan.gains).toContain(1);
  expect(d.sting("sting_kill", now())).toBe(false);
  expect(d.sting("sting_nothing", now() + 60_000)).toBe(false);
  expect(run(calm(), 8).duck).toBe(1);
  expect(d.sting("sting_kill", now())).toBe(true);
  expect(d.plan.stings).toBe(2);
});

test("others' weapons on the player count; tribe mates, the dead and misses do not", () => {
  const remote = new RemoteSample();
  const st = new AnimState();
  const add = (x: number, z: number, yaw: number, act: number, hold: number, team = 0, flags = 0): void => {
    const i = remote.count++;
    st.setAction(act, hold, 1);
    remote.id[i] = 10 + i;
    remote.kind[i] = 1;
    remote.x[i] = x;
    remote.z[i] = z;
    remote.yaw[i] = yaw;
    remote.anim[i] = st.pack();
    remote.cue[i] = 0;
    remote.team[i] = team;
    remote.flags[i] = flags;
  };
  add(0, 20, Math.PI, ACT_NONE, HOLD_RIFLE);
  add(0, -60, 0, ACT_HOLD, HOLD_RIFLE);
  add(0, 3, Math.PI, ACT_SWING, HOLD_HANDS);
  add(0, 50, Math.PI, ACT_NONE, HOLD_RIFLE);
  add(6, 20, Math.PI, ACT_HOLD, HOLD_RIFLE);
  add(0, -20, Math.PI, ACT_HOLD, HOLD_RIFLE);
  add(0, 20, Math.PI, ACT_HOLD, HOLD_RIFLE, 4);
  add(0, 20, Math.PI, ACT_HOLD, HOLD_RIFLE, 0, 8);
  const armed = new ArmedThreats();
  armed.update(remote, 99, 4, 0, 0, 0, (kind) => kind === 1);
  expect(armed.aiming).toBe(3);
  expect(armed.firing).toBe(2);
});

const world = flatWorld(1);
const SURVIVOR = world.reg.defs.findIndex((d) => d?.type === "species" && (d as { class?: string }).class === "survivor");

/** A Sounds with the score, a player standing at the origin, and a runner of its frames. */
function rig(list = noDawn(SCORE)) {
  const sounds = new Sounds({}, null, world.reg, () => null);
  sounds.setMusic(list);
  const remote = new RemoteSample();
  const volumes = { master: 1, effects: 1, ambience: 1, music: 1, interface: 1 };
  let now = 0;
  let plan: MusicPlan | null = null;
  const sink = { running: true, apply: (p: { music: MusicPlan | null }) => void (plan = p.music) };
  const run = (v: SoundView, seconds: number): MusicPlan | null => {
    for (let k = 0; k < Math.max(1, seconds * 30); k++) sounds.frame(sink, (now += 1000 / 30), remote, world.hf, { x: 0, y: 1.6, z: 0, yaw: 0, pitch: 0 }, volumes, v);
    return plan;
  };
  return { sounds, remote, volumes, run };
}

function view(extra: Partial<SoundView> = {}, alive = true): SoundView {
  const vitals = new Vitals();
  vitals.max.fill(100, 0, V_COUNT);
  vitals.value.fill(100, 0, V_COUNT);
  return { ownId: 1, body: null, hour: 12, trees: () => 0, own: { alive, x: 0, y: 0, z: 0, act: 0, actTicks: 0, held: 0, female: false, vitals, tick: 0, level: 1, engrams: 0 }, ...extra };
}

test("the sounds hear a ride, the player's base and Tek near, and a menu", () => {
  expect(rig().run(view({ ride: { way: "car", speed: 10 } }), 1)?.track).toBe("drive");
  expect(rig().run(view({ ride: { way: "car", speed: 1 } }), 1)?.track).toBe("wilds");
  expect(rig().run(view({ ride: { way: "air", speed: 0 } }), 1)?.track).toBe("flight");
  expect(rig().run(view({ ride: { way: "board", speed: 6 } }), 1)?.track).toBe("skate");
  expect(rig().run(view({ built: (_x, _z, _r, out) => void (out.own = 5) }), 1)?.track).toBe("camp");
  expect(rig().run(view({ built: (_x, _z, _r, out) => void (out.tek = 1) }), 1)?.track).toBe("tek");
  expect(rig().run(view({ menu: true }, false), 1)?.track).toBe("title");
});

test("turrets and others' weapons on the player bring a danger track", () => {
  const turret = rig();
  turret.sounds.producers.push({ update() {}, threat: { aimed: 1, firing: 1 } });
  expect(turret.run(view(), 0.5)?.track).toBe("onslaught");
  const st = new AnimState();
  st.setAction(ACT_NONE, HOLD_RIFLE, 1);
  for (const team of [0, 3]) {
    const people = rig();
    people.remote.count = 1;
    people.remote.id[0] = 7;
    people.remote.kind[0] = SURVIVOR;
    people.remote.z[0] = 15;
    people.remote.yaw[0] = Math.PI;
    people.remote.anim[0] = st.pack();
    people.remote.team[0] = team;
    expect(people.run(view({ team: 3 }), 0.5)?.track).toBe(team === 3 ? "wilds" : "stalk");
  }
});

test("the sounds sting a tame, a kill and an event, and none heard while muted", () => {
  const { sounds, remote, volumes, run } = rig();
  const ufo: SoundProducer = { update() {}, sting: "" };
  sounds.producers.push(ufo);
  run(view(), 1);
  sounds.absorb([], [], [1]);
  let plan = run(view(), 0)!;
  expect(plan.sting).toBe("sting_tame");
  expect(plan.stings).toBe(1);
  expect(plan.duck).toBeCloseTo(0.35);
  ufo.sting = "sting_ufo";
  expect(run(view(), 0)!.stings).toBe(1);
  expect(ufo.sting).toBe("");
  run(view(), 9);
  expect(plan.duck).toBe(1);
  remote.count = 1;
  remote.id[0] = 7;
  remote.kind[0] = SURVIVOR;
  remote.z[0] = 10;
  const kill = { kind: EVENT_HIT, x: 0, y: 1.2, z: 10, zone: ZONE_TORSO, damage: 80, kill: true, blocked: false, bearing: 0, side: false, silenced: false } as CombatEvent;
  sounds.absorb([kill], [], []);
  plan = run(view(), 0)!;
  expect(plan.sting).toBe("sting_kill");
  expect(plan.stings).toBe(2);
  volumes.music = 0;
  run(view(), 9);
  ufo.sting = "sting_ufo";
  run(view(), 1);
  volumes.music = 1;
  plan = run(view(), 0)!;
  expect(plan.stings).toBe(2);
  expect(ufo.sting).toBe("");
});
