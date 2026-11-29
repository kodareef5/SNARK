// A teleport's show as a sheet (client/core/render/passes/teleports.ts): its beats at the pad left, at the pad come to,
// and of the far pad's shaft from afar, from messages made here. Each frame is drawn as a client draws it, thirty a
// second, and the beats are put side by side.
//
//   bun run snap -- --teleport [--graphics high] [--at -100,-18,-6,-2,0,5,18] [--size 400x300] [--out FILE]
//   bun run snap -- --teleport --real [--graphics high]   a real trip on a real server (teleportReal)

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
import { Rasterizer } from "./raster.ts";
import { drawUi } from "./ui.ts";
import type { FramePacket } from "../../client/core/render/packet.ts";
import { takeTeleports } from "../../client/core/teleport/told.ts";
import { corePack } from "../../tests/fixtures/pack.ts";
import "../../client/core/teleport-late.ts";
import { goTo, onPad, pad, padCamp, stand } from "../../tests/fixtures/teleport.ts";
import { pos, put, screen, survivor, tame, type ScreenHarness } from "../../tests/kit/kit.ts";
import type { ClientSession } from "../../client/core/session.ts";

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
      lines.push(`${row.name} T${u >= 0 ? "+" : ""}${u}: ${pass.cards.count} cards, ${pass.particles} particles, ${pass.flashing} flashes`);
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

/**
 * A real trip on a real server (`bun run snap -- --teleport --real`): ada of Ridge with a tame raptor and a dodo and eve
 * on pad A, a stranger of another tribe standing on A who stays, pad B 60 m off. Each row is a client's own frame:
 * a watcher beside A, one beside B, and eve, who goes. Each beat is taken when that client shows it.
 */
export function teleportReal(arg: (name: string) => string | undefined): void {
  const [w, h] = (arg("size") ?? "400x300").split("x").map(Number) as [number, number];
  const tier = (arg("graphics") ?? "high") as "high";
  const moments = (arg("at") ?? "-100,-18,-6,-2,0,5,18").split(",").map(Number);
  const c = padCamp({ tribe: "Ridge", god: true });
  const H = c.h as ScreenHarness, ada = c.ada;
  // Every frame of every client's screen hands its uploads to that client's rasterizer, from its first.
  const rasters = new Map<ClientSession, Rasterizer>();
  const run = H.run.bind(H);
  H.run = (ms, eachFrame) => run(ms, (now) => {
    for (const [s, view] of H.screens) {
      if (!view.packet || !s.world) continue;
      let r = rasters.get(s);
      if (!r) rasters.set(s, (r = new Rasterizer(w, h, corePack(), s.world.hf)));
      uploadOnly(r, view.packet);
    }
    eachFrame?.(now);
  });
  const a = pad(H, ada, c.at), b = pad(H, ada, { x: c.at.x + 60, z: c.at.z });
  const A = onPad(H, a), B = onPad(H, b);
  // Back by A, so eve joins her tribe there.
  put(H, ada, { x: A.x, z: A.z - 14 });
  const eve = survivor(H, "eve", { tribe: "Ridge", screen: true, god: true, at: { x: A.x, z: A.z - 15 } });
  const bea = survivor(H, "bea", { tribe: "Other", god: true, at: { x: A.x + 30, z: A.z - 30 } });
  tame(H, ada, "raptor", { at: onPad(H, a, 3.5, 2) });
  tame(H, ada, "dodo", { at: onPad(H, a, -3, 3) });
  stand(H, ada, a, 1, -1);
  stand(H, eve, a, -1.5, 0.5);
  stand(H, bea, a, 5, -4);
  const watchA = survivor(H, "wat", { screen: true, god: true, at: { x: A.x - 8, z: A.z - 15 } });
  const watchB = survivor(H, "wes", { screen: true, god: true, at: { x: B.x - 8, z: B.z - 15 } });
  const rows = [
    { name: "a watcher beside pad A", s: watchA, at: A, eye: true },
    { name: "a watcher beside pad B", s: watchB, at: B, eye: true },
    { name: "eve, who goes", s: eve, at: null, eye: false },
  ];
  for (const r of rows) {
    const view = screen(H, r.s);
    view.width = w;
    view.height = h;
    view.app.ui.settings.tier = tier;
    view.app.ui.settings.steady = false;
    // The watchers look from the eye; eve from behind, so her own body is seen go.
    view.app.ui.settings.thirdPerson = !r.eye;
    view.app.view.thirdPerson = !r.eye;
  }
  const aim = (): void => {
    for (const r of rows) {
      if (!r.at) continue;
      const p = pos(H, r.s), ctl = screen(H, r.s).app.controls;
      ctl.yaw = Math.atan2(r.at.x - p.x, r.at.z - p.z);
      ctl.pitch = Math.atan2(r.at.y + 1.2 - (p.y + 1.6), Math.hypot(r.at.x - p.x, r.at.z - p.z));
    }
    // Eve looks across the pad toward where she will stand, and keeps her look as she goes.
    const e = screen(H, eve).app.controls;
    e.yaw = 0.35;
    e.pitch = -0.12;
  };
  const each = (): void => aim();
  H.run(1500, each);
  takeTeleports(ada);
  const code = goTo(H, ada, a);
  const begin = takeTeleports(ada).find((m) => m.op === TP_BEGIN);
  if (!begin) throw new Error(`no teleport began (${code})`);
  const T = begin.at;
  const [W, Hh] = [w * moments.length, h * rows.length];
  const pixels = new Uint8ClampedArray(W * Hh * 4);
  const lines: string[] = [];
  const next = rows.map(() => 0);
  for (let guard = 0; guard < 4000 && next.some((n) => n < moments.length); guard++) {
    H.run(1000 / 60, each);
    rows.forEach((r, k) => {
      if (next[k]! >= moments.length) return;
      const u = moments[next[k]!]!, s = r.s, view = screen(H, s);
      const shown = r.eye ? s.shown : s.renderClock;
      if (shown < T + u || !view.packet) return;
      const raster = rasters.get(s)!;
      raster.render(view.packet);
      drawUi(raster.color, w, h, view.app.ui.frame);
      const col = next[k]!++;
      for (let py = 0; py < h; py++) pixels.set(raster.color.subarray(py * w * 4, (py + 1) * w * 4), ((k * h + py) * W + col * w) * 4);
      label(pixels, W, u === 0 ? "T" : u < 0 ? `T${u}` : `T+${u}`, col * w + 6, k * h + 6);
      const pass = view.app.scene?.teleportPass;
      lines.push(`${r.name} T${u >= 0 ? "+" : ""}${u} (shown ${shown.toFixed(1)}): ${pass?.cards.count ?? 0} cards, ${pass?.particles ?? 0} particles, ${pass?.flashing ?? 0} flashes, ${view.packet.drawCount} draws`);
    });
  }
  rows.forEach((r, k) => label(pixels, W, `${r.name}, ${tier}`, 6, (k + 1) * h - 22));
  const out = resolve(arg("out") ?? `var/teleport/real-${tier}.png`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, encodePng(W, Hh, pixels));
  console.log(out);
  console.log(`moved ${H.host.teleports.moved}, bodies ${H.host.teleports.bodies}, last ${JSON.stringify(H.host.teleports.last)}`);
  for (const line of lines) console.log(line);
}

/** Takes a frame's uploads into the rasterizer without drawing it, as snap's settle does. */
function uploadOnly(raster: Rasterizer, packet: FramePacket): void {
  if (!(packet.uploads.length + packet.drops.length + packet.assetUploads.length + packet.assetDrops.length + packet.texUploads.length + packet.texDrops.length)) return;
  const counts = [packet.drawCount, packet.tileCount, packet.casterCount, packet.cascadeCount] as const;
  packet.drawCount = packet.tileCount = packet.casterCount = packet.cascadeCount = 0;
  raster.render(packet);
  [packet.drawCount, packet.tileCount, packet.casterCount, packet.cascadeCount] = counts;
}
