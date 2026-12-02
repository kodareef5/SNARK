"""Continue the native Meridian player in a wider network on procedural courses and authentic city geometry."""
import argparse
import gzip
import hashlib
import json
import os
import sys
import tempfile
import signal
from collections import deque
import time
from pathlib import Path

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from loop import Serve, flat_params, read_batch
from net import layout_hash
from ppo import Learner, args as ppo_args

ROOT = Path(__file__).resolve().parents[3]
NAMES = ("straight", "off", "onto", "across", "around", "approach", "rooftops", "streets", "courier")
DISTRICTS = ("district-air", "district-roof", "district-street")
RULES = ("up", "far", "recover")
# Shares of decisions under the game's rules: the twelve short courses, then up, far and recover.
RULES_SHARE = (.45, .15, .25, .15)
# Decisions an episode takes, before the run has measured them.
FIRST_LENGTHS = [20] * 5 + [35] * 4 + [45, 120, 60] + [35, 300, 120]
RULES_DEV_FIRST = 56_000_001
ROUTES = ("route-short", "route-mid", "route-whole")
CREATURES = ("flee-open", "flee-city", "catch", "meet-close")
WALLS = ("foot-wall", "land-wall", "behind", "hidden-up")
NEW = RULES + ROUTES + CREATURES + WALLS
FIRST_LENGTHS += [60, 150, 900, 40, 50, 150, 60, 80, 120, 100, 250]
CREATURE_DEV_FIRST = 58_000_001
ROUTE_DEV_FIRST, ROUTE_EVAL = 57_000_001, {"route-short": 128, "route-mid": 128, "route-whole": 64}
# Shares of decisions for the new courses when routes are practised; the twelve short courses take the rest.
ROUTE_SHARES = {"up": .05, "far": .10, "recover": .05, "route-short": .16, "route-mid": .12, "route-whole": .12,
                "flee-open": 0., "flee-city": 0., "catch": 0., "meet-close": 0., "foot-wall": 0., "land-wall": 0., "behind": 0., "hidden-up": 0.}
# With creatures: shares taken from the route and rules courses for flights from a dinosaur and catches.
CREATURE_SHARES = {"up": .04, "far": .07, "recover": .04, "route-short": .11, "route-mid": .08, "route-whole": .14,
                   "flee-open": .04, "flee-city": .06, "catch": .12, "meet-close": 0., "foot-wall": 0., "land-wall": 0., "behind": 0., "hidden-up": 0.}
# With practice where walls are met: on foot or low beside buildings, landings beside them, and close meetings among them.
WALL_SHARES = {"up": .04, "far": .06, "recover": .03, "route-short": .10, "route-mid": .07, "route-whole": .12,
               "flee-open": .02, "flee-city": .04, "catch": .10, "meet-close": .08, "foot-wall": .06, "land-wall": .06, "behind": .06, "hidden-up": .08}
CITY_FOCUS_MIX = [.02, .04, .03, .035, .054, .04, .065, .075, .11, .061, .205, .265]
SOURCE = ROOT / "server/flight-weights/suit-native.json"
FROZEN = "4b78896353a209a3eb251641509ec729d495f82a2d4cd817d7e727189fe7159e"
FROM, POOL = 1_000_000, 49_000_000


def new_player(learner):
    """Carry the entire old function into a larger network. Extra features can learn immediately."""
    source = SOURCE.read_bytes()
    if hashlib.sha256(source).hexdigest() != FROZEN:
        raise ValueError("The original player no longer matches the recorded baseline")
    orig = json.loads(source)
    model = learner.actor.net
    with torch.no_grad():
        weights = [torch.tensor(w, device=learner.device).reshape(b, a)
                   for w, a, b in zip(orig["weights"], orig["sizes"][:-1], orig["sizes"][1:])]
        biases = [torch.tensor(b, device=learner.device) for b in orig["biases"]]
        old_size, h1, h2, _ = orig["sizes"]
        model.mean[:old_size] = torch.tensor(orig["mean"], device=learner.device)
        model.scale[:old_size] = torch.tensor(orig["scale"], device=learner.device)
        first, second, third, last = model.layers
        for layer, count, w, b in [(first, h1, weights[0], biases[0]), (second, h2, weights[1], biases[1])]:
            layer.weight[:count].zero_()
            layer.weight[:count, :w.shape[1]].copy_(w)
            layer.bias[:count].copy_(b)
        third.weight[:h2].zero_()
        third.weight[:h2, :h2].copy_(torch.eye(h2, device=learner.device))
        third.bias[:h2].zero_()
        last.weight.zero_()
        last.weight[:, :h2].copy_(weights[2])
        last.bias.copy_(biases[2])
        probe = torch.rand(64, model.sizes[0], device=learner.device) * 2 - 1
        x = (probe[:, :old_size] - model.mean[:old_size]) / model.scale[:old_size]
        for i, (w, b) in enumerate(zip(weights, biases)):
            x = torch.nn.functional.linear(x, w, b)
            if i != len(weights) - 1:
                x = x.relu()
        err = float((learner.actor(probe) - x).abs().max())
        if err > .0002:
            raise ValueError(f"Baseline transfer changed its controls by {err}")
        return err


NARROW = 121


def read_actor(path):
    raw = path.read_bytes()
    if path.suffix == ".gz":
        raw = gzip.decompress(raw)
    return json.loads(raw), hashlib.sha256(raw).hexdigest()


def start_actor(learner, spec, path):
    """The starting actor; one of the 121-input layout is carried into the wide one with its new inputs read as nothing."""
    if path is None:
        return FROZEN, new_player(learner)
    data, sha = read_actor(Path(path))
    layout, model = spec["layout"], learner.actor.net
    sizes = data["sizes"]
    wide = layout_hash(layout["name"], layout["inputs"], layout["outputs"])
    if data["layout"] != layout["name"] or sizes[1:] != model.sizes[1:] or not (data["hash"] == wide or sizes[0] == NARROW):
        raise ValueError("the starting actor does not match the live city player's layout and layers")
    n = sizes[0]
    with torch.no_grad():
        for k, layer in enumerate(model.layers):
            w = torch.tensor(data["weights"][k], device=learner.device).reshape(sizes[k + 1], sizes[k])
            if k == 0:
                layer.weight.zero_()
                layer.weight[:, :n].copy_(w)
            else:
                layer.weight.copy_(w)
            layer.bias.copy_(torch.tensor(data["biases"][k], device=learner.device))
        model.mean.zero_()
        model.scale.fill_(1)
        model.mean[:n] = torch.tensor(data["mean"], device=learner.device)
        model.scale[:n] = torch.tensor(data["scale"], device=learner.device)
    if not all(torch.isfinite(value).all() for value in model.state_dict().values()) or torch.any(model.scale <= 0):
        raise ValueError("the starting actor must have finite weights and positive input scales")
    return sha, 0.


def write_json(path, value):
    temp = path.with_suffix(".part")
    temp.write_text(json.dumps(value, indent=2, allow_nan=False) + "\n")
    os.replace(temp, path)


def evaluate(server, model, n, names, rules_n=128, zero=False, scale=1., tops=False):
    scores = []
    everything = NAMES + DISTRICTS + NEW
    width = 26 if any(name in CREATURES + WALLS for name in names) else 18 if any(name in ROUTES for name in names) else 15 if any(name in RULES for name in names) else len(names)
    for name in names:
        i = everything.index(name)
        if name in WALLS:
            start = RULES_DEV_FIRST + (len(RULES) + WALLS.index(name)) * 10_000
            seeds = list(range(start, start + rules_n))
        elif name in CREATURES:
            start = CREATURE_DEV_FIRST + CREATURES.index(name) * 10_000
            seeds = list(range(start, start + rules_n))
        elif name in ROUTES:
            start = ROUTE_DEV_FIRST + ROUTES.index(name) * 10_000
            seeds = list(range(start, start + int(ROUTE_EVAL[name] * scale)))
        elif name in RULES:
            start = RULES_DEV_FIRST + RULES.index(name) * 10_000
            seeds = list(range(start, start + rules_n))
        else:
            start = (53_000_001 if name in DISTRICTS else 52_000_001) + i * 1000
            seeds = list(range(start, start + n))
        mix = [int(i == j) for j in range(width)]
        ev = server.ask(cmd="eval", task="city-player", config={"mix": mix, "difficulty": 1, "mapSplit": "dev", "zeroWide": zero, "tops": tops},
                        seeds=seeds, net=str(model))["episodes"]
        ok = [e for e in ev if e["end"] == "done"]
        counts = [e["counts"] for e in ev]
        flank = sum(c["flank"] for c in counts)
        scores.append(dict(name=name, won=len(ok), n=len(ev), rate=len(ok)/len(ev),
                           seconds=float(np.median([e["counts"]["seconds"] for e in ok])) if ok else None,
                           legs=sum(c["legs"] for c in counts) / sum(c["targets"] for c in counts),
                           short=sum(c["short"] for c in counts) / max(1, flank),
                           wall=sum(c["contacts"] for c in counts), hard=sum(c["hard"] for c in counts)))
        if name in NEW:
            scores[-1].update(unsafe=sum(c["unsafe"] for c in counts), ground=sum(c["ground"] for c in counts) / len(ev),
                              empty=sum(c["empty"] for c in counts) / len(ev), boost=sum(c["boost"] for c in counts) / len(ev),
                              meanSeconds=sum(c["seconds"] for c in counts) / len(ev))
    return scores


def grade(scores, baseline):
    # A route is nearly always finished now: walls and hard touchdowns on the way count against it.
    rules = [v["rate"] - (.05 * (v["wall"] + v["hard"] + 2 * v.get("unsafe", 0)) / v["n"] if v["name"] in ROUTES else 0.)
             for v in scores if v["name"] in NEW]
    scores = [v for v in scores if v["name"] not in NEW]
    if not scores:
        return float(np.mean(rules))
    if rules:
        return .55 * grade(scores, baseline) + .45 * float(np.mean(rules))
    old = [v["rate"] for v in scores[:5]]
    city = [v["rate"] for v in scores[5:9]]
    foundation = (.28 * np.mean(old) + .54 * np.mean(city) + .12 * min(city)
            + .04 * scores[8]["legs"] + .02 * scores[4]["short"]
            - .45 * max(0., .975 - min(old)))
    pace = [np.clip(np.log(old["seconds"] / new["seconds"]), -.5, .5)
            for old, new in zip(baseline[:5], scores[:5]) if old["seconds"] and new["seconds"]]
    if pace:
        foundation += .04 * np.mean(pace)
    if len(scores) == len(NAMES):
        return foundation
    districts = [v["rate"] for v in scores[len(NAMES):len(NAMES) + len(DISTRICTS)]]
    return .59 * foundation + .32 * np.mean(districts) + .09 * min(districts)


def training_mix(scores, district):
    base = np.array([.035, .065, .055, .065, .105, .135, .155, .18, .205])
    if district:
        base = np.concatenate([base * .60, [.09, .17, .14]])
    if len(scores) == len(base):
        rates = np.array([s["rate"] for s in scores])
        base *= 1 + .8 * (1 - rates)
    return (base / base.sum()).tolist()


def hard_courses(server, actor, previous, missed, step, seed, names, split):
    """Retest failed training episodes greedily and refresh the difficult starts for each family."""
    rng = np.random.default_rng(seed + step)
    result = []
    for i in range(len(names)):
        if names[i] in NEW:
            result.append([])
            continue
        pool = list(previous[i])
        rng.shuffle(pool)
        candidates = list(dict.fromkeys(pool[:64] + list(missed[i])[-128:] + rng.integers(FROM, FROM + POOL, 96).tolist()))
        mix = [int(i == j) for j in range(len(names))]
        if len(names) > len(NAMES + DISTRICTS):
            mix = mix[:len(NAMES + DISTRICTS)]
        episodes = server.ask(cmd="eval", task="city-player", config={"mix": mix, "difficulty": 1, "mapSplit": split},
                              seeds=candidates, net=str(actor))["episodes"]
        new = [e["counts"]["seed"] for e in episodes if e["end"] != "done"]
        result.append(list(dict.fromkeys(new + pool[64:]))[:384])
    return result


def scratch_dir(size, persistent):
    """Keep recurrent worker batches in RAM where the operating system has space for them."""
    shm = Path("/dev/shm")
    if shm.is_dir() and os.access(shm, os.W_OK):
        st = os.statvfs(shm)
        if st.f_bavail * st.f_frsize > 2 * size + 16 * 1024**2:
            return shm
    return persistent


def run():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", type=Path, required=True)
    parser.add_argument("--seconds", type=int, default=10800, help="total actual training seconds across resumptions")
    parser.add_argument("--decisions", type=int, default=600_000_000, help="additional upper bound on total PPO decisions")
    parser.add_argument("--workers", type=int, default=12)
    parser.add_argument("--envs", type=int, default=16)
    parser.add_argument("--steps", type=int, default=64)
    parser.add_argument("--seed", type=int, default=113)
    parser.add_argument("--eval-every", type=int, default=48)
    parser.add_argument("--snapshot-every", type=int, help="updates between archived actors, a multiple of --eval-every")
    parser.add_argument("--eval-seeds", type=int, default=48)
    parser.add_argument("--lr", type=float, default=.00012)
    parser.add_argument("--city-focus", action="store_true", help="give urban roofs and streets more practice and reward prompt arrivals")
    parser.add_argument("--relay-share", type=float, default=0., help="share of fresh urban roof starts that continue to other real roofs and ground stops")
    parser.add_argument("--geometry-share", type=float, default=0., help="share of fresh urban roof and street starts drawn for difficult geometry")
    parser.add_argument("--wide", action="store_true", help="use the broader set of training windows across three real cities")
    parser.add_argument("--expanded", action="store_true", help="also train on disjoint Miami and Los Angeles districts")
    parser.add_argument("--district", action="store_true", help="include authentic training geography and a separate development city")
    parser.add_argument("--mine", action="store_true", help="replay a share of training starts with verified greedy failures")
    parser.add_argument("--start-actor", help="start a fresh optimizer and critic from an existing city-player actor")
    parser.add_argument("--start-critic", help="a training.pt whose critic and exploration width carry over to the starting actor")
    parser.add_argument("--rules", action="store_true", help="add the courses under the game's rules, mixed by share of decisions")
    parser.add_argument("--only", choices=NEW, help="practise one course under the game's rules alone")
    parser.add_argument("--routes", action="store_true", help="add stretches and whole city routes through real gates, small ones first")
    parser.add_argument("--walls", action="store_true", help="add practice where walls are met: on foot, by landings and close meetings")
    parser.add_argument("--creatures", action="store_true", help="add dinosaurs met alone and as the change on whole routes")
    parser.add_argument("--zero-wide", action="store_true", help="show the actor zeros for the inputs added with the wide layout")
    parser.add_argument("--hidden", default="256,256,128", help="the actor's hidden layers")
    parser.add_argument("--tops", action="store_true", help="read heights from the cached height map, as a player shipped with CITY_TOPS")
    parser.add_argument("--empty-cost", type=float, default=0., help="a further cost on a touchdown with the reserve run empty")
    parser.add_argument("--touch-scale", type=float, default=1., help="a further factor on touchdowns in the courses that go on after them")
    parser.add_argument("--wall-scale", type=float, default=1., help="a further factor on walls in the courses that go on after them")
    parser.add_argument("--view-cost", type=float, default=0., help="a cost on the change of view rates between decisions")
    parser.add_argument("--move-cost", type=float, default=0., help="a cost on the change of the move keys between decisions")
    parser.add_argument("--mistake-scale", type=float, default=1., help="a factor on walls and touchdowns in the courses that go on after them")
    parser.add_argument("--whole-from-start", action="store_true", help="practise all route lengths from the start, not small ones first")
    parser.add_argument("--boost-old", default="", help="weights on short courses' episode shares, as name=factor,...")
    parser.add_argument("--rules-eval-seeds", type=int, default=128)
    parser.add_argument("--old-share", type=float, default=RULES_SHARE[0], help="share of decisions on the twelve short courses")
    parser.add_argument("--warmup", type=int, help="batches that train only the critic (default 4, or 40 for a new critic on a started actor)")
    parser.add_argument("--resume", action="store_true")
    a = parser.parse_args()
    archive_every = a.snapshot_every if a.snapshot_every is not None else a.eval_every * 8
    if a.eval_every < 1 or archive_every < 1 or archive_every % a.eval_every:
        parser.error("the snapshot interval must be a positive multiple of the evaluation interval")
    if not 0 <= a.geometry_share <= 1 or (a.geometry_share and not a.district):
        parser.error("a difficult geometry share needs a district run and a value in [0,1]")
    if not 0 <= a.relay_share <= 1 or (a.relay_share and not (a.expanded or a.wide)):
        parser.error("a real relay share needs expanded geography and a value in [0,1]")
    if a.city_focus and not a.district:
        parser.error("city-focused training needs --district")
    if (a.expanded or a.wide) and not a.district:
        parser.error("expanded geography needs --district")
    if a.walls:
        a.creatures = True
    if a.creatures:
        a.routes = True
    if a.routes:
        a.rules = True
    if (a.rules or a.only) and not (a.district and a.wide):
        parser.error("courses under the game's rules need --district --wide")
    if a.start_critic and not a.start_actor:
        parser.error("a carried critic needs --start-actor")
    split = "wide" if a.wide else "expanded" if a.expanded else "train"
    names = NAMES + DISTRICTS if a.district else NAMES
    if a.rules or a.only:
        if a.creatures or a.only in CREATURES or a.only in WALLS or a.only == "route-whole":
            names = names + NEW
        else:
            names = names + (RULES + ROUTES if a.routes or a.only in ROUTES else RULES)
    watched = (a.only,) if a.only else names
    if not 1 <= a.workers <= 16 or not 1 <= a.eval_seeds <= 512 or min(a.seconds, a.steps, a.envs, a.decisions, a.eval_every) <= 0:
        parser.error("invalid run dimensions")
    root = a.run.resolve()
    root.mkdir(exist_ok=True, parents=True)
    state = root/"training.pt"
    if a.resume != state.exists() or (not a.resume and (root/"initial.json").exists()):
        parser.error("use a new run directory or resume its checkpoint")
    if a.start_actor and a.resume:
        parser.error("a resumed run already has its actor")
    device = "cuda" if torch.cuda.is_available() else "cpu"
    torch.set_num_threads(3)
    torch.manual_seed(a.seed)
    np.random.seed(a.seed)
    total = a.steps * a.workers * a.envs
    batches = max(k for k in range(1, 25) if total % k == 0 and (total//k >= 512 or k == 1))
    warmup = a.warmup if a.warmup is not None else 40 if a.start_actor and not a.start_critic else 4
    args = ppo_args(["--task", "city-player", "--run", str(root), "--hidden", a.hidden,
                     "--critic-hidden", "256,192", "--epochs", "4", "--minibatches", str(batches),
                     "--lr", str(a.lr), "--lr-critic", ".0005", "--gamma", ".997", "--lam", ".96",
                     "--logstd0", "-1.2", "--logstd-min", "-2.7", "--ent", ".003",
                     "--warmup", str(warmup), "--target-kl", ".04"])
    pause = [False]
    def checkpoint_and_exit(*_):
        pause[0] = True
    if hasattr(signal, "SIGUSR1"):
        signal.signal(signal.SIGUSR1, checkpoint_and_exit)
    scratch = tempfile.TemporaryDirectory(prefix="snark-city-", dir=scratch_dir(total * 160 * 4, root))
    weights = Path(scratch.name)/"actor.f32"
    server = Serve(a.workers, log=lambda s: print(s, file=sys.stderr))
    try:
        spec = server.ask(cmd="spec", task="city-player")
        l = Learner(spec, args, device)
        seen = np.zeros((POOL + 7)//8, dtype=np.uint8)
        hard = [[] for _ in names]
        missed = [deque(maxlen=256) for _ in names]
        best, sec0, episodes, completed_ticks, scores = -1., 0., 0, 0, []
        relay_count, relay_wins, relay_legs = 0, 0, 0
        lengths = list(FIRST_LENGTHS[:len(names)])
        if a.resume:
            s = torch.load(state, map_location=device, weights_only=False)
            source_sha = s.get("source", FROZEN)
            relay_count, relay_wins, relay_legs = s.get("relays", (0, 0, 0))
            lengths = s.get("lengths", lengths)
            if s["seed"] != a.seed or s["evalSeeds"] != a.eval_seeds:
                raise ValueError("resume with the original seed and development set")
            for dest, key in [(l.actor,"actor"), (l.critic,"critic"), (l.opt,"opt"), (l.opt_c,"opt_c")]:
                dest.load_state_dict(s[key])
            l.decisions, l.iters = s["decisions"], s["iters"]
            best, sec0, episodes, completed_ticks, scores = s["best"], s["seconds"], s["episodes"], s["ticks"], s["scores"]
            seen = s["seen"]
            prior_hard = s.get("hard", [])
            prior_split = s.get("mapSplit", "expanded" if s.get("expanded") else "train")
            for i, pool in enumerate(prior_hard[:len(names)]):
                if i < len(NAMES) or prior_split == split:
                    hard[i] = pool
            if bool(s.get("district")) != a.district:
                best, scores = -1., []
            torch.set_rng_state(s["torch_rng"].cpu())
            if device == "cuda":
                torch.cuda.set_rng_state(s["cuda_rng"].cpu())
        else:
            source_sha, error = start_actor(l, spec, a.start_actor)
            if a.start_critic:
                carry_critic(l, Path(a.start_critic), spec["obs"])
            l.actor.save(str(root/"initial.json"), {"baseline": source_sha, "decisions": 0})
            write_json(root/"setup.json", {**vars(a), "run": str(root), "layout": spec["layout"], "device":device,
                       "source":source_sha, "transferError":error, "sizes":l.actor.net.sizes,
                       "parameters":sum(v.numel() for v in l.actor.net.parameters()), "seedRange":[FROM,FROM+POOL-1]})
            scores = evaluate(server, root/"initial.json", a.eval_seeds, watched, a.rules_eval_seeds, a.zero_wide, tops=a.tops)
            write_json(root/"initial-review.json", scores)
            print("Initial", [(v["name"],v["won"]) for v in scores], flush=True)
        baseline = json.loads((root/"initial-review.json").read_text())
        l.actor.save(str(weights)+".json")
        with (root/"sessions.jsonl").open("a") as out:
            out.write(json.dumps({**vars(a), "run": str(root), "from": l.decisions, "secondsAlready": sec0}) + "\n")
        session_seed = a.seed + l.iters * 11
        start, initial_count = time.monotonic(), l.decisions
        while l.decisions < a.decisions and sec0 + time.monotonic()-start < a.seconds:
            tune = json.loads((root/"tuning.json").read_text()) if (root/"tuning.json").exists() else {}
            maximum = tune.get("difficulty", 1. if source_sha != FROZEN else min(1., .38 + .62 * l.decisions / 9_000_000))
            mix = tune.get("mix", CITY_FOCUS_MIX if a.city_focus else training_mix(scores, a.district))
            if a.only:
                mix = [float(n == a.only) for n in names]
            elif a.routes:
                boost = dict((k, float(v)) for k, v in (p.split("=") for p in a.boost_old.split(",") if p))
                mix = [m * boost.get(n, 1.) for m, n in zip(mix, NAMES + DISTRICTS)]
                f = 1. if a.whole_from_start else (sec0 + time.monotonic() - start) / a.seconds
                mix = by_decisions(mix, lengths, a.old_share, staged(f, a.creatures, names[len(NAMES + DISTRICTS):], a.walls))
            elif a.rules:
                mix = by_decisions(mix, lengths, a.old_share)
            cost = min(.034, .02 + .014 * (sec0 + time.monotonic() - start) / a.seconds) if a.district else .008
            time_cost = tune.get("timeCost", .036 if a.city_focus else cost)
            lr = tune.get("lr", a.lr * max(.45, 1 - .55 * (sec0 + time.monotonic()-start) / a.seconds))
            for group in l.opt.param_groups:
                group["lr"] = lr
            flat_params(l.actor.net).tofile(weights)
            job = server.ask(cmd="rollout", task="city-player", config={"mix":mix, "difficulty":maximum, "hard":hard,
                             "hardShare":tune.get("hardShare", .18) if a.mine else 0, "timeCost": time_cost,
                             "geometryShare": a.geometry_share, "relayShare": a.relay_share, "mapSplit": split, "zeroWide": a.zero_wide, "mistakeScale": a.mistake_scale,
                             "viewCost": a.view_cost, "moveCost": a.move_cost, "wallScale": a.wall_scale, "tops": a.tops, "touchScale": a.touch_scale, "emptyCost": a.empty_cost},
                             envs=a.envs, steps=a.steps, seed=session_seed, net=str(weights),
                             logstd=l.actor.logstd.detach().cpu().tolist(), dir=scratch.name)
            loss = l.update(read_batch(job["files"], spec, a.steps, a.envs))
            finished = job["episodes"]
            episodes += len(finished)
            for i, name in enumerate(names):
                ns = [e["n"] for e in finished if e["stage"] == name]
                if ns:
                    lengths[i] += min(.5, .02 * len(ns)) * (float(np.mean(ns)) - lengths[i])
            for e in finished:
                if e["counts"].get("relay"):
                    relay_count += 1
                    relay_wins += e["end"] == "done"
                    relay_legs += e["counts"]["legs"]
                idx = e["counts"]["seed"] - FROM
                seen[idx >> 3] |= 1 << (idx & 7)
                completed_ticks += e["counts"]["ticks"]
                if a.mine and e["end"] != "done" and not e["counts"].get("relay") and e["stage"] not in NEW:
                    missed[names.index(e["stage"])].append(e["counts"]["seed"])
            seconds = sec0 + time.monotonic()-start
            row = {"iter":l.iters,"decisions":l.decisions,"seconds":round(seconds,2),"difficulty":maximum,
                   "mix":mix,"lr":lr,"timeCost":time_cost,"episodes":episodes,"completedTicks":completed_ticks,
                   "rate":round((l.decisions-initial_count)/max(.001,seconds-sec0)),
                   "wins":sum(e["end"]=="done" for e in finished),"finished":len(finished),"loss":loss}
            if a.relay_share:
                row.update(relayEpisodes=relay_count, relayCompletions=relay_wins, relayLegs=relay_legs)
            if a.rules or a.only:
                row["lengths"] = [round(n, 1) for n in lengths]
                row["practice"] = {}
                for name in NEW:
                    mine = [e for e in finished if e["stage"] == name]
                    if mine:
                        row["practice"][name] = {"won": sum(e["end"] == "done" for e in mine), "n": len(mine),
                            **{k: round(float(np.mean([e["counts"][k] for e in mine])), 3) for k in ("seconds", "contacts", "hard", "ground", "empty", "boost")}}
            last = seconds >= a.seconds or l.decisions >= a.decisions or pause[0]
            if l.iters % a.eval_every == 0 or last or l.iters == 1:
                scores = evaluate(server, export_flat(l, weights), a.eval_seeds, watched, a.rules_eval_seeds, a.zero_wide, tops=a.tops)
                quality = float(grade(scores, baseline))
                if a.mine and l.iters % (a.eval_every * 6) == 0:
                    hard = hard_courses(server, weights, hard, missed, l.iters, a.seed, names, split)
                    row["hardCounts"] = [len(pool) for pool in hard]
                stamp = {"decisions":l.decisions, "source":source_sha, "development":scores, "quality":quality}
                row.update(dev=scores, quality=quality, distinctSeeds=int(np.unpackbits(seen).sum()))
                if quality > best:
                    best = quality
                    l.actor.save(str(root/("best-district.json" if a.district else "best.json")),stamp)
                l.actor.save(str(root/"latest.json"),stamp)
                if l.iters % archive_every == 0:
                    l.actor.save(str(root/f"sample-{l.decisions}.json"),stamp)
                tmp = root/"training.tmp"
                torch.save({"actor":l.actor.state_dict(),"critic":l.critic.state_dict(),"opt":l.opt.state_dict(),
                            "opt_c":l.opt_c.state_dict(),"seed":a.seed,"source":source_sha,"district":a.district,"mapSplit":split,"evalSeeds":a.eval_seeds,
                            "seconds":sec0+time.monotonic()-start,"decisions":l.decisions,"iters":l.iters,
                            "best":best,"scores":scores,"hard":hard,"seen":seen,"episodes":episodes,"ticks":completed_ticks,
                            "relays":(relay_count,relay_wins,relay_legs),"lengths":lengths,
                            "torch_rng":torch.get_rng_state(),"cuda_rng":torch.cuda.get_rng_state() if device=="cuda" else None},tmp)
                tmp.replace(state)
                print(f"{l.decisions:,} decisions, {row['rate']}/s, difficulty {maximum:.2f}, " +
                      " ".join(f"{v['name']}={v['won']}/{v['n']}" for v in scores),flush=True)
            with (root/"log.jsonl").open("a") as out:
                out.write(json.dumps(row,allow_nan=False)+"\n")
            if last:
                break
    finally:
        server.close()
        scratch.cleanup()


def staged(f, creatures=False, names=NEW, walls=False):
    """Route shares by the run's elapsed share: stretches of two to five gates first, then six to ten, then whole routes."""
    shares = dict(WALL_SHARES if walls else CREATURE_SHARES if creatures else ROUTE_SHARES)
    if f < .5:
        shares["route-short"] += shares["route-whole"]
        shares["route-whole"] = 0.
    if f < .25:
        shares["route-short"] += shares["route-mid"]
        shares["route-mid"] = 0.
    return [shares[name] for name in names]


def by_decisions(mix, lengths, old_share=RULES_SHARE[0], new_shares=None):
    """Episode weights giving the short courses and each new course its share of decisions."""
    old = np.array(mix[:len(NAMES + DISTRICTS)], dtype=float)
    span = np.array(lengths, dtype=float)
    old = old_share * old / max(1e-9, float((old * span[:len(old)]).sum()))
    shares = list(RULES_SHARE[1:]) if new_shares is None else new_shares
    rest = (1 - old_share) / sum(shares)
    new = [rest * share / span[len(old) + i] for i, share in enumerate(shares)]
    weights = np.concatenate([old, new])
    return (weights / weights.sum()).tolist()


def carry_critic(learner, path, obs):
    """The earlier run's critic and spread. Its inputs are the actor's then its own; each part is carried to the same
    place in the wider critic, and what is new reads nothing."""
    s = torch.load(path, map_location=learner.device, weights_only=False)
    old, new = s["critic"], learner.critic.state_dict()
    old_in = old["layers.0.weight"].shape[1]
    old_obs = obs if old_in >= obs + 2 else NARROW
    with torch.no_grad():
        for key, value in old.items():
            target = new[key]
            if value.shape == target.shape:
                target.copy_(value)
            elif key in ("layers.0.weight", "mean", "scale"):
                fill = 1. if key == "scale" else 0.
                target.fill_(fill)
                v, t = (value, target) if key == "layers.0.weight" else (value[None], target[None])
                t[:, :old_obs].copy_(v[:, :old_obs])
                extra = min(v.shape[1] - old_obs, t.shape[1] - obs)
                t[:, obs:obs + extra].copy_(v[:, old_obs:old_obs + extra])
            else:
                raise ValueError(f"the carried critic's {key} does not fit")
        learner.critic.load_state_dict(new)
        learner.actor.logstd.copy_(s["actor"]["logstd"].to(learner.device))


def export_flat(learner, path):
    flat_params(learner.actor.net).tofile(path)
    return path


if __name__ == "__main__":
    run()
