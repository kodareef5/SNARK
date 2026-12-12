// The bench's loopback-only HTTP/2 front. The shaped link sits between Chrome and this process.
import { createSecureServer } from "node:http2";
import { request } from "node:http";
import { connect } from "node:net";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";

const port = Number(process.argv[2]), host = "127.0.0.1";
const temp = mkdtempSync(join(tmpdir(), "snark-join-"));
const identity = () => {
  const key = join(temp, "local.key"), cert = join(temp, "local.pem");
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=127.0.0.1"], { stdio: "ignore" });
    return { key: readFileSync(key), cert: readFileSync(cert) };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
};
const pair = identity();
const spki = new X509Certificate(pair.cert).publicKey.export({ type: "spki", format: "der" });
const pin = createHash("sha256").update(spki).digest("base64");
function forward(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    if (k[0] === ":" || ["connection", "transfer-encoding", "keep-alive", "upgrade", "proxy-connection"].includes(k)) continue;
    out[k] = v;
  }
  return out;
}
const front = createSecureServer({ ...pair, allowHTTP1: true }, (req, res) => {
  const headers = forward(req.headers);
  headers.host = req.headers[":authority"] ?? req.headers.host;
  const up = request({ host, port, path: req.url, method: req.method, headers }, (answer) => {
    if (res.destroyed) return answer.destroy();
    res.writeHead(answer.statusCode, forward(answer.headers));
    answer.on("error", () => res.destroy()).pipe(res);
  });
  up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
  res.on("close", () => up.destroy());
  req.on("error", () => up.destroy()).pipe(up);
});
front.on("upgrade", (req, socket, head) => {
  const peer = connect(port, host, () => {
    peer.write([req.method + " " + req.url + " HTTP/1.1", ...Object.entries(req.headers).map(([k,v]) => k + ": " + v), "", ""].join("\r\n"));
    peer.write(head);
    socket.pipe(peer).pipe(socket);
  });
  socket.on("error", () => peer.destroy()).on("close", () => peer.destroy());
  peer.on("error", () => socket.destroy()).on("close", () => socket.destroy());
});
front.listen(0, host, () => console.log(JSON.stringify({ port: front.address().port, pin })));
