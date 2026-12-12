import "./beam-light.ts";
import "../view/deck-view.ts";
import { COLLECTOR } from "./collector-load.ts";
// One continuous, bounded set of emissive strips per active boom. A return pulse
// travels from ore to intake only when the host confirms a productive lock.
import { boneToModel } from "../../../shared/anim/skeleton.ts";
import { COLLECT_REACH, COLLECT_TICKS } from "../../../shared/grayzer.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import type { CombatEvent } from "../session.ts";
import type { Characters } from "./characters.ts";
import type { Frame } from "./pass.ts";
import { DETAIL, DETAIL_COLLECT, DRAW_BLEND, DRAW_EMISSIVE } from "./packet.ts";
import { VehicleCards } from "./vehicle-cards.ts";

interface Link { event: CombatEvent; start: number }
const PERIOD=1000*COLLECT_TICKS/TICK_RATE;


export class Collector extends VehicleCards {
  private readonly links=new Map<number,Link>();
  private readonly place=new Float64Array(5);
  private readonly origin=new Float64Array(3);
  constructor(){super(128);}

  pulse(event: CombatEvent,now: number): void {
    if(this.links.size>=32&&!this.links.has(event.seed))this.links.delete(this.links.keys().next().value!);
    this.links.set(event.seed,{event,start:now});
  }

  prepare(f: Frame,actors: Characters): void {
    this.begin();
    for(const id of this.links.keys()){
      const link=this.links.get(id)!;
      const age=Math.max(0,f.now-link.start)/PERIOD, v=link.event;
      if(age>=1.35){this.links.delete(id);continue;}
      if(this.count+(v.reason ? 4 : 2)>f.tier.details.pool/12)continue;
      let ax=v.x,ay=v.y,az=v.z;
      const p=this.place, o=this.origin;
      const rig=actors.drawnPlace(id,v.item,p);
      const jaw=rig&&actors.creature(v.item)?.rig.sockets.get("collector");
      if(rig&&jaw){
        boneToModel(rig,jaw.bone,jaw.x,jaw.y,jaw.z,o);
        const co=Math.cos(p[3]!),si=Math.sin(p[3]!);
        ax=p[0]!+p[4]!*(co*o[0]!+si*o[2]!);
        ay=p[1]!+p[4]!*o[1]!;
        az=p[2]!+p[4]!*(co*o[2]!-si*o[0]!);
      }
      const x=ax-f.cam.x,y=ay-f.cam.y,z=az-f.cam.z;
      const dx=v.vx-ax,dy=v.vy-ay,dz=v.vz-az;
      const length=Math.hypot(dx,dy,dz);
      if(length<.05 || length>COLLECT_REACH+12)continue;
      const radius=Math.min(v.reason?3.8:1.6,.28+.23*length);
      const pad=Math.SQRT2*Math.max(1.5,radius)+.06;
      if (!f.cam.boxVisible(Math.min(x,x+dx)-pad, Math.min(y,y+dy)-pad, Math.min(z,z+dz)-pad,
        Math.max(x,x+dx)+pad, Math.max(y,y+dy)+pad, Math.max(z,z+dz)+pad)) continue;
      let wx=y*dz-z*dy,wy=z*dx-x*dz,wz=x*dy-y*dx;
      let width=Math.hypot(wx,wy,wz);
      if(width<.00001){
        wx=dz;wy=0;wz=-dx;
        width=Math.hypot(wx,wz);
        if(width<.00001){wx=1;wz=0;width=1;}
      }
      wx/=width;wy/=width;wz/=width;
      const fade=Math.min(1,(1.35-age)*3)*(v.reason?1:.32);
      const phase=Math.min(.999,age);
      this.field(x+dx*.5,y+dy*.5,z+dz*.5,dx*.5,dy*.5,dz*.5,wx*radius,wy*radius,wz*radius,0,phase,fade,!!v.reason);
      // End caps remain visible when viewed down the axis.
      const view=Math.max(.001,Math.hypot(x,y,z));
      const ux=(y*wz-z*wy)/view,uy=(z*wx-x*wz)/view,uz=(x*wy-y*wx)/view;
      this.field(x,y,z,ux*1.5,uy*1.5,uz*1.5,wx*1.5,wy*1.5,wz*1.5,1,phase,fade,false);
      if(v.reason){
        this.field(x+dx,y+dy,z+dz,ux*radius,uy*radius,uz*radius,wx*radius,wy*radius,wz*radius,1,phase,fade,true);
        this.field(x+dx,y+dy+.06,z+dz,0,0,radius,radius,0,0,2,phase,fade,true);
      }
    }
  }

  private field(x:number,y:number,z:number,dx:number,dy:number,dz:number,wx:number,wy:number,wz:number,
      layer:number,phase:number,alpha:number,locked:boolean):void {
    const i=this.next(), c=this.cards;
    c[i]=x;c[i+1]=y;c[i+2]=z;
    c[i+DETAIL.along]=dx;c[i+DETAIL.along+1]=dy;c[i+DETAIL.along+2]=dz;
    c[i+DETAIL.across]=wx;c[i+DETAIL.across+1]=wy;c[i+DETAIL.across+2]=wz;
    c[i+DETAIL.floor]=phase;
    this.words[i+DETAIL.colourA]=locked?0xffffffff:0xff000000;
    this.words[i+DETAIL.misc]=(layer<<24)|(Math.round(255*alpha)<<16)|(DETAIL_COLLECT<<8);
  }
  draw(f:Frame):void {
    if(!this.count)return;
    const first=f.packet.detailCount;this.write(f.packet);
    f.put.drawDetails(first,this.count,DRAW_BLEND | DRAW_EMISSIVE,this.passes(f.cam));
  }
}

COLLECTOR.make = () => new Collector();
