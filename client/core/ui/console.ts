import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
// Sending a line and receiving text are the session's job. This file only edits the console's state.

import { maskSecret } from "../../../shared/console.ts";
import { TEXT_NOTICE } from "../../../shared/net/protocol.ts";
import type { ClientSession } from "../session.ts";
import { columns, lineHeight, wrap, K_INPUT, type UiFrame } from "./nodes.ts";
import { S_CONSOLE_TEXT, S_INPUT } from "./style.ts";

const HISTORY = 50;
const SCROLLBACK = 300;
/** Longest line the server accepts, in characters (see ClientSession.text). */
export const MAX_LINE = 66;

/** What the line that shows a secret says before it, and what it says once the console has closed. */
export const SECRET_SHOWN = "Your password, shown this once: ";
export const SECRET_GONE = "A password was shown here. It is not shown again.";

export const KEY_CONSOLE_PANEL = 200;
export const KEY_CONSOLE_INPUT = 201;
/** Closes the console while it shows a secret. */
export const KEY_CONSOLE_DONE = 202;
export const KEY_CONSOLE_ROW = 210;
const PAD = 10;


export class ConsoleState {
  open = false;
  input = "";
  /** Lines sent, oldest first. A line with a password is left out (maskSecret). */
  readonly history: string[] = [];
  /** Position in history while browsing it. -1 while typing a new line. */
  private at = -1;
  private draft = "";
  /** Unwrapped lines: echoes of what was typed, a password masked, text from the server, and a secret while it is shown. */
  readonly lines: string[] = [];
  /** Rows scrolled up from the newest. */
  scroll = 0;
  private seen = 0;
  private readonly rows: string[] = [];
  private rowsFor = "";
  /** The session's secret this console shows, "" for none, and its line in `lines`, -1 once scrolled away. */
  private shown = "";
  private shownAt = -1;

  edit(value: string): void {
    this.input = value.length > MAX_LINE ? value.slice(0, MAX_LINE) : value;
    this.at = -1;
  }

  submit(send: (line: string) => void): void {
    const line = this.input.trim();
    this.input = "";
    this.at = -1;
    this.scroll = 0;
    if (line === "") return;
    const masked = maskSecret(line);
    if (masked === null && this.history[this.history.length - 1] !== line) {
      this.history.push(line);
      if (this.history.length > HISTORY) this.history.shift();
    }
    this.print("> " + (masked ?? line));
    send(line);
  }

  /** `dir` is -1 for up and +1 for down. The line being typed is kept and comes back at the end. */
  recall(dir: number): void {
    const n = this.history.length;
    if (n === 0) return;
    if (this.at < 0) {
      if (dir > 0) return;
      this.draft = this.input;
      this.at = n - 1;
    } else {
      this.at += dir;
      if (this.at < 0) this.at = 0;
      if (this.at >= n) {
        this.at = -1;
        this.input = this.draft;
        return;
      }
    }
    this.input = this.history[this.at]!;
  }

  print(line: string): void {
    this.lines.push(line);
    if (this.lines.length > SCROLLBACK) {
      this.lines.shift();
      if (this.shownAt >= 0) this.shownAt--;
    }
    this.rowsFor = "";
  }

  absorb(session: ClientSession): void {
    this.showSecret(session);
    const fresh = session.logVersion - this.seen;
    if (fresh <= 0) return;
    this.seen = session.logVersion;
    const log = session.log;
    // Chat lines belong to the chat box, not the console.
    for (let i = Math.max(0, log.length - fresh); i < log.length; i++) if (log[i]!.channel <= TEXT_NOTICE) this.print(log[i]!.text);
  }

  /**
   * Shows the session's secret as a line of its own, opening the console for it. Once the console closes, a few words take
   * that line's place and the session's slot is emptied.
   */
  private showSecret(session: ClientSession): void {
    // A session made by hand in a test may have no slot at all.
    const secret = session.secret ?? "";
    if (this.shown !== "" && secret !== this.shown) this.forget();
    if (secret === "") return;
    if (this.shown === "") {
      this.print(SECRET_SHOWN + secret);
      this.shown = secret;
      this.shownAt = this.lines.length - 1;
      this.open = true;
      this.scroll = 0;
    } else if (!this.open) {
      this.forget();
      session.secret = "";
    }
  }

  private forget(): void {
    if (this.shownAt >= 0) this.lines[this.shownAt] = SECRET_GONE;
    this.shown = "";
    this.shownAt = -1;
    this.rows.length = 0;
    this.rowsFor = "";
  }

  build(f: UiFrame): void {
    if (!this.open) return;
    const start = f.count;
    const {x,y,w,u} = panelBox(f,760,true,18);
    const pad = 15*u, inner = w-2*pad;
    const rowHeight = Math.max(lineHeight(S_CONSOLE_TEXT),21*u);
    const closeW = (this.shown ? 148 : 60)*u;
    panelField(f,KEY_CONSOLE_PANEL,x,y,w,116*u,true);
    panelWords(f,203,x+pad,y+13*u,inner-closeW-6*u,"Console","title");
    panelButton(f,KEY_CONSOLE_DONE,x+w-pad-closeW,y+10*u,closeW,44*u,this.shown?"Hide the password":"Close");
    const field = f.add(KEY_CONSOLE_INPUT,K_INPUT,x+pad,y+61*u,inner,42*u,S_INPUT);
    field.text = this.input;
    field.label = "Command";
    field.panelClass = "panel-search";
    field.interactive = field.focus = true;
    const cols = columns(inner,S_CONSOLE_TEXT);
    const sig = `${cols}:${this.lines.length}`;
    if (sig !== this.rowsFor) {
      this.rowsFor = sig;
      this.rows.length = 0;
      for (let i=this.lines.length-1;i>=0;i--) wrap(this.lines[i]!,cols,this.rows);
    }
    const body = panelField(f,204,x,y+116*u,w,Math.max(48*u,2*pad+this.rows.length*rowHeight));
    this.rows.forEach((text,i) => {
      const key = i<40 ? KEY_CONSOLE_ROW+i : 14800000+i;
      f.text(key,x+pad,body.y+pad+i*rowHeight,inner,S_CONSOLE_TEXT,text);
    });
    this.scroll = Math.min(this.scroll,Math.max(0,this.rows.length-1));
    finishPanel(f,"console","Command console",start,body.y+body.h,false);
    f.panelPage!.hasClose=true;
    f.panelPage!.scrollRequest=this.scroll*rowHeight;
  }

  /** Rows a paging key scrolls, one fewer than are visible. */
  page(f: UiFrame): number {
    return Math.max(1, Math.floor((Math.round(f.height * 0.45) - lineHeight(S_INPUT) - 6 - PAD * 2) / lineHeight(S_CONSOLE_TEXT)) - 1);
  }
}
