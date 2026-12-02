// Record the driver's controls and a second production client's view of the equipped Rex.
// bun tools/rex/saddle-ride.ts CLIENT_DIST OUTPUT
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DEV_CONFIG, startServer } from "../../server/main.ts";
import { loadConfigFolder } from "../../server/settings/config.ts";
import { builtWire, sourceWire } from "../../server/wire.ts";
import { SLOT_FEET, SLOT_LEGS, SLOT_TORSO } from "../../shared/anim/human.ts";
import { AnimState, CUE_ROAR } from "../../shared/anim/pose.ts";
import { CMD_FEED, CMD_MOVE, CMD_OPEN } from "../../shared/net/protocol.ts";
import { MODE_GHOST } from "../../shared/sim/character.ts";
import { gameBrowser, until } from "../bench/driving-browser.ts";
import { writeDinosaurCourse } from "../carbonemys-rex/course.ts";

const [dist, folder] = process.argv.slice(2);
if (!folder || !dist || builtWire(dist) !== sourceWire()) throw Error("Provide a matching client and an output folder");
const out = resolve(folder), work = mkdtempSync(join(tmpdir(), "snark-rex-shoot-"));
mkdirSync(out, { recursive: true });
const server = startServer({ dev: true, hostname: "127.0.0.1", port: 0, dbPath: join(work, "field.db"),
  map: writeDinosaurCourse(join(work, "paddock.snmp")), clientDir: resolve(dist), config: loadConfigFolder(DEV_CONFIG, []).rules,
  routes: (_req, url) => url.pathname === "/__look" ? Response.json({ look: [0, 0], run: ["enablecheats", "settime 14"] }) : null });
const host = server.host, { reg, ents, hf } = host.world;
const at = (id: string) => { const n = reg.index.get("core:" + id); if (n === undefined) throw Error("Missing " + id); return n; };
const rex = host.creatures.spawn(at("rex"), 110, 104, 20, "admin", hf.heightAt(110, 104));
if (rex < 0) throw Error("The field Rex did not spawn");
const pet = host.records.byPid.get(ents.pid[rex]!)!;
host.creatures.mind.stay(rex, 0xffffffff);
ents.yaw[rex] = host.creatures.mind.look[rex] = 16384;
const species = reg.defs[pet.kind]!;
if (species.type !== "species") throw Error("Missing Rex");
species.regions?.forEach((r, i) => { pet.genome!.colors[i] = r?.colors[0]?.[0] ?? 0; });
host.refreshBody(pet);
const position = () => [ents.x[rex]!, ents.y[rex]!, ents.z[rex]!] as const;
const manifest = readFileSync(join(dist, "assets/manifest.json"));
const report: Record<string, unknown> = { wire: builtWire(dist), species: species.id,
  manifestSha256: createHash("sha256").update(manifest).digest("hex") };
const sessions: Awaited<ReturnType<typeof gameBrowser>>[] = [];
let hold: ReturnType<typeof setInterval> | undefined;
try {
  const observer = await gameBrowser(server, "look_saddle", new URLSearchParams({ trip: "1", look: "stage", tier: "high", scale: "1" }));
  sessions.push(observer);
  const driver = await gameBrowser(server, "rex_pilot", new URLSearchParams({ trip: "1", tier: "high", scale: "1" }));
  sessions.push(driver);
  for (const [i, s] of sessions.entries()) {
    await s.tab.send("Emulation.setDeviceMetricsOverride", { width: i ? 1152 : 1280, height: i ? 648 : 720, deviceScaleFactor: 1, mobile: false });
    await until(() => s.tab.value("!!(window.snarkTrip?.app?.scene?.packet?.drawCount && window.snarkTrip.app.session.predicting)"), "Production client rendered");
  }
  const { tab, client } = driver, actor = host.records.byPid.get(client.pid)!;
  const input = (js: string) => tab.value("(()=>{const a=window.snarkTrip.app;" + js + ";return true})()");
  const key = (code: string, down: boolean) => input("a.key(" + JSON.stringify(code) + "," + down + ")");
  const tap = async (code: string) => { await key(code, true); await Bun.sleep(200); await key(code, false); };
  const aim = (yaw: number, pitch: number) => input("a.tools.holdLook(" + yaw + "," + pitch + ");a.controls.yaw=" + yaw + ";a.controls.pitch=" + pitch);
  const cmd = (kind: number, writer: string) => tab.value("window.snarkTrip.app.session.command(" + kind + ",w=>{" + writer + "})");
  const mouse = (button: number, down: boolean) => input("a.mouseButton(" + button + "," + down + ")");
  const go = (e: number, x: number, y: number, z: number) => {
    ents.setPosition(e, x, y, z);
    ents.vx[e] = ents.vy[e] = ents.vz[e] = 0;
    host.world.history.discontinuity(e);
  };
  const field = { ahead: 3.1, side: 8.9, lift: 4.6, focus: -.35, y: 3.3 };
  let camera = field, lastLook = "";
  const updateCamera = () => {
    const [x, y, z] = position(), a = ents.yaw[rex]! * Math.PI / 32768, sin = Math.sin(a), cos = Math.cos(a);
    const dx = sin * camera.ahead + cos * camera.side, dz = cos * camera.ahead - sin * camera.side;
    const tx = sin * camera.focus - dx, tz = cos * camera.focus - dz;
    const e = observer.client.ent;
    ents.mode[e] = MODE_GHOST;
    ents.setPosition(e, x + dx, y + camera.lift - 1.62, z + dz);
    ents.vx[e] = ents.vy[e] = ents.vz[e] = 0;
    const look = Math.atan2(tx, tz) + "," + Math.atan2(camera.y - camera.lift, Math.hypot(tx, tz));
    if (lastLook !== look) {
      lastLook = look;
      void observer.tab.value("window.snarkTrip.app.tools.holdLook(" + look + ")").catch(() => {});
    }
  };
  host.survival.gods.add(observer.client.pid);
  if (!host.taming.give(pet, actor, 0, "forced")) throw Error("The Rex could not be tamed");
  const [x, y, z] = position();
  go(client.ent, x + .15, y + .25, z - 2.2);
  hold = setInterval(updateCamera, 45);
  updateCamera();
  await until(() => tab.value('window.snarkTrip.app.ui.screen("naming").isOpen()'), "Naming prompt");
  await tap("Escape");
  const inventory = host.items.inv(actor), saddle = at("saddle_rex_tek"), shard = at("element_shard");
  for (const [item, slot] of [["hide_shirt", SLOT_TORSO], ["hide_pants", SLOT_LEGS], ["hide_boots", SLOT_FEET]] as const) {
    const id = at(item), destination = inventory.armor + slot;
    host.items.mint(actor, id, 1);
    await cmd(CMD_MOVE, "w.bits(0,1);w.varint(" + inventory.item.indexOf(id) + ");w.bits(0,1);w.varint(" + destination + ");w.u16(0);w.u16(" + id + ")");
    await until(() => inventory.item[destination] === id, "Equipping " + item);
  }
  actor.engrams.push(at("engram-saddle_rex_tek"));
  host.items.mint(pet, saddle, 1);
  host.items.mint(pet, shard, 4);
  await cmd(CMD_OPEN, "w.u32(" + rex + ")");
  await until(() => client.open === pet.pid, "Rex inventory opened");
  await cmd(CMD_FEED, "w.varint(" + host.items.inv(pet).item.indexOf(saddle) + ");w.u16(" + saddle + ")");
  await until(() => pet.saddle === saddle && tab.value('window.snarkTrip.app.ui.screen("inventory").isOpen()'), "Tek saddle equipped");
  await tap("Escape");
  await until(() => !client.open && tab.value("window.snarkTrip.app.ui.wantsPointerLock"), "Inventory closed");
  for (const type of ["mousePressed", "mouseReleased"]) await tab.send("Input.dispatchMouseEvent", { type, x: 260, y: 180, button: "left", clickCount: 1 });
  const drawn = `(() => {
    const s=window.snarkTrip.app.scene,p=s.packet,ids=[];
    for(let i=0;i<p.drawCount;i++){const id=s.assets.manifest.meshes[p.drawMesh[i]]?.id;
      if(id==="core:rex" || id==="core:saddle_rex_tek/worn" || id==="core:saddle_rex/worn" || id?.includes("/armor/hide/feet"))
        ids.push([id,p.drawLod[i],p.drawFlags[i]]);}
    return ids;
  })()`;
  const rows = await until(async () => {
    const rows = await observer.tab.value<[string, number, number][]>(drawn);
    return rows.some(([id, l, f]) => id === "core:saddle_rex_tek/worn" && l < 2 && !!(f & 32))
      && rows.some(([id]) => id === "core:rex") && rows.some(([id]) => id.includes("/armor/hide/feet"))
      && !rows.some(([id]) => id === "core:saddle_rex/worn") && rows;
  }, "Rex, Tek shell and rider streamed", 60000);
  report.draw = rows;
  await observer.tab.value('document.getElementById("ui").style.visibility="hidden"');
  await aim(Math.atan2(-.15, 2.2), .18);
  await until(() => host.containers.target(client, 3) === rex, "Rider aiming at the animal");
  await tap("KeyE");
  await until(() => client.drive === rex && tab.value("window.snarkTrip.app.session.driving===" + rex), "Mount with E");
  console.log("Equipped and mounted");
  const shot = async (name: string, view: typeof field) => {
    camera = view; updateCamera(); await Bun.sleep(650);
    await observer.tab.shot(join(out, name + ".png"));
  };
  await shot("mounted", { ahead: 2.95, side: 3.1, lift: 6.85, focus: 1.0, y: 5.28 });
  await shot("target", { ahead: 8.6, side: -3.4, lift: 2.4, focus: 1.9, y: 4.23 });
  await aim(Math.PI / 2, -.05);
  await Bun.sleep(400);
  await tab.shot(join(out, "driver.png"));
  await shot("field", field);
  await observer.tab.value(`(() => {
    const canvas=document.getElementById("view"), stream=canvas.captureStream(30), chunks=[];
    const film=new MediaRecorder(stream,{mimeType:"video/webm;codecs=vp8",videoBitsPerSecond:8500000});
    window.rexRecording=new Promise((res,rej)=>{film.onerror=e=>rej(e.error);film.onstop=()=>{
      const r=new FileReader();r.onload=()=>res(r.result.split(",")[1]);r.onerror=()=>rej(r.error);
      r.readAsDataURL(new Blob(chunks,{type:film.mimeType}));stream.getTracks().forEach(t=>t.stop());};});
    film.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)}; window.endRexFilm=()=>film.stop();
    film.start(300);window.rexRoll=performance.now();return true;
  })()`);
  await Bun.sleep(550);
  await key("KeyW", true);
  await Bun.sleep(1800);
  const walking = position();
  report.walkMetres = Math.hypot(walking[0] - x, walking[2] - z);
  if (Number(report.walkMetres) < 1) throw Error("The equipped Rex could not walk");
  await key("ShiftLeft", true);
  await Bun.sleep(1200);
  await aim(Math.PI / 2 - .45, 0);
  await Bun.sleep(950);
  await key("KeyW", false);
  await key("ShiftLeft", false);
  const yaw = ents.yaw[rex]! * Math.PI / 32768;
  await aim(yaw, 0);
  await Bun.sleep(320);
  await mouse(0, true);
  await until(() => ents.act[rex] !== 0, "Mounted bite");
  report.bite = ents.act[rex];
  await mouse(0, false);
  await until(() => ents.act[rex] === 0, "Bite recovery");
  const cue = new AnimState();
  await mouse(2, true);
  await until(() => { cue.unpackCue(ents.cue[rex]!); return cue.cue === CUE_ROAR; }, "Mounted roar");
  report.roar = cue.cue;
  await mouse(2, false);
  await Bun.sleep(2650);
  camera = { ahead: -4.3, side: 6.6, lift: 6.35, focus: 6.4, y: 3.45 };
  updateCamera();
  await Bun.sleep(650);
  const clock = () => observer.tab.value<number>("(performance.now()-window.rexRoll)/1000");
  const start = await clock(), bag = host.items.inv(pet), loaded = bag.total(shard);
  await observer.tab.value(`(() => {
    const scene=window.snarkTrip.app.scene;
    window.rexEffects={};
    function frame(){ const p=scene.packet;
      for(let i=0;i<p.drawCount;i++){const id=scene.assets.manifest.meshes[p.drawMesh[i]]?.id;
        if(["core:plasma_bolt","core:plasma_flash","core:plasma_burst"].includes(id)) window.rexEffects[id]=1+(window.rexEffects[id]||0);}
      window.rexScan=requestAnimationFrame(frame);}
    frame();
  })()`);
  await aim(yaw, -.19);
  const viewpoints = [];
  for (let fired = 1; fired <= loaded; fired++) {
    if (fired === 3) {
      camera = { ahead: -2.1, side: -7.0, lift: 5.85, focus: 4.6, y: 3.60 };
      updateCamera();
      await Bun.sleep(550);
    }
    await key("KeyG", true);
    await until(() => bag.total(shard) === loaded - fired, "Cannon consumed one Element Shard");
    await key("KeyG", false);
    await Bun.sleep(850);
    if (fired % 2 === 0) {
      const seen = await observer.tab.value<Record<string, number>>("({...window.rexEffects})");
      viewpoints.push({ cameraSide: Math.sign(camera.side), at: await clock(), effects: seen });
    }
  }
  const effects = await observer.tab.value<Record<string,number>>("(cancelAnimationFrame(window.rexScan),window.rexEffects)");
  if (!effects["core:plasma_bolt"] || !effects["core:plasma_burst"]) throw Error("Missing visible flight or impact " + JSON.stringify(effects));
  for (const id of ["core:plasma_bolt", "core:plasma_flash"]) {
    if (!viewpoints[0]?.effects[id] || !(viewpoints[1]!.effects[id]! > viewpoints[0].effects[id]!))
      throw Error("Both shoulder views must capture " + id);
  }
  report.pulse = { start, end: await clock(), loaded, shots: loaded - bag.total(shard), effects, viewpoints };
  await tap("KeyE");
  await until(() => client.drive < 0, "Dismount with E");
  report.dismounted = true;
  // The recorder needs a few rendered frames to catch the last impact and dismount.
  await Bun.sleep(2100);
  const film = await observer.tab.send("Runtime.evaluate", { expression: "window.endRexFilm();window.rexRecording", awaitPromise: true, returnByValue: true });
  if (film.exceptionDetails || !film.result?.value) throw Error("The rendered field recording failed");
  writeFileSync(join(out, "field.webm"), Buffer.from(film.result.value, "base64"));
  writeFileSync(join(out, "field.json"), JSON.stringify(report, null, 2));
  console.log("Mounted walk, sprint, bite, roar, plasma, and dismount passed", JSON.stringify(report.pulse));
} finally {
  clearInterval(hold);
  await Promise.all(sessions.map(s => s.close()));
  server.stop(); rmSync(work, { recursive: true, force: true });
}
