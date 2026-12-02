import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";

const selector = resolve(import.meta.dir, "../../tools/learn/py/city_select.py");
const hash = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

function actor(decisions: number, quality: number, mean = 0, lineage = "a") {
  return { layout: "suit-city-player", hash: 1, sizes: [2, 1], mean: [mean, 0], scale: [1, 1],
    weights: [[decisions, decisions * 2]], biases: [[decisions / 2]],
    about: { decisions, quality, lineage, source: "baseline", development: Array(12).fill({}) } };
}

// The double checks that every network is already frozen when the first review starts.
const judge = `#!/usr/bin/env python3
import hashlib,json,os,sys
from pathlib import Path
a=sys.argv
assert a[a.index("--set")+1]=="dev" and "confirm" not in a
where=Path(os.environ["SELECTION"])
manifest=json.loads((where/"manifest.json").read_text())
for sha in manifest["sources"]:
    assert hashlib.sha256((where/"actors"/(sha+".json")).read_bytes()).hexdigest()==sha
model=Path(a[a.index("--new")+1]).read_bytes()
sha=hashlib.sha256(model).hexdigest()
about=json.loads(model)["about"]
d=about["decisions"]; spec=about.get("selectorTest",{})
mode="relay" if "--relay-dev" in a else "extended" if "--extended-dev" in a else "district" if "--district" in a else "courses"
with (where/"calls").open("a") as f: f.write(mode+" "+sha+"\\n")
Path(manifest["config"]["run"],"latest.json").write_text("source moved")
def row(n,clean,old):
    return {"attempts":n,"candidate":{"clean":clean},"previous":{"clean":old},
      "paired":{"sharedClean":{"candidateMedianSeconds":1,"previousMedianSeconds":2}}}
b={"cohort":"dev","benchmark":"procedural" if mode=="courses" else "district transfer",
   "extendedDev":mode=="extended","candidate":{"sha256":sha},"previous":{"sha256":manifest["baseline"]}}
if mode=="relay":
    assert "--district" in a
    def result(clean,legs):
        return {"attempts":256,"legsOffered":1024,"clean":clean,"legsCompleted":legs}
    b.update(benchmark="district relay",casesPerFamily=256,families={"district-relay":{}},slices={"las-vegas-86-102":{}},
      seeds={"district-relay":{"first":55000001,"last":55000256,"count":256,"stride":1}},
      overall={"previous":result(20,500),"candidate":result(spec["clean"],spec["legs"])})
elif mode=="courses":
    b.update(original=row(100,98 if d==90 else 99,100),city=row(100,100 if d==90 else 90,70),families={"straight":row(100,90,85)})
elif mode=="extended":
    b["seeds"]={};b["families"]={}
    for i,name in enumerate(["district-air","district-roof","district-street"]):
        first=54000001+i*10000
        b["seeds"][name]={"first":first,"last":first+767,"count":768,"stride":1}
        b["families"][name]=row(768,600+i-(spec.get("deficit",0) if i==0 else 0),300)
else:
    b["families"]={"air":row(80,60,50),"roof":row(20,20,19),"street":row(50,40,20)}
Path(a[a.index("--out")+1],"scorecard.json").write_text(json.dumps(b))
`;

function files() {
  const dir = mkdtempSync(join(tmpdir(), "city-select-")), run = join(dir, "train"), out = join(dir, "selection");
  mkdirSync(run);
  writeFileSync(join(dir, "bun"), judge);
  chmodSync(join(dir, "bun"), 0o755);
  const runCommand = (args: string[]) => Bun.spawnSync(["python3", "-I", selector, "--run", run, "--out", out, ...args], {
    env: { ...process.env, PATH: dir + ":" + process.env.PATH, SELECTION: out },
  });
  return { dir, run, out, runCommand };
}

const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));

test("selection freezes live aliases and ranks adjacent averages and literal actors", () => {
  const { dir, run, out, runCommand } = files();
  try {
    const scores = [.1, .6, .9, 1, .3, .2];
    for (let i = 1; i <= scores.length; i++) writeFileSync(join(run, "sample-" + i + ".json"), JSON.stringify(actor(i, scores[i - 1]!)));
    const best = readFileSync(join(run, "sample-4.json")), latest = readFileSync(join(run, "sample-6.json"));
    writeFileSync(join(run, "best-district.json"), best);
    writeFileSync(join(run, "latest.json"), latest);
    const student = join(dir, "student.json.gz");
    const studentBytes = JSON.stringify({ ...actor(90, 1), about: { decisions: 90 } });
    writeFileSync(student, gzipSync(studentBytes));
    const args = ["--count", "2", "--averages", "3", "5", "--candidate", student, "--qualify", "2", "--jobs", "2"];
    const first = runCommand(args);
    expect(first.stderr.toString()).toBe("");
    expect(first.exitCode).toBe(0);
    const m = read(join(out, "manifest.json")), ranking = read(join(out, "ranked.json"));
    expect(m.candidates.map((c: { kind: string }) => c.kind)).toEqual(["snapshot", "snapshot", "literal", "average", "average"]);
    expect(m.candidates.slice(0, 2).map((c: { sha256: string }) => c.sha256)).toEqual([hash(best), hash(latest)]);
    expect(m.candidates[2].sha256).toBe(hash(studentBytes));
    expect(readFileSync(join(out, m.candidates[2].model), "utf8")).toBe(studentBytes);
    const average = m.candidates[3];
    expect(average.parents.map((sha: string) => m.sources[sha].decisions)).toEqual([2, 3, 4]);
    const averaged = read(join(out, average.model));
    expect(averaged.weights).toEqual([[3, 6]]);
    expect(averaged.biases).toEqual([[1.5]]);
    expect(averaged.about.parents).toEqual(average.parents);
    expect(m.candidates[4].parents.map((sha: string) => m.sources[sha].decisions)).toEqual([2, 3, 4, 5, 6]);
    expect(ranking.at(-1).eligible).toBe(false);
    expect(ranking.at(-1).decisions).toBe(90);
    expect(ranking[0].eligible).toBe(true);
    expect(ranking[0].pace).toBe(.5);
    expect(ranking[0].merit).toBeCloseTo(.44 * .85 + .4 * .9 + .16 * .99 + .02 * .5, 12);
    const finalists = read(join(out, "qualified.json"));
    expect(finalists).toHaveLength(2);
    expect(finalists[0].extendedClean).toBe(1803);
    expect(finalists[0].extendedAttempts).toBe(2304);
    expect(finalists[0].pace).toBe(ranking[0].pace);
    expect(finalists[0].merit).toBeCloseTo(ranking[0].merit + .44 * (1803 / 2304 - .85), 12);
    expect(readFileSync(join(run, "latest.json"), "utf8")).toBe("source moved");
    const calls = readFileSync(join(out, "calls"), "utf8").trim();
    expect(calls.split("\n")).toHaveLength(12);
    expect(runCommand(args).exitCode).toBe(0);
    expect(readFileSync(join(out, "calls"), "utf8").trim()).toBe(calls);
    const cached = join(out, "reviews", average.sha256, "courses", "scorecard.json");
    writeFileSync(cached, JSON.stringify({ ...read(cached), cohort: "confirm" }));
    expect(runCommand(args).stderr.toString()).toContain("unmatched development scorecard");
    expect(runCommand([...args, "--set", "confirm"]).exitCode).not.toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("averaging requires consecutive snapshots with matching inputs and lineage", () => {
  const { dir, run, out, runCommand } = files();
  try {
    for (const [i, mean, ancestry] of [[1, 0, "old"], [2, 0, "new"], [3, 2, "new"], [4, 0, "old"]] as const) {
      writeFileSync(join(run, "sample-" + i + ".json"), JSON.stringify(actor(i, .9, mean, ancestry)));
    }
    const wider = { ...actor(5, .8, 0, "old"), sizes: [2, 2, 1], weights: [[1, 2, 3, 4], [1, 2]], biases: [[0, 0], [0]] };
    writeFileSync(join(run, "sample-5.json"), JSON.stringify(wider));
    const excluded = actor(6, .8, 0, "old");
    excluded.about.development.pop();
    writeFileSync(join(run, "sample-6.json"), JSON.stringify(excluded));
    writeFileSync(join(run, "sample-7.json"), JSON.stringify({ ...wider, about: actor(7, .8, 0, "old").about }));
    const result = runCommand(["--count", "1", "--averages", "2"]);
    expect(result.stderr.toString()).toBe("");
    expect(result.exitCode).toBe(0);
    const manifest = read(join(out, "manifest.json"));
    expect(manifest.unavailableAverageWidths).toEqual([2]);
    expect(manifest.candidates).toHaveLength(1);
    writeFileSync(join(out, manifest.candidates[0].model), "{}");
    expect(runCommand(["--count", "1", "--averages", "2"]).stderr.toString()).toContain("frozen actor changed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("relay tiebreak uses near finalists and eight extra clean routes", () => {
  const { dir, run, out, runCommand } = files();
  try {
    const configs = [
      [1, 0, 120, 700], [2, 4, 127, 800], [3, 7, 128, 800], [4, 14, 128, 830],
      [5, 18, 128, 830], [6, 24, 129, 820], [7, 60, 200, 950], [90, 0, 225, 1000],
    ];
    const args = ["--count", "0", "--averages", "--relay-tiebreak", "--jobs", "3"];
    const shas = new Map<number, string>();
    for (const [d, deficit, clean, legs] of configs) {
      const file = join(run, d + ".json"), base = actor(d!, 1);
      const data = JSON.stringify({ ...base, about: { ...base.about, selectorTest: { deficit, clean, legs } } });
      writeFileSync(file, data);
      shas.set(d!, hash(data));
      args.push("--candidate", file);
    }
    expect(runCommand(args).stderr.toString()).toContain("--relay-tiebreak requires --qualify");
    args.push("--qualify", "8");
    const first = runCommand(args);
    expect(first.stderr.toString()).toBe("");
    expect(first.exitCode).toBe(0);
    const choose = () => read(join(out, "chosen.json"));
    const primary = readFileSync(join(out, "qualified.json"), "utf8");
    expect(JSON.parse(primary)[0].sha256).toBe(shas.get(1));
    const chosen = choose();
    expect(chosen.primaryLeaderSha256).toBe(shas.get(1));
    expect(chosen.sha256).toBe(shas.get(6));
    expect(hash(readFileSync(chosen.model))).toBe(chosen.sha256);
    expect(chosen.replacedPrimaryLeader).toBe(true);
    expect(chosen.scored.map((r: { sha256: string }) => r.sha256)).toEqual([1,2,3,4,5,6].map(i => shas.get(i)));
    expect(chosen.scored[5].additionalCleanRoutes).toBe(9);
    expect(chosen.scored[5].additionalCompletedLegs).toBe(120);
    expect(chosen.qualifiedCount).toBe(7);
    const cardFile = (d: number) => join(out, "reviews", shas.get(d)!, "relay", "scorecard.json");
    const lower = (d: number) => {
      const card = read(cardFile(d));
      card.overall.candidate.clean = 127;
      writeFileSync(cardFile(d), JSON.stringify(card));
    };
    lower(6);
    expect(runCommand(args).exitCode).toBe(0);
    expect(choose().sha256).toBe(shas.get(4));
    for (const d of [3, 4, 5]) lower(d);
    expect(runCommand(args).exitCode).toBe(0);
    expect(choose().sha256).toBe(shas.get(1));
    expect(choose().replacedPrimaryLeader).toBe(false);
    expect(readFileSync(join(out, "qualified.json"), "utf8")).toBe(primary);
    const file = cardFile(2), good = read(file);
    for (const bad of [
      { ...good, cohort: "confirm" }, { ...good, benchmark: "district transfer" },
      { ...good, candidate: good.previous }, { ...good, previous: good.candidate },
    ]) {
      writeFileSync(file, JSON.stringify(bad));
      expect(runCommand(args).stderr.toString()).toContain("unmatched development scorecard");
    }
    writeFileSync(file, JSON.stringify({ ...good, casesPerFamily: 128 }));
    expect(runCommand(args).stderr.toString()).toContain("unexpected Las Vegas relay");
    good.overall.candidate.clean = 256;
    writeFileSync(file, JSON.stringify(good));
    expect(runCommand(args).stderr.toString()).toContain("invalid relay development counts");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
