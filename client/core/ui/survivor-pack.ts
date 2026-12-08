import type { Registry } from "../../../shared/content/registry.ts";
import { BOX_SELF, CMD_MOVE } from "../../../shared/net/protocol.ts";
import { FLAG_BLUEPRINT, HOTBAR_SLOTS, QUALITY_MUL } from "../../../shared/sim/items.ts";
import { useLabel } from "../hand.ts";
import type { ClientSession } from "../session.ts";
import { ON_MAIN, type DropMap } from "./drop-map.ts";
import { CARD } from "./equipment-card.ts";
import { badge } from "./field-tray.ts";
import { RAIL_BAND } from "./rail-band.ts";
import { KEY_INV_ACTION, KEY_INV_HALF, KEY_INV_INFO, KEY_INV_SLOT, KEY_INV_TITLE, KEY_INV_USE } from "./inventory.ts";
import { itemLabel, kilograms } from "./item-words.ts";
import { fitText, K_BUTTON, K_INPUT, K_PANEL, type UiFrame } from "./nodes.ts";
import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
import { S_INPUT, S_LABEL, S_SLOT, S_SWATCH, S_TITLE } from "./style.ts";

export const PACK_KEYS = 10000000;
export const PACK_BAG = PACK_KEYS, PACK_BELT = PACK_KEYS+1, PACK_EQUIP = PACK_KEYS+2;
export const PACK_SEARCH = PACK_KEYS+3, PACK_TRANSFER = PACK_KEYS+4;
/** With a box open beside the pack: the chosen stack into the box. */
export const PACK_STORE = PACK_KEYS+5;
/** A dragged stack's picture under the pointer, and the inspector buttons' key badges from PACK_BADGE. */
export const PACK_GHOST = PACK_KEYS+3100, PACK_BADGE = PACK_KEYS+2000;
export const PACK_ARRANGE = PACK_KEYS+16;
/** Each slot's stack weight on its tile, by slot, in the second half of the pack's keys (inventory.ts bands). */
export const PACK_WEIGHT = PACK_KEYS+1600;
const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export class SurvivorPack {
  tab = PACK_BAG;
  filter = "";
  editing = false;
  arranging = false;
  selected = -1;
  private identity = 0;

  reset(): void {
    this.tab = PACK_BAG;
    this.filter = "";
    this.editing = this.arranging = false;
    this.selected = -1;
    this.identity = 0;
  }

  pick(slot: number, s: ClientSession): void {
    this.selected = slot;
    this.identity = s.inventory?.item[slot] ?? 0;
  }

  valid(s: ClientSession): boolean {
    return this.identity !== 0 && s.inventory?.item[this.selected] === this.identity;
  }

  move(s: ClientSession, split: boolean): void {
    const inv = s.inventory;
    if (!inv || !this.valid(s)) return;
    const toBelt = !split && this.tab === PACK_BAG;
    const from = toBelt ? inv.hotbar : 0, end = toBelt ? inv.hotbar + HOTBAR_SLOTS : inv.bag;
    if (from < 0 || (split && inv.count[this.selected]! < 2)) return;
    for (let to = from; to < end; to++) {
      if (inv.item[to]) continue;
      s.command(CMD_MOVE, w => {
        w.bits(BOX_SELF, 1); w.varint(this.selected); w.bits(BOX_SELF, 1); w.varint(to);
        w.u16(split ? Math.floor(inv.count[this.selected]! / 2) : 0); w.u16(this.identity);
      });
      return;
    }
  }

  /**
   * `width` is the panel's in CSS pixels. `store` is -1 with no box open beside the pack, else whether the chosen stack
   * may go into it. `keys` shows each inspector button's key. The cards and the panel go into `map` for a drag.
   */
  draw(f: UiFrame, s: ClientSession, reg: Registry, touch: boolean, map: DropMap | null = null, width = 652, store = -1, keys = false): void {
    const inv = s.inventory!;
    const start = f.count;
    const compact = f.width*f.unit < 650;
    const {x,y,w,u} = panelBox(f,width,false, Math.max(RAIL_BAND + 8, f.height*f.unit < 560 ? 12 : compact ? 62 : Math.min(150, f.height*f.unit*.16)));
    const belt = this.tab === PACK_BELT;
    const from = belt ? inv.hotbar : 0, end = belt ? from+HOTBAR_SLOTS : inv.bag;
    const slots: number[] = [];
    const term = this.filter.toLowerCase().trim();
    for (let i = Math.max(0,from); i < end; i++) {
      const item = inv.item[i]!;
      if (this.arranging || (item && (!term || itemLabel(reg,item).toLowerCase().includes(term)))) slots.push(i);
    }
    if (!slots.includes(this.selected) || !this.valid(s)) this.pick(slots[0] ?? -1,s);
    const item = this.identity;
    const header = 118*u, pad = 14*u, gap = 5*u, cols = 3;
    const gridW = compact ? w-pad*2 : w*.63-pad;
    const cellW = (gridW-gap*(cols-1))/cols, cellH = 99*u;
    const gy = y+header+pad;
    const selectedRow = Math.floor(slots.indexOf(this.selected)/cols);
    const inspectorH = compact ? 180*u : 339*u;
    const contentH = Math.max((compact && item ? inspectorH+gap : 0) + Math.max(1,Math.ceil(slots.length/cols))*(cellH+gap),compact ? 0 : inspectorH);
    const bottom = gy+contentH+pad;
    panelField(f,PACK_KEYS+6,x,y,w,header,true);
    panelField(f,PACK_KEYS+7,x,y+header,w,bottom-y-header);
    panelWords(f,PACK_KEYS+8,x+pad,y+3*u,w*.54,this.arranging ? "CHOOSE A DESTINATION SLOT" : "PERSONAL INVENTORY","muted");
    panelWords(f,KEY_INV_TITLE,x+pad,y+27*u,w*.57-pad,"Survivor pack","title");
    const load = s.carryWeight, over = !!load && load[1] > 0 && load[0] >= load[1];
    const weight = load ? kilograms(load[0])+" / "+kilograms(load[1])+" kg" : kilograms(inv.weight(reg))+" kg";
    panelWords(f,PACK_KEYS+9,x+w*.59,y+9*u,w*.41-pad,over ? "Overweight" : "Carry weight","muted");
    const carried = panelWords(f,PACK_KEYS+10,x+w*.59,y+32*u,w*.41-pad,weight);
    if (over) carried.panelClass += " panel-warn";
    const tabY = y+68*u, tabW = Math.min((w-2*pad)*.18,84*u);
    panelButton(f,PACK_BAG,x+pad,tabY,tabW,44*u,"Bag",true,!belt);
    panelButton(f,PACK_BELT,x+pad+tabW,tabY,tabW,44*u,"Hotbar",inv.hotbar>=0,belt);
    panelButton(f,PACK_EQUIP,x+pad+tabW*2,tabY,tabW*1.12,44*u,"Gear",store<0);
    const searchX = x+pad+tabW*3.12+gap;
    const search = f.add(PACK_SEARCH,K_INPUT,searchX,tabY,x+w-pad-searchX,44*u,S_INPUT);
    search.panelClass="panel-search"; search.label="Find an item"; search.text=this.filter; search.interactive=true;
    slots.forEach((slot,i)=>{
      const id=inv.item[slot]!, name=id ? titleCase(itemLabel(reg,id)) : "Empty slot", row=Math.floor(i/cols);
      const cx=x+pad+(i%cols)*(cellW+gap), cy=gy+row*(cellH+gap)+(compact && row>selectedRow ? inspectorH+gap : 0);
      const key=KEY_INV_SLOT+slot*3;
      const tile=f.add(key,K_BUTTON,cx,cy,cellW,cellH,S_SLOT);
      tile.panelClass=slot===this.selected ? "panel-slot panel-selected" : "panel-slot";
      tile.label=name+" ×"+inv.count[slot];tile.interactive=true;
      // A mouse drags a card; a finger keeps the column's scroll.
      tile.grab=!touch && !this.arranging;
      map?.card(BOX_SELF,slot,cx,cy,cellW,cellH,ON_MAIN);
      if (!id) {
        tile.label = "Move to slot "+(slot+1);
        tile.text = "Slot "+(slot+1);
        return;
      }
      const size=Math.min(cellW-16*u,cellH-28*u);
      const px = cx+(cellW-size)/2, py=cy+5*u;
      if (!f.picture(key+1,px,py,size,size,S_LABEL,"ui:inspect/"+reg.ids[id]) && !f.picture(key+1,px,py,size,size,S_LABEL,reg.ids[id]!)) {
        const fallback = f.add(key+1,K_PANEL,px,py,size,size,S_SWATCH);
        fallback.text = itemLabel(reg,id).slice(0,4);
      }
      const badge = inv.flags[slot]!&FLAG_BLUEPRINT ? "BP" : "×"+inv.count[slot];
      panelWords(f,key+2,cx+cellW-39*u,cy+2*u,37*u,badge,"muted");
      // The stack's weight closes its name's line.
      const kg = kilograms(reg.weight[id]!*inv.count[slot]!)+" kg", kgW = (kg.length*7.5+4)*u;
      panelWords(f,PACK_WEIGHT+slot,cx+cellW-6*u-kgW,cy+cellH-24*u,kgW,kg,"muted");
      panelWords(f,PACK_KEYS+80+slot,cx+6*u,cy+cellH-24*u,cellW-16*u-kgW,fitText(name,cellW-16*u-kgW,S_LABEL));
    });
    if (!slots.length) panelWords(f,PACK_KEYS+11,x+pad,gy+10*u,gridW,term ? "No matching items" : belt ? "Hotbar empty" : "Bag empty");
    if (item) {
      const colX = compact ? x+pad : x+gridW+pad*2, colW=compact ? w-2*pad : x+w-pad-colX;
      const top=compact ? gy+(selectedRow+1)*(cellH+gap) : gy;
      const size=compact ? 65*u : Math.min(128*u,colW*.75);
      f.picture(PACK_KEYS+12,compact ? colX : colX+(colW-size)/2,top,size,size,S_LABEL,"ui:inspect/"+reg.ids[item]);
      const tx=compact ? colX+size+8*u : colX;
      const ty=compact ? top : top+size+6*u;
      panelWords(f,PACK_KEYS+13,tx,ty,colW-(tx-colX),"SELECTED ITEM","muted");
      panelWords(f,PACK_KEYS+14,tx,ty+22*u,colW-(tx-colX),fitText(titleCase(itemLabel(reg,item)),colW-(tx-colX),S_TITLE),"title");
      const qty=inv.count[this.selected]!, uses=reg.uses[item]!, kg=(reg.weight[item]!*qty).toFixed(1)+" kg";
      const info=uses ? kg+"  ·  "+inv.dur[this.selected]+" / "+Math.round(uses*(QUALITY_MUL[inv.quality[this.selected]!]??1)) : kg+"  ·  "+qty+" in stack";
      panelWords(f,KEY_INV_INFO,tx,ty+57*u,colW-(tx-colX),info);
      const ay=ty+82*u, bw=(colW-2*gap)/3, bh=44*u;
      const toBelt = belt ? inv.free()>=0 : inv.hotbar>=0 && inv.item.subarray(inv.hotbar,inv.hotbar+HOTBAR_SLOTS).includes(0);
      // With a box beside, Store takes the first place and drags do what Move did.
      const row: [number, string, boolean, string][] = store >= 0
        ? [[PACK_STORE,"Store",store>0,"T"],[PACK_TRANSFER,belt?"To bag":"Hotbar",toBelt,""],[CARD,"Inspect",true,""]]
        : [[PACK_TRANSFER,belt?"To bag":"Hotbar",toBelt,"T"],[CARD,"Inspect",true,""],[PACK_ARRANGE,this.arranging?"Cancel":"Move",true,""]];
      row.push([KEY_INV_USE,useLabel(reg,inv,this.selected),true,"E"],[KEY_INV_HALF,"Split",qty>1 && inv.free()>=0,""],[KEY_INV_ACTION,"Drop",true,"Q"]);
      row.forEach(([key,word,enabled,hint],i)=>{
        const bx=colX+(i%3)*(bw+gap), by=ay+Math.floor(i/3)*(bh+gap);
        panelButton(f,key,bx,by,bw,bh,word,enabled,key===PACK_ARRANGE && this.arranging);
        if (keys && hint) badge(f,PACK_BADGE+i,bx+bw-3*u,by+3*u,hint);
      });
    }
    map?.panel(BOX_SELF,x,y,w,bottom-y,ON_MAIN);
    finishPanel(f,"bag","Survivor pack",start,bottom,touch);
  }
}
