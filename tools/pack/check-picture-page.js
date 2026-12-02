const read = async path => {
  const response = await fetch(path);
  if (!response.ok) throw new Error(path + " " + response.status);
  return response.arrayBuffer();
};

// The compact's packed mesh turns through the light twenty-five times per frame.
async function scene() {
  const gl = document.querySelector("canvas").getContext("webgl2", { antialias: false });
  if (!gl) throw new Error("WebGL2 is unavailable");
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, `#version 300 es
    layout(location=0) in vec3 position;
    uniform float seconds;
    out vec3 eye;
    void main() {
      float angle = seconds * 0.75 + float(gl_InstanceID) * 0.43;
      mat2 turn = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
      vec2 spun = turn * position.xz;
      eye = vec3(spun.x, position.y * 0.88 - spun.y * 0.48, spun.y * 0.88 + position.y * 0.48);
      vec2 tile = vec2(gl_InstanceID % 5 - 2, gl_InstanceID / 5 - 2) * 0.4;
      gl_Position = vec4(eye.xy * vec2(0.068, 0.09) + tile, eye.z * 0.1, 1.0);
    }`], [gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float;
    in vec3 eye;
    out vec4 color;
    void main() {
      vec3 normal = normalize(cross(dFdx(eye), dFdy(eye)));
      color = vec4(vec3(0.20, 0.56, 0.84) * (0.3 + 0.7 * abs(dot(normal, normalize(vec3(0.45, 0.8, 0.4))))), 1);
    }`]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const positions = await read("/positions.bin");
  const indices = await read("/indices.bin");
  for (const [target, buffer] of [[gl.ARRAY_BUFFER, positions], [gl.ELEMENT_ARRAY_BUFFER, indices]]) {
    gl.bindBuffer(target, gl.createBuffer());
    gl.bufferData(target, buffer, gl.STATIC_DRAW);
  }
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(0);
  gl.enable(gl.DEPTH_TEST);
  const seconds = gl.getUniformLocation(program, "seconds");
  let times = [], previous = 0;
  function frame() {
    const now = performance.now();
    if (previous) times.push(now - previous);
    previous = now;
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform1f(seconds, now / 1000);
    gl.drawElementsInstanced(gl.TRIANGLES, indices.byteLength / 4, gl.UNSIGNED_INT, 0, 25);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  return { times: () => times, reset: () => { times = []; previous = 0; },
    renderer: gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER), triangles: indices.byteLength / 12 * 25 };
}

function thread() {
  const worker = new Worker("/worker.js");
  return data => new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data);
    worker.onerror = e => reject(new Error(e.message));
    worker.postMessage(data);
  });
}
const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
const quantile = (v, q) => v.toSorted((a, b) => a - b)[Math.ceil(v.length * q) - 1];

async function run() {
  const samples = await (await fetch("/samples.json")).json();
  const pictures = await Promise.all(samples.map((s, i) => Promise.all([
    read("/" + i + ".avif"), s.alpha ? read("/" + i + ".alpha.avif") : null,
  ])));
  const workers = [thread(), thread()];
  await Promise.all(workers.map(w => w({ samples, pictures })));
  const animation = await scene();
  const service = {};
  const batch = async timed => {
    let next = 0;
    await Promise.all(workers.map(async w => {
      while (next < samples.length) {
        const i = next++, sample = samples[i];
        const result = await w({ i });
        if (timed) {
          const row = service[sample.role] ??= { megapixels: 0, decodeMs: 0, encodeMs: 0 };
          row.megapixels += sample.side ** 2 / 1e6;
          row.decodeMs += result.decodeMs;
          row.encodeMs += result.encodeMs;
        }
      }
    }));
  };
  await batch();
  const large = samples.map((s, i) => ({ id: s.id, i, side: s.side, bytes: pictures[i].reduce((sum, b) => sum + (b?.byteLength ?? 0), 0), runs: [] }))
    .filter(s => s.side === 2048).sort((a, b) => a.bytes - b.bytes);
  const representative = large[Math.floor(large.length / 2)];
  for (let n = 0; n < 3; n++) {
    for (const sample of large) {
      const t = performance.now();
      await workers[0]({ i: sample.i });
      sample.runs.push(performance.now() - t);
    }
  }
  const idle = [], busy = [];
  let milliseconds = 0, batches = 0;
  for (const load of [false, true, true, false]) {
    await frame();
    animation.reset();
    if (load) {
      const start = performance.now();
      do { await batch(true); batches++; } while (animation.times().length < 240);
      milliseconds += performance.now() - start;
      await frame();
    } else {
      while (animation.times().length < 240) await frame();
    }
    (load ? busy : idle).push(...animation.times());
  }
  // Only the completed worker blocks leave the page for the independent decoder, outside every timed phase.
  for (let i = 0; i < samples.length; i++) {
    const { blocks } = await workers[0]({ i });
    const response = await fetch("/blocks/" + i, { method: "POST", body: blocks });
    if (!response.ok) throw new Error(await response.text());
  }
  return { service, decoder: "WebCodecs ImageDecoder + VideoFrame.copyTo", renderer: animation.renderer, triangles: animation.triangles, browser: navigator.userAgent,
    mpxPerSecond: samples.reduce((px, s) => px + s.side ** 2, 0) * batches / (1000 * milliseconds),
    singleMs: quantile(representative.runs, 0.5), singleSample: representative.id, singles: large.map(s => ({ id: s.id, bytes: s.bytes, medianMs: quantile(s.runs, 0.5) })),
    baselineP99: quantile(idle, 0.99), loadedP99: quantile(busy, 0.99), baselineFrames: idle.length, loadedFrames: busy.length, batches };
}
try {
  const result = await run();
  await fetch("/done", { method: "POST", body: JSON.stringify({ result }) });
} catch (e) {
  await fetch("/done", { method: "POST", body: JSON.stringify({ error: String(e.stack ?? e) }) });
}
