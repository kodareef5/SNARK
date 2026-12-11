// The tribe card keeps edits and confirmations only for the current visit.
import { utf8Length, type BitWriter } from "../../../shared/net/codec.ts";
import * as P from "../../../shared/net/protocol.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import { TRIBE_OWNER_RANK } from "../../../shared/tribe.ts";
import type { ClientSession } from "../session.ts";
import { K_INPUT, K_SECRET, wrapText, type UiFrame } from "./nodes.ts";
import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
import { RAIL_BAND } from "./rail-band.ts";
import type { ScreenCtx } from "./screen.ts";
import { S_INPUT, S_LABEL } from "./style.ts";
import { KEY_TRIBE_PANEL as BASE, TribeBase } from "./tribe-base.ts";
import { facingOwnerTarget, inviteTarget } from "./tribe-target.ts";

const TABS = ["Members", "Alliances", "Log"] as const;
const TAB = BASE + 8, ACCEPT = BASE + 12, DECLINE = BASE + 13;
const FOUND = BASE + 14, RENAME = BASE + 16, HOOK = BASE + 18, NEW_ALLIANCE = BASE + 20;
const INVITE = BASE + 22, LEAVE = BASE + 23, TEST = BASE + 24, CLEAR = BASE + 25;
const KICK = BASE + 40, ALLY_LEAVE = BASE + 300, ALLY_INVITE = BASE + 340, OFFER = BASE + 400;
const PREVIOUS_OFFERS = BASE + 26, NEXT_OFFERS = BASE + 27, OFFERS_PER_PAGE = 12;

type Action = [key: number, label: string, press: () => void, enabled?: boolean];

class Visit {
  tab = 0;
  offerPage = 0;
  lastPress = 0;
  editing = 0;
  shift = false;
  confirm = "";
  first = true;
  invite = "";
  readonly draft = new Map<number, string>();
  readonly presses = new Map<number, () => void>();
  readonly saves = new Map<number, () => void>();

  readonly session: ClientSession;
  readonly team: number;
  readonly owner: boolean;

  constructor(session: ClientSession) {
    this.session = session;
    this.team = session.tribe.team;
    this.owner = session.tribe.rank === TRIBE_OWNER_RANK;
  }
}

function send(s: ClientSession, op: number, write?: (w: BitWriter) => void): number {
  return s.command(P.CMD_TRIBE, w => {
    w.u8(op);
    write?.(w);
  });
}

class Rows {
  private label = BASE + 2000;

  readonly f: UiFrame;
  readonly c: ScreenCtx;
  readonly visit: Visit;
  readonly x: number;
  readonly width: number;
  readonly u: number;
  y: number;

  constructor(f: UiFrame, c: ScreenCtx, visit: Visit, x: number, y: number, width: number) {
    this.f = f;
    this.c = c;
    this.visit = visit;
    this.x = x;
    this.y = y;
    this.width = width;
    this.u = 1 / f.unit;
  }

  words(text: string, muted = false): void {
    const lines: string[] = [];
    wrapText(text, this.width, S_LABEL, lines);
    for (const line of lines) {
      panelWords(this.f, this.label++, this.x, this.y, this.width, line, muted ? "muted" : "label");
      this.y += 23 * this.u;
    }
  }

  section(text: string): void {
    this.y += 10 * this.u;
    this.words(text);
  }

  buttons(...actions: Action[]): void {
    const gap = 6 * this.u, width = (this.width - gap * (actions.length - 1)) / actions.length;
    actions.forEach(([key, label, press, enabled = true], i) => {
      panelButton(this.f, key, this.x + i * (width + gap), this.y, width, 44 * this.u, label, enabled, this.c.focus === key);
      if (enabled) this.visit.presses.set(key, press);
    });
    this.y += 50 * this.u;
  }

  field(key: number, label: string, initial: string, button: string, save: (value: string) => void, enabled = true): void {
    this.section(label);
    const actionW = 90 * this.u;
    const field = this.f.add(key, key === HOOK ? K_SECRET : K_INPUT, this.x, this.y, this.width - actionW - 6 * this.u, 44 * this.u, S_INPUT);
    field.panelClass = "panel-search";
    field.label = label;
    field.text = this.visit.draft.get(key) ?? initial;
    field.interactive = true;
    const fits = (value: string) => value.length <= P.MAX_TEXT_BYTES && utf8Length(value) <= P.MAX_TEXT_BYTES;
    const valid = (value: string) => enabled && fits(value) && (key !== HOOK || value !== "");
    const press = () => {
      const value = (this.visit.draft.get(key) ?? initial).trim();
      if (!valid(value)) return;
      save(value);
      this.visit.draft.delete(key);
      this.visit.editing = 0;
      this.c.focusTo(key + 1);
    };
    this.visit.saves.set(key, press);
    this.visit.presses.set(key, () => { this.visit.editing = key; this.c.focusTo(key); });
    const value = field.text.trim(), live = valid(value);
    if (live) this.visit.presses.set(key + 1, press);
    panelButton(this.f, key + 1, this.x + this.width - actionW, this.y, actionW, 44 * this.u, button, live, this.c.focus === key + 1);
    this.y += 50 * this.u;
    if (!fits(value)) this.words(`This field takes up to ${P.MAX_TEXT_BYTES} bytes.`, true);
  }
}

export class TribePanel extends TribeBase {
  private visit?: Visit;
  private watching?: ClientSession;

  private watch(s?: ClientSession): void {
    if (this.watching === s) return;
    if (this.watching) send(this.watching, P.TRIBE_LOG, w => w.bool(false));
    this.watching = s && send(s, P.TRIBE_LOG, w => w.bool(true)) ? s : undefined;
  }

  override close(c: ScreenCtx): void {
    this.watch();
    this.visit = undefined;
    super.close(c);
  }

  reset(_why: string, c: ScreenCtx): void { this.close(c); }
  dismiss(c: ScreenCtx): void { this.close(c); }

  override absorb(c: ScreenCtx): void {
    super.absorb(c);
    if (this.watching && (this.watching !== c.session || !c.session?.tribe.name || c.covered ||
      c.screens.find(s => s.layer === "modal" && s.isOpen()) !== this)) this.watch();
  }

  keyboard(): boolean { return !!this.visit?.editing; }
  typing(): boolean { return this.keyboard(); }

  override key(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    const v = this.visit;
    if (!v) return super.key(code, down, repeat, c);
    if (code === "ShiftLeft" || code === "ShiftRight") { v.shift = down; return false; }
    if (v.editing) {
      if (code === "Escape" || code === "Enter" || code === "NumpadEnter") {
        if (down && !repeat) {
          const key = v.editing;
          if (code !== "Escape") v.saves.get(key)?.();
          else {
            v.draft.delete(key);
            c.focusTo(key + 1);
          }
          v.editing = 0;
        }
        return true;
      }
      if (code !== "Tab" && code !== "ArrowDown" && code !== "ArrowUp") return false;
      if (down) {
        v.editing = 0;
        c.moveFocus(code === "ArrowUp" || (code === "Tab" && (v.shift || c.shift)) ? -1 : 1);
      }
      return true;
    }
    if (code === "ArrowLeft" || code === "ArrowRight") {
      if (down) c.moveFocus(code === "ArrowLeft" ? -1 : 1);
      return true;
    }
    return false;
  }

  override pointer(kind: number, key: number, x: number, y: number, button: number, c: ScreenCtx): boolean {
    if (!this.open) return super.pointer(kind, key, x, y, button, c);
    if (kind !== 0 || button !== 0 || !c.session) return false;
    const v = this.visit, act = v?.presses.get(key);
    if (!v || !act) return false;
    v.editing = 0;
    if (v.lastPress !== key) v.confirm = "";
    v.lastPress = key;
    c.focusTo(key);
    act();
    return true;
  }

  text(key: number, value: string): boolean {
    const v = this.visit;
    if (!this.open || !v?.saves.has(key)) return false;
    v.editing = key;
    v.draft.set(key, value);
    return true;
  }

  private select(tab: number, c: ScreenCtx): void {
    if (tab !== 2) this.watch();
    const v = this.visit!;
    v.tab = tab;
    v.editing = 0;
    v.first = true;
    v.draft.clear();
    v.confirm = "";
    v.presses.clear();
    v.saves.clear();
    c.focusTo(TAB + tab);
  }

  override build(f: UiFrame, c: ScreenCtx): void {
    const s = c.session;
    if (!this.open || !s) return;
    const t = s.tribe;
    const owner = t.rank === TRIBE_OWNER_RANK;
    if (this.visit?.session !== s || this.visit.team !== t.team || this.visit.owner !== owner) {
      this.visit = new Visit(s);
      if (!t.invite && t.offers?.some(o => o.incoming)) this.visit.tab = 1;
    }
    const v = this.visit;
    if (t.invite && t.invite !== v.invite) this.select(0, c);
    v.invite = t.invite;
    this.watch(v.tab === 2 && t.name ? s : undefined);
    v.presses.clear();
    v.saves.clear();
    const start = f.count;
    const { x, y, w, u } = panelBox(f, 512, false, RAIL_BAND + (f.height * f.unit < 560 ? 6 : 12));
    const pad = 14 * u, inner = w - 2 * pad;
    panelField(f, BASE + 4, x, y, w, 113 * u, true);
    panelWords(f, BASE + 5, x + pad, y + 10 * u, inner, t.name || "Tribe", "title");
    const tabW = (inner - 12 * u) / 3;
    TABS.forEach((label, tab) => {
      panelButton(f, TAB + tab, x + pad + tab * (tabW + 6 * u), y + 54 * u, tabW, 44 * u, label, true, v.tab === tab);
      v.presses.set(TAB + tab, () => {
        if (v.tab !== tab) c.hear("tab");
        this.select(tab, c);
      });
    });
    const body = panelField(f, BASE + 6, x, y + 113 * u, w, 0);
    const r = new Rows(f, c, v, x + pad, body.y + pad, inner);
    let first = TAB + v.tab;
    if (v.tab === 0) {
      this.members(r, s);
      if (t.invite) first = ACCEPT;
    } else if (v.tab === 1) {
      this.alliances(r, s);
      for (let i = 0; i < OFFERS_PER_PAGE; i++) {
        if (v.presses.has(OFFER + 2 * i)) { first = OFFER + 2 * i; break; }
      }
    } else {
      if (!t.log?.length) r.words(t.name ? "No entries on this world." : "Join a tribe to read its log.", true);
      // As the console's tribe log says it: minutes ago on this world's clock.
      for (const line of t.log ?? []) r.words(`${Math.max(0, Math.floor((s.serverTick - line.tick) / TICK_RATE / 60))} min ago  ${line.text}`);
    }
    body.h = r.y + pad - body.y;
    finishPanel(f, "tribe-" + v.tab, "Tribe · " + TABS[v.tab], start, body.y + body.h, c.inputDevice === 2);
    if (v.first || !v.presses.has(c.focus)) {
      v.editing = 0;
      c.focusTo(first);
    } else v.editing = v.saves.has(c.focus) ? c.focus : 0;
    v.first = false;
  }

  private members(r: Rows, s: ClientSession): void {
    const t = s.tribe, v = r.visit;
    if (t.invite) {
      r.words(`${t.inviteBy} invites you to join ${t.invite}.`);
      r.buttons([ACCEPT, "Accept", () => send(s, P.TRIBE_ACCEPT)], [DECLINE, "Decline", () => send(s, P.TRIBE_DECLINE)]);
    }
    if (!t.name) {
      r.field(FOUND, "Tribe name", "", "Found", value => send(s, P.TRIBE_FOUND, w => w.string(value)));
      return;
    }
    r.words(t.cap ? `${t.count} / ${t.cap} members` : `${t.count} members · no cap`);
    if (t.count > t.members.length) r.words(`Showing the first ${t.members.length} members.`, true);
    const roster = t.roster;
    t.members.forEach((m, index) => {
      r.section(m.name + (m.owner ? " · Owner" : ""));
      r.words(`${m.world} · ${m.online ? "Online" : "Offline"}`, true);
      if (!v.owner || m.owner) return;
      const id = `kick:${roster}:${index}`;
      r.buttons([KICK + index, v.confirm === id ? "Confirm kick" : "Kick", () => {
        if (v.confirm === id) {
          send(s, P.TRIBE_KICK, w => { w.varint(roster); w.u8(index); });
          v.confirm = "";
        } else v.confirm = id;
      }]);
    });
    if (v.owner) {
      const target = inviteTarget(r.c);
      r.section("Near you");
      if (!target) r.words("Approach a survivor within 8 m.", true);
      r.buttons([INVITE, target ? "Invite " + target.name : "Invite", () => { if (target) send(s, P.TRIBE_INVITE, w => w.varint(target.id + 1)); }, !!target]);
      r.field(RENAME, "Tribe name", t.name, "Rename", value => send(s, P.TRIBE_RENAME, w => w.string(value)));
      r.field(HOOK, "Discord webhook · " + (t.discord ? "set" : "not set"), "", "Set", value => send(s, P.TRIBE_DISCORD, w => w.string(value)));
      r.buttons([TEST, "Test", () => send(s, P.TRIBE_DISCORD_TEST), t.discord],
        [CLEAR, "Clear", () => send(s, P.TRIBE_DISCORD, w => w.string("")), t.discord]);
    }
    r.y += 12 * r.u;
    r.buttons([LEAVE, v.confirm === "leave" ? "Confirm leave" : "Leave tribe", () => {
      if (v.confirm === "leave") { send(s, P.TRIBE_LEAVE); v.confirm = ""; }
      else v.confirm = "leave";
    }]);
  }

  private offers(r: Rows, s: ClientSession): void {
    const offers = s.tribe.offers, v = r.visit;
    const pages = Math.ceil(offers.length / OFFERS_PER_PAGE);
    if (v.first) v.offerPage = Math.floor(Math.max(0, offers.findIndex(o => o.incoming)) / OFFERS_PER_PAGE);
    v.offerPage = Math.min(v.offerPage, pages - 1);
    const start = v.offerPage * OFFERS_PER_PAGE;
    for (let i = start; i < Math.min(start + OFFERS_PER_PAGE, offers.length); i++) {
      const offer = offers[i]!, key = OFFER + (i - start) * 2;
      r.section(`Offer ${offer.incoming ? "from" : "to"} ${offer.tribe} to ${offer.alliance ? "join" : "form"} ${offer.name}`);
      if (offer.incoming) r.buttons(
        [key, "Accept", () => send(s, P.TRIBE_ALLY_ACCEPT, w => w.varint(offer.team))],
        [key + 1, "Decline", () => send(s, P.TRIBE_ALLY_DECLINE, w => w.varint(offer.team))]);
    }
    if (pages > 1) {
      r.words(`Offers · ${v.offerPage + 1} / ${pages}`, true);
      r.buttons([PREVIOUS_OFFERS, "Previous offers", () => { v.offerPage--; }, v.offerPage > 0],
        [NEXT_OFFERS, "Next offers", () => { v.offerPage++; }, v.offerPage + 1 < pages]);
    }
  }

  private alliances(r: Rows, s: ClientSession): void {
    const t = s.tribe, owner = r.visit.owner;
    if (!t.name) { r.words("Join a tribe to see its alliances.", true); return; }
    if (owner && t.offers.length) this.offers(r, s);
    if (!t.alliances.length) r.words("No alliances.", true);
    const target = facingOwnerTarget(r.c);
    const propose = (id: number, name: string) => send(s, P.TRIBE_ALLY_PROPOSE, w => {
      w.varint(target!.id + 1); w.varint(id); w.string(name);
    });
    t.alliances.forEach((group, i) => {
      r.section(group.name);
      r.words(group.tribes.join(" · "), true);
      if (owner) r.buttons([ALLY_LEAVE + i, "Leave alliance", () => send(s, P.TRIBE_ALLY_LEAVE, w => w.varint(group.id))],
        [ALLY_INVITE + i, "Propose to join", () => propose(group.id, ""), !!target]);
    });
    if (owner) {
      r.section(target ? "Propose to " + target.name : "Face another tribe’s owner to propose an alliance.");
      r.field(NEW_ALLIANCE, "New alliance name", t.name, "Propose", value => propose(0, value), !!target);
    }
  }
}
