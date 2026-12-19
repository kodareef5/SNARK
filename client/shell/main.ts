import { logTo } from "./early-log.ts";
import { afterDraw, firstView, streetReady, waitingFor } from "../core/after-draw.ts";
import type { ReportBuild } from "../../shared/report.ts";
import { launchKey, nearGuess, placeKey, readLaunch, readPlace } from "../core/entry-state.ts";
import { SETTLED_MS, backAddress, readComeback, readReady, waitKey, waitOut, type Comeback } from "../core/waiting.ts";
import type { Ready } from "../../shared/ready.ts";
import { SESSION_CREATING, REJECT_DENIED, REJECT_NAME, REJECT_PASSWORD, REJECT_SIGNIN, REJECT_VERSION, RESULT_OK, TEXT_NOTICE } from "../../shared/net/protocol.ts";
// Browser entry point. Each frame it asks the app what to draw, and hands the world to WebGL and the interface to the DOM binder.

import { defaultLook } from "../../shared/anim/look.ts";
import { parseManifest } from "../../shared/pack/manifest.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { WorkerPort } from "../assets/port.ts";
import { WorkerCityMaker } from "../city/maker.ts";
import { DEFAULT_TIER, canvasRatio, tierOf } from "../core/assets/tiers.ts";
import { nodeLayers } from "../../shared/world/mapfile.ts";
import { GameApp } from "../core/game-app.ts";
import { KEY_CLOCK, KEY_MINIMAP_FRAME } from "../core/hud/minimap.ts";
import { playUi } from "../core/ui/bag-load.ts";
import { fetchBytes, fetchContent, fetchJson, fetchSounds, fetchText, nextTask, withLandmarks } from "../core/fetched.ts";
import { MapLoader, RING } from "../core/mapload.ts";
import { pageWant } from "../core/map-want.ts";
import { loadIdentity } from "../core/identity.ts";
import { PassClock } from "../core/passes.ts";
import { giveSky, SKY_FILE } from "../core/render/sky.ts";
import { groundSize } from "../core/render/terrain.ts";
import { ClientSession, PARK_CHUNKS_TOUCH } from "../core/session.ts";
import { FETCH_TIMEOUT_MS } from "../core/people-book.ts";
import { arrivalOf, socketAddress } from "../core/travel.ts";
import { GlRenderer } from "./gl.ts";
import { printHost } from "./picture-array.ts";
import { bindInput } from "./input.ts";
import { connect } from "./socket.ts";
import { VoiceIo } from "../voice/voice.ts";
import { SoundIo } from "../sound/sound.ts";
import type { MusicTrack } from "../core/sound/music.ts";
import type { RadioData } from "../core/sound/radio.ts";
import { WorkerDecoder } from "../sound/decoder.ts";
import { UiView } from "./ui.ts";
import { probeProgress } from "../core/diagnostics.ts";
import { installSkin, SKIN_URL, skinPixels } from "../core/ui/skin.ts";

declare const __CONTENT_FILE__: string;
declare const __PAGE_BUILD__: ReportBuild;
const params = new URLSearchParams(location.search);
const selfcheck = params.has("selfcheck");
// The self-check's code comes only to a page told ?selfcheck (D873).
const checks = selfcheck ? await import("../core/selfcheck-tools.ts") : null;
const driveCheck = selfcheck && params.has("urbanDrive");
/** A measurement run. The camera flies itself and the page reports frame times and the GPU's by pass. */
// The bench's own code comes only to a page told ?bench (D873).
const bench = params.has("bench") ? new (await import("../core/bench-run.ts")).BenchRun() : null;
/** A device probe (tools/device.ts). The page measures itself and reports. */
const device = params.has("device") ? (await import("./device.ts")).devicePage(params.get("device")!) : null;
const root = document.querySelector<HTMLElement>("#ui")!;
const splash = document.querySelector<HTMLElement>("#boot-splash")!;
const loadingLine = document.querySelector<HTMLElement>("#boot-line")!;
const loadingBar = document.querySelector<HTMLProgressElement>("#boot-progress")!;
const entryBack = document.querySelector<HTMLAnchorElement>("#entry-back")!;
const loadingStages = ["Loading world data…", "Preparing the scene…", "Joining the server…", "Loading the starting area…", "Drawing the first frame…", "Streaming the world…"];
function showStage(stage: number, share = 0, detail = loadingStages[stage]!): void {
  loadingBar.value = Math.max(loadingBar.value, stage + share);
  if (loadingLine.textContent !== detail) loadingLine.textContent = detail;
}
function bootError(message: string): void {
  splash.hidden = false;
  document.querySelector<HTMLElement>("#boot-heading")!.textContent = "Couldn’t enter world";
  loadingBar.hidden = true;
  loadingLine.textContent = message;
  entryBack.hidden = false;
  root.textContent = message;
}
if (selfcheck || bench || device || params.has("look") || params.has("trip")) splash.hidden = true;
/** The longest the first frame waits for the warm draws (gl.ts prewarm); what is left is drawn a frame at a time. */
const WARM_MOST_MS = 30000;
/** The GPU's times of a frame where nothing times it. */
const UNTIMED: readonly number[][] = [];
/** A survivor arriving from another server of the cluster, with its ticket (client/core/travel.ts). */
const arrival = arrivalOf(location.hash);
const entryKey=launchKey(location.pathname);
let launch=null as ReturnType<typeof readLaunch>;
try { if(!arrival && location.pathname.endsWith("/play.html")) launch=readLaunch(sessionStorage.getItem(entryKey)); } catch {}


if(launch && params.get("name")!==launch.name)launch=null;
if(launch?.intent==="create"){
  entryBack.href = "./?screen=create";
  entryBack.textContent = "Return to character creation";
}
function remembered(): { x: number; z: number } | null {
  const name = launch?.name ?? params.get("name");
  try { return name ? readPlace(localStorage.getItem(placeKey(location.pathname, name))) : null; } catch { return null; }
}
async function boot(): Promise<void> {
  // Every file the first frame needs is asked for before anything else runs, and index.html asked for most of them already.
  // The server names its map's head, which holds the whole map coarse. Its landmarks' definitions come first, then the ground
  // round the body and the overview it lies in, as the page compiles those definitions if it has a guess and once
  // the welcome says where it is, and the rest while the world is drawn (client/core/mapload.ts).
  // Until the first frame the page's one line says what it waits for when a part has failed (client/core/mapload.ts).
  const named = fetchJson(fetch, "map.json") as Promise<{ head: string; spawn?: { x: number; z: number } }>;
  const loading = named.then(({ head, spawn }) => MapLoader.start(fetch, head, {
    say: (line) => { loadingLine.textContent = line || loadingStages[Math.floor(loadingBar.value)]!; },
    wait: (ms) => new Promise((go) => setTimeout(go, ms)),
    every: (ms) => new Promise((go) => setTimeout(go, ms)),
    pause: nextTask(new MessageChannel()),
    near: (map) => arrival ? null : nearGuess(launch, map.spawns, remembered, spawn),
  }));
  const manifestText = fetchText(fetch, "assets/manifest.json"), skyBytes = fetchBytes(fetch, SKY_FILE), content = fetchContent(fetch, __CONTENT_FILE__);
  // The reaction curves come as their own file, which index.html asks for beside the script. A world is joined once they
  // are held, so a stagger is drawn as the server judges it.
  const reactionCurves = import("../../shared/anim/reaction-late.ts");
  // The socket opens once the landmarks' definitions are in, so its handshake runs while they are read. The server waits 5 s
  // for a hello, and a socket it gave up on is opened again.
  const early = loading.then(() => connect(socketAddress(location, "ws")), () => null);
  // The manifest names every mesh and says where the pages are. The boot pack is fetched whole, and the rest as it is
  // wanted. The sound library starts once the sounds' rows have come.
  const core = parseManifest(await manifestText);
  showStage(0, 0.5);
  const bootBytes = fetchBytes(fetch, `assets/${core.files[core.boot]!.name}`);
  // Each part is checked against the hash its head names as it is read.
  const loader = await loading, { head, hf, nodes, content: land } = loader.staged;
  showStage(1);
  const { reg, manifest, pack } = await withLandmarks(fetch, land, await content, core, parsePack(new Uint8Array(await bootBytes)));
  showStage(1, 0.5);
  const port = new WorkerPort(manifest, "assets", tierOf(DEFAULT_TIER).diskBytes, params.get("assetnet"), matchMedia("(pointer: coarse)").matches);
  giveSky(new Uint8Array(await skyBytes));
  const canvas = document.querySelector<HTMLCanvasElement>("#view")!;
  // The texture variant is the best this device takes, or the one ?texfmt= names if it takes that.
  if (bench) GlRenderer.probes = new Set((params.get("probe") ?? "").split(",").filter(Boolean));
  const renderer = new GlRenderer(canvas, pack, hf, manifest, params.get("texfmt"));
  port.onPictureFailure = () => renderer.useRgba();
  // The ground's widest picture is the whole map at every fourth sample (client/core/render/terrain.ts).
  const widest = renderer.gl.getParameter(renderer.gl.MAX_TEXTURE_SIZE) as number;
  const ground = groundSize(hf);
  if (Math.max(...ground.width, ...ground.height) > widest) throw new Error(`this map's ground is ${ground.width[0]} by ${ground.height[0]} texels, and this device draws ground of at most ${widest} a side`);
  showStage(2);
  const socket = await early;
  await reactionCurves;
  showStage(2, 0.5);
  // The first frame clears launch before a later restart can ask for the same login.
  const password = launch?.password ?? params.get("password") ?? "";
  const session = new ClientSession(socket?.open ? socket : connect(socketAddress(location, "ws")), {
    ...loadIdentity({ getItem: (key) => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value) }, (bytes) => { crypto.getRandomValues(bytes); }, arrival?.name ?? launch?.name ?? params.get("name"), arrival !== null),
    ...(arrival ? { ticket: arrival.ticket } : {}),
    spectate: params.has("spectate"),
    password,
    ...(launch ? {intent:launch.intent,createRequest:launch.request?Uint8Array.from(launch.request.match(/../g)!,hex=>parseInt(hex,16)):undefined} : {}),
    registry: reg,
    clipHash: manifest.clipHash,
    // The self-check, the bench, the device probe and ?quick skip the creator.
    ...(selfcheck || bench || device || params.has("quick") ? { look: defaultLook() } : {}),
    resolveMap: (id, hash) => (id === head.id && hash === head.hash ? hf : null),
    nodes: (ground, content) => nodeLayers(head.dims, ground, content, nodes),
    cityMaker: new WorkerCityMaker(),
    tops: loader.staged.tops,
    buildings: loader.staged.buildings,
    held: loader.held,
    chartPlaces: head.spawns,
    tideEyes: head.tideEyes,
    orbs: head.orbs,
    ...(land ? { landmarks: land.landmarks } : {}),
  });
  session.peopleBook.fetcher = (path) => fetch(path, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${path}: ${r.status}`))));
  // Riding out a restart (client/core/waiting.ts). The page learns which start of the server it is on, and when the
  // server says "go", or the connection closes with no word, it notes who to bring back, for this tab alone.
  const tooled = selfcheck || bench !== null || device !== null || params.has("look") || params.has("trip");
  const waitAt = waitKey(location.pathname);
  let was: Comeback | null = null;
  try { was = readComeback(sessionStorage.getItem(waitAt)); } catch {}
  let ready: Ready | null = null;
  const askReady = (): Promise<Ready | null> => fetch("ready.json", { cache: "no-store", signal: AbortSignal.timeout(4000) }).then((r) => (r.ok ? r.json() : null)).then(readReady, () => null);
  const comeback = (why: Comeback["why"]): Comeback => ({ name: session.name, password, spectate: params.has("spectate"), started: ready?.started ?? 0, map: ready?.map ?? "", why, at: Date.now(), tries: was?.why === "lost" ? was.tries : 0 });
  const keep = (c: Comeback): void => { try { sessionStorage.setItem(waitAt, JSON.stringify(c)); } catch {} };
  /** Back into the game as the same survivor: the launch the game page reads, and a count of the tries in a row. */
  const comeIn = (c: Comeback): void => {
    try { sessionStorage.setItem(launchKey(new URL("play.html", location.href).pathname), JSON.stringify({ intent: "resume", name: c.name, password: c.password })); } catch {}
    keep({ ...c, tries: c.tries + 1 });
    location.replace(backAddress(c));
  };
  /** The connection closed with no word: the page waits where it is, and comes back when the server answers. */
  const waitHere = (why: Comeback["why"] = "lost"): void => {
    if (tooled || session.sessionState === SESSION_CREATING) return;
    const c = comeback(why);
    waitOut(c, { now: () => Date.now(), ask: askReady, later: (run, ms) => void setTimeout(run, ms), random: () => Math.random(), say: (line) => void (session.waiting = line), enter: () => comeIn(c) });
  };
  void session.welcomed.then(async () => {
    if (session.state !== "active" || tooled) return;
    ready = await askReady();
    // A session that has lasted is no longer one of a row that keeps dropping.
    setTimeout(() => { if (session.state === "active" && !session.leaving) { was = null; try { sessionStorage.removeItem(waitAt); } catch {} } }, SETTLED_MS);
  });
  session.onLost = () => waitHere();
  session.onRestart = (go) => {
    if (!go || tooled) return;
    // A survivor still being made has nothing to come back to: the title makes it again.
    if (session.sessionState === SESSION_CREATING) return void location.replace("./");
    keep({ ...comeback("restart"), tries: 0 });
    // The waiting page must be fetched while the server still answers. If it cannot be, the page waits where it is.
    fetch("wait.html", { cache: "no-store", signal: AbortSignal.timeout(1500) }).then((r) => (r.ok ? location.replace("wait.html") : waitHere("restart")), () => waitHere("restart"));
  };
  let createSeq=0, createFailed=false;
  if(launch){
    const chosen=launch;
    void session.welcomed.then(()=>{
      if(session.state==="closed")return;
      if(chosen.intent==="create" && session.sessionState===SESSION_CREATING)createSeq=session.create(Uint8Array.from(chosen.look!),chosen.spawn);
    });
  }
  const surfaces = checks ? new checks.SelfcheckSurfaces(manifest, port) : null;
  const app = new GameApp(session, reg, pack, playUi(), { manifest, port: surfaces ?? port });
  app.mapLoader = loader;
  // The debug bar's part that needs the browser, fetched once the bar is first on; it takes the page's log from then.
  const pageBuild = typeof __PAGE_BUILD__ === "object" ? __PAGE_BUILD__ : undefined;
  app.debugPort = () => import("../debug/debug-port.ts").then((m) => m.debugPort(canvas, renderer, PassClock, logTo, pageBuild, sound ? m.audioPreview(sound, i => manifest.files[i]!.name) : undefined));
  const previous=session.onResult;
  session.onResult=(seq,result)=>{previous?.(seq,result);if(createSeq && seq===createSeq && result!==RESULT_OK)createFailed=true;};
  if (params.has("trip")) void import("../core/trip.ts").then(({ TripProbe }) => TripProbe.watch(app, head.counts, globalThis as unknown as Record<string, unknown>, (go) => void requestAnimationFrame(go)));
  session.prediction.enabled = selfcheck;
  // A development world keeps the page's record of play from its first frame and is sent it off the game's socket (server/playlog.ts).
  if (!device) void fetch("__play").then((r) => r.status === 204 && session.prediction.start((report) => void fetch("__play", { method: "POST", body: report, keepalive: true }).catch(() => {})), () => {});
  const skin = installSkin(app.ui.frame);
  let skinReady = !SKIN_URL;
  if (!skinReady) void Object.assign(new Image(), { src: SKIN_URL }).decode()
    .catch(() => Object.assign(skin, { ...skinPixels(), url: "" }))
    .then(() => { skinReady = true; });
  // A tool's look at a place takes its orders from the server the tool started for it, which alone answers /__look; on
  // any other server the address does nothing.
  const orders = params.has("look") ? await fetch(`/__look?view=${encodeURIComponent(params.get("look")!)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null;
  // A measurement run neither reads nor writes the player's saved interface preferences.
  const measured = selfcheck || bench !== null || device !== null || orders !== null;
  const save = (): void => { if (!measured) try { localStorage.setItem("snark.interface", app.ui.settings.interfacePreferences()); if (app.hammer) localStorage.setItem("snark.templates", app.hammer.templates.serialize()); } catch {} };
  /** Where the body is, kept for this page's next join (nearGuess). */
  const keepPlace = (): void => { const at = session.place; if (!measured && at && session.name) try { localStorage.setItem(placeKey(location.pathname, session.name), JSON.stringify({ x: Math.round(at.x), z: Math.round(at.z) })); } catch {} };
  if (!measured) try { app.ui.settings.restoreInterface(localStorage.getItem("snark.interface")); } catch {}
  // The templates the template hammer has copied are kept on this device, beside the interface's preferences. The hammer
  // is given them when the editor's code comes (editor-load.ts).
  if (!measured) try { app.savedTemplates = localStorage.getItem("snark.templates"); } catch {}
  app.copyText = (text) => void navigator.clipboard?.writeText(text).catch(() => {});
  addEventListener("pagehide", () => {
    save();
    keepPlace();
    session.close();
  });
  addEventListener("pageshow", event => {
    if (event.persisted) location.reload();
  });
  app.stress = params.has("stress");
  app.debug = app.stress || params.has("debug");
  app.steer = driveCheck || selfcheck && params.has("dinosaur") || !selfcheck && !device;
  app.plainSky = selfcheck; app.fromEye = measured || params.has("look") || params.has("trip");
  app.ui.settings.touchFirst = matchMedia("(pointer: coarse)").matches;
  if (app.ui.settings.touchFirst) session.parkMost = PARK_CHUNKS_TOUCH;
  if (app.ui.settings.touchFirst) app.ui.inputDevice = 2;
  // What the screen's own edges take (a notch, a home bar), which the page's padding measures: the interface keeps clear of them.
  const edges = (): void => { const s = getComputedStyle(document.body); [s.paddingLeft, s.paddingTop, s.paddingRight, s.paddingBottom].forEach((side, i) => (app.insets[i] = parseFloat(side) || 0)); };
  edges();
  addEventListener("resize", edges);
  if (!measured) app.ui.settings.start({ renderer: renderer.rendererName, light: renderer.light > 0, memory: (navigator as { deviceMemory?: number }).deviceMemory });
  app.dpr = devicePixelRatio;
  app.tierReady = (tier) => renderer.ready(tier);
  app.address((name) => params.get(name), measured, orders);
  // Each program is drawn once under the states play draws it in while the world loads; ?nowarm measures play without.
  renderer.warmOn = !params.has("nowarm");
  // Asking for an error waits for the card's process to have done every command before it (WebGL's finish does not).
  const firsts = params.has("firsts") ? renderer.noteFirsts(() => renderer.gl.getError()) : null;
  const warm = renderer.prewarm(app.firstTier());
  // The people bench's crowd (tools/bench/people.ts) comes only to a bench page that asks for one.
  const crowd = bench ? (await import("../core/people-crowd.ts")) : null;
  const asked = crowd?.crowdAsked((name) => params.get(name));
  const people = crowd && asked ? new crowd.Crowd(session, hf, reg, asked.scene, asked.looks, asked.arrival) : null;
  if (people && bench) people.clock = () => bench.clock(performance.now());
  let crowdPrinted = false;
  // Trips keep their usual sound unless measuring how a new player joins.
  if (params.has("trip")) app.ui.settings.muted = params.get("muted") === "1";
  let back: import("../core/touch-guard.ts").TouchBack | undefined;
  let leavingPage = false;
  app.page = {
    origin: location.origin,
    protocol: location.protocol,
    hostname: location.hostname, host: location.host, pathname: location.pathname,
    go: (url) => { leavingPage = true; if (back?.armed) location.replace(url); else location.assign(url); },
    open: (url) => void open(url, "_blank", "noopener"),
    reload: () => { leavingPage = true; location.reload(); },
    arrived: () => arrival && history.replaceState(null, "", location.pathname + location.search),
    json: (name) => fetchJson(fetch, name),
  };
  const clock = (renderer.passes = bench ? new PassClock(renderer.gl, params.has("passes"), params.has("sync") ? () => performance.now() : null) : null);
  // A development world's page captures the light it draws for ten seconds at F9, read back from a small copy of the
  // canvas, and sends it with its record of play. Its code (core/light-capture.ts) comes at the first press.
  let light: import("../core/light-capture.ts").LightCapture | null = null, copy: CanvasRenderingContext2D | null = null, sampleW = 0, sampleH = 0;
  const say = (line: string): void => (console.log(line), app.ui.chat.print(TEXT_NOTICE, line, session.serverTick));
  const capture = (): Promise<void> => import("../core/light-capture.ts").then((m) => {
    light ??= new m.LightCapture();
    sampleW = m.SAMPLE_W;
    sampleH = m.SAMPLE_H;
    copy ??= Object.assign(document.createElement("canvas"), { width: sampleW, height: sampleH }).getContext("2d", { willReadFrequently: true })!;
    if (light.start(performance.now())) say("Capturing the light of every frame for ten seconds");
  });
  if (!measured) void fetch("__play").then((r) => r.status === 204 && addEventListener("keydown", (e) => void (e.code === "F9" && capture())), () => {});
  // The HUD draws under the splash. Keep its controls out of the tab order until play opens.
  root.inert = true;
  const enableInput = () => {
    if (device || !root.inert) return;
    root.inert = false;
    bindInput(canvas, app);
  };
  if (tooled) enableInput();
  // Voice plays once the session has its token and the viewer has touched the page.
  // The world's sounds and the voices share one audio context.
  const sound = SoundIo.supported ? new SoundIo(app.ui.settings.touchFirst) : null;
  app.sound = sound;
  // A visible prop screen fetches its player and browser adapter together.
  app.loadFaces = () => import("./screen-faces.ts").then((m) => m.createFaceScreens());
  // Prints on garments are fetched and decoded by the page.
  app.printHost = printHost();
  const voice = new VoiceIo(socketAddress(location, "voice"), sound ? () => sound.shared() : null);
  app.voice = voice;
  for (const gesture of ["pointerdown", "pointerup", "keydown"]) addEventListener(gesture, () => (voice.unlock(), sound?.unlock()));
  /** With ?voice=1 the self-check talks to itself. Its own voice must come back from the server and play. */
  const voiceCheck = selfcheck && params.get("voice") === "1";
  /** With ?voice=listen it only listens to another page, and reports whose voice it played. */
  const voiceListen = selfcheck && params.get("voice") === "listen";
  voice.loop = voiceCheck;
  const progress = checks ? new checks.SelfcheckProgress() : null;
  const drivingCheck = checks ? new checks.ActivitySelfcheck(params) : null;
  const drive = drivingCheck?.vehicle?.data;

  /**
   * The server refused this page as of another build: its scripts are copies the browser kept. Those whose names stay
   * the same from build to build are fetched afresh, past the kept copies, and the page is loaded again. Once in two
   * minutes for a tab, so a page that is still refused says so and does not go round. Whether it is on its way.
   */
  let freshening = false;
  const freshen = (): boolean => {
    if (freshening) return true;
    try {
      if (Date.now() - Number(sessionStorage.getItem("snark.fresh") ?? 0) < 120_000) return false;
      sessionStorage.setItem("snark.fresh", String(Date.now()));
    } catch {
      return false;
    }
    freshening = true;
    void fetch("fixed.json", { cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
      .then((r) => (r.ok ? (r.json() as Promise<string[]>) : []))
      .then((names) => Promise.all(names.filter((n) => typeof n === "string" && /^[\w.-]+$/.test(n)).map((n) => fetch(n, { cache: "reload" }).then((r) => r.arrayBuffer()).catch(() => null))))
      .catch(() => null)
      .then(() => location.reload());
    return true;
  };

  function showEntryProblem(){
    if (session.closeReason === REJECT_VERSION) return void bootError(freshen() ? "This page was an older build. Loading the new one." : "This page is an older build than the server. Close the tab and open the game again.");
    bootError(createFailed ? "This spawn is unavailable. Choose another starting area."
      : session.closeReason === REJECT_PASSWORD ? "Incorrect server password."
      : session.closeReason === REJECT_SIGNIN ? "This server asks you to sign in first."
      : session.closeReason === REJECT_DENIED ? "This survivor belongs to another account or browser."
      : session.closeReason === REJECT_NAME ? (launch?.intent === "create" ? "That name is taken in this world." : "This survivor is unavailable.") : "Disconnected from world.");
  }
  let nextCityLoad = 0;
  let restored = 0;
  if (selfcheck) Object.assign(globalThis, { snarkProbe: () => ({ ...probeProgress(app), frames: progress!.frames, still: progress!.still, cache: port.cache, glErrors: renderer.errors, drawCalls: renderer.drawCalls, drive, dinosaur: drivingCheck?.dinosaur?.data }) });
  canvas.addEventListener("webglcontextlost", (e) => (e.preventDefault(), session.prediction.note("the graphics context was lost")));
  canvas.addEventListener("webglcontextrestored", () => {
    renderer.init();
    app.scene?.resetUploads();
    app.pressure();
    session.prediction.note(`the graphics context was given back (${++restored} times)`);
  });
  /** With ?lose=1 the self-check takes the graphics context away and gives it back, and must still see its picture. */
  const loser = params.has("lose") ? renderer.gl.getExtension("WEBGL_lose_context") : null;
  device?.attach({ app, pack, reg, hf, ...(core.rigHits ? { readRigHits: () => fetchText(fetch, `assets/${core.rigHits}`) } : {}) }, renderer);

  // The touch layer's layout and its art's stand-in are fetched by a page a finger has used, and by no other.
  let layering = false;
  let savedRevision = app.ui.settings.revision, savedAt = 0;
  // The hammer's templates as they came with it, so only a change after that is saved.
  let savedTemplates = -1;
  // Where each frame was, for the debug bar's chart of it (App.shellMarks).
  const marks = app.shellMarks;
  // The far overviews and roads follow the city and controls. The nearest terrain has already begun.
  let toldLate = (): void => {};
  const late = new Promise<void>((go) => (toldLate = go));
  const askLate = (): void => {
    app.askLate();
    view.askShelves();
    // Water thrown up as meshes and the baked splashes: until they land a hit is its particles alone.
    void import("../core/render/splash-late.ts").then(() => renderer.late(), () => {});
    toldLate();
  };
  const askAudio = (): void => {
    if (!sound) return;
    try { app.soundDecoder = new WorkerDecoder(); } catch { app.soundDecoder = null; }
    app.askSounds();
    void fetchSounds(fetch, manifest).then((why) => {
      if (!why) return;
      app.ui.console.print(`no sounds: ${why}`);
      console.warn("Could not load the sound manifest");
    });
    // The music and the radio the build lists; without them the game has no music or radio and plays on.
    const json = (path: string): Promise<unknown> => fetch(path).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    void json("assets/music/music.json").then((m) => (app.musicTracks = (m as { tracks?: MusicTrack[] } | null)?.tracks ?? null));
    void Promise.all([json("assets/radio/stations.json"), json("assets/radio/songs/songs.json")]).then((got) => app.radioArrived(got[0] as RadioData | null, (got[1] as { tracks?: { id: string; seconds: number }[] } | null)?.tracks ?? []));
  };
  const askExtras = (): void => {
    // A soul ball's show: until it lands a throw is the hands alone.
    void import("../core/soul-late.ts").catch(() => {});
    // Feet that stay planted as a body turns: until they land a body turns as one piece.
    void import("../core/render/planted-late.ts").catch(() => {});
    // The textures the card makes; a touch-first device makes none.
    if (!app.ui.settings.touchFirst) void import("../core/texgen/late.ts").then((m) => renderer.makeWith((app.texgen = m.texgen(renderer.gl))), () => {});
    // A map with an orb: its screens, whose program is begun when they land, and the video they play.
    if (head.orbs?.length) void import("../core/render/orb-late.ts").then(() => renderer.late(), () => {});
    if (head.orbs?.length) void import("./screen-video.ts").then((m) => (app.screenHost = m.videoHost(sound)), () => {});
    // The data utility's record of each frame (D899).
    void import("../core/assets/frames.ts").then((m) => (app.frames = new m.FrameRing()), () => {});
    // The screen stays on while Sir. EE works. Safari refuses until the page has been touched, and forgets the touch on a
    // reload, which he works through: so a touch asks too, and where one is needed the page says so.
    if (!measured && navigator.wakeLock) void import("../core/awake.ts").then((m) => {
      const awake = new m.Awake({ ask: () => navigator.wakeLock.request("screen"), hidden: () => document.hidden, now: () => performance.now() });
      const hint = document.body.appendChild(Object.assign(document.createElement("div"), { hidden: true, textContent: "Tap once to keep the screen on" }));
      hint.setAttribute("role", "status");
      hint.style.cssText = "position:fixed;z-index:50;left:50%;top:calc(env(safe-area-inset-top, 0px) + 64px);transform:translateX(-50%);padding:10px 16px;border-radius:8px;background:#061322e6;color:#fff;font:600 16px/1.2 system-ui,sans-serif;white-space:nowrap;pointer-events:none";
      const step = (touched: boolean) => {
        awake.step(m.eeInControl(session), touched);
        hint.hidden = !awake.tapNeeded;
      };
      setInterval(step, 1000, false);
      // Which of these counts as a touch differs between browsers.
      for (const kind of ["pointerup", "touchend", "click"]) addEventListener(kind, () => step(true), { capture: true, passive: true });
    }, () => {});
  };
  const release = afterDraw(askLate, askExtras, askAudio, () => streetReady(app, head.counts));
  let presented = tooled, nextReadout = 0, peak = 0;
  // What the splash waits for, a time and its bits (after-draw.ts WAIT_*) each time they change, for the marks below.
  const waits: number[] = [];
  let waited = -1, lifted = tooled;
  const look = (): boolean => {
    const w = waitingFor(app, head.counts, skinReady);
    if (w !== waited && waits.length < 128) waits.push(Math.round(performance.now()), (waited = w));
    return w === 0;
  };
  const remaining = () => loader.nearBytes() + app.scene!.assets.residency.pendingBytes();
  const readout = (bytes: number) => {
    if (loadingLine.parentNode !== splash) {
      const f = app.ui.frame, edge = f.find(KEY_CLOCK) ?? f.find(KEY_MINIMAP_FRAME);
      loadingLine.style.top = edge ? `calc(${100 * (edge.y + edge.h) / f.height}% + 8px)` : "";
    }
    peak = Math.max(peak, bytes);
    const mb = Math.round(bytes / 1e6);
    const detail = bytes ? `Streaming the world, ${mb ? `~${mb}` : "<1"} MB left` : undefined;
    showStage(5, peak ? 0.9 * (1 - bytes / peak) : 0, detail);
  };
  const reveal = firstView(() => performance.mark("snark-first-world-frame"), (timedOut) => {
    const bytesLeft = remaining();
    lifted = true;
    app.scene!.assets.residency.firstsOnly = false;
    loader.holdFar = false;
    performance.mark("snark-world-shown", { detail: { bare: app.scene!.assets.residency.bare(), bytesLeft, timedOut, waits: waits.slice() } });
    if (timedOut) {
      splash.after(loadingLine);
      readout(bytesLeft);
    } else loadingBar.value = loadingBar.max;
    splash.classList.add("leaving");
    enableInput();
  }, setTimeout);
  // A stat sheet's figure, drawn on its own stage and read back into the sheet (figure-target.ts), fetched the first time one is shown.
  let figure: { land(): void } | null = null, figureAsked = false;
  // When the first frame began and ended, which a bench reads beside the warm draws (tools/bench/people-arrive.ts).
  let firstFrame: number[] | null = null;
  if (bench) Object.assign(globalThis, { snarkWarm: () => ({ firstFrame, warmedAt: renderer.warmedAt, warmDraws: renderer.warmDraws, errors: renderer.errors, firsts }) });
  const frame = (now: number): void => {
    if(launch && (session.state==="closed" || createFailed)){showEntryProblem();return;}
    // A page that came straight in, with no launch, is refused the same way.
    if (session.state === "closed" && session.closeReason === REJECT_VERSION) freshen();
    if(launch && session.state==="active" && session.sessionState!==SESSION_CREATING){
      try {sessionStorage.setItem(entryKey,JSON.stringify({intent:"resume",password:launch.password,name:launch.name}));localStorage.setItem("snark.name",launch.name);localStorage.setItem("snark.played."+new URL("./",location.href).href,JSON.stringify({name:launch.name,time:Date.now()}));} catch {}
      launch=null;
    }
    requestAnimationFrame(frame);
    // A page that measures draws every frame; play draws at an even interval (pacer.ts).
    if (!measured && !app.pacer.draw(now)) return;
    const cssWidth = canvas.clientWidth;
    const cssHeight = canvas.clientHeight;
    const t0 = (marks[0] = performance.now());
    // While the splash is up, the far map and finer texture steps leave the link to what it waits for.
    if (!lifted) {
      loader.holdFar = true;
      if (app.scene) app.scene.assets.residency.firstsOnly = !loader.near;
    }
    if (!root.inert) app.gamepads(document.hasFocus() ? navigator.getGamepads?.() ?? [] : [], now);
    if (app.ui.touch && !app.ui.layer && !layering) {
      layering = true;
      void import("../core/ui/touch.ts").then((m) => {
        m.installMobileArt(app.ui.frame);
        app.ui.layer = m;
        const step = back = new m.TouchBack(history.state);
        const playing = () => !root.inert && !leavingPage && m.protectPlay(session, app.ui.touch);
        const confirmExit = (e: BeforeUnloadEvent) => {
          if (!playing()) return;
          e.preventDefault();
          e.returnValue = true;
        };
        const enter = (short: boolean) => {
          if (!playing()) return;
          addEventListener("beforeunload", confirmExit);
          if (short) try { step.enter(history, location.hash); } catch {}
        };
        if ("ontouchend" in window) {
          addEventListener("touchstart", e => {
            if (e.isTrusted) step.begin(e.timeStamp, e.touches.length);
          }, { capture: true, passive: true });
          addEventListener("touchend", e => {
            if (e.isTrusted) enter(step.released(e.timeStamp));
          }, { capture: true, passive: true });
        } else {
          addEventListener("pointerup", e => {
            if (e.isTrusted && e.pointerType === "touch") enter(true);
          });
        }
        addEventListener("popstate", e => {
          if (!step.moved(e.state)) return;
          removeEventListener("beforeunload", confirmExit);
          if (!playing()) return;
          app.blur();
          app.ui.pressKey("Escape");
        });
      }, () => { layering = false; });
    }
    if (!app.ui.wantsPointerLock && document.pointerLockElement) document.exitPointerLock();
    if (bench) app.autopilot(params.has("still") ? -1 : bench.since(now), bench.clock(now));
    drivingCheck?.step(app, now);
    voice.sync(session.voice);
    if (firstFrame && (!app.ui.settings.muted || voiceCheck || voiceListen)) voice.enable();
    if (voiceCheck && voice.report.status === "listening") voice.talk(true);
    if (app.scene) app.scene.assets.format = renderer.format;
    marks[1] = performance.now();
    const packet = app.frame(now, cssWidth, cssHeight);
    marks[2] = performance.now();
    drivingCheck?.observe(app);
    const templates = app.hammer?.templates.revision ?? -1;
    if (savedTemplates < 0) savedTemplates = templates;
    if ((savedRevision !== app.ui.settings.revision || savedTemplates !== templates) && now - savedAt > 250) {
      savedRevision = app.ui.settings.revision; savedTemplates = templates; savedAt = now;
      save();
    }
    figure?.land();
    view.apply(app.ui.frame, cssHeight);
    if (!packet) {
      if (session.state === "closed") {
        splash.hidden = loadingLine.hidden = true;
        enableInput();
      }
      return;
    }
    // A printed crowd's tees are editions only the page knows: their prints are its own.
    if (people && app.scene && !crowdPrinted) {
      const book = app.scene.editionPrint;
      app.scene.editionPrint = (edition) => people.printOf(edition) ?? book?.(edition) ?? null;
      crowdPrinted = true;
    }
    const built = (marks[3] = performance.now());
    // The tier says how many pixels to draw for one CSS pixel: the screen's own at most, or on ultra more (canvasRatio).
    const ratio = app.scene ? canvasRatio(app.scene.assets.tier, devicePixelRatio, cssWidth, cssHeight) : devicePixelRatio;
    const width = Math.floor(cssWidth * ratio);
    const height = Math.floor(cssHeight * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    if (packet.lit) surfaces?.start();
    renderer.draw(packet);
    if (packet.figure && !figureAsked) {
      figureAsked = true;
      void import("./figure-target.ts").then((m) => (figure = m.figureTarget(renderer)), () => (figureAsked = false));
    }
    firstFrame ??= [t0, performance.now()];
    if (now >= nextCityLoad) {
      nextCityLoad = Infinity;
      void import("../core/render/city-late.ts").catch(() => { nextCityLoad = performance.now() + 5000; });
    }
    release(now, loader.near, app.ui.settings.muted, app.talking || voice.sending || voiceCheck || voiceListen);
    if (light?.on && copy) {
      copy.drawImage(canvas, 0, 0, sampleW, sampleH);
      const sent = light.frame(now, packet, app, copy.getImageData(0, 0, sampleW, sampleH).data, { userAgent: navigator.userAgent, dpr: devicePixelRatio, renderer: renderer.rendererName, format: renderer.format });
      if (sent) void Promise.all(sent.map((part) => fetch("__play", { method: "POST", body: part }).then((r) => r.ok, () => false))).then((ok) => say(ok.every(Boolean) ? `Light capture saved in the record of play, ${sent.length} parts` : `Light capture: ${ok.filter((o) => !o).length} of ${sent.length} parts not saved`));
    }
    if (!presented && !(launch?.intent === "create" && session.sessionState === SESSION_CREATING)) {
      presented = look();
      reveal(presented);
      if (presented) {
        // After a splash lifted at its time limit, this is when the world it waited for had come.
        performance.mark("snark-world-ready", { detail: { waits } });
        if (loadingLine.parentNode !== splash) loadingLine.remove();
      } else if (now >= nextReadout) {
        readout(remaining());
        nextReadout = now + 250;
      }
    }
    if (renderer.failed.length + renderer.failedTextures.length > 0) {
      for (const slot of renderer.failed) app.scene?.refused(slot);
      for (const t of renderer.failedTextures) app.scene?.assets.residency.failedTexture(t);
      app.pressure();
    }
    const ours = (marks[4] = performance.now()) - t0, gpu = clock?.take() ?? UNTIMED;
    app.drawn(packet, ours, width, height, renderer.uploadMs, built - t0);
    device?.frame(now, packet, t0, built);
    if (progress?.frames === 30) loser?.loseContext();
    // The self-check asks for a call and listens for it leaving the volume.
    if (selfcheck && sound && progress!.frames >= 0) {
      if (progress!.frames === 30) app.ui.local?.("sound call");
      sound.listen();
    }
    if (progress?.frames === 45) loser?.restoreContext();
    const r = app.scene!.assets.residency;
    const prints = app.scene!.prints;
    const result = bench?.frame(now, ours, gpu, packet, r.flying + r.waiting + prints.loads.fetching + prints.loads.waiting === 0, { prints: { uploaded: prints.uploaded, most: prints.most, held: prints.held, puts: renderer.prints.puts }, drawCalls: renderer.drawCalls, canvas: [width, height], renderer: renderer.rendererName, userAgent: navigator.userAgent, card: { bytes: r.ledger, textures: r.texLedger }, squeeze: app.scene!.budget.squeeze, map: () => loader.progress(), posed: app.scene!.characters.posed, fresh: app.scene!.characters.fresh }, app.scene!.assets.table.tris);
    if (result) document.title = `SNARK ${result.frameMs.median} ms`;
    if (result) void fetch("__bench", { method: "POST", body: JSON.stringify(result) });

    // The self-check reads pixels back and reports on the 90th drawn frame. With voice it first waits for a
    // second of played voice, or for ten seconds to report that none was.
    const voiced = voiceCheck || voiceListen;
    // Parts are written to disk a little after they arrive. The report waits until that has been still for half a second.
    if (checks && progress && drivingCheck && progress.advance(performance.now() - t0, port.cache,!packet.lit || surfaces!.done, voiced, voice.report.played, drivingCheck.finished)) {
      const report = checks.selfcheckReport(app, pack, manifest, hf, packet, {
        has: name => params.has(name), voiced, voiceListen, voice: voice.report,
        driveCheck, drive, dinosaur: drivingCheck.dinosaur?.data, restored, misplaced: view.misplaced(app.ui.frame), sound: sound ? { peak: sound.peak } : null,
        cache: port.cache, userAgent: navigator.userAgent, width, height, times: progress.times, renderer, surfaces,
      });
      document.title = report.ok ? "SNARK self-check passed" : "SNARK self-check FAILED";
      void fetch("__selfcheck", { method: "POST", body: JSON.stringify(report) });
    }
  };
  // The first frame waits for the ground round the body; what the page wants comes while the game is played, nearest
  // first. From then on the console says when the map comes slowly, and the statics held are handed over as they change.
  await session.welcomed;
  if(launch && session.state==="closed"){showEntryProblem();return;}
  showStage(3);
  await loader.follow(() => session.mapFocus, {
    say: (line) => app.ui.console.print(line), arriving: () => session.staticsSteps(), first: RING,
    want: () => pageWant(app), held: () => session.behind, lateAsked: late, progress: (share) => showStage(3, share),
  });
  showStage(4);
  // The first frame waits for the warm draws, so the driver's first draws with each program come before play.
  await Promise.race([warm, new Promise((go) => setTimeout(go, WARM_MOST_MS))]);
  showStage(4, 0.5);
  // The interface takes the page's line from here.
  const view = new UiView(root, { dismissPanel: id => app.ui.dismissPanel(id), text: (key, value) => app.textInput(key, value), pointer: (kind, key, x, y, button, finger, mods) => app.pointer(kind, key, x, y, button, finger, mods), typing: () => app.ui.typing });
  requestAnimationFrame(frame);
}

(device ? device.before().then((go) => (go ? boot() : undefined)) : boot()).catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  bootError(message);
  device?.fail(message);
  if (selfcheck) void fetch("__selfcheck", { method: "POST", body: JSON.stringify({ ok: false, error: message }) });
});
