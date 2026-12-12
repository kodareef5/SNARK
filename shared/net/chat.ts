// S_CHAT: a chat line as runs of text, each in its own ink or its channel's. The server writes it and the client reads it here.

import { fitBytes, utf8Length, type BitReader, type BitWriter } from "./codec.ts";
import { NULL_HANDLE } from "../ids.ts";
import { MAX_SERVER_TEXT_BYTES } from "./protocol.ts";

/** A piece of a line in one ink: 0xRRGGBB, or absent for the channel's own colour. */
export interface TextRun {
  text: string;
  ink?: number;
}

/** A chat line as the client keeps it: its runs, and their text joined. */
export interface ChatLine {
  channel: number;
  text: string;
  runs: TextRun[];
  /** The handle of the body that said the line aloud in local chat; absent for any other line. */
  speaker?: number;
  /** The speaker's companion said it, not the body itself: its bubble stands over him (server/ee/ee.ts). */
  companion?: boolean;
}

/** Runs one line may have. */
export const CHAT_RUNS_MOST = 8;

/** The runs' text, joined. */
export function runText(runs: readonly TextRun[]): string {
  let text = "";
  for (const r of runs) text += r.text;
  return text;
}

/**
 * After the message's kind. Runs past the most are left out, and text past MAX_SERVER_TEXT_BYTES is cut. `speaker` is the
 * handle of the body that said it aloud, or NULL_HANDLE; `companion` says that body's companion said it.
 */
export function writeChat(w: BitWriter, channel: number, runs: readonly TextRun[], speaker = NULL_HANDLE, companion = false): void {
  w.u8(channel);
  const n = Math.max(1, Math.min(runs.length, CHAT_RUNS_MOST));
  w.bits(n, 4);
  let left = MAX_SERVER_TEXT_BYTES;
  for (let i = 0; i < n; i++) {
    const run = runs[i] ?? { text: "" };
    w.bool(run.ink !== undefined);
    if (run.ink !== undefined) w.bits(run.ink & 0xffffff, 24);
    const text = fitBytes(run.text, left);
    left -= utf8Length(text);
    w.string(text);
  }
  w.bool(speaker !== NULL_HANDLE);
  if (speaker === NULL_HANDLE) return;
  w.u32(speaker);
  w.bool(companion);
}

/** After the message's kind. Null where the message is broken, has no run or more than the most, or its text is over MAX_SERVER_TEXT_BYTES. */
export function readChat(r: BitReader): ChatLine | null {
  const channel = r.u8();
  const n = r.bits(4);
  if (n === 0 || n > CHAT_RUNS_MOST) return null;
  const runs: TextRun[] = [];
  let left = MAX_SERVER_TEXT_BYTES;
  for (let i = 0; i < n && !r.overflow; i++) {
    const ink = r.bool() ? r.bits(24) : -1;
    const text = r.string(left);
    left -= utf8Length(text);
    runs.push(ink < 0 ? { text } : { text, ink });
  }
  const speaker = r.bool() ? r.u32() : NULL_HANDLE;
  const companion = speaker !== NULL_HANDLE && r.bool();
  if (r.overflow) return null;
  const line: ChatLine = { channel, text: runText(runs), runs };
  if (speaker !== NULL_HANDLE) line.speaker = speaker;
  if (companion) line.companion = true;
  return line;
}
