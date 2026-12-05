// bun tools/dinosaurs/shark-ride.ts CLIENT_DIST OUTPUT [--tek]
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DEV_CONFIG, startServer } from "../../server/main.ts";
import { loadConfigFolder } from "../../server/settings/config.ts";
import { builtWire, sourceWire } from "../../server/wire.ts";
import { SLOT_FEET } from "../../shared/anim/human.ts";
import { CMD_FEED, CMD_MOVE, CMD_OPEN } from "../../shared/net/protocol.ts";
import { MODE_GHOST, MODE_SWIM } from "../../shared/sim/character.ts";
import { V_OXYGEN } from "../../shared/sim/vitals.ts";
import { Heightfield } from "../../shared/world/heightfield.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { CHROME_FLAGS, findChrome } from "../chrome.ts";
import { made } from "../map.ts";
import { devtools } from "../map/trip.ts";

const [dist, folder] = process.argv.slice(2);
const tek = process.argv.includes("--tek");
const saddleId = tek ? "core:saddle_great_white_shark_tek" : "core:saddle_great_white_shark";
if (!dist || !folder || !builtWire(dist) || sourceWire() !== builtWire(dist)) throw new Error("Build the client for this revision first.");
const out = resolve(folder), temp = mkdtempSync(join(tmpdir(), "snark-shark-"));
mkdirSync(out, { recursive: true });
const chrome = findChrome();
if (!chrome) throw new Error("This capture needs Chrome.");
const hf = new Heightfield({ chunksX: 4, chunksZ: 4 }, 2, -32, 1 / 256);
for (let z = 0; z < hf.nz; z++) for (let x = 0; x < hf.nx; x++) {
  const bottom = 2.2 - Math.min(18, Math.max(0, (2 * x - 52) * .23));
  hf.setSample(x, z, bottom + .31 * Math.sin(x / 6) * Math.cos(z / 5));
  hf.tint[z * hf.nx + x] = bottom > 0 ? 16 : 9;
}
const map = join(temp, "shoal.snmap");
writeFileSync(map, writeMap(made({ id: "preview:white-shark-shoal", dims: hf.dims, minY: hf.minY, stepY: hf.stepY,
  seaLevel: 0, heights: hf.heights, tint: hf.tint, nodes: [], statics: [], spawns: [{ name: "Shoal", x: 49, z: 120, yaw: 16384 }] })));
const server = startServer({ dev: true, hostname: "127.0.0.1", port: 0, dbPath: join(temp, "review.db"), map,
  clientDir: resolve(dist), config: loadConfigFolder(DEV_CONFIG, []).rules,
  routes: (_req, url) => url.pathname === "/__look" ? Response.json({ look: [0,0], run: ["enablecheats", "settime 13"] }) : null });
const { host } = server, { world, game } = host, { ents, reg } = world;
const shark = host.creatures.spawn(reg.index.get("core:great_white_shark")!, 137, 120, 1, "admin", -1.65);
if (shark < 0) throw new Error("The review animal could not spawn");
host.creatures.mind.stay(shark, 0xffffffff);
ents.yaw[shark] = host.creatures.mind.look[shark] = 16384;
const rec = host.records.byPid.get(ents.pid[shark]!)!;
rec.genome!.colors.fill(0);
host.refreshBody(rec);
const browsers: ReturnType<typeof Bun.spawn>[] = [];
type Tab = Awaited<ReturnType<typeof devtools>>;
const tabs: Tab[] = [];
async function waitFor(test: () => Promise<unknown> | unknown, reason: string, ms = 10_000) {
  const end = Date.now() + ms;
  do { if (await test()) return; await Bun.sleep(130); } while (Date.now() < end);
  throw new Error(reason);
}
async function joinGame(name: string, wide: boolean) {
  const profile = join(temp, name);
  const browser = Bun.spawn([chrome!, "--headless=new", "--mute-audio", ...CHROME_FLAGS, "--ozone-platform=x11", "--use-gl=angle", "--use-angle=gl",
    "--ignore-gpu-blocklist", "--enable-gpu", "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows", "--disable-extensions", "--no-first-run", "--remote-debugging-port=0",
    "--window-size=" + (wide ? "1440,880" : "1000,650"), "--user-data-dir=" + profile, "about:blank"], { stdout: "ignore", stderr: "ignore" });
  browsers.push(browser);
  const tab = await devtools(profile);
  tabs.push(tab);
  await tab.send("Page.navigate", { url: "http://127.0.0.1:" + server.port + "/?quick&trip&name=" + name + "&scale=1&tier=" + (wide ? "high&look=observe" : "medium") });
  await waitFor(() => tab.value("window.snarkTrip?.app?.session?.predicting"), name + " did not join", 90_000);
  const client = game.clients.find(c => c?.active && !c.closed && c.name === name)!;
  if (!client) throw new Error("Missing server session for " + name);
  console.log("Joined", name, "on entity", client.ent);
  return { tab, client };
}
function position() { return [ents.x[shark]!, ents.y[shark]!, ents.z[shark]!] as const; }
let hold: ReturnType<typeof setInterval> | undefined;
try {
  const observer = await joinGame("look_shoal", true);
  const entry = await joinGame("shark_rider", false);
  const { tab, client } = entry, owner = host.records.byPid.get(client.pid)!;
  host.survival.gods.add(observer.client.pid);
  if (!host.taming.give(rec, owner, 0, "forced")) throw new Error("Taming failed");
  const initial = position();
  ents.setPosition(client.ent, initial[0] - .15, initial[1] + .75, initial[2] - 1.75);
  ents.vx[client.ent] = ents.vy[client.ent] = ents.vz[client.ent] = 0;
  world.history.discontinuity(client.ent);
  const camera = observer.client.ent;
  let ahead = 2.05, side = 5.35, lift = 2.45, focus = 0, focusY = 1.39;
  const cameraLook = () => {
    const [x,y,z] = position(), a = ents.yaw[shark]! * Math.PI / 32768;
    const dx = Math.sin(a) * ahead + Math.cos(a) * side;
    const dz = Math.cos(a) * ahead - Math.sin(a) * side;
    ents.mode[camera] = MODE_GHOST;
    ents.setPosition(camera, x + dx, y + lift - 1.62, z + dz);
    ents.vx[camera] = ents.vy[camera] = ents.vz[camera] = 0;
    const tx = focus * Math.sin(a) - dx, tz = focus * Math.cos(a) - dz;
    return [Math.atan2(tx, tz), Math.atan2(focusY - lift, Math.hypot(tx, tz))];
  };
  let lastYaw = NaN;
  hold = setInterval(() => {
    const [yaw, pitch] = cameraLook();
    if (yaw !== lastYaw) {
      lastYaw = yaw;
      void observer.tab.value('window.snarkTrip.app.tools.holdLook(' + yaw + ',' + pitch + ')').catch(() => {});
    }
  }, 45);
  const controls = (js: string) => tab.value('(()=>{const a=window.snarkTrip.app;' + js + ';return a.session.driving})()');
  const aim = (yaw: number, pitch: number) => controls('a.tools.holdLook(' + yaw + ',' + pitch + ');a.controls.yaw=' + yaw + ';a.controls.pitch=' + pitch);
  const key = (code: string, down: boolean) => controls('a.key(' + JSON.stringify(code) + ',' + down + ')');
  const useUntil = async (done: () => boolean, reason: string) => {
    await key("KeyE", true);
    try { await waitFor(done, reason); } finally { await key("KeyE", false); }
  };
  const command = (id: number, writer: string) => tab.value('window.snarkTrip.app.session.command(' + id + ',w=>{' + writer + '})');
  await tab.send("Page.bringToFront");
  await waitFor(() => tab.value('window.snarkTrip.app.ui.screen("naming").isOpen()'), "The tame naming prompt did not arrive");
  await controls('a.key("Escape",true);a.key("Escape",false)');
  const saddle = reg.index.get(saddleId)!, boots = reg.index.get("core:hide_boots")!;
  host.items.mint(owner, boots, 1);
  const inv = host.items.inv(owner), bootSlot = inv.armor + SLOT_FEET;
  await command(CMD_MOVE, 'w.bits(0,1);w.varint(' + inv.item.indexOf(boots) + ');w.bits(0,1);w.varint(' + bootSlot + ');w.u16(0);w.u16(' + boots + ')');
  await waitFor(() => inv.item[bootSlot] === boots, "The rider could not equip boots");
  host.items.mint(rec, saddle, 1);
  const shard = reg.index.get("core:element_shard")!;
  if (tek) {
    owner.engrams.push(reg.index.get("core:engram-saddle_great_white_shark_tek")!);
    host.items.mint(rec, shard, 10);
  }
  await command(CMD_OPEN, 'w.u32(' + shark + ')');
  await waitFor(() => client.open === rec.pid, "Shark inventory did not open");
  await command(CMD_FEED, 'w.varint(' + host.items.inv(rec).item.indexOf(saddle) + ');w.u16(' + saddle + ')');
  await waitFor(() => rec.saddle === saddle && tab.value('window.snarkTrip.app.ui.screen("inventory").isOpen()'), "The shark did not wear its saddle");
  await controls('a.key("Escape",true);a.key("Escape",false)');
  await waitFor(() => client.open === 0 && tab.value("window.snarkTrip.app.ui.wantsPointerLock"), "The rider did not return to the field");
  for (const type of ["mousePressed", "mouseReleased"]) await tab.send("Input.dispatchMouseEvent", { type, x: 260, y: 180, button: "left", clickCount: 1 });
  await waitFor(async () => {
    const dx = ents.x[shark]! - ents.x[client.ent]!, dz = ents.z[shark]! - ents.z[client.ent]!;
    await aim(Math.atan2(dx, dz), Math.atan2(ents.y[shark]! + 1.15 - ents.y[client.ent]! - 1.62, Math.hypot(dx, dz)));
    return host.containers.target(client, 3.5) === shark && await tab.value('window.snarkTrip.app.lookedAt===' + shark);
  }, "The rider could not target the saddled shark");
  await useUntil(() => client.drive === shark, "The rider did not finish mounting");
  await waitFor(() => tab.value('window.snarkTrip.app.session.driving===' + shark), "Riding state did not reach the client");
  const report: Record<string, unknown> = { surface: position(), swimOrigin: initial, equipped: [reg.ids[saddle], reg.ids[boots]] };
  const frame = async (name: string) => {
    const [yaw, pitch] = cameraLook();
    await observer.tab.value('window.snarkTrip.app.tools.holdLook(' + yaw + ',' + pitch + ')');
    const expr = `(()=>{const s=window.snarkTrip.app.scene,p=s.packet,draw=[];for(let i=0;i<p.drawCount;i++){const id=s.assets.manifest.meshes[p.drawMesh[i]]?.id;if(id==="core:great_white_shark"||id===${JSON.stringify(saddleId + "/worn")}||id?.includes("/armor/hide/feet"))draw.push([id,p.drawLod[i],p.drawFlags[i]])}return draw})()`;
    let draw: [string, number, number][] = [];
    await waitFor(async () => {
      draw = await observer.tab.value(expr);
      return draw.some(([id,l,f]) => id === "core:great_white_shark" && l < 2 && (f & 32)) && draw.some(([id]) => id.endsWith("/worn")) && draw.some(([id]) => id.includes("/armor/hide/feet"));
    }, "The streaming client did not draw the shark, boots and saddle for " + name, 55_000);
    await observer.tab.value('document.getElementById("ui").style.visibility="hidden"');
    await Bun.sleep(360);
    await observer.tab.shot(join(out, name + ".png"));
    report[name + "Draw"] = draw;
    console.log("Captured", name, JSON.stringify(position()));
  };
  await frame("surface");
  await observer.tab.value(`(()=>{
    const stream=document.getElementById("view").captureStream(24), chunks=[];
    const recorder=new MediaRecorder(stream,{mimeType:"video/webm;codecs=vp8",videoBitsPerSecond:5200000});
    recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
    window.sharkFilm=new Promise((resolve,reject)=>{
      recorder.onerror=e=>reject(e.error);
      recorder.onstop=()=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(",")[1]);
        reader.onerror=()=>reject(reader.error);reader.readAsDataURL(new Blob(chunks,{type:recorder.mimeType}));
        stream.getTracks().forEach(t=>t.stop())};
    });
    window.pauseSharkFilm=()=>recorder.pause();window.resumeSharkFilm=()=>recorder.resume();
    window.endSharkFilm=()=>recorder.stop();recorder.start(400);return recorder.state;
  })()`);
  await Bun.sleep(700);
  const oxygenBefore = host.survival.value(owner, V_OXYGEN);
  await aim(Math.PI / 2, -.64);
  await key("KeyW", true);
  await key("ShiftLeft", true);
  await waitFor(() => ents.y[shark]! < initial[1] - 4.5, "Ridden dive did not descend", 15_000);
  const deep = position();
  report.dive = deep;
  await aim(Math.PI / 2 - .75, 0);
  await waitFor(() => Math.abs(ents.yaw[shark]! - 16384) > 4400, "The mount did not steer");
  await key("ShiftLeft", false);
  await key("KeyW", false);
  await Bun.sleep(650);
  lift = 2.2;
  await frame("underwater");
  ahead = .97; side = 3.48; lift = 1.95; focus = .98; focusY = 1.68;
  await frame("profile");
  await tab.shot(join(out, "rider-view.png"));
  ahead = 3.0; side = -2.40; lift = 2.64; focus = 1.15; focusY = 1.58;
  await frame("controls");
  await observer.tab.value('window.pauseSharkFilm()');
  focus = 1.04; focusY = 1.65; lift = 2.68;
  for (let i = 0; i < 24; i++) {
    const angle = (i * 15 + 16) * Math.PI / 180;
    ahead = focus + 3.5 * Math.sin(angle); side = 3.5 * Math.cos(angle);
    cameraLook();
    const expected = [ents.x[camera], ents.z[camera]];
    await waitFor(() => observer.tab.value('(()=>{const o=window.snarkTrip.app.session.own;return Math.hypot(o.x-('
      + expected[0] + '),o.z-(' + expected[1] + '))<.45})()'), "The observer could not orbit the mount");
    await frame("orbit-" + String(i).padStart(2,"0"));
  }
  await observer.tab.value('window.resumeSharkFilm()');
  ahead = 2.05; side = 5.35; lift = 2.20; focus = 0; focusY = 1.39;
  if (tek) {
    const bag = host.items.inv(rec);
    const before = bag.total(shard);
    await tab.send("Page.bringToFront");
    await controls('a.mouseButton(2,true)');
    await waitFor(() => bag.total(shard) < before, "The Tek secondary did not draw fuel");
    await controls('a.mouseButton(2,false)');
    report.shardsUsed = before - bag.total(shard);
    await Bun.sleep(650);
  }
  const stroke = position();
  await aim(ents.yaw[shark]! * Math.PI / 32768, 0);
  await key("KeyW", true);
  await Bun.sleep(900);
  report.cruise = { from: stroke, to: position(), velocity: [ents.vx[shark], ents.vy[shark], ents.vz[shark]], yaw: ents.yaw[shark] };
  await frame("swimming");
  await key("KeyW", false);
  await controls('a.mouseButton(0,true)');
  await waitFor(() => ents.act[shark] !== 0, "Bite failed to begin");
  report.biteAction = ents.act[shark];
  await controls('a.mouseButton(0,false)');
  report.oxygen = { before: oxygenBefore, submerged: host.survival.value(owner, V_OXYGEN), gills: host.survival.value(rec, V_OXYGEN) };
  await key("Space", true);
  await waitFor(() => ents.y[shark]! >= initial[1] - .12, "The rider could not surface", 15_000);
  await key("Space", false);
  report.resurfaced = position();
  await aim(ents.yaw[shark]! * Math.PI / 32768, -.6);
  await key("KeyW", true);
  await waitFor(() => ents.y[shark]! < -4, "The second dive failed");
  await key("KeyW", false);
  await useUntil(() => client.drive < 0 && ents.mode[client.ent] === MODE_SWIM, "The survivor did not resume swimming");
  report.dismount = { player: [ents.x[client.ent], ents.y[client.ent], ents.z[client.ent]], shark: position() };
  await Bun.sleep(650);
  const film = await observer.tab.send("Runtime.evaluate", { expression: 'window.endSharkFilm();window.sharkFilm', awaitPromise: true, returnByValue: true });
  if (film.exceptionDetails || !film.result?.value) throw new Error("The WebGL canvas recording failed");
  writeFileSync(join(out, "ride.webm"), Buffer.from(film.result.value, "base64"));
  report.distance = Math.hypot(deep[0] - initial[0], deep[2] - initial[2]);
  writeFileSync(join(out, "ride.json"), JSON.stringify(report, null, 2));
  console.log("Dive, turn, cruise, bite, surface and underwater dismount passed");
} finally {
  clearInterval(hold);
  for (const tab of tabs) tab.close();
  for (const b of browsers) b.kill();
  await Promise.all(browsers.map(b => b.exited));
  server.stop();
  rmSync(temp, { recursive: true, force: true });
}
