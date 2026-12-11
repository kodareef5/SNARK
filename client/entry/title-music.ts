// The title's music: the score's theme on the title, its piano version under the other screens. It asks for nothing
// before the title has painted, plays only once the player has turned sound on (the game's own saved choice, which the
// title's Sound button also turns), and starts at the first touch, since a browser plays nothing before one. Its files
// are the world's the title's scene loads from; a build whose music.json lists no title plays nothing.

/** The saved interface preferences the game page keeps (client/core/settings.ts). */
const PREFS = "snark.interface";
/** The title's share of the music volume, and seconds a change of layer crosses over. */
const LEVEL = 0.8;
const CROSS_MS = 1500;

interface Prefs {
  version?: number;
  muted?: boolean;
  masterVolume?: number;
  musicVolume?: number;
}

export class TitleMusic {
  private base: string | null = null;
  private asked = "";
  private layers = new Map<string, HTMLAudioElement>();
  private want = "theme";
  private touched = false;
  private fading = 0;
  private readonly read: (key: string) => string | null;
  private readonly write: (key: string, value: string) => void;

  constructor(read: (key: string) => string | null, write: (key: string, value: string) => void) {
    this.read = read;
    this.write = write;
    for (const gesture of ["pointerdown", "keydown"]) addEventListener(gesture, () => this.touch(), { capture: true });
  }

  private prefs(): Prefs {
    try {
      const p = JSON.parse(this.read(PREFS) ?? "{}") as Prefs;
      return p && typeof p === "object" && !Array.isArray(p) ? p : {};
    } catch {
      return {};
    }
  }

  /** Whether the player has turned sound on: a page is muted until asked, as the game's is. */
  get on(): boolean {
    return this.prefs().muted === false;
  }

  /** Turns sound on or off for the title and the game alike. */
  toggle(): void {
    const p = this.prefs();
    this.write(PREFS, JSON.stringify({ ...p, version: 2, muted: this.on }));
    this.touched = true;
    this.play();
  }

  /** The world whose music is played: its music.json is asked for once, after the title's first paint. */
  from(address: string | null): void {
    const base = new URL("assets/music/", address ?? location.href).href;
    if (base === this.asked) return;
    this.asked = base;
    void fetch(`${base}music.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((m: { tracks?: { id: string; layers?: string[] }[] } | null) => {
        const title = m?.tracks?.find((t) => t.id === "title");
        if (!title || this.asked !== base) return;
        this.base = base;
        for (const el of this.layers.values()) el.removeAttribute("src");
        this.layers = new Map((title.layers ?? []).map((name) => [name, Object.assign(new Audio(), { loop: true, preload: "none", volume: 0 })]));
        this.play();
      })
      .catch(() => {});
  }

  /** The screen shown: the theme on the title, the piano under the rest. */
  screen(name: string): void {
    const want = name === "title" || !this.layers.has("menu") ? "theme" : "menu";
    if (want === this.want) return;
    this.want = want;
    this.play();
  }

  private touch(): void {
    if (this.touched) return;
    this.touched = true;
    this.play();
  }

  /** Brings the wanted layer up and the others down, starting it if it is not playing. */
  private play(): void {
    const p = this.prefs();
    const level = this.touched && p.muted === false ? Math.min(1, LEVEL * (p.masterVolume ?? 1) * (p.musicVolume ?? 1)) : 0;
    const from = new Map([...this.layers].map(([name, el]) => [name, el.volume]));
    const to = (name: string): number => (name === this.want ? level : 0);
    const want = this.layers.get(this.want) ?? this.layers.values().next().value;
    if (want && level > 0 && this.base) {
      if (!want.src) want.src = `${this.base}title/${[...this.layers].find(([, el]) => el === want)![0]}.opus`;
      void want.play().catch(() => {});
    }
    const start = performance.now(), run = ++this.fading;
    const step = (): void => {
      if (run !== this.fading) return;
      const t = Math.min(1, (performance.now() - start) / CROSS_MS);
      for (const [name, el] of this.layers) {
        el.volume = from.get(name)! + (to(name) - from.get(name)!) * t;
        if (t === 1 && el.volume === 0 && !el.paused) el.pause();
      }
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
}
