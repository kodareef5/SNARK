// The command that edits a pin (CMD_PIN's PIN_EDIT), apart from pins.ts so it comes late with the sky view that sends it.

import { CMD_PIN, PIN_EDIT } from "../../shared/net/protocol.ts";
import { writeChoice, type PinSender } from "./pins.ts";

/** Asks for pin `id` to be put at (x, z) with a kind, sharing and label in place of its own. */
export function pinEdit(s: PinSender, id: number, x: number, z: number, kind: number, shared: boolean, label: string): number {
  return s.command(CMD_PIN, (w) => {
    w.bits(PIN_EDIT, 2);
    w.varint(id);
    w.f32(x);
    w.f32(z);
    writeChoice(w, kind, shared, label);
  });
}
