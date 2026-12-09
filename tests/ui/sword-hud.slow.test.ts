// Sword play's panel against the rules, at every tick (client/core/hud/sword.ts, shared/sim/wield-late.ts): a press
// is in time exactly while the bar's end is inside the mark, and a sweep is perfect exactly when it is let go inside one.
// One case of each is in hud-widgets.test.ts.

import { expect, test } from "bun:test";
import { REX_SWORD } from "../../content/creatures/rex-sword.ts";
import { BTN_CROUCH, BTN_PRIMARY, BTN_RELOAD, BTN_SECONDARY, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { ACT_COOL, ACT_DRAW, ACT_NONE, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { CUT_JOINED, POWER_FULL, POWER_HEIGHT_SHIFT, POWER_PERFECT, POWER_STEP, RECOVER_RECOIL, RECOVER_REEL, RECOVER_THROWN } from "../../shared/sim/wield.ts";
import { REX_MOVES, REX_SLICES } from "../fixtures/sword-moves.ts";
import { SWORD_BAR, SWORD_JOIN, SWORD_PARRY, SWORD_PRESS, SWORD_SPAN, SWORD_TITLE, SWORD_WORD, swordRider, type SwordRider } from "../fixtures/sword-hud.ts";

/** Whether the bar's end, `head` ticks into a move of `ticks`, is inside one of the panel's marks. */
function marked(r: SwordRider, head: number, ticks: number): boolean {
  const sw = r.hud.sword!;
  for (let i = 0; i < sw.spans; i++) if (head >= sw.span[i * 2]! * ticks - 1e-6 && head < sw.span[i * 2 + 1]! * ticks - 1e-6) return true;
  return false;
}

/** A rider in the first cut, or with `chained` in the second, reached by a press in the first's window. */
function cutting(chained: boolean): SwordRider {
  const r = swordRider();
  r.tick(BTN_PRIMARY);
  if (chained) {
    while (r.b.actTicks < REX_SWORD.sword_slice_1.press[0] - 1) r.tick();
    r.tick(BTN_PRIMARY);
    while ((r.b.creaturePower & POWER_STEP) === 1) r.tick();
  }
  return r;
}

test("a press chains in time exactly while the bar's end is inside the mark, at every tick of both cuts", () => {
  for (const [chained, timing] of [[false, REX_SWORD.sword_slice_1], [true, REX_SWORD.sword_slice_2]] as const) for (const into of [0.05, 0.5, 0.95]) {
    for (let at = 1; at < timing.frames - 1; at++) {
      const r = cutting(chained), step = r.b.creaturePower & POWER_STEP, where = `cut ${step}, tick ${at} and ${into}`;
      while (r.b.actTicks < at) r.tick(0, into);
      const inside = marked(r, r.head(), timing.frames);
      r.tick(BTN_PRIMARY, into);
      const sw = r.hud.sword!, word = sw.word, fell = sw.press * timing.frames, from = sw.span[0]! * timing.frames, to = sw.span[1]! * timing.frames;
      while (r.b.act === ACT_SWING && (r.b.creaturePower & POWER_STEP) === step) r.tick(0, into);
      const joined = r.b.act === ACT_SWING && ((r.b.creaturePower >> POWER_HEIGHT_SHIFT) & 3) === CUT_JOINED;
      expect([inside, word === "In time"], where).toEqual([joined, joined]);
      // The mark of the press is where the bar's end stood, inside the window only for a press in time.
      expect(fell, where).toBeCloseTo(at + into, 5);
      expect(fell >= from - 1e-6 && fell < to + 1e-6, where).toBe(joined);
      if (!joined) expect(word, where).toBe(at + into < timing.press[0] ? "Early" : "Late");
    }
  }
});

test("a sweep is perfect exactly when let go inside a glint's mark, quick before it is wound, and says its height", () => {
  const sweep = REX_MOVES.sweep!, full = sweep.wind.timing.frames, glints: number[] = [];
  for (let held = 1; held <= sweep.most; held++) {
    const r = swordRider(), act = (): number => r.b.act;
    r.tick(BTN_SECONDARY);
    while (act() === ACT_DRAW && r.b.actTicks < held) r.tick(BTN_SECONDARY);
    if (act() !== ACT_DRAW) continue;
    const inside = marked(r, r.head(), sweep.most), f = r.draw();
    expect([f.find(SWORD_TITLE)?.text, f.find(SWORD_WORD)?.text], `held ${held}`).toEqual(["Sweep", "Middle"]);
    expect(r.span(f.find(SWORD_JOIN)!, sweep.most)[0]).toBeCloseTo(full, 0);
    while (act() === ACT_DRAW) r.tick();
    expect(act(), `held ${held}`).toBe(ACT_RELOAD);
    const p = r.b.creaturePower, perfect = (p & POWER_PERFECT) !== 0, whole = (p & POWER_FULL) !== 0;
    expect(inside, `held ${held}`).toBe(perfect);
    expect(r.hud.sword!.word, `held ${held}`).toBe(perfect ? "Perfect" : whole ? "" : "Quick");
    expect(r.hud.ammo).toMatch(/^Sweep in \d+ s$/);
    if (perfect) glints.push(held);
  }
  // Each glint is as long as the content says, and the marks are as many as the glints.
  const r = swordRider();
  r.tick(BTN_SECONDARY);
  r.tick(BTN_SECONDARY);
  expect(glints.length).toBe(r.hud.sword!.spans * sweep.glint);
  // The look picks the height as the hold goes on.
  for (const [pitch, word] of [[(sweep.look.high + 2) / 360 * 65536, "High"], [(sweep.look.low - 2) / 360 * 65536, "Low"], [0, "Middle"]] as const) {
    r.pitch = pitch;
    r.tick(BTN_SECONDARY);
    expect(r.draw().find(SWORD_WORD)?.text).toBe(word);
  }
});

test("the panel names the guard, a clash and a reel, and shows nothing at rest or in a toss", () => {
  const r = swordRider(), parry = REX_MOVES.guard!.parry!;
  r.tick();
  expect([r.hud.sword!.on, r.draw().count]).toEqual([true, 0]);
  // The guard's bar is the stamina it holds by. The parry's window runs down at its start through the parry's ticks.
  r.tick(BTN_CROUCH);
  let f = r.draw();
  expect(f.find(SWORD_TITLE)?.text).toBe("Guard");
  expect(f.find(SWORD_BAR)!.value).toBeCloseTo(r.b.stamina / (r.b.staminaMax * STAMINA_UNITS), 5);
  const open = f.find(SWORD_PARRY)!.w;
  r.tick(BTN_CROUCH);
  expect(r.draw().find(SWORD_PARRY)!.w).toBeLessThan(open);
  while (r.head() < parry.ticks) r.tick(BTN_CROUCH);
  expect(r.draw().find(SWORD_PARRY)).toBeNull();
  while (r.b.act !== ACT_NONE) r.tick();
  r.tick(BTN_RELOAD);
  expect([r.b.act !== ACT_NONE, r.draw().count]).toEqual([true, 0]);
  for (const [recovery, word] of [[RECOVER_RECOIL, "Clash"], [RECOVER_REEL, "Staggered"], [RECOVER_THROWN, "Parried"]] as const) {
    // A recovery is the server's to start (server/heavy.ts): here it is written to the body as a correction writes it.
    r.b.act = ACT_COOL;
    r.b.actTicks = 0;
    r.b.creaturePower = recovery;
    r.tick();
    f = r.draw();
    expect([f.find(SWORD_TITLE)?.text, f.find(SWORD_PRESS), f.find(SWORD_SPAN)]).toEqual([word, null, null]);
    expect(f.find(SWORD_BAR)!.value).toBeCloseTo(r.head() / r.actions.wield!.recover[recovery]!.ticks, 5);
  }
});

test("a wield with a string and no sweep shows its cuts, and its old second attack by its name", () => {
  const r = swordRider(REX_SLICES);
  expect(r.actions.wield!.sweep).toBeUndefined();
  r.tick(BTN_PRIMARY);
  expect(r.draw().find(SWORD_TITLE)?.text).toBe("Slice");
  while (r.b.act !== ACT_NONE) r.tick();
  r.tick(BTN_SECONDARY);
  const f = r.draw();
  expect([r.b.act, f.find(SWORD_TITLE)?.text, f.find(SWORD_WORD), f.find(SWORD_SPAN)]).toEqual([ACT_RELOAD, "Spin", null, null]);
  expect(r.hud.sword!.touch).toEqual(["Slice", "Spin", "", ""]);
});
