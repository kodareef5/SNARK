// Reads a CPU profile taken from the built client (minified, one line a file) and says where the time went in the
// source's own names: each function by its file and line, through the build's source maps.

import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

export interface CpuProfile {
  nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number; columnNumber: number }; children?: number[] }[];
  samples: number[];
  timeDeltas: number[];
  startTime: number;
}

const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** One generated line's mappings: generated column, source index, source line, each a run by segment. */
interface Line { cols: number[]; sources: number[]; lines: number[] }

/** A source map's mappings, a generated line at a time. Names are left out. */
function decode(mappings: string): Line[] {
  const out: Line[] = [];
  let source = 0, line = 0;
  for (const text of mappings.split(";")) {
    const row: Line = { cols: [], sources: [], lines: [] };
    let col = 0, at = 0;
    const next = (): number => {
      let value = 0, shift = 0, digit = 0;
      do {
        digit = DIGITS.indexOf(text[at++]!);
        value += (digit & 31) << shift;
        shift += 5;
      } while (digit & 32);
      return value & 1 ? -(value >> 1) : value >> 1;
    };
    while (at < text.length) {
      col += next();
      let fields = 1;
      if (at < text.length && text[at] !== ",") {
        source += next();
        line += next();
        next();
        fields = 4;
        if (at < text.length && text[at] !== ",") next();
      }
      if (fields === 4) {
        row.cols.push(col);
        row.sources.push(source);
        row.lines.push(line);
      }
      if (text[at] === ",") at++;
    }
    out.push(row);
  }
  return out;
}

/** Names profile nodes by source file and line, reading `<dist>/<script>.map`; a script with no map keeps its own name. */
export class SourceNames {
  private readonly maps = new Map<string, { lines: Line[]; sources: string[]; root: string } | null>();
  private readonly texts = new Map<string, string[] | null>();
  private readonly dist: string;

  constructor(dist: string) {
    this.dist = dist;
  }

  name(frame: CpuProfile["nodes"][number]["callFrame"]): string {
    if (!frame.url) return frame.functionName || "(program)";
    const script = basename(new URL(frame.url).pathname);
    let map = this.maps.get(script);
    if (map === undefined) {
      const file = join(this.dist, `${script}.map`);
      const json = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { mappings: string; sources: string[] }) : null;
      map = json ? { lines: decode(json.mappings), sources: json.sources, root: this.dist } : null;
      this.maps.set(script, map);
    }
    const row = map?.lines[frame.lineNumber];
    if (!map || !row || row.cols.length === 0) return `${frame.functionName || "(anonymous)"} ${script}`;
    // The last mapping at or before the function's column.
    let lo = 0, hi = row.cols.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (row.cols[mid]! <= frame.columnNumber) lo = mid;
      else hi = mid - 1;
    }
    // The build names a source "page:/whole/path/file.ts?what,it,exports": the file's path is between.
    const source = (map.sources[row.sources[lo]!] ?? "?").replace(/^[a-z]+:(?=\/)/, "").replace(/\?.*$/, ""), line = row.lines[lo]!;
    const path = resolve(map.root, source);
    let text = this.texts.get(path);
    if (text === undefined) this.texts.set(path, (text = existsSync(path) ? readFileSync(path, "utf8").split("\n") : null));
    const said = text?.[line]?.trim().replace(/\s+/g, " ").slice(0, 70) ?? "";
    return `${source.replace(/^.*\/(?=(client|shared|content|modules)\/)/, "").replace(/^(\.\.\/)+/, "")}:${line + 1}  ${said}`;
  }
}

/**
 * The profile's self time by function, most first: over the whole of it, and for each stretch of `busyMs` or more with
 * no idle sample in it (a long frame or task). `top` rows each.
 */
export function summarize(profile: CpuProfile, names: SourceNames, busyMs = 30, top = 6): { whole: [string, number][]; stretches: { at: number; ms: number; top: [string, number][] }[]; busy: number; total: number } {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const label = new Map<number, string>();
  const nameOf = (id: number): string => label.get(id) ?? (label.set(id, names.name(byId.get(id)!.callFrame)), label.get(id)!);
  const idle = (id: number): boolean => ["(idle)", "(program)"].includes(byId.get(id)!.callFrame.functionName);
  const whole = new Map<string, number>(), stretches: { at: number; ms: number; top: [string, number][] }[] = [];
  let at = 0, total = 0, busy = 0, from = -1, run = new Map<string, number>();
  const close = (end: number): void => {
    if (from >= 0 && end - from >= busyMs * 1000) stretches.push({ at: from / 1000, ms: (end - from) / 1000, top: [...run].sort((a, b) => b[1] - a[1]).slice(0, top).map(([k, v]) => [k, v / 1000]) });
    from = -1;
    run = new Map();
  };
  for (let i = 0; i < profile.samples.length; i++) {
    const id = profile.samples[i]!, dt = profile.timeDeltas[i + 1] ?? 0;
    total += dt;
    if (idle(id)) close(at);
    else {
      if (from < 0) from = at;
      const name = nameOf(id);
      whole.set(name, (whole.get(name) ?? 0) + dt);
      run.set(name, (run.get(name) ?? 0) + dt);
      busy += dt;
    }
    at += dt;
  }
  close(at);
  return { whole: [...whole].sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v / 1000] as [string, number]), stretches, busy: busy / 1000, total: total / 1000 };
}
