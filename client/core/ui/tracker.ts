// The uplink's creature search on screen (planning/workstreams/uplink.md, Tracker): a form (species by a filtered list,
// a span of levels, sex, whose), where the search stands (`foundOf`: waiting in line, scanning, refused, the dish's wait),
// the finds with their distance and bearing from the view's middle, and the tribe's tames. A find or a tame pressed is
// handed to the view to centre on; a find picked may be spotted for the tribe. The desk's terminal and the helmet's view
// from the sky each hold one, with keys of their own from `base`.

import type { Registry } from "../../../shared/content/registry.ts";
import type { SpeciesDef } from "../../../shared/content/defs.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import { SEX_ANY, SEX_FEMALE, SEX_MALE, TAME_COURSE, TAME_FOLLOWING, TAME_STAYING, WHOSE_ALLY, WHOSE_ENEMY, WHOSE_OWN, WHOSE_WILD } from "../../../shared/net/found.ts";
import { RESULT_COOLDOWN, RESULT_DENIED, RESULT_FAR, RESULT_INVALID, RESULT_OK, RESULT_STALE } from "../../../shared/net/protocol.ts";
import { cooling, foundOf, search, spotFound, tameList, type FoundRow } from "../found.ts";
import type { ClientSession } from "../session.ts";
import { clockWords } from "./station.ts";
import { K_PANEL, type UiFrame } from "./nodes.ts";
import { TK_GO, TK_ROW, TK_HEAD, TK_SMALL, TK_TEXT, TK_WARN, TK_WELL, bearing, distanceWords, field, glass, key, words } from "./tek-kit.ts";

/** Keys a tracker takes from its base. */
export const TRACKER_KEYS = 80;
const PANEL = 0, HEAD = 2, TAB = 4, SPECIES = 10, ANY = 11, PICK = 12, PICKS = 4, LEVEL = 20, LEAST = 21, MOST = 22, SEX = 23, WHOSE = 26,
  GO = 30, STATE = 31, WAIT = 32, ROW = 40, ROWS_MOST = 12, BACK = 56, PAGE = 57, ON = 58, SPOT = 60, REFRESH = 62, NOTE = 63, WORDS = 70, WELL = 72;
/** Keys from the base a test presses. */
export const TRACKER_AT = { tab: TAB, species: SPECIES, pick: PICK, least: LEAST, go: GO, state: STATE, row: ROW, spot: SPOT, refresh: REFRESH } as const;
const SEX_WORDS = ["ANY", "M", "F"];
const SEXES = [SEX_ANY, SEX_MALE, SEX_FEMALE];
const WHOSE_WORDS = ["WILD", "OWN", "ALLY", "ENEMY"];
const WHOSES = [WHOSE_WILD, WHOSE_OWN, WHOSE_ALLY, WHOSE_ENEMY];
const TAME_WORDS = ["STAYING", "FOLLOWING", "WANDERING", "PATROL"];
const ROW_H = 26, PAD = 10;

/** The creatures a search may ask for, by name: a species of the creature class that is no vehicle. */
export function searchable(reg: Registry): { kind: number; name: string }[] {
  const out: { kind: number; name: string }[] = [];
  for (let k = 1; k < reg.defs.length; k++) {
    const d = reg.defs[k] as SpeciesDef | null;
    if (d?.type !== "species" || d.class !== "creature" || reg.vehicle[k]) continue;
    out.push({ kind: k, name: speciesName(reg, k) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** A species' name in capitals. */
export function speciesName(reg: Registry, kind: number): string {
  const d = reg.defs[kind] as { label?: string } | null, id = reg.ids[kind] ?? "";
  return (d?.label ?? id.slice(id.indexOf(":") + 1).replace(/_/g, " ")).toUpperCase();
}

/** Where the view looks, and what is done with a creature pressed: the view goes over it. */
export interface TrackerView {
  centre(): { x: number; z: number };
  goTo(x: number, z: number): void;
}

export class Tracker {
  readonly base: number;
  /** The list shown: the finds or the tribe's tames. */
  tab: "found" | "tames" = "found";
  species = 0;
  filter = "";
  least = 0;
  most = 0;
  sex = SEX_ANY;
  /** A mask of 1 << WHOSE_, 0 for any the server allows. */
  whose = 0;
  /** The field with the keyboard: SPECIES, LEAST, MOST, or 0. */
  typing = 0;
  page = 0;
  /** The find picked, by its handle, or -1. */
  picked = -1;
  /** A word for the reader, and the command whose answer is awaited. */
  note = "";
  private spotted = 0;
  private list: { kind: number; name: string }[] = [];
  private listed: Registry | null = null;
  private shown: { x: number; z: number; handle: number }[] = [];
  private pages = 1;

  constructor(base: number) {
    this.base = base;
  }

  keyboard(): boolean {
    return this.typing !== 0;
  }

  /** Whether `key` is one of its own. */
  owns(key: number): boolean {
    return key >= this.base && key < this.base + TRACKER_KEYS;
  }

  text(key: number, value: string): boolean {
    const k = key - this.base;
    if (k === SPECIES) {
      this.filter = value.slice(0, 32);
      if (this.species !== 0 && this.filter.toUpperCase() !== this.nameOf(this.species)) this.species = 0;
    } else if (k === LEAST || k === MOST) {
      const n = Math.max(0, Math.min(65535, Math.floor(Number(value.replace(/\D/g, "")) || 0)));
      if (k === LEAST) this.least = n;
      else this.most = n;
    } else return false;
    return true;
  }

  private nameOf(kind: number): string {
    return this.list.find((e) => e.kind === kind)?.name ?? "";
  }

  /** The answer to a command it sent. */
  result(seq: number, code: number): void {
    if (seq === 0 || seq !== this.spotted) return;
    this.spotted = 0;
    this.note = code === RESULT_OK ? "SPOTTED FOR THE TRIBE" : code === RESULT_STALE ? "THAT FIND IS TOO OLD: SEARCH AGAIN" : code === RESULT_DENIED ? "THE SKY CANNOT SEE IT NOW" : code === RESULT_FAR ? "NO SIGNAL HERE" : code === RESULT_INVALID ? "THAT FIND IS GONE" : "THE SPOT WAS REFUSED";
  }

  /** A press on one of its keys. */
  press(key: number, s: ClientSession, view: TrackerView): boolean {
    const k = key - this.base;
    if (k < 0 || k >= TRACKER_KEYS) return false;
    this.typing = k === SPECIES || k === LEAST || k === MOST ? k : 0;
    if (k === TAB || k === TAB + 1) {
      this.tab = k === TAB ? "found" : "tames";
      this.page = 0;
      if (this.tab === "tames" && foundOf(s).tamesTick === 0) tameList(s);
    } else if (k === ANY) [this.species, this.filter] = [0, ""];
    else if (k >= PICK && k < PICK + PICKS) {
      const e = this.matches()[k - PICK];
      if (e) [this.species, this.filter] = [e.kind, e.name];
    } else if (k >= SEX && k < SEX + 3) this.sex = SEXES[k - SEX]!;
    else if (k >= WHOSE && k < WHOSE + 4) this.whose ^= 1 << WHOSES[k - WHOSE]!;
    else if (k === GO) {
      const at = view.centre();
      if (search(s, { species: this.species, least: this.least, most: this.most, sex: this.sex, whose: this.whose, x: at.x, z: at.z }) === 0) this.note = "NOT SENT: NO CONNECTION";
      else [this.note, this.picked, this.page] = ["", -1, 0];
    } else if (k === REFRESH) tameList(s);
    else if (k === BACK || k === ON) this.page = Math.max(0, Math.min(this.pages - 1, this.page + (k === BACK ? -1 : 1)));
    else if (k >= ROW && k < ROW + ROWS_MOST) {
      const r = this.shown[k - ROW];
      if (r) {
        this.picked = r.handle;
        view.goTo(r.x, r.z);
      }
    } else if (k === SPOT && this.picked >= 0) {
      this.spotted = spotFound(s, this.picked);
      this.note = this.spotted === 0 ? "NOT SENT: NO CONNECTION" : "";
    }
    return true;
  }

  /** The species whose names hold the filter, at most PICKS. */
  private matches(): { kind: number; name: string }[] {
    const want = this.filter.trim().toUpperCase();
    if (want === "" || this.species !== 0) return [];
    const out: { kind: number; name: string }[] = [];
    for (const e of this.list) if (e.name.includes(want) && out.push(e) >= PICKS) break;
    return out;
  }

  /** Draws it in the box (x, y, w, h). */
  build(f: UiFrame, x: number, y: number, w: number, h: number, s: ClientSession, reg: Registry, view: TrackerView): void {
    if (this.listed !== reg) [this.list, this.listed] = [searchable(reg), reg];
    const b = this.base, found = foundOf(s), tick = s.serverTick, inner = w - PAD * 2, left = x + PAD;
    glass(f, b + PANEL, x, y, w, h);
    words(f, b + HEAD, left, y + 8, inner, TK_HEAD, "CREATURE SEARCH · UPLINK SCAN");
    const half = (inner - 4) / 2;
    key(f, b + TAB, left, y + 28, half, 26, "SEARCH", true, this.tab === "found");
    key(f, b + TAB + 1, left + half + 4, y + 28, half, 26, `TAMES${found.tamesTick > 0 ? ` · ${found.tames.length}` : ""}`, true, this.tab === "tames");
    let top = y + 62;
    if (this.tab === "found") {
      // The form: species by a filtered list, levels, sex, whose.
      words(f, b + WORDS, left, top, 80, TK_SMALL, "SPECIES");
      field(f, b + SPECIES, left + 64, top - 4, inner - 64 - 52, 26, this.filter, this.typing === SPECIES, "Species: type to filter, empty for any");
      key(f, b + ANY, left + inner - 48, top - 4, 48, 26, "ANY", true, this.species === 0 && this.filter === "");
      top += 28;
      const picks = this.matches();
      picks.forEach((e, i) => key(f, b + PICK + i, left + 64 + (i % 2) * ((inner - 64) / 2), top + Math.floor(i / 2) * 26, (inner - 64) / 2 - 3, 23, e.name));
      top += Math.ceil(picks.length / 2) * 26 + (picks.length > 0 ? 4 : 0);
      words(f, b + LEVEL, left, top + 4, 64, TK_SMALL, "LEVEL");
      field(f, b + LEAST, left + 64, top, 56, 26, this.least > 0 ? String(this.least) : "", this.typing === LEAST, "Least level, empty for none");
      words(f, b + WORDS + 1, left + 124, top + 4, 16, TK_SMALL, "TO");
      field(f, b + MOST, left + 144, top, 56, 26, this.most > 0 ? String(this.most) : "", this.typing === MOST, "Most level, empty for none");
      const sw = (inner - 208) / 3;
      SEX_WORDS.forEach((word, i) => key(f, b + SEX + i, left + 208 + i * sw, top, sw - 2, 26, word, true, this.sex === SEXES[i]));
      top += 30;
      const ww = inner / 4;
      WHOSE_WORDS.forEach((word, i) => key(f, b + WHOSE + i, left + i * ww, top, ww - 3, 24, word, true, (this.whose & (1 << WHOSES[i]!)) !== 0));
      top += 30;
      // Where the search stands, and the key that starts one.
      const waiting = cooling(found, tick), busy = found.phase === "waiting" || found.phase === "scanning";
      const go = key(f, b + GO, left, top, inner, 30, busy ? "SCANNING..." : waiting ? `RECHARGING ${clockWords((found.ready - tick) / TICK_RATE)}` : "SCAN FROM VIEW CENTRE", !busy && !waiting, false, TK_GO);
      go.label = "Search round the middle of the view";
      top += 34;
      const state = found.phase === "waiting" ? `IN LINE: ${found.place} AHEAD` : found.phase === "scanning" ? "SCANNING THE MAP" : found.phase === "refused" ? found.why.toUpperCase() || "REFUSED" : found.tick > 0 ? `${found.creatures.length} FOUND` : "NO SCAN YET";
      words(f, b + STATE, left, top, inner, found.phase === "refused" ? TK_WARN : TK_TEXT, state);
      top += 20;
    } else {
      key(f, b + REFRESH, left, top - 4, inner, 26, found.tamesTick === 0 ? "LISTING..." : "LIST AGAIN");
      top += 28;
    }
    if (this.note !== "") {
      words(f, b + NOTE, left, top, inner, TK_WARN, this.note);
      top += 18;
    }
    // The list: finds nearest first, or tames, each with its distance and bearing from the view's middle.
    const at = view.centre();
    const rows: { x: number; z: number; handle: number; text: string; sub: string }[] = this.tab === "found"
      ? found.creatures.map((r: FoundRow) => ({ ...r, text: `${speciesName(reg, r.species)}  LV ${r.level} ${r.female ? "F" : "M"}`, sub: WHOSE_WORDS[r.whose] ?? "" }))
      : found.tames.map((t) => ({ ...t, handle: -1, text: `${t.name !== "" ? t.name.toUpperCase() : speciesName(reg, t.species)}  LV ${t.level}`, sub: t.state === TAME_STAYING || t.state === TAME_FOLLOWING || t.state === TAME_COURSE ? TAME_WORDS[t.state]! : TAME_WORDS[2]! }));
    const pickH = this.tab === "found" ? 36 : 0;
    const room = Math.max(1, Math.min(ROWS_MOST, Math.floor((y + h - PAD - pickH - 26 - top) / ROW_H)));
    this.pages = Math.max(1, Math.ceil(rows.length / room));
    this.page = Math.min(this.page, this.pages - 1);
    const page = rows.slice(this.page * room, (this.page + 1) * room);
    this.shown = page;
    f.add(b + WELL, K_PANEL, left - 4, top - 2, inner + 8, room * ROW_H + 4, TK_WELL);
    page.forEach((r, i) => {
      const east = -(r.x - at.x), north = r.z - at.z, d = Math.hypot(east, north);
      const n = key(f, b + ROW + i, left, top + i * ROW_H, inner, ROW_H - 2, `  ${r.text}  ·  ${r.sub}  ·  ${distanceWords(d)} ${bearing(east, north)}`, true, r.handle >= 0 && r.handle === this.picked, TK_ROW);
      n.label = `${r.text}, ${distanceWords(d)} ${bearing(east, north)} of the view's middle: go there`;
    });
    if (page.length === 0) words(f, b + ROW, left + 6, top + 6, inner - 12, TK_SMALL, this.tab === "found" ? "NOTHING FOUND YET" : "NO TAMES LISTED");
    top += room * ROW_H + 4;
    if (this.pages > 1) {
      key(f, b + BACK, left, top, 34, 22, "<", this.page > 0);
      words(f, b + PAGE, left + 40, top + 3, inner - 80, TK_SMALL, `PAGE ${this.page + 1} / ${this.pages}`);
      key(f, b + ON, left + inner - 34, top, 34, 22, ">", this.page < this.pages - 1);
    }
    top += 26;
    if (this.tab === "found") {
      const picked = found.creatures.find((r) => r.handle === this.picked);
      key(f, b + SPOT, left, top, inner, 30, picked ? `SPOT ${speciesName(reg, picked.species)} FOR THE TRIBE` : "PICK A FIND TO SPOT IT", !!picked, false, TK_GO);
    }
    if (found.code === RESULT_COOLDOWN && found.phase === "refused") words(f, b + WAIT, left, y + h - 16, inner, TK_SMALL, "THE DISH WAITS BETWEEN SEARCHES");
  }
}
