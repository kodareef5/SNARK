// Makes a candidate take by summing layers: the build's own synthesised voices (tools/pack/foley.ts) and spans of
// other candidates. An asset's `sound/layers.json`:
//
//   { "voices": { "<voice>": <a foley voice> },
//     "layers": { "<slot>": { "<name>": [ { "voice": "<voice>" } | { "take": "<slot>/<candidate>", "start"?: s, "end"?: s } ] } } }
//
// Each part may add "at" (seconds into the mix where it starts), "gain" (dB), and "rise" and "fade" (seconds faded in
// at its start and out at its end). A part's "rate" plays it slower and lower (0.8) or quicker and higher, and its
// "highpass" (Hz) takes the rumble under that off its file before the span is cut.
// The mix is stored mono, 16-bit, its peak at -1 dB, as .work/<asset>/takes/<slot>/<foley|layer>-<name>.wav with a
// recipe beside it, for accept.py. A take of voices alone is from "foley"; one with a model's span is from "layer".
//
//   bun tools/sound/layer.ts <brief.json> [--only <slot>/<name>] [--out <folder>]

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { renderFoley } from "../pack/foley.ts";
import { highpass, readWav, resample, writeWav } from "../pack/sound.ts";

interface Part { voice?: string; take?: string; start?: number; end?: number; at?: number; gain?: number; rise?: number; fade?: number; rate?: number; highpass?: number }

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : undefined);
const only = flag("--only");
const to = flag("--out");
const brief = resolve(args[0]!);
const work = join(import.meta.dir, ".work", JSON.parse(readFileSync(brief, "utf8")).asset as string, "takes");
const { voices, layers } = JSON.parse(readFileSync(join(dirname(brief), "layers.json"), "utf8")) as { voices: Record<string, unknown>; layers: Record<string, Record<string, Part[]>> };
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

for (const [slot, named] of Object.entries(layers)) {
  for (const [name, parts] of Object.entries(named)) {
    if (only && only !== `${slot}/${name}`) continue;
    const read = parts.map((part) => {
      const file = part.take ? join(work, `${part.take}.wav`) : "";
      const wav = file ? readWav(new Uint8Array(readFileSync(file))) : renderFoley(JSON.stringify(voices), part.voice!);
      const mono = new Float32Array(wav.channels[0]!.length);
      for (const ch of wav.channels) for (let i = 0; i < mono.length; i++) mono[i]! += ch[i]! / wav.channels.length;
      if (part.highpass) highpass(mono, wav.rate, part.highpass);
      const span = mono.subarray(Math.round((part.start ?? 0) * wav.rate), part.end === undefined ? mono.length : Math.round(part.end * wav.rate));
      // A model's part keeps its own recipe; a voice keeps its numbers.
      const made = file ? { recipe: JSON.parse(readFileSync(file.replace(/\.wav$/, ".json"), "utf8")) } : { foley: voices[part.voice!] };
      return { part, rate: wav.rate, span, made };
    });
    const rate = Math.max(...read.map((r) => r.rate));
    // A span read as if recorded at `rate` times its file's own comes out that much slower and lower.
    const placed = read.map((r) => ({ part: r.part, x: resample(r.span, r.rate * (r.part.rate ?? 1), rate), from: Math.round((r.part.at ?? 0) * rate) }));
    const mix = new Float32Array(Math.max(...placed.map((p) => p.from + p.x.length)));
    for (const { part, x, from } of placed) {
      const gain = 10 ** ((part.gain ?? 0) / 20);
      const rise = Math.round((part.rise ?? 0) * rate);
      const fade = Math.round((part.fade ?? 0) * rate);
      for (let i = 0; i < x.length; i++) mix[from + i]! += x[i]! * gain * Math.min(1, rise ? (i + 1) / rise : 1, fade ? (x.length - i) / fade : 1);
    }
    let peak = 0;
    for (const v of mix) peak = Math.max(peak, Math.abs(v));
    const fit = 10 ** (-1 / 20) / peak;
    for (let i = 0; i < mix.length; i++) mix[i]! *= fit;
    const model = parts.every((p) => p.voice) ? "foley" : "layer";
    const out = join(to ?? join(work, slot), `${model}-${name}.wav`);
    const bytes = writeWav(mix, rate);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, bytes);
    const recipe = {
      model, model_name: "tools/sound/layer.ts: foley voices (tools/pack/foley.ts) and spans of other candidates, summed",
      licence: "the repository's own; a model's part keeps its model's licence", slot, prompt_id: name,
      prompt: parts.map((p) => (p.voice ? `voice ${p.voice}` : p.take)).join(" + "),
      parts: read.map((r) => ({ ...r.part, ...r.made })), gain_db: Math.round(200 * Math.log10(fit)) / 10,
      date: new Date().toLocaleDateString("sv"), file: `${model}-${name}.wav`, writer: "tools/pack/sound.ts writeWav: 16-bit PCM, mono", sha256: sha(bytes),
    };
    writeFileSync(out.replace(/\.wav$/, ".json"), JSON.stringify(recipe, null, 2) + "\n");
    console.log(`${slot}/${model}-${name}  ${(mix.length / rate).toFixed(2)} s at ${rate} Hz`);
  }
}
