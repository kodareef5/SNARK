// Chrome keeps this page and its OPFS open while the test shuts down the art server.
const part = await (await fetch("/part")).json();
const events = [], arrivals = new Map();
const control = new BroadcastChannel("picture-cache-test");
control.onmessage = ({ data }) => events.push(data);
let worker, cache, fallback, slot = 0;
async function wait(read) {
  const end = performance.now() + 10000;
  while (performance.now() < end) {
    const value = await read();
    if (value) return value;
    await new Promise(done => setTimeout(done, 10));
  }
  throw new Error("Picture fixture timed out " + JSON.stringify({ cache, events }));
}
async function open(scope = "game") {
  worker?.terminate();
  events.length = 0;
  arrivals.clear();
  cache = null;
  fallback = false;
  worker = new Worker("/" + scope + "/assets-worker.js", { type: "module" });
  worker.onmessage = ({ data }) => {
    if (data.cache) cache = data.cache;
    else if (data.picturesFailed) fallback = true;
    else arrivals.set(data.slot, data);
  };
  worker.postMessage({ open: { keep: 1048576, touch: false } });
  await wait(() => cache?.mode === "disk");
}
function ask(fresh = false, side = part.picture.side) {
  const id = ++slot;
  worker.postMessage({ ask: { slot: id, url: "/art", parts: [{ ...part, picture: { side, normal: false } }], fresh, priority: 1 } });
  return id;
}
const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("parts", { create: true });
const disk = () => folder.getFileHandle(part.hash);
const read = async () => (await (await disk()).getFile()).arrayBuffer();
const sum = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), b => b.toString(16).padStart(2, "0")).join("");
async function play(fresh, side) {
  const id = ask(fresh, side);
  const result = await wait(() => arrivals.get(id));
  return { fail: result.fail, fetched: result.fetched, disk: result.disk, shown: result.data && await sum(result.data), fallback };
}
async function command(name) {
  control.postMessage(name);
  await wait(() => events.includes(name + "-ready"));
}
async function cancelled() {
  await command("hold");
  const id = ask();
  await wait(() => events.includes("decoding"));
  worker.postMessage({ cancel: id });
  control.postMessage("resume");
  await wait(() => events.includes("resumed"));
  const next = await play();
  return { next, stale: arrivals.has(id), started: events.filter(e => e === "boot").length };
}
globalThis.pictureTest = {
  open, play, cancelled, events, command, search: location.search,
  async clear() {
    worker.terminate();
    await folder.removeEntry(part.hash).catch(() => {});
  },
  async fill() {
    worker.postMessage({ keep: { mode: 1, reset: false }, fill: [{ url: "/art", part }] });
    await wait(() => cache?.totals.fillDone === 1 && cache.writing === 0);
    const bytes = await read();
    return { hash: await sum(bytes), length: bytes.byteLength, starts: events.filter(e => e === "boot").length };
  },
  async corrupt() {
    worker.terminate();
    const bytes = new Uint8Array(await read());
    bytes[0] ^= 255;
    const out = await (await disk()).createWritable();
    await out.write(bytes);
    await out.close();
  },
  async repaired() {
    return await wait(async () => {
      try { const hash = await sum(await read()); return hash.startsWith(part.hash) && hash; }
      catch { return false; }
    });
  },
};
