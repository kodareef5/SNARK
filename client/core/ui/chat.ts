// The server decides who reads a line.

import { maskSecret } from "../../../shared/console.ts";
import { runText, type TextRun } from "../../../shared/net/chat.ts";
import { MAX_CHAT_CHARS, MAX_TEXT_BYTES, TEXT_ALLIANCE, TEXT_CONSOLE, TEXT_GLOBAL, TEXT_LOCAL, TEXT_MOTD, TEXT_NOTICE, TEXT_TRIBE } from "../../../shared/net/protocol.ts";
import type { ClientSession } from "../session.ts";
import type { TouchPlan } from "./touch.ts";
import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
import { glass } from "./skin.ts";
import { lineHeight, wrapRuns, wrapText, K_BUTTON, K_INPUT, K_PANEL, type UiFrame } from "./nodes.ts";
import { S_CHAT, S_CHAT_LOCAL, S_CHAT_NOTICE, S_CHAT_PANEL, S_CHAT_TRIBE, S_HUD_HIT, S_HUD_KEY, S_ICE, S_INPUT } from "./style.ts";

export const KEY_CHAT_PANEL = 13;
export const KEY_CHAT_INPUT = 14;
export const KEY_CHAT_TAG = 15;
/** Sends the draft, as Enter does. */
export const KEY_CHAT_SEND = 5397;
const RADIO = 14910000;
export const KEY_CHAT_HISTORY = 14900000;
export const KEY_CHAT_OPEN = 9100;
const KEY_RADIO_ICON = 9101;
const KEY_RADIO_LABEL = 9102;
const KEY_RADIO_EDGE = 9103;
/** The compact log and the first rows of the full radio. */
export const KEY_CHAT_ROW = 16;

const MAX_ROWS = 8;
/** Rows shown while the box is shut. */
const SHUT_ROWS = 3;
const LINES = 100;
const WIDTH = 380;
const MARGIN = 12;
/** Ticks a line stays up with the box shut, and the ticks at the end of that over which it fades. */
const SHOW_TICKS = 12 * 30;
const FADE_TICKS = 2 * 30;
/** What `/help` says, each line held this long, and the ticks after a slash command over which the console's answer shows here. */
const HELP: readonly string[] = [
  "Enter opens chat. Tab changes the channel (Global, Local, Tribe, Alliance).",
  "A line that begins with / is a command: /who, /pos, /time, /help give. The ` key opens the console.",
  "I opens the inventory, Shift+I Craft, P Survivor, Shift+P Engrams, \\ Tribe, M the corner map (Shift+M the whole map), O Settings, Shift+O the shop where the server has one (or /shop).",
  "In the inventory, over a stack or on the chosen one: E use or wear (a saddle fits the open tame), T across (Shift+T half, Ctrl+T one), Q or O drop, 1-0 or Shift+1-0 hotbar; Ctrl+1-0 empties that hotbar slot. Drag a stack, or double-click to send it across. E or a drag off a worn slot takes it off.",
  "Sort orders a side of the inventory by name, type, weight, spoil time or quality. Take all and Store all move what that side's search finds.",
  "On Engrams and Hand crafting the arrows pick a tile (up from the top row, the search). Enter or a double-click learns or makes one; E does it over a tile and A makes all. At a station E over a recipe queues one, A all.",
  "Riding, F opens the creature's inventory and its sheet. On a sheet, + spends a point; click a tame's name to rename it.",
  "Hold E on your creature (or hold a finger on it) for its wheel: ride, inventory, follow, wander, stance, mating, rename. 1-9 picks a cell; Escape or E shuts it.",
  "With a menu open, [ and ] step through the tabs across its top.",
  "V changes the view and F3 shows diagnostics.",
  "F2 or , opens the field menus, F4 or ; the actions: 1 whistles, 2 kit, 3 gestures, 4 moves. In a tray a digit picks, arrows browse, Enter chooses, Escape goes back.",
  "F2 then Enter builds a piece you carry, even one in the bag. X stops building.",
  "Building: the wheel or Left/Right chooses the piece on the strip, Shift with them the group. R turns, Shift+R back. G makes one, Shift+G five, hold G all; Backspace stops.",
  "Hold N (or the middle button) to raise the helmet's visor: the wheel zooms it, a tap of N changes its view (plain, night, heat).",
  "In Tribe, Tab and arrows reach every action. Enter chooses or saves a field. Escape backs out.",
  "E talks to a person in the street: 1 to 4 answer, and E or Escape says goodbye.",
  "E at a greatsword's hilt drags it, slowly; E lets go. Riding a creature bigger than a dodo, E with its mouth at the hilt drags it, and a Rex at the grip lifts it in its jaws to fight.",
  "Riding a griffin, Space takes off and lands: it runs to take off, and comes down where you let it. W flies along the look, A and D slide sideways, Shift flies fast and X brakes to a hover. With no key held it glides. Shift with the look well below level is a stoop: it folds its wings and gains speed, and pulls out when you look up. The left button or G strikes: its beak on the ground, high, level or low by where you look, and its rake in the air, which from a stoop hits harder the faster it came. The right button or Q is a talon swipe on the ground, and C a pounce. The prompt lists the moves it has.",
  "With a greatsword in your mount's jaws, Space or the left button cuts, and a press just after a cut lands starts the next of three. Q or the right button held winds a sweep: look up or down for its height, and let go as the blade glints for a perfect sweep, which throws a crescent. R tosses the sword to the other side. C held guards, and raised just before a blow lands it parries. E drops the sword. The prompt lists the moves your mount has.",
  "Carrying too much, you stand still. In Meridian greaves, hold Shift while moving to walk on suit power; stand to recharge it.",
];
const HELP_TICKS = 20 * 30;
const ANSWER_TICKS = 4 * 30;
/** Ticks a line said here waits to come back from the server as the player's own. */
const ECHO_TICKS = 10 * 30;

/** What ChatState.absorb took in, as bits: a chat line someone else said, and a notice from the server. */
export const CHAT_HEARD = 1;
export const NOTICE_HEARD = 2;

const CHANNELS: readonly number[] = [TEXT_GLOBAL, TEXT_LOCAL, TEXT_TRIBE, TEXT_ALLIANCE];
const TAG: Record<number, string> = { [TEXT_GLOBAL]: "Global", [TEXT_LOCAL]: "Local", [TEXT_TRIBE]: "Tribe", [TEXT_ALLIANCE]: "Alliance" };
const ROW_STYLE: Record<number, number> = { [TEXT_NOTICE]: S_CHAT_NOTICE, [TEXT_MOTD]: S_CHAT_NOTICE, [TEXT_GLOBAL]: S_CHAT, [TEXT_LOCAL]: S_CHAT_LOCAL, [TEXT_TRIBE]: S_CHAT_TRIBE, [TEXT_ALLIANCE]: S_CHAT_TRIBE };
/** A line's prefix, so that colour is not the only sign of its channel. */
const PREFIX: Record<number, string> = { [TEXT_NOTICE]: "", [TEXT_MOTD]: "", [TEXT_GLOBAL]: "", [TEXT_LOCAL]: "[Local] ", [TEXT_TRIBE]: "[Tribe] ", [TEXT_ALLIANCE]: "[Alliance] " };

const canRemember = (line: string): boolean => !line.trimStart().startsWith("/") || maskSecret(line) === null;

interface Row {
  text: string;
  /** A chat line's row in runs, the channel's prefix the first; null for a plain line's. */
  runs: readonly TextRun[] | null;
  channel: number;
  at: number;
  /** Ticks it stays up with the box shut. */
  hold: number;
}

const fadeOf = (row: Row, now: number): number =>
  Math.max(0, Math.min(1, (row.at + row.hold - now) / Math.max(1, Math.min(FADE_TICKS, row.hold))));

export class ChatState {
  open = false;
  channel = TEXT_GLOBAL;
  input = "";
  /** Oldest first. `at` is the tick a line arrived. */
  readonly lines: { channel: number; text: string; runs?: readonly TextRun[]; at: number; hold: number }[] = [];
  private readonly drafts = new Map<number, string>();
  private readonly sent = new Map<number, string[]>();
  private recalled = -1;
  private scratch = "";
  private readonly live: number[] = [];
  private readonly starts: number[] = [];
  private seen = 0;
  private readonly rows: Row[] = [];
  private readonly welcomeRows: number[] = [];
  private rowsFor = "";
  private version = 0;
  /** The tick until which the console's lines show here: the answer to a slash command. */
  private answers = 0;
  /** Lines said here that the server has yet to send back, as it sends them to everyone, with their channel and tick. */
  private readonly echoes: { channel: number; text: string; at: number }[] = [];

  private usable(channel: number, session: ClientSession | null): boolean {
    if (!session) return true;
    if (channel === TEXT_GLOBAL) return session.globalChat;
    return (channel !== TEXT_TRIBE && channel !== TEXT_ALLIANCE) || session.tribe.name !== "";
  }

  /** On a server with no global chat, the global key opens the local channel. */
  begin(channel: number, session: ClientSession | null): void {
    this.open = true;
    this.channel = this.usable(channel, session) ? channel : TEXT_LOCAL;
    this.input = this.drafts.get(this.channel) || "";
    this.recalled = -1;
  }

  /** Moves to the next channel this session can speak on. */
  cycle(session: ClientSession | null): void {
    this.rememberDraft();
    let at = CHANNELS.indexOf(this.channel);
    for (let n = 0; n < CHANNELS.length; n++) {
      at = (at + 1) % CHANNELS.length;
      if (this.usable(CHANNELS[at]!, session)) break;
    }
    this.channel = CHANNELS[at]!;
    this.input = this.drafts.get(this.channel) || "";
    this.recalled = -1;
  }

  edit(value: string): void {
    const limit = value.trimStart().startsWith("/") ? MAX_TEXT_BYTES + 1 : MAX_CHAT_CHARS;
    this.input = value.slice(0, limit);
  }

  recall(by: number): void {
    const history = this.sent.get(this.channel);
    if (!history?.length) return;
    if (this.recalled < 0) {
      this.scratch = canRemember(this.input) ? this.input : "";
      this.recalled = history.length;
    }
    this.recalled = Math.max(0, Math.min(history.length, this.recalled + by));
    this.input = history[this.recalled] ?? this.scratch;
  }

  /** A command this client answers itself, as the console's (Ui.local): what to show, or null to pass the line on. */
  local: ((line: string) => string | null) | null = null;

  submit(session: ClientSession | null): void {
    const line = this.input.trim();
    this.input = "";
    this.open = false;
    this.drafts.delete(this.channel);
    this.scratch = "";
    if (line === "") return;
    if (canRemember(line)) {
      const history = this.sent.get(this.channel) ?? [];
      if (history[history.length - 1] !== line) history.push(line);
      if (history.length > 32) history.shift();
      this.sent.set(this.channel, history);
    }
    if (line.startsWith("/")) return this.command(line.slice(1).trim(), session);
    const sent = session ? session.chat(this.channel, line) : 0;
    // The server cleans a line as server/chat.ts cleanChat does before it sends it back.
    if (session && sent !== 0) this.echoes.push({ channel: this.channel, text: line.slice(0, MAX_CHAT_CHARS).replace(/\s+/g, " ").trim(), at: session.serverTick });
    if (!session || (sent === 0 && session.state !== "active")) this.print(TEXT_NOTICE, "Not connected; nothing was said.", session ? session.serverTick : 0);
  }

  /** Whether `line`, come on `channel` at `now`, is one said here, which is then no longer waited for. */
  private echoed(channel: number, line: string, now: number): boolean {
    while (this.echoes.length && now - this.echoes[0]!.at > ECHO_TICKS) this.echoes.shift();
    const at = this.echoes.findIndex((e) => e.channel === channel && line.includes(e.text));
    if (at >= 0) this.echoes.splice(at, 1);
    return at >= 0;
  }

  /**
   * A line that began with a slash, without it: `help` alone says what the keys and commands are; anything else is the
   * console's line of that name (so `/help give` is the server's own), and its answer shows here for a few seconds.
   */
  private command(line: string, session: ClientSession | null): void {
    const at = session ? session.serverTick : 0;
    const answer = line === "" || line === "help" ? null : (this.local?.(line) ?? null);
    if (line === "" || line === "help") {
      for (const text of HELP) this.print(TEXT_NOTICE, text, at, HELP_TICKS);
    } else if (answer) this.print(TEXT_NOTICE, answer, at);
    else if (answer === "") return;
    else if (!session || (session.text(line) === 0 && session.state !== "active")) {
      this.print(TEXT_NOTICE, "Not connected; nothing was done.", at);
    } else this.answers = at + ANSWER_TICKS;
  }

  private rememberDraft(): void {
    if (canRemember(this.input)) this.drafts.set(this.channel, this.input);
    else this.drafts.delete(this.channel);
    this.scratch = "";
  }

  close(): void {
    if (this.open) this.rememberDraft();
    this.open = false;
    this.input = "";
  }

  /** `runs` are a chat line's (S_CHAT), whose text joined is `text`. */
  print(channel: number, text: string, at: number, hold = SHOW_TICKS, runs?: readonly TextRun[]): void {
    this.lines.push({ channel, text, runs, at, hold: Math.max(channel === TEXT_MOTD ? 0 : FADE_TICKS, hold) });
    if (this.lines.length > LINES) {
      const oldest = this.lines.findIndex(line => line.channel !== TEXT_MOTD || at - line.at >= line.hold);
      this.lines.splice(Math.max(0, oldest), 1);
    }
    this.version++;
  }

  /**
   * Takes in the session log since the last call. Console output is not chat and is left out. Returns CHAT_HEARD where a
   * line someone else said came, and NOTICE_HEARD where a notice of the server's did.
   */
  absorb(session: ClientSession): number {
    const fresh = session.logVersion - this.seen;
    if (fresh <= 0) return 0;
    this.seen = session.logVersion;
    const log = session.log;
    let heard = 0;
    for (let i = Math.max(0, log.length - fresh); i < log.length; i++) {
      const l = log[i]!;
      // The message of the day stays up for the server's motdSeconds.
      if (l.channel === TEXT_MOTD) this.print(l.channel, l.text, session.serverTick, session.motdSeconds * 30);
      else if (l.channel === TEXT_NOTICE || CHANNELS.includes(l.channel)) {
        this.print(l.channel, l.text, session.serverTick, SHOW_TICKS, l.runs);
        if (l.channel === TEXT_NOTICE) heard |= NOTICE_HEARD;
        else if (!this.echoed(l.channel, l.text, session.serverTick)) heard |= CHAT_HEARD;
      } else if (l.channel === TEXT_CONSOLE && session.serverTick < this.answers) for (const text of l.text.split("\n")) this.print(TEXT_NOTICE, text, session.serverTick);
    }
    return heard;
  }

  /**
   * The message of the day waits while the survivor has no body to play, in the creator or choosing where to rise: its
   * time starts when it is in the world.
   */
  wait(now: number): void {
    for (const line of this.lines) if (line.channel === TEXT_MOTD && line.at !== now) { line.at = now; this.version++; }
  }

  /**
   * The closed desktop radio returns its top edge so gain rows can sit above it.
   */
  build(f: UiFrame, top: number, bottom: number, now: number, touch: TouchPlan | null = null, controls = true, voice = "", session: ClientSession | null = null): number {
    const x0 = touch ? touch.toolsX + 4 / f.unit : f.left + MARGIN;
    const box = this.open ? panelBox(f, 485, true, touch ? 26 : 86) : null;
    const w = box ? box.w - 24 * box.u : Math.min(touch ? WIDTH : Math.max(180, Math.min(285, f.width * .22)), f.width - f.left - f.right - MARGIN * 2);
    const lh = lineHeight(S_CHAT);
    const sig = `${w}:${this.version}`;
    if (sig !== this.rowsFor) {
      this.rowsFor = sig;
      this.rows.length = this.starts.length = 0;
      this.welcomeRows.length = 0;
      const parts: string[] = [];
      const runRows: TextRun[][] = [];
      for (const line of this.lines) {
        const prefix = PREFIX[line.channel] ?? "";
        const first = this.rows.length;
        this.starts.push(first);
        if (line.runs) {
          runRows.length = 0;
          wrapRuns(prefix === "" ? line.runs : [{ text: prefix }, ...line.runs], w - 8, S_CHAT, runRows);
          for (const runs of runRows) this.rows.push({ text: runText(runs), runs, channel: line.channel, at: line.at, hold: line.hold });
        } else {
          parts.length = 0;
          wrapText(prefix + line.text, w - 8, S_CHAT, parts);
          for (const text of parts) this.rows.push({ text, runs: null, channel: line.channel, at: line.at, hold: line.hold });
        }
        if (line.channel === TEXT_MOTD) for (let i = first; i < this.rows.length; i++) this.welcomeRows.push(i);
      }
    }
    if (box) {
      this.buildOpen(f, box, !!touch, voice, session);
      return Infinity;
    }
    const room = Math.min(MAX_ROWS, Math.max(1, Math.floor((bottom - top - 4) / lh)));
    const rowsBottom = bottom;
    const live = this.live;
    live.length = 0;
    let welcome = 0;
    // The server's welcome keeps its room while the closed radio shows recent chat beside it.
    for (const index of this.welcomeRows) {
      const alpha = fadeOf(this.rows[index]!, now);
      if (alpha === 0) continue;
      live.push(index);
      welcome = Math.max(welcome, alpha);
      if (live.length === room) break;
    }
    const most = Math.min(room, live.length + SHUT_ROWS);
    for (let i = this.rows.length - 1; i >= 0 && live.length < most; i--) {
      const row = this.rows[i]!;
      if (row.channel !== TEXT_MOTD && ((!touch && CHANNELS.includes(row.channel)) || now - row.at < row.hold)) live.push(i);
    }
    if (welcome > 0) live.sort((a, b) => a - b);
    else live.reverse();
    const shown = live.length;
    let y = touch ? touch.under + 3 / f.unit : rowsBottom - shown * lh;
    // A welcome gets a backdrop that fades with it. Touch leaves the stick visible behind the closed radio.
    const headerY = y - (controls ? 21 : 0);
    if (!touch && welcome > 0)
      f.add(KEY_CHAT_PANEL, K_PANEL, x0 - 4, headerY - 4, w + 8, rowsBottom - headerY + 8, S_CHAT_PANEL).alpha = welcome;
    if (touch && controls) {
      const { toolsX, toolsY, toolSize } = touch;
      const hit = f.add(KEY_CHAT_OPEN, K_BUTTON, toolsX, toolsY, toolSize, toolSize, S_HUD_HIT);
      hit.label = "Open radio chat";
      hit.interactive = true;
      const size = 24 / f.unit;
      const margin = (toolSize - size) / 2;
      if (!f.picture(KEY_RADIO_ICON, toolsX + margin, toolsY + margin, size, size, S_CHAT, "ui:mobile-radio"))
        hit.text = "◈";
    }
    if (!touch && controls) {
      if (welcome === 0) glass(f, KEY_RADIO_EDGE + 1, x0 - 4, headerY - 2, w + 4, shown * lh + 25, shown ? .57 : .27);
      f.add(KEY_RADIO_EDGE, K_PANEL, x0 - 4, headerY, 1, shown * lh + 19, S_ICE).alpha = .55;
      const radio = f.add(KEY_CHAT_OPEN, K_BUTTON, x0 - 3, headerY - 2, 100, 23, S_HUD_HIT);
      radio.label = "Open radio chat"; radio.interactive = true;
      f.picture(KEY_RADIO_ICON, x0 + 1, headerY, 17, 17, S_CHAT, "ui:glass-radio");
      f.text(KEY_RADIO_LABEL, x0 + 21, headerY + 2, 110, S_HUD_KEY, (TAG[this.channel] ?? "Radio") + "   ↵");
    }
    for (let k = 0; k < shown; k++) {
      const row = this.rows[live[k]!]!;
      const n = f.text(KEY_CHAT_ROW + k, x0, y, w - 8, ROW_STYLE[row.channel] ?? S_CHAT, row.text);
      n.runs = row.runs;
      const fade = fadeOf(row, now);
      n.alpha = !touch && CHANNELS.includes(row.channel) ? .65 + .35 * fade : fade;
      y += lh;
    }
    return !touch && (shown || controls) ? headerY - 4 : Infinity;
  }

  private buildOpen(f: UiFrame, box: ReturnType<typeof panelBox>, touch: boolean, voice: string, session: ClientSession | null): void {
    const { x, y, w, u } = box, start = f.count, gap = 12 * u, left = x + gap;
    const titleH = 49 * u, composeH = 57 * u, headH = titleH + composeH;
    panelField(f, KEY_CHAT_PANEL, x, y, w, headH, true);
    panelWords(f, RADIO + 1, left, y + 7 * u, w - 2 * gap, "Field radio", "title");
    const at = y + titleH, tagW = 69 * u, sendW = 55 * u, inputX = left + tagW + 4 * u;
    panelButton(f, KEY_CHAT_TAG, left, at, tagW, 44 * u, TAG[this.channel] ?? "").label = "Change channel";
    const input = f.add(KEY_CHAT_INPUT, K_INPUT, inputX, at, w - 2 * gap - tagW - sendW - 8 * u, 44 * u, S_INPUT);
    input.text = this.input; input.label = "Message"; input.interactive = input.focus = true; input.panelClass = "instrument-input";
    panelButton(f, KEY_CHAT_SEND, x + w - gap - sendW, at, sendW, 44 * u, "Send", !!this.input.trim());
    const rowH = Math.max(lineHeight(S_CHAT), 20 * u);
    const unavailable = [this.usable(TEXT_GLOBAL, session) ? "" : "Global disabled by world", this.usable(TEXT_TRIBE, session) ? "" : "Tribe and Alliance require tribe membership"].filter(Boolean).join(" · ");
    const info = ((voice ? 24 : 0) + (unavailable ? 24 : 0)) * u;
    const bodyY = y + headH, height = info + Math.max(1, this.rows.length) * rowH + gap * 2;
    panelField(f, RADIO + 2, x, bodyY, w, height);
    if (voice) panelWords(f, RADIO + 3, left, bodyY + 5 * u, w - 2 * gap, voice, "muted");
    if (unavailable) panelWords(f, RADIO + 5, left, bodyY + (voice ? 29 : 5) * u, w - 2 * gap, unavailable, "muted");
    let index = 0;
    for (let line = this.starts.length - 1; line >= 0; line--) {
      for (let i = this.starts[line]!; i < (this.starts[line + 1] ?? this.rows.length); i++) {
        const row = this.rows[i]!, key = index < MAX_ROWS ? KEY_CHAT_ROW + index : KEY_CHAT_HISTORY + index;
        const n = f.text(key, left, bodyY + info + gap + index * rowH, w - gap * 2, ROW_STYLE[row.channel] ?? S_CHAT, row.text);
        n.runs = row.runs;
        index++;
      }
    }
    if (!index) panelWords(f, RADIO + 4, left, bodyY + info + gap, w - 2 * gap, "No messages yet", "muted");
    finishPanel(f, "chat", "Field radio", start, bodyY + height, touch);
  }
}
