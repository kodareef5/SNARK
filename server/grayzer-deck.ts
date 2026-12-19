import { OWN_PLATFORM_BRAKE } from "../shared/net/protocol.ts";
import type { Combat } from "./combat.ts";
import type { Harvest } from "./harvest.ts";
import { GrayzerStride } from "./grayzer-stride.ts";
import { CHUNK_SIZE, chunkAt, STRUCT_UNITS as U } from "../shared/coords.ts";
import { BRONTO_BED, BRONTO_CENTER, BRONTO_TOP, BRONTO_ID, BRONTO_FLOOR, BRONTO_PLATFORM, DECK_BED, DECK_COST, DECK_FLOOR, DECK_TOP, DRIVE_ID, DRIVE_BACK, DRIVE_RUN, HEAD_POST, HEAD_BED, GRAYZER_ID } from "../shared/grayzer.ts";
import { TAU } from "../shared/math/scalar.ts";
import { BTN_CROUCH, BTN_PRONE, BTN_MOD, MF_DOWN, MF_OUT, MF_ROOTED, MODE_WALK } from "../shared/sim/character.ts";
import { F_ALIVE, F_GROUNDED } from "../shared/sim/entities.ts";
import { ACT_NONE } from "../shared/sim/weapon.ts";
import { keyAt, poseOf, type Frame } from "../shared/world/lattice/frames.ts";
import { Found, GONE_FELL } from "../shared/world/structures.ts";
import { ENEMY_FOUNDATION, ENEMY_PILLAR } from "./build.ts";
import type { Client, GameServer } from "./game.ts";
import type { Items } from "./items.ts";
import type { BuildLimits } from "./limits.ts";
import type { Records } from "./records.ts";
import type { TameLimits } from "./tame-limits.ts";
import type { Tribes } from "./tribes.ts";
import type { ServerWorld } from "./world.ts";

import type { Rules } from "./settings/rules.ts";
import type { EntityRecord } from "./records.ts";

interface DeckContext {
  combat: Combat;
  harvest: Harvest | null;
  rules: Rules;
  world: ServerWorld;
  game: GameServer;
  records: Records;
  items: Items;
  tribes: Tribes;
  limits: BuildLimits;
  tameLimits: TameLimits;
  notice(pid: number, message: string): void;
  pin(e: number): void;
}

const units = (v: number): number => Math.round(v * U);

/** A carried base starts with ordinary destructible foundations on the mount's level deck. */
export class GrayzerDeck {
  private readonly near = new Found();
  private readonly extents = new WeakMap<Frame,{width:number;height:number;count:number;limitX:number;limitY:number}>();
  private readonly driveRefs = new WeakMap<Frame, { count: number; ref: number }>();
  private readonly head = { fr: 0, k0: 0, k1: 0 };
  private readonly rear = [{ fr: 0, k0: 0, k1: 0 }, { fr: 0, k0: 0, k1: 0 }];
  private readonly kind: number;
  private readonly bronto: number;
  private readonly timber: number;
  private readonly plate: number;
  private readonly drive: number;
  private readonly post: number;
  private readonly top: number;
  private readonly ctx: DeckContext;
  private readonly brakes = new WeakMap<Client, number>();
  private readonly warned = new WeakMap<Client, number>();
  private readonly installed = new WeakMap<Client, number>();

  constructor(ctx: DeckContext) {
    this.ctx = ctx;
    const reg = ctx.world.reg;
    this.bronto = reg.index.get(BRONTO_ID) ?? -1;
    this.timber = reg.index.get(BRONTO_FLOOR) ?? -1;
    this.kind = reg.index.get(GRAYZER_ID) ?? -1;
    this.drive = reg.index.get(DRIVE_ID) ?? -1;
    this.post = reg.index.get("core:pillar_metal") ?? -1;
    this.plate = reg.index.get(DECK_FLOOR) ?? -1;
    this.top = units(DECK_BED + 2 * (reg.halfY[this.plate] ?? 0));
    if (this.plate < 0 || this.kind < 0) return;
    if (!keyAt(reg.forms, this.post, Int32Array.of(0, 0, 0, HEAD_POST / 1.5), 0, HEAD_BED / .75, 0, this.head))
      throw Error("Invalid Grayzer head socket");
    this.rear.forEach((key, i) => {
      if (!keyAt(reg.forms, this.plate, Int32Array.of(2 * i - 1, 0, 0, -7), 0, 0, 0, key))
        throw Error("Invalid Grayzer rear panel");
    });
    const { world, game, records, tribes, combat, harvest } = ctx;
    world.stride = new GrayzerStride(this.kind, {
      world, game, records, combat, harvest,
      mayDrive: (c, rec) => !!rec.team && !c.apart && c.active && !c.closed && c.ent >= 0 && !rec.out &&
        !(world.ents.mflags[c.ent]! & (MF_DOWN | MF_OUT | MF_ROOTED)) &&
        tribes.may(records.byPid.get(c.pid), rec.team),
      brake: (c, code, ramp) => {
        this.brakes.set(c, code);
        if (code === 3) this.warn(c, ramp ? "Retract the driveway with X before moving." : "Deck brake engaged. Clear the deck first.");
      },
    });
    game.own.group(OWN_PLATFORM_BRAKE, c => {
      const code = c.drive >= 0 && world.stride?.supports(world.ents.kind[c.drive]!) ? this.brakes.get(c) ?? 0 : 0;
      if ((c.sent[OWN_PLATFORM_BRAKE] ?? 0) === code) return;
      game.beginOwn(OWN_PLATFORM_BRAKE).bits(code, 2);
      game.endOwn(c);
      c.sent[OWN_PLATFORM_BRAKE] = code;
    });
    this.watchDecks();
    ctx.game.players.onMountInput.on((e, c) => {
      const bronto = world.ents.kind[e] === this.bronto;
      if (bronto) {
        if (!(c.pressed & BTN_CROUCH) || reg.ids[records.byPid.get(world.ents.pid[e]!)?.saddle ?? 0] !== BRONTO_PLATFORM) return;
      } else if (world.ents.kind[e] !== this.kind || !(c.pressed & (BTN_CROUCH | BTN_PRONE | BTN_MOD))) return;
      if ((this.installed.get(c) ?? 0) > ctx.world.tick) return;
      this.installed.set(c, ctx.world.tick + 30);
      ctx.notice(c.pid, this.install(e, c));
    });
  }

  private warn(c: Client, text: string): void {
    const { world, notice } = this.ctx;
    if ((this.warned.get(c) ?? 0) > world.tick) return;
    notice(c.pid, text);
    this.warned.set(c, world.tick + 90);
  }

  private install(e: number, c: Client): string {
    const { world, records, tribes, items, limits, tameLimits } = this.ctx;
    const { ents, structs, reg } = world;
    const rec = records.byPid.get(ents.pid[e]!);
    const bronto = rec?.kind === this.bronto;
    const floor = bronto ? this.timber : this.plate, cost = bronto ? 4 : DECK_COST;
    if (c.drive !== e || c.apart || c.ent < 0 || !c.active || c.closed || !rec || !rec.team || rec.out || rec.dead ||
        !tribes.may(records.byPid.get(c.pid), rec.team) || ((ents.mflags[e]! | ents.mflags[c.ent]!) & (MF_DOWN | MF_OUT | MF_ROOTED))) return "Only the driver can fit a deck.";
    if (!(ents.flags[e]! & F_GROUNDED) || ents.mode[e] !== MODE_WALK || Math.hypot(ents.vx[e]!, ents.vz[e]!) > .08 ||
        ents.act[e] !== ACT_NONE) return "Stop on dry ground before fitting the deck.";
    for (const f of structs.frames.carried) if (f.carrier === rec.pid) {
      if (f.team !== rec.team) return "Deck ownership has changed.";
      if (bronto) return "Deck fitted. Dismount to build on its foundations.";
      if (c.pressed & BTN_PRONE) return this.driveway(e, f);
      if (c.pressed & BTN_MOD) return this.pillar(rec, f);
      return "Deck fitted. Dismount to build on its foundations.";
    }
    if (!(c.pressed & BTN_CROUCH)) return "For building and the driveway, load ten metal foundations and press C. You can already stand on the deck.";
    const item = reg.pieceItem[floor]!;
    if (!item || items.inv(rec).total(item) < cost) return bronto
      ? "Put four wood foundations in the Bronto, park and press C."
      : "You can land here now. For building, load ten metal foundations into Grayzer, park and press C.";
    const x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!, yaw = ents.yaw[e]!;
    if (this.blocked(e, 0, x, y, z, yaw)) return "Find a clear area away from other buildings.";
    // Put the lattice origin between the panels so their corners fall on full grid lines.
    const offset = bronto ? BRONTO_CENTER : 0, angle = yaw * TAU / 65536;
    const f = structs.frames.make(units(x + offset * Math.sin(angle)), units(y) + (bronto ? units(BRONTO_TOP) : this.top),
      units(z + offset * Math.cos(angle)), yaw, rec.team);
    const refs: number[] = [], k = { fr: f.gid, k0: 0, k1: 0 }, p = { x: 0, y: 0, z: 0, yaw: 0, tw: 0 };
    let done = false;
    structs.hold();
    try {
      const why = limits.carry(f) || tameLimits.carry(f, rec);
      if (why) return why;
      f.carrier = rec.pid;
      f.mount = (e+1)*4;
      for (let j = bronto ? -1 : -7; j <= 1; j += 2) for (const i of [-1, 1]) {
        if (!keyAt(reg.forms, floor, Int32Array.of(i, 0, 0, j), 0, 0, 0, k)) return "Invalid deck layout.";
        poseOf(f, k.k0, k.k1, reg.forms, floor, p);
        const px = p.x / U, pz = p.z / U;
        if (world.claims.enemyNear(rec.team, px, pz, ENEMY_FOUNDATION, ENEMY_PILLAR)) return "Too close to another tribe.";
        const refusal = limits.words(floor, px, p.y / U, pz, f, rec.team);
        if (refusal) return refusal;
        const ref = structs.place(floor, f.gid, k.k0, k.k1, rec.team, reg.maxHp[floor]!);
        if (ref < 0) return "No room for these foundations.";
        refs.push(ref);
      }
      if (!items.burnItem(rec, item, cost)) return "Missing foundations.";
      done = true;
      return "Deck fitted. Dismount to build. Keep the driver’s end clear.";
    } finally {
      if (!done) {
        for (const ref of refs) structs.remove(ref);
        structs.frames.drop(f.gid);
      }
      structs.release();
    }
  }

  private watchDecks(): void {
    const { world, records } = this.ctx, { structs } = world;
    structs.onCarrierChanged = f => {
      if (!f.mount && !structs.deck.of(f.gid).size) return;
      const drive = this.driveRef(f);
      if (drive >= 0) structs.remove(drive);
      structs.setFrameMount(f, 0);
    };
    // The last panel drops the frame's attachment list. Save the slots until the removal batch finishes.
    const falling = new Map<number, number>();
    structs.onRemove.on(ref => {
      const gid = structs.frameAt(ref) || structs.deck.at(ref)?.fr;
      if (!gid) return;
      const f = structs.frames.get(gid);
      if (!f?.carrier) return;
      this.extents.delete(f);
      this.driveRefs.delete(f);
      const kind = records.byPid.get(f.carrier)?.kind;
      if (f.live !== 1 || !structs.frameAt(ref) || (kind !== this.kind && kind !== this.bronto)) return;
      for (const loose of structs.deck.of(gid).keys()) {
        falling.set(loose, structs.chunks[loose >>> 16]!.mod[loose & 65535]!);
      }
    });
    structs.onShape.push(() => {
      if (!falling.size) return;
      const batch = [...falling];
      falling.clear();
      for (const [ref, version] of batch) {
        const t = structs.chunks[ref >>> 16]!, slot = ref & 65535;
        if (t.mod[slot] === version && !structs.deck.at(ref)) structs.remove(ref, GONE_FELL, world.tick);
      }
    });
  }

  private driveRef(f: Frame): number {
    const { structs } = this.ctx.world;
    const pieces = structs.deck.of(f.gid);
    if (!pieces.size) return -1;
    const old = this.driveRefs.get(f);
    if (old?.count === pieces.size && (old.ref < 0 || pieces.has(old.ref))) return old.ref;
    let ref = -1;
    for (const slot of pieces.keys()) {
      if (structs.chunks[slot >>> 16]?.kind[slot & 65535] === this.drive) {
        ref = slot;
        break;
      }
    }
    this.driveRefs.set(f, { count: pieces.size, ref });
    return ref;
  }

  private supported(f: Frame): boolean {
    const { structs } = this.ctx.world;
    for (const key of this.rear) {
      const ref = structs.refAt(f.gid, key.k0, key.k1);
      if (ref < 0 || structs.chunks[ref >>> 16]!.kind[ref & 65535] !== this.plate) return false;
    }
    return true;
  }

  private pillar(rec: EntityRecord, f: Frame): string {
    const {world,limits,items,rules} = this.ctx, {reg,structs} = world;
    if (!rules.on("GrayzerHeadSupport")) return "The head support is disabled.";
    if (!rules.on("bAllowPlatformSaddleMultiFloors") || rules.num("GrayzerMaxFloors")<3)
      return "The head pillar needs three platform floors enabled.";
    const item = reg.pieceItem[this.post]!, k = this.head;
    if (structs.refAt(f.gid,k.k0,k.k1)>=0) return "The head socket is occupied.";
    if (items.inv(rec).total(item)<1) return "Put one metal pillar in Grayzer’s cargo.";
    const p = {x:0,y:0,z:0,yaw:0,tw:0};
    poseOf(f,k.k0,k.k1,reg.forms,this.post,p);
    const x=p.x/U, y=p.y/U, z=p.z/U;
    if (!this.clear(x,y,z,1.1,1.55,f.gid) || world.claims.enemyNear(rec.team,x,z,ENEMY_FOUNDATION,ENEMY_PILLAR))
      return "Clear the head socket first.";
    const refusal=limits.words(this.post,x,y,z,f,rec.team);
    if (refusal) return refusal;
    structs.hold();
    try {
      const ref=structs.place(this.post,f.gid,k.k0,k.k1,rec.team,reg.maxHp[this.post]!);
      if (ref<0) return "No room for the pillar.";
      if (!items.burnItem(rec,item,1)) { structs.remove(ref); return "Missing pillar."; }
      return "Head braced. Snap ceilings to the post nine metres above deck.";
    } finally { structs.release(); }
  }

  private clear(x:number,y:number,z:number,r:number,h:number,gid:number): boolean {
    const {structs,dims}=this.ctx.world;
    if(x<r||z<r||x+r>=dims.chunksX*CHUNK_SIZE||z+r>=dims.chunksZ*CHUNK_SIZE)return false;
    const n=structs.query(x-r,z-r,x+r,z+r,this.near,y-h,y+h);
    for(let i=0;i<n;i++){
      const ref=this.near.refs[i]!;
      if(structs.frameAt(ref)!==gid && structs.deck.at(ref)?.fr!==gid)return false;
    }
    return true;
  }

  /** Traverse just the chunks the swept box touches, including an empty parked car. */
  private occupied(e:number,cx:number,cz:number,w:number,d:number,lo:number,hi:number):boolean {
    const {ents,dims,reg}=this.ctx.world;
    const a=chunkAt(dims,cx-w-4,cz-d-4), b=chunkAt(dims,cx+w+4,cz+d+4);
    for(let k=a;k<=b;k+=dims.chunksX)for(let j=0;j<=b%dims.chunksX-a%dims.chunksX;j++) {
      for(let i=ents.chunkHead[k+j]!;i>=0;i=ents.next[i]!){
        if(i===e||ents.seat[i]===e+1||!(ents.flags[i]!&F_ALIVE))continue;
        const car=!!reg.vehicle[ents.kind[i]!], r=car?3:.65;
        if(Math.abs(ents.x[i]!-cx)<w+r && Math.abs(ents.z[i]!-cz)<d+r && ents.y[i]!+(car?3:2)>lo && ents.y[i]!<hi && !this.ctx.game.clients.some(c=>c?.drive===e&&c.ent===i))return true;
      }
    }
    return false;
  }

  private driveway(e:number,f:Frame):string {
    const {world,rules,limits}=this.ctx, {structs,reg,hf}=world;
    const prev=this.driveRef(f), a=f.yaw*TAU/65536, s=Math.sin(a), c=Math.cos(a);
    const x=f.ox/U, z=f.oz/U, y=f.oy/U;
    if(prev<0 && !rules.on("GrayzerDriveway"))return "Driveway disabled on this server.";
    if (prev < 0 && !this.supported(f)) return "Restore both rear deck panels before lowering the driveway.";
    // Check both tyres at the toe and the entire sweep. Retracting still
    // checks traffic even if settings or terrain changed after deployment.
    for(let i=0;i<=DRIVE_RUN;i++){
      const t=12+i, px=x-t*s,pz=z-t*c,py=y-i*DECK_TOP/DRIVE_RUN;
      if(this.occupied(e,px,pz,3.25,3.25,py-1,py+3.5))return "Clear people and vehicles off the tail first.";
      if(prev>=0)continue;
      if(!this.clear(px,py+1,pz,3.2,2,f.gid)||world.claims.enemyNear(f.team,px,pz,ENEMY_FOUNDATION,ENEMY_PILLAR))
        return "Find clear ground behind Grayzer.";
      for(const u of [-3,-1.5,0,1.5,3]){
        const gap=py-hf.heightAt(px+c*u,pz-s*u);
        if(gap<-.14 || (i===DRIVE_RUN && gap>.14))return "Park on level ground with 21 metres behind the deck.";
      }
    }
    if(prev>=0){structs.remove(prev);return "Driveway retracted.";}
    const px=x-s*DRIVE_BACK,pz=z-c*DRIVE_BACK,py=y-DECK_TOP/2;
    const refusal=limits.words(this.drive,px,py,pz,null,f.team);
    if(refusal)return refusal;
    if(f.live+structs.deck.of(f.gid).size>=Math.floor(rules.num("GrayzerMaxStructures")*rules.num("PerPlatformMaxStructuresMultiplier")))
      return "Leave one platform slot for the driveway.";
    structs.hold();
    try {
      const ref=structs.add(this.drive,px,py,pz,f.yaw,f.team,reg.maxHp[this.drive]!);
      if(ref<0)return "Driveway deployment failed.";
      structs.putOnDeck(ref,f);
      if(!structs.deck.at(ref)){structs.remove(ref);return "Driveway lock failed.";}
      return "Driveway lowered. Press X on a clear ramp to retract.";
    } finally { structs.release(); }
  }

  /** Reserve a safety envelope for the deck, including corner swing. Never push a foot passenger off it. */
  private blocked(e: number, gid: number, x: number, y: number, z: number, yaw: number): boolean {
    const { world } = this.ctx, { structs, dims } = world;
    const angle = yaw * TAU / 65536, s = Math.sin(angle), c = Math.cos(angle);
    const bronto = world.ents.kind[e] === this.bronto;
    let radius = bronto ? 3.1 : Math.max(5,this.ctx.rules.num("GrayzerDeckWidth")/2+1.5);
    let height = bronto ? 3.5 : Math.max(9,this.ctx.rules.num("GrayzerMaxFloors")*3);
    const frame=structs.frames.get(gid);
    if(frame){
      // Existing rooms still occupy space after a live INI change. Measure
      // again on load or edits, never by scanning a whole base each tick.
      const fittings=structs.deck.of(gid), count=frame.live+fittings.size;
      let bounds=this.extents.get(frame);
      if(!bounds || bounds.count!==count || radius!==bounds.limitX || height!==bounds.limitY){
        const limitX=radius,limitY=height;
        const a=frame.yaw*TAU/65536, ax=Math.cos(a),az=Math.sin(a);
        const visit=(ref:number)=>{
          const t=structs.chunks[ref>>>16]!, slot=ref&65535, k=t.kind[slot]!;
          const lateral=(t.x[slot]!-frame.ox/U)*ax-(t.z[slot]!-frame.oz/U)*az;
          radius=Math.max(radius,Math.abs(lateral)+Math.max(world.reg.halfX[k]!,world.reg.halfZ[k]!));
          height=Math.max(height,t.y[slot]!-frame.oy/U+structs.halfY[k]!);
        };
        const n=structs.rowsOf(gid,this.near);
        for(let i=0;i<n;i++)visit(this.near.refs[i]!);
        for(const ref of fittings.keys())visit(ref);
        bounds={width:radius,height,count,limitX,limitY};
        this.extents.set(frame,bounds);
      }
      radius=Math.max(radius,bounds.width);
      height=Math.max(height,bounds.height);
    }
    const center = bronto ? BRONTO_CENTER : 3, length = bronto ? (frame ? 6.1 : 3.1) : 17;
    const cx = x + s*center, cz = z + c*center;
    const w = radius*Math.abs(c)+length*Math.abs(s), d=radius*Math.abs(s)+length*Math.abs(c);
    if (cx < w || cz < d || cx + w >= dims.chunksX * CHUNK_SIZE || cz + d >= dims.chunksZ * CHUNK_SIZE) return true;
    const lo=y+(bronto ? BRONTO_BED : DECK_BED)-.35;
    const hi=y+(bronto ? BRONTO_TOP : DECK_TOP)+height+1;
    if(this.occupied(e,cx,cz,w,d,lo,hi))return true;
    for(let i=-radius;i<=radius;i+=2)for(let j=center-length;j<=center+length;j+=2)
      if(world.hf.heightAt(x+c*i+s*j,z+c*j-s*i)>=lo)return true;
    const n = structs.query(cx - w, cz - d, cx + w, cz + d, this.near, lo, hi);
    for (let i = 0; i < n; i++) {
      const ref = this.near.refs[i]!;
      if (gid && (structs.frameAt(ref) === gid || structs.deck.at(ref)?.fr === gid)) continue;
      return true;
    }
    return false;
  }

  /** The chassis is the support. Remove its fittings before the last keyed row forgets
   * the frame. The ordinary collapse hooks handle recoverable equipment and spill cargo. */
  lost(pid: number, kind: number): void {
    if (kind !== this.kind && kind !== this.bronto) return;
    const { structs, tick } = this.ctx.world;
    for (const f of structs.frames.carried) if (f.carrier === pid) {
      const found = new Found(f.live), n = structs.rowsOf(f.gid, found);
      structs.hold();
      try {
        for (const ref of Array.from(structs.deck.of(f.gid).keys())) structs.remove(ref, GONE_FELL, tick);
        for (let i = 0; i < n; i++) structs.remove(found.refs[i]!, GONE_FELL, tick);
      } finally {
        structs.release();
      }
    }
  }

  step(): void {
    const { world, records, game, pin } = this.ctx, { structs, ents } = world;
    for (const f of structs.frames.carried) {
      const rec = records.byPid.get(f.carrier);
      if (!rec || (rec.kind !== this.kind && rec.kind !== this.bronto)) continue;
      const bronto = rec.kind === this.bronto;
      if (bronto && world.reg.ids[rec.saddle] !== BRONTO_PLATFORM) continue;
      const top = bronto ? units(BRONTO_TOP) : this.top;
      const e = records.entOf.get(rec.pid);
      if (rec.dead) { this.lost(rec.pid,rec.kind); continue; }
      if (rec.team !== f.team) {
        f.carrier = 0;
        continue;
      }
      const ramp = bronto ? -1 : this.driveRef(f);
      const drive = ramp >= 0 && this.supported(f);
      if (ramp >= 0 && !drive) structs.remove(ramp, GONE_FELL, world.tick);
      if (e === undefined || e < 0 || ents.pid[e] !== f.carrier || !(ents.flags[e]! & F_ALIVE)) continue;
      const braced = !bronto && structs.refAt(f.gid, this.head.k0, this.head.k1) >= 0;
      const mount=(e+1)*4+Number(drive)+2*Number(braced);
      structs.setFrameMount(f, mount);
      const x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!, yaw = ents.yaw[e]!;
      const offset = bronto ? BRONTO_CENTER : 0, angle = yaw * TAU / 65536;
      const ox = units(x + offset * Math.sin(angle)), oy = units(y) + top, oz = units(z + offset * Math.cos(angle));
      if (f.ox === ox && f.oy === oy && f.oz === oz && f.yaw === yaw) continue;
      if (!drive && !this.blocked(e, f.gid, x, y, z, yaw) &&
          (structs.slideFrame(f.gid, ox, oy, oz, yaw) || structs.moveFrame(f.gid, ox, oy, oz, yaw))) continue;
      const old = f.yaw * TAU / 65536;
      ents.setPosition(e, f.ox / U - offset * Math.sin(old), (f.oy - top) / U, f.oz / U - offset * Math.cos(old));
      ents.yaw[e] = f.yaw;
      ents.vx[e] = ents.vy[e] = ents.vz[e] = 0;
      for (const c of game.clients) if (c?.drive === e) {
        ents.loadBody(e, c.body);
        this.brakes.set(c, 3);
        this.warn(c, drive ? "Retract the driveway with X before moving." : "Deck brake engaged. Check for people or obstacles.");
      }
      pin(e);
    }
  }
}
