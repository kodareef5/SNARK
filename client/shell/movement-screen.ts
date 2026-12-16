// Replays two recorded server flights through the game's WebGL renderer on the same clock.
import { WorkerPort } from "../assets/port.ts";
import { tierOf } from "../core/assets/tiers.ts";
import { fetchBytes, fetchContent, fetchText, withLandmarks } from "../core/fetched.ts";
import { Camera } from "../core/render/camera.ts";
import "../core/render/city-late.ts";
import { Scene } from "../core/render/scene.ts";
import { giveSky } from "../core/render/sky.ts";
import { RemoteSample } from "../core/session.ts";
import { GlRenderer } from "./gl.ts";
import { parseManifest } from "../../shared/pack/manifest.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { CityStatics } from "../../shared/world/city.ts";
import { mapHeightfield, parseMap, placeStatics } from "../../shared/world/mapfile.ts";
import { castWorld, rayHit } from "../../shared/world/ray.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import type { Pair } from "../core/movement-replay.ts";

const W = 544, H = 306, TOP = 64, FOOT = 64;
const delay = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

function canvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}

export async function buildPanel(spec: Pair, side: number) {
  const [bytes, manifestText] = await Promise.all([fetchBytes(fetch, "/map"), fetchText(fetch, "/assets/manifest.json")]);
  const core = parseManifest(manifestText);
  const [registry, boot, sky] = await Promise.all([
    fetchContent(fetch, spec.content), fetchBytes(fetch, "/assets/" + core.files[core.boot]!.name), fetchBytes(fetch, spec.sky),
  ]);
  giveSky(new Uint8Array(sky));
  const map = parseMap(new Uint8Array(bytes), false), hf = mapHeightfield(map);
  const { reg, manifest, pack } = await withLandmarks(fetch, map.content, registry, core, parsePack(new Uint8Array(boot)));
  const structs = new StructureStore(map.dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  placeStatics(map, structs, reg);
  for (const p of spec.pieces) structs.add(reg.index.get(p.id)!, p.x, p.y, p.z, Math.round(p.yaw * 65536 / (2 * Math.PI)), 0, 10000);
  const world = { mapId: map.id, dims: map.dims, hf, structs, city: { statics: new CityStatics(map.dims, map.statics, reg), complete: () => true } };
  const take = spec.takes[side]!;
  const screen = canvas(W, H), remote = new RemoteSample(), cam = new Camera();
  const tier = tierOf("medium");
  const port = new WorkerPort(manifest, "assets", 0, null, matchMedia("(pointer: coarse)").matches);
  const scene = new Scene(world, reg, pack, { manifest, port });
  const gl = new GlRenderer(screen, pack, hf, manifest);
  port.onPictureFailure = () => { scene.assets.format = gl.useRgba(); };
  scene.assets.format = gl.format;
  scene.canvasWidth = W;
  scene.canvasHeight = H;
  scene.assets.tier = tier;
  scene.hour = 11;
  cam.aspect = W / H;
  cam.fovY = 0.96;
  remote.count = 1;
  remote.id[0] = take.id;
  remote.kind[0] = take.kind;
  remote.gear.set(take.gear);
  if (take.look.length) {
    remote.hasLook[0] = 1;
    remote.look.set(take.look);
  }
  let index = 0, heading = spec.yaw;
  return { scene, draw(t: number, now: number) {
    const previous = index;
    while (index + 1 < take.frames.length && take.frames[index + 1]!.t <= t + 1e-8) index++;
    const p = take.frames[index]!;
    remote.tick = p.tick;
    remote.x[0] = p.x; remote.y[0] = p.y; remote.z[0] = p.z;
    remote.yaw[0] = p.yaw; remote.anim[0] = p.anim; remote.cue[0] = p.cue; remote.flags[0] = p.flags;
    if (index !== previous && Math.hypot(p.vx, p.vz) > 2) {
      const turn = Math.atan2(p.vx, p.vz) - heading;
      heading += Math.atan2(Math.sin(turn), Math.cos(turn)) * 0.22;
    }
    const dx = -5.9 * Math.sin(heading) + 1.6 * Math.cos(heading);
    const dz = -5.9 * Math.cos(heading) - 1.6 * Math.sin(heading), dy = 3.8;
    const distance = Math.hypot(dx, dy, dz), cy = p.y + 1.16;
    const hit = castWorld(world, p.x, cy, p.z, dx / distance, dy / distance, dz / distance, distance, true);
    const ratio = hit ? Math.max(0.05, (rayHit.t - 0.25) / distance) : 1;
    cam.x = p.x + dx * ratio; cam.z = p.z + dz * ratio;
    cam.y = Math.max(cy + dy * ratio, hf.heightAt(cam.x, cam.z) + 0.35);
    const aimX = p.x + 2.3 * Math.sin(heading) - cam.x, aimZ = p.z + 2.3 * Math.cos(heading) - cam.z;
    cam.yaw = Math.atan2(aimX, aimZ);
    cam.pitch = Math.atan2(cy - cam.y, Math.hypot(aimX, aimZ));
    scene.now = now;
    gl.draw(scene.build(cam, remote));
    return { p, screen, index };
  } };
}

function overhead(spec: Pair, ink: CanvasRenderingContext2D) {
  const size = 92;
  const start = spec.takes[0].frames[0]!, sin = Math.sin(spec.yaw), cos = Math.cos(spec.yaw);
  const local = (p: {x: number; z: number}) => {
    const dx = p.x - start.x, dz = p.z - start.z;
    return { x: dx * cos - dz * sin, y: -dx * sin - dz * cos };
  };
  const gates = spec.gates.map(local), pieces = spec.pieces.map(local), tracks = spec.takes.map((take) => take.frames.map(local));
  const all = [...tracks.flat(), ...gates], xs = all.map((p) => p.x), ys = all.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const scale = (size - 18) / Math.max(5, x1 - x0, y1 - y0);
  return (side: number, index: number) => {
    ink.save();
    const left = (side + 1) * W - size - 8, top = TOP + 8;
    ink.fillStyle = "rgba(13,22,29,0.77)";
    ink.fillRect(left, top, size, size);
    ink.beginPath(); ink.rect(left, top, size, size); ink.clip();
    const X = (x: number) => left + size / 2 + (x - (x0 + x1) / 2) * scale;
    const Y = (y: number) => top + size / 2 + (y - (y0 + y1) / 2) * scale;
    ink.fillStyle = "#73818a";
    for (const p of pieces) ink.fillRect(X(p.x) - 1.6, Y(p.y) - 1.6, 3.2, 3.2);
    for (const g of gates) {
      ink.beginPath(); ink.arc(X(g.x), Y(g.y), 3.4, 0, 2 * Math.PI); ink.strokeStyle = "#eec286"; ink.stroke();
    }
    const trail = tracks[side]!, end = trail[index]!;
    ink.beginPath(); ink.moveTo(X(trail[0]!.x), Y(trail[0]!.y));
    for (let i = 1; i <= index; i++) ink.lineTo(X(trail[i]!.x), Y(trail[i]!.y));
    ink.strokeStyle = "#70e7da"; ink.lineWidth = 1.8; ink.stroke();
    ink.beginPath(); ink.arc(X(end.x), Y(end.y), 2.8, 0, 2 * Math.PI); ink.fillStyle = "white"; ink.fill();
    ink.restore();
  };
}

async function film() {
  const spec = await fetch("/pair").then((r) => r.json() as Promise<Pair>);
  const output = canvas(W * 2, TOP + H + FOOT), ink = output.getContext("2d")!;
  document.body.append(output);
  // Each viewport has its own game module state, as two independent clients would.
  const panels = await Promise.all(spec.takes.map(async (_, side) => {
    const iframe = document.createElement("iframe");
    iframe.hidden = true;
    iframe.src = "/panel";
    await new Promise<void>((ok) => { iframe.onload = () => ok(); document.body.append(iframe); });
    const win = iframe.contentWindow as Window & { make: typeof buildPanel };
    return win.make(spec, side);
  }));
  const text = (s: string, x: number, y: number, size = 16, color = "#eef4f7") => {
    ink.font = '500 ' + size + 'px system-ui, sans-serif';
    ink.fillStyle = color;
    ink.fillText(s, x, y);
  };
  const drawMap = overhead(spec, ink);
  const duration = Math.max(...spec.takes.map((v) => v.frames.at(-1)!.t));
  const warm = performance.now();
  for (let i = 0; i < 50; i++) {
    for (const p of panels) p.draw(0, 1000 + i * 33);
    await delay(25);
    if (i >= 12 && panels.every(({ scene }) => !scene.assets.residency.flying && !scene.assets.residency.waiting && scene.characters.faces.idle)) break;
    if (performance.now() - warm > 14000 && i >= 5) break;
  }
  for (let f = 0; f <= Math.ceil((duration + 1.2) * spec.fps); f++) {
    const t = f / spec.fps;
    ink.fillStyle = "#121921"; ink.fillRect(0, 0, output.width, output.height);
    text(spec.title, 14, 25, 21);
    text("Seed " + spec.seed + "   ·   " + Math.min(t, duration).toFixed(2) + " s", W * 2 - 208, 25, 16, "#bdced8");
    panels.forEach((panel, side) => {
      const take = spec.takes[side]!, last = take.frames.at(-1)!, x = side * W;
      const { screen, p, index } = panel.draw(t, 3000 + Math.min(t, last.t) * 1000);
      ink.drawImage(screen, x + 1, TOP, W - 2, H);
      drawMap(side, index);
      text(take.label, x + 14, TOP - 11, 17, "#e3b77f");
      const exit = t >= last.t && take.exitSpeed !== null;
      const speed = exit ? take.exitSpeed! : p.speed;
      text("Entry " + take.frames[0]!.speed.toFixed(1) + " m/s     " + (exit ? "Exit " : "Speed ") + speed.toFixed(1) + " m/s", x + 14, TOP + H + 24);
      const status = t >= last.t ? take.result + "  ·  " + take.seconds.toFixed(2) + " s  ·  " + take.contacts + " contacts" : "Gate " + Math.min(spec.gates.length, p.gate + 1) + " of " + spec.gates.length;
      text(status, x + 14, TOP + H + 48, 15, "#b6cbd7");
    });
    const jpeg = await new Promise<Blob>((ok, bad) => output.toBlob((b) => b ? ok(b) : bad(Error("frame capture failed")), "image/jpeg", 0.92));
    const res = await fetch("/frame/" + f, { method: "POST", body: jpeg });
    if (!res.ok) throw Error("frame " + f + " returned " + res.status);
  }
  await fetch("/done", { method: "POST" });
}

if (typeof document !== "undefined") {
  if (window.parent === window) void film().catch((e: unknown) =>
    fetch("/error", { method: "POST", body: e instanceof Error ? e.stack : String(e) }));
  else Object.assign(window, { make: buildPanel });
}
