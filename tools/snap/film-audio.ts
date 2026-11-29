// Plays the client's recorded sound packets through its browser audio graph on a frame clock.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SoundPacket, SoundSink } from "../../client/core/sound/packet.ts";
import { CHROME_FLAGS } from "../chrome.ts";

export class FilmAudio implements SoundSink {
  readonly running = true;
  private readonly samples: Float32Array[] = [];
  private readonly packets: object[] = [];
  private start = 0;

  apply(p: SoundPacket): void {
    const loads = p.loads.map((l) => ({ buffer: l.buffer, rate: l.rate, file: this.samples.push(l.samples.slice()) - 1 }));
    this.packets.push({
      ...p,
      loads,
      music: null,
      unloads: [...p.unloads],
      starts: [...p.starts],
      moves: [...p.moves],
      stops: [...p.stops],
      ear: [...p.ear],
      buses: [...p.buses],
      busSeconds: [...p.busSeconds],
    });
  }

  mark(): void {
    this.start = this.packets.length;
  }

  async render(chrome: string, frames: number, output: string): Promise<void> {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, "../../client/sound/sound.ts")], target: "browser", format: "esm" });
    if (!built.success || this.packets.length < this.start + frames || !this.samples.length) throw new Error("incomplete audio capture");
    const page = `<script type="module">
    import { SoundIo } from "../../client/sound/sound.ts";
    try {
      const packets = await (await fetch("/packets")).json();
      const ctx = new OfflineAudioContext(2, (packets.length + 1) * 1600, 48000);
      window.AudioContext = class { constructor() { return ctx; } };
      const io = new SoundIo(false);
      for (const packet of packets) {
        for (const take of packet.loads) {
          const response = await fetch("/sample/" + take.file);
          take.samples = new Float32Array(await response.arrayBuffer());
        }
      }
      io.apply(packets[0]);
      let pending = ctx.suspend(1 / 30);
      const audio = ctx.startRendering();
      for (let i = 1; i < packets.length; i++) {
        await pending;
        io.apply(packets[i]);
        if (i + 1 < packets.length) pending = ctx.suspend((i + 1) / 30);
        await ctx.resume();
      }
      const data = await audio, left = data.getChannelData(0), right = data.getChannelData(1);
      const out = new Float32Array(${frames} * 1600 * 2), offset = ${this.start} * 1600;
      let peak = 0;
      for (let i = 0; i < out.length / 2; i++) {
        out[i * 2] = left[i + offset];
        out[i * 2 + 1] = right[i + offset];
        peak = Math.max(peak, Math.abs(out[i * 2]), Math.abs(out[i * 2 + 1]));
      }
      if (peak < 0.001) throw new Error("game audio is silent");
      await fetch("/done", {method:"POST", body:out});
    } catch (e) { await fetch("/error", {method:"POST", body:String(e.stack||e)}); }
    </script>`;
    const done = Promise.withResolvers<void>();
    const packets = this.packets;
    const samples = this.samples;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === "/") return new Response(page, { headers: { "Content-Type": "text/html" } });
        if (path === "/client/sound/sound.ts") return new Response(built.outputs[0], { headers: { "Content-Type": "text/javascript" } });
        if (path === "/packets") return Response.json(packets);
        if (path.startsWith("/sample/")) return new Response(samples[Number(path.slice(8))]);
        if (path === "/done") {
          writeFileSync(output, new Uint8Array(await req.arrayBuffer()));
          done.resolve();
        }
        if (path === "/error") done.reject(new Error(await req.text()));
        return new Response();
      },
    });
    const profile = mkdtempSync(join(tmpdir(), "snark-film-audio-"));
    const browser = Bun.spawn(
      [chrome, "--headless=new", ...CHROME_FLAGS, "--mute-audio", "--no-first-run", "--user-data-dir=" + profile, server.url.href],
      { stderr: "ignore", stdout: "ignore" },
    );
    const timeout = setTimeout(() => done.reject(new Error("browser audio timed out")), 120_000);
    try {
      await done.promise;
    } finally {
      clearTimeout(timeout);
      browser.kill();
      await browser.exited;
      server.stop(true);
      rmSync(profile, { recursive: true, force: true });
    }
  }
}
