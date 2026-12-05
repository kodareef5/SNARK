// The backdrop's film: the title's opening shot as a loop (tools/title/film.ts), brought in over the still once it can
// play through. A reader who asked for less motion, or whose link saves data or is a slow one, is never sent it
// (client/core/poster-film.ts), and where it does not play the still stays.
import { filmFor, filmType } from "../../client/core/poster-film.ts";
import type { ConnectionHint } from "../../client/core/startup-budget.ts";

function start(box: HTMLElement): void {
  const lessMotion = matchMedia("(prefers-reduced-motion: reduce)"), tall = matchMedia("(orientation: portrait)");
  const connection = (navigator as Navigator & { connection?: ConnectionHint & Partial<EventTarget> }).connection;
  let film: HTMLVideoElement | null = null, showing = "", failed = false;

  const drop = (): void => {
    const gone = film;
    if (!gone) return;
    film = null;
    // Its sources go first, so a film half fetched stops arriving.
    gone.replaceChildren();
    gone.load();
    gone.remove();
  };
  const fail = (): void => {
    failed = true;
    sync();
  };
  const play = (made: HTMLVideoElement): void => {
    // A play that a pause cut short is not a film that failed. One the browser refuses is: the still stays.
    made.play().catch((e: unknown) => {
      if (made === film && !(e instanceof DOMException && e.name === "AbortError")) fail();
    });
  };

  function make(sources: readonly string[]): HTMLVideoElement {
    const made = document.createElement("video");
    // Safari plays a film inline and unasked only where it is muted in its markup as well.
    for (const flag of ["muted", "loop", "playsinline", "disablepictureinpicture", "disableremoteplayback"]) made.setAttribute(flag, "");
    made.muted = true;
    made.preload = "auto";
    made.tabIndex = -1;
    for (const address of sources) {
      const source = document.createElement("source");
      source.src = address;
      source.type = filmType(address);
      made.append(source);
    }
    // The last source failing is every source failed.
    made.lastElementChild!.addEventListener("error", () => made === film && fail());
    made.addEventListener("error", () => made === film && fail());
    const ready = (): void => {
      if ("ready" in made.dataset) return;
      made.dataset.ready = "";
      if (!document.hidden) play(made);
    };
    made.addEventListener("canplaythrough", ready);
    // An iPhone fetches no more of a film than its size until it plays, and says so by stopping.
    made.addEventListener("suspend", ready);
    made.addEventListener("playing", () => made.classList.add("playing"), { once: true });
    return made;
  }

  function sync(): void {
    const sources = failed ? null : filmFor({ tall: tall.matches, lessMotion: lessMotion.matches, connection }, box.dataset);
    const next = sources?.join(" ") ?? "";
    // A tab not looked at fetches no film until it is.
    if (next !== showing && !(next && document.hidden)) {
      drop();
      showing = next;
      if (sources) box.append((film = make(sources)));
    }
    if (film && "ready" in film.dataset) {
      if (document.hidden) film.pause();
      else if (film.paused) play(film);
    }
  }

  lessMotion.addEventListener("change", sync);
  tall.addEventListener("change", sync);
  connection?.addEventListener?.("change", sync);
  document.addEventListener("visibilitychange", sync);
  // The page's own files come first.
  if (document.readyState === "complete") sync();
  else addEventListener("load", sync, { once: true });
}

const scenery = document.getElementById("scenery");
if (scenery) start(scenery);
