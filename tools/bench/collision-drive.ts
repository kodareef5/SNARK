// bun tools/bench/collision-drive.ts tree | bridge san-francisco.snmap | miami miami.snmap [--software]
// Drives the built desktop client through keyboard input. Uses a fresh local session and an ephemeral world.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "../../server/main.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { gameBrowser, until } from "./driving-browser.ts";

const course = process.argv[2];
if (course !== "bridge" && course !== "tree" && course !== "miami") throw new Error("Choose tree, bridge or miami. The city courses take a built map.");
const city = course !== "tree";
const miami = course === "miami";
const profile = mkdtempSync(join(tmpdir(), "snark-collision-"));
let server: ReturnType<typeof startServer> | undefined;
let browser: Awaited<ReturnType<typeof gameBrowser>> | undefined;

try {
  let path = process.argv[3];
  if (city && (!path || !existsSync(path))) throw new Error("The city course requires its built map.");
  if (!city) {
    path = join(profile, "tree.snmap");
    const first = new Uint32Array(17); first.fill(1, 7);
    writeFileSync(path, writeMap(flatMap(4, { nodes: [{ kinds: ["core:tree"], first, kind: new Uint8Array([0]), x: new Uint16Array([24576]), z: new Uint16Array([28672]), yaw: new Uint16Array([0]) }],
      spawns: [{ name: "Course", x: 147, z: 35, yaw: 0 }] })));
  }
  server = startServer({ dev: true, hostname: "127.0.0.1", port: 0, map: path, clientDir: process.env.CLIENT_DIR });
  const host = server.host, { world } = host, ents = world.ents;
  host.setSetting("GenericXPMultiplier", "0");
  const x = miami ? 8782.1372 : city ? 158.519 : 152, z = miami ? 7811.555 : city ? 110.690 : 35;
  // The Miami road carries a full-throttle Berlinetta across 400 m of level carriageway.
  const yaw = miami ? Math.atan2(.03872067, .99925007) : city ? Math.atan2(210.477 - x, 106.761 - z) : 0, dx = Math.sin(yaw), dz = Math.cos(yaw);
  if (city) Object.assign(world.spawn, { x, z, yaw: Math.round(yaw * 65536 / (2*Math.PI)) & 65535 });
  let car = -1;
  for (const lift of [0, .25, .55, 1.1]) {
    car = host.spawnVehicle(miami ? "core:berlinetta" : "core:compact", x, z, 0, yaw, city ? { y: (miami ? world.hf.heightAt(x, z) : 22.705) + lift } : {});
    if (car >= 0) break;
  }
  if (car < 0) throw new Error("Car placement failed.");
  browser = await gameBrowser(server, "course", new URLSearchParams({ trip: "1", tier: miami ? "high" : "lowpoly" }));
  const { tab, client } = browser;
  const seat = world.reg.vehicle[ents.kind[car]!]!.seats[0]!, at = [0,0,0];
  host.urban.door(car, seat, world.reg.move[ents.kind[client.ent]!]!.radius, at);
  ents.setPosition(client.ent, at[0]!, at[1]!, at[2]!); world.history.discontinuity(client.ent);
  if (host.urban.mount(client, car) !== 0) throw new Error("Driver seat unavailable");
  await until(() => client.drive === car, "Boarding");
  await Bun.sleep(700);
  for (const type of ["mousePressed", "mouseReleased"]) await tab.send("Input.dispatchMouseEvent", { type, x: 260, y: 180, button: "left", clickCount: 1 });
  const driver = host.records.byPid.get(client.pid)!, vehicle = host.records.byPid.get(ents.pid[car]!)!;
  const hp = () => host.survival.value(vehicle, V_HEALTH), health = hp(), crew = host.survival.value(driver, V_HEALTH), xp = driver.xp;
  const sx = ents.x[car]!, sz = ents.z[car]!;
  let speedBefore = 0, speedAfter = 0, maxSide = 0, minUp = 1, peak = 0, broke = false;
  const speed = () => Math.hypot(ents.vx[car]!, ents.vz[car]!);
  const tick = host.game.tick.bind(host.game);
  host.game.tick = () => {
    const before = speed(); tick();
    peak = Math.max(peak, speed());
    const v = ents.vrow[car]!;
    minUp = Math.min(minUp, 1 - 2*(ents.vehicleQx[v]!**2 + ents.vehicleQz[v]!**2));
    maxSide = Math.max(maxSide, Math.abs((ents.x[car]!-sx)*dz - (ents.z[car]!-sz)*dx));
    if (!city && !broke && host.harvest!.crushed(6, 0)) { broke = true; speedBefore = before; speedAfter = speed(); }
  };
  const key = (down: boolean) => tab.send("Input.dispatchKeyEvent", { type: down ? "rawKeyDown" : "keyUp", key: "w", code: "KeyW", windowsVirtualKeyCode: 87, nativeVirtualKeyCode: 87 });
  const counters = () => tab.value<{ at: number; corrections: number; stateCorrections: number; unheld: number; bytesIn: number; bytesOut: number }>(
    "({at: snarkTrip.app.nowMs, ...snarkTrip.app.session.stats})");
  await tab.value("snarkTrip.app.ui.settings.debug = true");
  await until(() => tab.value<boolean>("!!snarkTrip.app.ui.debug?.shots"), "Debug recorder");
  await tab.value("snarkTrip.app.ui.debug.shots.paused = true");
  const before = await counters();
  const begin = world.tick;
  await key(true);
  const distance = () => (ents.x[car]!-sx)*dx + (ents.z[car]!-sz)*dz;
  try {
    await until(() => city ? distance() >= (miami ? 400 : 52.1) : broke && ents.z[car]! >= 112, course+" crossing", 45000);
  } catch (e) {
    throw new Error(`${course} stopped at (${ents.x[car]}, ${ents.y[car]}, ${ents.z[car]}), ${distance().toFixed(1)} m along, ${maxSide.toFixed(1)} m across, peak ${peak.toFixed(1)} m/s`, { cause: e });
  }
  await key(false);
  const after = await counters();
  const perf = await tab.value<{ frames: number; middle: number; p95: number; p99: number; worst: number; over33: number; longTasks: number }>(
    `snarkTrip.app.ui.debug.perf.summary(${before.at}, ${after.at})`);
  const seconds = (after.at - before.at) / 1000, bytesIn = after.bytesIn - before.bytesIn;
  const result = { course, frames: perf.frames, medianMs: perf.middle, p95Ms: perf.p95, p99Ms: perf.p99, worstMs: perf.worst,
    over33Ms: Math.round(perf.over33 * perf.frames), longTasks: perf.longTasks, corrections: after.corrections - before.corrections,
    stateCorrections: after.stateCorrections - before.stateCorrections, unheld: after.unheld - before.unheld, bytesIn, bytesOut: after.bytesOut - before.bytesOut,
    bytesInPerSecond: Math.round(bytesIn / seconds), distance: distance(), seconds, simulatedSeconds: (world.tick - begin) / TICK_RATE,
    peak, minUp, maxSide, broke, speedBefore, speedAfter, hullDamage: health-hp(), occupantDamage: crew-host.survival.value(driver,V_HEALTH), xp: driver.xp-xp, seated: client.drive === car };
  console.log(JSON.stringify(result));
  const stayedOnRoad = minUp >= .85 && maxSide <= 3 && (!miami || peak >= 40 && !result.hullDamage);
  const struckTree = broke && speedAfter < speedBefore && result.hullDamage > 0 && !result.xp;
  if (perf.frames < 30 || !result.seated || result.occupantDamage || !(city ? stayedOnRoad : struckTree)) throw new Error("Course outcome failed");
} catch (error) {
  if (browser) console.error(await browser.tab.value<string>("document.body.innerText.slice(-1400)").catch(() => "Browser closed"));
  throw error;
} finally {
  await browser?.close();
  server?.stop(); rmSync(profile, { recursive: true, force: true });
}
