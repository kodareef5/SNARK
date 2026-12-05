// A soul ball used through the game as a player uses it (planning/workstreams/soul-ball.md, soul-show.md): a real
// server, the client's own App with its keys, prompt and inventory, the pack with its textures, and the software
// renderer. One tame is kept and loosed, pictured at each moment and checked as it goes. Each of the two clicks is also
// filmed, a picture every two ticks of the act from the release to the catch, from the thrower's eye and from a watcher
// at the side, each strip joined into one sheet. The tame is a raptor, or the species --species names: one with a
// landing clip plays it as the loosed body finishes forming. --vehicle parks an owned vehicle for the same two throws.
// --resident uses the installed meshes and palette in memory to review the motion without preparing streamed textures.
//
//   bun tools/balls/review.ts [--out var/balls/review] [--size 960x600] [--tier high] [--species pteranodon | --vehicle compact] [--resident] [--frames]
// --frames writes a picture each tick from wind-up through recovery under film-<throw>-<view>/. A playable species is then
// thrown to play, run off and back, and recalled by the body.
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { App } from "../../client/core/app.ts";
import { askVehicles } from "../../client/core/vehicle-load.ts";
import { ballInfo } from "../../client/core/balls.ts";
import "../../client/core/soul-late.ts";
import type { FramePacket } from "../../client/core/render/packet.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { defaultLook } from "../../shared/anim/look.ts";
import { CUE_LAND } from "../../shared/anim/pose.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { handleIndex } from "../../shared/ids.ts";
import { EVENT_BALL } from "../../shared/net/protocol.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { BALL_CATCH, BALL_RELEASE, BALL_TICKS } from "../../shared/sim/balls.ts";
import { FakeNet } from "../../tests/fixtures/assetnet.ts";
import { Harness } from "../../tests/fixtures/net.ts";
import { SOURCE } from "../art/source.ts";
import { corePack, namedTextures, rgbaOf, splitWithTextures } from "../snap/files.ts";
import { encodePng } from "../snap/png.ts";
import { Rasterizer } from "../snap/raster.ts";
import { drawUi } from "../snap/ui.ts";
import type { InventoryScreen } from "../../client/core/ui/inventory.ts";
import type { NamePrompt } from "../../client/core/ui/tame.ts";

const STRIP_ACROSS = 6;

/** `color`, `width` by `height`, at half its size: each pixel the mean of four. */
function halved(color: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const w = width >> 1, h = height >> 1, out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) {
    const at = (dy: number, dx: number) => color[((2 * y + dy) * width + 2 * x + dx) * 4 + c]!;
    out[(y * w + x) * 4 + c] = (at(0, 0) + at(0, 1) + at(1, 0) + at(1, 1) + 2) >> 2;
  }
  return out;
}

/** Pictures `w` by `h`, STRIP_ACROSS to a row, as one sheet with a dark line between them. */
function sheet(pictures: readonly Uint8Array[], w: number, h: number): { width: number; height: number; rgba: Uint8Array } {
  const rows = Math.ceil(pictures.length / STRIP_ACROSS), gap = 4;
  const width = STRIP_ACROSS * w + (STRIP_ACROSS - 1) * gap, height = rows * h + (rows - 1) * gap;
  const rgba = new Uint8Array(width * height * 4);
  for (let k = 3; k < rgba.length; k += 4) rgba[k] = 255;
  pictures.forEach((pic, i) => {
    const x0 = (i % STRIP_ACROSS) * (w + gap), y0 = Math.floor(i / STRIP_ACROSS) * (h + gap);
    for (let y = 0; y < h; y++) rgba.set(pic.subarray(y * w * 4, (y + 1) * w * 4), ((y0 + y) * width + x0) * 4);
  });
  return { width, height, rgba };
}

if (import.meta.main) {
  const args = process.argv.slice(2), value = (name: string) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
  const out = resolve(value("--out") ?? "var/balls/review");
  const frames = args.includes("--frames");
  const firstTick = frames ? 0 : BALL_RELEASE;
  const lastTick = frames ? BALL_TICKS : BALL_CATCH;
  const tickStep = frames ? 1 : 2;
  const [width, height] = (value("--size") ?? "960x600").split("x").map(Number) as [number, number];
  const tier = (value("--tier") ?? "high") as "high";
  const vehicle = value("--vehicle");
  const species = vehicle ?? value("--species") ?? "raptor";
  mkdirSync(out, { recursive: true });
  const bytes = corePack(SOURCE), pack = parsePack(bytes);
  const named = args.includes("--resident") ? null : await namedTextures(SOURCE);
  const files = named && splitWithTextures(bytes, (t) => {
    const texture = named.get(t.id);
    if (!texture) throw new Error(`no texture ${t.id}`);
    return rgbaOf(texture.material, t.role, t.top);
  });
  const modelled = pack.header.textures?.some(t => t.id.startsWith("core:soul-ball")) ?? false;
  // A played tame is driven, and a driven body is drawn once the vehicles' code has come, which a page fetches by itself.
  await askVehicles();
  const built = compileContent(CORE_CONTENT);
  if (!built.registry) throw new Error(built.errors.join("\n"));
  const reg = built.registry;
  const [BALL, FULL, KIND] = [reg.index.get("core:soul_ball")!, reg.index.get("core:soul_ball_full")!, reg.index.get(`core:${species}`)!];
  const subject = reg.defs[KIND];
  if (subject?.type !== "species") throw new Error(`Unknown species: ${species}`);
  const bodyMesh = subject.mesh;
  if (vehicle && (!reg.vehicle[KIND] || reg.vehicle[KIND]!.noBall)) throw new Error(`Choose a vehicle a ball can keep: ${vehicle}`);
  const h = new Harness({}, 211, 60, { dev: true, clips: pack.clips, rigs: pack.header.rigs }, reg);
  const boot = files ? parsePack(files.files[0]!) : pack;
  const meshes = files?.manifest.meshes ?? pack.header.meshes;
  /** A client of its own App, asset stream and software renderer; the reviewer, and a watcher standing at the side. */
  const client = (name: string) => {
    const stream = files ? { manifest: files.manifest, port: new FakeNet(files.files, { keep: true }) } : undefined;
    const session = h.join(name, {}, { manual: true, look: defaultLook() });
    const app = new App(session, reg, boot, stream);
    app.ui.settings.tier = tier;
    app.ui.settings.steady = false;
    return { session, app, port: stream?.port, raster: null as Rasterizer | null, packet: null as FramePacket | null };
  };
  const me = client("reviewer"), watcher = client("watcher");
  const { session, app } = me;
  // Both begin at the eye: the reviewer stands the view back with V for a picture, and comes back to it.
  app.ui.settings.thirdPerson = watcher.app.ui.settings.thirdPerson = false;
  /** Called after each frame of both clients while a click is filmed. */
  let filming: (() => void) | null = null;
  const frame = (now: number) => {
    for (const c of [me, watcher]) {
      c.port?.advance(now);
      c.packet = c.app.frame(now, width, height);
      if (c.packet && c.session.world) {
        c.raster ??= new Rasterizer(width, height, boot, c.session.world.hf, files?.manifest);
        c.raster.take(c.packet);
      }
    }
    filming?.();
  };
  const run = (ms: number) => h.run(ms, frame);
  const tap = (code: string, ms = 70) => { app.key(code, true); run(ms); app.key(code, false); run(40); };
  const shots: { name: string; note: string; prompt: string; balls: number; tames: number; shows: number }[] = [];
  const drawn = (id: string): number => {
    let n = 0;
    for (let i = 0; i < me.packet!.drawCount; i++) if (meshes[me.packet!.drawMesh[i]!]!.id.startsWith(id)) n++;
    return n;
  };
  const shoot = (name: string, note: string) => {
    if (!me.packet || !me.raster) throw new Error(`${name}: the App made no frame (status "${app.hud.status}")`);
    me.raster.drawFrame(me.packet);
    drawUi(me.raster.color, width, height, app.ui.frame);
    writeFileSync(resolve(out, `${String(shots.length + 1).padStart(2, "0")}-${name}.png`), encodePng(width, height, me.raster.color.slice()));
    const shot = { name, note, prompt: app.hud.prompt, balls: drawn("core:soul_ball"), tames: drawn(bodyMesh), shows: app.souls!.shows.filter((s) => s.live).length };
    shots.push(shot);
    console.log(`${shots.length} ${name}: balls drawn ${shot.balls}, ${species}s drawn ${shot.tames}, shows ${shot.shows}, prompt "${shot.prompt}"`);
  };
  const must = (what: string, ok: boolean) => { if (!ok) throw new Error(`ball review: ${what}`); };
  const sheets: string[] = [];
  /** Both cameras record the same click at the selected ticks. */
  const film = (name: string): void => {
    const thrower = handleIndex(session.ownHandle);
    const strips = [me, watcher].map((c) => ({ c, next: firstTick, pictures: [] as Uint8Array[], ticks: [] as number[], dissolving: 0, done: false }));
    filming = () => {
      for (const s of strips) {
        const show = s.c.app.souls!.showOf(thrower);
        // The show ends at BALL_TICKS, when the hand has settled into its carry pose.
        const tick = show?.tick ?? (s.next === BALL_TICKS ? BALL_TICKS : -1);
        if (s.done || tick < s.next || !s.c.packet || !s.c.raster) continue;
        if (vehicle) {
          const p = s.c.packet;
          for (let d = 0; d < p.drawCount; d++) {
            const amount = p.drawDigit[d * 4 + 3]!;
            if (amount > .1 && amount < .9 && meshes[p.drawMesh[d]!]!.id === bodyMesh) {
              s.dissolving++;
              break;
            }
          }
        }
        s.c.raster.drawFrame(s.c.packet);
        if (frames) {
          const dir = resolve(out, `film-${name}-${s.c === me ? "eye" : "side"}`);
          mkdirSync(dir, { recursive: true });
          writeFileSync(resolve(dir, `${String(s.pictures.length).padStart(4, "0")}.png`), encodePng(width, height, s.c.raster.color.slice()));
        }
        s.pictures.push(halved(s.c.raster.color, width, height));
        s.ticks.push(tick);
        while (s.next <= tick) s.next += tickStep;
        if (s.next > lastTick) s.done = true;
      }
    };
    app.mouseButton(0, true);
    run(400);
    app.mouseButton(0, false);
    for (let k = 0; k < 40 && !strips.every((s) => s.done); k++) run(100);
    filming = null;
    for (const [s, from] of strips.map((s, k) => [s, k === 0 ? "eye" : "side"] as const)) {
      const count = Math.floor((lastTick - firstTick) / tickStep) + 1;
      must(`${from} records each tick of the ${name} strip`, s.ticks.length === count && s.ticks.every((tick, i) => Math.floor(tick) === firstTick + i * tickStep));
      const made = sheet(s.pictures, width >> 1, height >> 1), file = `film-${name}-${from}.png`;
      writeFileSync(resolve(out, file), encodePng(made.width, made.height, made.rgba));
      sheets.push(file);
      console.log(`${file}: ${s.pictures.length} pictures at ticks ${s.ticks.map(t => Math.round(t * 10) / 10).join(" ")}`);
      if (vehicle) must(`${from} sees the ${species} digitize through the ${name}`, s.dissolving >= 3);
    }
  };
  try {
    frame(0);
    run(600);
    session.text("enablecheats");
    watcher.session.text("enablecheats");
    run(250);
    // The proving ground leaves room for both the keeper and the watcher.
    session.text("tp 256 190");
    app.controls.yaw = 0;
    app.controls.pitch = -0.1;
    run(500);
    session.text("give soul_ball 1");
    run(250);
    const ents = h.world.ents, mine = h.ent(session), rec = h.host.records.byPid.get(h.client(session)!.pid)!;
    if (vehicle) {
      const parked = h.host.spawnVehicle(`core:${vehicle}`, ents.x[mine]!, ents.z[mine]! + 5, rec.team, -.8);
      if (parked < 0) throw new Error(`Could not park ${vehicle} for the throw`);
    } else session.text(`gmsummon ${species} 20`);
    run(400);
    const tame = [...h.host.records.byPid.values()].find((r) => r.kind === KIND && r.team === rec.team)!;
    must(`her ${species} stands ahead`, !!tame && (!!vehicle || tame.saddle !== 0) && h.host.records.entOf.has(tame.pid));
    const body = h.host.records.entOf.get(tame.pid)!;
    let ax = ents.x[body]! - ents.x[mine]!, az = ents.z[body]! - ents.z[mine]!;
    const along = Math.hypot(ax, az) || 1;
    ax /= along;
    az /= along;
    const focus = vehicle ? 4.5 : 3.5, distance = vehicle ? 4.8 : 7;
    const mx = ents.x[mine]! + ax * focus, mz = ents.z[mine]! + az * focus;
    const wx = mx - az * distance, wz = mz + ax * distance;
    watcher.session.text(`tp ${wx.toFixed(3)} ${wz.toFixed(3)}`);
    watcher.app.controls.yaw = Math.atan2(mx - wx, mz - wz);
    watcher.app.controls.pitch = -0.12;
    run(400);
    const name = vehicle ? "Finch" : "Bitey";
    const label = vehicle ? `${name} (${species.replace(/_/g, " ")})` : name;
    if (vehicle) {
      tame.name = name;
      if (tame.genome) tame.genome.colors[0] = 233;
      h.host.refreshBody(tame);
      app.controls.pitch = Math.atan2(ents.y[body]! + .75 - ents.y[mine]! - 1.62, along);
    } else {
      must("the client asks its name", app.ui.screen<NamePrompt>("naming").open);
      app.ui.screen<NamePrompt>("naming").edit(name);
      tap("Enter");
      tame.stance = 0;
    }
    run(300);
    must("it is named", tame.name === name && !app.ui.screen<NamePrompt>("naming").open);
    const inv = h.host.items.inv(rec);
    h.host.items.move(rec, inv.item.indexOf(BALL), rec, inv.hotbar, 0);
    run(300);
    tap("Digit1");
    run(900);
    must("the empty ball is in her hand", session.inventory!.item[session.inventory!.hotbar + session.held] === BALL);
    shoot("eye", `From the eye with ${name} ahead and the empty ball ready.`);
    must("the prompt offers to keep it", app.hud.prompt.includes(`click  keep ${name}`));
    tap("KeyV");
    run(500);
    must("V stood the view back", app.view.thirdPerson);
    shoot("before", `The survivor holds the empty ball with ${name} ahead.`);
    must("the ball is drawn in her hand", shots[shots.length - 1]!.balls > 0);
    const before = { tames: shots[shots.length - 1]!.tames, corrections: session.stats.corrections };
    must(`the ${species} is drawn`, before.tames > 0);
    tap("KeyV");
    run(500);
    must("V took the view back to the eye", !app.view.thirdPerson);

    // Both clients follow the same throw through to its catch.
    film("keep");
    must("it is in the ball", tame.stored !== 0 && !h.host.records.entOf.has(tame.pid) && h.host.items.inv(rec).item[inv.hotbar] === FULL);
    run(300);
    shoot("kept", "the ground bare, the ball full, and the prompt offering to loose it");
    must(`the ${species} is gone from the view`, shots[shots.length - 1]!.tames === 0);
    must("the prompt offers to loose it", app.hud.prompt === `click  loose ${label}`);
    must("her client was told what the ball holds", session.kept[0].get(inv.hotbar)?.name === name && session.kept[0].get(inv.hotbar)?.kind === KIND);

    // The inventory's line about it, with the full ball picked up.
    const line = ballInfo(reg, FULL, session.kept[0].get(inv.hotbar), session.inventory!.spoilAt[inv.hotbar]!, session.serverTick);
    must(`the inventory's line names it and its charge ("${line}")`, vehicle ? [`soul ball holds ${label}; 29 days left`, `soul ball holds ${label}; 30 days left`].includes(line) : /^soul ball holds Bitey, .+, level \d+; (30|29) days left$/.test(line));
    tap("KeyI");
    run(300);
    app.ui.screen<InventoryScreen>("inventory").hoverBox = 0;
    app.ui.screen<InventoryScreen>("inventory").hover = inv.hotbar;
    run(100);
    shoot("inventory", "the bag open, the pointer on the full ball: the line at the foot says what it holds and the charge it has left");
    tap("KeyI");
    app.controls.pitch = vehicle ? -.32 : -.25;
    run(400);

    // Loosed where she looks, a little way up the ground, filmed as it forms out of the stream.
    film("loose");
    // A species with a landing clip was cued to land as its body finished forming.
    const cue = h.world.ents.cue[h.host.records.entOf.get(tame.pid)!]!;
    must("the loosed tame landed", !!vehicle || !h.world.anims[KIND]?.land || ((cue >>> 1) & 7) === CUE_LAND);
    must("it is out again", tame.stored === 0 && h.host.records.entOf.has(tame.pid) && h.host.items.inv(rec).item[inv.hotbar] === BALL);
    run(300);
    shoot("loosed", `${name} stands where she looked and the ball is empty.`);
    must(`the ${species} is drawn again`, shots[shots.length - 1]!.tames > 0);
    must("it kept its name and equipment", (!!vehicle || tame.saddle !== 0) && tame.name === name);
    must("her client knows the ball is empty", session.kept[0].size === 0);
    must("both were seen and heard", session.events.filter((e) => e.kind === EVENT_BALL).length === 0 && h.host.balls.kept === 1 && h.host.balls.loosed === 1);
    must(`the prediction agreed throughout (${session.stats.corrections - before.corrections} corrections)`, session.stats.corrections === before.corrections);
    must("nothing was made or lost", h.host.items.audit().length === 0);

    // A playable species: kept again, thrown to play (planning/workstreams/play-as-tame.md), run off and back, recalled.
    if (!vehicle && subject.playable) {
      const c = h.client(session)!;
      const aim = () => {
        const b = h.host.records.entOf.get(tame.pid)!, dx = ents.x[b]! - ents.x[mine]!, dz = ents.z[b]! - ents.z[mine]!;
        app.controls.yaw = Math.atan2(dx, dz);
        app.controls.pitch = Math.atan2(ents.y[b]! + .75 - ents.y[mine]! - 1.62, Math.hypot(dx, dz));
        run(300);
      };
      aim();
      app.mouseButton(0, true);
      run(400);
      app.mouseButton(0, false);
      run(1800);
      must("kept again", tame.stored !== 0);
      // The loose before left her ball chilled, which refuses a play throw; that is waited out here.
      h.host.buffs.take(rec, reg.index.get("core:ball_chill")!);
      tap("KeyR");
      run(300);
      must(`R arms the play throw ("${app.hud.prompt}")`, app.hud.prompt === `click  play as ${name}` && h.host.play.isArmed(c));
      app.controls.pitch = -.25;
      run(300);
      shoot("armed", `The throw armed to play: the prompt says play as ${name}.`);
      const settled = session.stats.corrections + session.stats.stateCorrections;
      film("play");
      run(600);
      must("the session plays it", h.host.play.plays(c) && session.driving >= 0 && session.play.on);
      const at = { x: ents.x[mine]!, z: ents.z[mine]! };
      shoot("playing", `Playing ${name}: its bars, the body's health chip, and the prompt to go back.`);
      must(`the prompt offers the way back ("${app.hud.prompt}")`, app.hud.prompt.includes("back to your body"));
      app.controls.pitch = 0;
      app.key("KeyW", true);
      run(1500);
      app.key("KeyW", false);
      run(300);
      shoot("away", `${name} has run off; the survivor stands where it threw.`);
      const played = h.host.records.entOf.get(tame.pid)!;
      must("the body stayed", Math.hypot(ents.x[mine]! - at.x, ents.z[mine]! - at.z) < .05);
      // Back toward the body until the ball can reach.
      for (let k = 0; k < 40 && Math.hypot(ents.x[played]! - at.x, ents.z[played]! - at.z) > 3.5; k++) {
        app.controls.yaw = Math.atan2(at.x - ents.x[played]!, at.z - ents.z[played]!);
        app.key("KeyW", true);
        run(100);
      }
      app.key("KeyW", false);
      run(500);
      shoot("in-reach", `${name} back by the body: the prompt offers to return it to its ball.`);
      must(`the prompt offers the recall ("${app.hud.prompt}")`, app.hud.prompt.includes(`return ${name} to its ball`));
      tap("KeyR");
      run(2200);
      must("recalled into the ball", !h.host.play.plays(c) && session.driving < 0 && tame.stored !== 0 && h.host.items.inv(rec).item[inv.hotbar] === FULL);
      shoot("recalled", `The body threw; ${name} is in the ball and the survivor is played again.`);
      must(`the prediction agreed through play (${session.stats.corrections + session.stats.stateCorrections - settled} corrections)`, session.stats.corrections + session.stats.stateCorrections - settled <= 2);
      must("nothing was made or lost in play", h.host.items.audit().length === 0);
    }
    writeFileSync(resolve(out, "report.json"), JSON.stringify({ generated: new Date().toISOString(), pipeline: `Harness server, App with its own keys, ${files ? "streamed" : "resident"} pack, Rasterizer`, tier, modelled, size: [width, height], line, shots, sheets }, null, 2));
    console.log(`${out}: ${shots.length} pictures of one keep and one loose, and ${sheets.length} film sheets${modelled ? "" : " (the stand-in ball: build core:soul-ball for the modelled one)"}`);
  } finally {
    h.host.shutdown();
  }
}
