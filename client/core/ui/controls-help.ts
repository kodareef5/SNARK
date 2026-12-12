// Diagrams explain the real defaults. Context changes highlighted actions, never the binding itself.
import { K_PANEL, fitText, wrapText, type UiFrame } from "./nodes.ts";
import { finishPanel, panelBox, panelField } from "./panel-layout.ts";
import { KEY_CONTROLS_DEVICE, KEY_CONTROL_GLYPHS, KEY_CONTROL_GROUP, KEY_MENU_BACK, smallButton } from "./menu.ts";
import { CONTROL_GROUPS } from "./controls-guide.ts";
import { keyboard } from "./keyboard.ts";
import { controller } from "./controller.ts";
import { S_CONTROL_TITLE, S_ICE, S_MENU_HEADING, S_MENU_NOTE } from "./style.ts";

export const KEY_CONTROL_DETAIL=5800;
const lines:string[]=[];

/** The touch page: what each zone and button does, in words. */
const TOUCH: readonly (readonly [string, string])[] = [
  ["Movement pad", "Push to move. Reach the rim to sprint. Settings › Input lets the pad follow your thumb."],
  ["Right side", "Tap to use your held item. Drag to look while moving with your other thumb."],
  ["Bottom dock", "Slide along the items. Lift on a slot to equip it. Slide away to cancel."],
  ["Left wheel", "Turn the wheel and lift to open a menu. Tap outside the menu to go back."],
  ["Sir. EE", "Open the drone on the left wheel. Choose Work to gather, craft or build. Move or tap Stop to pause. Resume continues the job."],
  ["Right rim", "Tap it to jump. Pull it in for the other actions; the one you choose becomes what a tap does. Slide up or down on the rim to turn to another move."],
  ["Play controls", "In the right fan, open Field kit, then Play controls for a full set of buttons: held attack, aim and stance."],
  ["World prompt", "Tap to ride, open or exit. Hold on a structure for its actions."],
  ["Corner chart", "Tap to expand. Choose Tools to pan, zoom or save a private pin."],
];
/** The control diagrams and the touch guide share a header and scroll with the whole card. */
export function buildControls(f:UiFrame,device:number,focus:number,group=0,glyphs=0,touch=false):void {
  const start = f.count;
  const {x,y,w} = panelBox(f, 944, false, f.height*f.unit < 540 ? 12 : 48);
  const inner=w-48,compact=inner<600;
  const h=device===2 ? 130 + TOUCH.length*(compact?84:56) : 556;
  panelField(f,KEY_CONTROL_DETAIL+6,x,y,w,104,true);
  panelField(f,KEY_CONTROL_DETAIL+7,x,y+104,w,h-104);
  f.text(KEY_CONTROL_DETAIL,x+24,y+20,w-140,S_MENU_HEADING,"Controls");
  smallButton(f,KEY_MENU_BACK,x+w-80,y+16,56,36,"Back","Back",focus===KEY_MENU_BACK);
  {
    smallButton(f,KEY_CONTROLS_DEVICE,x+24,y+64,Math.min(100,inner/3-4),32,"Keyboard","Keyboard and mouse",device===0);
    smallButton(f,KEY_CONTROLS_DEVICE+1,x+24+(inner/3),y+64,Math.min(100,inner/3-4),32,"Controller","Controller",device===1);
  }
  smallButton(f,KEY_CONTROLS_DEVICE+2,x+24+(inner/3)*2,y+64,Math.min(100,inner/3-4),32,"Touch","Touch",device===2);
  if(device===2) {
    // A line to a row where the panel is wide, or the words under their title where it is narrow.
    const top=y+112,pitch=compact?84:56;
    TOUCH.forEach(([title,detail],i)=>{
      const ry=top+i*pitch;
      f.text(KEY_CONTROL_DETAIL+10+i*4,x+24,ry,compact?inner:170,compact?S_MENU_NOTE:S_CONTROL_TITLE,fitText(title,compact?inner:170,compact?S_MENU_NOTE:S_CONTROL_TITLE));
      if(!compact) { f.text(KEY_CONTROL_DETAIL+11+i*4,x+204,ry+3,inner-180,S_MENU_NOTE,fitText(detail,inner-180,S_MENU_NOTE)); return; }
      lines.length=0;
      wrapText(detail,inner-12,S_MENU_NOTE,lines);
      for(let k=0;k<lines.length && k<3;k++)f.text(KEY_CONTROL_DETAIL+11+i*4+k,x+36,ry+19+k*18,inner-12,S_MENU_NOTE,fitText(lines[k]!,inner-12,S_MENU_NOTE)).alpha=.8;
    });
    finishPanel(f,"touch-help","Touch controls",start,y+h,touch);
    return;
  }
  if(device===1)smallButton(f,KEY_CONTROL_GLYPHS,x+w-162,y+16,72,36,glyphs?(compact?"PS":"PlayStation"):"Xbox","Switch Xbox / PlayStation symbols",true);
  // Where the tabs would be too narrow for their names they stand in two rows, and the picture below moves down.
  const rows=inner/CONTROL_GROUPS.length<62?2:1,across=Math.ceil(CONTROL_GROUPS.length/rows),tw=inner/across,below=y+166+(rows-1)*34;
  CONTROL_GROUPS.forEach((label,i)=>smallButton(f,KEY_CONTROL_GROUP+i,x+24+(i%across)*tw,y+108+Math.floor(i/across)*34,tw-4,30,label,`${label} controls`,group===i));
  const selection=device===0?keyboard(f,x+24,below,inner,group,focus):controller(f,x+24,below,inner,group,glyphs,focus);
  f.add(KEY_CONTROL_DETAIL+1,K_PANEL,x+24,y+430,inner,1,S_ICE).alpha=.25;
  f.text(KEY_CONTROL_DETAIL+2,x+24,y+447,inner,S_CONTROL_TITLE,fitText(`${selection.label}  /  ${selection.binding.title}`,inner,S_CONTROL_TITLE));
  lines.length=0;
  wrapText(selection.binding.detail,inner,S_MENU_NOTE,lines);
  lines.slice(0,2).forEach((line,i)=>f.text(KEY_CONTROL_DETAIL+3+i,x+24,y+478+i*19,inner,S_MENU_NOTE,line));
  const footer = f.text(KEY_CONTROL_DETAIL+5,x+24,y+h-28,inner,S_MENU_NOTE,compact?"Select a control for details.":"Select a control for details.  ·  Highlighted controls belong to this context.");
  footer.panelClass="panel-muted";
  finishPanel(f,device===0?"keyboard":"controller",device===0?"Keyboard controls":"Controller controls",start,y+h,touch);
}
