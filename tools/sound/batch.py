"""Run a queue of briefs through make, measure, judge, pick and accept, unattended, for hours or days.

    tools/sound/.venv/bin/python tools/sound/batch.py <queue.json> [--only ID] [--no-accept]
    tools/sound/.venv/bin/python tools/sound/batch.py --check

A queue is {"items": [{"id", "brief", "models": ["moss", "stable", "voice"], "slots"?, "prompts"?, "prefix"?,
"replace"?}]}, in the order the GPU should take them; `prompts` makes only those prompt ids (new prompts in a slot whose
old takes are accepted but not in .work); paths are from the root of the clone. The GPU makes one item's takes after
another while a second thread measures, judges, picks and accepts what is made, in order. generate.py stops a run
when the lock or the memory never comes free or a worker fails; the runner runs it again (finished takes are
kept), up to RETRIES times, then moves on and marks the item failed. Logs go to .work/logs/, the state of every item
to .work/status-<queue name>.json, so several queues may share the GPU. Touch .work/STOP to stop every runner after
the item on its GPU.
"""

import argparse
import datetime
import fcntl
import json
import queue
import subprocess
import sys
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import generate  # noqa: E402
import transcribe  # noqa: E402
import models  # noqa: E402

PY = str(HERE / ".venv" / "bin" / "python")
RETRIES = 4
LOGS = models.WORK / "logs"
STOP = models.WORK / "STOP"
LOCK = ["flock", "-w", "7200", "/tmp/snark-render.lock"]


class Status:
    def __init__(self, q):
        self.lock = threading.Lock()
        self.path = models.WORK / f"status-{Path(q).stem}.json"
        old = json.loads(self.path.read_text()) if self.path.exists() else {}
        self.data = {"queue": str(q), "started": now(), "items": old.get("items", {})}

    def set(self, iid, **kw):
        with self.lock:
            row = self.data["items"].setdefault(iid, {})
            row.update(kw, updated=now())
            self.path.write_text(json.dumps(self.data, indent=1) + "\n")


def now():
    return datetime.datetime.now().isoformat(timespec="seconds")


def run(cmd, log, tries=1):
    """Run a step, its output appended to the item's log; True when it ends well."""
    for k in range(tries):
        with open(log, "a") as f:
            f.write(f"\n$ {' '.join(cmd)}  [{now()}, try {k + 1}]\n")
            f.flush()
            res = subprocess.run(cmd, stdout=f, stderr=subprocess.STDOUT)
        if res.returncode == 0:
            return True
        if k + 1 < tries:
            time.sleep(60 * (k + 1))
    return False


def slots_args(item):
    return [a for s in item.get("slots", []) for a in ("--slot", s)]


def make(item, log):
    ok = True
    for model in item["models"]:
        prompts = [a for p in item.get("prompts", []) for a in ("--prompt", p)]
        ok &= run([PY, "-W", "ignore", str(HERE / "generate.py"), item["brief"], "--model", model, *slots_args(item), *prompts], log, RETRIES)
    return ok


def finish(item, log, accept=True):
    """Measure, hear the words, judge, pick and accept one item's takes."""
    brief = generate.load_brief(item["brief"])
    work = generate.work_dir(brief)
    steps = [[PY, "-W", "ignore", str(HERE / "review.py"), item["brief"], "--out", str(work / "review"), *slots_args(item)]]
    if set(item["models"]) & set(transcribe.SPOKEN) and any(s.get("words") or s.get("trim") for s in brief["slots"].values()):
        steps.append(LOCK + [PY, "-W", "ignore", str(HERE / "transcribe.py"), item["brief"], "--cuda"])
    steps.append([PY, "-W", "ignore", str(HERE / "judge.py"), item["brief"], *slots_args(item)])
    picks = work / f"picks-{item['id']}.json"
    steps.append([PY, "-W", "ignore", str(HERE / "pick.py"), item["brief"], "--prefix", item.get("prefix", ""), "--out", str(picks), *slots_args(item)])
    if accept:
        steps.append([PY, "-W", "ignore", str(HERE / "accept.py"), item["brief"], str(picks)] + (["--replace"] if item.get("replace") else []))
    # Queues may share an asset (the survivor, the weapons): one finishes it at a time, as accept.py rewrites its sheet.
    work.mkdir(parents=True, exist_ok=True)
    with open(work / ".finish.lock", "w") as held:
        fcntl.flock(held, fcntl.LOCK_EX)
        for cmd in steps:
            if not run(cmd, log, 2):
                return f"failed at {Path(cmd[cmd.index('-W') + 2]).name if '-W' in cmd else cmd[0]}"
    return "done"


def check():
    """Self-checks that need no GPU: the queue form and the brief lookups."""
    item = {"id": "x", "brief": "b.json", "models": ["moss"], "slots": ["a", "b"]}
    assert slots_args(item) == ["--slot", "a", "--slot", "b"]
    assert slots_args({"id": "y"}) == []
    for m in ("moss", "voice", "stable"):
        assert "memory_gb" in models.spec(m, "torch"), m
    print("batch checks pass")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("queue", nargs="?")
    ap.add_argument("--only", action="append")
    ap.add_argument("--no-accept", action="store_true")
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    if a.check:
        return check()
    items = json.loads(Path(a.queue).read_text())["items"]
    if a.only:
        items = [i for i in items if i["id"] in a.only]
    LOGS.mkdir(parents=True, exist_ok=True)
    STOP.unlink(missing_ok=True)
    status = Status(a.queue)
    made = queue.Queue()

    def finisher():
        while True:
            item = made.get()
            if item is None:
                return
            log = LOGS / f"{item['id']}.log"
            status.set(item["id"], state="finishing")
            t = time.time()
            result = finish(item, log, not a.no_accept)
            status.set(item["id"], state=result, finish_seconds=round(time.time() - t))
            print(f"{now()} {item['id']}: {result}", flush=True)

    th = threading.Thread(target=finisher)
    th.start()
    for item in items:
        if STOP.exists():
            print(f"{now()} stopped by {STOP}", flush=True)
            break
        if status.data["items"].get(item["id"], {}).get("state") == "done":
            continue
        log = LOGS / f"{item['id']}.log"
        status.set(item["id"], state="making", models=item["models"])
        t = time.time()
        ok = make(item, log)
        status.set(item["id"], state="made" if ok else "make failed", make_seconds=round(time.time() - t))
        print(f"{now()} {item['id']}: {'made' if ok else 'make failed'} in {time.time() - t:.0f}s", flush=True)
        made.put(item)
    made.put(None)
    th.join()


if __name__ == "__main__":
    main()
