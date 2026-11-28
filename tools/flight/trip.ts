// The pilots as a player sees them, in the built client: a development world of flat ground with stone pylons stood
// in the suit's slalom, a headless Chrome that joins it as an admin, and for each act an admin's cheat, a film of
// frames with the view kept on what flies, and the path it took as the server had it. Nothing is judged here but that
// the act began and the thing moved: the lab counts; this is for looking.
//
//   bun tools/flight/trip.ts --dist <built client> [--out var/flight/trip] [--acts slalom,flee,land,glider,skate,heli]
//                            [--map flat|miami] [--canvas 1280x720@1] [--tier high]
//
// `--map miami` plays on the Miami slice, where the cars' acts belong (hurry, highway, creep, park, chase, getaway):
// Cast's drivers as an admin's cheats put them on the street, filmed and traced the same way.
//
// For each act it writes `<act>-NN.png` frames, `<act>-film.png` (the frames on one sheet), `<act>-path.json` and
// `<act>-path.png` (the path from above and its height and speed against time). The client must be built:
// `bun tools/build-client.ts --quick --dist <folder>` is enough.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Client } from "../../server/game.ts";
import { startServer } from "../../server/main.ts";
import { rowOf } from "../../server/settings/catalog.ts";
import { Rules } from "../../server/settings/rules.ts";
import { CHUNK_SIZE } from "../../shared/coords.ts";
import { F_ALIVE } from "../../shared/sim/entities.ts";
import { GROUND_CLASS } from "../../shared/world/vehicle-surface.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { wallX, wallZ } from "../../tests/fixtures/decide-scenes.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { CHROME_FLAGS, findChrome } from "../chrome.ts";
import { miamiStreets } from "../decide/streets.ts";
import { devtools } from "../map/trip.ts";

const ROOT = resolve(import.meta.dir, "../..");
const value = (flag: string, otherwise: string): string => {
  const at = process.argv.indexOf(flag);
  return at >= 0 ? process.argv[at + 1]! : otherwise;
};
const dist = resolve(value("--dist", join(ROOT, "client/dist")));
const out = resolve(value("--out", join(ROOT, "var/flight/trip")));
const [size, dprText = "1"] = value("--canvas", "1280x720@1").split("@"), [cssW, cssH] = size!.split("x").map(Number), dpr = Number(dprText);
const tier = value("--tier", "high");
const chromePath = value("--chrome", findChrome() ?? "");
if (!existsSync(join(dist, "main.js"))) throw new Error(`no built client in ${dist}: bun tools/build-client.ts --quick --dist ${dist}`);
if (!chromePath) throw new Error("no Chrome found: set CHROME or pass --chrome");
mkdirSync(out, { recursive: true });

/** An act: the cheat that starts it, how long it is watched, and the cheat that ends it. */
interface Act { say: string[]; seconds: number; end: string[]; pitch: number }
const ACTS: Record<string, Act> = {
  slalom: { say: ["flyer slalom 4"], seconds: 45, end: ["flyer clear"], pitch: -0.05 },
  bare: { say: ["flyer slalom 4 bare"], seconds: 35, end: [], pitch: -0.05 },
  flee: { say: ["flyer flee"], seconds: 8, end: [], pitch: 0 },
  land: { say: ["flyer here", "flyer land"], seconds: 10, end: ["flyer clear"], pitch: -0.1 },
  glider: { say: ["glider 60"], seconds: 32, end: [], pitch: -0.06 },
  skate: { say: ["skate show"], seconds: 45, end: ["skate stop"], pitch: -0.05 },
  heli: { say: ["helislalom 4 40"], seconds: 30, end: ["helistop"], pitch: -0.03 },
  flyto: { say: ["flyto 60"], seconds: 20, end: ["flyto stop"], pitch: -0.03 },
  hurry: { say: ["castdrive hurry"], seconds: 30, end: ["caststop all"], pitch: -0.05 },
  highway: { say: ["castdrive highway 300"], seconds: 35, end: ["caststop all"], pitch: -0.05 },
  creep: { say: ["castdrive creep"], seconds: 30, end: ["caststop all"], pitch: -0.05 },
  park: { say: ["castpark"], seconds: 45, end: ["caststop all"], pitch: -0.1 },
  parkback: { say: ["castpark back"], seconds: 50, end: ["caststop all"], pitch: -0.1 },
  chase: { say: ["castchase"], seconds: 25, end: ["caststop all"], pitch: -0.05 },
  getaway: { say: ["castgetaway"], seconds: 25, end: ["caststop all"], pitch: -0.05 },
};
/** The slalom the cheat lays for four gates a side, looking north from the world's middle: its middle and half its length and width. */
const OVAL = { x: 256, z: 256 + 8 + 6 * 4 + 6, along: 8 + 6 * 4, across: 4 + 2.5 * 4 };
const city = value("--map", "flat") === "miami";
/** The cars' acts are for the city; the pilots' for open ground. */
const CARS = ["hurry", "highway", "creep", "park", "parkback", "chase", "getaway"];
const wanted = value("--acts", Object.keys(ACTS).filter((a) => CARS.includes(a) === city).join(",")).split(",").filter((a) => a in ACTS);

const results: [string, boolean][] = [];
const hold = (what: string, ok: boolean, detail = ""): void => {
  results.push([what, ok]);
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? `: ${detail}` : ""}`);
};

const map = join(out, city ? "miami.snmap" : "flat.snmap");
writeFileSync(map, writeMap(city ? miamiStreets() : flatMap(8)));
const config = new Rules();
const refused = config.set(rowOf("NoDinos", true)!, "True", "command line");
if (refused !== "") throw new Error(refused);
const scratch = mkdtempSync(join(ROOT, "var/flight/trip-"));
const server = startServer({ dev: true, hostname: "127.0.0.1", port: 0, clientDir: dist, config, map, dbPath: join(scratch, "world.db"), noBackups: true });
const host = server.host, ents = host.world.ents;
/** In the city the watcher stands on its longest straight street, a little way in, looking along it. */
const street = { x: 0, z: 0, yaw: 0, run: 0 };
if (city) {
  const w = host.cast.cast.world, side = host.world.dims.chunksX * CHUNK_SIZE;
  const road = (x: number, z: number): boolean => x > 8 && z > 8 && x < side - 8 && z < side - 8 && w.ground(x, z) === GROUND_CLASS.ASPHALT && !w.blocked(x, z, 1.4);
  for (let z = 40; z < side - 40; z += 6) for (let x = 40; x < side - 40; x += 6) {
    if (!road(x, z)) continue;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * 2 * Math.PI, dx = Math.sin(a), dz = Math.cos(a);
      let d = 0;
      while (d < 600 && road(x + dx * (d + 3), z + dz * (d + 3))) d += 3;
      if (d > street.run) Object.assign(street, { x: x + dx * 12, z: z + dz * 12, yaw: a, run: d });
    }
  }
  // To the middle of the street's width there.
  const nx = Math.cos(street.yaw), nz = -Math.sin(street.yaw);
  let right = 0, left = 0;
  while (right < 20 && road(street.x + nx * (right + 0.5), street.z + nz * (right + 0.5))) right += 0.5;
  while (left < 20 && road(street.x - nx * (left + 0.5), street.z - nz * (left + 0.5))) left += 0.5;
  street.x += (nx * (right - left)) / 2;
  street.z += (nz * (right - left)) / 2;
  console.log(`the street: ${street.run} m straight from ${street.x.toFixed(0)}, ${street.z.toFixed(0)}, heading ${((street.yaw * 180) / Math.PI).toFixed(0)}, ${(right + left).toFixed(1)} m wide`);
}
// A pylon between each pair of the slalom's gates, across the way from one to the next, so the weaving has something to weave round.
if (!city) {
  const w = { host, world: host.world, tick: () => {} };
  for (let i = 0; i < 8; i++) {
    const t = Math.PI + ((i + 0.5) / 8) * 2 * Math.PI, u = Math.cos(t) * OVAL.along * 0.85, v = Math.sin(t) * OVAL.across * 0.85;
    const x = OVAL.x + v, z = OVAL.z + u;
    // The way runs along the oval: where that is mostly north or south the pylon lies east to west, else north to south.
    if (Math.abs(Math.sin(t)) * OVAL.along > Math.abs(Math.cos(t)) * OVAL.across) wallX(w, x - 1.5, x + 1.5, z);
    else wallZ(w, x, z - 1.5, z + 1.5);
  }
}
const chrome = Bun.spawn([chromePath, "--headless=new", ...CHROME_FLAGS, "--mute-audio", "--no-first-run", "--no-default-browser-check", "--disable-extensions", `--window-size=${cssW},${cssH}`, `--force-device-scale-factor=${dpr}`, "--remote-debugging-port=0", `--user-data-dir=${scratch}`, "about:blank"], { stdout: "ignore", stderr: "ignore" });
let page: Awaited<ReturnType<typeof devtools>> | null = null;
try {
  page = await devtools(scratch);
  const p = page;
  await p.send("Page.enable");
  await p.send("Emulation.setDeviceMetricsOverride", { width: cssW, height: cssH, deviceScaleFactor: dpr, mobile: false });
  await p.send("Page.addScriptToEvaluateOnNewDocument", { source: `globalThis.tripErrors = []; addEventListener("error", (e) => globalThis.tripErrors.push(String(e.message)));` });
  await p.send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem("snark.interface", ${JSON.stringify(JSON.stringify({ version: 2, tier, debug: false, muted: true }))})` });
  await p.send("Page.navigate", { url: `http://127.0.0.1:${server.port}/?quick=1&name=flight-trip&trip` });
  const app = "globalThis.snarkTrip?.app";
  const until = async (expression: string, ms: number): Promise<boolean> => {
    const t0 = performance.now();
    for (;;) {
      if (await p.value<boolean>(expression).catch(() => false)) return true;
      if (performance.now() - t0 > ms || chrome.exitCode !== null) return false;
      await Bun.sleep(200);
    }
  };
  const key = async (code: string, keyCode: number): Promise<void> => {
    for (const type of ["keyDown", "keyUp"]) await p.send("Input.dispatchKeyEvent", { type, code, key: code, windowsVirtualKeyCode: keyCode });
  };
  if (!(await until(`(${app}?.frames?.rows ?? 0) > 120`, 180_000))) throw new Error("the page did not draw the world");
  await Bun.sleep(2500);
  await key("Enter", 13);
  await Bun.sleep(300);
  await p.send("Input.insertText", { text: "/enablecheats" });
  await key("Enter", 13);
  hold("the session is an admin's", await until(`${app}.session.admin === true`, 20_000));
  const me = host.game.clients.find((c): c is Client => c !== null && c.pid > 0)!;
  const body = ents.pid.indexOf(me.pid);
  const say = (line: string): Promise<unknown> => p.value(`${app}.session.text(${JSON.stringify(line)})`);
  const look = (yaw: number, pitch: number): Promise<unknown> => p.value(`(() => { const c = ${app}.controls; c.yaw = ${yaw}; c.pitch = ${pitch}; return true; })()`);
  const alive = (): Set<number> => {
    const s = new Set<number>();
    for (let e = 0; e < ents.cap; e++) if ((ents.flags[e]! & F_ALIVE) !== 0) s.add(e);
    return s;
  };

  if (city) {
    await say(`tp ${street.x.toFixed(1)} ${street.z.toFixed(1)}`);
    for (let i = 0; i < 50 && Math.hypot(ents.x[body]! - street.x, ents.z[body]! - street.z) > 3; i++) await Bun.sleep(200);
    hold("the watcher stands on the street", Math.hypot(ents.x[body]! - street.x, ents.z[body]! - street.z) <= 3, `${ents.x[body]!.toFixed(0)}, ${ents.z[body]!.toFixed(0)}`);
    await Bun.sleep(1500);
  }
  let watched = -1;
  for (const name of wanted) {
    const act = ACTS[name]!;
    const before = alive();
    await look(street.yaw, act.pitch);
    await Bun.sleep(500);
    for (const line of act.say) {
      await say(line);
      await Bun.sleep(900);
      console.log(`  ${line}: ${(await p.value<string>(`${app}.ui.chat.lines.at(-1)?.text ?? ""`)) ?? ""}`);
    }
    // What the cheat made is watched, the new body that moves most in the first second; a cheat that made none acts on the one before.
    const made = [...alive()].filter((e) => !before.has(e));
    const at0 = made.map((e) => [ents.x[e]!, ents.y[e]!, ents.z[e]!]);
    await Bun.sleep(1000);
    let most = -1;
    made.forEach((e, i) => {
      const d = Math.hypot(ents.x[e]! - at0[i]![0]!, ents.y[e]! - at0[i]![1]!, ents.z[e]! - at0[i]![2]!);
      if (d > most) [most, watched] = [d, e];
    });
    if (watched >= 0 && (ents.flags[watched]! & F_ALIVE) === 0) watched = -1;
    hold(`${name}: there is something to watch`, watched >= 0, `${made.length} new bodies`);
    if (watched < 0) continue;
    const path: number[][] = [];
    const frames: string[] = [];
    const t0 = performance.now();
    let shot = 0;
    while (performance.now() - t0 < act.seconds * 1000) {
      const t = (performance.now() - t0) / 1000;
      const x = ents.x[watched]!, y = ents.y[watched]!, z = ents.z[watched]!;
      const speed = Math.hypot(ents.vx[watched]!, ents.vy[watched]!, ents.vz[watched]!);
      path.push([Math.round(t * 100) / 100, x, y, z, speed]);
      // A frame every half second, the view turned to what flies.
      if (t >= shot * 0.5) {
        const dx = x - ents.x[body]!, dz = z - ents.z[body]!, dy = y + 1 - (ents.y[body]! + 1.7);
        await look(Math.atan2(dx, dz), Math.atan2(dy, Math.hypot(dx, dz)));
        await Bun.sleep(90);
        const file = join(out, `${name}-${String(shot).padStart(2, "0")}.png`);
        await p.shot(file);
        frames.push(file);
        shot++;
      } else await Bun.sleep(40);
    }
    for (const line of act.end) await say(line);
    const moved = path.length > 1 ? Math.hypot(path.at(-1)![1]! - path[0]![1]!, path.at(-1)![3]! - path[0]![3]!) : 0;
    const length = path.reduce((s, q, i) => (i === 0 ? 0 : s + Math.hypot(q[1]! - path[i - 1]![1]!, q[2]! - path[i - 1]![2]!, q[3]! - path[i - 1]![3]!)), 0);
    const top = Math.max(...path.map((q) => q[4]!));
    hold(`${name}: it moved`, length > 5, `${length.toFixed(0)} m flown, ${moved.toFixed(0)} m from its start, top ${top.toFixed(1)} m/s, ${frames.length} frames`);
    writeFileSync(join(out, `${name}-path.json`), JSON.stringify({ act: name, me: [ents.x[body]!, ents.z[body]!], path }));
    // The film and the path's picture are made by Pillow, which this machine's tools already use.
    const made2 = Bun.spawnSync(["python3", join(import.meta.dir, "trip-draw.py"), out, name, ...frames], { stdout: "pipe", stderr: "pipe" });
    if (made2.exitCode !== 0) console.log(`  no film for ${name}: ${made2.stderr.toString().trim().split("\n").at(-1)}`);
    else console.log(`  ${made2.stdout.toString().trim()}`);
    await Bun.sleep(800);
  }
  const errors = (await p.value<string[]>("globalThis.tripErrors")) ?? [];
  hold("the page raised nothing", errors.length === 0, errors.slice(0, 3).join("; "));
} finally {
  page?.close();
  chrome.kill();
  await chrome.exited;
  server.stop();
  rmSync(scratch, { recursive: true, force: true });
}
const failed = results.filter(([, ok]) => !ok);
console.log(failed.length === 0 ? `the trip held all ${results.length}; pictures in ${out}` : `${failed.length} of ${results.length} did not hold:\n${failed.map(([w]) => `  ${w}`).join("\n")}`);
process.exit(failed.length === 0 ? 0 : 1);
