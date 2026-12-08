// The level's line under the hotbar (client/core/hud/level.ts) and the character screen's title and bar. The line is
// filled from a session that never met a server, told what a server would say; whole clients on the harness show that
// what the server sends reaches it.

import { expect, test } from "bun:test";
import { GAIN_LEAST, GAIN_MS, KEY_LEVEL, LEVEL, gainText, levelTable } from "../../client/core/hud/level.ts";
import { HudFill } from "../../client/core/hud/widget.ts";
import { KEY_ZONE_LOOK, KEY_ZONE_MOVE } from "../../client/core/touch.ts";
import { CharacterScreen, KEY_CHAR_POINTS, KEY_CHAR_TITLE, KEY_CHAR_XP, TAB_ENGRAMS, TAB_STATS } from "../../client/core/ui/character.ts";
import { FIGURE_DIAL, FIGURE_KEY } from "../../client/core/ui/figure-box.ts";
import { SHEET_CHAR, SHEET_PLUS, SHEET_SLOT } from "../../client/core/ui/stat-sheet.ts";
import { IMAGE_FIGURE } from "../../client/core/figure-load.ts";
import { BitWriter } from "../../shared/net/codec.ts";
import { FIGURE_SURVIVOR, K_BAR, K_DIAL, K_IMAGE, K_TEXT, UiFrame, lineHeight, textWidth, type UiNode } from "../../client/core/ui/nodes.ts";
import { S_OXYGEN, S_STAMINA } from "../../client/core/ui/style.ts";
import { CMD_SPEND, RESULT_OK, SESSION_ALIVE, SESSION_DEAD } from "../../shared/net/protocol.ts";
import { STAT_NAMES } from "../../shared/sim/genome.ts";
import { covered, meets } from "../fixtures/boxes.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { PHONES, WINDOWS, camp, direct, id, resize, screen, send, shown, until, type Direct } from "../kit/kit.ts";

const reg = coreRegistry();
const table = levelTable(reg)!;
const LAST = table.length;
const WORDS = KEY_LEVEL, BAR = KEY_LEVEL + 1, LIT = KEY_LEVEL + 2, GAIN = KEY_LEVEL + 3;

/** A survivor's interface, and what a server says of its experience at a time: the level's line is filled and the frame built. */
function told(): { d: Direct; say(now: number, xp: number, level: number, points?: number): UiFrame; at(now: number): UiFrame } {
  const d = direct(1280, 720), c = new HudFill();
  c.session = d.session;
  const at = (now: number): UiFrame => {
    c.nowMs = now;
    LEVEL.fill!(d.hud, c);
    return d.build();
  };
  const say = (now: number, xp: number, level: number, points = 0): UiFrame => {
    const p = d.session.progress;
    p.xp = xp; p.level = level; p.statPoints = points; p.version++;
    return at(now);
  };
  return { d, say, at };
}

/** The level's nodes fit the frame and their words fit them; none meets a node of anything else. */
function clear(f: UiFrame, where: string): void {
  const all = f.nodes.slice(0, f.count), mine = all.filter((n) => n.key >= KEY_LEVEL && n.key <= GAIN);
  const own = (n: UiNode): boolean => mine.includes(n);
  expect(mine.map((n) => n.key), where).toEqual([WORDS, BAR, LIT, GAIN]);
  for (const n of mine) {
    const who = `${where} key=${n.key}`;
    expect(n.x >= 0 && n.y >= 0 && n.x + n.w <= f.width && n.y + n.h <= f.height, who).toBe(true);
    expect(n.w, who).toBeGreaterThan(0);
    if (n.kind === K_TEXT) {
      expect(textWidth(n.text, n.style), who).toBeLessThanOrEqual(n.w + 0.01);
      expect(n.h, who).toBeGreaterThanOrEqual(lineHeight(n.style));
      expect(n.y + n.h, who).toBeLessThan(f.height - f.bottom);
    }
    for (const q of all) {
      // A finger's two zones lie under the whole HUD, and the lit bar lies on the bar.
      if (q === n || q.key === KEY_ZONE_MOVE || q.key === KEY_ZONE_LOOK || (own(q) && n.key + q.key === BAR + LIT)) continue;
      expect(meets(covered(n), covered(q)), `${who} and ${q.key}`).toBe(false);
    }
  }
  // Wide enough to read as a bar.
  expect(f.find(BAR)!.w, where).toBeGreaterThanOrEqual(100);
}

test("the bar is half full halfway to the next level, and full at the last", () => {
  const { say } = told();
  const from = table[22]!, to = table[23]!;
  let f = say(0, (from + to) / 2, 23);
  expect([f.find(WORDS)!.text, f.find(BAR)!.kind, f.find(BAR)!.style]).toEqual(["Lv 23", K_BAR, S_OXYGEN]);
  expect(f.find(BAR)!.value).toBeCloseTo(0.5, 6);
  f = say(100, from, 23);
  expect(f.find(BAR)!.value).toBe(0);
  f = say(200, table[LAST - 1]!, LAST);
  expect([f.find(WORDS)!.text, f.find(BAR)!.value]).toEqual([`Lv ${LAST}`, 1]);
});

test("no line shows before the server has said the level, or without a living body", () => {
  const { d, say, at } = told();
  expect(at(0).find(BAR)).toBeNull();
  expect(say(100, 30, 3).find(BAR)).not.toBeNull();
  d.session.sessionState = SESSION_DEAD;
  const f = at(200);
  expect([f.find(WORDS), f.find(BAR), f.find(GAIN)]).toEqual([null, null, null]);
});

test("a gain shows by the bar, a second adds to it, and the line clears", () => {
  const { say, at } = told();
  say(0, 100, 5);
  let f = say(1000, 112.5, 5);
  expect([f.find(GAIN)!.text, f.find(GAIN)!.alpha]).toEqual(["+12.5 xp", 1]);
  // The second comes while the first shows, and the two seconds start again.
  f = say(2500, 120, 5);
  expect(f.find(GAIN)!.text).toBe("+20 xp");
  expect(at(2500 + GAIN_MS - 1000).find(GAIN)!.text).toBe("+20 xp");
  // It fades at its end, then is gone, and the next gain starts from nothing.
  const fading = at(2500 + GAIN_MS - 100).find(GAIN)!.alpha;
  expect(fading > 0 && fading < 1).toBe(true);
  expect(at(2500 + GAIN_MS).find(GAIN)).toBeNull();
  expect(say(9000, 123, 5).find(GAIN)!.text).toBe("+3 xp");
});

test("a gain too small to count neither starts the line nor adds to it", () => {
  const { say } = told();
  say(0, 100, 5);
  expect(say(1000, 100 + GAIN_LEAST / 2, 5).find(GAIN)).toBeNull();
  expect(say(2000, 110, 5).find(GAIN)!.text).toBe("+9.8 xp");
  // It moves the bar all the same.
  const before = say(2100, 110, 5).find(BAR)!.value, f = say(2200, 110 + GAIN_LEAST / 2, 5);
  expect([f.find(GAIN)!.text, f.find(BAR)!.value > before]).toEqual(["+9.8 xp", true]);
});

test("a whole gain prints plain, a fraction to one decimal, thousands with commas", () => {
  expect([gainText(12), gainText(12.5), gainText(0.1 + 0.2), gainText(1250), gainText(1250.25)]).toEqual(["+12 xp", "+12.5 xp", "+0.3 xp", "+1,250 xp", "+1,250.3 xp"]);
  // Less than a twentieth shows nothing.
  expect(gainText(0.04)).toBe("");
});

test("the first experience after joining or rising again is not a gain", () => {
  const { d, say, at } = told();
  // Joined with experience already earned.
  expect(say(0, 2410, 22).find(GAIN)).toBeNull();
  expect(say(500, 2420, 22).find(GAIN)!.text).toBe("+10 xp");
  // Dead, then risen with other experience: no gain, and the old one is not carried over.
  d.session.sessionState = SESSION_DEAD;
  at(600);
  d.session.sessionState = SESSION_ALIVE;
  const f = say(700, 2600, 23);
  expect([f.find(WORDS)!.text, f.find(GAIN), f.find(LIT)]).toEqual(["Lv 23", null, null]);
  // Experience lost is not a gain either.
  expect(say(800, 2550, 23).find(GAIN)).toBeNull();
});

test("a new level lights the bar for a moment", () => {
  const { say, at } = told();
  expect(say(0, 18, 2).find(LIT)).toBeNull();
  let f = say(1000, 25, 3);
  expect([f.find(WORDS)!.text, f.find(LIT)!.style, f.find(LIT)!.alpha, f.find(LIT)!.value]).toEqual(["Lv 3", S_STAMINA, 1, f.find(BAR)!.value]);
  expect(f.find(KEY_LEVEL + 4)?.text).toBe("Level 3 reached");
  f = at(2000);
  expect(f.find(LIT)!.alpha > 0 && f.find(LIT)!.alpha < 1).toBe(true);
  expect(at(4000).find(LIT)).toBeNull();
  expect(at(4000).find(KEY_LEVEL + 4)).toBeNull();
});

test("the desktop level bar offers unspent points and the idle touch dock stays clear", () => {
  const { d, say } = told();
  expect(say(0, 2800, 24, 2).find(WORDS)!.text).toBe("Level 24 · P to spend");
  expect(say(100, 2800, 24, 1).find(WORDS)!.text).toBe("Level 24 · P to spend");
  expect(say(200, 2800, 24, 0).find(WORDS)!.text).toBe("Lv 24");
  // On a phone the vitals sheet holds the level and unspent points.
  const phone = direct(844, 390, [47, 0, 47, 21], { finger: true });
  Object.assign(phone.hud.levelBar, d.hud.levelBar);
  expect(phone.build().find(WORDS)).toBeNull();
  phone.hud.levelBar.points = 1;
  expect(phone.build().find(WORDS)).toBeNull();
});

test("a fill makes the line's words again only when the server says more", () => {
  const { d, say, at } = told();
  say(0, 100, 5, 1);
  // The words are made from the level: a fill that does not read it makes none.
  let reads = 0;
  Object.defineProperty(d.session.progress, "level", { get: () => (reads++, 5) });
  for (let now = 16; now < 1000; now += 16) at(now);
  expect([reads, d.hud.levelBar.label, d.hud.levelBar.spend]).toEqual([0, "Lv 5", "Level 5 · P to spend"]);
});

test("experience given on a server reaches the bar, the gain and the call to spend", () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada), levels = levelTable(ada.registry)!;
  expect([shown(view, WORDS), shown(view, GAIN)]).toEqual(["Lv 1", null]);
  // Half of the way to the second level, then past the third.
  const half = levels[1]! / 2;
  h.say(ada, `addxp ${half}`);
  expect([shown(view, WORDS), shown(view, GAIN)]).toEqual(["Lv 1", gainText(half)]);
  // The drip that comes with time may have added a little.
  expect(view.app.ui.frame.find(BAR)!.value).toBeCloseTo(ada.progress.xp / levels[1]!, 6);
  expect(view.app.ui.frame.find(BAR)!.value).toBeCloseTo(0.5, 1);
  h.say(ada, `addxp ${levels[2]! - half}`);
  expect([ada.progress.level, ada.progress.statPoints]).toEqual([3, 2]);
  expect([shown(view, WORDS), shown(view, GAIN), view.app.ui.frame.find(LIT) !== null]).toEqual(["Level 3 · P to spend", gainText(levels[2]!), true]);
  h.run(GAIN_MS + 500);
  expect([shown(view, GAIN), view.app.ui.frame.find(LIT)]).toEqual([null, null]);
  const health = STAT_NAMES.indexOf("health");
  expect([send(h, ada, CMD_SPEND, (w) => w.u8(health)), send(h, ada, CMD_SPEND, (w) => w.u8(health))]).toEqual([RESULT_OK, RESULT_OK]);
  h.run(200);
  // A point spent is not experience earned.
  expect([shown(view, WORDS), shown(view, GAIN)]).toEqual(["Lv 3", null]);
});

test("a server's cap on experience short of a level leaves no level to show ahead", () => {
  const ramp = "(ExperiencePointsForLevel[0]=10,ExperiencePointsForLevel[1]=30,ExperiencePointsForLevel[2]=60)";
  const { h, ada } = camp({ screen: true, rules: { LevelExperienceRampOverrides: ramp, OverrideMaxExperiencePointsPlayer: 45, GenericXPMultiplier: 0 } });
  const view = screen(h, ada);
  // Level 4 takes 60, which the cap of 45 never lets her have.
  expect(levelTable(ada.registry)).toEqual([0, 10, 30]);
  h.say(ada, "addxp 1000");
  expect([ada.progress.xp, ada.progress.level]).toEqual([45, 3]);
  expect(view.app.ui.frame.find(BAR)!.value).toBe(1);
  view.app.ui.screen<CharacterScreen>("character").open = true;
  h.run(100);
  expect([shown(view, KEY_CHAR_TITLE), view.app.ui.frame.find(KEY_CHAR_XP)!.value]).toEqual(["Level 3 · 45 xp", 1]);
});

test("the level's line fits and overlaps nothing at four window shapes", () => {
  const { h, ada } = camp({ screen: true, gear: ["pistol"] });
  const view = screen(h, ada);
  view.app.ui.settings.vitalLabels = true;
  takeInHand(h, ada, id("pistol"));
  expect(until(h, () => ada.own.rounds > 0, 10)).toBe(true);
  for (const [name, width, height] of WINDOWS) {
    // A level each time, once the last gain has gone: the call to spend, the gain and the lit bar show by the ammunition line.
    h.run(GAIN_MS + 100);
    h.say(ada, "addxp 1250.5", 100);
    resize(h, view, width, height);
    expect(shown(view, GAIN), name).toBe("+1,250.5 xp");
    expect(shown(view, WORDS), name).toBe(`Level ${ada.progress.level} · P to spend`);
    clear(view.app.ui.frame, name);
  }
});

test("a level gain clears the touch dock and fits every phone and tablet", () => {
  for (const [name, width, height, insets] of PHONES) {
    for (const muted of [false, true]) {
      const d = direct(width, height, insets, { finger: true });
      d.ui.settings.muted = muted;
      d.ui.settings.vitalLabels = true;
      d.hud.prompt = "E  ride raptor";
      d.hud.ammo = "pistol round  6 / 54";
      // The longest it gets: the last level with a point to spend, a large gain, the bar lit.
      Object.assign(d.hud.levelBar, { shown: true, label: `Lv ${LAST}`, points: 1, gainText: "+1,250.5 xp", gainAlpha: 1, flash: 1 });
      const f = d.build(), toast = f.find(GAIN)!;
      expect(toast.text, name).toBe(`Lv ${LAST} · +1,250.5 xp`);
      expect(f.find(BAR), name).toBeNull();
      expect(toast.y + toast.h, name).toBeLessThan(f.height - f.bottom - 44 / f.unit);
      expect(toast.x >= f.left && toast.x + toast.w <= f.width - f.right, name).toBe(true);
    }
  }
});

/** The character screen of a survivor with this experience, at a desktop's window. */
function sheet(xp: number, level: number, points = 0): UiFrame {
  const f = new UiFrame();
  f.begin(16 / 9);
  new CharacterScreen().draw(f, survivor(xp, level, points) as never, reg);
  return f;
}

/** What the survivor's sheet reads of a session: progress, stamina and the load carried. */
function survivor(xp: number, level: number, points: number) {
  const spent = STAT_NAMES.map((name) => (name === "weight" ? 3 : 0));
  const progress = { xp, level, statPoints: points, spent, melee: 1.25, speed: 1, crafting: 1, engramPoints: 0, engrams: [], jobs: [], version: 1 };
  return { progress, ownKind: reg.index.get("core:survivor")!, own: { stamina: 75000, staminaMax: 100 }, driving: -1, hasVitals: false, carryWeight: [42.5, 120] };
}

test("the character screen's title and bar say how far the next level is", () => {
  const from = table[22]!, to = table[23]!;
  const f = sheet(from + (to - from) / 4 + 0.25, 23);
  expect(f.find(KEY_CHAR_TITLE)!.text).toBe(`Level 23 · ${Math.floor(from + (to - from) / 4).toLocaleString("en-US")} / ${to.toLocaleString("en-US")} xp`);
  expect(f.find(KEY_CHAR_TITLE)!.text).toMatch(/^Level 23 · \d,\d{3} \/ \d,\d{3} xp$/);
  const bar = f.find(KEY_CHAR_XP)!, title = f.find(KEY_CHAR_TITLE)!;
  expect(bar.kind).toBe(K_BAR);
  expect(bar.value).toBeCloseTo(0.25, 2);
  // Under the title, as wide as it.
  expect([bar.x, bar.w, bar.y >= title.y + title.h]).toEqual([title.x, title.w, true]);
});

test("at the last level the character screen's title drops the next threshold", () => {
  const most = table[LAST - 1]!, f = sheet(most, LAST);
  expect(f.find(KEY_CHAR_TITLE)!.text).toBe(`Level ${LAST} · ${Math.floor(most).toLocaleString("en-US")} xp`);
  expect(f.find(KEY_CHAR_XP)!.value).toBe(1);
});

test("a stat's row says its value as the server has it and the points spent on it; its + says what a point adds", () => {
  const f = sheet(30, 3, 2);
  const said = f.nodes.slice(0, f.count).map((n) => n.text);
  expect(said).toEqual(expect.arrayContaining(["Stamina", "75.0 / 100.0", "Weight", "42.5 / 120.0", "3 spent", "Melee", "125.0%", "Torpidity"]));
  const plus = (name: string): string | undefined => f.find(SHEET_CHAR + SHEET_PLUS + STAT_NAMES.indexOf(name as never))?.label;
  expect([plus("health"), plus("oxygen"), plus("speed"), plus("torpidity")]).toEqual(["A point into health: +10%", "A point into oxygen: +20%", "A point into speed: +1.5%", undefined]);
  // With no point to spend there is no "+".
  expect(sheet(30, 3, 0).find(SHEET_CHAR + SHEET_PLUS)).toBeNull();
});

test("on a phone on its side the stat rows come before the figure, so a point needs no scroll", () => {
  const rowAbove = (height: number, aspect: number): boolean => {
    const f = new UiFrame();
    f.begin(aspect);
    f.unit = height / f.height;
    new CharacterScreen().draw(f, { ...survivor(30, 3, 2), inventory: { armor: 0, wardrobe: 5, item: [] } } as never, reg);
    return f.find(SHEET_CHAR + SHEET_PLUS)!.y < f.find(SHEET_CHAR + SHEET_SLOT)!.y;
  };
  expect([rowAbove(390, 844 / 390), rowAbove(800, 16 / 10)]).toEqual([true, false]);
});

test("the + spends a point at once, and spending the last one turns to Engrams", () => {
  const screen = new CharacterScreen(), sent: number[][] = [];
  const s = { ...survivor(30, 3, 2), command: (op: number, args: (w: BitWriter) => void) => { const w = new BitWriter(8); args(w); sent.push([op, ...w.bytes()]); return sent.length; } };
  const f = new UiFrame();
  f.begin(16 / 9);
  screen.draw(f, s as never, reg);
  screen.click(SHEET_CHAR + SHEET_PLUS, s as never, reg);
  f.begin(16 / 9);
  screen.draw(f, s as never, reg);
  // The server has not answered; the sheet counts the point as spent.
  expect([screen.tab, f.find(KEY_CHAR_POINTS)!.text.startsWith("1 stat points")]).toEqual([TAB_STATS, true]);
  screen.click(SHEET_CHAR + SHEET_PLUS + 5, s as never, reg);
  expect([screen.tab, sent]).toEqual([TAB_ENGRAMS, [[CMD_SPEND, 0], [CMD_SPEND, 5]]]);
});

test("the character sheet asks for the survivor's figure, which its turner turns; a phone asks a still", () => {
  const screen = new CharacterScreen(), s = survivor(30, 3, 0) as never, f = new UiFrame(), dial = SHEET_CHAR + FIGURE_DIAL;
  const build = (c: object | null = null): UiFrame => (f.begin(16 / 9), screen.draw(f, s, reg, c as never), f);
  build();
  expect(f.figure).toMatchObject({ subject: FIGURE_SURVIVOR, key: SHEET_CHAR + FIGURE_KEY, dial, turn: 0, still: false });
  const hit = f.find(dial)!;
  expect([hit.kind, hit.interactive, hit.w, hit.h]).toEqual([K_DIAL, true, f.figure!.w, f.figure!.h]);
  // 90 units along is a quarter turn, and a move after the release turns nothing; an arrow is a 24th of a turn.
  const turner = f.figure!.turner!;
  for (const [kind, x] of [[0, 100], [2, 145], [2, 190], [1, 190], [2, 400]]) turner.pointer(kind!, x!);
  expect(build().figure!.turn).toBeCloseTo(0.25);
  turner.nudge(-1);
  expect(build().figure!.turn).toBeCloseTo(0.25 - 1 / 24);
  // The picture takes the box once one has come.
  expect(f.find(SHEET_CHAR + FIGURE_KEY)).toBeNull();
  f.images[IMAGE_FIGURE] = { width: 2, height: 2, data: new Uint8ClampedArray(16), version: 1 };
  const image = build().find(SHEET_CHAR + FIGURE_KEY)!;
  expect([image.kind, image.image, image.x, image.w, image.h]).toEqual([K_IMAGE, IMAGE_FIGURE, hit.x, hit.w, hit.h]);
  expect(build({ inputDevice: 2 }).figure!.still).toBe(true);
});
