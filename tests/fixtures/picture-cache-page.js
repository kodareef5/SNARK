// Each fresh worker starts with empty memory and the same origin-private directory.
const part = await (await fetch("/part")).json();
let worker, cache, arrival, fallback = false;
async function wait(read) {
  const end = performance.now() + 15000;
  while (performance.now() < end) {
    const value = await read();
    if (value) return value;
    await new Promise(done => setTimeout(done, 20));
  }
  throw new Error("Asset worker timed out, cache " + JSON.stringify(cache));
}
async function open() {
  worker?.terminate();
  worker = new Worker("assets-worker.js", { type: "module" });
  cache = arrival = null;
  worker.onmessage = ({ data }) => {
    if (data.cache) cache = data.cache;
    else if (data.picturesFailed) fallback = true;
    else arrival = data;
  };
  worker.postMessage({ open: { keep: 1048576, touch: false } });
  await wait(() => cache?.mode === "disk");
}
async function ask(fresh = false) {
  arrival = null;
  worker.postMessage({ ask: { slot: 1, url: "/art", parts: [part], fresh, priority: 1 } });
  return await wait(() => arrival);
}
const mode = async value => (await fetch("/mode/" + value)).json();
const sum = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), b => b.toString(16).padStart(2, "0")).join("");
const report = async result => fetch("/result", { method: "POST", body: JSON.stringify(result) });
try {
  await open();
  worker.postMessage({ keep: { mode: 1, reset: false }, fill: [{ url: "/art", part }] });
  await wait(() => cache?.totals.fillDone === 1 && cache.writing === 0);
  const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("parts");
  const disk = () => folder.getFileHandle(part.hash);
  const stored = await (await (await disk()).getFile()).arrayBuffer();
  const afterFill = await mode("offline");
  await open();
  const play = await ask();
  if (!play.data) throw new Error("Disk play failed: " + JSON.stringify(play));
  const shown = await sum(play.data);
  const afterPlay = await mode("online");
  worker.terminate();
  const corrupt = new Uint8Array(stored.slice(0));
  corrupt[0] ^= 255;
  const write = await (await disk()).createWritable();
  await write.write(corrupt);
  await write.close();
  await open();
  const repaired = await ask();
  if (!repaired.data) throw new Error("Could not repair corrupt disk bytes: " + JSON.stringify(repaired));
  const repairedFile = await wait(async () => {
    try {
      const repairedHash = await sum(await (await (await disk()).getFile()).arrayBuffer());
      return repairedHash.slice(0, 16) === part.hash && repairedHash;
    } catch { return false; }
  });
  const afterRepair = await mode("corrupt");
  const bad = await ask(true);
  await report({ afterFill, afterPlay, afterRepair, shown, repairedFile, stored: await sum(stored), length: stored.byteLength,
    play: { length: play.data.length, disk: play.disk, fetched: play.fetched }, same: await sum(repaired.data) === shown,
    repairedBytes: repaired.fetched, failed: bad.fail, noData: bad.data === null, fallback });
} catch (error) {
  await report({ error: String(error.stack ?? error) });
} finally {
  worker?.terminate();
}
