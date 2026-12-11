import type { Settings } from "../settings.ts";
import { K_PANEL, type UiFrame } from "./nodes.ts";
import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
import { KEY_MENU_BACK } from "./menu.ts";
import { RAIL_BAND } from "./rail-band.ts";
import { S_ICE, S_LABEL } from "./style.ts";
import type { StoragePage } from "./storage.ts";
import { PART_KEYS, PartKeys, partOf, type ScreenCtx, type ScreenPart } from "./screen.ts";
import { INPUT_ROWS, INPUT_SETTINGS } from "./settings-input.ts";
import { adjustRow, drawRows, pressRow, ROW, slideRow, type RowRoom } from "./settings-rows.ts";

export const KEY_SETTINGS_PANEL = 2300;
export const KEY_SETTINGS_TITLE = 2301;
export const KEY_SETTINGS_ROW = 6200;
/** The microphone's meter and the Input tab's note: clear of the rows' keys (KEY_SETTINGS_ROW, four a row). */
export const KEY_SETTINGS_MIC = 5950;
export const KEY_SETTINGS_TAB = 2270;
/** Page back, page on, and "1 / 2", shown where a tab's rows do not all fit. */
export const KEY_SETTINGS_PAGE = 2290;
export const KEY_SETTINGS_SLIDER = 5900;
/** The keys the page's parts are given: PART_KEYS for each tab, from here (screen.ts PartKeys). */
export const KEY_SETTINGS_PARTS = 970000;
/** The most tabs the page has, its own and its parts'. */
export const MOST_SETTING_TABS = 16;
/**
 * A tab of the page: its rows of SETTING_ROWS, drawn by the page, or by a part written in a file of its own (screen.ts
 * ScreenPart), which then draws them and answers for them.
 */
export interface SettingsTab { readonly name: string; readonly rows: readonly number[]; readonly part?: ScreenPart }
/** The page's tabs in order. A tab from another file is its part and one line here. */
export const SETTING_GROUPS: readonly SettingsTab[] = [
  { name: "Display", rows: [11, 21, 18, 19, 12, 32, 2, 0, 24] },
  { name: "Audio", rows: [17, 5, 6, 7, 8, 33, 9, 3] },
  { name: INPUT_SETTINGS.label, rows: INPUT_ROWS, part: INPUT_SETTINGS },
  { name: "Interface", rows: [14, 15, 16, 23, 13, 20, 26] },
  // Its one row, Download all, is the page's own buttons (ui/storage.ts).
  { name: "Storage", rows: [10] },
];
export const STORAGE_TAB = 4;
const OWN_KEYS = { row: (i: number) => KEY_SETTINGS_ROW + i * 4, slider: (i: number) => KEY_SETTINGS_SLIDER + i, underline: (i: number) => 60000 + KEY_SETTINGS_ROW + i * 4 };
const partKeys = new PartKeys();

/** `storage` is the Storage tab's page, once it has come (ui/storage.ts). A part's tab is drawn only where `c` is given. */
export function buildSettings(f: UiFrame, s: Settings, micLevel = 0, focus = 0, storage: StoragePage | null = null, c: ScreenCtx | null = null): void {
  const start = f.count;
  const {x,y,w,u} = panelBox(f, 800, false, RAIL_BAND + (f.height*f.unit < 540 ? 6 : 8));
  const pad = 18*u, inner = w-2*pad;
  const group = SETTING_GROUPS[s.tab] ?? SETTING_GROUPS[0]!;
  const across = inner/u < 450 ? 3 : SETTING_GROUPS.length;
  const tabW = (inner-(across-1)*4*u)/across;
  const header = (72 + Math.ceil(SETTING_GROUPS.length/across)*46 + 12)*u;
  panelField(f, KEY_SETTINGS_PANEL, x, y, w, header, true);
  panelWords(f, KEY_SETTINGS_TITLE, x+pad, y+20*u, inner-72*u, "Settings", "title");
  panelButton(f, KEY_MENU_BACK, x+w-pad-64*u, y+12*u, 64*u, 44*u, "Back", true, focus===KEY_MENU_BACK);
  SETTING_GROUPS.forEach((tab,i) => {
    panelButton(f, KEY_SETTINGS_TAB+i, x+pad+(i%across)*(tabW+4*u), y+(69+Math.floor(i/across)*46)*u,
      tabW, 42*u, tab.name, true, s.tab===i);
  });
  const body = panelField(f, KEY_SETTINGS_PANEL+2, x, y+header, w, 0);
  const room: RowRoom = {x:x+pad, y:body.y+18*u, w:inner, h:(group.rows.length+1)*ROW+30};
  s.page = 0;
  const from = f.count;
  if (s.tab === STORAGE_TAB && storage) {
    storage.build(f,s,room.x-24,room.y-112,inner+48,room.h+112,focus);
  } else if (group.part && c) {
    partKeys.base = KEY_SETTINGS_PARTS+s.tab*PART_KEYS;
    group.part.build(f,room,partKeys,c);
  } else if (s.tab !== STORAGE_TAB && !group.part) {
    drawRows(f,s,group.rows,room,0,group.rows.length,focus,OWN_KEYS);
  } else {
    panelWords(f, KEY_SETTINGS_PANEL+3, room.x, room.y, inner, "Reading device storage…", "muted");
  }
  let bottom = room.y;
  for (let i=from;i<f.count;i++) {
    const n = f.nodes[i]!;
    bottom = Math.max(bottom,n.y+n.h);
  }
  if (s.tab === 1) {
    bottom += 6*u;
    f.text(KEY_SETTINGS_MIC,room.x,bottom,140,S_LABEL,"Microphone input");
    const level = Math.max(0,Math.min(1,1+(micLevel>0?20*Math.log10(micLevel):-60)/60));
    const step = (inner-150)/16;
    for (let i=0;i<16;i++) f.add(KEY_SETTINGS_MIC+1+i,K_PANEL,room.x+146+i*step,bottom+3,step-2,10,S_ICE).alpha=i/16<level?.8:.12;
    bottom += 23;
  }
  body.h = bottom+pad-body.y;
  const id = s.tab === STORAGE_TAB ? "storage-settings" : group.name.toLowerCase();
  finishPanel(f,id,group.name+" settings",start,body.y+body.h,c?.inputDevice===2);
}

/**
 * The part a frame key reaches, and its own key, while that part's tab is the one shown. A key of a part whose tab has
 * been left, before the frame is drawn again, reaches nothing (`stale`).
 */
export function settingsPart(key: number, s: Settings): { part: ScreenPart; local: number } | "stale" | null {
  const at = partOf(key, KEY_SETTINGS_PARTS, MOST_SETTING_TABS);
  if (!at) return null;
  const part = SETTING_GROUPS[at.index]?.part;
  return part && at.index === s.tab && at.local >= 0 ? { part, local: at.local } : "stale";
}

export function settingsValue(key: number, value: number, s: Settings): boolean {
  return slideRow(key-KEY_SETTINGS_SLIDER, value, s);
}

/** `hear` hears a tab changed, a switch flipped or a slider stepped. */
export function settingsClick(key: number, s: Settings, hear?: (cue: string) => void): boolean {
  if(key>=KEY_SETTINGS_TAB && key<KEY_SETTINGS_TAB+Math.min(SETTING_GROUPS.length,MOST_SETTING_TABS)){
    if (s.tab !== key-KEY_SETTINGS_TAB) hear?.("tab");
    s.tab=key-KEY_SETTINGS_TAB;s.page=0;return true;
  }
  // The build keeps the page within the tab's pages.
  if(key===KEY_SETTINGS_PAGE || key===KEY_SETTINGS_PAGE+1){s.page+=key===KEY_SETTINGS_PAGE?-1:1;return true;}
  return pressRow(key-KEY_SETTINGS_ROW, s, hear);
}

/** Horizontal navigation changes the value in that direction, regardless of which arrow has focus. */
export function settingsAdjust(key:number,by:number,s:Settings,hear?:(cue:string)=>void):boolean {
  return adjustRow(key-KEY_SETTINGS_ROW, by, s, hear);
}
