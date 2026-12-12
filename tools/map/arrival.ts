// bun tools/map/arrival.ts [--tier high|medium] [--dist client/dist] [--out var/arrival] [--profile]
// One page jumps from Miami's shop to the water at 1080p. --profile records the renderer's CPU time and saves Chrome's samples.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { READ_FRAME, groupCosts } from "./composition.ts";
import { PASSES } from "../../client/core/passes.ts";
import { DEV_CONFIG, startServer } from "../../server/main.ts";
import { loadConfigFolder } from "../../server/settings/config.ts";
import { MODE_GHOST } from "../../shared/sim/character.ts";
import { gameBrowser, until } from "../bench/driving-browser.ts";
import { holdHour } from "../bench/gpu.ts";

interface View { name: string; x: number; z: number; up: number; look: [number, number, number] }
interface Frame {
  at: number; interval: number; app: number; ui: number; upload: number; submit: number; total: number;
  draws: number; triangles: number; rockBytes: number; tier: string; width: number; height: number; share: number; level: number;
  x: number; y: number; z: number; yaw: number; pitch: number;
  planMs?: number; sweep: number; crowns: number; fading: number; squeeze: number; cast: number;
  cpu?: {
    began: number; setup: number; draw: number; passes: Record<string, number>; starts: Record<string, number>;
    slowGl: { name: string; at: number; ms: number }[]; cold: string[];
  };
}

// The page clock includes driver waits. Time the calls the renderer makes without issuing a query or a fence.
export const ARRIVAL_PROFILE = `(async () => {
  const app = snarkTrip.app, port = await app.debugPort(), cpu = port.passCpu(true);
  const names = ${JSON.stringify(PASSES)}, cold = port.page().cold;
  if (!cpu || names.length !== cpu.ms.length) throw new Error("The renderer has different passes");
  const gl = document.querySelector("canvas").getContext("webgl2");
  const slow = [];
  for (const name of [
    "getError", "getSyncParameter", "clientWaitSync", "waitSync", "readPixels", "fenceSync",
    "compileShader", "linkProgram", "getProgramParameter", "getShaderParameter", "getUniformLocation", "getUniformBlockIndex", "checkFramebufferStatus",
    "bufferData", "bufferSubData", "texImage2D", "texImage3D", "texSubImage2D", "texSubImage3D",
    "compressedTexSubImage2D", "compressedTexSubImage3D", "generateMipmap", "blitFramebuffer"
  ]) {
    const call = gl[name];
    if (!call) continue;
    gl[name] = function() {
      const at = performance.now(), result = call.apply(this, arguments), ms = performance.now() - at;
      if (ms >= 1) slow.push({ name, at, ms });
      return result;
    };
  }
  const drawn = app.drawn;
  let seen = cold.length;
  app.drawn = function() {
    drawn.apply(this, arguments);
    const passes = {}, starts = {};
    let setup = cpu.ended - cpu.began;
    for (let k = 0; k < names.length; k++) {
      if (!Number.isFinite(cpu.start[k])) continue;
      passes[names[k]] = cpu.ms[k];
      starts[names[k]] = cpu.start[k];
      setup = Math.min(setup, cpu.start[k]);
    }
    arrival.at(-1).cpu = { began: cpu.began, setup, draw: cpu.ended - cpu.began, passes, starts,
      slowGl: slow.splice(0), cold: cold.slice(seen) };
    seen = cold.length;
  };
  return true;
})()`;

// The interval ends when this frame starts. The preceding frame did the work during it.
export function arrivalStats<T extends Pick<Frame, "at" | "interval">>(frames: readonly T[], previous?: T) {
  if (!frames.length) throw new Error("No frames recorded");
  const intervals = frames.map((f) => f.interval).sort((a, b) => a - b);
  const worst = intervals.at(-1)!;
  const i = frames.findIndex((f) => f.interval === worst);
  const at = (share: number) => intervals[Math.floor(share * intervals.length)]!;
  return { count: frames.length, median: at(0.5), p99: at(0.99), worst, at: frames[i]!.at, preceding: frames[i - 1] ?? previous ?? null };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    tier: { type: "string", default: "high" }, dist: { type: "string", default: "client/dist" },
    route: { type: "string", default: "jump" }, control: { type: "boolean" }, timing: { type: "boolean" },
    out: { type: "string", default: "var/arrival" }, profile: { type: "boolean" },
  } });
  const tier = values.tier, out = resolve(values.out!);
  if (tier !== "high" && tier !== "medium") throw new Error("Use --tier high or medium");
  const move = values.route!;
  if (!["jump", "turn", "pan", "rise"].includes(move)) throw new Error("Use --route jump, turn, pan or rise");
  mkdirSync(out, { recursive: true });
  const route = JSON.parse(readFileSync("assets/source/maps/miami/look/route.json", "utf8")) as { hour: number; views: View[] };
  const server = startServer({ dev: true, port: 0, config: loadConfigFolder(DEV_CONFIG, []).rules, map: resolve("var/maps/miami.snmap"), clientDir: resolve(values.dist!) });
  const clock = holdHour(server, route.hour);
  let browser: Awaited<ReturnType<typeof gameBrowser>> | undefined;
  try {
    browser = await gameBrowser(server, "viewer", new URLSearchParams({ trip: "1" }));
    const { tab, client } = browser;
    await tab.send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    await until(() => tab.value("!!globalThis.snarkTrip?.app?.scene"), "first frame");
    // Submit is elapsed time in the shell after UI, less uploads. It includes any wait on the driver.
    const renderer = await tab.value<string>(`(() => {
      const a = snarkTrip.app, drawn = a.drawn;
      a.session.text("enablecheats");
      a.ui.settings.tier = "${tier}";
      window.arrival = [];
      const b = a.scene.budget, frame = a.frame;
      if (${!!values.control}) b.planning = false;
      let measured, planMs;
      a.frame = function(now) {
        if (${!!values.timing} && b.cost && measured !== b.cost) {
          measured = b.cost;
          const plan = measured.bonus;
          measured.bonus = function() {
            const before = performance.now();
            const result = plan.apply(this,arguments);
            planMs = performance.now() - before;
            return result;
          };
        }
        planMs = undefined;
        const r = window.motion;
        if (r) {
          r.at ??= now;
          r.t = r.duration ? Math.min(1,(now-r.at)/r.duration) : 1;
          a.controls.yaw = r.yaw + (r.target-r.yaw)*r.t;
          a.controls.pitch = r.pitch + (r.end-r.pitch)*r.t;
        }
        return frame.apply(this,arguments);
      };
      a.drawn = function(p, total, width, height, upload, build) {
        drawn.apply(this, arguments);
        const m = this.shellMarks, {x, y, z} = this.session.own, {yaw, pitch} = this.controls;
        arrival.push({at: this.nowMs, interval: this.interval, app: m[2]-m[1], ui: m[3]-m[2], upload, submit: total-build-upload, total,
          draws: p.drawCount, triangles: p.triangles, rockBytes: p.rockBytes, tier: p.tier.name, width, height, share: this.governor.share, level: this.governor.level,
          x, y, z, yaw, pitch, planMs, sweep: window.motion?.t ?? 0, pixels:p.share, cast:p.castTriangles,
          squeeze:b.applied ?? b.squeeze, next:b.squeeze, crowns:b.last.crowns, ambient:b.last.ambient,
          cost:b.cost && {ready:b.cost.ready,base:b.cost.base,double:b.cost.double,full:b.cost.full,cells:b.cost.cells,scanned:b.cost.scanned},
          fading:0});
        const f = arrival.at(-1);
        for (let i=0;i<p.drawCount;i++) if (p.drawSwap[i]<0) f.fading+=p.drawIndexCount[i]*p.drawInstances[i]/3;
      };
      const gl = document.querySelector("canvas").getContext("webgl2"), info = gl.getExtension("WEBGL_debug_renderer_info");
      return gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
    })()`);
    console.log(renderer);
    if (values.profile) {
      const result = await tab.send("Runtime.evaluate", { expression: ARRIVAL_PROFILE, awaitPromise: true, returnByValue: true });
      if (!result.result?.value) throw new Error(result.exceptionDetails?.exception?.description ?? "Could not start pass timing");
    }
    await until(() => tab.value(`snarkTrip.app.session.admin && Math.abs(snarkTrip.app.sky.hour - ${route.hour}) < 0.05`), "daylight");
    const { world } = server.host, e = client.ent;
    const ground = (x: number, z: number) => Math.max(world.hf.heightAt(x, z), world.hf.seaLevel);
    world.ents.mode[e] = MODE_GHOST;
    for (const name of ["shop", "water"]) {
      const moving = name === "water" && move !== "jump";
      const before = name === "shop" && move !== "jump";
      const view = route.views.find((v) => v.name === (before ? "water" : name))!;
      const { x, z, look: [lx, lz, up] } = view, eye = ground(x, z) + view.up, y = eye - 1.62;
      const yaw = Math.atan2(lx - x, lz - z) - (before && move !== "rise" ? Math.PI : 0);
      const pitch = before && move === "rise" ? -1.5 : Math.atan2(ground(lx, lz) + up - eye, Math.hypot(lx - x, lz - z));
      const profile = name === "water" && values.profile;
      if (profile) {
        await tab.send("Profiler.enable");
        await tab.send("Profiler.start");
      }
      await tab.value(`(() => { const a = snarkTrip.app; arrival.splice(0, arrival.length - 1); const c = a.controls;
        if (${moving}) window.motion = {yaw:c.yaw,pitch:c.pitch,target:${yaw},end:${pitch},duration:${move === "turn" ? 0 : 250}};
        else { c.yaw = ${yaw}; c.pitch = ${pitch}; } })()`);
      world.ents.setPosition(e, x, y, z);
      world.ents.vx[e] = world.ents.vy[e] = world.ents.vz[e] = 0;
      await until(() => tab.value(`(() => { const f = arrival.at(-1); return f && (!${moving} || f.sweep === 1) && Math.hypot(f.x-${x}, f.y-${y}, f.z-${z}) < 0.25; })()`), name);
      await Bun.sleep(before ? 8500 : name === "shop" ? 11000 : 4800);
      const mid = await tab.value<number>("arrival.length");
      const file = join(out, name + "-" + tier);
      if (profile) writeFileSync(file + ".cpuprofile", JSON.stringify((await tab.send("Profiler.stop")).profile));
      await Bun.sleep(before ? 1400 : 6500);
      const frames = await tab.value<Frame[]>("arrival");
      const exact = await tab.value<boolean>(`snarkTrip.app.session.world.hf.exactIn(${x - 32}, ${z - 32}, ${x + 32}, ${z + 32})`);
      if (!exact) throw new Error("Ground missing at " + name);
      const here = (f: Frame) => Math.hypot(f.x - x, f.y - y, f.z - z) < 0.3;
      const start = frames.findIndex((f) => here(f) && (!moving || f.sweep > 0)), tail = frames.slice(mid);
      if (start < 0 || start >= mid || tail.some((f) => !here(f) || Math.cos(f.yaw - yaw) < 0.99995 || Math.abs(f.pitch - pitch) > 0.01 ||
        f.width !== 1920 || f.height !== 1080 || f.tier !== tier)) throw new Error("Camera or tier mismatch at " + name);
      const entry = arrivalStats(frames.slice(start + 1, mid + 1), frames[start]), settled = arrivalStats(tail, frames[mid - 1]);
      const bill = groupCosts(await tab.value<Parameters<typeof groupCosts>[0]>(READ_FRAME));
      if (values.timing) {
        const times = frames.flatMap(f => f.planMs === undefined ? [] : [f.planMs]).sort((a,b) => a-b);
        if (times.length) console.log("Planner ms", { calls: times.length, mean: times.reduce((a,b) => a+b) / times.length,
          p99: times[Math.floor(times.length * 0.99)], max: times.at(-1) });
      }
      console.log(bill.groups, "unaccounted", bill.missing);
      writeFileSync(file + ".json", JSON.stringify({ renderer, move, bill, hour: route.hour, view, start, mid, entry, settled, frames }));
      console.log(name, { entry, settled });
      if (values.profile) console.log(name + " before the longest entry interval", JSON.stringify(entry.preceding?.cpu));
      await tab.shot(file + ".png");
      if (name === "shop") await Bun.sleep(500);
    }
  } finally {
    clearInterval(clock);
    server.stop();
    await browser?.close();
  }
  process.exit(0);
}
