import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { App } from "../../client/core/app.ts";
import type { FramePacket } from "../../client/core/render/packet.ts";
import { AnimState, PITCH_STEPS } from "../../shared/anim/pose.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { type PlasmaBore, plasmaPoint } from "../../client/core/plasma-flight.ts";
import { BTN_ROLL, BTN_SECONDARY, Body, breachLimb, breachLimbCount, type MoveParams } from "../../shared/sim/character.ts";
import { FakeNet } from "../../tests/fixtures/assetnet.ts";
import { gameFiles } from "../snap/files.ts";
import { encodePng } from "../snap/png.ts";
import { Rasterizer } from "../snap/raster.ts";
import { breachCourse, type CameraCrew } from "./course.ts";
import { broadside, poolAssets } from "./view.ts";

const W = 896, H = 504;
const TAU = Math.PI * 2;

function outlines(app: App, mount: number, p: MoveParams, rgba: Uint8Array, bolt?: PlasmaBore) {
  const own = app.scene?.own, r = app.remote, b = new Body(), state = new AnimState();
  if (own?.id === mount) {
    b.copy(app.session.own); b.x = own.x; b.y = own.y; b.z = own.z;
  } else {
    const i = r.id.subarray(0, r.count).indexOf(mount);
    if (i < 0) return;
    r.pose(state, i);
    b.yaw = r.yaw[i]! * 65536 / TAU; b.tilt = state.pitch * 16384 / PITCH_STEPS;
    b.x = r.x[i]!; b.y = r.y[i]!; b.z = r.z[i]!;
  }
  const pix = (x: number, y: number, color: readonly number[]) => {
    x = Math.round(x); y = Math.round(y);
    if (x >= 0 && y >= 0 && x < W && y < H) rgba.set(color, 4 * (y * W + x));
  };
  const curve = (point: (a: number) => readonly number[], color: readonly number[]) => {
    const v = [0, 0, 0]; let px = NaN, py = NaN;
    for (let j = 0; j <= 40; j++) {
      const xyz = point(j * TAU / 40);
      if (!app.cam.project(xyz[0]!, xyz[1]!, xyz[2]!, v)) { px = NaN; continue; }
      const x = v[0]! * W, y = v[1]! * H;
      const steps = Math.ceil(Math.max(Math.abs(x - px), Math.abs(y - py)));
      for (let k = 1; k <= Math.min(steps, W * 2); k++) pix(px + (x - px) * k / steps, py + (y - py) * k / steps, color);
      px = x; py = y;
    }
  };
  const sphere = (x: number, y: number, z: number, radius: number, color: readonly number[]) => {
    curve(t => [x + radius * Math.cos(t), y + radius * Math.sin(t), z], color);
    curve(t => [x, y + radius * Math.cos(t), z + radius * Math.sin(t)], color);
    curve(t => [x + radius * Math.cos(t), y, z + radius * Math.sin(t)], color);
  };
  const trunk = [248, 196, 70, 255], limb = [49, 231, 223, 255];
  const lower = b.y + p.radius, upper = b.y + p.height - p.radius;
  for (const top of [false, true]) {
    const center = top ? upper : lower, sign = top ? 1 : -1;
    curve(t => [b.x + p.radius * Math.cos(t), center, b.z + p.radius * Math.sin(t)], trunk);
    for (const side of [false, true]) curve(t => [b.x + (side ? p.radius * Math.cos(t / 2) : 0),
      center + sign * p.radius * Math.sin(t / 2), b.z + (side ? 0 : p.radius * Math.cos(t / 2))], trunk);
  }
  for (let j = 0; j < 4; j++) curve(t => [b.x + p.radius * Math.cos(j * Math.PI / 2), lower + (upper - lower) * t / TAU,
    b.z + p.radius * Math.sin(j * Math.PI / 2)], trunk);
  const tip = new Float64Array(4);
  for (let i = 0; i < breachLimbCount(p); i++) { breachLimb(b, p, i, tip); sphere(tip[0]!, tip[1]!, tip[2]!, tip[3]!, limb); }
  if (bolt) {
    const xyz = [0, 0, 0];
    curve(t => { plasmaPoint(bolt, Math.min(3, bolt.at) * t / TAU, xyz); return xyz; }, [246, 121, 233, 255]);
  }
}

type Files = Awaited<ReturnType<typeof gameFiles>>;
function views(out: string, files: Files, wanted: Set<string>): CameraCrew {
  const boot = parsePack(files.files[0]!);
  return (h, latency) => {
    const names = ["behind", "side"] as const;
    const views = names.map(name => {
      const port = new FakeNet(files.files, { keep: true, latencyMs: 0, bytesPerSecond: 1e9 });
      const session = h.join(name, { latencyMs: latency / 2, jitterMs: latency ? 5 : 0, tcp: true }, { manual: true });
      const app = new App(session, h.reg, boot, { manifest: files.manifest, port });
      app.steer = true; app.ui.settings.steady = false; app.ui.settings.tier = "high";
      app.ui.settings.thirdPerson = name === "behind";
      return { name, app, port, raster: null as Rasterizer | null, packet: null as FramePacket | null };
    });
    const [driver, side] = views, rider = driver!.app.session;
    const shots: { tick: number; i: number; mount: number; name: string }[] = [];
    const frame = (now: number) => {
      const mount = rider.driving >= 0 ? rider.driving : h.world.ents.kind.indexOf(h.reg.index.get("core:great_white_shark")!);
      broadside(h, side!.app, mount);
      if (mount >= 0 && rider.driving === mount) {
        const orbit = driver!.app.orbit;
        orbit.set(true); orbit.yaw = 0; orbit.pitch = -.12; orbit.zoom = .85;
      }
      for (const v of views) {
        v.port.advance(now); v.packet = v.app.frame(now, W, H);
        const packet = v.packet;
        if (!packet || !v.app.session.world) continue;
        v.raster ??= new Rasterizer(W, H, boot, v.app.session.world.hf, files.manifest);
        if (packet.uploads.length + packet.drops.length + packet.assetUploads.length + packet.assetDrops.length + packet.texUploads.length + packet.texDrops.length) {
          const counts = [packet.drawCount, packet.tileCount, packet.casterCount, packet.cascadeCount] as const;
          packet.drawCount = packet.tileCount = packet.casterCount = packet.cascadeCount = 0;
          v.raster.render(packet);
          [packet.drawCount, packet.tileCount, packet.casterCount, packet.cascadeCount] = counts;
          packet.uploads.length = packet.drops.length = packet.assetUploads.length = packet.assetDrops.length = packet.texUploads.length = packet.texDrops.length = 0;
        }
      }
      for (let j = shots.length - 1; j >= 0; j--) {
        const shot = shots[j]!; if (h.world.tick < shot.tick) continue;
        const v = views[shot.i]!;
        if (!v.packet || !v.raster) throw new Error(`The ${v.name} camera missed ${shot.name}`);
        const bolt = shot.name === "aimed-pulse" ? v.app.shots.flying.findLast(f => f.bore?.source.id === shot.mount)?.bore : null;
        if (shot.name === "aimed-pulse" && (!bolt || !bolt.posed || bolt.at < .5 || now - bolt.born > 220)) {
          if (h.world.tick - shot.tick > 8) throw new Error(`The ${v.name} camera missed the second posed bolt`);
          continue;
        }
        v.raster.render(v.packet);
        const pixels = new Uint8Array(v.raster.color);
        outlines(v.app, shot.mount, h.world.reg.tamedMove[h.world.ents.kind[shot.mount]!]!, pixels, bolt ?? undefined);
        writeFileSync(join(out, `${shot.name}-${v.name}.png`), encodePng(W, H, pixels));
        shots.splice(j, 1);
      }
    };
    let held = 0;
    return { session: rider, run: ms => h.run(ms, frame), input: (yaw, pitch, buttons) => {
      const app = driver!.app;
      app.controls.yaw = yaw; app.controls.pitch = pitch;
      if ((buttons ^ held) & BTN_ROLL) app.key("KeyC", !!(buttons & BTN_ROLL));
      if ((buttons ^ held) & BTN_SECONDARY) app.mouseButton(2, !!(buttons & BTN_SECONDARY));
      held = buttons;
    }, capture: (name, mount) => {
      if (!wanted.delete(name)) return;
      for (let i = 0; i < views.length; i++) shots.push({ tick: h.world.tick + (i === 0 ? 1 : 3), i, name, mount });
    } };
  };
}

export async function breachPictures(out: string, rows: string, bar: ReturnType<typeof breachCourse>) {
  const files = await gameFiles(poolAssets(out));
  const c = { depth: 8, angle: 60, rows };
  const takes = [
    { course: { ...c, hull: { kind: "core:boat", z: bar.apexZ } }, wanted: ["surge", "exit", "aimed-pulse", "apex", "clean-entry"] },
    { course: { ...c, flop: true }, wanted: ["flop"] },
    { course: { ...c, bridgeZ: bar.exitZ }, wanted: ["bridge-knock"] },
    { course: { ...c, shoreZ: bar.apexZ - 6 }, wanted: ["beached"] },
  ];
  for (const take of takes) {
    const wanted = new Set(take.wanted), result = breachCourse(take.course, views(out, files, wanted));
    if (wanted.size) throw new Error(`Missing pictures of ${[...wanted].join(", ")}: ${JSON.stringify(result)}`);
    console.log(`Captured ${take.wanted.join(", ")}`);
  }
}
