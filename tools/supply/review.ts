// A supply drop met through the game as a player meets it (planning/workstreams/supply.md): a real server, the
// client's own App with its keys, prompt and inventory, the pack, and the software renderer. One drop is called, seen
// from far off and from near, watched down, opened at its level and emptied, pictured at each moment and checked as it
// goes.
//
//   bun tools/supply/review.ts [--out var/supply/review] [--size 960x600] [--tier high] [--sender blue|red|green] [--source assets/source]
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { App } from "../../client/core/app.ts";
import type { FramePacket } from "../../client/core/render/packet.ts";
import { KEY_OPEN_TAKE_ALL, type InventoryScreen } from "../../client/core/ui/inventory.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { defaultLook } from "../../shared/anim/look.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { POSE_NAMES, newPose, supplyPose } from "../../shared/sim/supply.ts";
import { DROPS_AT, FRAME } from "../../client/core/render/packet.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { FakeNet } from "../../tests/fixtures/assetnet.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { Harness } from "../../tests/fixtures/net.ts";
import { SOURCE } from "../art/source.ts";
import { corePack, namedTextures, rgbaOf, splitWithTextures } from "../snap/files.ts";
import { encodePng } from "../snap/png.ts";
import { Rasterizer } from "../snap/raster.ts";
import { drawUi } from "../snap/ui.ts";

function uploadOnly(raster: Rasterizer, packet: FramePacket): void {
  if (!(packet.uploads.length + packet.drops.length + packet.assetUploads.length + packet.assetDrops.length + packet.texUploads.length + packet.texDrops.length)) return;
  // As tools/snap.settle does: take the uploads without rasterizing every frame between pictures.
  const counts = [packet.drawCount, packet.tileCount, packet.casterCount, packet.cascadeCount] as const;
  packet.drawCount = packet.tileCount = packet.casterCount = packet.cascadeCount = 0;
  raster.render(packet);
  [packet.drawCount, packet.tileCount, packet.casterCount, packet.cascadeCount] = counts;
}

if (import.meta.main) {
  const args = process.argv.slice(2), value = (name: string) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
  const out = resolve(value("--out") ?? "var/supply/review");
  const [width, height] = (value("--size") ?? "960x600").split("x").map(Number) as [number, number];
  const tier = (value("--tier") ?? "high") as "high";
  mkdirSync(out, { recursive: true });
  const source = resolve(value("--source") ?? SOURCE);
  const bytes = corePack(source), pack = parsePack(bytes);
  const named = await namedTextures(source);
  const files = splitWithTextures(bytes, (t) => {
    const texture = named.get(t.id);
    if (!texture) throw new Error(`no texture ${t.id}`);
    return rgbaOf(texture.material, t.role, t.top);
  });
  const built = compileContent(CORE_CONTENT);
  if (!built.registry) throw new Error(built.errors.join("\n"));
  const reg = built.registry;
  // Level ground a kilometre on a side, with one obelisk in its north-west to send the drop.
  const color = value("--sender") ?? "blue";
  if (color !== "blue" && color !== "red" && color !== "green") throw new Error("Choose blue, red or green for --sender");
  const map = writeMap(flatMap(16, { tideEyes: [{ name: "Review", color, x: 200, z: 200, y: 0, yaw: 0, radius: 70 }] }));
  const h = new Harness({}, 211, 60, { dev: true, clips: pack.clips, rigs: pack.header.rigs, map, log: () => {} }, reg);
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
  const tap = (code: string, ms = 70) => { app.key(code, true); run(ms); app.key(code, false); run(40); };
  const shots: { name: string; note: string; prompt: string; state: string; shafts: number; capsules: number; props: number }[] = [];
  const drawn = (id: string): number => {
    let n = 0;
    for (let i = 0; i < packet!.drawCount; i++) if (files.manifest.meshes[packet!.drawMesh[i]!]!.id.startsWith(id)) n++;
    return n;
  };
  const { supply } = h.host;
  const state = (): string => (session.supply.rows[0] ? POSE_NAMES[app.supply.stateOf(session.supply.rows[0])]! : "none");
  const shoot = (name: string, note: string, withUi = false) => {
    if (!packet || !raster) throw new Error(`${name}: the App made no frame`);
    raster.render(packet);
    if (withUi) drawUi(raster.color, width, height, app.ui.frame);
    writeFileSync(resolve(out, `${String(shots.length + 1).padStart(2, "0")}-${name}.png`), encodePng(width, height, raster.color.slice()));
    const shot = { name, note, prompt: app.hud.prompt, state: state(), shafts: app.supply.shafts, capsules: app.supply.capsules, props: drawn("core:supply_capsule") + drawn("box") };
    shots.push(shot);
    console.log(`${shots.length} ${name}: ${shot.state}; shafts drawn ${shot.shafts}, capsules ${shot.capsules}; prompt "${shot.prompt}"`);
  };
  const must = (what: string, ok: boolean) => { if (!ok) throw new Error(`drop review: ${what}`); };
  const last = () => shots[shots.length - 1]!;
  /** Stands at (x, z) looking at (tx, tz), the eye raised `pitch` radians. */
  const stand = (x: number, z: number, tx: number, tz: number, pitch = 0) => {
    session.text(`tp ${x} ${z}`);
    app.controls.yaw = Math.atan2(tx - x, tz - z);
    app.controls.pitch = pitch;
    run(500);
  };
  try {
    frame(0);
    run(600);
    if (app.view.thirdPerson) tap("KeyV");
    session.text("enablecheats");
    run(250);
    const me = h.host.records.byPid.get(h.client(session)!.pid)!;
    const [X, Z] = [640, 660];
    stand(X - 30, Z - 30, X, Z, 0.25);
    session.text(`supply call ${X} ${Z} blue arms plain 90`);
    run(400);
    const d = supply.drops[0]!;
    must("the console called a blue Arms drop", d !== undefined && d.tierKey === "blue" && d.clsKey === "arms" && d.sender === 0);
    must("her client was told of it", session.supply.rows.length === 1 && session.supply.rows[0]!.id === d.id && session.supply.tiers[0]!.level === 25);
    run(2200);
    shoot("called", "The landing site is dark two seconds after the call.");
    must("the landing site is dark", last().shafts === 0 && last().capsules === 0 && last().state === "coming");

    // From half a kilometre off, across the map.
    stand(260, 300, X, Z, 0.12);
    shoot("far", "The distant site is dark before touchdown.");
    must("the distant site is dark", last().shafts === 0);

    // Brought down in twelve seconds: the cast is under way, the capsule seen arriving.
    stand(X - 290, Z - 240, X, Z, 0.47);
    session.text(`supply land ${d.id} 12`);
    run(300);
    must("it is on its way down", ["flying", "braking"].includes(supply.state(d)));
    h.run(Math.max(0, ((d.land - d.brake - h.world.tick) / TICK_RATE) * 1000 + 2500), frame);
    if (process.env.PROBE) console.log("probe", { serverTick: h.world.tick, clientTick: app.supply.tick, sessionTick: session.serverTick, server: [d.called, d.release, d.land, d.brake, d.left], row: session.supply.rows.map((r) => [r.called, r.release, r.land, r.brake, r.left]), version: session.supplyVersion, serverState: supply.state(d) });
    shoot("braking", "The capsule brakes above the dark landing site.");
    must("the capsule is drawn in the air", last().state === "braking" && last().capsules === 1 && last().shafts === 0);
    h.run(Math.max(0, ((d.land - h.world.tick) / TICK_RATE) * 1000 + 1000), frame);
    must("it has landed as a capsule", d.landed && h.host.records.byPid.has(d.pid) && session.supply.rows[0]!.landed);

    shoot("rising", "The tip is halfway up one second after touchdown.");
    must("the beacon is rising", last().shafts === 1);
    run(1500);
    shoot("full", "The beacon reaches full height from the same viewpoint.");
    must("the beacon stands", last().shafts === 1);

    // Stood back from, to see the whole of it; and from the other side.
    const front = d.look * Math.PI / 128 - .23;
    stand(X + 3.5 * Math.sin(front), Z + 3.5 * Math.cos(front), X, Z, -.05);
    run(6500);
    shoot("standing", "The deployed vault presents the case below the tier lights and class mark.");
    const machine = color === "red" ? "aftershock_base" : color === "green" ? "starbloom_hub" : "keystone_frame";
    must("the sender selects the vault", drawn("core:supply_capsule/" + machine) > 0);
    stand(X - 3.2, Z + 3.6, X, Z, -0.1);
    shoot("around", "from its other side");
    stand(X - 3, Z - 3, X, Z, 1.1);
    shoot("under", "The beacon rises from the capsule’s mast.");
    stand(X - 110, Z - 100, X, Z, 0.35);
    shoot("shaft", "The lower shaft and capsule are visible from 150 m.");
    // Walked up to, below its level: the prompt says the level, and E does nothing.
    stand(X, Z - 3.2, X, Z, -0.3);
    shoot("landed", "three metres from it, at level 1: the prompt names it and the level it opens at", true);
    must(`the prompt says its level ("${last().prompt}")`, last().prompt === "Blue Arms drop  opens at level 25");
    tap("KeyE");
    run(300);
    must("it stays shut below its level", session.open === null && !d.opened);
    session.text("addxp 60000");
    run(400);
    must(`she is at its level (${h.host.progression.level(me)})`, h.host.progression.level(me) >= 25 && session.progress.level >= 25);
    must(`the prompt offers to open it ("${app.hud.prompt}")`, app.hud.prompt === "E  open Blue Arms drop");
    tap("KeyE");
    run(400);
    must("it is open, and her client knows it is only taken from", session.open?.name === "Blue Arms drop" && session.open.takeOnly === true && d.opened);
    // The bag opens with it.
    if (!app.ui.screen<InventoryScreen>("inventory").open) tap("KeyI");
    run(300);
    const held = session.open!.inventory.used();
    shoot("open", `the capsule open beside her bag, holding ${held} stacks, with Take all at its head`, true);
    must("Take all is offered", app.ui.frame.nodes.some((n) => n.key === KEY_OPEN_TAKE_ALL && n.text === "Take all"));
    const before = { mine: session.inventory!.used(), corrections: session.stats.corrections };
    app.ui.screen<InventoryScreen>("inventory").press(0, KEY_OPEN_TAKE_ALL, 0, session);
    run(900);
    must(`she has all ${held} stacks`, session.inventory!.used() === before.mine + held);
    must("the capsule is gone and its drop is leaving", !h.host.records.byPid.has(d.pid) && d.left > 0 && session.open === null && session.supply.rows[0]!.left === d.left);
    // Before she is moved again, which is a correction of its own.
    must(`the prediction agreed while she opened and emptied it (${session.stats.corrections - before.corrections} corrections)`, session.stats.corrections === before.corrections);
    if (app.ui.screen<InventoryScreen>("inventory").open) tap("KeyI");
    stand(X - 20, Z - 20, X, Z, 0.5);
    run(1500);
    shoot("leaving", "twenty metres off as it goes: the capsule shut and climbing, its shaft fading");
    must("the capsule is drawn climbing", last().state === "leaving" && last().capsules === 1);
    run(12000);
    must("nothing is left of it", supply.drops.length === 0 && session.supply.rows.length === 0);
    shoot("gone", "the ground bare again");
    must("nothing is drawn of it", last().shafts === 0 && last().capsules === 0 && last().state === "none");
    must("nothing was made or lost", h.host.items.audit().length === 0);

    // The higher tier carries a wider glow by day and at night.
    session.text(`supply call ${X} ${Z} meridian voyage ringed 90`);
    run(400);
    const ringed = supply.drops[0]!;
    must("a ringed Meridian drop is called", ringed !== undefined && ringed.ringed && ringed.tierKey === "meridian");
    session.text(`supply land ${ringed.id} 11`);
    run(300);
    stand(X - 14, Z - 12, X, Z, 0.75);
    h.run(Math.max(0, ((ringed.land - ringed.brake - h.world.tick) / TICK_RATE) * 1000 + 4200), frame);
    shoot("ringed-braking", "The vault brakes above the landing site.");
    must("it is braking", last().state === "braking" && last().capsules === 1 && last().shafts === 0);
    h.run(Math.max(0, ((ringed.land - h.world.tick) / TICK_RATE) * 1000 + 7000), frame);
    stand(X + 5, Z - 5.5, X, Z, -0.02);
    shoot("ringed", "The Meridian vault carries seven tier lights, an orbiting ring and a wider glow.");
    must("it stands, ringed", last().state === "landed" && session.supply.rows[0]!.ringed);
    session.text("settime 22");
    run(600);
    stand(X + 26, Z - 22, X, Z, 0.3);
    shoot("night", "the same at ten at night, from 34 m");
    stand(X - 330, Z - 300, X, Z, 0.25);
    shoot("night-far", "and from 450 m");

    // The cast, unhurried, at dusk: the sender's knot strikes as it leaves, and the streak crosses the sky to the shaft.
    session.text("supply cancel all");
    run(300);
    session.text("settime 19");
    run(400);
    stand(X - 60, Z - 40, X, Z, 0.4);
    run(300);
    must("the view is from her eye", !app.view.thirdPerson);
    session.text(`supply call ${X} ${Z} green works plain 45`);
    run(400);
    const cast = supply.drops[supply.drops.length - 1]!;
    must("a green Works drop is called, sent by the obelisk", cast !== undefined && cast.tierKey === "green" && cast.eye === 0 && cast.left === 0);
    const aim = (x: number, y: number, z: number): void => {
      const [ex, ey, ez] = [session.own.x, session.own.y + 1.6, session.own.z];
      app.controls.yaw = Math.atan2(x - ex, z - ez);
      app.controls.pitch = Math.atan2(y - ey, Math.hypot(x - ex, z - ez));
      run(200);
    };
    const where = newPose();
    const capsule = (): void => {
      supplyPose(cast, h.world.tick, TICK_RATE, where);
      aim(where.x, where.y, where.z);
    };
    h.run(Math.max(0, ((cast.release - h.world.tick) / TICK_RATE) * 1000 - 450), frame);
    aim(cast.ox, cast.oy, cast.oz);
    h.run(Math.max(0, ((cast.release - h.world.tick) / TICK_RATE) * 1000 + 120), frame);
    if (process.env.PROBE) console.log("probe cast", [...packet!.frame.subarray(DROPS_AT + 32, DROPS_AT + 44)].map((v) => Math.round(v * 1000) / 1000), "eyes", [...packet!.frame.subarray(FRAME.eyes, FRAME.eyes + 16)].map((v) => Math.round(v * 100) / 100), "tick", h.world.tick, cast.release, "exposure", packet!.frame[FRAME.exposure]);
    shoot("strike", "looking up at the sender's knot of storm as the cast leaves it: the strike, toward where the drop goes");
    must("the cast has just left", supply.state(cast) === "flying");
    h.run(7000, frame);
    capsule();
    shoot("streak", "seven seconds on: the streak crossing the sky, white at its head and green behind");
    must("a streak is written for the dome", packet!.frame[DROPS_AT + 3]! > 0.9 && last().state === "flying");
    h.run(Math.max(0, ((cast.land - cast.brake - h.world.tick) / TICK_RATE) * 1000 - 3500), frame);
    capsule();
    shoot("streak-late", "The drop descends toward the site three seconds before its jets light.");
    writeFileSync(resolve(out, "report.json"), JSON.stringify({ generated: new Date().toISOString(), pipeline: "Harness server, App with its own keys, streamed pack, Rasterizer", tier, size: [width, height], stacks: held, shots }, null, 2));
    console.log(`${out}: ${shots.length} pictures of one drop from its call to its going`);
  } finally {
    h.host.shutdown();
  }
}
