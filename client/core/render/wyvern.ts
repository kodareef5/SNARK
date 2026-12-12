import { boneToModel } from "../../../shared/anim/skeleton.ts";
import { EVENT_BREATH } from "../../../shared/net/protocol.ts";
import { CONTACT, fireball, LAUNCH, STREAM, STREAM_HIT, type Breath } from "../../../shared/sim/wyvern.ts";
import type { AppFrame } from "../frame.ts";
import { SOAR_FX } from "../soar-load.ts";
import { breathLight, type Stroke } from "../wyvern-fx.ts";
import type { Characters } from "./characters.ts";
import { DETAIL_INS, DETAIL_KEEPS } from "./detailtext.ts";
import { UNGRADED } from "./fire-light.ts";
import { LATE } from "./programs.ts";
import { WYVERN_LIGHT } from "./wyvern-light.ts";
import { DETAIL, DETAIL_WYVERN, DRAW_BLEND, DRAW_EMISSIVE, FRAME_BLOCK } from "./packet.ts";
import type { Frame } from "./pass.ts";
import { VehicleCards } from "./vehicle-cards.ts";

type Vector = [number,number,number];
interface Flash {
  b: Breath; kind: number; id: number; phase: number; p: Vector; v: Vector;
  to: Vector; start: number; refreshed: number; frame: number;
}
const channel = (phase: number) => phase === STREAM || phase === STREAM_HIT;
const rgba = (rgb: number) => 0xff000000 | (rgb & 255) << 16 | rgb & 65280 | rgb >>> 16;

export class WyvernLight extends VehicleCards {
  private readonly seen = new WeakSet<object>();
  private readonly active: Flash[] = [];
  private budget = 0;
  private readonly eye: Vector = [0,0,0];
  private readonly socket = new Float64Array(3);
  private readonly place = new Float64Array(5);
  private chars?: Characters;
  constructor() { super(256); }

  step(f: AppFrame): void {
    f.scene.wyvernLight = this;
    this.chars = f.scene.characters;
    for (const ev of f.session.events) {
      if (ev.kind !== EVENT_BREATH || this.seen.has(ev)) continue;
      this.seen.add(ev);
      let b = f.reg.groundActions[ev.item]?.soar?.breath;
      if (!b) continue;
      if (channel(ev.id)) {
        const s = this.active.find(a => channel(a.phase) && a.id === ev.seed && a.kind === ev.item);
        if (s) {
          s.phase = ev.id;
          s.p[0]=ev.x; s.p[1]=ev.y; s.p[2]=ev.z;
          s.to[0]=ev.vx; s.to[1]=ev.vy; s.to[2]=ev.vz;
          s.refreshed = f.sceneMs;
          continue;
        }
      } else if (b.element === "fire") b = fireball(b);
      if (ev.id === CONTACT) {
        const flying = this.active.findIndex(a => a.phase === LAUNCH && a.id === ev.seed);
        if (flying >= 0) this.active.splice(flying, 1);
      }
      if (this.active.length >= 96) this.active.shift();
      this.active.push({ b, kind: ev.item, phase: ev.id, id: ev.seed, start: f.sceneMs, refreshed: f.sceneMs, frame: f.sceneMs,
        p: [ev.x,ev.y,ev.z], v: [ev.vx,ev.vy,ev.vz], to: [ev.vx,ev.vy,ev.vz] });
    }
  }

  // Follow the actual drawn jaw between host updates, including a bank,
  // a mounted rider's predicted movement and the larger royal bodies.
  private follow(a: Flash, now: number): void {
    const place = this.place, at = this.socket;
    const solved = this.chars?.drawnPlace(a.id,a.kind,place);
    const mouth = solved && this.chars?.creature(a.kind)?.rig.sockets.get("mouth");
    if (mouth && solved) {
      boneToModel(solved, mouth.bone, mouth.x, mouth.y, mouth.z, at);
      const co=Math.cos(place[3]!), si=Math.sin(place[3]!), scale=place[4]!;
      a.p[0]=place[0]! + scale*(co*at[0]! + si*at[2]!);
      a.p[1]=place[1]! + scale*at[1]!;
      a.p[2]=place[2]! + scale*(co*at[2]! - si*at[0]!);
    }
    // Snap to a new near obstruction, smooth lateral aim between samples.
    const delta = Math.hypot(a.v[0]-a.to[0],a.v[1]-a.to[1],a.v[2]-a.to[2]);
    const k = delta > 2 ? 1 : 1 - Math.exp(-Math.max(0,now-a.frame)/35);
    for (let i=0;i<3;i++) a.v[i]! += (a.to[i]!-a.v[i]!)*k;
    a.frame = now;
  }

  prepare(f: Frame): void {
    this.begin();
    if (!this.active.length) return;
    this.budget = Math.min(256, Math.floor(f.tier.details.pool / 10));
    this.eye[0]=f.cam.x; this.eye[1]=f.cam.y; this.eye[2]=f.cam.z;
    let kept = 0;
    for (const a of this.active) {
      if (channel(a.phase)) this.follow(a, f.now);
      const t = Math.max(0,(f.now-a.start)/1000);
      if (breathLight(this.stroke,a.b,a.phase,a.id,a.p,a.v,t,(f.now-a.refreshed)/1000)) this.active[kept++]=a;
    }
    this.active.length=kept;
  }

  private readonly stroke: Stroke = (a, z, r, shape, time, hot, rim, opacity) => {
    if (this.count >= this.budget || opacity < .004) return;
    const x=(a[0]+z[0])*.5-this.eye[0], y=(a[1]+z[1])*.5-this.eye[1], h=(a[2]+z[2])*.5-this.eye[2];
    let dx=(z[0]-a[0])*.5, dy=(z[1]-a[1])*.5, dz=(z[2]-a[2])*.5;
    let wx=dy*h-dz*y, wy=dz*x-dx*h, wz=dx*y-dy*x;
    if (a === z || Math.hypot(wx,wy,wz)<.0001) {
      const flat=Math.hypot(x,h), d=Math.max(.0001, Math.hypot(flat,y));
      wx=flat>.0001 ? -h/flat : 1; wy=0; wz=flat>.0001 ? x/flat : 0;
      dx=-wz*y*r/d; dy=flat*r/d; dz=wx*y*r/d;
      if (flat<.0001) dz=r;
    }
    const m=r/Math.max(.00001,Math.hypot(wx,wy,wz));
    const n=this.next(), c=this.cards, words=this.words;
    c[n]=x; c[n+1]=y; c[n+2]=h;
    c[n+DETAIL.along]=dx; c[n+DETAIL.along+1]=dy; c[n+DETAIL.along+2]=dz;
    c[n+DETAIL.across]=wx*m; c[n+DETAIL.across+1]=wy*m; c[n+DETAIL.across+2]=wz*m;
    c[n+DETAIL.floor]=time;
    words[n+DETAIL.colourA]=rgba(hot); words[n+DETAIL.colourB]=rgba(rim);
    words[n+DETAIL.misc]=(shape<<24) | (Math.min(255,Math.round(opacity*255))<<16) | (DETAIL_WYVERN<<8);
  };

  draw(f: Frame): void {
    if (!this.count) return;
    const first=f.packet.detailCount;
    this.write(f.packet);
    f.put.drawDetails(first,this.count,DRAW_BLEND | DRAW_EMISSIVE,this.passes(f.cam));
  }
}
// These cards share the ordinary detail vertex and depth split, but only need light from their own breath.
LATE.wyvern = `#version 300 es
precision highp float;
${DETAIL_INS}out vec4 o;
${FRAME_BLOCK}${DETAIL_KEEPS}${WYVERN_LIGHT}void main() {
  vec4 field = wyvernLight(vCorner, int(vGrey*255.0+0.5), vFloor, vA, vB);
#ifdef LIGHT_TARGET
  field.rgb = ${UNGRADED("field.rgb * field.rgb")};
#endif
  o = field * covers(1.0);
}`;
SOAR_FX.make = () => new WyvernLight();
