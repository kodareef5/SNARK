import { constrainedConnection, survivorPreview } from "../core/startup-budget.ts";
import { titleSceneHome } from "../core/player-flow.ts";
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
  url = "",
  failed = false,
  ready = false;
let look: number[] = [],
  spawn = 0,
  turn = 0,
  subjectLeft = true,
  mx = 0,
  my = 0;
function send() {
  frame?.contentWindow?.postMessage(
    {
      source: "snark-title",
      shot: human ? "survivor" : "set",
      paused: document.hidden || human || (title && paused),
      subjectLeft,
      turn,
      spawn,
      look,
      mx,
      my,
    },
    location.origin,
  );
}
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
  const automatic = allow && !constrained;
  if (!title) titleIdle = false;
  if (title && automatic && !document.hidden) startTitleAfterPaint();
  else cancelTitleStart();
  const canShowPortrait = human && world !== "" && new URL(world).origin === location.origin;
  const portrait = canShowPortrait && !failed && survivorPreview(hint, document.hidden, previewRequested, creating);
  const due = title && (ready || !document.hidden) && !failed && (ready || !paused) && (requested || (automatic && titleIdle));
  // The title's scene runs from the world Play would enter, so the files it fetches are the ones that world's page wants.
  const running = frame && url.endsWith(TITLE_SET) ? url : null;
  // A scene the player asked for starts now, from the root if no world is known yet.
  const from = due && !portrait ? titleSceneHome(running, titleHome, listed || requested, listWaited, document.baseURI) : null;
  const opening = from === null ? null : new URL("flight.html" + TITLE_SET, from).href;
  if (due && !portrait && from === null && !listTimer) listTimer = setTimeout(() => {
    listWaited = true;
    sync();
  }, LIST_WAIT);
  const next = portrait ? new URL("flight.html", world).href : opening ?? "";
  if (next !== url) {
    frame?.remove();
    frame = null;
    url = next;
    ready = false;
    if (url) {
      frame = document.createElement("iframe");
      frame.title = title ? "Wynwood at sunset" : "Survivor preview";
      frame.tabIndex = -1;
      frame.src = url;
      frame.onload = send;
      box.append(frame);
    }
  }
  motion.hidden = !title && !(canShowPortrait && (creating || constrained || failed));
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
export function titleWorld(address: string | null, known: boolean): void {
  const at = address ? new URL(address, document.baseURI) : null;
  const home = at && at.origin === location.origin && at.pathname.endsWith("/") ? at.href : "";
  if (home === titleHome && known === listed) return;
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
  if (e.data.type === "ready") {
    ready = true;
    if (title) document.body.dataset.titleScene = "live";
    frame.classList.add("visible");
  }
  if (e.data.type === "frame") send();
  if (e.data.type === "failed") {
    failed = true;
    if (title) paused = true;
    sync();
  }
});
motion.onclick = () => {
  if (human && !title) {
    previewRequested = !frame;
    failed = false;
  } else if (failed || !frame) {
    failed = false;
    allow = true;
    requested = true;
    paused = false;
    cancelTitleStart();
  } else paused = !paused;
  sync();
};
addEventListener("pagehide", cancelTitleStart);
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
      if (title && ready) frame?.contentWindow?.postMessage({ source: "snark-title", mx, my }, location.origin);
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
