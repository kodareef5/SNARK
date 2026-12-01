// bun tools/bench/collision-drive.ts tree | bridge san-francisco.snmap | miami miami.snmap [--boost] [--software]
// Drives the built desktop client through keyboard input. Uses a fresh local session and an ephemeral world.
// Miami starts the Berlinetta from rest. --boost gives a Zephyr a 60 m/s rolling entry on the same street.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { measure, partsText } from "../../server/admin/parts.ts";
import { startServer } from "../../server/main.ts";
import type { Stats } from "../../shared/admin.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { gameBrowser, until } from "./driving-browser.ts";

const course = process.argv[2];
if (course !== "bridge" && course !== "tree" && course !== "miami") throw new Error("Choose tree, bridge or miami. The city courses take a built map.");
const city = course !== "tree";
const miami = course === "miami";
const boost = process.argv.includes("--boost");
if (boost && !miami) throw new Error("The boost course needs Miami.");
function tickTimes(times: number[]) {
  if (!times.length) return null;
  times.sort((a, b) => a - b);
  const at = (fraction: number) => Number(times[Math.min(times.length - 1, Math.floor(fraction * times.length))]!.toFixed(2));
  return { ticks: times.length, medianMs: at(.5), p95Ms: at(.95), p99Ms: at(.99), worstMs: at(1) };
}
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
  const start: [number, number, number, number, number] = miami ? [8782.1372, 7811.555, .03872067, .99925007, boost ? 250 : 400] :
    city ? [158.519, 110.690, 210.477 - 158.519, 106.761 - 110.690, 52.1] : [152, 35, 0, 1, 77];
  const [x, z, dx0, dz0, length] = start;
  const yaw = Math.atan2(dx0, dz0), dx = Math.sin(yaw), dz = Math.cos(yaw);
  const model = boost ? "core:zephyr" : miami ? "core:berlinetta" : "core:compact";
  if (city) Object.assign(world.spawn, { x, z, yaw: Math.round(yaw * 65536 / (2*Math.PI)) & 65535 });
  let car = -1;
  for (const lift of [0, .25, .55, 1.1]) {
    car = host.spawnVehicle(model, x, z, 0, yaw, city ? { y: (miami ? world.hf.heightAt(x, z) : 22.705) + lift } : {});
    if (car >= 0) break;
  }
  if (car < 0) throw new Error("Car placement failed.");
  browser = await gameBrowser(server, "course", new URLSearchParams({ trip: "1", tier: miami ? "high" : "lowpoly" }));
  const { tab, client } = browser;
  const seat = world.reg.vehicle[ents.kind[car]!]!.seats[0]!, at = [0,0,0];
  host.urban.door(car, seat, world.reg.move[ents.kind[client.ent]!]!.radius, at);
  ents.setPosition(client.ent, at[0]!, at[1]!, at[2]!); world.history.discontinuity(client.ent);
  const boarded = host.urban.mount(client, car);
  if (boarded !== 0) throw new Error(`Driver seat refused (${boarded}) at ${at.join(", ")} on ${model}`);
  await until(() => client.drive === car, "Boarding");
  await Bun.sleep(700);
  for (const type of ["mousePressed", "mouseReleased"]) await tab.send("Input.dispatchMouseEvent", { type, x: 260, y: 180, button: "left", clickCount: 1 });
  const driver = host.records.byPid.get(client.pid)!, vehicle = host.records.byPid.get(ents.pid[car]!)!;
  const hp = () => host.survival.value(vehicle, V_HEALTH), health = hp(), crew = host.survival.value(driver, V_HEALTH), xp = driver.xp;
  const sx = ents.x[car]!, sz = ents.z[car]!;
  const along = () => (ents.x[car]!-sx)*dx + (ents.z[car]!-sz)*dz;
  let speedBefore = 0, speedAfter = 0, maxSide = 0, minUp = 1, peak = 0, broke = false;
  const speed = () => Math.hypot(ents.vx[car]!, ents.vz[car]!);
  const driveTicks: number[] = [], fastTicks: number[] = [];
  let measuring = false;
  let fastStart = 0, fastEnd = 0, longestStart = 0, longestEnd = 0;
  const tick = host.game.tick.bind(host.game);
  host.game.tick = () => {
    const before = speed(), at = performance.now(); tick();
    const cost = performance.now() - at;
    if (measuring) driveTicks.push(cost);
    if (measuring && boost && before >= 75) {
      fastTicks.push(cost);
      fastEnd = performance.timeOrigin + at;
      if (!fastStart) fastStart = fastEnd;
      if (fastEnd - fastStart >= longestEnd - longestStart) { longestStart = fastStart; longestEnd = fastEnd; }
    } else fastStart = 0;
    peak = Math.max(peak, speed());
    const v = ents.vrow[car]!;
    minUp = Math.min(minUp, 1 - 2*(ents.vehicleQx[v]!**2 + ents.vehicleQz[v]!**2));
    maxSide = Math.max(maxSide, Math.abs((ents.x[car]!-sx)*dz - (ents.z[car]!-sz)*dx));
    if (!city && !broke && host.harvest!.crushed(6, 0)) { broke = true; speedBefore = before; speedAfter = speed(); }
  };
  const key = (code: "ShiftLeft" | "KeyW", down: boolean) => {
    const shift = code === "ShiftLeft";
    return tab.send("Input.dispatchKeyEvent", { type: down ? "rawKeyDown" : "keyUp", key: shift ? "Shift" : "w", code,
      windowsVirtualKeyCode: shift ? 16 : 87, nativeVirtualKeyCode: shift ? 16 : 87 });
  };
  const counters = () => tab.value<{ at: number; origin: number; corrections: number; stateCorrections: number; unheld: number; bytesIn: number; bytesOut: number }>(
    "({at: snarkTrip.app.nowMs, origin: performance.timeOrigin, ...snarkTrip.app.session.stats})");
  await tab.value("snarkTrip.app.ui.settings.debug = true");
  await until(() => tab.value<boolean>("!!snarkTrip.app.ui.debug?.shots"), "Debug recorder");
  await tab.value("snarkTrip.app.ui.debug.shots.paused = true");
  if (boost) {
    ents.vx[car] = 60 * dx; ents.vz[car] = 60 * dz;
    world.history.discontinuity(car);
    await until(() => tab.value<boolean>("Math.hypot(snarkTrip.app.session.own.vx, snarkTrip.app.session.own.vz) > 55"), "Rolling entry", 5000);
    await Bun.sleep(150);
  }
  const entrySpeed = speed(), startAlong = along(), distance = () => along() - startAlong;
  const before = await counters();
  const begin = world.tick;
  measuring = true;
  if (boost) await key("ShiftLeft", true);
  await key("KeyW", true);
  try {
    await until(() => distance() >= length && (city || broke), course+" crossing", 45000);
  } catch (e) {
    throw new Error(`${course} stopped at (${ents.x[car]}, ${ents.y[car]}, ${ents.z[car]}), ${distance().toFixed(1)} m along, ${maxSide.toFixed(1)} m across, peak ${peak.toFixed(1)} m/s`, { cause: e });
  }
  await key("KeyW", false);
  if (boost) await key("ShiftLeft", false);
  const after = await counters();
  measuring = false;
  const distanceRun = distance(), simulatedSeconds = (world.tick - begin) / TICK_RATE;
  const hullDamage = health - hp(), occupantDamage = crew - host.survival.value(driver, V_HEALTH), xpGained = driver.xp - xp, seated = client.drive === car;
  host.game.tick = tick;
  const frames = (from: number, to: number) => tab.value<{ frames: number; middle: number; p95: number; p99: number; worst: number; over33: number; longTasks: number }>(
    `snarkTrip.app.ui.debug.perf.summary(${from}, ${to})`);
  const perf = await frames(before.at, after.at);
  const seconds = (after.at - before.at) / 1000, bytesIn = after.bytesIn - before.bytesIn;
  const stats = await fetch(`http://127.0.0.1:${server.port}/admin/stats.json`).then(r => r.json()) as Stats;
  const meter = stats.ticks.seconds, full = meter.at.flatMap((at, i) => at >= before.origin + before.at && at + 1000 <= after.origin + after.at ? [i] : []);
  const parts = host.game.parts.report();
  const slowest = parts.recent.filter(t => t.at >= before.origin + before.at && t.at <= after.origin + after.at).sort((a, b) => b.ms - a.ms)[0];
  const serverTicks = { ...tickTimes(driveTicks), meterSeconds: full.length, meterTicks: full.reduce((n, i) => n + meter.ticks[i]!, 0),
    meterWorstMs: Math.max(0, ...full.map(i => meter.worst[i]!)), dropped: full.reduce((n, i) => n + meter.dropped[i]!, 0),
    slowestLongTick: slowest ? { ms: slowest.ms, lateMs: slowest.late, cause: measure(parts.limit, slowest).whose, parts: partsText(slowest) } : null };
  const fastFrames = longestEnd > longestStart ? await frames(longestStart - before.origin, longestEnd - before.origin) : null;
  const at75 = fastFrames ? { serverTicks: tickTimes(fastTicks), simulatedSeconds: fastTicks.length / TICK_RATE,
    longestSeconds: (longestEnd - longestStart) / 1000, frames: fastFrames.frames, frameP99Ms: fastFrames.p99, frameWorstMs: fastFrames.worst,
    over33Ms: Math.round(fastFrames.over33 * fastFrames.frames), longTasks: fastFrames.longTasks } : null;
  const result = { course, model, launch: boost ? "rolling" : "standing", seededSpeed: boost ? 60 : 0, entrySpeed, frames: perf.frames, medianMs: perf.middle, p95Ms: perf.p95, p99Ms: perf.p99, worstMs: perf.worst,
    over33Ms: Math.round(perf.over33 * perf.frames), longTasks: perf.longTasks, corrections: after.corrections - before.corrections,
    stateCorrections: after.stateCorrections - before.stateCorrections, unheld: after.unheld - before.unheld, bytesIn, bytesOut: after.bytesOut - before.bytesOut,
    bytesInPerSecond: Math.round(bytesIn / seconds), distance: distanceRun, seconds, simulatedSeconds, serverTicks, at75,
    peak, minUp, maxSide, broke, speedBefore, speedAfter, hullDamage, occupantDamage, xp: xpGained, seated };
  console.log(JSON.stringify(result));
  const reachedSpeed = boost ? peak >= 79 && fastFrames && fastFrames.frames >= 10 : peak >= 40;
  const stayedOnRoad = minUp >= .85 && maxSide <= 3 && (!miami || reachedSpeed && !result.hullDamage);
  const struckTree = broke && speedAfter < speedBefore && result.hullDamage > 0 && !result.xp;
  if (!serverTicks.ticks || perf.frames < 30 || !result.seated || result.occupantDamage || !(city ? stayedOnRoad : struckTree)) throw new Error("Course outcome failed");
} catch (error) {
  if (browser) console.error(await browser.tab.value<string>("document.body.innerText.slice(-1400)").catch(() => "Browser closed"));
  throw error;
} finally {
  await browser?.close();
  server?.stop(); rmSync(profile, { recursive: true, force: true });
}
