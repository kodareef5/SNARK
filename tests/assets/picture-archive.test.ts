// The host release pins only the picture records used by this build's desktop textures.
import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { copyFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

const digest = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const picturePath = (key: string) => `.cache/textures/pictures/${key.slice(0, 2)}/${key}`;
const [paint, water, stone, miss, old] = ["paint", "water", "stone", "quality miss", "old"].map(digest) as [string, string, string, string, string];
const art = { release: "art", id: "12345678abcdef01", files: [{ name: "paint", file: "paint.tar.zst", sha256: digest("source"), bytes: 10 }] };
const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function write(path: string, bytes: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
}

function fixture(reverse = false) {
  const dir = mkdtempSync(join(tmpdir(), "snark-cooked-release-"));
  temporary.push(dir);
  const root = join(dir, "inputs"), checkout = join(dir, "checkout"), output = join(dir, "release");
  const script = join(checkout, "tools/release/pack.py"), manifest = join(checkout, "distribution/release.json");
  mkdirSync(dirname(script), { recursive: true });
  copyFileSync(join(import.meta.dir, "../../tools/release/pack.py"), script);
  write(manifest, JSON.stringify({ repository: "fixture/game", art }));
  write(join(root, "assets/.art-installed"), art.id + "\n");
  const order = <T>(entries: T[]) => reverse ? entries.reverse() : entries;
  const records = new Map<string, Buffer>();
  for (const [key, text] of order<[string, string]>([[paint, "paint AVIF"], [water, "water AVIF"], [stone, "stone AVIF"], [miss, ""], [old, "unused AVIF"]])) {
    const record = Buffer.concat([Buffer.from(digest(text), "hex"), Buffer.from(text)]);
    const path = join(root, picturePath(key));
    write(path, record);
    utimesSync(path, reverse ? 10000 : 20, reverse ? 10000 : 20);
    records.set(key, record);
  }
  const builds = new Map<string, string>();
  for (const [bundle, active, keys] of order<[string, boolean, string[]]>([
    ["core", true, [paint, miss]], ["core", false, [old]],
    ["cruise", true, [water, paint]], ["koru", true, [stone, miss]],
  ])) {
    if (bundle !== "core") mkdirSync(join(root, "assets/source/landmarks", bundle), { recursive: true });
    const dist = join(root, "client/dist/assets", bundle === "core" ? "" : "landmarks");
    const built = join(root, ".cache/textures/built", bundle + "." + digest(bundle + active));
    const files = ["bc", "astc", "rgba"].map(format => {
      const bytes = Buffer.from([bundle, format, active].join("/"));
      const name = `${bundle}.tex.${format}.${digest(bytes).slice(0, 16)}.sntx`;
      write(join(built, name), bytes);
      if (active) {
        mkdirSync(dist, { recursive: true });
        linkSync(join(built, name), join(dist, name));
      }
      return { name, format, bytes: bytes.length };
    });
    write(join(built, "built.json"), JSON.stringify({ files, pictureKeys: keys }));
    if (active) {
      builds.set(bundle, join(built, "built.json"));
      write(join(dist, bundle === "core" ? "manifest.json" : bundle + ".json"), JSON.stringify({ files: files.map(f => ({ ...f, role: "tex" })) }));
    }
  }
  const pack = () => Bun.spawnSync(["python3", script, "pictures", output, "--root", root]);
  return { root, output, manifest, builds, records, pack };
}

function result(f: ReturnType<typeof fixture>) {
  const run = f.pack();
  if (run.exitCode !== 0) throw new Error(run.stderr.toString() + run.stdout.toString());
  const pin = JSON.parse(readFileSync(f.manifest, "utf8"));
  expect(pin.art).toEqual(art);
  expect(pin.pictures.files).toHaveLength(1);
  const item = pin.pictures.files[0];
  const archive = readFileSync(join(f.output, item.file));
  expect(item.sha256).toBe(digest(archive));
  expect(item.bytes).toBe(archive.length);
  expect(item.file).toBe(`cooked-pictures.${item.sha256.slice(0, 12)}.tar.zst`);
  return { file: join(f.output, item.file), hash: item.sha256 as string };
}

test("the cooked archive holds the union of current pictures and quality misses", () => {
  const f = fixture(), { file, hash } = result(f);
  const raw = Bun.spawnSync(["zstd", "-q", "-dc", file]);
  expect(raw.exitCode).toBe(0);
  const members = Bun.spawnSync(["tar", "-tf", "-"], { stdin: raw.stdout });
  expect(members.exitCode).toBe(0);
  const paths = [paint, water, stone, miss].map(picturePath).sort();
  expect(members.stdout.toString().trim().split("\n").sort()).toEqual(paths);
  for (const key of [paint, water, stone, miss]) {
    const entry = Bun.spawnSync(["tar", "-xOf", "-", picturePath(key)], { stdin: raw.stdout });
    expect(entry.exitCode).toBe(0);
    expect(entry.stdout).toEqual(f.records.get(key)!);
  }
  expect(result(fixture(true)).hash).toBe(hash);
});

test("a missing, corrupt or uncooked picture keeps the previous release pin", () => {
  const f = fixture();
  result(f);
  const before = readFileSync(f.manifest);
  const fails = () => {
    expect(f.pack().exitCode).not.toBe(0);
    expect(readFileSync(f.manifest)).toEqual(before);
  };
  const path = join(f.root, picturePath(paint));
  write(path, Buffer.concat([f.records.get(paint)!, Buffer.from("corrupted")]));
  fails();
  rmSync(path);
  fails();
  write(path, f.records.get(paint)!);
  const built = f.builds.get("koru")!;
  const row = JSON.parse(readFileSync(built, "utf8"));
  row.missingPictureKeys = [stone];
  write(built, JSON.stringify(row));
  fails();
});

test("hard links identify the active inventory when other builds match its files", () => {
  const f = fixture(), { hash } = result(f);
  const original = f.builds.get("core")!;
  const other = join(dirname(dirname(original)), "core." + digest("same texture files"));
  const row = JSON.parse(readFileSync(original, "utf8"));
  write(join(other, basename(original)), JSON.stringify({ ...row, pictureKeys: [old] }));
  for (const { name } of row.files) copyFileSync(join(dirname(original), name), join(other, name));
  expect(result(f).hash).toBe(hash);

  const before = readFileSync(f.manifest);
  const first = row.files[0].name;
  const distFile = join(f.root, "client/dist/assets", first);
  rmSync(distFile);
  copyFileSync(join(other, first), distFile);
  expect(f.pack().exitCode).not.toBe(0);
  expect(readFileSync(f.manifest)).toEqual(before);
  rmSync(other, { recursive: true });
  expect(result(f).hash).toBe(hash);
});
