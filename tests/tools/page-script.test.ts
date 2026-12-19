// The shape the page's script is held to (tools/page-script.ts, D1106): the first frame waits for main.js and page.js
// alone, and every late file takes what it shares with them from page.js's exports. The check's "script" step builds the
// script and asks these questions of it; here they are asked of small folders made to pass and to fail.

import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPageScript, pageScriptProblems, preloaded } from "../../tools/page-script.ts";

/** A folder of the given files, each page.js given a map that names its sources. */
function folder(files: Record<string, string>, pageSources = ["../core/app.ts"]): string {
  const dir = mkdtempSync(join(tmpdir(), "snark-page-script-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  writeFileSync(join(dir, "page.js.map"), JSON.stringify({ version: 3, sources: pageSources, mappings: "" }));
  return dir;
}

// A fetch of a late file, spelt apart so that the check's rule on imports reads these scripts as text, not as this file's.
const LATE = "imp" + "ort";
const MAIN = `import{$a as x,$b as y}from"./page.js";import{$c as z}from"./page.js";x(y,z);${LATE}("./late.js");`;
const PAGE = `var a=1;function b(){return ${LATE}("./other.js")}let c=\`import{q}from"./nowhere.js"\`;export{a as $a,b as $b,c as $c};`;

test("two late files take the same state directly from the page", async () => {
  const root = mkdtempSync(join(tmpdir(), "snark-alias-"));
  try {
    const src = join(root, "client/shell"), dist = join(root, "dist");
    mkdirSync(src, { recursive: true });
    writeFileSync(join(src, "state.ts"), "export const state = { value: 0 };");
    const take = 'import { state } from "./state.ts";';
    writeFileSync(join(src, "main.ts"), `${take} state.value++; ${LATE}("./one.ts"); ${LATE}("./two.ts");`);
    for (const name of ["one", "two"]) writeFileSync(join(src, `${name}.ts`), `${take} export const shared = state;`);
    await buildPageScript(dist, {}, root, []);
    expect(pageScriptProblems(dist, [])).toEqual([]);
    for (const file of ["one.js", "two.js"]) expect(preloaded(dist, file)).toEqual(["page.js"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a chunk keeps its name only while it keeps its bytes", async () => {
  const root = mkdtempSync(join(tmpdir(), "snark-chunk-"));
  try {
    const src = join(root, "client/shell");
    mkdirSync(src, { recursive: true });
    const write = (state: string, both: string): void => {
      writeFileSync(join(src, "state.ts"), state);
      writeFileSync(join(src, "main.ts"), `import { state } from "./state.ts"; state.value++; ${LATE}("./one.ts"); ${LATE}("./two.ts");`);
      writeFileSync(join(src, "both.ts"), `import { state } from "./state.ts"; export const both = () => state.value + ${both} + __MARK__;`);
      for (const name of ["one", "two"]) writeFileSync(join(src, `${name}.ts`), `import { both } from "./both.ts"; export const ${name} = both;`);
    };
    const STATE = "export const state = { value: 0 };";
    const chunks = async (dist: string, mark = "7"): Promise<Map<string, string>> => {
      await buildPageScript(join(root, dist), { __MARK__: mark }, root, []);
      return new Map(readdirSync(join(root, dist)).filter((n) => /^chunk-.*\.js$/.test(n)).map((n) => [n, readFileSync(join(root, dist, n), "utf8")]));
    };
    write(STATE, "1");
    const first = await chunks("a"), again = await chunks("b");
    // A value the build gives it changed, then its own code, then the short name it takes from page.js.
    const defined = await chunks("e", "8");
    write(STATE, "2");
    const edited = await chunks("c");
    write(`export const before = 1; ${STATE}`, "1");
    const renamed = await chunks("d");
    expect(first.size).toBeGreaterThan(0);
    expect([...again]).toEqual([...first]);
    for (const other of [defined, edited, renamed]) {
      expect([...other.values()].some((text) => ![...first.values()].includes(text))).toBe(true);
      for (const [name, text] of other) if (first.has(name)) expect(first.get(name)).toBe(text);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a script as the build writes it passes", () => {
  const dir = folder({ "main.js": MAIN, "page.js": PAGE, "late.js": 'import{$a as q}from"./page.js";import{w}from"./chunk-x.js";q(w);', "chunk-x.js": "export const w=2;" });
  try {
    expect(preloaded(dir)).toEqual(["page.js"]);
    expect(pageScriptProblems(dir)).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a split first frame, a page.js that imports or holds the entry, and a name page.js does not export each fail", () => {
  const dir = folder({ "main.js": `import{s}from"./chunk-s.js";${MAIN}`, "chunk-s.js": "export const s=1;", "page.js": `import{s}from"./chunk-s.js";${PAGE}`, "late.js": 'import{$d as q}from"./page.js";q();' }, ["../client/core/app.ts", "../client/shell/main.ts"]);
  try {
    const problems = pageScriptProblems(dir);
    expect(problems).toContain("the first frame waits for main.js and chunk-s.js, page.js, not main.js and page.js alone");
    expect(problems).toContain("page.js imports another file before it runs");
    expect(problems.some((p) => p.includes("shell's entry"))).toBe(true);
    expect(problems).toContain("late.js takes $d from page.js, which does not export it");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a guest that copies one of page.js's modules fails, one that takes them passes", () => {
  const guest = 'import{$a as q}from"./page.js";import"./late.js";q();';
  const dir = folder({ "main.js": MAIN, "page.js": PAGE, "late.js": 'import{$a as q}from"./page.js";q();', "flight.js": guest, "flight-worker.js": guest });
  const map = (sources: string[]): string => JSON.stringify({ version: 3, sources, mappings: "" });
  try {
    writeFileSync(join(dir, "flight.js.map"), map(["page:/x/core/app.ts?a", "../core/title-shore.ts"]));
    writeFileSync(join(dir, "flight-worker.js.map"), map(["../core/app.ts", "../core/title-shore.ts"]));
    expect(pageScriptProblems(dir, ["client/entry/flight.ts"])).toEqual([]);
    expect(pageScriptProblems(dir)).toEqual(["flight-worker.js holds 1 of page.js's modules, ../core/app.ts the first"]);
    writeFileSync(join(dir, "flight-worker.js.map"), map(["page:/x/core/app.ts?a", "../entry/flight-scene.ts"]));
    expect(pageScriptProblems(dir)).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
