// The swing poses and the harvest ray share the contact tick. Only the owner receives yield and health.
import { actElapsed, AnimState, ACT_PICK, ANIM_ACTION_SHIFT, PITCH_STEPS } from "../../shared/anim/pose.ts";
import { EVENT_HAND_PICK, HARVEST_SEEN } from "../../shared/net/protocol.ts";
import { handleIndex } from "../../shared/ids.ts";
import { survivorKind } from "../../shared/sim/blockers.ts";
import { stanceEye } from "../../shared/sim/character.ts";
import { GEAR_COUNT, GEAR_HELD } from "../../shared/sim/entities.ts";
import { ACT_SWING, FISTS, SWING_TICKS, W_BOW, W_GUN, W_THROWN, type WeaponParams } from "../../shared/sim/weapon.ts";
import { castWorld, HIT_NODE, HIT_NONE, lookDirection, rayBox, rayHit } from "../../shared/world/ray.ts";
import { Found } from "../../shared/world/structures.ts";
import { ContactDetails } from "./contact-details-late.ts";
import type { AppFrame } from "./frame.ts";
import type { GameApp } from "./game-app.ts";
import { strikes } from "./shot-strikes-late.ts";
import type { Shots } from "./shots.ts";
import type { NodeStrike } from "./strike-ring.ts";

const contactTick = (w: WeaponParams): number =>
  w.kind === W_GUN || w.kind === W_BOW ? w.meleeStrikeTick ?? w.strikeTick : w.strikeTick;

export class HarvestContact {
  readonly impacts;
  readonly contacts: ContactDetails;
  private lastSwing = -Infinity;
  private readonly remotePose = new AnimState();
  private readonly found = new Found();
  private readonly recent = Array.from({ length: 32 }, () => ({ ref: -1, tick: -Infinity, dx: 0, dz: 1 }));
  private next = 0;
  private readonly predictions = Array.from({ length: 4 }, () => ({ node: -1, tick: -Infinity, x: 0, y: 0, z: 0 }));
  private predicted = 0;
  private readonly watched = new Map<number, number>();
  private cleaned = 0;
  private watchedAt = -Infinity;
  private readonly dir = new Float64Array(3);

  private readonly app: GameApp;

  constructor(app: GameApp, f: AppFrame, shots: Shots) {
    this.app = app;
    this.impacts = strikes(f, shots);
    this.contacts = new ContactDetails(f);
  }

  step(f: AppFrame): void {
    const s = f.session, b = s.own, held = b.held, w = f.reg.weapon[held] ?? FISTS;
    if (f.alive && s.driving < 0 && !s.airCamera.id && f.holding < 0 && !b.seat && !b.sportGrip && b.act === ACT_SWING && w.kind !== W_THROWN) {
      const start = s.simTick - b.actTicks, bite = contactTick(w);
      if (start !== this.lastSwing && b.actTicks >= bite) {
        this.lastSwing = start;
        this.cast(f, true, s.bodyKind, held, b.x, b.y + f.eyeNow, b.z, s.ownYaw, s.ownPitch, start + bite);
      }
    }
    while (s.strikes.count) this.confirm(f, s.strikes.shift()!);
    this.others(f);
  }

  private others(f: AppFrame): void {
    const r = f.remote, s = f.session, self = handleIndex(s.ownHandle);
    if (this.app.governor.level > 0) return;
    const field = s.nodeField;
    for (let i = 0; field && i < s.events.length; i++) {
      const ev = s.events[i]!;
      if (ev.kind !== EVENT_HAND_PICK) continue;
      const chunk = ev.id >>> 16, slot = ev.id & 65535, kind = field.standing(chunk, slot);
      if (!kind) continue;
      const table = field.store.chunks[chunk]!, x = table.x[slot]!, y = table.y[slot]!, z = table.z[slot]!;
      const dx = f.bx - x, dz = f.bz - z, length = Math.hypot(dx, dz) || 1;
      this.surface(f, ev.id, kind, 0, x, y, z, dx / length, 0, dz / length, false, true);
    }
    if (Math.floor(r.tick) === this.watchedAt) return;
    this.watchedAt = Math.floor(r.tick);
    if (r.tick >= this.cleaned + 30 || r.tick < this.cleaned) {
      for (const [id, at] of this.watched) if (Math.abs(r.tick - at) > 30) this.watched.delete(id);
      this.cleaned = r.tick;
    }
    for (let i = 0; i < r.count; i++) {
      const word = r.anim[i]!, id = r.id[i]!;
      const action = (word >>> ANIM_ACTION_SHIFT) & 7;
      if ((action !== ACT_SWING && action !== ACT_PICK) || id === self || r.seat[i]) continue;
      const x = r.x[i]!, y = r.y[i]!, z = r.z[i]!, kind = r.kind[i]!;
      if ((x - f.bx) ** 2 + (y - f.by) ** 2 + (z - f.bz) ** 2 > HARVEST_SEEN ** 2 || !survivorKind(f.reg, kind)) continue;
      const st = this.remotePose, held = r.gear[i * GEAR_COUNT + GEAR_HELD]!, w = f.reg.weapon[held] ?? FISTS;
      st.unpack(word, r.cue[i]!, r.emote[i]!, r.react[i]!);
      if ((st.action & 7) !== ACT_SWING || st.dead || st.out || st.sportGrip || w.kind === W_THROWN) continue;
      const age = actElapsed(st, r.tick), tick = Math.round(r.tick - age) + contactTick(w);
      if (r.tick < tick || r.tick - tick >= SWING_TICKS / 2 || this.watched.get(id) === tick) continue;
      this.watched.set(id, tick);
      this.cast(f, false, kind, held, x, y + stanceEye(f.reg.move[kind]!, st.stance), z, r.yaw[i]!, st.pitch * Math.PI / (2 * PITCH_STEPS), tick);
    }
  }

  private cast(f: AppFrame, own: boolean, body: number, held: number, ox: number, oy: number, oz: number, yaw: number, pitch: number, tick: number): void {
    const field = f.session.nodeField, w = f.reg.weapon[held] ?? FISTS;
    const reach = (w.kind === W_GUN || w.kind === W_BOW) ? f.reg.blowReach[held]! : f.reg.reach[held && f.reg.weapon[held] ? held : body]!;
    lookDirection(Math.round(yaw * 32768 / Math.PI) & 65535, Math.round(pitch * 32768 / Math.PI), this.dir);
    const dx = this.dir[0]!, dy = this.dir[1]!, dz = this.dir[2]!;
    const hit = castWorld(f.world, ox, oy, oz, dx, dy, dz, reach);
    const ref = rayHit.ref, far = hit === HIT_NONE ? reach : rayHit.t;
    if (own) {
      const r = f.remote;
      let closest = far;
      for (let i = 0; i < r.count; i++) {
        const k = r.kind[i]!, radius = f.reg.bodyRadius[k]!;
        if (r.id[i] === handleIndex(f.session.ownHandle) || !f.reg.move[k] || radius <= 0) continue;
        const x = r.x[i]!, y = r.y[i]!, z = r.z[i]!;
        const t = rayBox(ox, oy, oz, dx, dy, dz, x - radius, y, z - radius, x + radius, y + f.reg.bodyHeight[k]!, z + radius);
        if (t > 0 && t < closest) closest = t;
      }
      if (closest < far) {
        this.react(f, "flesh", tick, closest);
        this.remember(0, tick, 0, 0, 0);
        return;
      }
    }
    if (hit !== HIT_NODE || !field) return;
    const kind = field.standing(ref >>> 16, ref & 65535), def = f.reg.defs[kind];
    if (def?.type !== "node" || !def.material) return;
    const x = ox + dx * far, y = oy + dy * far, z = oz + dz * far;
    if (own) {
      this.remember(kind, tick, x, y, z);
      this.react(f, def.material === "stone" ? "stone" : def.material === "wood" ? "wood" : "plant", tick, far);
    }
    this.surface(f, ref, kind, held, x, y, z, -dx, -dy, -dz, own, false);
  }

  private react(f: AppFrame, material: "wood" | "stone" | "plant" | "flesh", tick: number, distance: number): void {
    const eye = f.scene.characters.eye;
    eye.strikeAt = tick; eye.strikeMaterial = material; eye.strikeDistance = distance;
    if (f.settings.viewKick && material !== "plant") this.app.sight.struck(f.nowMs, (material === "stone" ? 1.5 : .6) * Math.PI / 180);
  }

  private remember(node: number, tick: number, x: number, y: number, z: number): void {
    const p = this.predictions[this.predicted++ % this.predictions.length]!;
    p.node = node; p.tick = tick; p.x = x; p.y = y; p.z = z;
  }

  private confirm(f: AppFrame, hit: NodeStrike): void {
    if (!f.alive || f.session.driving >= 0 || f.session.airCamera.id) return;
    f.hud.combat.harvest?.strike(hit, f.sceneMs);
    if (hit.node && !hit.refused) this.app.feedback.node(f.sceneMs);
    let closest = SWING_TICKS, match = -1;
    if (!hit.picked) for (let i = 0; i < this.predictions.length; i++) {
      const p = this.predictions[i]!, dt = Math.abs(p.tick - hit.tick);
      if (dt < closest && p.node === hit.node && (hit.node === 0 || Math.hypot(p.x - hit.x, p.y - hit.y, p.z - hit.z) < 1.2)) {
        closest = dt; match = i;
      }
    }
    if (match >= 0) {
      const p = this.predictions[match]!;
      if (hit.refused && f.scene.characters.eye.strikeAt === p.tick) f.scene.characters.eye.strikeMaterial = null;
      p.node = -1;
      return;
    }
    if (f.session.serverTick - hit.tick >= SWING_TICKS) return;
    if (!hit.node) {
      // After this swing's recovery an old hit would kick the next swing.
      if (f.session.tickClock - hit.tick < SWING_TICKS - FISTS.strikeTick) this.react(f, "flesh", hit.tick, .65);
      return;
    }
    const field = f.session.nodeField;
    const x = hit.x, y = hit.y, z = hit.z;
    const ox = f.session.own.x, oy = f.session.own.y + f.eyeNow, oz = f.session.own.z, length = Math.hypot(ox-x, oy-y, oz-z) || 1;
    let ref = -1, nearest = Infinity;
    if (field) {
      const n = field.store.query(x - .1, z - .1, x + .1, z + .1, this.found);
      for (let i = 0; i < n; i++) {
        const candidate = this.found.refs[i]!, slot = candidate & 65535, c = field.store.chunks[candidate >>> 16]!;
        if (field.forms.kind[c.kind[slot]!] !== hit.node) continue;
        const d = Math.hypot(c.x[slot]! - x, c.z[slot]! - z);
        if (d < nearest) { ref = candidate; nearest = d; }
      }
    }
    this.surface(f, ref, hit.node, f.session.own.held, x, y, z, (ox-x)/length, (oy-y)/length, (oz-z)/length, true, hit.picked);
  }

  private surface(f: AppFrame, ref: number, kind: number, held: number, x: number, y: number, z: number, nx: number, ny: number, nz: number, own: boolean, pick: boolean): void {
    const def = f.reg.defs[kind], field = f.session.nodeField;
    if (def?.type !== "node") return;
    if (pick && ref >= 0 && field) {
      const c = field.store.chunks[ref >>> 16]!, slot = ref & 65535;
      y = c.y[slot]! + field.forms.halfY[c.kind[slot]!]!;
    }
    const shown = this.impacts.blow(kind, held, x, y, z, nx, ny, nz, f.sceneMs, own, pick ? "pick" : "swing");
    if (!own && !shown) return;
    if (ref >= 0 && (def.material === "wood" || def.material === "plant")) {
      f.scene.shakeNode(ref, nx, nz, f.sceneMs);
      const recent = this.recent[this.next++ % this.recent.length]!;
      recent.ref = ref; recent.tick = f.session.serverTick; recent.dx = -nx; recent.dz = -nz;
    }
    this.app.sounds?.build.nodeStrike(kind, x, y, z);
  }

  fallDirection(ref: number, tick: number): { dx: number; dz: number } | null {
    for (let i = 1; i <= this.recent.length; i++) {
      const r = this.recent[(this.next + this.recent.length - i) % this.recent.length]!;
      if (r.ref === ref && Math.abs(tick - r.tick) < SWING_TICKS * 2) return r;
    }
    return null;
  }
}
