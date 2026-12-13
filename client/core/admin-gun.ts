import { GUN_BLINK, GUN_DESTROY, GUN_INSPECT } from "../../shared/admin-gun.ts";
import { chainedEmote } from "../../shared/anim/emote.ts";
import { YAW_UNITS } from "../../shared/coords.ts";
import { CMD_ADMIN_GUN, CMD_SELECT, GUN_TEXT_BYTES, RESULT_DENIED, RESULT_RATE, S_ADMIN_GUN } from "../../shared/net/protocol.ts";
import { MF_DOWN, MF_LED, MF_OUT } from "../../shared/sim/character.ts";
import type { AppFrame } from "./frame.ts";
import { messages } from "./readers.ts";
import { AdminGunLook } from "./render/admin-gun-look.ts";
import type { Camera } from "./render/camera.ts";
import type { ClientSession } from "./session.ts";
import { SKY_CODE } from "./sky-load.ts";

export function canEquip(s: ClientSession): boolean {
  return s.admin && s.creative && !!s.place && s.driving < 0 && !s.own.seat && !s.own.glide &&
    !(s.own.mflags & (MF_OUT | MF_DOWN | MF_LED)) && !chainedEmote(s.ownEmote) && !s.airCamera.id && !SKY_CODE.open(s);
}

/** The Creative menu loads this tool. It has no inventory slot or saved state. */
export class AdminGun {
  readonly look = new AdminGunLook();
  mode = 0;
  text = "";
  private pending = 0;
  private sent = -Infinity;

  toggle(s: ClientSession): void {
    if (this.mode) this.stow();
    else {
      if (!canEquip(s)) return;
      if (s.held >= 0) s.command(CMD_SELECT, w => w.u8(255));
      this.change(GUN_BLINK);
    }
  }

  stow(): void {
    this.change(0);
  }

  private change(mode: number): void {
    this.mode = mode;
    this.pending = 0;
    this.sent = -Infinity;
    this.text = "";
  }

  /** One action per press. A reply to the old mode cannot label the new one. */
  press(s: ClientSession, button: number, cam: Camera, now: number): void {
    if (!canEquip(s)) return this.stow();
    if (button === 2) this.change(this.mode === GUN_DESTROY ? GUN_BLINK : this.mode + 1);
    else if (this.mode !== GUN_INSPECT || now - this.sent >= 120) this.ask(s, cam, now);
  }

  step(f: AppFrame): void {
    if (!canEquip(f.session) || f.holding >= 0) return this.stow();
    if (this.mode === GUN_INSPECT && !this.pending && f.ui.playingField && f.nowMs - this.sent >= 250) {
      this.ask(f.session, f.cam, f.nowMs);
    } else if (this.mode !== GUN_INSPECT && f.nowMs - this.sent > 2200) this.text = "";
  }

  private ask(s: ClientSession, cam: Camera, now: number): void {
    const units = YAW_UNITS / (2 * Math.PI);
    this.sent = now;
    this.pending = s.command(CMD_ADMIN_GUN, w => {
      w.u8(this.mode);
      w.u16(Math.round(cam.yaw * units));
      w.sbits(Math.round(cam.pitch * units), 16);
    });
  }

  answer(seq: number, text: string): void {
    if (!seq || seq !== this.pending) return;
    this.pending = 0;
    this.text = text;
  }

  /** A rejected command can have a result alone, with no readout. */
  result(seq: number, code: number): void {
    if (code === RESULT_RATE) this.answer(seq, this.text);
    else this.answer(seq, code === RESULT_DENIED ? "Admin gun unavailable" : "Try again");
  }
}

messages.add({
  kind: S_ADMIN_GUN,
  read(s, r) {
    const seq = r.u16(), text = r.string(GUN_TEXT_BYTES);
    if (!r.overflow) s.adminGun?.answer(seq, text);
  },
});
