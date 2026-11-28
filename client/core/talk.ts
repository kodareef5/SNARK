// A talk with one of Cast's people as the server tells it (OWN_TALK), and the answer sent back (CMD_TALK). The panel
// that shows it is ui/talk.ts.

import type { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { CMD_TALK, MAX_NAME_BYTES, TALK_BYE, TALK_LABEL_BYTES, TALK_LINE_BYTES } from "../../shared/net/protocol.ts";

export interface TalkView {
  /** The panel's number, which an answer names. */
  serial: number;
  /** The person's handle. */
  speaker: number;
  name: string;
  line: string;
  options: { label: string; short: boolean }[];
}

/** Reads OWN_TALK: the talk open, or null for none. Undefined if the message is short, to leave the last one as it was. */
export function readTalk(r: BitReader): TalkView | null | undefined {
  const serial = r.varint();
  if (r.overflow) return undefined;
  if (serial === 0) return null;
  const speaker = r.u32(), name = r.string(MAX_NAME_BYTES * 3), line = r.string(TALK_LINE_BYTES);
  const options: TalkView["options"] = [];
  for (let n = Math.min(4, r.u8()); n > 0 && !r.overflow; n--) options.push({ label: r.string(TALK_LABEL_BYTES), short: r.bool() });
  return r.overflow ? undefined : { serial, speaker, name, line, options };
}

/** What sends a command: the session. */
export interface TalkSender {
  command(op: number, args?: (w: BitWriter) => void): number;
}

/** Picks answer `index` of the panel numbered `serial`; TALK_BYE ends the talk. The command's sequence number. */
export function answer(s: TalkSender, serial: number, index: number): number {
  return s.command(CMD_TALK, (w) => {
    w.varint(serial);
    w.u8(index);
  });
}

export function goodbye(s: TalkSender, serial: number): number {
  return answer(s, serial, TALK_BYE);
}
