import { constrainedConnection, survivorPreview } from "../core/startup-budget.ts";
import { titleSceneHome } from "../core/player-flow.ts";
import type { SceneControl, SceneSize } from "./flight-scene.ts";
import { connectionHint } from "./startup-budget.ts";

const box = document.querySelector<HTMLElement>("#scenery")!,
  motion = document.querySelector<HTMLButtonElement>("#motion")!;
const TITLE_SET = "?set=wynwood-shore";
// How long a title scene due to start waits for the world list to say which world's address it loads from.
const LIST_WAIT = 1500;
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
let allow = !reduce.matches,
  paused = !allow,
  title = false,
  human = false,
  creating = false;
let titleIdle = false,
  titleTimer = 0,
  idleCallback = 0,
  requested = false,
  previewRequested = false;
let world = "",
  titleHome = "",
  listed = false,
  listWaited = false,
  listTimer = 0,
  frame: HTMLIFrameElement | null = null,
  canvas: HTMLCanvasElement | null = null,
  worker: Worker | null = null,
  waiting: Promise<void> | undefined,
  supported = typeof Worker === "function" && typeof HTMLCanvasElement.prototype.transferControlToOffscreen === "function",
  url = "",
  failed = false,
  ready = false;
let look: number[] = [],
  spawn = 0,
  turn = 0,
  subjectLeft = true,
  mx = 0,
  my = 0;
const touch = matchMedia("(pointer: coarse)");
function size(): SceneSize {
  return { width: box.clientWidth, height: box.clientHeight, ratio: devicePixelRatio, touch: touch.matches, hidden: document.hidden };
}

function controls(): SceneControl {
  return { shot: human ? "survivor" : "set", paused: document.hidden || human || paused, subjectLeft, turn, spawn, look, mx, my };
}

function send(pointer?: SceneControl) {
  const control = pointer ?? controls();
  if (worker) worker.postMessage({ control, size: pointer ? undefined : size() });
  else frame?.contentWindow?.postMessage({ source: "snark-title", ...control }, location.origin);
}

function closeScene() {
  worker?.terminate();
  worker = null;
  canvas?.remove();
  canvas = null;
  frame?.remove();
  frame = null;
  url = "";
  ready = false;
}

function response(type: string) {
  if (type === "ready") {
    ready = true;
    if (title) document.body.dataset.titleScene = "live";
    (canvas ?? frame)?.classList.add("visible");
  }
  if (type === "frame") send();
  if (type === "failed") {
    if (worker) supported = false;
    else failed = true;
    requested = previewRequested = false;
    if (title) paused = true;
    closeScene();
    sync();
  }
}

function openScene(address: string) {
  url = address;
  const label = title ? "Wynwood at sunset" : "Survivor preview";
  if (!supported || (title && (reduce.matches || constrainedConnection(connectionHint())))) {
    frame = document.createElement("iframe");
    frame.title = label;
    frame.tabIndex = -1;
    frame.src = url;
    frame.onload = () => send();
    box.append(frame);
    return;
  }
  try {
    const host = new Worker(new URL("flight-worker.js", address), { type: "module" });
    worker = host;
    host.onmessage = ({ data }) => {
      if (worker === host && data?.source === "snark-scene") response(data.type);
    };
    host.onerror = () => { if (worker === host) response("failed"); };
    canvas = document.createElement("canvas");
    canvas.setAttribute("aria-label", label);
    const surface = canvas.transferControlToOffscreen();
    box.append(canvas);
    host.postMessage({ canvas: surface, search: new URL(url).search, size: size(), control: controls() }, [surface]);
  } catch {
    supported = false;
    response("failed");
  }
}

new ResizeObserver(() => { if (worker) send(); }).observe(box);
addEventListener("resize", () => { if (worker) send(); });

function cancelTitleStart() {
  clearTimeout(titleTimer);
  if (idleCallback) cancelIdleCallback(idleCallback);
  titleTimer = idleCallback = 0;
}

function startTitleAfterPaint() {
  if (titleIdle || titleTimer || idleCallback || requested) return;
  titleTimer = setTimeout(() => {
    titleTimer = 0;
    const start = () => {
      idleCallback = 0;
      titleIdle = true;
      sync();
    };
    if (typeof requestIdleCallback === "function") idleCallback = requestIdleCallback(start, { timeout: 700 });
    else start();
  }, 800);
}

function sync() {
  const hint = connectionHint(), constrained = constrainedConnection(hint);
  const automatic = supported && allow && !constrained;
  if (!title) titleIdle = false;
  if (title && automatic && !document.hidden) startTitleAfterPaint();
  else cancelTitleStart();
  const canShowPortrait = human && world !== "" && new URL(world).origin === location.origin;
  const portrait = canShowPortrait && !failed && (automatic || previewRequested) && survivorPreview(hint, document.hidden, previewRequested, creating);
  // A late world list can start warming the game while the title draws its first frame.
  const running = url.endsWith(TITLE_SET) ? url : null;
  const automaticTitle = automatic && titleIdle && (!waiting || running !== null);
  const due = title && (ready || !document.hidden) && !failed && (ready || !paused) && (requested || automaticTitle);
  // A scene the player asked for starts now, from the root if no world is known yet.
  const from = due && !portrait ? titleSceneHome(running, titleHome, listed || requested, listWaited, document.baseURI) : null;
  const opening = from === null ? null : new URL("flight.html" + TITLE_SET, from).href;
  if (due && !portrait && from === null && !listTimer) listTimer = setTimeout(() => {
    listWaited = true;
    sync();
  }, LIST_WAIT);
  const next = portrait ? new URL("flight.html", world).href : opening ?? "";
  if (next !== url) {
    closeScene();
    if (next) openScene(next);
  }
  motion.hidden = !title && !(canShowPortrait && (creating || !automatic || failed));
  if (title) motion.textContent = failed ? "Retry live scene" : paused || !url ? "Play live scene" : "Pause live scene";
  else motion.textContent = url ? "Hide survivor preview" : "Show survivor preview";
  motion.setAttribute("aria-pressed", String(!!url && (!title || !paused)));
  if (title) document.body.dataset.titleScene = failed ? "failed" : ready ? "live" : url ? "loading" : "still";
  else delete document.body.dataset.titleScene;
  send();
}
/**
 * The world the title would enter, whose address its scene is loaded from once it starts; none for the title's own.
 * `known` says the world list is in, so a scene that waited for it starts.
 */
export function titleWorld(address: string | null, known: boolean, warm?: Promise<void>): void {
  const at = address ? new URL(address, document.baseURI) : null;
  const home = at && at.origin === location.origin && at.pathname.endsWith("/") ? at.href : "";
  if (home === titleHome && known === listed && (waiting === warm || ready)) return;
  waiting = warm;
  void warm?.then(() => {
    if (waiting !== warm) return;
    waiting = undefined;
    if (title) sync();
  });
  titleHome = home;
  listed = known;
  if (title) sync();
}

export function sceneFor(
  screen: string,
  address: string,
  portrait: boolean,
  appearance: Uint8Array,
  at: number,
  angle: number,
  left = true,
) {
  const opening = screen === "title", creator = screen === "create";
  if (opening !== title || portrait !== human || creator !== creating || address !== world) {
    failed = false;
    previewRequested = false;
  }
  creating = creator;
  title = opening;
  human = portrait;
  world = address;
  look = Array.from(appearance);
  spawn = at;
  turn = angle;
  subjectLeft = left;
  box.classList.toggle("portrait", human);
  box.classList.toggle("left", left);
  sync();
}
addEventListener("message", (e) => {
  if (e.origin !== location.origin || !frame || e.source !== frame.contentWindow || e.data?.source !== "snark-scene") return;
  response(e.data.type);
});
motion.onclick = () => {
  if (human && !title) {
    previewRequested = !url;
    failed = false;
  } else if (failed || !url) {
    failed = false;
    allow = true;
    requested = true;
    paused = false;
    cancelTitleStart();
  } else paused = !paused;
  sync();
};
addEventListener("pagehide", () => {
  cancelTitleStart();
  closeScene();
});
addEventListener("pageshow", (event) => { if (event.persisted) sync(); });
document.addEventListener("visibilitychange", sync);
connectionHint()?.addEventListener?.("change", sync);
reduce.addEventListener("change", () => {
  if (reduce.matches) {
    allow = false;
    requested = false;
    paused = true;
    mx = my = 0;
    sync();
  }
});
let queued = false;
function parallax(x: number, y: number) {
  mx = x;
  my = y;
  if (!queued) {
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (title && ready) send({ mx, my });
    });
  }
}
document.addEventListener(
  "pointermove",
  (e) => {
    if (title && ready && !paused && e.pointerType !== "touch")
      parallax((2 * e.clientX) / innerWidth - 1, 1 - (2 * e.clientY) / innerHeight);
  },
  { passive: true },
);
document.documentElement.addEventListener("pointerleave", () => {
  if (title && ready) parallax(0, 0);
});
