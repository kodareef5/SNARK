// A local Miami session and the three native viewport sizes used for panel review.
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEV_CONFIG, startServer, type RunningServer } from "../../server/main.ts";
import teleporter from "../../modules/teleporter.ts";
import shield from "../../modules/tekshield.ts";
import turrets from "../../modules/turrets.ts";
import { loadConfigFolder } from "../../server/settings/config.ts";
import { CHROME_FLAGS, findChrome } from "../chrome.ts";
import { devtools } from "../map/trip.ts";

const sizes = {
  desktop: [1440, 900],
  landscape: [844, 390],
  portrait: [390, 844],
} as const;
export type Device = keyof typeof sizes;
type Page = Awaited<ReturnType<typeof devtools>>;

export class PanelSession {
  readonly server: RunningServer;
  readonly browser: Bun.Subprocess;
  readonly page: Page;
  readonly work: string;
  readonly out: string;
  readonly before: boolean;
  device: Device = "desktop";

  private constructor(server: RunningServer, browser: Bun.Subprocess, page: Page, work: string, out: string, before: boolean) {
    this.server = server;
    this.browser = browser;
    this.page = page;
    this.work = work;
    this.out = out;
    this.before = before;
  }

  static async start(map: string, dist: string, out: string, before: boolean): Promise<PanelSession> {
    const exe = findChrome();
    assert(exe, "Chrome is required for UI captures");
    mkdirSync(out, { recursive: true });
    const work = mkdtempSync(join(tmpdir(), "snark-panel-review-"));
    const profile = join(work, "chrome");
    mkdirSync(profile);
    const rules = loadConfigFolder(DEV_CONFIG, []).rules;
    rules.assign("WorldLootChanceMultiplier", "4", "console");
    const server = startServer({
      dev: true,
      modules: [turrets, shield, teleporter],
      hostname: "127.0.0.1",
      port: 0,
      clientDir: dist,
      map,
      config: rules,
      dbPath: join(work, "world.db"),
    });
    const browser = Bun.spawn(
      [
        exe,
        "--headless=new",
        ...CHROME_FLAGS,
        "--no-first-run",
        "--disable-extensions",
        "--mute-audio",
        "--ignore-gpu-blocklist",
        "--enable-unsafe-swiftshader",
        "--remote-debugging-port=0",
        "--user-data-dir=" + profile,
        "about:blank",
      ],
      { stdout: "ignore", stderr: Bun.file(join(work, "chrome.log")) },
    );
    try {
      const page = await devtools(profile);
      return new PanelSession(server, browser, page, work, out, before);
    } catch (error) {
      browser.kill();
      await browser.exited;
      server.stop();
      rmSync(work, { recursive: true, force: true });
      throw error;
    }
  }

  async close() {
    this.page.close();
    this.browser.kill();
    await this.browser.exited;
    this.server.stop();
    rmSync(this.work, { recursive: true, force: true });
  }

  value<T>(expression: string): Promise<T> {
    return this.page.value<T>(expression);
  }

  app<T>(expression: string): Promise<T> {
    return this.value<T>("snarkTrip.app." + expression);
  }

  async wait(expression: string, timeout = 10000) {
    const end = Date.now() + timeout;
    let detail = "";
    do {
      try {
        if (await this.value(expression)) return;
      } catch (error) {
        detail = String(error);
      }
      await Bun.sleep(100);
    } while (Date.now() < end);
    const body = await this.value<string>("document.body.innerText");
    throw Error("Timed out waiting for " + expression + "\n" + detail + "\n" + body.slice(-1000));
  }

  async size(device: Device) {
    const [width, height] = sizes[device],
      touch = device !== "desktop";
    this.device = device;
    await this.page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: touch });
    await this.page.send("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: 5 });
    if (await this.value("!!window.snarkTrip?.app")) await this.app("ui.inputDevice=" + (touch ? 2 : 0));
    await Bun.sleep(220);
  }

  async join() {
    await this.size("desktop");
    const url = "http://127.0.0.1:" + this.server.port + "/?quick&trip&name=Survivor";
    for (let attempt = 0; attempt < 3; attempt++) {
      await this.page.send("Page.navigate", { url: "about:blank" });
      await this.page.send("Page.navigate", { url });
      await this.wait("window.snarkTrip?.app?.session?.predicting || window.snarkTrip?.app?.session?.state==='closed'", 110000);
      if (await this.app("session.predicting")) break;
      const reason = await this.app<number>("session.closeReason");
      // A cold renderer can take past the server's handshake deadline; reuse its warmed assets.
      if (reason !== 4 || attempt === 2) throw Error("Local session rejected with reason " + reason);
    }
    await this.wait("snarkTrip.app.ui.playingField", 15000);
    await this.command("enablecheats");
  }

  async command(text: string) {
    await this.app("session.text(" + JSON.stringify(text) + ")");
    await Bun.sleep(380);
  }

  async shot(id: string, shotName: string) {
    const file = join(this.out, id + "-" + shotName + ".webp");
    const { data } = await this.page.send("Page.captureScreenshot", { format: "webp", quality: 91, captureBeyondViewport: false });
    const bytes = Buffer.from(data, "base64");
    assert.equal(bytes.toString("ascii", 8, 12), "WEBP");
    writeFileSync(file + ".tmp", bytes);
    renameSync(file + ".tmp", file);
    console.log(file);
  }

  async views(id: string, visible: string, onSize?: (device: Device) => Promise<void>) {
    const devices: Device[] = this.before ? ["desktop"] : ["desktop", "landscape", "portrait"];
    for (const device of devices) {
      await this.size(device);
      if (onSize) await onSize(device);
      await this.wait(visible);
      await Bun.sleep(200);
      await this.shot(id, this.before ? "before" : device);
    }
    if (this.device !== "desktop") await this.size("desktop");
  }

  key(code: string) {
    return this.app("ui.pressKey(" + JSON.stringify(code) + ")");
  }

  async pressUse(visible: string) {
    const params = { code: "KeyE", key: "e", windowsVirtualKeyCode: 69 };
    await this.page.send("Input.dispatchKeyEvent", { type: "keyDown", ...params });
    try {
      await this.wait(visible, 13000);
    } finally {
      await this.page.send("Input.dispatchKeyEvent", { type: "keyUp", ...params });
    }
  }

  async click(selector: string) {
    const point = await this.value<{ x: number; y: number }>(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw Error("Missing control");
      el.scrollIntoView({block:"nearest"});
      const r = el.getBoundingClientRect();
      return {x:r.x+r.width/2,y:r.y+r.height/2};
    })()`);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await this.page.send("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
    }
  }

  get client() {
    const client = this.server.host.game.clients.find((c) => c && c.ent >= 0);
    assert(client, "No survivor in the local game");
    return client;
  }

  get survivor() {
    const rec = this.server.host.records.byPid.get(this.client.pid);
    assert(rec);
    return rec;
  }
}
