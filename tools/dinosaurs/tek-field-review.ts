// bun tools/dinosaurs/tek-field-review.ts CLIENT_DIST OUTPUT desktop|mobile released|all
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DEV_CONFIG, startServer } from "../../server/main.ts";
import { loadConfigFolder } from "../../server/settings/config.ts";
import { builtWire, sourceWire } from "../../server/wire.ts";
import { CMD_OPEN, CMD_FEED, RESULT_OK } from "../../shared/net/protocol.ts";
import { offsetForHour } from "../../shared/sim/clock.ts";
import { MODE_GHOST } from "../../shared/sim/character.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { until } from "../bench/driving-browser.ts";
import { CHROME_FLAGS, findChrome } from "../chrome.ts";
import { devtools } from "../map/trip.ts";
import { dinosaurCourse } from "./course.ts";

const [distArg, output, device, roster] = process.argv.slice(2);
if (!distArg || !output || !["desktop", "mobile"].includes(device ?? "") || !["released", "all"].includes(roster ?? "")) {
  throw Error("Use CLIENT_DIST OUTPUT desktop|mobile released|all");
}
const dist = resolve(distArg), out = resolve(output), mobile = device === "mobile";
if (builtWire(dist) !== sourceWire() || !builtWire(dist)) throw Error("Run from the checkout that built this client");
const chrome = findChrome();
if (!chrome) throw Error("Set CHROME to an installed Chromium executable");
mkdirSync(out, { recursive: true });
const work = mkdtempSync(join(out, ".session-"));
const map = join(work, "shore.snmp"), course = dinosaurCourse();
writeFileSync(map, writeMap({ ...course, regions: [] }));
const server = startServer({ dev: true, hostname: "127.0.0.1", port: 0, dbPath: join(work, "world.db"),
  clientDir: dist, config: loadConfigFolder(DEV_CONFIG, []).rules, map });
const { host } = server, { world } = host, { ents, reg } = world;
const digest = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const report: Record<string, unknown> = { device, roster, wire: builtWire(dist), manifestSha256: digest(join(dist, "assets/manifest.json")),
  mapSha256: digest(map), shots: {}, complete: false };
const logs = report.shots as Record<string, unknown>;
const browsers: Bun.Subprocess[] = [], tabs: Awaited<ReturnType<typeof devtools>>[] = [];
type Point = readonly [number, number, number];
type Entry = { species: string; saddle: string; x: number; z: number; height: number; distance: number; aqua?: boolean; worn?: boolean };
const released: Entry[] = [
  { species: "tek_parasaur", saddle: "saddle_parasaur", x: 172, z: 152, height: 1.6, distance: 7.5 },
  { species: "rex", saddle: "saddle_rex_tek", x: 161, z: 165, height: 3, distance: 14, worn: true },
  { species: "great_white_shark", saddle: "saddle_great_white_shark_tek", x: 199, z: 162, height: .7, distance: 7.4, aqua: true, worn: true },
];
const animals = roster === "released" ? released : [...released,
  { species: "tek_stego", saddle: "saddle_stego", x: 169, z: 182, height: 2, distance: 10.8 },
  { species: "tek_trike", saddle: "saddle_trike", x: 173, z: 167, height: 1.8, distance: 8.5 },
  { species: "tek_anky", saddle: "saddle_tek_anky", x: 166, z: 192, height: 1, distance: 6.7 },
];
function id(name: string) {
  const slot = reg.index.get("core:" + name);
  if (slot === undefined) throw Error("No content entry for " + name);
  return slot;
}
async function player(name: string, observer: boolean) {
  const dimensions = observer ? mobile ? [844, 390] : [1280, 720] : [768, 432];
  const [width, height] = dimensions, touch = observer && mobile;
  const profile = join(work, name);
  mkdirSync(profile);
  const graphics = process.argv.includes("--software") ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [];
  browsers.push(Bun.spawn([chrome!, "--headless=new", ...CHROME_FLAGS, ...graphics, "--mute-audio",
    "--no-first-run", "--disable-extensions", "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows", "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank"],
  { stdout: "ignore", stderr: "ignore" }));
  const tab = await devtools(profile);
  tabs.push(tab);
  await tab.send("Emulation.setDeviceMetricsOverride", { width, height, mobile: touch, deviceScaleFactor: 1 });
  await tab.send("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: 5 });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: "performance.setResourceTimingBufferSize(20000)" });
  const tier = observer ? mobile ? "medium" : "high" : "lowpoly";
  const url = "http://127.0.0.1:" + server.port + "/?" + new URLSearchParams({ quick: "1", trip: "1", scale: "1", tier, name });
  await tab.send("Page.navigate", { url });
  await until(() => tab.value("!!window.snarkTrip?.app?.session?.predicting"), name + " joined", 120000);
  const client = host.game.clients.find(c => c?.active && c.name === name && c.ent >= 0);
  if (!client) throw Error(name + " has no server session");
  host.survival.gods.add(client.pid);
  return { tab, client };
}
function go(e: number, location: Point) {
  ents.setPosition(e, ...location);
  ents.vx[e] = ents.vy[e] = ents.vz[e] = 0;
  world.history.discontinuity(e);
}
const snapshot = `(() => {
  const app = window.snarkTrip.app, scene = app.scene, p = scene.packet, a = scene.assets, r = a.residency;
  const seen = {};
  for (let d = 0; d < p.drawCount; d++) {
    const mesh = a.manifest.meshes[p.drawMesh[d]]?.id;
    if (mesh) (seen[mesh] ??= []).push([p.drawLod[d], p.drawFlags[d]]);
  }
  return {seen, draws:p.drawCount, triangles:p.triangles, resident:r.ledger, textures:r.texLedger, assetTransfer:r.stats.fetched,
    resourceTransfer:performance.getEntriesByType("resource").reduce((n,e)=>n+e.transferSize,0), format:r.format,
    touch:app.ui.settings.touchFirst,tier:a.tier.name, canvas:[document.querySelector("#view").width, document.querySelector("#view").height]};
})()`;
type Snapshot = { seen: Record<string, number[][]>; draws: number; triangles: number; resident: number; textures: number;
  assetTransfer: number; resourceTransfer: number; format: string; touch: boolean; tier: string; canvas: number[] };
try {
  const driver = await player("tek_pilot", false), observer = await player("tek_observer", true);
  const owner = host.records.byPid.get(driver.client.pid)!, camera = observer.client.ent, { tab } = observer;
  ents.mode[camera] = MODE_GHOST;
  const command = (op: number, fields: string) => driver.tab.value("snarkTrip.app.session.command(" + op + ",w=>{" + fields + "})");
  const pets = [];
  function hour(h: number) { world.dayOffset = offsetForHour(world.tick,h,world.clock); host.game.replication.markAllOwn(); }
  hour(14);
  for (const a of animals) {
    const kind = id(a.species), saddle = id(a.saddle);
    const e = host.creatures.spawn(kind,a.x,a.z,40,"admin",a.aqua ? -1.85 : world.hf.heightAt(a.x,a.z));
    if (e < 0) throw Error("No clear review pad for " + a.species);
    const rec = host.records.byPid.get(ents.pid[e]!)!;
    if (!host.taming.give(rec,owner,0,"forced")) throw Error("Tame failed for " + a.species);
    const def = reg.defs[kind]!;
    if (def.type !== "species") throw Error("Expected a species for " + a.species);
    def.regions?.forEach((r,i) => { rec.genome!.colors[i] = r?.colors[0]?.[0] ?? 0; });
    host.creatures.mind.stay(e,0xffffffff);
    rec.yaw = ents.yaw[e] = host.creatures.mind.look[e] = 12000;
    host.refreshBody(rec);
    host.items.mint(rec,saddle,1);
    go(driver.client.ent,[ents.x[e]!+1, ents.y[e]!+.15, ents.z[e]!-1]);
    await command(CMD_OPEN, "w.u32(" + e + ")");
    await until(() => driver.client.open === rec.pid,"Open " + a.species);
    const slot = host.items.inv(rec).item.indexOf(saddle);
    await command(CMD_FEED,"w.varint(" + slot + ");w.u16(" + saddle + ")");
    await until(() => rec.saddle === saddle,"Equip " + a.saddle);
    await command(CMD_OPEN,"w.u32(" + e + ")");
    await until(() => !driver.client.open,"Close " + a.species);
    pets.push({ ...a, e });
  }
  go(driver.client.ent,[130,2,104]);
  await tab.send("Page.bringToFront");
  await tab.value("document.getElementById('ui').style.visibility='hidden'");
  const gpu = await tab.value<{vendor:string;renderer:string}>(`(()=>{const g=document.getElementById("view").getContext("webgl2");
    if(!g) throw Error("The production canvas has no WebGL 2 context"); const ext=g.getExtension("WEBGL_debug_renderer_info");
    return {vendor:g.getParameter(ext?.UNMASKED_VENDOR_WEBGL??g.VENDOR),renderer:g.getParameter(ext?.UNMASKED_RENDERER_WEBGL??g.RENDERER)}})()`);
  report.gpu = gpu;
  async function capture(name: string, eye: Point, target: Point, expected: string[], close: boolean) {
    const yaw = Math.atan2(target[0]-eye[0], target[2]-eye[2]), pitch = Math.atan2(target[1]-eye[1], Math.hypot(target[0]-eye[0],target[2]-eye[2]));
    await tab.value("snarkTrip.app.tools.holdLook(" + yaw + "," + pitch + ")");
    const place: Point = [eye[0],eye[1]-1.62,eye[2]];
    go(camera,place);
    const rows = await until(async () => {
      const actual = await tab.value<number[]>("(()=>{const b=snarkTrip.app.session.own;return [b.x,b.y,b.z]})()");
      if (actual.some((n,i) => Math.abs(n-place[i]!)>.65)) { go(camera,place); return false; }
      const row = await tab.value<Snapshot>(snapshot);
      return expected.every(id => row.seen[id]?.some(([level,flags]) => !close || (level! <= 2 && !!(flags! & 32)))) && row;
    }, name + " camera and visible gear", 65000);
    if (rows.touch !== mobile) throw Error("Wrong touch policy for " + name);
    await Bun.sleep(430);
    await tab.shot(join(out,name + ".png"));
    const latest = await tab.value<Snapshot>(snapshot);
    logs[name] = { eye, target, ...latest, seen:Object.fromEntries(expected.map(id => [id,latest.seen[id]])) };
    console.log(name);
  }
  const all = pets.map(p => "core:" + p.species);
  const wideEye: Point = [184, 12.2, 122], wideTarget: Point = [180,1.7,168];
  await capture("mixed",wideEye,wideTarget,all,false);
  await tab.value(`(()=>{const r=window.tekFrames={rows:[],done:false},a=snarkTrip.app;let last=0;
    function frame(now){const p=a.scene.packet;if(last)r.rows.push([now-last,p.drawCount,p.triangles]);
    last=now;if(r.rows.length>=60)r.done=true;else requestAnimationFrame(frame)}requestAnimationFrame(frame)})()`);
  await until(() => tab.value("window.tekFrames.done"),"Sixty observer frames",90000);
  const frames = await tab.value<number[][]>("window.tekFrames.rows");
  const times = frames.map(r => r[0]!).sort((a,b) => a-b);
  report.mixedFrame = { samples:frames.length, medianMs:times[Math.floor(times.length*.5)], p95Ms:times[Math.floor(times.length*.95)], frames };
  for (const p of pets) {
    const x = ents.x[p.e]!, y = ents.y[p.e]!, z = ents.z[p.e]!;
    const parts = ["core:" + p.species, ...(p.worn ? ["core:"+p.saddle+"/worn"] : [])];
    await capture(p.species,[x+p.distance*.55,y+p.height+(p.aqua ? -.35 : 1.45),z+p.distance*.835],[x,y+p.height,z],parts,true);
  }
  const ride = pets.find(p => p.species === (roster === "all" ? "tek_anky" : "rex"))!;
  go(driver.client.ent,[ents.x[ride.e]!+1.1,ents.y[ride.e]!+.15,ents.z[ride.e]!-1.1]);
  const outcome = host.riding.mount(driver.client,ride.e);
  if (outcome !== RESULT_OK) throw Error("Mount refused with " + outcome);
  await until(() => driver.client.drive === ride.e && driver.tab.value("snarkTrip.app.session.driving===" + ride.e),"Driver took the saddle");
  const look = ents.yaw[ride.e]! * Math.PI / 32768;
  await driver.tab.value("snarkTrip.app.tools.holdLook(" + look + ",-.05)");
  await driver.tab.shot(join(out,"rider.png"));
  const centre: Point = [ents.x[ride.e]!,ents.y[ride.e]!+ride.height,ents.z[ride.e]!];
  await capture("mounted",[centre[0]+ride.distance*.64,centre[1]+2.05,centre[2]+ride.distance*.52],centre,["core:"+ride.species],true);
  const acts: number[] = [];
  for (const button of ride.species === "tek_anky" ? [0,2] : [0]) {
    await driver.tab.value("snarkTrip.app.mouseButton(" + button + ",true)");
    try {
      await until(() => ents.act[ride.e] !== 0, ride.species + " attack " + button);
      acts.push(ents.act[ride.e]!);
      await tab.shot(join(out, button ? "secondary.png" : "primary.png"));
    } finally { await driver.tab.value("snarkTrip.app.mouseButton(" + button + ",false)"); }
    await until(() => ents.act[ride.e] === 0,"Attack recovered");
  }
  host.riding.dismount(driver.client);
  await until(() => driver.client.drive < 0,"Rider dismounted");
  report.mount = { species:ride.species, actions:acts };
  hour(22);
  await capture("dusk",wideEye,wideTarget,all,false);
  report.complete = true;
} finally {
  writeFileSync(join(out,"field.json"),JSON.stringify(report,null,2)+"\n");
  for (const tab of tabs) tab.close();
  for (const browser of browsers) { browser.kill(); await browser.exited; }
  server.stop();
  rmSync(work,{ recursive:true, force:true });
}
