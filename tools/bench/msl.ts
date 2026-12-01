// `bun tools/bench/msl.ts [--tier=high] [--only=flat,terrain] [--out=var/research/msl]`
//
// What the GPU driver is given for each program. Headless Chrome compiles each program's texts as the shell does and
// asks WEBGL_debug_shaders for the translation: on a Mac that is the Metal source ANGLE made. Each one is written to
// `<out>/<tier>/<program>.<vertex|fragment>.txt`, and a table says, for each fragment text: its size, the loops given a
// forward-progress write, the mutable globals ANGLE kept, and the constant arrays left inside functions.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { PROGRAMS, tierPrograms, withDefines } from "../../client/core/render/programs.ts";
import "../../client/core/render/splash-late.ts";
import { CHROME_FLAGS, findChrome } from "../chrome.ts";

const PAGE = `<!doctype html><meta charset="utf-8"><title>translated shaders</title><body><script type="module">
const post = (path, body) => fetch(path, { method: "POST", body });
try {
  const texts = await (await fetch("/texts")).json();
  const gl = document.createElement("canvas").getContext("webgl2");
  const debug = gl.getExtension("WEBGL_debug_shaders");
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const out = [];
  for (const t of texts) {
    const row = { name: t.name };
    for (const [kind, type, source] of [["vertex", gl.VERTEX_SHADER, t.vertex], ["fragment", gl.FRAGMENT_SHADER, t.fragment]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      row[kind] = gl.getShaderParameter(s, gl.COMPILE_STATUS) ? (debug ? debug.getTranslatedShaderSource(s) : "") : "COMPILE FAILED: " + gl.getShaderInfoLog(s);
      gl.deleteShader(s);
    }
    out.push(row);
  }
  await post("/done", JSON.stringify({ rows: out, debug: Boolean(debug), renderer: gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) }));
} catch (e) {
  await post("/done", JSON.stringify({ error: String(e && e.stack || e) }));
}
</script>`;

export interface Translated { name: string; vertex: string; fragment: string }

/** The facts the table reports of one translated fragment text. */
export function factsOf(text: string): { bytes: number; progress: number; globals: number; localArrays: number; spillHints: number } {
  return {
    bytes: text.length,
    // ANGLE's EnsureLoopForwardProgress adds a call per loop it cannot prove ends.
    progress: (text.match(/loopForwardProgress\s*\(/g) ?? []).length - (text.match(/void\s+\w*loopForwardProgress\s*\(/g) ?? []).length,
    // Mutable globals become members of one struct passed to every function; count its members.
    globals: (text.match(/struct\s+ANGLE_NonConstGlobals\s*\{([^}]*)\}/)?.[1]?.match(/;/g) ?? []).length,
    // A constant array declared inside a function body is built again at each call.
    localArrays: (text.match(/^\s+(?:const\s+)?(?:metal::)?array<[^>]+>\s+\w+\s*=/gm) ?? []).length,
    spillHints: (text.match(/thread\s+\w+(?:<[^>]*>)?\s*&\s*\w+/g) ?? []).length,
  };
}

if (import.meta.main) {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const tierName = arg("tier") ?? "high";
  const tier = tierOf(tierName);
  const only = arg("only")?.split(",");
  const dir = resolve(import.meta.dir, "../..", arg("out") ?? "var/research/msl", tierName);
  const names = Object.keys(PROGRAMS);
  const texts = tierPrograms(tier).map((n) => names[n]!).filter((name) => !only || only.includes(name)).map((name) => {
    const t = PROGRAMS[name]!(tier, "bc", false, tier.lit);
    return { name, vertex: withDefines(t.vertex, t.defines), fragment: withDefines(t.fragment, t.defines) };
  });
  const chrome = findChrome();
  if (!chrome) throw new Error("no Chrome to compile in");
  let finish: (r: Record<string, any>) => void = () => {};
  const finished = new Promise<Record<string, any>>((r) => (finish = r));
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (path === "/") return new Response(PAGE, { headers: { "content-type": "text/html" } });
      if (path === "/texts") return Response.json(texts);
      if (path === "/done") finish(JSON.parse(await req.text()));
      return new Response("ok");
    },
  });
  const profile = mkdtempSync(join(tmpdir(), "snark-msl-"));
  const browser = Bun.spawn([chrome, "--headless=new", ...CHROME_FLAGS, "--mute-audio", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-privileged-webgl-extensions", `--user-data-dir=${profile}`, `http://127.0.0.1:${server.port}/`], { stdout: "ignore", stderr: process.env.MSL_LOG ? "inherit" : "ignore" });
  const done = await Promise.race([finished, new Promise<Record<string, any>>((r) => setTimeout(() => r({ error: "the page sent nothing within ten minutes" }), 600000))]);
  browser.kill();
  await browser.exited;
  server.stop(true);
  rmSync(profile, { recursive: true, force: true });
  if (done.error) throw new Error(String(done.error));
  if (!done.debug) throw new Error(`Chrome gave no WEBGL_debug_shaders on ${done.renderer}`);
  mkdirSync(dir, { recursive: true });
  console.log(`${tierName} on ${done.renderer}: fragment texts as translated`);
  console.log(`${"program".padEnd(22)} ${"GLSL KB".padStart(8)} ${"out KB".padStart(7)} ${"progress".padStart(8)} ${"globals".padStart(7)} ${"local arrays".padStart(12)}`);
  for (const r of done.rows as Translated[]) {
    writeFileSync(join(dir, `${r.name}.vertex.txt`), r.vertex);
    writeFileSync(join(dir, `${r.name}.fragment.txt`), r.fragment);
    const f = factsOf(r.fragment), glsl = texts.find((t) => t.name === r.name)!.fragment.length;
    console.log(`${r.name.padEnd(22)} ${(glsl / 1024).toFixed(1).padStart(8)} ${(f.bytes / 1024).toFixed(1).padStart(7)} ${String(f.progress).padStart(8)} ${String(f.globals).padStart(7)} ${String(f.localArrays).padStart(12)}`);
  }
  console.log(`written to ${dir}`);
}
