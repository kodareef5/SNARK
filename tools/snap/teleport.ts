// A teleport's show as a sheet (client/core/render/passes/teleports.ts): its beats at the pad left, at the pad come to,
// and of the far pad's shaft from afar, from messages made here. Each frame is drawn as a client draws it, thirty a
// second, and the beats are put side by side.
//
//   bun run snap -- --teleport [--graphics high] [--at -100,-18,-6,-2,0,5,18] [--size 400x300] [--out FILE]

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { TeleportPass } from "../../client/core/render/passes/teleports.ts";
import { Shows } from "../../client/core/teleport/show.ts";
import { EMOTE_NUMBER } from "../../shared/anim/emotes.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { TP_BEGIN, TP_GO, TP_LOCK, TP_LOCK_TICKS, TP_LOOK_PAD, teleportMessage } from "../../shared/net/teleport.ts";
import type { ProvingView } from "../snap.ts";
import { label } from "../snap.ts";
import { encodePng } from "./png.ts";

const AT = 20_000;
const R = 6;
/** The pads: the one left on the plaza's grass, the one come to beyond it. */
const FROM = { x: 236, z: 372 };
const TO = { x: 206, z: 386 };

interface Body {
  id: number;
  kind: string;
  x: number;
  z: number;
  yaw: number;
  /** Listed, and whether it goes. */
  goes: boolean;
  listed: boolean;
  out: number;
}

/** Three survivors and a grazer wholly on the pad, a survivor half off it who is not listed. */
const BODIES: Body[] = [
  { id: 2001, kind: "core:survivor", x: -1.4, z: 0.4, yaw: Math.PI, goes: true, listed: true, out: 0 },
  { id: 2002, kind: "core:survivor", x: 1.2, z: -0.6, yaw: Math.PI + 0.4, goes: true, listed: true, out: 1 },
  { id: 2003, kind: "core:survivor", x: 0.2, z: 2.2, yaw: Math.PI - 0.3, goes: true, listed: true, out: 2 },
  { id: 2004, kind: "core:grazer", x: 3.2, z: 2.6, yaw: 2.2, goes: true, listed: true, out: -1 },
  { id: 2005, kind: "core:survivor", x: 4.6, z: -3.6, yaw: Math.PI - 0.8, goes: false, listed: false, out: -1 },
];

function setUp(view: ProvingView): { pass: TeleportPass; shows: Shows } {
  const shows = new Shows(), hf = view.hf;
  const m = teleportMessage();
  m.op = TP_BEGIN; m.id = 1; m.look = TP_LOOK_PAD; m.at = AT; m.charge = 120; m.count = 4; m.radius = R; m.name = "North Ridge";
  Object.assign(m.from, { x: FROM.x, y: hf.heightAt(FROM.x, FROM.z), z: FROM.z, yaw: 0 });
  Object.assign(m.to, { x: TO.x, y: hf.heightAt(TO.x, TO.z), z: TO.z, yaw: 0 });
  shows.read(m, AT - 120);
  m.op = TP_LOCK;
  m.ids.push(...BODIES.filter((b) => b.listed).map((b) => b.id).sort((a, b) => a - b));
  shows.read(m, AT - TP_LOCK_TICKS);
  m.op = TP_GO;
  m.went.push(...BODIES.filter((b) => b.listed).sort((a, b) => a.id - b.id).map((b) => b.goes));
  shows.read(m, AT);
  const pass = new TeleportPass(view.scene.assets, view.reg, shows);
  view.scene.teleportPass = pass;
  view.scene.characters.stretch = pass.stretchRows;
  return { pass, shows };
}

/** The bodies at tick `t`: on the pad left until the move, then those that went on the pad come to, playing what the server sets. */
function place(view: ProvingView, t: number): void {
  const r = view.remote, st = new AnimState();
  r.count = 0;
  for (const b of BODIES) {
    const there = t >= AT && b.goes;
    const x = (there ? TO.x : FROM.x) + b.x, z = (there ? TO.z : FROM.z) + b.z;
    const n = r.count++;
    r.id[n] = b.id; r.kind[n] = view.reg.index.get(b.kind)!;
    r.x[n] = x; r.y[n] = view.hf.heightAt(x, z); r.z[n] = z; r.yaw[n] = b.yaw;
    r.flags[n] = 1; r.anim[n] = 0; r.cue[n] = 0; r.seat[n] = 0; r.hasLook[n] = 0; r.span[n] = 0; r.grown[n] = 0;
    st.unpack(0);
    if (b.out >= 0 && t >= AT - TP_LOCK_TICKS) {
      st.emote = EMOTE_NUMBER.get(t >= AT ? `teleport_in_${b.out}` : `teleport_out_${b.out}`)!;
      st.emoteStart = (t >= AT ? AT : AT - TP_LOCK_TICKS) & 0xffff;
    }
    r.emote[n] = st.packEmote();
  }
}

/** Where the eye stands for each row, and what it looks at. */
const ROWS = [
  { name: "at the pad left", eye: [FROM.x + 8, 5.5, FROM.z - 7], at: [FROM.x, 0.8, FROM.z] },
  { name: "at the pad come to", eye: [TO.x + 3, 6, TO.z - 10], at: [TO.x, 0.8, TO.z] },
  { name: "the far pad from 160 m", eye: [TO.x + 40, 10, TO.z - 155], at: [TO.x, 12, TO.z] },
] as const;

export function teleportSheet(view: ProvingView, w: number, h: number, moments: readonly number[]): { width: number; height: number; pixels: Uint8ClampedArray; lines: string[] } {
  const { scene, cam, remote, raster, hf } = view;
  const { pass } = setUp(view);
  cam.aspect = w / h;
  const [W, H] = [w * moments.length, h * ROWS.length];
  const pixels = new Uint8ClampedArray(W * H * 4);
  const lines: string[] = [];
  ROWS.forEach((row, r) => {
    const [ex, ey, ez] = row.eye, [ax, ay, az] = row.at;
    cam.x = ex; cam.z = ez; cam.y = hf.heightAt(ex, ez) + ey;
    const ty = hf.heightAt(ax, az) + ay;
    cam.yaw = Math.atan2(ax - cam.x, az - cam.z);
    cam.pitch = Math.atan2(ty - cam.y, Math.hypot(ax - cam.x, az - cam.z));
    let t = AT - 130;
    moments.forEach((u, col) => {
      // Every tick up to the beat, so what keeps time by the frame's clock has had its frames.
      while (t < AT + u - 1e-6) {
        t = Math.min(AT + u, t + 1);
        scene.now += 1000 / 30;
        remote.tick = pass.tick = pass.ownTick = t;
        place(view, t);
        raster.take(scene.build(cam, remote));
      }
      raster.render(scene.packet);
      for (let py = 0; py < h; py++) pixels.set(raster.color.subarray(py * w * 4, (py + 1) * w * 4), ((r * h + py) * W + col * w) * 4);
      label(pixels, W, u === 0 ? "T" : u < 0 ? `T${u}` : `T+${u}`, col * w + 6, r * h + 6);
      lines.push(`${row.name} T${u >= 0 ? "+" : ""}${u}: ${pass.cards.count} cards, ${pass.particles} particles, ${pass.gems} flashes`);
    });
    label(pixels, W, `${row.name}, ${scene.assets.tier.name}`, 6, (r + 1) * h - 22);
  });
  return { width: W, height: H, pixels, lines };
}

/** `bun run snap -- --teleport`: the sheet as a PNG under var/teleport, and what each beat held. `provingView` is snap.ts's. */
export function teleportSnap(arg: (name: string) => string | undefined, provingView: (width: number, height: number) => ProvingView): void {
  const [w, h] = (arg("size") ?? "400x300").split("x").map(Number) as [number, number];
  const view = provingView(w, h);
  view.scene.assets.tier = tierOf(arg("graphics") ?? "high");
  view.scene.viewHeight = h;
  view.scene.hour = Number(arg("hour") ?? 17);
  const moments = (arg("at") ?? "-100,-18,-6,-2,0,5,18").split(",").map(Number);
  const sheet = teleportSheet(view, w, h, moments);
  const out = resolve(arg("out") ?? `var/teleport/beats-${view.scene.assets.tier.name}.png`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, encodePng(sheet.width, sheet.height, sheet.pixels));
  console.log(out);
  for (const line of sheet.lines) console.log(line);
}
