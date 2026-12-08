import { expect, spyOn, test } from "bun:test";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import * as P from "../../shared/net/protocol.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import { F_PLAYER } from "../../shared/sim/entities.ts";
import { emptyAirSupport } from "../../shared/sim/air-support.ts";
import { HudModel } from "../../client/core/hud.ts";
import { RemoteSample, type ClientSession } from "../../client/core/session.ts";
import { K_SECRET, type UiNode } from "../../client/core/ui/nodes.ts";
import { Ui } from "../../client/core/ui/ui.ts";
import { playScreens } from "../../client/core/ui/screens-load.ts";
import "../../client/core/ui/play-screens.ts";
import { KEY_RAIL_TAB } from "../../client/core/ui/screen-rail.ts";
import { RAIL_BAND } from "../../client/core/ui/rail-band.ts";

const reg = compileContent(CORE_CONTENT).registry!;

function player(rank = 0, name = "") {
  const ui = new Ui(), hud = new HudModel(), sent: BitReader[] = [];
  const tribe: ClientSession["tribe"] = {
    team: 7, name, rank, invite: "", inviteBy: "", discord: true, cap: 6, count: 2, roster: 41, version: 1,
    members: [{ name: "Ada", owner: true, online: true, world: "Island" }, { name: "Bo", owner: false, online: false, world: "Harbour" }],
    alliances: [{ id: 55, name: "River Watch", tribes: ["Owls", "Herons"] }], offers: [], log: [],
  };
  const session = {
    state: "active", sessionState: P.SESSION_ALIVE, name: "Ada", tribe, log: [], logVersion: 0,
    own: { x: 0, y: 0, z: 0 }, airSupport: emptyAirSupport(), ownKind: reg.index.get("core:survivor")!,
    tamed: [], serverTick: 16 + 3 * 60 * 30, markers: [], play: { on: false, armed: false },
    command: (kind: number, body: (w: BitWriter) => void) => {
      expect(kind).toBe(P.CMD_TRIBE);
      const w = new BitWriter(1024);
      body(w);
      sent.push(new BitReader(w.buf.slice(0, w.byteLength)));
      return sent.length;
    },
  } as unknown as ClientSession;
  ui.registry = reg;
  for (let i = 0; i < HOTBAR_SLOTS; i++) hud.hotbar.push({ label: "", tint: -1, number: "" });
  const draw = () => ui.build(9 / 16, hud, session);
  draw();
  const panel = ui.screen("tribe");
  const nodes = () => ui.frame.nodes.slice(0, ui.frame.count).filter(n => n.owner === ui.screens.indexOf(panel));
  const key = (code: string) => { ui.key(code, true, false, session); ui.key(code, false, false, session); draw(); };
  ui.pressKey = code => { ui.key(code, true, false, session); ui.key(code, false, false, session); };
  const node = (label: string): UiNode => {
    const found = nodes().find(n => n.interactive && n.label === label);
    expect(found, label).toBeDefined();
    return found!;
  };
  const go = (label: string, direction = "Tab") => {
    const want = node(label).key, count = nodes().filter(n => n.interactive).length;
    for (let i = 0; ui.menuFocus !== want && i < count; i++) key(direction);
    expect(ui.menuFocus, label).toBe(want);
  };
  const press = (label: string, direction = "Tab") => { go(label, direction); key("Enter"); };
  const edit = (label: string, value: string) => { go(label); ui.input(ui.menuFocus, value); draw(); };
  const received = (op: number) => {
    const r = sent.shift();
    expect(r?.u8()).toBe(op);
    return r!;
  };
  const walk = (direction: string) => {
    const all = new Set(nodes().filter(n => n.interactive && !n.inPlay).map(n => n.key));
    const reached = new Set<number>();
    for (let i = 0; i < all.size; i++) { key(direction); reached.add(ui.menuFocus); }
    expect(reached).toEqual(all);
  };
  const people = new RemoteSample();
  people.count = 2;
  for (let i = 0; i < 2; i++) {
    people.id[i] = 10 + i;
    people.flags[i] = F_PLAYER >>> 1;
    people.kind[i] = session.ownKind;
    people.x[i] = i === 0 ? 1 : 7;
    people.name[i] = i === 0 ? "June" : "Mae";
  }
  const emotes = ui.screen("emotes");
  Object.assign(emotes, { people, target: 11, targetName: "Mae" });
  return { ui, nodes, panel, session, tribe, draw, key, go, press, edit, received, walk, sent, people };
}

test("Backslash opens a waiting invitation with Accept ready for Enter", () => {
  const p = player();
  Object.assign(p.tribe, { invite: "Raptors", inviteBy: "Bea" });
  p.draw();
  const hint = p.nodes().find(n => n.inPlay && n.text.includes("Raptors"))!;
  expect(hint.text).toContain("Bea");
  expect(hint.text).toContain("\\");
  p.key("Backslash");
  expect(p.panel.isOpen()).toBe(true);
  expect(p.ui.frame.find(p.ui.menuFocus)?.text).toBe("Accept");
  p.key("Enter");
  p.received(P.TRIBE_ACCEPT);
  p.press("Decline", "ArrowDown");
  p.received(P.TRIBE_DECLINE);
  p.edit("Tribe name", "River Owls");
  p.key("Enter");
  expect(p.received(P.TRIBE_FOUND).string(100)).toBe("River Owls");
  p.key("Backslash");
  expect(p.panel.isOpen()).toBe(false);
  expect(p.sent).toBeEmpty();
});

test("members see the cluster roster and only owners have management controls", () => {
  const p = player(0, "Owls");
  p.key("Backslash");
  const labels = () => p.nodes().map(n => n.label || n.text);
  expect(labels()).toContain("Island · Online");
  expect(labels()).toContain("Harbour · Offline");
  expect(labels()).toContain("Ada · Owner");
  expect(labels()).toContain("2 / 6 members");
  expect(labels()).toContain("Leave tribe");
  expect(labels().join(" ")).not.toMatch(/Kick|Rename|Discord|Invite Mae/);
  p.tribe.rank = 2;
  p.draw();
  for (const label of ["Kick", "Rename", "Discord webhook · set", "Invite Mae"]) expect(labels()).toContain(label);
  for (const n of p.nodes()) {
    expect(n.x).toBeGreaterThanOrEqual(0);
    expect(n.x + n.w).toBeLessThanOrEqual(p.ui.frame.width + .01);
    expect(n.y + n.h).toBeLessThanOrEqual(p.ui.frame.panelPage!.bottom + .01);
  }
  p.walk("Tab");
  p.walk("ArrowUp");
  p.press("Kick");
  expect(p.sent).toBeEmpty();
  p.tribe.roster++;
  p.draw();
  p.key("Enter");
  expect(p.sent).toBeEmpty();
  p.key("Enter");
  const kick = p.received(P.TRIBE_KICK);
  expect([kick.varint(), kick.u8()]).toEqual([42, 1]);
  p.press("Leave tribe");
  expect(p.sent).toBeEmpty();
  p.key("Enter");
  p.received(P.TRIBE_LEAVE);
  p.press("Invite Mae");
  expect(p.received(P.TRIBE_INVITE).varint()).toBe(12);
  p.people.x[1] = 9;
  p.draw();
  p.press("Invite June");
  expect(p.received(P.TRIBE_INVITE).varint()).toBe(11);
  p.edit("Tribe name", "Abandoned");
  p.key("Escape");
  expect(p.panel.isOpen()).toBe(true);
  expect(p.sent).toBeEmpty();
  expect(p.nodes().some(n => n.text === "Abandoned")).toBe(false);
  p.edit("Tribe name", "Snow Owls");
  p.key("Enter");
  expect(p.received(P.TRIBE_RENAME).string(100)).toBe("Snow Owls");
});

test("the webhook field masks a pasted URL and clears the draft when sent", () => {
  const p = player(2, "Owls");
  p.key("Backslash");
  const url = "https://discord.com/api/webhooks/123456789012345678/" + "ab".repeat(34);
  p.edit("Discord webhook · set", url + "a".repeat(P.MAX_TEXT_BYTES));
  p.key("Enter");
  expect(p.sent).toBeEmpty();
  expect(p.nodes().some(n => n.text.includes("up to " + P.MAX_TEXT_BYTES))).toBe(true);
  expect(p.nodes().find(n => n.text === "Set")?.interactive).toBe(false);
  p.edit("Discord webhook · set", url);
  expect(p.nodes().find(n => n.text === url)?.kind).toBe(K_SECRET);
  expect(p.nodes().filter(n => n.kind !== K_SECRET).some(n => (n.text + n.label).includes(url))).toBe(false);
  p.key("Enter");
  expect(p.received(P.TRIBE_DISCORD).string(200)).toBe(url);
  expect(p.nodes().some(n => (n.text + n.label).includes(url))).toBe(false);
  p.press("Test");
  p.received(P.TRIBE_DISCORD_TEST);
  p.press("Clear");
  expect(p.received(P.TRIBE_DISCORD).string(200)).toBe("");
  p.tribe.discord = false;
  p.draw();
  expect(p.nodes().some(n => n.text === "Discord webhook · not set")).toBe(true);
});

test("owners can answer offers and propose new and existing alliances by key", () => {
  const p = player(2, "Owls");
  p.tribe.offers = [
    { team: 4, tribe: "Raptors", name: "Night Watch", alliance: 0, incoming: true },
    { team: 5, tribe: "Newts", name: "River Watch", alliance: 55, incoming: false },
  ];
  p.draw();
  expect(p.nodes().some(n => n.inPlay && n.text.includes("Raptors"))).toBe(true);
  p.key("Backslash");
  expect(p.ui.frame.find(p.ui.menuFocus)?.text).toBe("Accept");
  const words = p.nodes().map(n => n.text).join(" ");
  expect(words).toContain("Offer to Newts");
  expect(words).toContain("Owls · Herons");
  p.walk("ArrowDown");
  p.walk("Tab");
  p.press("Accept");
  expect(p.received(P.TRIBE_ALLY_ACCEPT).varint()).toBe(4);
  p.press("Decline");
  expect(p.received(P.TRIBE_ALLY_DECLINE).varint()).toBe(4);
  p.press("Leave alliance");
  expect(p.received(P.TRIBE_ALLY_LEAVE).varint()).toBe(55);
  p.press("Propose to join");
  const existing = p.received(P.TRIBE_ALLY_PROPOSE);
  expect([existing.varint(), existing.varint(), existing.string(100)]).toEqual([12, 55, ""]);
  p.edit("New alliance name", "Marsh Watch");
  p.press("Propose");
  const fresh = p.received(P.TRIBE_ALLY_PROPOSE);
  expect([fresh.varint(), fresh.varint(), fresh.string(100)]).toEqual([12, 0, "Marsh Watch"]);
});

test("the Log tab subscribes once, shows newer entries first and stops on exit", () => {
  const p = player(0, "Owls");
  p.tribe.log = [{ tick: 22, text: "Bo joined." }, { tick: 16, text: "Ada founded Owls." }];
  p.key("Backslash");
  p.press("Log", "ArrowRight");
  expect(p.received(P.TRIBE_LOG).bool()).toBe(true);
  // As the console's tribe log says it, in minutes ago.
  const lines = p.nodes().filter(n => n.text.includes(" min ago  ")).map(n => n.text);
  expect(lines).toEqual(["2 min ago  Bo joined.", "3 min ago  Ada founded Owls."]);
  p.draw();
  expect(p.sent).toBeEmpty();
  p.press("Members", "ArrowLeft");
  expect(p.received(P.TRIBE_LOG).bool()).toBe(false);
  p.press("Log", "ArrowRight");
  expect(p.received(P.TRIBE_LOG).bool()).toBe(true);
  p.key("Backquote");
  expect(p.received(P.TRIBE_LOG).bool()).toBe(false);
  p.key("Backquote");
  expect(p.received(P.TRIBE_LOG).bool()).toBe(true);
  p.key("Escape");
  expect(p.received(P.TRIBE_LOG).bool()).toBe(false);
  expect(p.panel.isOpen()).toBe(false);
  expect(p.sent).toBeEmpty();
});

test("the field menu opens the tribe card while its screen loads and retries", () => {
  const loaded = playScreens.code, ask = spyOn(playScreens, "ask").mockImplementation(() => {});
  try {
    playScreens.code = null;
    const p = player();
    p.key("Comma");
    const entry = p.ui.frame.nodes.slice(0, p.ui.frame.count).find(n => n.interactive && n.label === "Tribe")!;
    expect(entry).toBeDefined();
    p.ui.pointer(0, entry.key, 0, 0, 0, p.session);
    p.draw();
    expect(p.ui.frame.panelPage?.id).toBe("tribe-loading");
    expect(ask).toHaveBeenCalledTimes(1);
    p.key("Enter");
    expect(p.ui.chat.open).toBe(false);
    playScreens.failed = true;
    p.draw();
    expect(p.ui.frame.find(p.ui.menuFocus)?.text).toBe("Retry");
    p.key("Enter");
    expect(ask).toHaveBeenCalledTimes(2);
    playScreens.failed = false;
    playScreens.code = loaded;
    p.draw();
    expect(p.panel.isOpen()).toBe(true);
    expect(p.nodes().some(n => n.interactive && n.text === "Found")).toBe(true);
  } finally {
    ask.mockRestore();
    playScreens.code = loaded;
    playScreens.failed = false;
  }
});

test("the tribe controls keep distinct keys after the survivor joins", () => {
  const p = player(2, "Owls");
  for (const mine of p.panel.bands) for (const other of p.ui.screens) {
    if (other === p.panel) continue;
    for (const band of other.bands) {
      expect(mine.from >= band.from + band.count || mine.from + mine.count <= band.from, other.name).toBe(true);
    }
  }
  p.tribe.offers = Array.from({ length: 820 }, (_, i) => ({
    incoming: i === 811, team: i + 10, tribe: "Tribe " + i, alliance: 0, name: "Watch",
  }));
  p.key("Backslash");
  const cards = p.nodes(), keys = cards.map(n => n.key);
  expect(new Set(keys).size).toBe(keys.length);
  for (const key of keys) expect(p.panel.bands.some(b => key >= b.from && key < b.from + b.count)).toBe(true);
  p.key("Enter");
  expect(p.received(P.TRIBE_ALLY_ACCEPT).varint()).toBe(821);
  p.press("Next offers");
  expect(p.nodes().map(n => n.text)).toContain("Offer to Tribe 819 to form Watch");
  p.press("Previous offers");
  p.press("Decline");
  expect(p.received(P.TRIBE_ALLY_DECLINE).varint()).toBe(821);
});


test("an invitation arriving during a name edit gives Enter to Accept", () => {
  const p = player();
  p.key("Backslash");
  p.edit("Tribe name", "Herons");
  Object.assign(p.tribe, { invite: "Owls", inviteBy: "Bea" });
  p.draw();
  expect(p.ui.frame.find(p.ui.menuFocus)?.text).toBe("Accept");
  p.key("Enter");
  p.received(P.TRIBE_ACCEPT);
  expect(p.sent).toBeEmpty();
});

test("a click on the rail's Tribe tab opens the panel under the rail, and Escape shuts it", () => {
  const p = player(0, "Owls");
  p.key("KeyO");
  const tab = () => p.ui.frame.nodes.slice(0, p.ui.frame.count).find((n) => n.key >= KEY_RAIL_TAB && n.key < KEY_RAIL_TAB + 10 && n.label === "Tribe");
  expect(tab()?.panelClass).toBe("instrument-key");
  p.ui.pointer(0, tab()!.key, 0, 0, 0, p.session);
  p.draw();
  expect([p.panel.isOpen(), p.ui.screen("menu").isOpen(), tab()?.panelClass]).toEqual([true, false, "instrument-key instrument-chosen"]);
  expect(Math.min(...p.nodes().map((n) => n.y))).toBeGreaterThanOrEqual(RAIL_BAND);
  // Its own Members, Alliances and Log stay: they are the tribe's, not the rail's.
  expect(p.nodes().filter((n) => ["Members", "Alliances", "Log"].includes(n.text)).length).toBe(3);
  p.key("Escape");
  expect([p.panel.isOpen(), tab()]).toEqual([false, undefined]);
});
