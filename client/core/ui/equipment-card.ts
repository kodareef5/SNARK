// The inspected slot stays tied to its server item through detail, assignment and confirmation.
import { BOX_SELF, CMD_CRAFT_BLUEPRINT, CMD_DETACH, CMD_MOVE, CMD_REPAIR, CMD_SELECT, CMD_UNLOAD, RESULT_OK } from "../../../shared/net/protocol.ts";
import { blueprintCost, FLAG_BLUEPRINT, HOTBAR_SLOTS, QUALITY_MUL, type Inventory } from "../../../shared/sim/items.ts";
import { holds } from "../../../shared/sim/alike.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { stationsMaking } from "../../../shared/content/kinds/stations.ts";
import type { ClientSession } from "../session.ts";
import { K_BUTTON, K_HOLD, K_PANEL, fitText, type UiFrame } from "./nodes.ts";
import { itemMount } from "./item-mount.ts";
import { glyph } from "./dock-visual.ts";
import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
import { S_HUD_HIT, S_ICE, S_LABEL, S_TITLE } from "./style.ts";
import { RAIL_BAND } from "./rail-band.ts";
import { armorText, pieceArmor, qualityWord } from "./stat-sheet.ts";

export const CARD = 17900;
const CRAFT = CARD + 12, REPAIR = CARD + 13, UNLOAD = CARD + 14, DETACH = CARD + 15;
const GRIP = CARD + 1, BACK = CARD + 2, ASSIGN = CARD + 3, TARGET = CARD + 20;
function label(reg: Registry, id: number): string {
  const def = reg.defs[id];
  const name = (def && "label" in def ? def.label : undefined) ?? reg.ids[id]?.split(":").pop()?.replaceAll("_", " ") ?? "";
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function portrait(f: UiFrame, key: number, x: number, y: number, size: number, id: string) {
  return f.picture(key, x, y, size, size, S_LABEL, "ui:inspect/" + id)
    ?? f.picture(key, x, y, size, size, S_LABEL, id);
}

export class EquipmentCard {
  depth = 0;
  private source = -1;
  private item = 0;
  private finger = -1;
  private fromY = 0;
  private sequence = 0;
  private destination = -1;
  private failed = false;

  reset(): void {
    this.depth = this.sequence = this.item = 0;
    this.source = this.finger = this.destination = -1;
    this.failed = false;
  }

  back(): boolean {
    if (!this.depth) return false;
    if (this.depth === 1) this.reset();
    else { this.depth--; this.sequence = 0; this.failed = false; }
    return true;
  }

  private deeper(inv: Inventory, slot: number): void {
    if (this.depth === 0 && (inv.item[slot] ?? 0) !== 0) {
      this.source = slot;
      this.item = inv.item[slot]!;
      this.depth = 1;
    } else if (this.depth === 1 && inv.hotbar >= 0) this.depth = 2;
  }

  input(kind: number, key: number, y: number, finger: number, slot: number, s: ClientSession): boolean {
    const inv = s.inventory;
    if (!inv || key < CARD || key >= CARD + 100) return false;
    if (key === GRIP) {
      if (kind === 0 && this.finger === -1) { this.finger = finger; this.fromY = y; }
      if (finger === this.finger && (kind === 1 || kind === 3)) {
        this.finger = -1;
        if (kind === 1) {
          if (y - this.fromY > 24) this.back();
          else if (this.depth < 2) this.deeper(inv, slot);
        }
      }
      return true;
    }
    if (kind !== 0) return true;
    if (this.depth === 1 && [CRAFT, REPAIR, UNLOAD, DETACH].includes(key)) {
      if (inv.item[this.source] !== this.item) { this.reset(); return true; }
      if (key === CRAFT) {
        if (inv.flags[this.source]! & FLAG_BLUEPRINT) s.command(CMD_CRAFT_BLUEPRINT, w => { w.bits(BOX_SELF, 1); w.varint(this.source); w.u8(1); });
      } else s.command(key === REPAIR ? CMD_REPAIR : key === UNLOAD ? CMD_UNLOAD : CMD_DETACH, w => w.varint(this.source));
      return true;
    }
    if (key === BACK) this.back();
    else if (key === CARD || key === ASSIGN) this.deeper(inv, slot);
    else if (this.depth === 2 && !this.sequence && key >= TARGET && key < TARGET + 3 * HOTBAR_SLOTS && (key - TARGET) % 3 === 0) {
      const hotkey = (key - TARGET) / 3, dest = inv.hotbar + hotkey;
      if (inv.hotbar < 0 || inv.item[this.source] !== this.item) { this.reset(); return true; }
      if (this.source === dest) { s.command(CMD_SELECT, w => w.u8(hotkey)); this.reset(); return true; }
      this.destination = hotkey;
      this.sequence = s.command(CMD_MOVE, w => {
        w.bits(BOX_SELF, 1); w.varint(this.source); w.bits(BOX_SELF, 1); w.varint(dest); w.u16(0); w.u16(this.item);
      });
      this.failed = !this.sequence;
    }
    return true;
  }

  answer(seq: number, code: number, s: ClientSession | null): boolean {
    if (!this.sequence || seq !== this.sequence) return false;
    this.sequence = 0;
    if (code !== RESULT_OK || !s) { this.failed = true; return false; }
    s.command(CMD_SELECT, w => w.u8(this.destination));
    this.reset();
    return true;
  }

  validate(inv: Inventory): void {
    if (this.depth && !this.sequence && inv.item[this.source] !== this.item) this.reset();
  }

  preview(f: UiFrame, x: number, y: number, w: number, h: number, inv: Inventory, reg: Registry, slot: number): void {
    const size = Math.min(w - 24, h - 68), cx = x + (w - size) / 2, cy = y + (h - size - 18) / 2;
    const id = inv.item[slot]!, name = label(reg, id);
    itemMount(f, CARD + 55, cx, cy, size);
    portrait(f, CARD + 56, cx + 10, cy + 10, size - 20, reg.ids[id]!);
    f.text(CARD + 57, x + 17, cy + size + 6, w - 27, S_TITLE, fitText(name, w - 27, S_TITLE));
    const inspect = f.add(CARD, K_BUTTON, x, y, w, h, S_HUD_HIT);
    inspect.label = "Inspect " + name; inspect.interactive = true;
    const rule = f.add(CARD + 58, K_PANEL, x + w - 1, y + 18, 1, h - 36, S_ICE);
    rule.alpha = .38;
  }

  entry(f: UiFrame, x: number, y: number, w: number, touch: boolean): void {
    const inspect = f.add(CARD, K_BUTTON, x + w - 78, y + 5, 70, 28, S_HUD_HIT);
    inspect.text = "Inspect"; inspect.label = "Inspect item"; inspect.interactive = true;
    if (touch) this.grip(f, x, y, w);
  }

  grip(f: UiFrame, x: number, y: number, width: number): void {
    const g = f.add(GRIP, K_HOLD, x + width / 2 - 36, y, 72, 27, S_HUD_HIT);
    g.label = "Swipe up to inspect, down to return"; g.interactive = true;
    f.add(CARD + 4, K_PANEL, x + width / 2 - 17, y + 5, 34, 2, S_ICE).alpha = .72;
  }

  draw(f: UiFrame, inv: Inventory, reg: Registry, touch: boolean): void {
    const name = label(reg, this.item), slot = this.source;
    const bp = (inv.flags[slot]! & FLAG_BLUEPRINT) !== 0;
    const hotkeys = this.depth === 2, kind = hotkeys ? "hotkey" : bp ? "blueprint" : "item";
    const start = f.count, compact = f.width*f.unit < 580;
    const top = Math.max(RAIL_BAND + 8, f.height*f.unit < 540 ? 12 : compact ? 60 : Math.min(165,f.height*f.unit*.18));
    const {x,y,w,u} = panelBox(f,508,false,top);
    const pad=17*u, left=x+pad, inner=w-2*pad, right=left+inner;
    panelField(f,CARD+61,x,y,w,76*u,true);
    const body=panelField(f,CARD+62,x,y+76*u,w,1);
    panelWords(f,CARD+63,left,y+7*u,inner-48*u,hotkeys ? "Survivor hotbar" : bp ? "Crafting blueprint" : "Item inspection","muted");
    panelWords(f,CARD+5,left,y+29*u,inner-44*u,hotkeys ? "Assign hotkey" : name,"title");
    const back=panelButton(f,BACK,right-43*u,y+12*u,44*u,44*u,"‹");
    back.label="Back to "+(hotkeys?"item":"inventory");back.panelClass="panel-back";
    glyph(f,CARD+60,back,"back","‹",.58);
    let cy=y+92*u, key=CARD+72;
    if (!hotkeys) {
      const size = Math.min(inner*.44,144*u), tx=left+size+10*u, tw=right-tx;
      portrait(f,CARD+7,left,cy,size,reg.ids[this.item]!);
      const qty=inv.count[slot]!, uses=reg.uses[this.item]!, quality=inv.quality[slot]!;
      const most=Math.round(uses*(QUALITY_MUL[quality] ?? 1));
      panelWords(f,CARD+8,tx,cy+5*u,tw,qualityWord(quality),"muted");
      panelWords(f,CARD+9,tx,cy+32*u,tw,uses && !bp ? inv.dur[slot]+" / "+most : "×"+qty,"title");
      panelWords(f,CARD+10,tx,cy+76*u,tw,(reg.weight[this.item]!*qty).toFixed(1)+" kg");
      panelWords(f,CARD+64,tx,cy+101*u,tw,uses && !bp ? "Condition" : "Stack weight","muted");
      cy+=Math.max(size,125*u)+10*u;
      const line=(title:string,value:string) => {
        panelWords(f,key++,left,cy,inner*.47,title,"muted");
        panelWords(f,key++,left+inner*.48,cy,inner*.52,value);
        cy+=29*u;
      };
      // A piece's armour stands with its condition, above the buttons.
      const armor=bp ? 0 : pieceArmor(reg,this.item,quality);
      if(armor>0) line(reg.saddleArmor[this.item] ? "Saddle armour" : "Armour",armorText(armor));
      if(inv.hotbar>=0){panelButton(f,ASSIGN,left,cy,inner,44*u,"Assign hotkey");cy+=49*u;}
      if(bp){
        const station=reg.craftAt[this.item]!;
        line("Crafting location",station ? stationsMaking(reg,this.item).map((k) => label(reg,k)).join(" or ") : "Survivor pack");
        const needs=reg.recipeOf[this.item] || [];
        let possible=!!needs.length && !station;
        for(let i=0;i+1<needs.length;i+=2){
          const id=needs[i]!, cost=blueprintCost(needs[i+1]!,quality), stock=holds(reg,inv,id);
          line(label(reg,id),cost+" needed · "+stock+" carried");
          possible &&= stock>=cost;
        }
        panelButton(f,CRAFT,left,cy,inner,44*u,"Craft one",possible);cy+=49*u;
      } else {
        if(inv.ammo[slot]) line("Ammunition",inv.loaded[slot]+" "+label(reg,inv.ammo[slot]!));
        if(inv.attach[slot]) line("Attachment",label(reg,inv.attach[slot]!));
        if(uses && inv.dur[slot]!<most) {panelButton(f,REPAIR,left,cy,inner,44*u,"Repair");cy+=49*u;}
        if(inv.loaded[slot]) {panelButton(f,UNLOAD,left,cy,inner,44*u,"Unload");cy+=49*u;}
        if(inv.attach[slot]) {panelButton(f,DETACH,left,cy,inner,44*u,"Remove attachment");cy+=49*u;}
      }
    } else {
      panelWords(f,CARD+11,left,cy,inner,this.failed ? "Slot changed. Choose again." : this.sequence ? "Assigning…" : name);
      cy+=29*u;
      const cols=compact ? 2 : 5, gap=5*u, cell=(inner-(cols-1)*gap)/cols, hh=79*u;
      for(let i=0;i<HOTBAR_SLOTS;i++){
        const key=TARGET+3*i, bx=left+i%cols*(cell+gap), by=cy+Math.floor(i/cols)*(hh+gap);
        const id=inv.item[inv.hotbar+i]!, number=String((i+1)%10);
        const b=panelButton(f,key,bx,by,cell,hh,"",!this.sequence);
        b.panelClass="panel-slot";b.label="Assign to "+number+(id?" · "+label(reg,id):" · empty");
        if(id) portrait(f,key+1,bx+(cell-48*u)/2,by+7*u,48*u,reg.ids[id]!);
        panelWords(f,key+2,bx+6*u,by+hh-23*u,cell-12*u,number+" · "+(id ? label(reg,id) : "Empty"),"muted");
      }
      cy+=Math.ceil(HOTBAR_SLOTS/cols)*(hh+gap);
    }
    const bottom=cy+15*u;body.h=bottom-body.y;
    finishPanel(f,kind,hotkeys?"Assign hotkey":name,start,bottom,touch);
  }
}
