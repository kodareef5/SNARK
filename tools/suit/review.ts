// The Meridian flight suit flown as a player flies it (planning/workstreams/suit-flight.md): a real server, the client's own
// App with its keys, prediction, pose and cameras, the pack with its textures, and the software renderer. One flight off
// the proving ground's western hill, pictured at its moments from behind and from the eye, and a table of what it measures.
//
//   bun tools/suit/review.ts [--out var/suit/review] [--size 960x600] [--tier high] [--rows "SuitBoostSpeed=26,SuitCoastDrag=0.2"] [--table-only]
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { App } from "../../client/core/app.ts";
import { LOOK_SPEED } from "../../client/core/controls.ts";
import type { FramePacket } from "../../client/core/render/packet.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { loadConfig } from "../../server/settings/config.ts";
import { defaultLook } from "../../shared/anim/look.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { BTN_JUMP, BTN_SPRINT, JET_BOOST, JET_CAPACITY, JET_FIST, JET_FULL_SUIT, JET_HOVER, JET_LIFT } from "../../shared/sim/character.ts";
import { SUIT_ROWS, suitTuning, type SuitTuning } from "../../shared/sim/suit-params.ts";
import { FakeNet } from "../../tests/fixtures/assetnet.ts";
import { Harness } from "../../tests/fixtures/net.ts";
import { SOURCE } from "../art/source.ts";
import { corePack, namedTextures, rgbaOf, splitWithTextures } from "../snap/files.ts";
import { encodePng } from "../snap/png.ts";
import { Rasterizer } from "../snap/raster.ts";
import { drawUi } from "../snap/ui.ts";

const TICK_MS = 1000 / 30;
const DEG = 180 / Math.PI;

/** "SuitBoostSpeed=26,SuitCoastDrag=0.2" as the [SnarkSettings] lines a server's ini holds; an unknown name throws. */
export function suitGus(rows = ""): string {
  const lines = rows.split(/[,\n]/).map((r) => r.trim()).filter(Boolean);
  for (const line of lines) {
    const name = line.split("=")[0]!.trim();
    if (!SUIT_ROWS.some((r) => r.name === name)) throw new Error(`no suit setting ${name}`);
  }
  return `[SnarkSettings]\n${lines.join("\n")}\n`;
}

/** The suit's numbers as `rows` sets them, each held to its range as the server holds it. */
export function suitNumbers(rows = ""): SuitTuning {
  const given: Record<string, number> = {};
  for (const line of rows.split(/[,\n]/).map((r) => r.trim()).filter(Boolean)) {
    const [name, value] = line.split("=");
    const row = SUIT_ROWS.find((r) => r.name === name!.trim());
    if (row) given[row.key] = Number(value);
  }
  return suitTuning(given);
}

export interface SuitMeasures {
  readonly rows: string;
  /** Seconds from level hover until the speed is within 0.5 m/s of the level boost speed, and the speed it then holds. */
  readonly toTopSeconds: number;
  readonly topSpeed: number;
  /** A quarter turn flicked at boost speed: seconds until the path is within 5 degrees of the new aim. */
  readonly turnSeconds: number;
  /** Widest the path strays from the new aim line through the point of the flick, in metres. */
  readonly turnDrift: number;
  /** Metres flown over the turn by the radians turned. */
  readonly turnRadius: number;
  /** After Shift is let go at boost speed: metres over the ground and metres lost at 1, 2 and 3 s. */
  readonly coast: readonly { readonly seconds: number; readonly distance: number; readonly drop: number; readonly speed: number; readonly landed: boolean }[];
  /** Space added at boost speed: metres and seconds until under 1 m/s. */
  readonly stopDistance: number;
  readonly stopSeconds: number;
  /** Level boost on a full reserve, from a standstill in the air: metres and seconds until the reserve is empty. */
  readonly range: number;
  readonly rangeSeconds: number;
}

export interface ReviewRow {
  readonly what: string;
  readonly value: number;
  readonly unit: string;
}

interface Flyer {
  readonly h: Harness;
  readonly wearer: ClientSession;
  readonly input: { buttons: number; moveX: number; moveZ: number; yaw: number; pitch: number };
}

function fitted(rows: string): Flyer {
  const h = new Harness({}, 1, 30, { dev: true, config: loadConfig({ gus: suitGus(rows) }).rules });
  const wearer = h.join("pilot");
  h.run(500);
  h.say(wearer, "enablecheats");
  h.say(wearer, "armor meridian");
  h.run(400);
  if (wearer.own.jetGear !== JET_FULL_SUIT) throw new Error("suit review: the suit is not on");
  return { h, wearer, input: h.pilots[0]! };
}

const flat = (o: { vx: number; vz: number }) => Math.hypot(o.vx, o.vz);

/** On the ground at x z until the reserve is full, then let go still in the air at y, facing +z, keys up. */
function launch(f: Flyer, x: number, y: number, z: number): void {
  const { h, wearer, input } = f;
  Object.assign(input, { buttons: 0, moveX: 0, moveZ: 0, yaw: 0, pitch: 0 });
  h.say(wearer, `tp ${x} ${z}`);
  for (let i = 0; i < 400 && !(wearer.own.grounded && wearer.own.jetSpent === 0); i++) h.run(100);
  h.say(wearer, `tp ${x} ${y} ${z}`, 100);
}

/** Space then Space+Shift until still and level, then Space let go: the boost from level hover, run until top speed. */
function boostFromHover(f: Flyer, top: number): number {
  const { h, wearer, input } = f;
  const thrust = (): number => wearer.own.jetThrust;
  input.buttons = BTN_JUMP | BTN_SPRINT;
  h.run(1200);
  if (thrust() !== JET_HOVER) throw new Error("suit review: it did not hover");
  input.buttons = BTN_SPRINT;
  const start = h.now;
  while (Math.hypot(flat(wearer.own), wearer.own.vy) < top - 0.5) {
    h.run(TICK_MS);
    if (h.now - start > 10000 || thrust() !== JET_BOOST) throw new Error("suit review: the boost never reached its speed");
  }
  return (h.now - start) / 1000;
}

/** Each number of the table, flown on a real server with the settings `rows` gives and one joined page's own prediction. */
export function suitMeasures(opts: { rows?: string } = {}): SuitMeasures {
  const rows = opts.rows ?? "";
  const sp = suitNumbers(rows);
  const f = fitted(rows);
  const { h, wearer, input } = f;
  const own = () => wearer.own;
  try {
    // Top speed, then the coast off it, along +z over the flat middle of the proving ground, high enough to sink 3 s.
    launch(f, 200, 90, 170);
    const toTopSeconds = boostFromHover(f, sp.boostSpeed);
    h.run(300);
    const topSpeed = flat(own());
    input.buttons = 0;
    const from = { x: own().x, y: own().y, z: own().z, t: h.now };
    const coast: { seconds: number; distance: number; drop: number; speed: number; landed: boolean }[] = [];
    for (const seconds of [1, 2, 3]) {
      while (h.now - from.t < seconds * 1000 - 1) h.run(TICK_MS);
      coast.push({ seconds, distance: Math.hypot(own().x - from.x, own().z - from.z), drop: from.y - own().y, speed: flat(own()), landed: own().grounded });
    }

    // A quarter turn flicked at boost speed, from +z to +x.
    launch(f, 180, 45, 170);
    boostFromHover(f, sp.boostSpeed);
    const flick = { x: own().x, z: own().z, t: h.now };
    input.yaw = Math.PI / 2;
    let turnDrift = 0, flown = 0, turnSeconds = NaN, last = { x: own().x, z: own().z };
    const startHeading = Math.atan2(own().vx, own().vz);
    while (h.now - flick.t < 6000) {
      h.run(TICK_MS);
      flown += Math.hypot(own().x - last.x, own().z - last.z);
      last = { x: own().x, z: own().z };
      turnDrift = Math.max(turnDrift, Math.abs(own().z - flick.z));
      const off = Math.abs(Math.atan2(own().vx, own().vz) - Math.PI / 2) * DEG;
      if (off < 5) { turnSeconds = (h.now - flick.t) / 1000; break; }
    }
    const turned = Math.atan2(own().vx, own().vz) - startHeading;
    const turnRadius = flown / turned;

    // Space added at boost speed: the hover's brake.
    launch(f, 300, 45, 170);
    boostFromHover(f, sp.boostSpeed);
    input.buttons = BTN_JUMP | BTN_SPRINT;
    const brake = { x: own().x, z: own().z, t: h.now };
    while (flat(own()) >= 1 && h.now - brake.t < 10000) h.run(TICK_MS);
    const stopDistance = Math.hypot(own().x - brake.x, own().z - brake.z), stopSeconds = (h.now - brake.t) / 1000;

    // Shift pressed still in the air on a full reserve, held level until the reserve is spent.
    launch(f, 240, 35, 165);
    input.buttons = BTN_SPRINT;
    const go = { x: own().x, z: own().z, t: h.now };
    h.run(TICK_MS * 2);
    while (own().jetThrust === JET_BOOST && own().jetSpent < JET_CAPACITY && h.now - go.t < 130000) h.run(TICK_MS);
    const range = Math.hypot(own().x - go.x, own().z - go.z), rangeSeconds = (h.now - go.t) / 1000;
    input.buttons = 0;

    return { rows, toTopSeconds, topSpeed, turnSeconds, turnDrift, turnRadius, coast, stopDistance, stopSeconds, range, rangeSeconds };
  } finally {
    h.host.shutdown();
  }
}

/** The measures as rows to print or keep. */
export function suitTable(m: SuitMeasures): ReviewRow[] {
  const r = (what: string, value: number, unit: string): ReviewRow => ({ what, value: +value.toFixed(2), unit });
  return [
    r("time to top speed from level hover", m.toTopSeconds, "s"),
    r("top speed, level boost", m.topSpeed, "m/s"),
    r("quarter turn: path within 5 deg of the aim", m.turnSeconds, "s"),
    r("quarter turn: widest drift from the aim line", m.turnDrift, "m"),
    r("quarter turn: radius flown", m.turnRadius, "m"),
    ...m.coast.flatMap((c) => [
      r(`coast ${c.seconds} s: distance`, c.distance, "m"),
      r(`coast ${c.seconds} s: height lost${c.landed ? " (landed)" : ""}`, c.drop, "m"),
      r(`coast ${c.seconds} s: speed`, c.speed, "m/s"),
    ]),
    r("hover stop from boost speed: distance", m.stopDistance, "m"),
    r("hover stop from boost speed: time", m.stopSeconds, "s"),
    r("range of level boost on a full reserve", m.range, "m"),
    r("boost time on a full reserve", m.rangeSeconds, "s"),
  ];
}

export function printTable(rows: readonly ReviewRow[], settings: string): string {
  const wide = Math.max(...rows.map((r) => r.what.length));
  return [`suit review${settings ? ` (${settings})` : " (defaults)"}`, ...rows.map((r) => `  ${r.what.padEnd(wide)}  ${String(r.value).padStart(7)} ${r.unit}`)].join("\n");
}

function uploadOnly(raster: Rasterizer, packet: FramePacket): void {
  if (!(packet.uploads.length + packet.drops.length + packet.assetUploads.length + packet.assetDrops.length + packet.texUploads.length + packet.texDrops.length)) return;
  // As tools/snap.settle does: take the uploads without rasterizing every frame between pictures.
  const counts = [packet.drawCount, packet.tileCount, packet.casterCount, packet.cascadeCount] as const;
  packet.drawCount = packet.tileCount = packet.casterCount = packet.cascadeCount = 0;
  raster.render(packet);
  [packet.drawCount, packet.tileCount, packet.casterCount, packet.cascadeCount] = counts;
  // Taken: a picture drawn from this packet must not take its texture rows a second time.
  packet.uploads.length = packet.drops.length = packet.assetUploads.length = packet.assetDrops.length = packet.texUploads.length = packet.texDrops.length = 0;
}

async function pictures(out: string, width: number, height: number, tier: "high", rows: string) {
  const bytes = corePack(SOURCE), pack = parsePack(bytes);
  const modelled = pack.header.meshes.some((m) => m.id.endsWith("/armor/meridian/torso"));
  const named = await namedTextures(SOURCE);
  const files = splitWithTextures(bytes, (t) => {
    const texture = named.get(t.id);
    if (!texture) throw new Error(`no texture ${t.id}`);
    return rgbaOf(texture.material, t.role, t.top);
  });
  const built = compileContent(CORE_CONTENT);
  if (!built.registry) throw new Error(built.errors.join("\n"));
  const reg = built.registry;
  const h = new Harness({}, 211, 60, { dev: true, clips: pack.clips, rigs: pack.header.rigs, config: loadConfig({ gus: suitGus(rows) }).rules }, reg);
  const boot = parsePack(files.files[0]!), port = new FakeNet(files.files, { keep: true });
  const session = h.join("reviewer", {}, { manual: true, look: defaultLook() });
  const app = new App(session, reg, boot, { manifest: files.manifest, port });
  app.ui.settings.tier = tier;
  app.ui.settings.steady = false;
  let raster: Rasterizer | null = null, packet: FramePacket | null = null;
  const frame = (now: number) => {
    port.advance(now);
    packet = app.frame(now, width, height);
    if (packet && session.world) {
      raster ??= new Rasterizer(width, height, boot, session.world.hf, files.manifest);
      uploadOnly(raster, packet);
    }
  };
  const run = (ms: number) => h.run(ms, frame);
  const shots: { name: string; note: string; view: string; thrust: number; y: number; vy: number; speed: number; heading: number; aim: number; reserve: number; suitDrawn: number }[] = [];
  const o = () => session.own;
  const heading = () => +(Math.atan2(o().vx, o().vz) * DEG).toFixed(1);
  const shoot = (name: string, note: string) => {
    if (!packet || !raster) throw new Error(`${name}: the App made no frame`);
    raster.render(packet);
    drawUi(raster.color, width, height, app.ui.frame);
    writeFileSync(resolve(out, `${String(shots.length + 1).padStart(2, "0")}-${name}.png`), encodePng(width, height, raster.color.slice()));
    let suitDrawn = 0;
    for (let i = 0; i < packet.drawCount; i++) if (files.manifest.meshes[packet.drawMesh[i]!]!.id.includes("/armor/meridian/")) suitDrawn++;
    const shot = {
      name, note, view: app.view.thirdPerson ? "behind" : "eye", thrust: o().jetThrust, y: +o().y.toFixed(1), vy: +o().vy.toFixed(2),
      speed: +flat(o()).toFixed(2), heading: heading(), aim: +(app.controls.yaw * DEG).toFixed(1), reserve: +(1 - o().jetSpent / JET_CAPACITY).toFixed(2), suitDrawn,
    };
    shots.push(shot);
    console.log(`${shots.length} ${name} (${shot.view}): thrust ${shot.thrust}, y ${shot.y}, vy ${shot.vy}, speed ${shot.speed}, heading ${shot.heading}, aim ${shot.aim}, reserve ${shot.reserve}, suit pieces drawn ${suitDrawn}`);
  };
  const must = (what: string, ok: boolean) => { if (!ok) throw new Error(`suit review: ${what}`); };
  const behind = (on: boolean) => {
    if (app.view.thirdPerson !== on) { app.key("KeyV", true); run(40); app.key("KeyV", false); run(40); }
    must(`the view is ${on ? "behind" : "at the eye"}`, app.view.thirdPerson === on);
  };
  /** The mouse moved over `ms` until the view has turned `radians` (left is positive), as a hand turns it. */
  const sweep = (radians: number, ms: number, pitch = 0) => {
    const steps = Math.max(1, Math.round(ms / 40));
    for (let i = 0; i < steps; i++) { app.look(-radians / steps / LOOK_SPEED, -pitch / steps / LOOK_SPEED); run(ms / steps); }
  };
  try {
    frame(0);
    run(600);
    session.text("enablecheats");
    run(250);
    session.text("armor meridian");
    run(400);
    // The top of the proving ground's western hill, some 65 m over the flat bowl, facing east across it.
    session.text("tp 4 272");
    run(1500);
    must("the suit is on", o().jetGear === JET_FULL_SUIT);
    must(`it stands on the hill (y ${o().y.toFixed(1)})`, o().grounded && o().y > 55);
    app.controls.yaw = Math.PI / 2;
    app.controls.pitch = -0.1;
    behind(true);
    run(400);
    const corrections = session.stats.corrections;
    shoot("hilltop", "on the western hill in the whole suit, facing east over the proving ground");
    // Timed to the reserve: climb, boost, brake and punch together take nine tenths of it at the defaults.
    app.key("Space", true);
    run(1000);
    must("Space climbs", o().jetThrust === JET_LIFT);
    shoot("climb", "Space held: climbing off the hill");
    app.controls.pitch = 0;
    app.key("ShiftLeft", true);
    run(500);
    must("Space and Shift hover", o().jetThrust === JET_HOVER);
    shoot("level", "Shift added: level hover");
    app.key("Space", false);
    run(250);
    must("Shift alone boosts", o().jetThrust === JET_BOOST);
    shoot("boost-start", "Space let go: the boost takes off along the aim");
    run(900);
    shoot("top-speed", "at the level boost's speed");
    behind(false);
    run(200);
    shoot("top-speed-eye", "the same from the eye, the view widened at speed");
    behind(true);
    // A quarter turn to the right, from +x to +z, as the mouse turns it.
    sweep(-Math.PI / 2, 400);
    run(150);
    shoot("turning", "the view turned a quarter right: the path still swinging after it");
    run(500);
    shoot("turned", "the path come round to the new aim");
    const line = heading();
    app.key("ShiftLeft", false);
    run(300);
    must("it coasts", o().jetThrust === 0 && flat(o()) > 10);
    shoot("coast", "Shift let go: coasting on its line, sinking");
    sweep(Math.PI * 0.6, 350, 0.2);
    shoot("coast-look-left", "looking left in the coast: the line does not turn");
    must(`the coast keeps its line while the view turns (${line} then ${heading()})`, Math.abs(heading() - line) < 3);
    behind(false);
    sweep(-Math.PI * 1.1, 350, -0.5);
    shoot("coast-look-eye", "from the eye, looking down and right in the coast");
    must(`the coast keeps its line while the view turns (${line} then ${heading()})`, Math.abs(heading() - line) < 3);
    sweep(Math.PI * 0.5, 200, 0.3);
    behind(true);
    app.key("Space", true);
    app.key("ShiftLeft", true);
    run(500);
    must("Space and Shift brake", o().jetThrust === JET_HOVER);
    shoot("braking", "Space and Shift: the hover brakes");
    run(800);
    must("hover stops it", flat(o()) < 1);
    shoot("hover", "stopped, hovering level");
    must("reserve is left for the punch", o().jetSpent < JET_CAPACITY * 0.85);
    app.key("KeyG", true);
    run(550);
    must("G winds a punch", o().jetCharge > 0);
    shoot("wind", "G held in the air with empty hands: the punch wound");
    app.key("KeyG", false);
    run(120);
    must("the punch flies", o().jetThrust === JET_FIST);
    shoot("punch", "G let go: the wound punch lunges along the aim");
    run(500);
    shoot("after-punch", "the lunge spent, back to the hover");
    app.key("Space", false);
    app.key("ShiftLeft", false);
    run(300);
    must(`the prediction agreed throughout (${session.stats.corrections - corrections} corrections)`, session.stats.corrections - corrections <= 1);
    return { modelled, shots, corrections: session.stats.corrections - corrections };
  } finally {
    h.host.shutdown();
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2), value = (name: string) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
  const out = resolve(value("--out") ?? "var/suit/review");
  const [width, height] = (value("--size") ?? "960x600").split("x").map(Number) as [number, number];
  const tier = (value("--tier") ?? "high") as "high";
  const rows = value("--rows") ?? "";
  mkdirSync(out, { recursive: true });
  const measures = suitMeasures({ rows });
  const table = suitTable(measures);
  console.log(printTable(table, rows));
  const flight = args.includes("--table-only") ? null : await pictures(out, width, height, tier, rows);
  writeFileSync(resolve(out, "report.json"), JSON.stringify({
    generated: new Date().toISOString(), pipeline: "Harness server, App with its own keys, streamed pack, Rasterizer; table from a joined page's prediction",
    rows, settings: suitNumbers(rows), table, measures, tier, size: [width, height], ...(flight ?? {}),
  }, null, 2));
  if (flight) console.log(`${out}: ${flight.shots.length} pictures of one flight${flight.modelled ? "" : " (stand-ins: run bun run media art for the suit's models)"}`);
  else console.log(`${out}: the table only`);
}
