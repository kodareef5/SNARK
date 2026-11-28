// Brings a grunt teammate into a SNARK world with one command: the gateway (agent/gateway.ts) and Pi with grunt as its
// extension, run together, the character connected with you as its owner. Pi needs a model login (an OpenRouter key:
// `pi` then /login). What the teammate does and says prints here; a line typed here is said to it, as its owner would
// in the game. Ctrl-C, or /quit, sends it home.
//
//   bun run grunt -- --server ws://localhost:8787/ws --owner Mako [--name Scout] [--persona cheerful]
//                    [--model openrouter/anthropic/claude-haiku-5.5]
//
// --server takes the world's page too (https://name.example/): its socket is found from it.

import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const argv = process.argv.slice(2);
const opt = (k: string, d = ""): string => {
  const i = argv.indexOf(k);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1]! : d;
};
const owners = argv.flatMap((a, i) => (a === "--owner" && argv[i + 1] ? argv[i + 1]!.split(",") : [])).map((o) => o.trim()).filter(Boolean);
const name = opt("--name", "Scout"), persona = opt("--persona"), model = opt("--model", "openrouter/anthropic/claude-haiku-5.5");
const server = socketOf(opt("--server"));
if (!server || owners.length === 0) {
  console.error("usage: bun run grunt -- --server ws://host:port/ws --owner YourName [--name Scout] [--persona cheerful] [--model …]");
  process.exit(2);
}

/** A world's socket from its socket or its page: ws://host/ws as given, or https://host/ as wss://host/ws. */
function socketOf(url: string): string {
  if (!url) return "";
  const u = new URL(url.includes("://") ? url : `ws://${url}`);
  if (u.protocol === "http:" || u.protocol === "https:") u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  if (u.pathname === "/" || u.pathname === "") u.pathname = "/ws";
  return u.toString();
}

/** A port nobody listens on, for the gateway. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
}

const root = join(import.meta.dir, "../..");
const children: ChildProcess[] = [];
const quit = (code = 0) => {
  for (const c of children) c.kill("SIGTERM");
  setTimeout(() => process.exit(code), 300);
};
process.on("SIGINT", () => (console.log(`\n${name} goes home.`), quit()));
process.on("SIGTERM", () => quit());

// The gateway: one survivor a connection, on this machine only.
const port = await freePort();
const gateway = spawn("bun", ["agent/gateway.ts", "--url", server, "--port", String(port), "--host", "127.0.0.1"], { cwd: root, stdio: ["ignore", "ignore", "pipe"] });
children.push(gateway);
await new Promise<void>((ready) => {
  createInterface({ input: gateway.stderr! }).on("line", (l) => {
    if (/grunt gateway on/.test(l)) ready();
    else if (/error|refused|closed/i.test(l)) console.log(`[gateway] ${l.slice(0, 200)}`);
  });
  gateway.on("exit", (code) => (console.error(`the gateway stopped (${code})`), quit(1)));
});

// Pi, with grunt and the game tools alone.
const tools = ["game_connect", "game_look", "game_skills", "game_do", "game_tasks", "game_stop", "game_say", "game_goal", "game_blueprints", "game_agenda"];
const state = mkdtempSync(join(tmpdir(), "grunt-agenda-"));
let pi: ChildProcess;
try {
  pi = spawn("pi", ["--mode", "rpc", "--no-session", "-ne", "-ns", "-e", root, "--tools", tools.join(","), "--model", model, "--thinking", "low"], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, GRUNT_STATE: state } });
} catch {
  console.error("Pi is not installed or not on PATH: install it, run `pi`, and /login with an OpenRouter key.");
  quit(1);
  throw new Error("no pi");
}
children.push(pi);
pi.on("error", () => (console.error("Pi would not start: is it installed and on PATH?"), quit(1)));
pi.on("exit", (code) => (console.error(`Pi stopped (${code})`), quit(1)));
pi.stdin!.on("error", () => {});
const send = (m: object) => pi.stdin!.write(JSON.stringify(m) + "\n");
let cost = 0;
let n = 0;
createInterface({ input: pi.stdout! }).on("line", (line) => {
  let e: Record<string, any>;
  try {
    e = JSON.parse(line);
  } catch {
    return;
  }
  if (e.type === "extension_ui_request" && e.method === "notify") console.log(`  ${e.message}`);
  if (e.type === "message_end" && e.message?.role === "custom") console.log(`  [game] ${String(e.message.content).replace(/^\[game\] /, "").split("\n").slice(0, 6).join(" | ").slice(0, 300)}`);
  if (e.type === "tool_execution_start" && e.toolName === "game_do") console.log(`  → ${JSON.stringify(e.args).slice(0, 160)}`);
  if (e.type === "tool_execution_start" && e.toolName === "game_say") console.log(`  ${name}: ${String(e.args?.text ?? "")}`);
  if (e.type === "message_end" && e.message?.role === "assistant") {
    cost += e.message.usage?.cost?.total ?? 0;
    if (e.message.stopReason === "error") console.log(`  [model error] ${e.message.errorMessage}`);
    const t = (e.message.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join(" ").trim();
    if (t) console.log(`${name} (thinking): ${t.slice(0, 300)}  [$${cost.toFixed(4)} so far]`);
  }
});
createInterface({ input: pi.stderr! }).on("line", (l) => {
  if (/error|401|key|login/i.test(l)) console.log(`[pi] ${l.slice(0, 200)}`);
});

const url = `ws://127.0.0.1:${port}/grunt`;
send({ id: "connect", type: "prompt", message: `/grunt connect ${url} ${name} ${owners.join(" ")}${persona ? ` persona=${persona}` : ""}` });
console.log(`${name} is joining ${server} as ${owners.join(" and ")}'s teammate. Invite ${name} to your tribe face to face, talk to it in the game, or type here. /quit sends it home.`);

createInterface({ input: process.stdin }).on("line", (l) => {
  const text = l.trim();
  if (!text) return;
  if (text === "/quit") return console.log(`${name} goes home.`), quit();
  send({ id: `say${++n}`, type: "prompt", message: `${owners[0]} (your owner, typing to you directly): ${text}`, streamingBehavior: "followUp" });
});
