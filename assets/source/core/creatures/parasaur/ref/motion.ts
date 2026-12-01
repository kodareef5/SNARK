// bun assets/source/core/creatures/parasaur/ref/motion.ts OUT.mp4 [--species core:tek_parasaur] [--pack PATH] [--materials ASSET_DIR] [--edition round2|revised|published] [--focus] [--jobs 4]
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { SteeringShot } from "./steering.ts";
import { ACT_RELOAD } from "../../../../../../shared/sim/weapon.ts";
import { sampleClip } from "../../../../../../shared/anim/clip.ts";
import { Fall, layCorpse } from "../../../../../../shared/anim/corpse.ts";
import { speciesAnim, creaturePose } from "../../../../../../shared/anim/creature.ts";
import { AnimState, CUE_LAND, CUE_TAKEOFF, CUE_TORPOR, LAYER_EAT, LAYER_FLINCH } from "../../../../../../shared/anim/pose.ts";
import { buildRig } from "../../../../../../shared/anim/rigs.ts";
import { boneToModel, solve } from "../../../../../../shared/anim/skeleton.ts";
import { MODE_SWIM } from "../../../../../../shared/sim/character.ts";
import { parsePack } from "../../../../../../shared/pack/pack.ts";
import { coreRegistry, flatWorld } from "../../../../../../tests/fixtures/world.ts";
import { findAssets } from "../../../../../../tools/art/assets.ts";
import { rigOwner } from "../../../../../../tools/art/shared-rig.ts";
import { materialsOf } from "../../../../../../tools/art/materials.ts";
import { Overlay } from "../../../../../../tools/art/sheet.ts";
import { ModelView } from "../../../../../../tools/snap.ts";
import { rgbaOf } from "../../../../../../tools/snap/files.ts";

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  species: { type: "string", default: "core:parasaur" }, pack: { type: "string" }, materials: { type: "string" }, edition: { type: "string", default: "round2" }, jobs: { type: "string", default: "4" },
  parts: { type: "string" }, worker: { type: "string" }, only: { type: "string" }, focus: { type: "boolean" },
} });
const output = resolve(positionals[0] ?? "var/parasaur/motion.mp4");
if (values.edition !== "published" && values.edition !== "revised" && values.edition !== "round2") throw new Error("Expected a published, revised or round2 edition");
const published = values.edition === "published";
const workers = Number(values.jobs);
if (!Number.isInteger(workers) || workers < 1 || workers > 16) throw new Error("Expected 1 to 16 workers");
const assets = await findAssets();
const asset = assets.find(a => a.id === values.species);
if (asset?.spec.kind !== "creature") throw new Error("Select an installed Parasaur body");
const tek = asset.id === "core:tek_parasaur";
const title = tek ? "Tek Parasaur" : "Parasaurolophus";
const colors = asset.spec.regions.map(region => region.sample);
const source = resolve(values.pack ?? asset.file);
const pack = parsePack(readFileSync(source));
const owner = asset.spec.sharedRig ? rigOwner(asset, asset.spec.sharedRig) : null;
const rig = buildRig(owner?.rig ?? pack.header.rigs[0]!, owner?.clips ?? pack.clips);
if (!rig?.ragdoll) throw new Error("The review needs the packed body rig and ragdoll");
const registry = coreRegistry(), kind = registry.index.get(asset.id)!;
const move = registry.move[kind]!;
const anim = speciesAnim(registry, kind, rig);
const fps = 30, width = 960, height = 540;
const fallHeight = 2.5;
const jumpLanding = Math.ceil(2 * move.jumpSpeed / move.gravity * fps);
const landingTick = Math.ceil(Math.sqrt(2 * fallHeight / move.gravity) * fps);

type Shot = { name: string; title: string; description: string; cycles: number; angle: number };
const shot = (name: string, title: string, description: string, cycles = 1, angle = 74): Shot => ({ name, title, description, cycles, angle });
const library = [
  shot("walk", "Walk", `Four stride cycles at ${move.walkSpeed.toFixed(2)} m/s`, 4, 85),
  shot("run", "Run", `Six stride cycles at ${(move.walkSpeed * move.sprintMul).toFixed(2)} m/s`, 6, 79),
  shot("idle", "Calm idle", "Breath and weight shift", 2),
  shot("idle_look", "Look around", "Idle alternate"),
  ...(rig.clips.has("idle_listen") ? [shot("idle_listen", "Listen", "Idle alternate", 1, 66)] : []),
  shot("idle_browse", "Rise to browse", "Reaching overhead"),
  shot("idle_graze", "Graze", "Idle alternate", 1, 81),
  shot("graze_close", "Grazing detail", "Head, beak and jaw", 1, 72),
  ...(rig.clips.has("idle_chew") ? [shot("idle_chew", "Chew", "Idle alternate", 1, 62)] : []),
  ...(rig.clips.has("idle_tail_flick") ? [shot("idle_tail_flick", "Tail flick", "Idle alternate", 1, 88)] : []),
  shot("startled", "Startle", "Ground alert", 2, 67),
  shot("call", "Call", "Standing call", 1, 61),
  shot("turn", "Turn", "Gentle pivot shown in body space", 2, 65),
  shot("attack", "Attack", "Ground strike", 2, 71),
  shot("flinch", "Flinch", "Game layer on the standing idle", 2, 66),
  shot("jump", published ? "Jump study" : "Takeoff", published ? "Authored clip in the published pack" : "Authored takeoff, then the game jump and landing", 2),
  shot("fall", "Fall", "Airborne pose", 2),
  shot("land", "Land", "Ground landing", 2),
  shot("fall_land", "Drop to landing", "Game fall and ground contact at half speed"),
  shot("swim", "Swim", "Active swimming", 3, 81),
  shot("swim_idle", "Float", "Stationary swimming", 1, 67),
  shot("startled_swim", "Water startle", "Swimming alert", 2, 65),
  shot("land_swim", "Water entry", published ? "Water landing" : "Game drop into swimming", 2, 71),
  shot("torpor_in", "Going under", "Loss of consciousness"),
  shot("torpor_idle", "Unconscious idle", "Breathing on the ground", 1, 68),
  shot("torpor_eat", "Torpor feeding", "Game feeding layer on the unconscious idle", 2, 68),
  shot("feeding_close", "Feeding detail", "Game feeding layer, head and jaw", 2, 64),
  shot("torpor_out", "Getting to its feet", "Waking from torpor"),
  shot("death", "Authored death", "Full source pose sequence", 1, 78),
  shot("ragdoll", "Death in game", "Authored collapse, constrained ragdoll and rest", 1, 70),
];
const variants: Record<string, string> = {
  graze_close: "idle_graze", feeding_close: "torpor_eat", fall_land: "fall", ragdoll: "death",
};
const turns = [
  shot("pivot_left", "Heavy left turn", "Stationary quarter turn", 1, 20),
  shot("pivot_right", "Heavy right turn", "Stationary quarter turn", 1, -20),
  shot("corner_walk_left", "Walking bend", "Left-hand arc at walking speed", 1, 35),
  shot("corner_run_right", "Running bend", "Right-hand arc at sprint speed", 1, -40),
  ...(rig.clips.has("attack_tail") ? [
    shot("attack_tail", "Rear tail sweep", "Wind-up, strike and recovery", 2, 142),
    shot("tail_arc", "Tail contact", "Distal tail contact path from above", 2, 178),
  ] : []),
];
Object.assign(variants, {
  pivot_left: "turn", pivot_right: "turn", corner_walk_left: "walk", corner_run_right: "run", tail_arc: "attack_tail",
});
const rise = library.filter(s => s.name === "torpor_out" || s.name === "idle_browse");
const shots = values.focus ? [...turns, ...rise] : [...(values.edition === "round2" ? turns : []), ...library];
const studies: Record<string, Shot> = {
  turn_heavy: shot("turn_heavy", "Heavy pivot study", "The authored left pivot in body space"),
  walk_turn: shot("walk_turn", "Curved walk study", "The authored walking stride in body space"),
  run_turn: shot("run_turn", "Curved run study", "The authored running stride in body space"),
};
for (const name of values.focus ? [] : rig.clips.keys()) {
  if (!shots.some(s => s.name === name)) shots.push(studies[name] ?? shot(name, name.replaceAll("_", " "), "Additional packed clip"));
}
const parts = values.parts ? resolve(values.parts) : mkdtempSync(join(tmpdir(), "snark-parasaur-film-"));
const titleOf = (n: number) => shots[n]!.title;
const segment = (n: number) => join(parts, `chapter-${String(n).padStart(2, "0")}`);

if (values.worker !== undefined) {
  const view = new ModelView(pack, width, height, tek ? [.75, .78, .78] : [.84, .85, .83]);
  const grid = new Overlay(view);
  const materials = materialsOf(values.materials ? { ...asset, dir: resolve(values.materials) } : asset);
  for (const [i, tex] of (pack.header.textures ?? []).entries()) {
    const material = materials.find(m => tex.id === m.id + "/" + tex.role)!;
    view.texture(i, tex.role, rgbaOf(material, tex.role, tex.top).pictures);
  }
  const mesh = pack.meshIndex.get(asset.id)!, world = flatWorld();
  for (let index = Number(values.worker); index < shots.length; index += workers) {
    const chapter = shots[index]!, base = segment(index);
    if (values.only && !values.only.split(",").includes(chapter.name)) continue;
    const name = variants[chapter.name] ?? chapter.name;
    const clip = rig.clips.get(name);
    if (!clip) throw new Error(`Missing native clip ${name}`);
    writeFileSync(base + ".title", chapter.title);
    writeFileSync(base + ".description", chapter.description);
    writeFileSync(base + ".edition", tek ? "TEK PARASAUR" : published ? "PUBLISHED" : values.edition === "round2" ? "ROUND TWO" : "PREVIOUS PASS");
    const settled = chapter.name === "ragdoll", drop = chapter.name === "fall_land";
    const jump = !published && name === "jump", splash = !published && name === "land_swim";
    const filters = [
      `drawtext=font='DejaVu Sans':textfile='${base}.title':fontsize=29:fontcolor=0x23322f:x=28:y=20`,
      `drawtext=font='DejaVu Sans':textfile='${base}.description':fontsize=15:fontcolor=0x3f504b:x=29:y=59`,
      `drawtext=font='DejaVu Sans':textfile='${base}.edition':fontsize=13:fontcolor=0x52645c:x=w-tw-29:y=27`,
    ];
    if (settled) {
      writeFileSync(base + ".credit", tek ? "SNARK  |  Original mechanical model and surfaces" : "Model and textures by kenchoo, based on work by HasanBODOAMAT  |  CC BY 4.0");
      filters.push(`drawtext=font='DejaVu Sans':textfile='${base}.credit':fontsize=14:fontcolor=0x293831:x=28:y=h-31`);
    }
    const encoder = Bun.spawn(["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba",
      "-s", `${width}x${height}`, "-framerate", String(fps), "-i", "pipe:0", "-vf", filters.join(","),
      "-threads", "2", "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-pix_fmt", "yuv420p", "-g", "30", base + ".mp4"],
    { stdin: "pipe", stderr: "inherit" });
    const layered = name === "flinch" || name === "torpor_eat";
    const close = chapter.name === "graze_close" || chapter.name === "feeding_close";
    const water = name.includes("swim");
    const cycle = clip.frames + (clip.loop ? 0 : 12);
    const steers = chapter.name.startsWith("pivot_") || chapter.name.startsWith("corner_");
    const steering = steers ? new SteeringShot(anim, move) : null;
    const trace: number[][] = [];
    const frames = steers ? 81 : drop ? (landingTick + anim.land!.frames + 10) * 2
      : jump ? cycle + jumpLanding + anim.land!.frames + 16
      : splash ? landingTick + clip.frames + 18 : cycle * chapter.cycles;
    let fall: Fall | null = null, still = 0, frame = 0;
    for (; settled ? still < 26 : frame < frames; frame++) {
      let altitude = 0;
      if (steering) {
        steering.pose(chapter.name, frame);
      } else if (settled) {
        if (frame < rig.ragdoll.limp) {
          sampleClip(clip, frame, rig.a);
          solve(rig, rig.a, rig.solved);
        } else {
          if (!fall) fall = new Fall(layCorpse(anim, false, false, 64, 0, 64, 0, 1, rig.solved)!);
          else fall.tick(world);
          fall.ragdoll.pose(rig.solved);
          if (fall.still) still++;
          if (frame > fps * 15) throw new Error("The ragdoll did not settle");
        }
      } else {
        if (layered) {
          const state = new AnimState();
          state.grounded = true;
          state.out = name === "torpor_eat";
          state.layer = state.out ? LAYER_EAT : LAYER_FLINCH;
          state.layerStart = frame - frame % cycle;
          creaturePose(anim, state, frame, rig.a);
        } else if (drop || splash || (jump && frame >= cycle)) {
          const tick = jump ? frame - cycle : drop ? frame / 2 : frame;
          const contact = jump ? jumpLanding : landingTick;
          const state = new AnimState(), time = tick / fps;
          altitude = Math.max(0, (jump ? move.jumpSpeed * time : fallHeight) - .5 * move.gravity * time ** 2);
          state.grounded = tick >= contact && !splash;
          if (tick >= contact) {
            state.cue = CUE_LAND;
            state.cueStart = contact;
            if (splash) state.mode = MODE_SWIM;
          } else if (jump) state.cue = CUE_TAKEOFF;
          creaturePose(anim, state, tick, rig.a);
        } else if (name === "attack_tail" || name === "torpor_out") {
          const state = new AnimState(), age = frame % cycle;
          state.grounded = true;
          if (name === "attack_tail") {
            state.action = ACT_RELOAD;
            state.actionStart = (frame - age) & 255;
          } else {
            state.cue = CUE_TORPOR;
            state.cueStart = (frame - age) & 255;
          }
          creaturePose(anim, state, frame, rig.a);
        } else {
          sampleClip(clip, frame % cycle, rig.a);
          if (name === "fall") altitude = .45;
        }
        solve(rig, rig.a, rig.solved);
        if (altitude) for (let i = 1; i < rig.solved.pos.length; i += 3) rig.solved.pos[i]! += altitude;
      }
      const head = rig.sections.head * 3;
      const lying = name === "torpor_eat" || name === "torpor_idle";
      const browsing = name === "idle_browse";
      const centre: [number, number, number] = close
        ? [rig.solved.pos[head]!, rig.solved.pos[head + 1]! + .12, rig.solved.pos[head + 2]! + .16]
        : [0, browsing ? 2.44 : lying ? 1.04 : settled ? 1.5 : 2 + .74 * altitude, -.62];
      view.draw({ mesh, level: 0, rig, colors, around: chapter.angle, above: chapter.name === "tail_arc" ? 54 : steers ? 26 : lying || settled ? 15 : 8,
        centre, radius: close ? 1.60 : chapter.name === "tail_arc" ? 3.65 : browsing ? 3.18 : steers ? 3.04 : 2.83, textured: true, studio: {} });
      if (chapter.name === "tail_arc") {
        const socket = rig.sockets.get("tail_strike")!;
        const action = anim.combat!.secondary!;
        const t = frame % cycle;
        if (t === 0) trace.length = 0;
        if (t >= action.lands && t <= (action.through ?? action.lands)) {
          const at: number[] = [0,0,0];
          boneToModel(rig.solved, socket.bone, socket.x, socket.y, socket.z, at);
          trace.push(at);
        }
        for (let i = 1; i < trace.length; i++) {
          const a = trace[i-1]!, b = trace[i]!;
          grid.line(a[0]!,a[1]!,a[2]!,b[0]!,b[1]!,b[2]!,[217,118,51],true,2);
        }
      }
      if (steering) {
        const fx = steering.x % 1, fz = steering.z % 1;
        for (let i = -6; i <= 6; i++) {
          grid.line(i-fx,0,-6,i-fx,0,6,[178,187,180],false,1);
          grid.line(-6,0,i-fz,6,0,i-fz,[178,187,180],false,1);
        }
      } else if (!close) {
        const stride = rig.strides.get(name) ?? 0;
        const offset = stride * frame / clip.frames % 1;
        const h = water ? rig.mid : 0;
        for (let z = -6; z <= 5; z++) grid.line(-1.8, h, z - offset, 1.8, h, z - offset, water ? [164, 191, 194] : [183, 191, 184], false, 1);
        for (const x of [-1.8, 1.8]) grid.line(x, h, -6, x, h, 5, [181, 190, 184], false, 1);
      }
      encoder.stdin.write(view.raster.color);
      await encoder.stdin.flush();
    }
    encoder.stdin.end();
    if (await encoder.exited !== 0) throw new Error(`Failed to encode ${name}`);
    writeFileSync(base + ".frames", String(frame));
    console.log(`${index + 1}/${shots.length}  ${chapter.title}  ${frame} frames`);
  }
} else {
  if (values.only && !values.parts) throw new Error("Select a retained parts directory to refresh individual chapters");
  mkdirSync(dirname(output), { recursive: true });
  mkdirSync(parts, { recursive: true });
  const partial = output + ".partial.mp4";
  try {
    const children = Array.from({ length: Math.min(workers, shots.length) }, (_, n) =>
      Bun.spawn([process.execPath, import.meta.path, output, "--species", asset.id, "--pack", source, "--edition", values.edition!, "--jobs", String(workers),
        "--parts", parts, "--worker", String(n), ...(values.materials ? ["--materials", values.materials] : []), ...(values.only ? ["--only", values.only] : []), ...(values.focus ? ["--focus"] : [])], { stdout: "inherit", stderr: "inherit" }));
    if ((await Promise.all(children.map(child => child.exited))).some(code => code !== 0)) throw new Error("A review chapter failed");
    const edition = tek ? "Mechanical variant" : published ? "Published" : values.edition === "round2" ? "Round two" : "Previous pass";
    const ffmeta = [";FFMETADATA1", `title=SNARK ${title} | ${edition} animation review`,
      "comment=" + (asset.spec.modelCredit ?? title), "artist=SNARK"];
    let tick = 0;
    const concat = shots.map((_, n) => {
      const start = tick;
      tick += Number(readFileSync(segment(n) + ".frames", "utf8"));
      ffmeta.push("[CHAPTER]", `TIMEBASE=1/${fps}`, `START=${start}`, `END=${tick}`, `title=${titleOf(n)}`);
      return `file '${segment(n)}.mp4'`;
    });
    writeFileSync(join(parts, "chapters.ffmeta"), ffmeta.join("\n") + "\n");
    writeFileSync(join(parts, "concat.txt"), concat.join("\n") + "\n");
    const mux = Bun.spawn(["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", join(parts, "concat.txt"),
      "-f", "ffmetadata", "-i", join(parts, "chapters.ffmeta"), "-map", "0:v", "-map_metadata", "1", "-map_chapters", "1",
      "-c:v", "copy", "-movflags", "+faststart", partial], { stderr: "inherit" });
    if (await mux.exited !== 0) throw new Error("The chaptered MP4 could not be written");
    renameSync(partial, output);
    console.log(`${output} — ${shots.length} chapters, ${(tick / fps).toFixed(1)} s`);
  } finally {
    if (!values.parts) rmSync(parts, { recursive: true, force: true });
    rmSync(partial, { force: true });
  }
}
