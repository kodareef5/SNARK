// bun tools/dinosaurs/tek-field-review.ts CLIENT_DIST OUTPUT desktop|mobile released|all
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DRAW_TEXTURED } from "../../client/core/render/packet.ts";
import { DEV_CONFIG, startServer } from "../../server/main.ts";
import { loadConfigFolder } from "../../server/settings/config.ts";
import { builtWire, sourceWire } from "../../server/wire.ts";
import { CMD_OPEN, CMD_FEED } from "../../shared/net/protocol.ts";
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
// Trees grow behind the paddock so a streamed silhouette stays visible from shore.
const grove = new Uint8Array(32 * 32 / 8);
for (let z = 14; z < 25; z++) for (let x = 13; x < 17; x++) {
  const cell = z * 32 + x;
  grove[cell >> 3]! |= 1 << (cell & 7);
}
writeFileSync(map, writeMap({ ...course, regions: [], nodes:course.nodes.map(layer => ({...layer,allow:grove})) }));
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
  { species: "rex", saddle: "saddle_rex_tek", x: 154, z: 165, height: 3, distance: 13, worn: true },
  { species: "great_white_shark", saddle: "saddle_great_white_shark_tek", x: 193, z: 162, height: .7, distance: 6.5, aqua: true, worn: true },
];
const animals = roster === "released" ? released : [...released,
  { species: "tek_stego", saddle: "saddle_stego", x: 161, z: 178, height: 2, distance: 10.8 },
  { species: "tek_trike", saddle: "saddle_trike", x: 176, z: 176, height: 1.8, distance: 8.5 },
  { species: "tek_anky", saddle: "saddle_tek_anky", x: 162, z: 157, height: 1, distance: 6.7 },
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
  await tab.send("Page.enable");
  await tab.send("Emulation.setDeviceMetricsOverride", { width, height, mobile: touch, deviceScaleFactor: 1 });
  await tab.send("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: 5 });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: "performance.setResourceTimingBufferSize(20000)" });
  const tier = observer ? mobile ? "medium" : "high" : "lowpoly";
  const url = "http://127.0.0.1:" + server.port + "/?" + new URLSearchParams({ quick: "1", trip: "1", scale: "1", tier, name });
  console.log("Joining", name, tier);
  for (let attempt = 0; attempt < 3; attempt++) {
    await tab.send("Page.navigate", { url });
    await until(() => tab.value("window.snarkTrip?.app?.session?.predicting || window.snarkTrip?.app?.session?.state==='closed'"), name + " joined", 120000);
    if (await tab.value("snarkTrip.app.session.predicting")) break;
    const reason = await tab.value<number>("snarkTrip.app.session.closeReason");
    if (attempt === 2 || reason !== 4) throw Error(name + " disconnected with reason " + reason);
    await tab.send("Page.navigate", { url: "about:blank" });
  }
  await until(() => tab.value("snarkTrip.app.ui.playingField"),name + " entered the field");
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
const snapshot = (meshes: string[], textureDetail = false) => `(() => {
  const app = window.snarkTrip.app, scene = app.scene, p = scene.packet, a = scene.assets, r = a.residency;
  const expected = ${JSON.stringify(meshes)}, seen = {}, materials = new Set();
  for (let d = 0; d < p.drawCount; d++) {
    const mesh = a.manifest.meshes[p.drawMesh[d]]?.id;
    if (!expected.includes(mesh)) continue;
    (seen[mesh] ??= []).push([p.drawLod[d], p.drawFlags[d]]);
    if (p.drawFlags[d] & ${DRAW_TEXTURED}) materials.add(p.drawMaterial[d]);
  }
  let surfaces;
  if (${textureDetail}) {
    const slots = new Set();
    for (const index of materials) {
      const m = a.table.materials[index];
      for (const role of ["base","normal","mro","mask","mask2"]) if (m[role] >= 0) slots.add(m[role]);
    }
    surfaces = r.textureState().filter((_,t) => slots.has(t));
  }
  return {seen, surfaces, draws:p.drawCount, triangles:p.triangles, resident:r.ledger, textures:r.texLedger, assetTransfer:r.stats.fetched,
    resourceTransfer:performance.getEntriesByType("resource").reduce((n,e)=>n+e.transferSize,0), format:r.format,
    touch:app.ui.settings.touchFirst,tier:a.tier.name, canvas:[document.querySelector("#view").width, document.querySelector("#view").height]};
})()`;
type Snapshot = { seen: Record<string, number[][]>; draws: number; triangles: number; resident: number; textures: number;
  assetTransfer: number; resourceTransfer: number; format: string; touch: boolean; tier: string; canvas: number[];
  surfaces?: { id: string; have: number; goal: number; wanted: boolean }[] };
try {
  const driver = await player("tek_pilot", false), observer = await player("tek_observer", true);
  const owner = host.records.byPid.get(driver.client.pid)!, camera = observer.client.ent, { tab } = observer;
  ents.mode[camera] = MODE_GHOST;
  const command = (op: number, fields: string) => driver.tab.value("snarkTrip.app.session.command(" + op + ",w=>{" + fields + "})");
  const tap = async (key: string) => {
    await driver.tab.value("snarkTrip.app.key(" + JSON.stringify(key) + ",true)");
    await Bun.sleep(200);
    await driver.tab.value("snarkTrip.app.key(" + JSON.stringify(key) + ",false)");
  };
  const pets = [];
  function hour(h: number) { world.dayOffset = offsetForHour(world.tick,h,world.clock); host.game.replication.markAllOwn(); }
  hour(14);
  for (const a of animals) {
    const kind = id(a.species), saddle = id(a.saddle);
    const e = host.creatures.spawn(kind,a.x,a.z,40,"admin",a.aqua ? -1.64 : world.hf.heightAt(a.x,a.z));
    if (e < 0) throw Error("No clear review pad for " + a.species);
    const rec = host.records.byPid.get(ents.pid[e]!)!;
    if (!host.taming.give(rec,owner,0,"forced")) throw Error("Tame failed for " + a.species);
    await until(() => driver.tab.value('snarkTrip.app.ui.screen("naming").isOpen()'),"Name prompt for " + a.species);
    await tap("Escape");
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
    await until(() => driver.tab.value('snarkTrip.app.ui.screen("inventory").isOpen()'),"Inventory displayed");
    await tap("Escape");
    await until(() => !driver.client.open && driver.tab.value("snarkTrip.app.ui.wantsPointerLock"),"Close " + a.species);
    console.log("Equipped", a.saddle, a.species);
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
    const ready = (row: Snapshot) => expected.every(id => row.seen[id]?.some(([level,flags]) => !close || (level! <= 2 && !!(flags! & DRAW_TEXTURED))));
    const read = (detail = false) => tab.value<Snapshot>(snapshot(expected,detail));
    const rows = await until(async () => {
      const actual = await tab.value<number[]>("(()=>{const b=snarkTrip.app.session.own;return [b.x,b.y,b.z]})()");
      if (actual.some((n,i) => Math.abs(n-place[i]!)>.65)) { go(camera,place); return false; }
      const row = await read();
      return ready(row) && row;
    }, name + " camera and visible gear", 90000);
    if (rows.touch !== mobile || rows.tier !== (mobile ? "medium" : "high")) throw Error("Wrong observer tier for " + name);
    let latest = rows, previousState = "", stable = 0;
    const started = performance.now();
    while (performance.now() - started < 20000 && stable < 3) {
      await Bun.sleep(350);
      latest = await read(true);
      const loaded = (!close || !!latest.surfaces?.length) && latest.surfaces?.every(t => t.have >= 0 && (!t.wanted || t.have >= t.goal));
      const state = JSON.stringify([latest.assetTransfer,expected.map(id => latest.seen[id])]);
      stable = loaded && ready(latest) && state === previousState ? stable+1 : 0;
      previousState = state;
    }
    if (!ready(latest) || (close && !latest.surfaces?.length) || latest.surfaces?.some(t => t.have < 0)) throw Error(name + " lost a subject during streaming");
    if (!close && stable < 3) throw Error(name + " did not hold its mesh levels for the sample");
    await tab.shot(join(out,name + ".png"));
    logs[name] = { eye, target, settled:stable >= 3, warmupMs:Math.round(performance.now()-started), ...latest };
    console.log(name);
  }
  const parts = (p: Entry) => ["core:"+p.species, ...(p.worn ? ["core:"+p.saddle+"/worn"] : [])];
  const all = pets.flatMap(parts);
  const wideEye: Point = [175,7.8,140], wideTarget: Point = [174,1.8,165];
  // Warm each subject through normal proximity before measuring the levels the tier selects at range.
  for (const p of pets) {
    const x = ents.x[p.e]!, y = ents.y[p.e]!, z = ents.z[p.e]!;
    await capture(p.species,[x-p.distance*.18,y+p.height+(p.aqua ? -.35 : 1.45),z+p.distance*.984],[x,y+p.height,z],parts(p),true);
  }
  await capture("mixed",wideEye,wideTarget,all,false);
  await tab.value(`(() => {
    const r = window.tekFrames = { rows:[], done:false }, a = snarkTrip.app;
    const gl = document.getElementById("view").getContext("webgl2"), originals = [];
    let last = 0, calls = 0;
    function count(object,names) {
      for (const name of names) {
        const draw = object[name];
        originals.push([object,name,draw]);
        object[name] = function(...args) { calls++; return draw.apply(this,args); };
      }
    }
    count(gl,["drawArrays","drawArraysInstanced","drawElements","drawElementsInstanced","drawRangeElements"]);
    const multi = gl.getExtension("WEBGL_multi_draw");
    if (multi) count(multi,["multiDrawArraysWEBGL","multiDrawArraysInstancedWEBGL","multiDrawElementsWEBGL","multiDrawElementsInstancedWEBGL"]);
    function frame(now) {
      const p = a.scene.packet;
      if (last) r.rows.push([now-last,p.drawCount,p.triangles,calls,p.castDraws,p.castTriangles]);
      last = now;
      calls = 0;
      if (r.rows.length < 60) requestAnimationFrame(frame);
      else { for (const [object,name,draw] of originals) object[name] = draw; r.done = true; }
    }
    requestAnimationFrame(frame);
  })()`);
  await until(() => tab.value("window.tekFrames.done"),"Sixty observer frames",90000);
  const frames = await tab.value<number[][]>("window.tekFrames.rows");
  const times = frames.map(r => r[0]!).sort((a,b) => a-b);
  if (!frames.some(row => row[3]! > 0)) throw Error("No WebGL draw calls reached the observer");
  report.mixedFrame = { samples:frames.length, medianMs:times[Math.floor(times.length*.5)], p95Ms:times[Math.floor(times.length*.95)],
    columns:["frameMs","packetDraws","triangles","webglDrawCalls","shadowDraws","shadowTriangles"], frames };
  const ride = pets.find(p => p.species === (roster === "all" ? "tek_anky" : "rex"))!;
  go(driver.client.ent,[ents.x[ride.e]!+.15,ents.y[ride.e]!,ents.z[ride.e]!-2.2]);
  const yaw = Math.atan2(-.15,2.2), pitch = Math.atan2(reg.bodyHeight[ents.kind[ride.e]!]!*.56-1.62,2.2);
  await driver.tab.value("snarkTrip.app.tools.holdLook(" + yaw + "," + pitch + ");snarkTrip.app.controls.yaw=" + yaw + ";snarkTrip.app.controls.pitch=" + pitch);
  for (const type of ["mousePressed","mouseReleased"]) await driver.tab.send("Input.dispatchMouseEvent", { type, x:260, y:180, button:"left", clickCount:1 });
  await until(() => host.containers.target(driver.client,3) === ride.e,"Pilot aiming at " + ride.species);
  await tap("KeyE");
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
  await tap("KeyE");
  await until(() => driver.client.drive < 0,"Rider dismounted");
  report.mount = { species:ride.species, actions:acts };
  hour(22);
  await capture("dusk",wideEye,wideTarget,all,false);
  const stego = pets.find(p => p.species === "tek_stego");
  if (stego) {
    hour(14);
    const x = ents.x[stego.e]!-9, z = ents.z[stego.e]!-3, y = world.hf.heightAt(x,z);
    const natural = host.creatures.spawn(id("stego"),x,z,40,"admin",y);
    if (natural < 0) throw Error("Natural Stego comparator did not spawn");
    const rec = host.records.byPid.get(ents.pid[natural]!)!;
    host.creatures.mind.stay(natural,0xffffffff);
    rec.yaw = ents.yaw[natural] = host.creatures.mind.look[natural] = ents.yaw[stego.e]!;
    const cx = (ents.x[stego.e]!+x)/2, cz = (ents.z[stego.e]!+z)/2;
    await capture("stego-pair",[cx+1,y+5.2,cz+19],[cx,y+2.1,cz],["core:stego","core:tek_stego"],false);
  }
  report.complete = true;
} catch (error) {
  report.failure = String(error);
  throw error;
} finally {
  writeFileSync(join(out,"field.json"),JSON.stringify(report,null,2)+"\n");
  for (const tab of tabs) tab.close();
  for (const browser of browsers) { browser.kill(); await browser.exited; }
  server.stop();
  rmSync(work,{ recursive:true, force:true });
}
