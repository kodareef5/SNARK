import { afterAll, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// The installer itself (tools/release/media.py), run in checkouts made here that share one cache.
const can = Boolean(Bun.which("python3") && Bun.which("zstd") && Bun.which("tar"));
const top = mkdtempSync(join(tmpdir(), "snark-media-"));
afterAll(() => rmSync(top, { recursive: true, force: true }));
const cache = join(top, "cache");
const FILE = "assets/source/core/toy/toy.snpk";

const archiveMembers = new Map<string, string[]>();

interface Item {
  name: string;
  file: string;
  bytes: number;
  sha256: string;
}

/** A release archive of the named files. */
function archive(name: string, files: Record<string, string | Uint8Array>, keep = true): Item {
  const stage = mkdtempSync(join(top, "stage-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(stage, path)), { recursive: true });
    writeFileSync(join(stage, path), text);
  }
  const packed = join(stage, "packed.tar.zst");
  const members = Bun.spawnSync(["tar", "-cf", "-", "-C", stage, ...Object.keys(files)], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
  expect(members.exitCode).toBe(0);
  expect(Bun.spawnSync(["zstd", "-q", "-o", packed], { stdin: members.stdout }).exitCode).toBe(0);
  const bytes = readFileSync(packed);
  const sha256 = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
  archiveMembers.set(sha256, Object.keys(files));
  const item = { name, file: `${name}.${sha256.slice(0, 12)}.tar.zst`, bytes: bytes.length, sha256 };
  if (keep) {
    mkdirSync(join(cache, "downloads"), { recursive: true });
    renameSync(packed, join(cache, "downloads", item.file));
  }
  return item;
}

/** A checkout that pins `items`: the manifest and the installer, as a clone has them. */
function checkout(items: Item[], pictures?: Item): string {
  const root = mkdtempSync(join(top, "checkout-"));
  mkdirSync(join(root, "distribution"));
  mkdirSync(join(root, "tools/release"), { recursive: true });
  cpSync(join(import.meta.dir, "../../tools/release/media.py"), join(root, "tools/release/media.py"));
  pin(root, items, pictures);
  return root;
}

function pin(root: string, items: Item[], pictures?: Item): void {
  const paths = items.flatMap(item => archiveMembers.get(item.sha256) ?? []);
  writeFileSync(join(root, "distribution/source-files.txt"), paths.join("\n") + "\n");
  writeFileSync(join(root, "distribution/release.json"), JSON.stringify({ repository: "nobody/nothing", art: { release: "art", id: "an-id", files: items }, kits: { release: "map-kits", files: [] }, ...(pictures && { pictures: { files: [pictures] } }) }));
}

function media(root: string, ...args: string[]): { status: number; said: string } {
  const r = Bun.spawnSync(["python3", join(root, "tools/release/media.py"), ...args], { env: { ...process.env, SNARK_CACHE: cache }, stdout: "pipe", stderr: "pipe" });
  return { status: r.exitCode, said: r.stdout.toString() + r.stderr.toString() };
}

const stored = (item: Item, path = FILE): string => join(cache, "art", `${item.name}.${item.sha256.slice(0, 12)}`, path);

test.skipIf(!can)("checkouts link one unpacked copy of an archive, and a file renamed over a link changes that checkout alone", () => {
  const toy = archive("core-toy", { [FILE]: "the pack", "assets/source/core/toy/tex/hide.png": "a picture" });
  const one = checkout([toy]);
  const two = checkout([toy]);
  expect(media(one, "art", "--offline")).toEqual({ status: 0, said: expect.stringContaining("All art is installed.") });
  expect(media(two, "art", "--offline").status).toBe(0);
  for (const root of [one, two]) {
    expect(statSync(join(root, FILE)).ino).toBe(statSync(stored(toy)).ino);
    expect(JSON.parse(readFileSync(join(root, "assets/.art-archives.json"), "utf8"))).toEqual({ "core-toy": toy.sha256 });
    expect(media(root, "list").said).toContain("art: 1 archives, 0.00 GiB, 1 installed");
  }
  expect(statSync(stored(toy)).nlink).toBe(3);
  // Read-only, so a tool that opens one to write stops there instead of writing into every checkout.
  expect(statSync(join(one, FILE)).mode & 0o222).toBe(0);

  writeFileSync(join(one, FILE + ".tmp"), "rebuilt");
  renameSync(join(one, FILE + ".tmp"), join(one, FILE));
  expect(readFileSync(join(two, FILE), "utf8")).toBe("the pack");
  expect(readFileSync(stored(toy), "utf8")).toBe("the pack");
  // The rebuilt file is this checkout's own, and a second run leaves it alone.
  expect(media(one, "art").status).toBe(0);
  expect(readFileSync(join(one, FILE), "utf8")).toBe("rebuilt");

  expect(media(two, "art", "core-toy", "--copy").status).toBe(0);
  expect(statSync(join(two, FILE)).ino).not.toBe(statSync(stored(toy)).ino);
  expect(statSync(join(two, FILE)).mode & 0o200).toBe(0o200);
  expect(readFileSync(join(two, FILE), "utf8")).toBe("the pack");
});

test.skipIf(!can)("a file that was there before is replaced only with --force", () => {
  const toy = archive("core-held", { [FILE]: "the pack" });
  const root = checkout([toy]);
  mkdirSync(dirname(join(root, FILE)), { recursive: true });
  writeFileSync(join(root, FILE), "my own");
  const refused = media(root, "art", "--offline");
  expect(refused.status).not.toBe(0);
  expect(refused.said).toContain("Existing file differs");
  expect(readFileSync(join(root, FILE), "utf8")).toBe("my own");
  expect(media(root, "art", "--offline", "--force").status).toBe(0);
  expect(statSync(join(root, FILE)).ino).toBe(statSync(stored(toy)).ino);
});

test.skipIf(!can)("an old archive preserves art now shipped with the source", () => {
  const hide = "assets/source/core/toy/tex/hide.png";
  const toy = archive("core-bundled", { [FILE]: "old pack", [hide]: "a picture" });
  const root = checkout([toy]);
  writeFileSync(join(root, "distribution/source-files.txt"), hide + "\n");
  mkdirSync(dirname(join(root, FILE)), { recursive: true });
  writeFileSync(join(root, FILE), "bundled pack");
  expect(media(root, "art", "--offline").status).toBe(0);
  expect(readFileSync(join(root, FILE), "utf8")).toBe("bundled pack");
  expect(readFileSync(join(root, hide), "utf8")).toBe("a picture");

  writeFileSync(join(root, FILE), "edited pack");
  expect(media(root, "art", "--force").status).toBe(0);
  expect(readFileSync(join(root, FILE), "utf8")).toBe("edited pack");
});

test.skipIf(!can)("an offline run takes a newly pinned archive, but not over a file this checkout changed", () => {
  const old = archive("core-new", { [FILE]: "the pack" });
  const clean = checkout([old]);
  const edited = checkout([old]);
  for (const root of [clean, edited]) expect(media(root, "art", "--offline").status).toBe(0);
  writeFileSync(join(edited, FILE + ".tmp"), "rebuilt");
  renameSync(join(edited, FILE + ".tmp"), join(edited, FILE));

  const next = archive("core-new", { [FILE]: "the pack, painted again" });
  for (const root of [clean, edited]) pin(root, [next]);
  expect(media(clean, "art", "--offline").status).toBe(0);
  expect(readFileSync(join(clean, FILE), "utf8")).toBe("the pack, painted again");
  expect(statSync(join(clean, FILE)).ino).toBe(statSync(stored(next)).ino);
  expect(readFileSync(stored(old), "utf8")).toBe("the pack");

  expect(media(edited, "art", "--offline").said).toContain("Existing file differs");
  expect(readFileSync(join(edited, FILE), "utf8")).toBe("rebuilt");
  // Asked by hand it is the same: an edit is replaced only with --force.
  expect(media(edited, "art").said).toContain("Existing file differs");
  expect(readFileSync(join(edited, FILE), "utf8")).toBe("rebuilt");
  expect(media(edited, "art", "--force").status).toBe(0);
  expect(readFileSync(join(edited, FILE), "utf8")).toBe("the pack, painted again");
});

test.skipIf(!can)("a newer pin replaces an untouched writable copy, and keeps an edited one", () => {
  const old = archive("core-copy", { [FILE]: "the pack" });
  const untouched = checkout([old]);
  const edited = checkout([old]);
  for (const root of [untouched, edited]) expect(media(root, "art", "core-copy", "--copy").status).toBe(0);
  writeFileSync(join(edited, FILE), "my paint");

  const next = archive("core-copy", { [FILE]: "the pack, painted again" });
  for (const root of [untouched, edited]) pin(root, [next]);
  expect(media(untouched, "art").status).toBe(0);
  expect(readFileSync(join(untouched, FILE), "utf8")).toBe("the pack, painted again");

  const refused = media(edited, "art");
  expect(refused.status).not.toBe(0);
  expect(refused.said).toContain("Existing file differs");
  expect(readFileSync(join(edited, FILE), "utf8")).toBe("my paint");
});

test.skipIf(!can)("an offline run downloads nothing: it names the command that would", () => {
  const away = archive("core-away", { [FILE]: "the pack" }, false);
  const root = checkout([away]);
  const r = media(root, "art", "--offline");
  expect(r.status).not.toBe(0);
  expect(r.said.trim().split("\n").pop()).toBe("Art this commit pins is not on this machine yet. Run: bun run media art");
  expect(existsSync(join(root, "assets"))).toBe(false);
});

const pictureKey = (key: string): string => `.cache/textures/pictures/${key.slice(0, 2)}/${key}`;
const envelope = (data: string): Buffer => Buffer.concat([new Bun.CryptoHasher("sha256").update(data).digest(), Buffer.from(data)]);

test.skipIf(!can)("a local archive seeds and repairs cooked pictures across checkouts", () => {
  const positive = pictureKey("a".repeat(64)), negative = pictureKey("b".repeat(64));
  const paint = envelope("paint"), miss = envelope("");
  const item = archive("cooked-pictures", { [positive]: paint, [negative]: miss });
  const local = join(top, "my-pictures.tar.zst"), kept = join(cache, "downloads", item.file);
  renameSync(kept, local);
  const one = checkout([], item), two = checkout([], item);
  expect(media(one, "pictures").said).toContain("bun run media pictures --archive PATH");
  expect(media(one, "pictures", "--archive", local)).toEqual({ status: 0, said: expect.stringContaining("2 installed") });
  expect(statSync(kept).ino).not.toBe(statSync(local).ino);
  expect(media(one, "list").said).toContain(item.file);
  writeFileSync(local, "replaced by the owner");
  expect(media(two, "pictures", "--offline").status).toBe(0);
  const stable = statSync(join(one, negative)).ino;
  writeFileSync(join(one, positive), envelope("other valid pixels"));
  const spare = join(one, pictureKey("a".repeat(63) + "c"));
  writeFileSync(spare, "other work");
  expect(media(one, "pictures").said).toContain("1 installed");
  expect(media(one, "pictures").said).toContain("0 installed");
  expect(statSync(join(one, negative)).ino).toBe(stable);
  expect(readFileSync(spare, "utf8")).toBe("other work");
  for (const root of [one, two]) {
    expect(readFileSync(join(root, positive)).equals(paint)).toBe(true);
    expect(readFileSync(join(root, negative)).equals(miss)).toBe(true);
  }
});

test.skipIf(!can)("the installer verifies the pinned archive's full digest and size", () => {
  const item = archive("cooked-pictures", { [pictureKey("c".repeat(64))]: envelope("grain") });
  const wrong = item.sha256.endsWith("f") ? "0" : "f";
  const root = checkout([], { ...item, sha256: item.sha256.slice(0, -1) + wrong });
  const local = join(cache, "downloads", item.file);
  expect(media(root, "pictures", "--archive", local).said).toContain("Checksum mismatch");
  pin(root, [], { ...item, bytes: item.bytes + 1 });
  expect(media(root, "pictures").said).toContain("Checksum mismatch");
  expect(existsSync(join(root, ".cache"))).toBe(false);
});

test.skipIf(!can)("invalid keys or entry digests leave the existing picture cache intact", () => {
  const good = pictureKey("d".repeat(64));
  for (const [bad, data] of [
    [pictureKey("e".repeat(64)), Buffer.alloc(32)],
    [pictureKey("f".repeat(64)).replace("/ff/", "/01/"), envelope("wrong shard")],
    ["assets/unrelated", envelope("wrong folder")],
  ] as const) {
    const item = archive("cooked-pictures", { [good]: envelope("new"), [bad]: data });
    const root = checkout([], item);
    mkdirSync(dirname(join(root, good)), { recursive: true });
    writeFileSync(join(root, good), "old");
    expect(media(root, "pictures", "--offline").status).not.toBe(0);
    expect(readFileSync(join(root, good), "utf8")).toBe("old");
    expect(existsSync(join(root, bad))).toBe(false);
  }
});

/** The installer with no GitHub CLI on its path, downloading from `releases` in place of github.com. */
async function mediaOver(releases: string, root: string, ...args: string[]): Promise<{ status: number; said: string }> {
  const bin = join(top, "bin-without-gh");
  if (!existsSync(bin)) {
    mkdirSync(bin);
    for (const tool of ["python3", "zstd", "tar"]) symlinkSync(Bun.which(tool)!, join(bin, tool));
  }
  const r = Bun.spawn(["python3", join(root, "tools/release/media.py"), ...args], { env: { ...process.env, PATH: bin, SNARK_CACHE: cache, SNARK_RELEASES: releases }, stdout: "pipe", stderr: "pipe" });
  const said = (await new Response(r.stdout).text()) + (await new Response(r.stderr).text());
  return { status: await r.exited, said };
}

/** Release files served as github.com serves them, a Range asked for answered with the rest. */
function releases(files: Map<string, Uint8Array>, asked: string[]) {
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname;
      asked.push(`${path.split("/").pop()} ${req.headers.get("range") ?? "whole"}`);
      const body = files.get(path);
      if (!body) return new Response("not found", { status: 404 });
      const from = Number(/^bytes=(\d+)-$/.exec(req.headers.get("range") ?? "")?.[1] ?? 0);
      return new Response(body.slice(from), { status: from ? 206 : 200 });
    },
  });
}

/** Moves an archive out of the shared cache to be served at its release address. */
function serve(files: Map<string, Uint8Array>, item: Item): Uint8Array {
  const kept = join(cache, "downloads", item.file);
  const bytes = readFileSync(kept);
  rmSync(kept);
  files.set(`/nobody/nothing/releases/download/art/${item.file}`, bytes);
  return bytes;
}

test.skipIf(!can)("without GitHub CLI a public archive comes over HTTPS, resuming a part", async () => {
  const files = new Map<string, Uint8Array>(), asked: string[] = [];
  const server = releases(files, asked);
  try {
    const toy = archive("core-fetched", { [FILE]: "the pack ".repeat(4000) });
    const bytes = serve(files, toy);
    writeFileSync(join(cache, "downloads", `${toy.file}.part`), bytes.slice(0, 100));
    const root = checkout([toy]);
    expect(await mediaOver(server.url.origin, root, "art")).toEqual({ status: 0, said: expect.stringContaining("All art is installed.") });
    expect(asked).toEqual([`${toy.file} bytes=100-`]);
    expect(readFileSync(join(root, FILE), "utf8")).toBe("the pack ".repeat(4000));
    expect(existsSync(join(cache, "downloads", `${toy.file}.part`))).toBe(false);

    const bad = archive("core-spoiled", { [FILE]: "another pack" });
    serve(files, bad).fill(0, 0, 8);
    const spoiled = await mediaOver(server.url.origin, checkout([bad]), "art");
    expect(spoiled.status).not.toBe(0);
    expect(spoiled.said).toContain(`Checksum mismatch for ${bad.file}.`);
    // A spoiled download is not kept, so the next run starts it again whole.
    expect(existsSync(join(cache, "downloads", bad.file))).toBe(false);
    expect(existsSync(join(cache, "downloads", `${bad.file}.part`))).toBe(false);
  } finally {
    server.stop(true);
  }
});

test.skipIf(!can)("an archive pinned to a private repository asks for GitHub CLI", async () => {
  const files = new Map<string, Uint8Array>(), asked: string[] = [];
  const server = releases(files, asked);
  try {
    const held = archive("core-held-back", { [FILE]: "unpublished" });
    serve(files, held);
    const r = await mediaOver(server.url.origin, checkout([{ ...held, repository: "someone/private" } as Item]), "art");
    expect(r.status).not.toBe(0);
    expect(r.said.trim().split("\n").pop()).toBe(`${held.file} is in someone/private, which needs GitHub CLI signed in by someone it is shared with (gh auth login).`);
    expect(asked).toEqual([]);
  } finally {
    server.stop(true);
  }
});

test.skipIf(!can)("a public art pack lists a staged archive for upload with the same digest", () => {
  const root = checkout([]);
  const inputs = ["assets/source/core/toy/a/data.png", "assets/source/core/toy/b/data.png"];
  for (const path of inputs) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), path);
  }
  writeFileSync(join(root, "distribution/source-files.txt"), inputs.join("\n") + "\n");
  const script = join(root, "tools/release/pack.py");
  cpSync(join(import.meta.dir, "../../tools/release/pack.py"), script);
  const pack = (...args: string[]) => {
    const r = Bun.spawnSync(["python3", script, "art", join(root, "out"), ...args]);
    expect(r.exitCode).toBe(0);
    return r.stdout.toString();
  };
  const manifest = () => JSON.parse(readFileSync(join(root, "distribution/release.json"), "utf8")).art;
  pack("--private", "snark/staging");
  const before = manifest(), [a, b] = before.files;
  expect(a.repository).toBe("snark/staging");
  expect(pack("--only", a.name)).toContain(a.file);
  const publicA = { ...a };
  delete publicA.repository;
  expect(manifest()).toEqual({ ...before, files: [publicA, b] });
  expect(pack("--only", a.name)).not.toContain(a.file);
  pack("--private", "snark/staging");
  expect(manifest().files).toEqual([publicA, b]);
});
