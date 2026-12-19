import { CMD_SENTRY, SENTRY_OFF, SENTRY_TRIBES, SENTRY_WILD } from "../../../shared/net/protocol.ts";
import type { ClientSession } from "../session.ts";

const NEXT = [
  { word: "Watch tribes", mode: SENTRY_TRIBES },
  { word: "Watch tribes and wild", mode: SENTRY_WILD },
  { word: "Off", mode: SENTRY_OFF },
];

export function sentryOrderLabel(watch: number): string {
  return NEXT[watch - 1]!.word;
}

export function sendSentryOrder(session: ClientSession, id: number, gen: number, watch: number): void {
  const mode = NEXT[watch - 1]!.mode;
  session.command(CMD_SENTRY, w => { w.u32(id); w.u16(gen); w.u8(mode); });
}
