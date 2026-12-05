// bun tools/bench/tame-play.ts [--seconds=20] [--swap]: --swap runs the played world first
// The server tick with eight sessions playing raptors 300 m from their bodies (server/play.ts), against eight possessing
// raptors there and eight idle players standing where the bodies stand: what a body left apart costs.
import { Harness } from "../../tests/fixtures/net.ts";

const option = (prefix: string) => process.argv.find((s) => s.startsWith(prefix))?.slice(prefix.length);
const seconds = Number(option("--seconds=") ?? 20);
const N = 8;

function dryNear(h: Harness, x: number, z: number): { x: number; z: number } {
  const w = h.world;
  for (let r = 0; r < 200; r += 4) for (let k = 0; k < 16; k++) {
    const px = x + Math.sin((k * Math.PI) / 8) * r, pz = z + Math.cos((k * Math.PI) / 8) * r;
    if (px > 8 && pz > 8 && px < w.hf.sizeX - 8 && pz < w.hf.sizeZ - 8 && w.hf.heightAt(px, pz) > w.hf.seaLevel + 1) return { x: px, z: pz };
  }
  throw new Error("no dry ground");
}

function run(played: boolean, seconds: number): number[] {
  const h = new Harness({}, 1, 30, { dev: true });
  const players = Array.from({ length: N }, (_, i) => h.join(`p${i}`));
  const idle = played ? [] : Array.from({ length: N }, (_, i) => h.join(`i${i}`));
  h.run(1000);
  const w = h.world, ents = w.ents;
  const home = dryNear(h, 80, 80), far = dryNear(h, w.hf.sizeX - 80, w.hf.sizeZ - 80);
  if (Math.hypot(far.x - home.x, far.z - home.z) < 300) throw new Error(`the map is too small: ${w.hf.sizeX} m`);
  for (let i = 0; i < N; i++) {
    const c = h.client(players[i]!)!, me = h.host.records.byPid.get(c.pid)!;
    const bx = home.x + (i % 4) * 3, bz = home.z + Math.floor(i / 4) * 3;
    ents.setPosition(c.ent, bx, w.hf.heightAt(bx, bz), bz);
    if (!played) {
      const ic = h.client(idle[i]!)!;
      ents.setPosition(ic.ent, bx, w.hf.heightAt(bx, bz), bz + 1.5);
    }
    const tx = far.x + (i % 4) * 6, tz = far.z + Math.floor(i / 4) * 6;
    let e = -1;
    for (let k = 0; k < 40 && e < 0; k++) e = h.host.spawnCreature("core:raptor", tx + (k % 7) * 3, tz + Math.floor(k / 7) * 3, 12);
    if (e < 0) throw new Error("no room for a raptor");
    h.host.taming.give(h.host.records.byPid.get(ents.pid[e]!)!, me, 0.75);
    if (!h.server.take(c, e, played)) throw new Error("take refused");
    if (played) h.host.play.adopt(c, e);
  }
  h.run(3000);
  for (let i = 0; i < N; i++) {
    const p = h.pilots[i]!;
    p.moveZ = 1;
    p.yaw = (i / N) * Math.PI * 2;
  }
  const times: number[] = [];
  const tick = h.server.tick.bind(h.server);
  h.server.tick = () => {
    const t = performance.now();
    tick();
    times.push(performance.now() - t);
  };
  for (let s = 0; s < seconds; s++) {
    for (let i = 0; i < N; i++) h.pilots[i]!.yaw += 0.7;
    h.run(1000);
  }
  h.host.shutdown();
  return times;
}

const stats = (t: number[]) => {
  const s = [...t].sort((a, b) => a - b);
  return { mean: s.reduce((a, b) => a + b, 0) / s.length, p50: s[Math.floor(s.length / 2)]!, p95: s[Math.floor(s.length * 0.95)]! };
};
const swap = process.argv.includes("--swap");
// One of each first, unmeasured, so neither pays the warm-up.
run(false, 5);
run(true, 5);
const play = swap ? stats(run(true, seconds)) : null, base = stats(run(false, seconds)), played = play ?? stats(run(true, seconds));
const f = (n: number) => n.toFixed(3);
console.log(`possessed + idle  mean ${f(base.mean)} ms  p50 ${f(base.p50)}  p95 ${f(base.p95)}`);
console.log(`played apart      mean ${f(played.mean)} ms  p50 ${f(played.p50)}  p95 ${f(played.p95)}`);
console.log(`played / base     ${(played.mean / base.mean).toFixed(3)}`);
