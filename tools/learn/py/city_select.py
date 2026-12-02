"""Freeze city-player candidates and rank them on both development reviews.

python3 tools/learn/py/city_select.py --run var/flight/city-player/train --out var/flight/city-player/selection
Pass --candidate FILE for each additional actor, or --averages with no widths to score snapshots alone.
Use --qualify N to rank the best N eligible actors on a second Las Vegas development cohort.
Pass --relay-tiebreak with qualification to select among near-equal finalists on independent Las Vegas relays.
Each requested average uses the contiguous same-run sample window with the highest mean training quality.
Repeating the command resumes the captured pool. Results are in ranked.json, qualified.json and chosen.json.
"""
import argparse
from array import array
from concurrent.futures import ThreadPoolExecutor
import fcntl
import gzip
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[3]
BASELINE = ROOT / "server/flight-weights/suit-native.json"
REVIEW = ROOT / "tools/flight/city-player-review.ts"
GRADING = {"originalFloorBelowBaseline": .01, "district": .44, "city": .40,
           "foundation": .16, "pace": .02, "logPaceLimit": .5}


RELAY_RULE = {"cohort": "dev", "city": "Las Vegas", "routes": 256, "stopsPerRoute": 4,
              "inclusivePrimaryMeritWindow": .010, "minimumAdditionalCleanRoutes": 8,
              "challengerOrder": ["cleanRoutes", "completedLegs", "primaryMerit"],
              "onRemainingTie": "keep earlier qualified rank",
              "withoutQualifyingChallenger": "retain the primary leader"}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_checkpoint(path):
    """The trainer rewrites its live aliases in place. Capture one complete version."""
    for attempt in range(30):
        with path.open("rb") as stream:
            before = os.fstat(stream.fileno())
            data = stream.read()
            after = os.fstat(stream.fileno())
        if before.st_mtime_ns == after.st_mtime_ns and len(data) == before.st_size == after.st_size:
            try:
                if path.suffix == ".gz":
                    data = gzip.decompress(data)
                return data, json.loads(data)
            except (UnicodeDecodeError, json.JSONDecodeError):
                pass
        if attempt < 29:
            time.sleep(.1)
    raise ValueError(f"could not read a complete checkpoint from {path}")


def store_json(path, obj):
    fd, temp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "w") as stream:
            json.dump(obj, stream, indent=2, allow_nan=False)
            stream.write("\n")
        os.replace(temp, path)
    finally:
        Path(temp).unlink(missing_ok=True)


def shortlist(rows, preferred, count):
    rows = sorted(rows, key=lambda r: (r["decisions"], r["quality"], r["sha256"]))
    picked = []

    def offer(row):
        if row not in picked and len(picked) < count:
            picked.append(row)

    for row in preferred:
        offer(row)
    bins = max(1, count // 2)
    for i in range(bins):
        part = rows[i * len(rows) // bins:(i + 1) * len(rows) // bins]
        if part:
            offer(max(part, key=lambda r: r["quality"]))
    for row in sorted(rows, key=lambda r: -r["quality"]):
        offer(row)
    return picked


def average_windows(samples, widths):
    windows = []
    for width in widths:
        valid = []
        for i in range(len(samples) - width + 1):
            window = samples[i:i + width]
            if all(window) and window[0]["source"] and len({(r["signature"], r["source"]) for r in window}) == 1:
                valid.append(window)
        if valid:
            windows.append(max(valid, key=lambda w: (sum(r["quality"] for r in w), w[-1]["decisions"])))
    return windows


def freeze(config, out, work):
    run = Path(config["run"])
    setup = json.loads((run / "setup.json").read_text()) if (run / "setup.json").exists() else {}
    pool = work / "pool"
    stage = work / "selection"
    pool.mkdir()
    actors = stage / "actors"
    actors.mkdir(parents=True)
    records = {}
    by_path = {}
    samples = []
    automatic = []
    literal = []

    def capture(path, explicit):
        if explicit and path in by_path:
            if by_path[path] not in literal:
                literal.append(by_path[path])
            return
        data, net = read_checkpoint(path)
        if not isinstance(net, dict) or net.get("layout") != "suit-city-player":
            raise ValueError(f"{path} is not a city-player actor")
        about = net.get("about", {})
        if not explicit and len(about.get("development", [])) < 12:
            return
        sha = digest(data)
        if sha not in records:
            signature = [net["layout"], net["hash"], net["sizes"], list(map(float, net["mean"])), list(map(float, net["scale"]))]
            signature.append([about.get("run", setup.get("run")), about.get("seed", setup.get("seed")), about.get("lineage")])
            row = {"sha256": sha, "decisions": about.get("decisions"), "quality": about.get("quality"),
                   "source": about.get("source"), "signature": digest(json.dumps(signature).encode()), "paths": []}
            (pool / sha).write_bytes(data)
            records[sha] = row
        row = records[sha]
        if str(path) not in row["paths"]:
            row["paths"].append(str(path))
        by_path[path] = row
        if explicit:
            if row not in literal:
                literal.append(row)
            return
        if (not isinstance(row["decisions"], int) or not isinstance(row["quality"], (float, int))
                or not math.isfinite(row["quality"])):
            raise ValueError(f"missing training decision or quality in {path}")
        if row not in automatic:
            automatic.append(row)

    aliases = [run / "best-district.json", run / "latest.json"]
    numbered = sorted((int(p.stem[7:]), p) for p in run.glob("sample-*.json") if p.stem[7:].isdecimal())
    for decision, path in numbered:
        capture(path, False)
        row = by_path.get(path)
        if row and (row["decisions"] != decision or (setup.get("source") and row["source"] != setup["source"])):
            row = None
        samples.append(row)
    for path in aliases:
        if path.exists():
            capture(path, False)
    for path in config["candidates"]:
        capture(Path(path), True)
    if not automatic and not literal:
        raise ValueError("no geographic PPO snapshots or explicit city-player candidates")
    chosen = shortlist(automatic, [by_path[p] for p in aliases if p in by_path], config["count"])
    candidates = []
    sources = {}

    def keep(row):
        sha = row["sha256"]
        if sha not in sources:
            os.link(pool / sha, actors / f"{sha}.json")
            sources[sha] = {k: v for k, v in row.items() if k != "signature"}

    def add(row, kind, parents=()):
        keep(row)
        if not any(c["sha256"] == row["sha256"] for c in candidates):
            candidates.append({"kind": kind, "sha256": row["sha256"], "decisions": row["decisions"],
                               "parents": list(parents), "model": f'actors/{row["sha256"]}.json'})

    for row in chosen:
        add(row, "snapshot")
    for row in literal:
        add(row, "literal")
    for window in average_windows(samples, config["averages"]):
        for row in window:
            keep(row)
        nets = [json.loads((pool / r["sha256"]).read_bytes()) for r in window]
        model = nets[0].copy()
        sizes = model["sizes"]
        for name in ("weights", "biases"):
            model[name] = []
            for layer, (n, m) in enumerate(zip(sizes, sizes[1:])):
                vectors = [net[name][layer] for net in nets]
                if any(len(v) != (n * m if name == "weights" else m) for v in vectors):
                    raise ValueError("incompatible parameter lengths in averaging window")
                model[name].append(array("f", (math.fsum(v) / len(nets) for v in zip(*vectors))).tolist())
        parents = [r["sha256"] for r in window]
        model["about"] = {"method": "uniform average of adjacent PPO checkpoints", "parents": parents,
                          "source": window[0]["source"], "decisions": window[-1]["decisions"]}
        data = (json.dumps(model, separators=(",", ":"), allow_nan=False) + "\n").encode()
        sha = digest(data)
        (pool / sha).write_bytes(data)
        add({"sha256": sha, "decisions": window[-1]["decisions"], "paths": [], "source": window[0]["source"]},
            "average", parents)
    if not candidates:
        raise ValueError("no candidates selected")
    manifest = {"version": 1, "cohort": "dev", "config": config, "baseline": digest(BASELINE.read_bytes()),
                "trainingRun": setup.get("run", str(run)), "trainingSeed": setup.get("seed"),
                "grading": GRADING, "reviewPath": str(REVIEW.relative_to(ROOT)), "reviewSourceSha256": digest(REVIEW.read_bytes()),
                "snapshotPool": [{k: row[k] for k in ("sha256", "decisions", "quality", "paths")}
                                 for row in sorted(automatic, key=lambda r: r["decisions"])],
                "sources": sources, "candidates": candidates,
                "unavailableAverageWidths": [n for n in config["averages"] if not any(len(c["parents"]) == n for c in candidates)]}
    store_json(stage / "manifest.json", manifest)
    stage.rename(out)
    return manifest


def merit(original, city, district, pace):
    return GRADING["district"] * district + GRADING["city"] * city + GRADING["foundation"] * original + GRADING["pace"] * pace


def grade(courses, geography):
    def rate(row, who="candidate"):
        return row[who]["clean"] / row["attempts"]

    original = rate(courses["original"])
    previous = rate(courses["original"], "previous")
    city = rate(courses["city"])
    district = sum(map(rate, geography["families"].values())) / len(geography["families"])
    paces = []
    for row in [*courses["families"].values(), *geography["families"].values()]:
        shared = row["paired"]["sharedClean"]
        new, old = shared["candidateMedianSeconds"], shared["previousMedianSeconds"]
        if new and old:
            limit = GRADING["logPaceLimit"]
            paces.append(max(-limit, min(limit, math.log(old / new))))
    pace = sum(paces) / len(paces) if paces else 0.
    return {"eligible": original >= previous - GRADING["originalFloorBelowBaseline"], "previousFoundation": previous, "foundation": original,
            "city": city, "district": district, "pace": pace, "merit": merit(original, city, district, pace)}


def review(out, model, sha, mode, baseline):
    dest = out / "reviews" / sha / mode
    card = dest / "scorecard.json"
    if not card.exists():
        dest.mkdir(parents=True, exist_ok=True)
        cmd = ["bun", str(REVIEW), "--new", str(model), "--out", str(dest), "--set", "dev"]
        if mode != "courses":
            cmd.append("--district")
        if mode == "extended":
            cmd.append("--extended-dev")
        if mode == "relay":
            cmd.append("--relay-dev")
        with (dest / "review.log").open("w") as log:
            subprocess.run(cmd, cwd=ROOT, stdout=log, check=True)
    data = json.loads(card.read_bytes())
    benchmark = {"courses": "procedural", "district": "district transfer", "extended": "district transfer", "relay": "district relay"}[mode]
    if (data["cohort"], data["benchmark"], data.get("extendedDev", False),
        data["candidate"]["sha256"], data["previous"]["sha256"]) != ("dev", benchmark, mode == "extended", sha, baseline):
        raise ValueError(f"unmatched development scorecard {card}")
    return data


def score(out, candidate, baseline):
    sha = candidate["sha256"]
    model = out / candidate["model"]
    cards = [review(out, model, sha, mode, baseline) for mode in ("courses", "district")]
    row = {**candidate, "model": str(model), **grade(*cards)}
    print(json.dumps(row), flush=True)
    return row


def qualify(out, ranked, baseline):
    rank, regular = ranked
    card = review(out, Path(regular["model"]), regular["sha256"], "extended", baseline)
    counts = {}
    families = ("district-air", "district-roof", "district-street")
    if set(card["families"]) != set(families):
        raise ValueError("incomplete extended development families")
    for i, name in enumerate(families):
        first = 54000001 + i * 10000
        row = card["families"][name]
        expected = {"first": first, "last": first + 767, "count": 768, "stride": 1}
        if card["seeds"][name] != expected or row["attempts"] != 768:
            raise ValueError(f"unexpected extended development cohort for {name}")
        counts[name] = {"attempts": row["attempts"], "clean": row["candidate"]["clean"],
                        "previousClean": row["previous"]["clean"]}
    district = sum(v["clean"] / v["attempts"] for v in counts.values()) / len(counts)
    result = {**regular, "shortlistRank": rank, "shortlistMerit": regular["merit"], "shortlistDistrict": regular["district"],
              "district": district, "extendedAttempts": sum(v["attempts"] for v in counts.values()),
              "extendedClean": sum(v["clean"] for v in counts.values()), "extendedFamilies": counts,
              "merit": merit(regular["foundation"], regular["city"], district, regular["pace"])}
    print(json.dumps(result), flush=True)
    return result


def relay_score(out, finalist, baseline):
    sha = finalist["sha256"]
    card = review(out, Path(finalist["model"]), sha, "relay", baseline)
    family = "district-relay"
    routes, stops = RELAY_RULE["routes"], RELAY_RULE["stopsPerRoute"]
    seeds = {family: {"first": 55000001, "last": 55000256, "count": routes, "stride": 1}}
    if (card.get("seeds") != seeds or card.get("casesPerFamily") != routes
            or set(card.get("families", {})) != {family} or set(card.get("slices", {})) != {"las-vegas-86-102"}):
        raise ValueError("unexpected Las Vegas relay development cohort")

    def counts(who):
        result = card["overall"][who]
        clean, legs = result["clean"], result["legsCompleted"]
        if (result["attempts"] != routes or result["legsOffered"] != routes * stops
                or type(clean) is not int or type(legs) is not int or not 0 <= clean * stops <= legs <= routes * stops):
            raise ValueError(f"invalid relay development counts for {who}")
        return {"cleanRoutes": clean, "completedLegs": legs}

    return {"sha256": sha, "model": finalist["model"], "primaryMerit": finalist["merit"],
            **counts("candidate"), "previous": counts("previous"),
            "scorecard": str(out / "reviews" / sha / "relay" / "scorecard.json")}


def choose_relay(out, qualified, baseline, jobs):
    if not qualified:
        raise ValueError("relay tiebreak requires an eligible qualified actor")
    floor = qualified[0]["merit"] - RELAY_RULE["inclusivePrimaryMeritWindow"]
    near = [r for r in qualified if r["eligible"] and r["merit"] >= floor]
    with ThreadPoolExecutor(max_workers=jobs) as workers:
        scores = list(workers.map(lambda r: relay_score(out, r, baseline), near))
    leader = scores[0]
    for row in scores:
        if row["previous"] != leader["previous"]:
            raise ValueError("the original actor has different counts across relay development scorecards")
        row["additionalCleanRoutes"] = row["cleanRoutes"] - leader["cleanRoutes"]
        row["additionalCompletedLegs"] = row["completedLegs"] - leader["completedLegs"]
    superior = [row for row in scores if row["additionalCleanRoutes"] >= RELAY_RULE["minimumAdditionalCleanRoutes"]]
    winner = max(superior, key=lambda row: tuple(row[k] for k in RELAY_RULE["challengerOrder"]), default=leader)
    return {"sha256": winner["sha256"], "model": winner["model"], "primaryLeaderSha256": leader["sha256"],
            "previousSha256": baseline, "criterion": RELAY_RULE, "meritFloor": floor, "qualifiedCount": len(qualified),
            "scored": scores, "replacedPrimaryLeader": winner is not leader}


def rank_rows(rows):
    return sorted(rows, key=lambda r: (r["eligible"], r["merit"], r["pace"]), reverse=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--run", type=Path, default=Path("var/flight/city-player/train"))
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--count", type=int, default=12, help="maximum automatically shortlisted snapshots")
    parser.add_argument("--candidate", type=Path, action="append", default=[], help="additional literal actor file")
    parser.add_argument("--averages", type=int, nargs="*", default=[3, 5], help="one adjacent window per width, highest mean training quality")
    parser.add_argument("--qualify", type=int, default=0, metavar="N", help="score the top N eligible actors on the extended Las Vegas development cohort")
    parser.add_argument("--relay-tiebreak", action="store_true", help="use independent Las Vegas relays to break a close qualification result")
    parser.add_argument("--jobs", type=int, default=1, help="actors scored concurrently")
    args = parser.parse_args()
    if args.count < 0 or args.qualify < 0 or args.jobs < 1 or any(n < 2 for n in args.averages):
        parser.error("snapshot and qualification counts must be nonnegative, jobs positive, and average widths at least two")
    if args.relay_tiebreak and not args.qualify:
        parser.error("--relay-tiebreak requires --qualify greater than zero")
    out = args.out.resolve()
    config = {"run": str(args.run.resolve()), "count": args.count, "averages": list(dict.fromkeys(args.averages)),
              "candidates": [str(p.resolve()) for p in args.candidate]}
    out.parent.mkdir(parents=True, exist_ok=True)
    with (out.parent / f".{out.name}.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if (out / "manifest.json").exists():
            manifest = json.loads((out / "manifest.json").read_bytes())
            if manifest["config"] != config or manifest["grading"] != GRADING or manifest["cohort"] != "dev":
                raise ValueError(f"{out} contains a different selection")
        else:
            if out.exists() and any(out.iterdir()):
                raise ValueError(f"{out} contains files without a frozen selection manifest")
            with tempfile.TemporaryDirectory(dir=out.parent) as temp:
                manifest = freeze(config, out, Path(temp))
        if digest(BASELINE.read_bytes()) != manifest["baseline"]:
            raise ValueError("baseline changed after the selection was frozen")
        for sha in manifest["sources"]:
            if digest((out / "actors" / f"{sha}.json").read_bytes()) != sha:
                raise ValueError(f"frozen actor changed: {sha}")
        with ThreadPoolExecutor(max_workers=args.jobs) as workers:
            rows = list(workers.map(lambda c: score(out, c, manifest["baseline"]), manifest["candidates"]))
        ranked = rank_rows(rows)
        ranking = out / "ranked.json"
        if not ranking.exists() or json.loads(ranking.read_bytes()) != ranked:
            store_json(ranking, ranked)
        print(ranking)
        if args.qualify:
            finalists = [(i, r) for i, r in enumerate(ranked, 1) if r["eligible"]][:args.qualify]
            with ThreadPoolExecutor(max_workers=args.jobs) as workers:
                passed = workers.map(lambda r: qualify(out, r, manifest["baseline"]), finalists)
                qualified = rank_rows(passed)
            store_json(out / "qualified.json", qualified)
            print(out / "qualified.json")
            if args.relay_tiebreak:
                choice = choose_relay(out, qualified, manifest["baseline"], args.jobs)
                store_json(out / "chosen.json", choice)
                print(out / "chosen.json")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError) as e:
        sys.exit(str(e))
