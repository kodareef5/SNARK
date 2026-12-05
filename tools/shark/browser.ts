// bun tools/shark/browser.ts client/dist var/shark/breach/browser
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DEV_CONFIG, startServer } from "../../server/main.ts";
import { loadConfigFolder } from "../../server/settings/config.ts";
import { builtWire, sourceWire } from "../../server/wire.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { MF_DOWN, MODE_SWIM, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { CHROME_FLAGS, findChrome } from "../chrome.ts";
import { devtools } from "../map/trip.ts";

const dist = resolve(process.argv[2] ?? "client/dist"), out = resolve(process.argv[3] ?? "var/shark/breach/browser");
if (builtWire(dist) !== sourceWire() || !builtWire(dist)) throw new Error("Build the client for this revision first.");
const chrome = findChrome();
if (!chrome) throw new Error("The browser course needs Chrome.");
mkdirSync(out, { recursive: true });
const scratch = mkdtempSync(join(out, "session-"));
const map = join(scratch, "pool.snmap"), depth = 8, pierX = 148;
writeFileSync(map, writeMap(flatMap(4, { id: "preview:breach", seaLevel: depth, spawns: [{ name: "Pool", x: 118, z: 96, yaw: 0 }],
  statics: [-3, 0, 3].flatMap(dx => [102, 105, 108].map(z => ({ kind: "core:ceiling", x: pierX + dx, y: depth + 2.8, z, yaw: 0 }))) })));
const server = startServer({ dev: true, hostname: "127.0.0.1", port: 0, dbPath: join(scratch, "course.db"),
  map, clientDir: dist, config: loadConfigFolder(DEV_CONFIG, []).rules });
const { host } = server, { world } = host, { ents, reg } = world;
const profile = join(scratch, "rider");
const browser = Bun.spawn([chrome, "--headless=new", ...CHROME_FLAGS, "--mute-audio", "--disable-extensions",
  "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
  "--no-first-run", "--window-size=1050,740", "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank"],
  { stdout: "ignore", stderr: "ignore" });
const deadline = async (check: () => unknown, why: string, ms = 12_000) => {
  const end = Date.now() + ms;
  do { if (await check()) return; await Bun.sleep(45); } while (Date.now() < end);
  throw new Error(why);
};
let tab: Awaited<ReturnType<typeof devtools>> | undefined;
try {
  const page = tab = await devtools(profile);
  const app = <T>(js: string) => page.value<T>("(()=>{const a=window.snarkTrip.app;" + js + "})()");
  await page.send("Page.navigate", { url: "http://127.0.0.1:" + server.port + "/?quick&trip&scale=1&tier=high&name=breach_rider" });
  await deadline(() => page.value("window.snarkTrip?.app?.session?.predicting"), "The browser did not join", 90_000);
  const c = host.game.clients.find(c => c?.active && !c.closed && c.name === "breach_rider")!;
  const rider = host.records.byPid.get(c.pid)!, shard = reg.index.get("core:element_shard")!;
  host.survival.gods.add(rider.pid);
  rider.engrams.push(reg.index.get("core:engram-saddle_great_white_shark_tek")!);
  const boat = host.spawnVehicle("core:boat", 120, 109, 0, Math.PI / 2);
  if (boat < 0) throw new Error("The utility launch could not be placed");
  const results = [], strikes = new Set<number>();
  host.game.players.onMountBreachHit.on(e => strikes.add(e));
  const consoleLine = async (line: string) => {
    await deadline(() => world.tick >= c.textReadyAt, "The console is busy");
    await app('if(!a.ui.console.open){a.key("Backquote",true);a.key("Backquote",false)}a.ui.console.edit(' +
      JSON.stringify(line) + ');a.key("Enter",true);a.key("Enter",false);if(a.ui.console.open){a.key("Backquote",true);a.key("Backquote",false)}');
  };
  if (!await app("return a.session.admin")) {
    await consoleLine("enablecheats");
    await deadline(() => app("return a.session.admin"), "Console admin sign-in failed");
  }
  for (const [name, x] of [["launch", 120], ["steep", 174], ["pier", pierX]] as const) {
    const foot = name === "steep" ? depth - 4 : .25;
    const mount = host.spawnCreature("core:great_white_shark", x, 96, 1, "admin", foot);
    const rec = host.records.byPid.get(ents.pid[mount]!)!;
    rec.team = rider.team; rec.saddle = reg.index.get("core:saddle_great_white_shark_tek")!;
    host.items.mint(rec, shard, 12); host.refreshBody(rec); host.creatures.claimed(mount); host.creatures.mind.stay(mount, 0xffffffff);
    ents.stamina[mount] = ents.staminaMax[mount]! * STAMINA_UNITS;
    ents.yaw[mount] = 0;
    ents.setPosition(c.ent, x - 1.5, foot + .25, 96); world.history.discontinuity(c.ent);
    if (host.riding.mount(c, mount) !== RESULT_OK) throw new Error("Cannot mount for " + name);
    await deadline(() => app('return a.session.driving===' + mount), "The mount never reached the rider");
    await consoleLine("setting BreachViewUp 1.3");
    await deadline(() => app('return a.session.registry.tamedMove[a.session.own.kind]?.breach?.raw.viewUp===1.3'), "The live row did not reach the rider");
    await app('a.ui.settings.debug=true');
    await deadline(() => app('return a.ui.debug?.tabs.some(t=>t.name==="Breach" && t.shown(a.ui.debug))'), "Breach drawer missing");
    await app('const d=a.ui.debug;d.show(d.tabs.findIndex(t=>t.name==="Breach"));d.focused=false;a.holdLook(0,0);a.controls.yaw=a.controls.pitch=0');
    await Bun.sleep(350);
    await page.shot(join(out, name + "-mounted.png"));
    const shardStart = host.items.inv(rec).total(shard);
    await app(`
      const s=a.session,b=s.own,t=s.tickClock,frames=[];
      window.breachTrial={frames,finished:false};
      a.key("KeyC",true);
      let air=false, launch=0, nextShot=0, releaseShot=0, held=false, ended=false;
      function keep() {
        const elapsed=s.tickClock-t;
        const wet=b.mode===${MODE_SWIM}, seated=s.driving===${mount};
        if (!wet && seated && !air) { air=true; launch=elapsed; }
        let aim=elapsed<${name === "steep" ? 30 : 12} ? 0 : ${name === "steep" ? 80 : 60}*Math.PI/180;
        if (air) {
          if (elapsed-launch>=${name === "steep" ? 5 : 0}) aim=Math.atan2(b.vy,Math.hypot(b.vx,b.vz));
          a.key("KeyC",false);
          if (!held && !wet && seated && elapsed>=nextShot) {a.mouseButton(2,true);held=true;releaseShot=elapsed+3;nextShot=elapsed+19;}
          else if (held && elapsed>=releaseShot) {a.mouseButton(2,false);held=false;}
        }
        const yaw=air && elapsed-launch<10 ? .35 : 0;
        a.holdLook(yaw,aim);a.controls.yaw=yaw;a.controls.pitch=aim;
        const own=a.scene.own, ch=a.scene.characters, rig=ch.creature(b.kind)?.rig;
        const pose=own && ch.drawnPose(own.id,own.kind,own.tick);
        let nose=null;
        if (pose && rig) {
          const f=rig.names.indexOf("skull")*3, k=rig.names.indexOf("caudal_upper")*3, xyz=pose.pos;
          nose=Math.atan2(xyz[f+1]-xyz[k+1],Math.hypot(xyz[f]-xyz[k],xyz[f+2]-xyz[k+2]))*180/Math.PI;
        }
        frames.push({t:elapsed,mode:b.mode,seated,x:b.x,y:b.y,z:b.z,vy:b.vy,camY:a.cam.y,status:a.hud.ammo,
          tilt:b.tilt*360/65536,nose,
          corrections:s.stats.corrections,shake:s.breachShake,tab:a.ui.debug.tabs[a.ui.debug.tab].name});
        if (!seated || (air && wet)) ended=true;
        if ((ended && frames.length>25) || elapsed>165) {
          a.mouseButton(2,false);a.key("KeyC",false);window.breachTrial.finished=true;return;
        }
        requestAnimationFrame(keep);
      }
      keep();
    `);
    let pic = false, apexSeen = false;
    await deadline(async () => {
      const state = await app<{ air: boolean; y: number; vy: number }>('const s=a.session;return {air:s.driving===' + mount +
        ' && s.own.mode!==' + MODE_SWIM + ',y:s.own.y,vy:s.own.vy}');
      if (state.air && !pic) { pic = true; await page.shot(join(out, name + "-air.png")); }
      if (name === "launch" && state.air && !apexSeen && state.y > depth + 2.5 && Math.abs(state.vy) < 5) {
        apexSeen = true; await page.shot(join(out, "launch-apex.png"));
      }
      return app('return window.breachTrial.finished');
    }, "The course timed out on " + name, 25_000);
    await Bun.sleep(400);
    await page.shot(join(out, name + "-after.png"));
    const frames = await app<{ y: number; mode: number; seated: boolean; z: number; camY: number; corrections: number; nose: number | null; tilt: number }[]>('return window.breachTrial.frames');
    const airborne = frames.filter(f => f.mode !== MODE_SWIM && f.seated), down = !!(ents.mflags[mount]! & MF_DOWN);
    const waterCrossings = frames.filter((f, i) => i > 0 && (f.camY > depth) !== (frames[i - 1]!.camY > depth)).length;
    const exit = frames.findIndex(f => f.mode !== MODE_SWIM && f.seated);
    const before = frames[exit - 1]?.nose, after = frames[exit]?.nose;
    const exitNoseChange = before != null && after != null ? after - before : null;
    const row = { name, waterCrossings, exitNoseChange, corrections: frames.at(-1)!.corrections - frames[0]!.corrections,
      frames: frames.length, airborne: airborne.length, apex: airborne.length ? Math.max(...airborne.map(f => f.y)) - depth : null,
      x: ents.x[mount], z: ents.z[mount], hit: strikes.has(mount), seated: c.drive === mount, down, shardsSpent: shardStart - host.items.inv(rec).total(shard) };
    writeFileSync(join(out, name + ".json"), JSON.stringify({ ...row, frames }, null, 2));
    console.log(JSON.stringify(row)); results.push(row);
    if (name !== "pier") {
      if (name === "steep" && (exitNoseChange === null || Math.abs(exitNoseChange) > 10 || !row.seated || row.hit)) throw new Error("The steep launch snapped or missed");
      if (name === "launch" && (!apexSeen || (row.apex ?? 0) < 2 || row.waterCrossings !== 2 || !row.seated || row.z! <= 112 || !row.shardsSpent)) throw new Error("The browser rider did not clear the launch and fire");
      host.riding.dismount(c);
      await deadline(() => c.drive < 0 && !host.riding.occupied(mount), "The rider did not dismount");
      await deadline(() => app('return a.session.driving<0'), "The rider still sees the old mount");
    } else if (row.seated || !row.hit || !row.down) throw new Error("The pier failed to knock and unseat the rider");
  }
  writeFileSync(join(out, "course.json"), JSON.stringify(results, null, 2));
} finally {
  tab?.close(); browser.kill(); await browser.exited; server.stop();
  rmSync(scratch, { recursive: true, force: true });
}
