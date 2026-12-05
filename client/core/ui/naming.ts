// The name prompt drawn: what the server says is now this survivor's, a field for its name, and Save and Keep. Its state
// and keys are tame.ts's NamePrompt.

import type { Registry } from "../../../shared/content/registry.ts";
import type { ClientSession } from "../session.ts";
import { K_INPUT, type UiFrame } from "./nodes.ts";
import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
import type { ScreenCtx } from "./screen.ts";
import { S_INPUT } from "./style.ts";
import { KEY_NAME_HINT, KEY_NAME_INPUT, KEY_NAME_PANEL, KEY_NAME_TITLE, NAME_SAVE, NAME_SKIP, NamePrompt } from "./tame.ts";

/** The `te` the server sends for a creature claimed as young and not tamed. Matches CLAIMED in server/breeding.ts. */
const CLAIMED = 255;

export class NamePanel extends NamePrompt {
  override build(f: UiFrame, c: ScreenCtx): void {
    if (c.session && c.registry) this.draw(f, c.session, c.registry);
  }

  draw(f: UiFrame, session: ClientSession, reg: Registry): void {
    const which = session.tamed[0];
    if (!this.open || !which) {
      this.open = false;
      return;
    }
    const id = reg.ids[which.kind] ?? "";
    const what = id.slice(id.indexOf(":") + 1);
    const start=f.count;
    const {x,y,w,u}=panelBox(f,470,false,44);
    const pad=16*u, inner=w-2*pad;
    const young=which.te===CLAIMED;
    panelField(f,KEY_NAME_PANEL,x,y,w,84*u,true);
    panelWords(f,KEY_NAME_HINT,x+pad,y+8*u,inner,young?"CLAIMED CREATURE":"TAMED CREATURE","muted");
    const title = young ? `Yours: a young ${what}, level ${which.level}` : `Tamed: a ${what}, level ${which.level}`;
    panelWords(f,KEY_NAME_TITLE,x+pad,y+35*u,inner,title,"title").panelClass += " creature-name-title";
    const body=panelField(f,NAME_SKIP+1,x,y+84*u,w,143*u);
    panelWords(f,KEY_NAME_HINT+10,x+pad,body.y+9*u,inner,young?"Hungry":"Taming effectiveness  "+which.te+"%","muted");
    const field=f.add(KEY_NAME_INPUT,K_INPUT,x+pad,body.y+38*u,inner,44*u,S_INPUT);
    field.label="Creature name";
    field.panelClass="panel-search";
    const width=(inner-6*u)/2;
    panelButton(f,NAME_SAVE,x+pad,body.y+88*u,width,44*u,"Save name",Boolean(this.typed.trim()));
    panelButton(f,NAME_SKIP,x+pad+width+6*u,body.y+88*u,width,44*u,"Keep current name");
    finishPanel(f,"creature-name","Name creature",start,body.y+body.h,false);
    field.text = this.typed;
    field.interactive = true;
    field.focus = true;
  }
}
