// The production worker with timer queries around its actual draws.
import { GlRenderer } from "../../client/shell/gl.ts";
import "../../client/shell/feed-worker.ts";

const draw = GlRenderer.prototype.draw,
  pending = [];
GlRenderer.prototype.draw = function (packet) {
  const gl = this.gl,
    ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  if (!ext) throw Error("No GPU timer available");
  while (pending.length && gl.getQueryParameter(pending[0].query, gl.QUERY_RESULT_AVAILABLE)) {
    const { query, bytes, draws, triangles, start } = pending.shift();
    if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) {
      const ms = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
      void fetch("/worker-metrics", { method: "POST", body: JSON.stringify([ms, bytes, draws, triangles, start]) });
    }
    gl.deleteQuery(query);
  }
  const query = gl.createQuery();
  gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
  try {
    return draw.call(this, packet);
  } finally {
    gl.endQuery(ext.TIME_ELAPSED_EXT);
    pending.push({
      query,
      start: performance.timeOrigin + performance.now(),
      bytes: packet.gpuBytes,
      draws: packet.drawCount,
      triangles: packet.triangles,
    });
  }
};
const post = globalThis.postMessage.bind(globalThis);
globalThis.postMessage = (message, ...args) => {
  if (message.error) void fetch("/error", { method: "POST", body: message.error });
  return post(message, ...args);
};
