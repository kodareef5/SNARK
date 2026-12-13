import { expect, test } from "bun:test";
import { AdminGun } from "../../client/core/admin-gun.ts";
import { CROSSHAIR, KEY_CROSS, KEY_GUN_MODE } from "../../client/core/hud/crosshair.ts";
import { HudFill } from "../../client/core/hud/widget.ts";
import { KEY_TOUCH_BUTTON, T_ATTACK, T_JUMP, T_PULSE, T_RELOAD } from "../../client/core/touch.ts";
import { KEY_GUN_EQUIP } from "../../client/core/ui/admin-tool.ts";
import { KEY_CREATIVE_TAB } from "../../client/core/ui/creative.ts";
import { KEY_PROMPT } from "../../client/core/ui/hud.ts";
import { KEY_CREATIVE_PASSWORD, KEY_MENU_CREATIVE } from "../../client/core/ui/menu.ts";
import { textWidth, type UiNode } from "../../client/core/ui/nodes.ts";
import { GUN_BLINK, GUN_DESTROY, GUN_INSPECT, gunTint } from "../../shared/admin-gun.ts";
import { direct, PHONES } from "../kit/screen.ts";

test("Creative keeps the admin gun behind the password and returns to play", () => {
  const { ui, session, build } = direct(1280, 720, undefined, { bare: true });
  const press = (key: number) => ui.pointer(0, key, 0, 0, 0, session);
  const enter = () => ui.key("Enter", true, false, session);
  session.state = "active";
  session.ownHandle = 1;
  session.creative = true;
  ui.escaped();
  press(KEY_MENU_CREATIVE);
  const f = build(), tab = KEY_CREATIVE_TAB + 1;
  expect(f.find(KEY_CREATIVE_PASSWORD)?.interactive).toBe(true);
  expect(f.find(tab)).toBeNull();
  press(tab);
  press(KEY_GUN_EQUIP);
  expect(session.adminGun).toBeNull();
  session.admin = true;
  build();
  expect(f.find(tab)?.text).toBe("Admin gun");
  ui.key("ArrowUp", true, false, session);
  expect(ui.menuFocus).toBe(tab);
  enter();
  build();
  expect(f.find(KEY_GUN_EQUIP)?.focus).toBe(true);
  expect(f.nodes.slice(0, f.count).filter(n => n.tint >= 0).map(n => n.tint)).toEqual([
    gunTint(GUN_BLINK), gunTint(GUN_INSPECT), gunTint(GUN_DESTROY),
  ]);
  enter();
  expect([session.adminGun?.mode, ui.playingField]).toEqual([GUN_BLINK, true]);
  ui.escaped();
  press(KEY_MENU_CREATIVE);
  expect(build().find(KEY_GUN_EQUIP)?.text).toBe("Stow admin gun");
  press(KEY_GUN_EQUIP);
  expect([session.adminGun?.mode, ui.playingField]).toEqual([0, true]);
  session.own.seat = 1;
  ui.escaped();
  press(KEY_MENU_CREATIVE);
  expect(build().find(KEY_GUN_EQUIP)?.interactive).toBe(false);
  press(KEY_GUN_EQUIP);
  expect(session.adminGun?.mode).toBe(0);
});

const overlaps = (a: UiNode, b: UiNode) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("The mode, touch actions and live readings stay clear of the reticle", () => {
  const d = direct(1280, 720, undefined, { bare: true, finger: true });
  const { session, hud, ui, build } = d;
  const fill = new HudFill();
  fill.session = session;
  session.admin = session.creative = true;
  const gun = session.adminGun = new AdminGun();
  gun.mode = GUN_INSPECT;
  gun.text = "core:raptor · A long name #148133071\nLv 12 · HP 210/250 · Team 5\nX 40.1   Y 2.0   Z 14.2";
  hud.prompt = "E ride";
  hud.crosshair = false;
  CROSSHAIR.fill!(hud, fill);
  hud.gunDevice = 2;
  ui.settings.playControls = true;
  for (const [where, width, height, insets] of PHONES) {
    d.width = width;
    d.height = height;
    d.insets = insets;
    const f = build(), card = f.find(KEY_GUN_MODE + 1)!, cross = f.find(KEY_CROSS)!;
    expect([cross.tint, cross.x + cross.w / 2, cross.y + cross.h / 2]).toEqual([gunTint(GUN_INSPECT), f.width / 2, f.height / 2]);
    expect(f.find(KEY_PROMPT)).toBeNull();
    expect(f.find(KEY_GUN_MODE)?.text).toBe("Inspect");
    expect(overlaps(card, cross)).toBe(false);
    expect([4, 5, 6].map(i => f.find(KEY_GUN_MODE + i)?.text).join("\n")).toBe(gun.text);
    const buttons = [T_ATTACK, T_PULSE, T_RELOAD, T_JUMP].map(b => f.find(KEY_TOUCH_BUTTON + b)!);
    expect(buttons.map(b => b.label)).toEqual(["Inspect", "Mode", "Stow", "Jump"]);
    expect(ui.touchPlay!.worldAction).toBe(false);
    for (const b of buttons) {
      expect(overlaps(card, b), where + " " + b.label).toBe(false);
      expect(textWidth(b.text, b.style)).toBeLessThanOrEqual(b.w);
    }
  }
  gun.mode = GUN_DESTROY;
  gun.text = "";
  expect(build().find(KEY_CROSS)?.tint).toBe(gunTint(GUN_DESTROY));
  expect(ui.frame.find(KEY_GUN_MODE)?.text).toBe("Destroy");
  session.admin = false;
  CROSSHAIR.fill!(hud, fill);
  expect(build().find(KEY_GUN_MODE)).toBeNull();
  expect(ui.touchPlay!.worldAction).toBe(true);
});
