// The teleport show's code each frame (teleport-late.ts): what came is read into the shows, the scene's pass is handed
// the ticks to draw at, and the traveller's own view is worked out: the cyan edge and the wider view from the lock, the
// flash over the cut, the field held while the far ground is late, and the words of the pad it stands on.

import { handleIndex } from "../../../shared/ids.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import type { AppFrame } from "../frame.ts";
import type { HudLayout } from "../hud/widget.ts";
import type { HudModel } from "../hud.ts";
import { TeleportPass } from "../render/passes/teleports.ts";
import type { Scene } from "../render/scene.ts";
import type { Sounds } from "../sound/sounds.ts";
import { takeTeleports } from "./told.ts";
import { K_BAR, K_PANEL, textWidth, type UiFrame } from "../ui/nodes.ts";
import { S_DARK, S_HUD_CAPTION, S_HUD_HIT, S_OXYGEN, S_VIGNETTE } from "../ui/style.ts";
import { TeleportHearing } from "./hearing.ts";
import { KEY_TELEPORT, type TeleportCode, type TeleportShown } from "./part.ts";
import { Shows, ease } from "./show.ts";
import { TP_LOCK_TICKS, TP_LOOK_PAD } from "../../../shared/net/teleport.ts";

/** How much wider the view is at the move, the ticks the edge and the width take to go after it, and the flash's ticks. */
export const WIDEN = 0.07;
const AFTER = 8;
const FLASH_HOLD = 2;
const FLASH_FADE = 2;
/** The longest the field is held over a far pad whose ground has not come: 1.5 s. */
export const FIELD_MOST = 45;
const EDGE_TINT = 0x3fdcff;
const FIELD_TINT = 0x1c6f8a;
const FLASH_TINT = 0xf0fcff;

export class TeleportView implements TeleportCode, TeleportShown {
  readonly shows = new Shows();
  pass: TeleportPass | null = null;
  private scene: Scene | null = null;
  private reg: Registry | null = null;
  private heard: Sounds | null = null;
  readonly hearing = new TeleportHearing(this);
  /** The ticks the show was last drawn at: the remote bodies', and the own body's. */
  tick = 0;
  ownTick = 0;
  /** What the traveller sees this frame. */
  name = "";
  count = 0;
  charge = 0;
  edge = 0;
  flash = 0;
  field = 0;

  step(f: AppFrame, sounds: Sounds | null): void {
    const s = f.session;
    this.tick = f.remote.tick || s.shown;
    this.ownTick = s.renderClock;
    const told = takeTeleports(s);
    for (let i = 0; i < told.length; i++) this.shows.read(told[i]!, this.tick);
    this.shows.expire(Math.min(this.tick, this.ownTick));
    if (!this.pass || this.reg !== s.registry || this.scene !== f.scene) {
      this.reg = s.registry;
      this.scene = f.scene;
      this.pass = new TeleportPass(f.scene.assets, s.registry, this.shows);
      f.scene.teleportPass = this.pass;
      f.scene.characters.stretch = this.pass.stretchRows;
    }
    const own = handleIndex(s.ownHandle);
    this.pass.tick = this.tick;
    this.pass.ownTick = this.ownTick;
    this.pass.ownId = own;
    this.own(f, own, s.predicting);
    if (sounds !== null && sounds !== this.heard) {
      this.heard = sounds;
      sounds.producers.push(this.hearing);
    }
  }

  /** The traveller's edge, flash, field and wider view; and the words of a pad it stands on as it charges. */
  private own(f: AppFrame, own: number, predicting: boolean): void {
    this.edge = this.flash = this.field = 0;
    this.name = "";
    let widen = 0;
    const list = this.shows.list;
    for (let i = 0; i < list.length; i++) {
      const s = list[i]!;
      if (!s.live || s.cancelAt >= 0) continue;
      const u = this.ownTick - s.at, k = s.find(own);
      if (k >= 0 && (u < 0 || s.goes(k))) {
        const edge = u < 0 ? ease((u + TP_LOCK_TICKS) / TP_LOCK_TICKS) : 1 - ease(u / AFTER);
        const flash = u < -1 ? 0 : u < 0 ? u + 1 : u < FLASH_HOLD ? 1 : 1 - (u - FLASH_HOLD) / FLASH_FADE;
        if (s.look === TP_LOOK_PAD) {
          this.edge = Math.max(this.edge, 0.2 * edge);
        } else {
          this.edge = Math.max(this.edge, edge);
          this.flash = Math.max(this.flash, Math.min(1, flash));
          widen = Math.max(widen, edge);
        }
        if (u > 0 && u < FIELD_MOST && !predicting && s.arrives) this.field = Math.max(this.field, 1 - ease((u - FIELD_MOST + 8) / 8));
      }
      if (s.leaves && s.charge > 0 && u >= -s.charge && u < 0 && Math.abs(f.by - s.from.y) < 3 && Math.hypot(f.bx - s.from.x, f.bz - s.from.z) <= s.radius) {
        this.name = s.name;
        // The lock's list once it has come: the cap and every refusal applied.
        this.count = s.listed > 0 ? s.listed : s.count;
        this.charge = (u + s.charge) / s.charge;
      }
    }
    if (widen > 0) f.cam.fovY *= 1 + WIDEN * widen;
  }

  build(f: UiFrame, m: HudModel, at: HudLayout): void {
    const { W, H } = at, t = this;
    if (t.edge > 0.01) {
      const n = f.add(KEY_TELEPORT, K_PANEL, 0, 0, W, H, S_VIGNETTE);
      n.tint = EDGE_TINT;
      n.alpha = 0.7 * t.edge;
    }
    if (t.field > 0.01) {
      const n = f.add(KEY_TELEPORT + 1, K_PANEL, 0, 0, W, H, S_DARK);
      n.tint = FIELD_TINT;
      n.alpha = 0.6 * t.field;
    }
    if (t.flash > 0.01) {
      const n = f.add(KEY_TELEPORT + 2, K_PANEL, 0, 0, W, H, S_DARK);
      n.tint = FLASH_TINT;
      n.alpha = t.flash;
    }
    if (t.name === "" || m.out) return;
    const line = `To ${t.name}`, under = t.count === 1 ? "1 on the pad" : `${t.count} on the pad`;
    const w = Math.max(160, textWidth(line, S_HUD_HIT) + 24), x = (W - w) / 2, y = H * 0.2;
    f.text(KEY_TELEPORT + 3, x, y, w, S_HUD_HIT, line);
    f.text(KEY_TELEPORT + 4, x, y + 20, w, S_HUD_CAPTION, under);
    f.add(KEY_TELEPORT + 5, K_BAR, x + 20, y + 40, w - 40, 4, S_OXYGEN).value = t.charge;
  }
}
