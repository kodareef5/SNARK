import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
// The emote menu (Z): the emotes a body can play, by what they are for, nine to a page on the digit keys, the arrows paging. A pair's emote
// goes to whoever the crosshair is on (or the survivor nearest ahead), which invites them; answering one is choosing
// it back at them. The server decides: a refusal says why under the crosshair.

import { EMOTES, EMOTE_NUMBER, type EmoteDef } from "../../../shared/anim/emotes.ts";
import { RESULT_BUSY, RESULT_DENIED, RESULT_FAR, RESULT_INVALID, RESULT_OK } from "../../../shared/net/protocol.ts";
import type { ClientSession } from "../session.ts";
import type { UiFrame } from "./nodes.ts";
import type { Screen, ScreenCtx } from "./screen.ts";

export const KEY_EMOTE_PANEL = 3700;
export const KEY_EMOTE_TITLE = 3701;
export const KEY_EMOTE_HINT = 3702;
export const KEY_EMOTE_STOP = 3703;
export const KEY_EMOTE_TAB = 3710;
export const KEY_EMOTE_BUTTON = 3730;
const MORE_EMOTES = 14600000;

/** CMD_EMOTE's ops (server/emote.ts). */
const PLAY = 0, STOP = 1;

/** The pages, each the emotes with any of its tags. */
export const EMOTE_PAGES: readonly { name: string; tags: readonly string[] }[] = [
  { name: "Greet", tags: ["greeting", "call", "answer"] },
  { name: "Feel", tags: ["approval", "disapproval", "reaction"] },
  { name: "Dance", tags: ["dance"] },
  { name: "Fun", tags: ["fun", "showoff", "silly", "victory"] },
  { name: "Scary", tags: ["scary", "taunt"] },
  { name: "Rest", tags: ["rest", "idle", "work"] },
  { name: "Together", tags: ["pair"] },
];

const REASONS: Readonly<Record<number, string>> = {
  [RESULT_BUSY]: "Wait a moment before another emote",
  [RESULT_DENIED]: "Not now: stand still, hands free",
  [RESULT_FAR]: "Too far away",
  [RESULT_INVALID]: "That needs someone to do it with",
};

export class EmoteMenu implements Screen {
  readonly name = "emotes";
  readonly layer = "modal";
  readonly hotkey = "KeyZ";
  readonly bands = [{ from: KEY_EMOTE_PANEL, count: KEY_EMOTE_BUTTON + 9 - KEY_EMOTE_PANEL }, {from:MORE_EMOTES,count:65536}];
  open = false;
  page = 0;
  /** Which nine of the page's emotes show. */
  sub = 0;
  /** The survivor a pair's emote goes to: the one the crosshair is on, set each frame by the app. -1 for none. */
  target = -1;
  targetName = "";
  /** Whether an emote can be played here: its clip is loaded. */
  has: (n: number) => boolean = () => true;
  notice = "";
  private noticeUntil = 0;
  private asked = 0;
  private now = 0;

  /** The emotes on the page showing, at most nine. */
  listed(): EmoteDef[] {
    return this.all().slice(this.sub * 9, this.sub * 9 + 9);
  }

  /** Every emote of the page's tab. */
  private all(): EmoteDef[] {
    const tags = EMOTE_PAGES[this.page]!.tags;
    const seen = new Set<string>();
    return EMOTES.filter((e) => {
      if (!e.name || seen.has(e.id) || !this.has(EMOTE_NUMBER.get(e.id)!) || !e.tags.some((t) => tags.includes(t))) return false;
      // A pair's two sides are one choice: the side asked for first.
      if (e.pair && e.pair.with !== e.id) seen.add(e.pair.with);
      seen.add(e.id);
      return true;
    });
  }

  /** On through the tab's nines, then to the next tab (or back). */
  private turn(by: number): void {
    const pages = Math.max(1, Math.ceil(this.all().length / 9));
    const sub = this.sub + by;
    if (sub >= 0 && sub < pages) {
      this.sub = sub;
      return;
    }
    this.page = (this.page + by + EMOTE_PAGES.length) % EMOTE_PAGES.length;
    this.sub = by > 0 ? 0 : Math.max(0, Math.ceil(this.all().length / 9) - 1);
  }

  isOpen(): boolean {
    return this.open;
  }

  show(): void {
    this.open = true;
  }

  close(): void {
    this.open = false;
  }

  /** Returns true if the menu used the key. */
  key(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    const session = c.session;
    if (!this.open) return false;
    const digit = /^Digit([1-9])$/.exec(code);
    if (digit) {
      if (down && !repeat && session) this.choose(Number(digit[1]) - 1, session);
      return true;
    }
    if (code === "Escape" || code === "KeyZ") {
      if (down && !repeat) this.open = false;
      return true;
    }
    if (code === "ArrowLeft" || code === "ArrowRight") {
      if (down && !repeat) this.turn(code === "ArrowRight" ? 1 : -1);
      return true;
    }
    return false;
  }

  pointer(kind: number, key: number, _x: number, _y: number, _button: number, c: ScreenCtx): boolean {
    return kind === 0 && c.session !== null && this.click(key, c.session);
  }

  click(key: number, session: ClientSession): boolean {
    if (!this.open) return false;
    if (key === KEY_EMOTE_STOP) {
      session.emote(STOP, 0);
      this.open = false;
      return true;
    }
    const tab = key - KEY_EMOTE_TAB;
    if (tab >= 0 && tab < EMOTE_PAGES.length) {
      this.sub = this.page === tab ? (this.sub + 1) % Math.max(1, Math.ceil(this.all().length / 9)) : 0;
      this.page = tab;
      return true;
    }
    const n = key >= MORE_EMOTES ? key-MORE_EMOTES : key-KEY_EMOTE_BUTTON;
    if (n < 0 || (!this.all()[n]) || (key < MORE_EMOTES && n>=9)) return false;
    this.choose(n, session, true);
    return true;
  }

  private choose(i: number, session: ClientSession, absolute = false): void {
    const e = absolute ? this.all()[i] : this.listed()[i];
    if (!e) return;
    if (e.pair && this.target < 0) {
      this.say("Look at someone to do that with", this.now);
      return;
    }
    this.requestEmote(session, EMOTE_NUMBER.get(e.id)!, e.pair ? this.target : -1);
    if (e.pair) this.say(`Asked ${this.targetName || "them"}`, this.now);
    this.open = false;
  }

  requestEmote(session: ClientSession, n: number, target = -1): void {
    this.notice = "";
    this.asked = session.emote(PLAY, n, target);
  }

  /** The server answers both the menu and the field dock here. */
  result(seq: number, code: number): void {
    if (seq !== this.asked || seq === 0) return;
    this.asked = 0;
    if (code !== RESULT_OK) this.say(REASONS[code] ?? "Not now", this.now);
  }

  private say(text: string, nowMs: number): void {
    this.notice = text;
    this.noticeUntil = nowMs + 2500;
  }

  tick(nowMs: number): void {
    this.now = nowMs;
    if (this.notice !== "" && nowMs >= this.noticeUntil) this.notice = "";
  }

  build(f: UiFrame, c?: ScreenCtx): void {
    if (!this.open) return;
    const start = f.count;
    const {x,y,w,u} = panelBox(f,525,false,36);
    const pad=16*u, inner=w-2*pad;
    const columns=inner/u < 410 ? 3 : 4;
    const tabW=(inner-(columns-1)*4*u)/columns;
    const head=(76+Math.ceil(EMOTE_PAGES.length/columns)*47)*u;
    panelField(f,KEY_EMOTE_PANEL,x,y,w,head,true);
    panelWords(f,KEY_EMOTE_TITLE,x+pad,y+16*u,inner-80*u,"Emotes","title");
    panelButton(f,KEY_EMOTE_STOP,x+w-pad-64*u,y+12*u,64*u,44*u,"Stop");
    EMOTE_PAGES.forEach((p,i) => {
      panelButton(f,KEY_EMOTE_TAB+i,x+pad+(i%columns)*(tabW+4*u),y+(67+Math.floor(i/columns)*47)*u,
        tabW,43*u,p.name,true,this.page===i);
    });
    const body=panelField(f,KEY_EMOTE_PANEL+4,x,y+head,w,0);
    const category=EMOTE_PAGES[this.page]!;
    const hint=category.tags.includes("pair") ? (this.target>=0 ? `With ${this.targetName || "them"} · waiting for a partner to answer` : "Look at someone first") : "Choose an emote to play";
    panelWords(f,KEY_EMOTE_HINT,x+pad,body.y+12*u,inner,hint,"muted");
    const list=this.all(), width=(inner-6*u)/2;
    list.forEach((e,i)=>{
      const key=i<9?KEY_EMOTE_BUTTON+i:MORE_EMOTES+i;
      const digit=i-this.sub*9;
      const label=(digit>=0 && digit<9 ? (digit+1)+"  " : "")+e.name;
      panelButton(f,key,x+pad+(i%2)*(width+6*u),body.y+(42+Math.floor(i/2)*49)*u,width,44*u,label);
    });
    body.h=(58+Math.ceil(list.length/2)*49)*u;
    finishPanel(f,"emotes-"+this.page,"Emotes",start,body.y+body.h,c?.inputDevice===2);
  }
}
