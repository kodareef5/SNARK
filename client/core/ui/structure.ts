// The menu for a built piece, drawn and pressed: its state and the server's answers are structure-base.ts's. The server
// decides every action.

import type { Registry } from "../../../shared/content/registry.ts";
import type { ItemDef, StructureDef } from "../../../shared/content/defs.ts";
import { MAX_NAME_BYTES } from "../../../shared/net/protocol.ts";
import { FALL_MOST, Support } from "../../../shared/world/support.ts";
import { NO_PIN, STRUCT_DEMOLISH, STRUCT_DEVICE, STRUCT_LIGHT, STRUCT_LOCK, STRUCT_NAME, STRUCT_PICKUP, STRUCT_PIN, STRUCT_REPAIR, STRUCT_REST, STRUCT_SIT, STRUCT_TRAVEL, STRUCT_TEK_DOOR, STRUCT_TEK_SOLID, STRUCT_UNLOCK, STRUCT_USE, cost, refundOf, repairCostOf, STRUCT_DOG_HOME } from "../../../shared/world/upkeep.ts";
import { fitBytes } from "./tame.ts";
import { KEY_STRUCT_PANEL, StructBase, structName } from "./structure-base.ts";
import type { ClientSession } from "../session.ts";
import { K_BAR, K_INPUT, fitText, textWidth, type UiFrame } from "./nodes.ts";
import type { ScreenCtx } from "./screen.ts";
import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
import { S_HEALTH, S_INPUT, S_LABEL, S_MENU_WARN, S_STAMINA } from "./style.ts";

export { KEY_STRUCT_PANEL };
export const KEY_STRUCT_TITLE = 2401;
export const KEY_STRUCT_HEALTH = 2402;
/** Under the health, for a piece of the tribe's own that holds others up: how many would fall with it. */
export const KEY_STRUCT_FALLS = 2403;
const KEY_STRUCT_ART = 2404;
const KEY_STRUCT_BAR = 2405;
/** One button per action, in LISTED order. KEY_STRUCT_DETAIL is the line under each that says what it costs or gives. */
export const KEY_STRUCT_BUTTON = 2410;
export const KEY_STRUCT_DETAIL = 2420;
/** The PIN panel: its title, the digits so far, a button per digit, and one that removes the PIN. */
export const KEY_PIN_PANEL = 2430;
export const KEY_PIN_TITLE = 2431;
export const KEY_PIN_DIGITS = 2432;
export const KEY_PIN_BUTTON = 2440;
export const KEY_PIN_CLEAR = 2450;
/** The field a bed's name is typed in, on the PIN panel's place. */
export const KEY_STRUCT_NAME_INPUT = 2451;
export const KEY_STRUCT_BACK = 2452;
const BACK = KEY_STRUCT_BACK, SAVE = 2453, BODY = 2454, CAPTION = 2455;

/** The list's own last line while a piece is in hand and one was just set down: it takes that one back. No command has this number. */
export const STRUCT_UNDO = 255;

/** The actions a piece of `kind` lists, in order: digit n + 1 chooses the nth. */
export function actionsOf(reg: Registry, kind: number, companion = false): number[] {
  const out = [STRUCT_PICKUP, STRUCT_REPAIR, STRUCT_DEMOLISH];
  const id = reg.ids[kind];
  if (id === "core:wall_tek") out.unshift(STRUCT_TEK_DOOR);
  if (id === "core:phase_wall_tek" || id === "core:phase_wall_open_tek") out.unshift(STRUCT_TEK_SOLID);
  // A device lists its use word first, which runs its def's first action.
  const device = reg.device[kind] != null;
  if (device) out.unshift(STRUCT_DEVICE);
  // A desk's chair is sat in first: its box opens as one sits.
  if (reg.seat[kind] != null) out.unshift(STRUCT_SIT);
  if (reg.opens[kind] !== 0 || reg.structSlots[kind] !== 0 || device) out.push(STRUCT_LOCK, STRUCT_UNLOCK, STRUCT_PIN);
  if ((reg.opens[kind] !== 0 || reg.structSlots[kind] !== 0) && reg.lights[kind] !== 0 && !reg.stationGrid[kind]) out.push(STRUCT_LIGHT);
  if (reg.isBed[kind] === 1) {
    const bed = reg.defs[kind] as StructureDef;
    if (bed.sitEdge) out.push(STRUCT_SIT);
    if (bed.rest) out.push(STRUCT_REST);
    out.push(STRUCT_NAME, STRUCT_TRAVEL);
    const def = reg.defs[kind];
    if (companion && def?.type === "structure" && !def.once) out.push(STRUCT_DOG_HOME);
  }
  else if (device) out.push(STRUCT_NAME);
  return out;
}

/**
 * What `cost` holds, as "4 metal ingot, 2 cementing paste", after `lead`. A list wider than `width` keeps the items that
 * fit whole and says how many more there are, so a piece of many ingredients still reads in its row.
 */
function listed(reg: Registry, lead: string, width: number): string {
  const parts: string[] = [];
  for (let k = 0; k < cost.n; k++) {
    const d = reg.defs[cost.item[k]!] as ItemDef;
    parts.push(`${cost.count[k]} ${d.label ?? d.id.slice(d.id.indexOf(":") + 1)}`);
  }
  const all = `${lead} ${parts.join(", ")}`;
  if (textWidth(all, S_LABEL) <= width) return all;
  for (let shown = parts.length - 1; shown > 0; shown--) {
    const line = `${lead} ${parts.slice(0, shown).join(", ")} and ${parts.length - shown} more`;
    if (textWidth(line, S_LABEL) <= width) return line;
  }
  return `${lead} ${parts.length} things`;
}

export class StructMenu extends StructBase {
  override pointer(kind: number, key: number, _x: number, _y: number, _button: number, c: ScreenCtx): boolean {
    return kind === 0 && c.session !== null && this.click(key, c.session);
  }

  text(key: number, value: string): boolean {
    if (key !== KEY_STRUCT_NAME_INPUT) return false;
    this.edit(value);
    return true;
  }

  /** How many pieces would fall with the piece `ref`, into `falls`. Worked out again only when a piece has been set down or has gone. */
  wouldFall(session: ClientSession, reg: Registry, ref: number): number {
    const world = session.world!;
    const structs = world.structs;
    if (this.supportOf !== structs) {
      this.supportOf = structs;
      this.support = new Support(structs, reg, (x, z) => world.hf.heightAt(x, z));
      this.fallsFor[0] = -1;
    }
    if (this.fallsFor[0] !== ref || this.fallsFor[1] !== structs.shapes) {
      [this.fallsFor[0], this.fallsFor[1]] = [ref, structs.shapes];
      this.falling = this.support!.wouldFall(ref, this.falls);
    }
    return this.falling;
  }

  edit(value: string): void {
    this.typed = fitBytes(value, MAX_NAME_BYTES);
  }

  /** `n` indexes the actions listed. Setting a PIN asks for the digits first, and naming a bed for the name. */
  choose(n: number, session: ClientSession): void {
    const action = this.actions[n];
    if (!this.open || this.pad !== 0 || action === undefined) return;
    if (action === STRUCT_UNDO) {
      this.onUndo?.();
      this.open = false;
      return;
    }
    if (action === STRUCT_PIN || action === STRUCT_NAME) {
      this.pad = action;
      this.digits = "";
      this.typed = "";
      return;
    }
    this.send(session, this.ref, action);
    this.open = false;
  }

  /** The fourth digit sends the PIN. */
  private digit(d: string, session: ClientSession): void {
    this.digits += d;
    if (this.digits.length < 4) return;
    this.send(session, this.ref, this.pad, Number(this.digits));
    this.close();
  }

  /** Returns true if the panel used the key. */
  key(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    const session = c.session;
    if (!this.open) return false;
    if (this.pad === STRUCT_NAME) {
      // The field has the keyboard: Enter names the bed, Escape gives up, and every other key is typing.
      if (code !== "Enter" && code !== "NumpadEnter" && code !== "Escape") return false;
      if (down && !repeat && session && code !== "Escape") this.send(session, this.ref, STRUCT_NAME);
      if (down && !repeat) this.close();
      return true;
    }
    const digit = /^(?:Digit|Numpad)(\d)$/.exec(code);
    if (digit) {
      if (!down || repeat || !session) return true;
      if (this.pad !== 0) this.digit(digit[1]!, session);
      else if (code.startsWith("Digit") && digit[1] !== "0") this.choose(Number(digit[1]) - 1, session);
      return true;
    }
    if (code === "Backspace" && this.pad !== 0) {
      if (down) this.digits = this.digits.slice(0, -1);
      return true;
    }
    if (code === "Escape") {
      if (down) this.close();
      return true;
    }
    return false;
  }

  click(key: number, session: ClientSession): boolean {
    if (!this.open) return false;
    if (key === BACK) {
      this.dismiss();
      this.heard("back");
      return true;
    }
    if (key === SAVE && this.naming) { this.send(session,this.ref,STRUCT_NAME); this.close(); return true; }
    if (this.pad !== 0) {
      if (key === KEY_PIN_CLEAR && this.pad === STRUCT_PIN) {
        // NO_PIN removes the piece's PIN.
        this.send(session, this.ref, STRUCT_PIN, NO_PIN);
        this.close();
        return true;
      }
      const d = key - KEY_PIN_BUTTON;
      if (d < 0 || d > 9) return false;
      this.digit(String(d), session);
      return true;
    }
    const n = key - KEY_STRUCT_BUTTON;
    if (n < 0 || n >= this.actions.length) return false;
    this.choose(n, session);
    return true;
  }

  override build(f: UiFrame, c: ScreenCtx): void {
    if (c.session && c.registry) this.draw(f, c.session, c.registry, c.inputDevice === 2, c.focus);
  }

  draw(f: UiFrame, session: ClientSession, reg: Registry, touch = false, focus = 0): void {
    if (!this.open || this.pad !== 0) this.falling = 0;
    if (!this.open) return;
    const t = session.world?.structs.chunks[Math.floor(this.ref / 65536)];
    const slot = this.ref & 0xffff;
    // The piece has gone since the menu opened.
    if (!t || slot >= t.high || t.kind[slot] === 0) {
      this.open = false;
      return;
    }
    const kind = t.kind[slot]!;
    const hp = t.hp[slot]!;
    const max = reg.maxHp[kind]!;
    const start=f.count, compact=f.width*f.unit<590;
    const {x:x0,y:y0,w,u}=panelBox(f,this.pad ? 415 : 530,false,f.height*f.unit<520?12:Math.min(148,f.height*f.unit*.17));
    const pad=16*u,gap=7*u,x=x0+pad,inner=w-2*pad,rowH=44*u;
    const name=structName(reg,kind);
    const profile=this.pad===STRUCT_NAME ? "structure-name" : this.pad === STRUCT_PIN ? "set-pin" : this.pad ? "enter-pin" : "structure";
    const button=(key:number,xx:number,yy:number,ww:number,text:string)=>panelButton(f,key,xx,yy,ww,rowH,text,true,focus===key);
    const header=(key:number,titleKey:number,title:string,category:string) => {
      panelField(f,key,x0,y0,w,76*u,true);
      const nested = this.pad !== 0 && this.pad !== STRUCT_USE;
      const titleWidth = nested ? inner - 68*u : inner;
      panelWords(f,CAPTION,x,y0+7*u,titleWidth,category,"muted");
      panelWords(f,titleKey,x,y0+29*u,titleWidth,title,"title");
      if (nested) button(BACK,x0+w-pad-62*u,y0+10*u,62*u,"Back").label = "Back to structure";
    };
    const finish=(bottom:number)=>{
      finishPanel(f,profile,name,start,bottom,touch);
    };
    if (this.pad) {
      const naming=this.naming,setting=this.pad===STRUCT_PIN;
      header(KEY_PIN_PANEL,KEY_PIN_TITLE,naming?"Structure name":setting?"Set PIN":"Enter PIN",name);
      const y=y0+76*u;
      const bottom=y+(naming?144:setting?211:161)*u;
      panelField(f,BODY,x0,y,w,bottom-y);
      panelWords(f,KEY_PIN_DIGITS,x,y+10*u,inner,naming?"Name visible to your tribe":"●".repeat(this.digits.length)+"_".repeat(4-this.digits.length));
      if(naming){
        const field=f.add(KEY_STRUCT_NAME_INPUT,K_INPUT,x,y+38*u,inner,rowH,S_INPUT);
        field.text=this.typed;field.label="Structure name";field.interactive=field.focus=true;field.panelClass="panel-search";
        button(SAVE,x,y+87*u,inner,"Save name");
      } else {
        const cell=(inner-4*gap)/5;
        for(let d=0;d<10;d++) button(KEY_PIN_BUTTON+d,x+(d%5)*(cell+gap),y+38*u+Math.floor(d/5)*(rowH+gap),cell,String(d));
        if(setting)button(KEY_PIN_CLEAR,x,y+38*u+2*(rowH+gap),inner,"Remove PIN");
      }
      finish(bottom);
      return;
    }
    this.actions = actionsOf(reg, kind, session.hasCompanion && t.owner[slot] === session.tribe.team);
    if (this.undoable) this.actions.push(STRUCT_UNDO);
    // Taking away a piece of the tribe's own: what it holds up is counted, and the app shows those pieces.
    const mine = session.tribe.team !== 0 && t.owner[slot] === session.tribe.team;
    const falling = mine ? this.wouldFall(session, reg, this.ref) : (this.falling = 0);
    const cols=compact?1:2,cell=(inner-(cols-1)*gap)/cols,step=rowH+26*u+gap;
    header(KEY_STRUCT_PANEL,KEY_STRUCT_TITLE,name,"Structure actions");
    const y=y0+76*u,titleH=0,labelH=21*u;
    const contentY=y+16*u;
    const inset=55*u,titleW=inner-inset;
    const headerH=(falling?92:65)*u, bottom=y+headerH+Math.ceil(this.actions.length/cols)*step+10*u;
    panelField(f,BODY,x0,y,w,bottom-y);
    const item=reg.pieceItem[kind]!;
    if(item) f.picture(KEY_STRUCT_ART,x,contentY-4*u,44*u,44*u,S_LABEL,"ui:inspect/"+reg.ids[item]);
    const slots = reg.structSlots[kind]!;
    const id = reg.ids[kind];
    const state = id === "core:phase_wall_open_tek" ? " · Open" : id === "core:phase_wall_tek" ? " · Closed"
      : reg.lights[kind] !== 0 && !reg.stationGrid[kind] ? reg.burning[kind] === 1 ? " · On" : " · Off" : slots > 0 ? ` · ${slots} slots` : "";
    const health = `Health ${Math.ceil(hp)} of ${max}${state}`;
    f.text(KEY_STRUCT_HEALTH, x + inset, contentY + titleH, titleW, S_LABEL, fitText(health, titleW, S_LABEL));
    const bar = f.add(KEY_STRUCT_BAR, K_BAR, x + inset, contentY + titleH + labelH + 3, titleW, 3, hp < max ? S_HEALTH : S_STAMINA);
    bar.value = max > 0 ? hp / max : 0;
    if (falling > 0) f.text(KEY_STRUCT_FALLS, x, contentY + titleH + labelH + 11, inner, S_MENU_WARN, `${falling === FALL_MOST ? `${falling} or more` : falling} ${falling === 1 ? "piece" : "pieces"} would fall with it`);
    const generator = reg.ids[reg.stationBase[kind]!] === "core:tek_generator";
    const said: Record<number, [string, string]> = {
      [STRUCT_PICKUP]: ["Take it back", hp < max ? "not while it is damaged" : ""],
      [STRUCT_REPAIR]: ["Mend it", repairCostOf(reg, kind, hp) ? listed(reg, "costs", cell - 8) : "it is whole"],
      [STRUCT_DEMOLISH]: ["Take it down", refundOf(reg, kind) && cost.n > 0 ? listed(reg, "gives", cell - 8) : "gives nothing back"],
      [STRUCT_TEK_DOOR]: ["Set to door mode", "joined door panels open for your tribe"],
      [STRUCT_TEK_SOLID]: ["Set to solid wall", "this panel stays closed"],
      [STRUCT_LOCK]: ["Lock it", "for your tribe alone"],
      [STRUCT_UNLOCK]: ["Unlock it", "for anyone"],
      [STRUCT_PIN]: ["Give it a PIN", "four digits let others in"],
      [STRUCT_LIGHT]: generator
        ? reg.burning[kind] ? ["Turn off", "loses the current Element"] : ["Turn on", "load Element in inventory"]
        : reg.burning[kind] === 1 ? ["Put it out", "what is half cooked starts again"] : ["Light it", "it burns what fuel lies on it"],
      [STRUCT_NAME]: ["Name it", "as its tribe sees it on the map"],
      [STRUCT_SIT]: reg.seat[kind] != null ? ["Sit", "close it or move to get up"] : ["Sit on edge", "move to get up"],
      [STRUCT_REST]: ["Lie down", "move to get up"],
      [STRUCT_DOG_HOME]: ["Set dog’s home", "your companion brings recovered gear here"],
      [STRUCT_TRAVEL]: ["Travel from it", "to another of your tribe's beds"],
      [STRUCT_UNDO]: ["Undo your last piece", ""],
      [STRUCT_DEVICE]: [reg.device[kind]?.use ?? "Use it", ""],
    };
    this.actions.forEach((action, i) => {
      const [label, detail] = said[action]!;
      const bx = x + i % cols * (cell + gap), by = y + headerH + Math.floor(i / cols) * step;
      const b = button(KEY_STRUCT_BUTTON + i, bx, by, cell, `${i + 1}  ${label}`);
      if (focus !== b.key && (action === STRUCT_TEK_DOOR || action === STRUCT_TEK_SOLID)) b.tint = 0x244c62;
      if (detail) {
        b.label += `. ${detail}`;
        f.text(KEY_STRUCT_DETAIL + i, bx + 4, by + rowH + 2, cell - 8, S_LABEL, fitText(detail, cell - 8, S_LABEL)).alpha = .8;
      }
    });
    finish(bottom);
  }
}
