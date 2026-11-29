import { CUE_DEAD, CUE_HELD } from "../../shared/anim/pose.ts";
import { rayCapsule } from "../../shared/anim/skeleton.ts";
import { TICK_DT } from "../../shared/coords.ts";
import { makeHandle } from "../../shared/ids.ts";
import { CMD_SPORT_AIM } from "../../shared/net/protocol.ts";
import { stanceHeight, MF_DOWN, MF_OUT, MODE_WALK, STANCE_PRONE } from "../../shared/sim/character.ts";
import { ACT_COOL } from "../../shared/sim/weapon.ts";
import { sportGripOf, sportCharge } from "../../shared/sim/sport-action.ts";
import {
  guideSportThrow,
  SPORT_AIM_RANGE,
  SPORT_PREVIEW_TICKS,
  sportAimScore,
  type SportTarget,
} from "../../shared/sim/sport-aim.ts";
import { sportTargetKind } from "../../shared/sim/sport-profile.ts";
import { clampSportRelease, sportLaunch, advanceSportFlight, sportWorldHit } from "../../shared/sim/sport-flight.ts";
import { youngScale } from "../../shared/sim/breeding.ts";
import type { AppFrame } from "./frame.ts";
import type { Flight } from "../../shared/sim/projectiles.ts";

interface Candidate extends SportTarget {
  handle: number;
  score: number;
}
const emptyFlight = (): Flight => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });

/** Only the local thrower predicts an arc. A lock changes the launch direction, never the camera. */
export class SportPreview {
  private handle = 0;
  private sent = 0;
  private sentAt = -Infinity;
  private cachedAt = -Infinity;
  private oldItem = -1;
  private oldGrip = -1;
  private oldAct = -1;
  private oldAssist = false;
  private oldArc = true;
  private readonly bodies: Candidate[] = [];
  private count = 0;
  private readonly ranked: Candidate[] = [];
  private readonly dots = new Float64Array((SPORT_PREVIEW_TICKS + 2) * 3);
  private marked = 0;
  private contact = false;

  private hint(f: AppFrame, refresh = false): void {
    if (this.handle === this.sent && !(refresh && this.handle && f.nowMs - this.sentAt > 400)) return;
    const target = this.handle;
    if (!f.session.command(CMD_SPORT_AIM, (w) => w.u32(target))) return;
    this.sent = target;
    this.sentAt = f.nowMs;
  }

  step(f: AppFrame): void {
    const s = f.session,
      b = s.own,
      profile = f.reg.sportBall[b.held],
      assist = f.settings.sportAssist,
      arc = f.settings.sportArc;
    if (
      !profile ||
      !f.alive ||
      b.mode !== MODE_WALK ||
      b.seat ||
      b.glide ||
      s.driving >= 0 ||
      b.stance === STANCE_PRONE ||
      b.mflags & (MF_DOWN | MF_OUT) ||
      f.holding >= 0 ||
      !s.weaponsAllowed ||
      (!assist && !arc)
    ) {
      // The predicted hand can empty before the server reaches its release marker.
      if (!profile && b.act === ACT_COOL && assist && this.handle && f.nowMs - this.sentAt < 350) return;
      this.handle = 0;
      this.hint(f);
      this.cachedAt = -Infinity;
      return;
    }
    if (b.act === ACT_COOL) return;
    const grip = sportGripOf(b, profile);
    if (
      f.nowMs - this.cachedAt >= 1000 / 30 ||
      this.oldItem !== b.held ||
      this.oldGrip !== grip ||
      this.oldAct !== b.act ||
      this.oldAssist !== assist ||
      this.oldArc !== arc
    ) {
      if (this.oldItem !== b.held) this.handle = 0;
      this.oldItem = b.held;
      this.oldGrip = grip;
      this.oldAct = b.act;
      this.oldAssist = assist;
      this.oldArc = arc;
      this.cachedAt = f.nowMs;
      const yaw = f.controls.yaw,
        pitch = f.controls.pitch,
        cp = Math.cos(pitch);
      const look = {
        x: b.x,
        y: b.y + f.eyeNow,
        z: b.z,
        dx: Math.sin(yaw) * cp,
        dy: Math.sin(pitch),
        dz: Math.cos(yaw) * cp,
      };
      const flight = sportLaunch(
        profile,
        grip,
        sportCharge(b, profile),
        b.x,
        b.y,
        b.z,
        f.eyeNow,
        Math.round((yaw * 65536) / (2 * Math.PI)),
        Math.round((pitch * 65536) / (2 * Math.PI)),
        b.vx,
        b.vy,
        b.vz,
      );
      const reach = Math.max(
        SPORT_AIM_RANGE,
        Math.hypot(flight.vx, flight.vz) * SPORT_PREVIEW_TICKS * TICK_DT + profile.radius + 1,
      );
      const fields = s.fields?.projectileShells?.(flight.x, flight.y, flight.z, reach) ?? null;
      clampSportRelease(f.world, look, flight, profile.radius, fields);
      const r = f.remote;
      r.velocity ??= new Float32Array(r.id.length * 3);
      this.count = 0;
      this.ranked.length = 0;
      for (let i = 0; i < r.count; i++) {
        const kind = r.kind[i]!,
          d = f.reg.defs[kind],
          handle = makeHandle(r.id[i]!, r.gen[i]!);
        if (
          !sportTargetKind(d) ||
          r.flags[i]! & 8 ||
          r.cue[i]! & (CUE_DEAD | CUE_HELD) ||
          handle === s.ownHandle ||
          Math.hypot(r.x[i]! - b.x, r.z[i]! - b.z) > reach + f.reg.bodyRadius[kind]!
        )
          continue;
        const t = (this.bodies[this.count++] ??= {
          ...emptyFlight(),
          height: 0,
          radius: 0,
          handle: 0,
          score: 0,
        });
        const scale = r.grown[i] ? youngScale(f.reg.birthScale[kind]!, r.span[i]!, r.grown[i]!, r.tick) : 1;
        t.handle = handle;
        t.x = r.x[i]!;
        t.y = r.y[i]!;
        t.z = r.z[i]!;
        t.vx = r.velocity?.[i * 3] ?? 0;
        t.vy = r.velocity?.[i * 3 + 1] ?? 0;
        t.vz = r.velocity?.[i * 3 + 2] ?? 0;
        t.radius = f.reg.bodyRadius[kind]! * scale;
        const move = f.reg.move[kind];
        t.height = (move ? stanceHeight(move, (r.anim[i]! >>> 8) & 3) : f.reg.bodyHeight[kind]!) * scale;
        t.score = assist ? sportAimScore(look, t, handle === this.handle) : -Infinity;
        if (Number.isFinite(t.score)) this.ranked.push(t);
      }
      const prior = this.handle;
      this.handle = 0;
      this.ranked.sort(
        (a, b) => Number(b.handle === prior) - Number(a.handle === prior) || b.score - a.score || a.handle - b.handle,
      );
      for (const t of this.ranked)
        if (guideSportThrow(flight, look, t, profile.drag, profile.radius, f.world, fields, t.handle === prior)) {
          this.handle = t.handle;
          break;
        }
      this.hint(f, true);
      this.marked = 0;
      this.contact = false;
      if (arc) {
        const next = { ...flight };
        for (let tick = 0; tick < SPORT_PREVIEW_TICKS; tick++) {
          Object.assign(next, flight);
          advanceSportFlight(next, profile.drag, TICK_DT);
          let at = sportWorldHit(f.world, flight, next, profile.radius, fields)?.fraction ?? Infinity;
          const dx = next.x - flight.x,
            dy = next.y - flight.y,
            dz = next.z - flight.z,
            length = Math.hypot(dx, dy, dz);
          for (let k = 0; k < this.count && length > 0; k++) {
            const t = this.bodies[k]!,
              r = Math.min(t.radius, t.height / 2);
            const lead = Math.min(tick * TICK_DT, 0.35);
            const tx = t.x + t.vx * lead,
              ty = t.y + t.vy * lead,
              tz = t.z + t.vz * lead;
            if (
              Math.abs(tx - flight.x) > length + t.radius + profile.radius ||
              Math.abs(tz - flight.z) > length + t.radius + profile.radius
            )
              continue;
            const d = rayCapsule(
              flight.x,
              flight.y,
              flight.z,
              dx / length,
              dy / length,
              dz / length,
              tx,
              ty + r,
              tz,
              tx,
              ty + t.height - r,
              tz,
              r + profile.radius,
            );
            if (d >= 0 && d <= length) at = Math.min(at, d / length);
          }
          if (at <= 1 || tick % 2 === 1) {
            const n = this.marked++ * 3,
              u = Math.min(1, at);
            this.dots[n] = flight.x + dx * u;
            this.dots[n + 1] = flight.y + dy * u;
            this.dots[n + 2] = flight.z + dz * u;
          }
          if (at <= 1) {
            this.contact = true;
            break;
          }
          Object.assign(flight, next);
        }
      }
    }
    if (!arc) return;
    const ghost = f.scene.predicted;
    for (let i = 0; i < this.marked; i++) {
      const end = this.contact && i === this.marked - 1,
        k = i * 3;
      ghost.arcPoint(
        this.dots[k]!,
        this.dots[k + 1]!,
        this.dots[k + 2]!,
        end,
        this.handle ? 6 : 9,
        !this.contact && i > this.marked - 5 ? 0.28 + 0.13 * (i - this.marked + 5) : 0.18,
      );
    }
  }
}
