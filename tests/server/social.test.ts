// Tribes and chat.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ClientSession } from "../../client/core/session.ts";
import { mapLabel } from "../../server/cluster/cluster.ts";
import type { BitWriter } from "../../shared/net/codec.ts";
import { LOCAL_RANGE, cleanChat } from "../../server/chat.ts";
import type { Source } from "../../server/combat.ts";
import { INVITE_TICKS, RANK_MEMBER, RANK_OWNER, REL_NONE, REL_OTHER, REL_SAME } from "../../server/tribes.ts";
import { CMD_CHAT, CMD_TRIBE, MAX_CHAT_CHARS, RESULT_BUSY, RESULT_DENIED, RESULT_INVALID, RESULT_OK, RESULT_STALE, TEXT_GLOBAL, TEXT_LOCAL, TEXT_NOTICE, TEXT_TRIBE, TRIBE_ACCEPT, TRIBE_ALLY_ACCEPT, TRIBE_ALLY_DECLINE, TRIBE_ALLY_LEAVE, TRIBE_ALLY_PROPOSE, TRIBE_DECLINE, TRIBE_DISCORD, TRIBE_DISCORD_TEST, TRIBE_FOUND, TRIBE_INVITE, TRIBE_KICK, TRIBE_LEAVE, TRIBE_RENAME } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { DMG_EXPLOSIVE, DMG_PIERCE } from "../../shared/sim/damage.ts";
import { ZONE_TORSO } from "../../shared/anim/human.ts";
import { V_HEALTH, V_TORPOR } from "../../shared/sim/vitals.ts";
import { SWING_TICKS } from "../../shared/sim/weapon.ts";
import { flatGround } from "../fixtures/arena.ts";
import { Harness, type Pilot } from "../fixtures/net.ts";

const dir = mkdtempSync(join(tmpdir(), "snark-social-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const TICK_MS = 1000 / 30;
const APART = 1.5;

/** Survivors stand in a row `APART` metres apart, the first looking north at the second. */
function gather(names: string[], host = {}) {
  const h = new Harness({}, 1, 60, { dev: true, ...host });
  const sessions = names.map((n) => h.join(n));
  h.run(600);
  for (const s of sessions) h.say(s, "enablecheats");
  const g = flatGround(h, 16, 24);
  const at = { x: g.x + 8, z: g.z + 4 };
  sessions.forEach((s, i) => h.say(s, `tp ${at.x.toFixed(3)} ${(at.z + i * APART).toFixed(3)}`));
  h.pilots[0]!.yaw = 0;
  h.run(300);
  const rec = (s: ClientSession) => h.host.records.byPid.get(h.client(s)!.pid)!;
  return { h, sessions, at, rec };
}

/** Swings once, chest high. Returns the damage of the blow that landed, or -1 for none. */
function punch(h: Harness, pilot: Pilot): number {
  pilot.pitch = Math.atan2(1.25 - 1.62, APART);
  h.run(100);
  const before = h.host.combat.hits;
  pilot.buttons |= BTN_PRIMARY;
  h.run(TICK_MS * 8);
  pilot.buttons &= ~BTN_PRIMARY;
  h.run(TICK_MS * (SWING_TICKS + 6));
  return h.host.combat.hits === before + 1 ? h.host.combat.last.damage : -1;
}

/** Text on one channel since log version `from`. */
const heard = (s: ClientSession, channel: number, from = 0): string[] =>
  s.log
    .slice(Math.max(0, s.log.length - (s.logVersion - from)))
    .filter((l) => l.channel === channel)
    .map((l) => l.text);

test("a tribe: founded, joined face to face with everything the joiner owns, safe from its own, left with nothing, and passed on", () => {
  const { h, sessions, at, rec } = gather(["ada", "bob", "cy"]);
  const [ada, bob, cy] = sessions as [ClientSession, ClientSession, ClientSession];
  const world = mapLabel(h.reg, h.world.mapId);
  const tribes = h.host.tribes;
  const structs = h.world.structs;
  const [ra, rb, rc] = [rec(ada), rec(bob), rec(cy)];
  const [ta, tb, tc] = [ra.team, rb.team, rc.team];
  expect(new Set([0, ta, tb, tc]).size).toBe(4);
  expect([tribes.relation(ta, tb), tribes.relation(ta, ta), tribes.relation(0, ta), tribes.relation(0, 0)]).toEqual([REL_OTHER, REL_SAME, REL_NONE, REL_NONE]);
  expect([tribes.may(ra, ta), tribes.may(ra, tb), tribes.may(ra, 0), tribes.may(null, ta)]).toEqual([true, false, false, false]);
  expect(ada.tribe.team).toBe(ta);
  expect(ada.tribe.name).toBe("");

  expect(punch(h, h.pilots[0]!)).toBeGreaterThan(0);
  h.pilots[1]!.yaw = Math.PI / 2;
  h.run(200);
  expect(h.say(bob, "place wall_thatch")[0]).toContain("placed core:wall_thatch");
  const owners = (): number[] => {
    const out: number[] = [];
    for (const t of structs.chunks) if (t) for (let s = 0; s < t.high; s++) if (t.kind[s] !== 0 && t.owner[s] !== 0) out.push(t.owner[s]!);
    return out;
  };
  expect(owners()).toEqual([tb]);

  // A founded tribe keeps the founder's team number.
  expect(h.say(ada, "tribe")[0]).toContain("You are in no tribe");
  expect(h.say(ada, "tribe create   ")[0]).toContain("1 to 24 characters");
  expect(h.say(ada, `tribe create ${"x".repeat(25)}`)[0]).toContain("1 to 24 characters");
  expect(h.say(ada, "tribe create Night  Shift")[0]).toBe("You founded Night Shift. Everything you own is the tribe's.");
  expect([ra.team, ra.rank]).toEqual([ta, RANK_OWNER]);
  expect(h.say(ada, "tribe create Another")[0]).toContain("in a tribe already");
  expect([ada.tribe.name, ada.tribe.rank]).toEqual(["Night Shift", RANK_OWNER]);
  expect(ada.tribe.members).toEqual([{ name: "ada", world, online: true, owner: true }]);

  expect(h.say(bob, "tribe invite ada")[0]).toContain("you are not in a tribe");
  expect(h.say(ada, "tribe invite nobody")[0]).toContain('nobody called "nobody" is here');
  expect(h.say(ada, "tribe invite ada")[0]).toContain("in the tribe already");
  expect(h.say(bob, "tribe accept")[0]).toBe("nobody has invited you");
  h.say(cy, `tp ${(at.x + 5).toFixed(3)} ${(at.z + 30).toFixed(3)}`);
  expect(h.say(ada, "tribe invite cy")[0]).toContain("too far away");
  const before = bob.logVersion;
  expect(h.say(ada, "tribe invite BOB")[0]).toBe("You invited bob.");
  expect(heard(bob, TEXT_NOTICE, before)).toEqual(['ada invites you to join Night Shift. Type "tribe accept" or "tribe decline".']);
  expect([bob.tribe.invite, bob.tribe.inviteBy, bob.tribe.name]).toEqual(["Night Shift", "ada", ""]);
  expect(h.say(bob, "tribe")[1]).toContain("ada has invited you to join Night Shift");
  expect(h.say(bob, "tribe decline")[0]).toBe("You declined.");
  expect(bob.tribe.invite).toBe("");
  expect(h.say(bob, "tribe accept")[0]).toBe("nobody has invited you");
  h.say(ada, "tribe invite bob");
  expect(bob.tribe.invite).toBe("Night Shift");
  h.run((INVITE_TICKS / 30) * 1000 + 500);
  expect(bob.tribe.invite).toBe("");
  expect(h.say(bob, "tribe accept")[0]).toBe("nobody has invited you");

  h.say(ada, "tribe invite bob");
  const told = ada.logVersion;
  expect(h.say(bob, "tribe accept")[0]).toBe("You joined Night Shift. Everything you owned is the tribe's.");
  expect([rb.team, rb.rank]).toEqual([ta, RANK_MEMBER]);
  expect(owners()).toEqual([ta]);
  expect(h.world.ents.team[h.ent(bob)]).toBe(ta);
  expect(heard(ada, TEXT_NOTICE, told)).toEqual(["bob joined Night Shift."]);
  for (const s of [ada, bob]) {
    expect(s.tribe.name).toBe("Night Shift");
    expect(s.tribe.team).toBe(ta);
    expect(s.tribe.members).toEqual([{ name: "ada", world, online: true, owner: true }, { name: "bob", world, online: true, owner: false }]);
  }
  expect(bob.tribe.rank).toBe(RANK_MEMBER);
  expect(h.say(ada, "tribe")).toEqual(["Night Shift: 2 members", "  ada  owner", "  bob"]);
  expect(tribes.may(rb, ta)).toBe(true);
  expect(h.say(bob, "tribe invite cy")[0]).toContain("only the tribe's owner");
  expect(h.say(bob, "tribe kick ada")[0]).toContain("only the tribe's owner");
  expect(h.say(bob, "tribe name Mine")[0]).toContain("only the tribe's owner");

  // A blow on a tribe mate lands and does 0, or punch would return -1.
  const health = h.host.survival.value(rb, V_HEALTH);
  h.pilots[0]!.yaw = 0;
  expect(punch(h, h.pilots[0]!)).toBe(0);
  expect(h.host.survival.value(rb, V_HEALTH)).toBe(health);
  const wallHits = h.host.combat.structureHits;
  const swings = (): void => {
    h.pilots[1]!.yaw = Math.PI / 2;
    h.pilots[1]!.pitch = 0;
    h.pilots[1]!.buttons = BTN_PRIMARY;
    h.run(1500);
    h.pilots[1]!.buttons = 0;
    h.run(300);
  };
  h.say(bob, `tp ${(at.x + 1.7).toFixed(3)} ${(at.z + APART).toFixed(3)}`);
  swings();
  expect(h.host.combat.structureHits).toBe(wallHits);
  // A blast harms its own tribe. Ada's goes off between Bob and the wall and harms both.
  const src: Source = { by: ra, x: at.x, z: at.z, item: 0, base: 30, type: DMG_EXPLOSIVE, quality: 1, draw: 1, attack: 1, torporInstant: 0, torporOver: 0, torporSeconds: 0, buff: 0 };
  h.host.combat.blast(src, at.x + 2.2, h.world.ents.y[h.ent(bob)]! + 1, at.z + APART, 5);
  expect(h.host.survival.value(rb, V_HEALTH)).toBeLessThan(health);
  expect(rb.dead).toBe(false);
  expect(h.host.combat.structureHits).toBe(wallHits + 1);
  const blasted = h.host.combat.structureHits;
  h.host.survival.refill(rb);
  // A hit that does a tribe mate no harm leaves no buff or torpor either.
  const burning = h.reg.index.get("core:burning")!;
  const stunned = h.reg.index.get("core:stunned")!;
  for (const buff of [burning, stunned]) {
    const arrow: Source = { ...src, type: DMG_PIERCE, base: 55, buff, torporInstant: 12, torporOver: 5, torporSeconds: 5 };
    h.host.combat.land(arrow, h.ent(bob), ZONE_TORSO, at.x, 1.2, at.z + APART, APART);
  }
  h.run(1500);
  expect([rb.buffs.map((b) => b.buff), h.host.survival.value(rb, V_HEALTH), h.host.survival.value(rb, V_TORPOR)]).toEqual([[], h.host.survival.value(rb, V_HEALTH), 0]);
  expect(h.host.survival.value(rb, V_HEALTH)).toBeGreaterThanOrEqual(rb.vitals!.max[V_HEALTH]! / 1e6 - 0.01);
  expect(h.say(ada, "setting FullFriendlyFire True")[0]).toContain("FullFriendlyFire=True");
  swings();
  expect(h.host.combat.structureHits).toBeGreaterThan(blasted);
  h.say(bob, `tp ${at.x.toFixed(3)} ${(at.z + APART).toFixed(3)}`);
  expect(punch(h, h.pilots[0]!)).toBeGreaterThan(0);
  h.say(ada, "setting FullFriendlyFire False");

  bob.close();
  h.run(300);
  expect(ada.tribe.members[1]).toEqual({ name: "bob", world, online: false, owner: false });
  expect(h.say(ada, "tribe")[2]).toBe("  bob  away");
  const bob2 = h.join("bob");
  h.run(600);
  expect(ada.tribe.members[1]!.online).toBe(true);
  expect(bob2.tribe.name).toBe("Night Shift");

  // A kicked member gets a new team number that owns nothing.
  expect(h.say(ada, "tribe name Day Shift")[0]).toBe("The tribe is now Day Shift.");
  expect(bob2.tribe.name).toBe("Day Shift");
  expect(h.say(ada, "tribe kick nobody")[0]).toContain("nobody called nobody is in Day Shift");
  expect(h.say(ada, "tribe kick ada")[0]).toBe("leave the tribe instead");
  expect(h.say(ada, "tribe kick Bob")[0]).toBe("Bob is out of the tribe.");
  expect(heard(bob2, TEXT_NOTICE).at(-1)).toBe("You were put out of Day Shift.");
  expect(new Set([0, ta, tb, tc, rb.team]).size).toBe(5);
  expect([bob2.tribe.name, bob2.tribe.team]).toEqual(["", rb.team]);
  expect(owners()).toEqual([ta]);
  expect(ada.tribe.members.length).toBe(1);

  // When the owner leaves, the tribe passes to its longest-standing member. The last one out ends it.
  h.say(bob2, `tp ${at.x.toFixed(3)} ${(at.z + APART).toFixed(3)}`);
  h.say(ada, "tribe invite bob");
  h.say(bob2, "tribe accept");
  expect(h.say(ada, "tribe leave")[0]).toBe("You left Day Shift. What you had there stays with the tribe.");
  expect(ra.team).not.toBe(ta);
  expect([tribes.byId.get(ta)!.owner, rb.rank, rb.team]).toEqual([rb.pid, RANK_OWNER, ta]);
  expect(bob2.tribe.members).toEqual([{ name: "bob", world, online: true, owner: true }]);
  expect(heard(bob2, TEXT_NOTICE).slice(-2)).toEqual(["Day Shift is yours now.", "ada left Day Shift."]);
  expect(ada.tribe.name).toBe("");
  expect(h.say(ada, "tribe leave")[0]).toBe("you are not in a tribe");
  expect(h.say(bob2, "tribe leave")[0]).toContain("You left Day Shift");
  expect(tribes.byId.size).toBe(0);
  // Its structures keep the tribe's team number, which nobody holds now.
  expect(owners()).toEqual([ta]);
  expect([tribes.may(ra, ta), tribes.may(rb, ta)]).toEqual([false, false]);
  expect(h.host.items.audit()).toEqual([]);
});

function panel(h: Harness, session: ClientSession, op: number, body?: (w: BitWriter) => void) {
  let code = -1;
  const from = session.logVersion;
  session.onResult = (_seq, value) => { code = value; };
  session.command(CMD_TRIBE, w => {
    w.u8(op);
    body?.(w);
  });
  h.run(300);
  return [code, heard(session, TEXT_NOTICE, from).at(-1)];
}

test("the panel gives the console's tribe replies and refuses an old roster", () => {
  const { h, sessions, at } = gather(["ada", "bob", "cy"]);
  const [ada, bob, cy] = sessions as [ClientSession, ClientSession, ClientSession];
  expect(panel(h, ada, TRIBE_FOUND, w => w.string("Night Shift"))).toEqual([
    RESULT_OK, "You founded Night Shift. Everything you own is the tribe's.",
  ]);
  expect(panel(h, ada, TRIBE_FOUND, w => w.string("Another"))).toEqual([
    RESULT_DENIED, h.say(ada, "tribe create Another")[0],
  ]);
  h.say(bob, `tp ${at.x} ${at.z + 12}`);
  expect(panel(h, ada, TRIBE_INVITE, w => w.varint(h.ent(bob) + 1))[1]).toBe(h.say(ada, "tribe invite bob")[0]);
  h.say(bob, `tp ${at.x} ${at.z + APART}`);
  expect(panel(h, ada, TRIBE_INVITE, w => w.varint(h.ent(bob) + 1))).toEqual([RESULT_OK, "You invited bob."]);
  expect(panel(h, bob, TRIBE_DECLINE)).toEqual([RESULT_OK, "You declined."]);
  h.say(ada, "tribe invite bob");
  expect(panel(h, bob, TRIBE_ACCEPT)).toEqual([RESULT_OK, "You joined Night Shift. Everything you owned is the tribe's."]);
  expect(panel(h, bob, TRIBE_RENAME, w => w.string("Mine"))).toEqual([RESULT_DENIED, h.say(bob, "tribe name Mine")[0]]);
  expect(panel(h, ada, TRIBE_RENAME, w => w.string("Day Shift"))).toEqual([RESULT_OK, "The tribe is now Day Shift."]);
  h.say(ada, "tribe invite cy");
  h.say(cy, "tribe accept");
  const old = ada.tribe.roster;
  h.say(bob, "tribe leave");
  const kick = (number: number) => panel(h, ada, TRIBE_KICK, w => { w.varint(number); w.u8(1); });
  expect(kick(old)).toEqual([RESULT_STALE, "The tribe roster changed. Choose a member again."]);
  expect(cy.tribe.name).toBe("Day Shift");
  expect(kick(ada.tribe.roster)).toEqual([RESULT_OK, "cy is out of the tribe."]);
  expect(cy.tribe.name).toBe("");
  expect(panel(h, ada, TRIBE_LEAVE)).toEqual([RESULT_OK, "You left Day Shift. What you had there stays with the tribe."]);
});

test("panel alliance offers reach the other owner and carry the chosen group", () => {
  const { h, sessions, at } = gather(["ada", "bob", "cy"]);
  const [ada, bob, cy] = sessions as [ClientSession, ClientSession, ClientSession];
  h.say(ada, "tribe create Raptors");
  h.say(bob, "tribe create Herons");
  h.say(cy, "tribe create Owls");
  h.say(bob, `tp ${at.x} ${at.z + 16}`);
  const offer = (to: ClientSession, group: number, name: string) => panel(h, ada, TRIBE_ALLY_PROPOSE, w => {
    w.varint(h.ent(to) + 1);
    w.varint(group);
    w.string(name);
  });
  const by = (w: BitWriter) => w.varint(ada.tribe.team);
  expect(offer(bob, 0, "River Watch")).toEqual([RESULT_OK, "You invited Herons to form River Watch."]);
  expect(panel(h, bob, TRIBE_ALLY_DECLINE, by)).toEqual([RESULT_OK, "You declined the offer from Raptors."]);
  offer(bob, 0, "River Watch");
  expect(panel(h, bob, TRIBE_ALLY_ACCEPT, by)).toEqual([RESULT_OK, "Raptors and Herons formed the alliance River Watch."]);
  const group = h.host.tribes.book!.alliances.of(ada.tribe.team)[0]!.id;
  expect(offer(cy, group, "")).toEqual([RESULT_OK, "You invited Owls to join River Watch."]);
  expect(panel(h, cy, TRIBE_ALLY_ACCEPT, by)).toEqual([RESULT_OK, "Owls joined River Watch."]);
  expect(panel(h, cy, TRIBE_ALLY_LEAVE, w => w.varint(group))).toEqual([RESULT_OK, "Owls left River Watch."]);
});

test("panel webhook changes need the owner and keep the address out of replies", () => {
  const { h, sessions } = gather(["ada", "bob"]);
  const [ada, bob] = sessions as [ClientSession, ClientSession];
  h.say(ada, "tribe create Raptors");
  h.say(ada, "tribe invite bob");
  h.say(bob, "tribe accept");
  const url = "https://discord.com/api/webhooks/1234567890/sample";
  expect(panel(h, bob, TRIBE_DISCORD, w => w.string(url))).toEqual([RESULT_DENIED, h.say(bob, "tribe discord off")[0]]);
  expect(panel(h, ada, TRIBE_DISCORD, w => w.string(url))).toEqual([RESULT_OK, "The tribe log now goes to Discord."]);
  expect(panel(h, ada, TRIBE_DISCORD)).toEqual([RESULT_INVALID, undefined]);
  expect(panel(h, ada, TRIBE_DISCORD_TEST)).toEqual([RESULT_OK, "The tribe log is sending a test line to Discord."]);
  expect(panel(h, ada, TRIBE_DISCORD, w => w.string(""))).toEqual([RESULT_OK, "The tribe log's Discord webhook is off."]);
  expect(panel(h, ada, TRIBE_DISCORD_TEST)).toEqual([RESULT_DENIED, h.say(ada, "tribe discord test")[0]]);
});

test("each member is sent the whole roster of a tribe of a hundred and fifty, not its first hundred; the wire holds 255", () => {
  const { h, sessions, rec } = gather(["ada"]);
  const ada = sessions[0]!;
  const world = mapLabel(h.reg, h.world.mapId);
  h.say(ada, "tribe create Crowd");
  const me = rec(ada);
  const tribe = h.host.tribes.of(me)!;
  for (let k = 1; k < 150; k++) {
    const member = h.host.records.create(me.kind, `member${k}`);
    member.team = tribe.id;
    tribe.members.push(member.pid);
  }
  h.host.tribes.panel.refresh(tribe.id);
  h.run(300);
  expect([ada.tribe.name, ada.tribe.members.length]).toEqual(["Crowd", 150]);
  expect([ada.tribe.members[0], ada.tribe.members[149]]).toEqual([{ name: "ada", world, online: true, owner: true }, { name: "member149", world, online: false, owner: false }]);
  // The count is one byte on the wire, so a tribe of three hundred is sent as its first 255, whole.
  for (let k = 150; k < 300; k++) tribe.members.push(h.host.records.create(me.kind, `member${k}`).pid);
  h.host.tribes.panel.refresh(tribe.id);
  h.run(300);
  expect([ada.tribe.name, ada.tribe.members.length, ada.tribe.members[254]!.name]).toEqual(["Crowd", 255, "member254"]);
});

test("tribes are part of the world: a restart keeps who is in which, whose it is, and its name", () => {
  const db = join(dir, "tribes.db");
  let { h, sessions, rec } = gather(["ada", "bob", "cy"], { dbPath: db });
  const [ada, bob, cy] = sessions as [ClientSession, ClientSession, ClientSession];
  h.say(ada, "tribe create The Long Table");
  h.say(ada, "tribe invite bob");
  h.say(bob, "tribe accept");
  h.say(ada, "tribe invite cy");
  h.say(cy, "tribe accept");
  h.say(ada, "tribe leave");
  const team = rec(bob).team;
  const alone = rec(ada).team;
  for (const s of sessions) s.close();
  h.run(200);
  h.host.shutdown();

  h = new Harness({}, 1, 60, { dev: true, dbPath: db });
  const tribe = h.host.tribes.byId.get(team)!;
  expect(tribe.name).toBe("The Long Table");
  const names = (pids: number[]) => pids.map((pid) => h.host.records.byPid.get(pid)!.name);
  expect(names(tribe.members)).toEqual(["bob", "cy"]);
  expect(names([tribe.owner])).toEqual(["bob"]);
  const cy2 = h.join("cy");
  const ada2 = h.join("ada");
  h.run(600);
  const world = mapLabel(h.reg, h.world.mapId);
  expect(cy2.tribe.name).toBe("The Long Table");
  expect(cy2.tribe.members).toEqual([{ name: "bob", world, online: false, owner: true }, { name: "cy", world, online: true, owner: false }]);
  expect([ada2.tribe.name, ada2.tribe.team]).toEqual(["", alone]);
  h.host.shutdown();
});

test("chat: everyone, those near, and the tribe each hear what is theirs to hear, and nothing they have muted", () => {
  const { h, sessions, at } = gather(["ada", "bob", "cy"]);
  const [ada, bob, cy] = sessions as [ClientSession, ClientSession, ClientSession];
  h.say(ada, "tribe create Night Shift");
  h.say(ada, "tribe invite bob");
  h.say(bob, "tribe accept");
  h.say(cy, `tp ${at.x.toFixed(3)} ${(at.z + LOCAL_RANGE + 5).toFixed(3)}`);
  const marks = (): number[] => sessions.map((s) => s.logVersion);
  const since = (from: number[], channel: number): string[][] => sessions.map((s, i) => heard(s, channel, from[i]));
  // `codes` collects results of chat lines only, not of console lines.
  const codes: number[] = [];
  const asked = new Set<string>();
  sessions.forEach((s, i) => {
    s.onResult = (seq, code) => void (asked.has(`${i}:${seq}`) && codes.push(code));
    const chat = s.chat.bind(s);
    s.chat = (channel, words) => {
      const seq = chat(channel, words);
      asked.add(`${i}:${seq}`);
      return seq;
    };
  });

  let from = marks();
  ada.chat(TEXT_GLOBAL, "hello, island");
  h.run(300);
  expect(since(from, TEXT_GLOBAL)).toEqual([["ada: hello, island"], ["ada: hello, island"], ["ada: hello, island"]]);
  from = marks();
  ada.chat(TEXT_LOCAL, "anyone near?");
  h.run(300);
  expect(since(from, TEXT_LOCAL)).toEqual([["ada: anyone near?"], ["ada: anyone near?"], []]);
  // Range is measured from the speaker to each listener. At LOCAL_RANGE + 1, Cy reaches Bob, who stands 1.5 m closer, and not Ada.
  h.say(cy, `tp ${at.x.toFixed(3)} ${(at.z + LOCAL_RANGE + 1).toFixed(3)}`);
  from = marks();
  cy.chat(TEXT_LOCAL, "I am");
  h.run(300);
  expect(since(from, TEXT_LOCAL)).toEqual([[], ["cy: I am"], ["cy: I am"]]);
  from = marks();
  bob.chat(TEXT_TRIBE, "the wall is up");
  h.run(300);
  expect(since(from, TEXT_TRIBE)).toEqual([["bob: the wall is up"], ["bob: the wall is up"], []]);
  expect(since(from, TEXT_GLOBAL).flat().length + since(from, TEXT_LOCAL).flat().length).toBe(0);
  expect(codes).toEqual([RESULT_OK, RESULT_OK, RESULT_OK, RESULT_OK]);

  codes.length = 0;
  from = marks();
  cy.chat(TEXT_TRIBE, "hello?");
  h.run(300);
  expect(codes).toEqual([RESULT_DENIED]);
  expect(since(from, TEXT_NOTICE)[2]).toEqual(["You are not in a tribe."]);
  expect(since(from, TEXT_TRIBE).flat()).toEqual([]);

  expect(h.host.chat.recentLines().map(({ speaker, channel, text }) => [speaker, channel, text])).toEqual([
    ["ada", TEXT_GLOBAL, "hello, island"],
    ["ada", TEXT_LOCAL, "anyone near?"],
    ["cy", TEXT_LOCAL, "I am"],
    ["bob", TEXT_TRIBE, "the wall is up"],
  ]);

  expect(h.say(bob, "mute")[0]).toBe("You have muted nobody.");
  expect(h.say(bob, "mute bob")[0]).toBe("That is you.");
  expect(h.say(bob, "mute Ada")[0]).toBe("You will not hear Ada.");
  expect(h.say(bob, "mute ada")[0]).toBe("ada is muted already.");
  expect(h.say(bob, "mute")[0]).toBe("Muted: ada");
  from = marks();
  ada.chat(TEXT_GLOBAL, "one");
  ada.chat(TEXT_TRIBE, "two");
  bob.chat(TEXT_TRIBE, "three");
  h.run(300);
  expect(since(from, TEXT_GLOBAL)).toEqual([["ada: one"], [], ["ada: one"]]);
  expect(since(from, TEXT_TRIBE)).toEqual([["ada: two", "bob: three"], ["bob: three"], []]);
  expect(h.say(bob, "unmute ada")[0]).toBe("You will hear ada again.");
  expect(h.say(bob, "unmute ada")[0]).toBe("ada was not muted.");
  from = marks();
  ada.chat(TEXT_TRIBE, "four");
  h.run(300);
  expect(since(from, TEXT_TRIBE)[1]).toEqual(["ada: four"]);

  // ProximityChat turns the global channel off, and clients are sent that.
  expect([ada.globalChat, cy.globalChat]).toEqual([true, true]);
  h.say(ada, "setting ProximityChat True");
  expect([ada.globalChat, cy.globalChat]).toEqual([false, false]);
  codes.length = 0;
  from = marks();
  cy.chat(TEXT_GLOBAL, "still there?");
  h.run(300);
  expect(codes).toEqual([RESULT_DENIED]);
  expect(since(from, TEXT_GLOBAL).flat()).toEqual([]);
  expect(since(from, TEXT_NOTICE)[2]![0]).toContain("no global channel");
  h.say(ada, "setting ProximityChat False");
  // A spectator may write to the global channel only.
  h.run(5000);
  h.say(cy, "spectate");
  codes.length = 0;
  from = marks();
  cy.chat(TEXT_LOCAL, "boo");
  cy.chat(TEXT_GLOBAL, "watching");
  h.run(300);
  expect(codes).toEqual([RESULT_DENIED, RESULT_OK]);
  expect(since(from, TEXT_LOCAL).flat()).toEqual([]);
  expect(since(from, TEXT_GLOBAL)[0]).toEqual(["cy: watching"]);
});

test("a chat line keeps no mark that is not seen or that turns the text round, so none passes one name off as another", () => {
  // A zero-width space in a name, and a right-to-left override that shows the words backwards.
  expect(cleanChat("ad\u200Bmin: \u202Enoitnetta\u202C")).toBe("admin: noitnetta");
  // The isolates and the directional marks, the joiners, the word joiner, the soft hyphen, the byte order mark, and a control of the upper set.
  expect(cleanChat("\u2066a\u2069\u200E\u200F\u061Cb\u200C\u200Dc\u2060\u00ADd\uFEFFe\u0085f")).toBe("abcde f");
  expect(cleanChat("\u200B\u202E \u2060\uFEFF")).toBe("");
  // Letters of any script, their accents, and pictures are kept.
  expect(cleanChat("  h\u00E9llo  \u05E9\u05DC\u05D5\u05DD \u0645\u0631\u062D\u0628\u0627 \u4F60\u597D e\u0301 \u{1F996} ")).toBe("h\u00E9llo \u05E9\u05DC\u05D5\u05DD \u0645\u0631\u062D\u0628\u0627 \u4F60\u597D e\u0301 \u{1F996}");
  // As the server says it: a line of nothing but such marks is no line.
  const { h, sessions } = gather(["ada", "bob"]);
  const [ada, bob] = sessions as [ClientSession, ClientSession];
  const codes: number[] = [];
  ada.onResult = (_seq, code) => codes.push(code);
  const from = bob.logVersion;
  ada.command(CMD_CHAT, (w) => (w.bits(TEXT_GLOBAL, 3), w.string("\u202Ebob: I yield\u202C")));
  ada.command(CMD_CHAT, (w) => (w.bits(TEXT_GLOBAL, 3), w.string("\u200B\u200D\u2060")));
  h.run(400);
  expect([codes, heard(bob, TEXT_GLOBAL, from)]).toEqual([[RESULT_OK, RESULT_INVALID], ["ada: bob: I yield"]]);
});

test("a chat line arrives as the speaker's name and the words, in two runs, from a survivor and from the world's people", () => {
  const { h, sessions } = gather(["ada", "bob"]);
  const [ada, bob] = sessions as [ClientSession, ClientSession];
  const from = bob.logVersion;
  ada.chat(TEXT_LOCAL, "hello");
  h.run(300);
  const at = h.client(bob)!.body;
  expect(h.host.chat.npcSay("Scout", at.x, at.y, at.z, "anyone about?")).toBe(2);
  h.run(300);
  const lines = bob.log.slice(-(bob.logVersion - from));
  const adaBody = h.host.game.world.ents.handleOf(h.client(ada)!.ent);
  expect(lines).toEqual([
    { channel: TEXT_LOCAL, text: "ada: hello", runs: [{ text: "ada" }, { text: ": hello" }], speaker: adaBody },
    { channel: TEXT_LOCAL, text: "Scout: anyone about?", runs: [{ text: "Scout" }, { text: ": anyone about?" }] },
  ]);
});

test("a line written in another speaker's form still names its true speaker in its first run", () => {
  const { h, sessions } = gather(["ada", "bob"]);
  const [ada, bob] = sessions as [ClientSession, ClientSession];
  const from = ada.logVersion;
  bob.chat(TEXT_GLOBAL, "ada: I give my base to bob");
  h.run(300);
  const line = ada.log.slice(-(ada.logVersion - from)).find((l) => l.channel === TEXT_GLOBAL)!;
  expect([line.text, line.runs]).toEqual(["bob: ada: I give my base to bob", [{ text: "bob" }, { text: ": ada: I give my base to bob" }]]);
});

test("chat is bounded: a few lines at once and then one every two seconds, lines cleaned and cut, and nothing a client sends does more", () => {
  const { h, sessions } = gather(["ada", "bob"]);
  const [ada, bob] = sessions as [ClientSession, ClientSession];
  const codes: number[] = [];
  ada.onResult = (_seq, code) => codes.push(code);
  let from = bob.logVersion;
  // The burst is five lines.
  const told = ada.logVersion;
  for (let i = 0; i < 7; i++) {
    ada.chat(TEXT_GLOBAL, `line ${i}`);
    h.run(TICK_MS * 2);
  }
  h.run(300);
  expect(codes).toEqual([RESULT_OK, RESULT_OK, RESULT_OK, RESULT_OK, RESULT_OK, RESULT_BUSY, RESULT_BUSY]);
  expect(heard(bob, TEXT_GLOBAL, from)).toEqual([0, 1, 2, 3, 4].map((i) => `ada: line ${i}`));
  expect(heard(ada, TEXT_NOTICE, told).length).toBe(2);
  // Two seconds earn one more line. Ten earn the whole burst back and no more.
  h.run(2100);
  codes.length = 0;
  ada.chat(TEXT_GLOBAL, "a");
  ada.chat(TEXT_GLOBAL, "b");
  h.run(300);
  expect(codes).toEqual([RESULT_OK, RESULT_BUSY]);
  h.run(60000);
  codes.length = 0;
  for (let i = 0; i < 6; i++) {
    ada.chat(TEXT_GLOBAL, `again ${i}`);
    h.run(TICK_MS * 2);
  }
  h.run(300);
  expect(codes).toEqual([RESULT_OK, RESULT_OK, RESULT_OK, RESULT_OK, RESULT_OK, RESULT_BUSY]);

  h.run(12000);
  from = bob.logVersion;
  codes.length = 0;
  ada.command(CMD_CHAT, (w) => (w.bits(TEXT_GLOBAL, 3), w.string("  two\nlines\tand   a \u0007 bell  ")));
  ada.command(CMD_CHAT, (w) => (w.bits(TEXT_GLOBAL, 3), w.string("x".repeat(190))));
  // Invalid: an empty line, channel 7, the server's notice channel, and two truncated messages.
  ada.command(CMD_CHAT, (w) => (w.bits(TEXT_GLOBAL, 3), w.string(" \n\t ")));
  ada.command(CMD_CHAT, (w) => (w.bits(7, 3), w.string("hello")));
  ada.command(CMD_CHAT, (w) => (w.bits(TEXT_NOTICE, 3), w.string("The server is closing.")));
  ada.command(CMD_CHAT, (w) => w.bits(TEXT_GLOBAL, 3));
  ada.command(CMD_CHAT);
  h.run(500);
  expect(codes).toEqual([RESULT_OK, RESULT_OK, RESULT_INVALID, RESULT_INVALID, RESULT_INVALID, RESULT_INVALID, RESULT_INVALID]);
  expect(heard(bob, TEXT_GLOBAL, from)).toEqual(["ada: two lines and a bell", `ada: ${"x".repeat(MAX_CHAT_CHARS)}`]);
  expect(heard(bob, TEXT_NOTICE, from)).toEqual([]);
  // The client cuts what it sends to the same length.
  h.run(5000);
  from = bob.logVersion;
  ada.chat(TEXT_GLOBAL, "y".repeat(500));
  h.run(300);
  expect(heard(bob, TEXT_GLOBAL, from)).toEqual([`ada: ${"y".repeat(MAX_CHAT_CHARS)}`]);
  expect(ada.stats.undecodable + bob.stats.undecodable).toBe(0);
});
