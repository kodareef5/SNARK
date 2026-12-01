// An agent that plays, driven in process: its tools are called over the protocol while the harness runs the world.

import { afterAll, expect, test } from "bun:test";
import { TICK_RATE } from "../../shared/coords.ts";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileUrl, loadKey, parseArgs } from "../../agent/main.ts";
import { INVALID_PARAMS, INVALID_REQUEST, LEGACY, MODERN, NO_METHOD, PARSE_ERROR, UNSUPPORTED_VERSION, type Answer } from "../../agent/mcp.ts";
import { Agent } from "../../agent/tools.ts";
import { V_FOOD } from "../../shared/sim/vitals.ts";
import { play } from "../fixtures/agent.ts";

const dir = mkdtempSync(join(tmpdir(), "snark-agent-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("the protocol: a malformed line gets the parse error, a notification gets nothing, and what is not there is said not to be", async () => {
  const p = play();
  expect(JSON.parse((await p.line("{not json"))!)).toEqual({ jsonrpc: "2.0", id: null, error: { code: PARSE_ERROR, message: "Parse error" } });
  expect(JSON.parse((await p.line("[]"))!).error.code).toBe(INVALID_REQUEST);
  expect(JSON.parse((await p.line('{"id":4,"method":"ping"}'))!)).toMatchObject({ id: 4, error: { code: INVALID_REQUEST } });
  expect(await p.line('{"jsonrpc":"2.0","method":"notifications/initialized"}')).toBeNull();
  expect(await p.line("")).toBeNull();
  expect(JSON.parse((await p.line('{"jsonrpc":"2.0","id":"a","method":"ping"}'))!)).toEqual({ jsonrpc: "2.0", id: "a", result: {} });

  expect(await p.line('{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":99}}')).toBeNull();

  // The handshake of the revisions before 2026-07-28.
  const hello = await p.ask("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "0" } });
  expect(hello!.result).toMatchObject({ protocolVersion: "2025-03-26", capabilities: { tools: {}, resources: {} }, serverInfo: { name: "snark" } });
  expect((await p.ask("initialize", { protocolVersion: "1999-01-01" }))!.result.protocolVersion).toBe(LEGACY[0]);
  expect((await p.ask("prompts/list"))!.error!.code).toBe(NO_METHOD);
  expect((await p.ask("tools/call", { name: "fly", arguments: {} }))!.error!.code).toBe(INVALID_PARAMS);
  expect((await p.ask("tools/call", { name: "say" }))!.result.isError).toBe(true);
  // Every tool says what it takes, what it answers, and whether it only looks.
  const tools = (await p.ask("tools/list"))!.result.tools;
  for (const tool of tools) {
    expect([typeof tool.name, tool.description.length > 20, tool.inputSchema.type, tool.outputSchema.type, tool.outputSchema.required]).toEqual(["string", true, "object", "object", ["state"]]);
    expect(typeof tool.annotations.readOnlyHint).toBe("boolean");
  }
  expect(tools.filter((t: { annotations: { readOnlyHint: boolean } }) => t.annotations.readOnlyHint).map((t: { name: string }) => t.name)).toEqual(["observe", "status"]);

  // A request of 2026-07-28 carries its version in _meta and is answered on its own, saying what kind of result it is and who answered.
  const meta = { "io.modelcontextprotocol/protocolVersion": MODERN[0], "io.modelcontextprotocol/clientCapabilities": {} };
  const found = await p.ask("server/discover", { _meta: meta });
  expect(found!.result).toMatchObject({ resultType: "complete", supportedVersions: [...MODERN, ...LEGACY], capabilities: { tools: {}, resources: {} }, cacheScope: "public", _meta: { "io.modelcontextprotocol/serverInfo": { name: "snark" } } });
  expect((await p.ask("tools/list", { _meta: meta }))!.result).toMatchObject({ resultType: "complete", ttlMs: 3600000, tools });
  expect((await p.ask("tools/list", { _meta: { ...meta, "io.modelcontextprotocol/protocolVersion": "1900-01-01" } }))!.error).toEqual({ code: UNSUPPORTED_VERSION, message: "Unsupported protocol version", data: { supported: [...MODERN, ...LEGACY], requested: "1900-01-01" } });
  expect((await p.ask("tools/list", { _meta: { "io.modelcontextprotocol/protocolVersion": MODERN[0] } }))!.error!.code).toBe(INVALID_PARAMS);

  // An answer is the same object as structured content and as text.
  const said = (await p.ask("tools/call", { name: "status", arguments: {}, _meta: meta }))!.result;
  expect([said.resultType, said.isError, JSON.parse(said.content[0].text)]).toEqual(["complete", false, said.structuredContent]);

  // Resources: the guide, and what is made of what and where.
  const listed = (await p.ask("resources/list"))!.result.resources.map((r: { uri: string }) => r.uri);
  expect(listed).toEqual(["snark://guide", "snark://recipes", "snark://items", "snark://creatures"]);
  const recipes = JSON.parse((await p.ask("resources/read", { uri: "snark://recipes" }))!.result.contents[0].text);
  expect(recipes.pick).toMatchObject({ needs: { stone: 1, wood: 1, thatch: 10 }, at: "hands", level: 1, known: false });
  expect((await p.ask("resources/read", { uri: "snark://nothing" }))!.error).toMatchObject({ code: INVALID_PARAMS, data: { uri: "snark://nothing" } });
  const creatures = JSON.parse((await p.ask("resources/read", { uri: "snark://creatures" }))!.result.contents[0].text);
  expect(creatures.tek_parasaur).toMatchObject({ saddle: "saddle_parasaur", tames: true });
  expect(creatures.raptor).toMatchObject({ temper: "hunts", tames: true });
});

test("a long call tells its progress each second when asked, and a cancelled one stops and is owed no answer", async () => {
  const p = play();
  const reply = (await p.ask("tools/call", { name: "go_to", arguments: { x: 256, z: 180, wait_s: 3 }, _meta: { progressToken: "w" } }))!;
  expect(reply.result.structuredContent).toMatchObject({ state: "running", task: "go_to" });
  const told = p.notes.filter((n) => n.method === "notifications/progress");
  expect(told.length).toBeGreaterThanOrEqual(2);
  for (const n of told) expect(n.params).toMatchObject({ progressToken: "w", total: 3 });
  expect(told.map((n) => n.params.progress)).toEqual([...told.map((n) => n.params.progress)].sort((a, b) => a - b));
  expect(told[0].params.message).toContain("go_to");
  await p.call("cancel");

  // The client gives up on a walk: the walk stops where it is, and the request gets no answer.
  let answered: string | null | undefined;
  void p.line(JSON.stringify({ jsonrpc: "2.0", id: 77, method: "tools/call", params: { name: "go_to", arguments: { x: 256, z: 180, wait_s: 50 } } })).then((r) => (answered = r));
  p.run(1000);
  expect(p.agent.controller.busy).toBe("go_to");
  expect(await p.line(JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 77, reason: "test" } }))).toBeNull();
  p.run(200);
  await new Promise((r) => setImmediate(r));
  expect([p.agent.controller.busy, answered]).toEqual([null, null]);
  expect(await p.call("status")).toMatchObject({ state: "blocked", reason: "cancelled", task: "go_to" });
});

test("the key that owns the name is made once, for its owner alone, and the arguments are checked", () => {
  const key = loadKey(dir, "Scout");
  expect(key.length).toBe(16);
  const file = join(dir, "agent-Scout.key");
  expect(readFileSync(file, "utf8")).toMatch(/^[0-9a-f]{32}\n$/);
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(loadKey(dir, "Scout")).toEqual(key);
  expect(loadKey(dir, "Other")).not.toEqual(key);

  expect(parseArgs(["--url", "wss://play.example/ws", "--name", "Scout", "--console"])).toEqual({ url: "wss://play.example/ws", name: "Scout", console: true });
  expect(parseArgs(["--name", "Scout"])).toEqual({ url: "ws://localhost:8787/ws", name: "Scout", console: false });
  for (const bad of [[], ["--name", "../x"], ["--name", "Scout", "--url", "http://x"], ["--name"], ["--fly"]]) expect(typeof parseArgs(bad)).toBe("string");
  expect(fileUrl("ws://localhost:8787/ws", "assets/manifest.json")).toBe("http://localhost:8787/assets/manifest.json");
  expect(fileUrl("wss://play.example/ws", "map.json")).toBe("https://play.example/map.json");
});

test("say is heard by another survivor, the sixth line at once is refused, and the console is a tool only when asked for", async () => {
  const p = play();
  const bo = p.h.join("bo");
  p.run(300);
  expect(await p.call("say", { channel: "global", text: "anyone about?" })).toEqual({ state: "done", said: "anyone about?" });
  expect(bo.log.map((l) => l.text)).toContain("Scout: anyone about?");
  expect(await p.call("say", { channel: "tribe", text: "hello" })).toMatchObject({ state: "blocked", reason: "You are not in a tribe." });
  expect((await p.call("say", { channel: "shout", text: "hello" })).state).toBe("refused");
  for (let n = 0; n < 3; n++) expect((await p.call("say", { channel: "local", text: `line ${n}` })).state).toBe("done");
  expect(await p.call("say", { channel: "local", text: "one too many" })).toMatchObject({ state: "refused" });
  expect(bo.log.some((l) => l.text.includes("one too many"))).toBe(false);
  // What others say is told with the next status, once.
  bo.chat(2, "over here");
  p.run(300);
  expect((await p.call("status")).heard).toContain("[global] bo: over here");
  expect((await p.call("status")).heard).toEqual([]);
  p.run(2000);
  expect((await p.call("say", { channel: "local", text: "and again" })).state).toBe("done");

  expect((await p.ask("tools/list"))!.result.tools.map((t: { name: string }) => t.name)).toContain("console");
  expect(await p.call("console", { line: "enablecheats" })).toEqual({ state: "done", lines: ["cheats enabled"] });
  const plain = play({}, {});
  expect((await plain.ask("tools/list"))!.result.tools.map((t: { name: string }) => t.name)).not.toContain("console");
  expect((await plain.ask("tools/call", { name: "console", arguments: { line: "enablecheats" } }))!.error!.code).toBe(INVALID_PARAMS);
  expect(plain.s.admin).toBe(false);
});

test("status tells what is carried, eat feeds, craft makes what is known, and move_item moves a stack", async () => {
  const p = play();
  expect((await p.call("console", { line: "enablecheats" })).state).toBe("done");
  // The server takes a line every 200 ms: lines asked sooner wait their turn and are all taken, in order.
  const tick = p.h.world.tick;
  for (const line of ["give berry 10", "give stone 3", "give wood 3", "give thatch 30"]) expect((await p.call("console", { line })).lines).toEqual([`gave ${line.split(" ")[2]} core:${line.split(" ")[1]}`]);
  expect((p.h.world.tick - tick) / TICK_RATE).toBeGreaterThanOrEqual(0.6);
  let status = await p.call("status");
  expect(status).toMatchObject({ state: "done", self: { x: 256, z: 240, facing: "N", alive: true, health: [100, 100], food: [100, 100], level: 1, held: null } });
  expect(status.inventory).toEqual([[0, "berry", 10], [1, "stone", 3], [2, "wood", 3], [3, "thatch", 30]]);

  p.h.host.survival.add(p.rec, V_FOOD, -30);
  const ate = await p.call("use_item", { item: "berry" });
  expect(ate).toMatchObject({ state: "done", used: "berry", self: { food: [71, 100] } });
  expect(await p.call("use_item", { item: "stone" })).toMatchObject({ state: "blocked" });
  expect(await p.call("use_item", { item: "meat" })).toEqual({ state: "refused", reason: "you carry no meat" });

  // Nothing is made before its engram is learned. A pick's costs nothing, and a hatchet's takes a level this survivor has not reached.
  expect(await p.call("craft", { recipe: "pick" })).toEqual({ state: "refused", reason: "you have not learned pick: it takes level 1 and 0 engram points, and learn: true spends them" });
  expect(await p.call("craft", { recipe: "pick", learn: true })).toEqual({ state: "done", item: "pick", made: 1 });
  expect(p.h.host.items.inv(p.rec).total(p.id("pick"))).toBe(1);
  expect((await p.call("craft", { recipe: "hatchet", learn: true })).reason).toBe("could not learn hatchet (level 2, 3 points): not enough points, level or ingredients");
  // There is enough left for two more.
  expect(await p.call("craft", { recipe: "pick", count: 5 })).toEqual({ state: "blocked", item: "pick", made: 2, reason: "the ingredients ran out", needs: { stone: 1, wood: 1, thatch: 10 } });
  expect(await p.call("craft", { recipe: "pick" })).toMatchObject({ state: "blocked", needs: { stone: 1, wood: 1, thatch: 10 } });
  expect((await p.call("craft", { recipe: "boulder" })).state).toBe("refused");

  status = await p.call("status");
  const pick = (status.inventory as [number, string, number, string?][]).find((row) => row[1] === "pick")!;
  expect(pick[3]).toBe("60 uses left");
  const hotbar = (status.hotbar_slots as number[])[0]!;
  expect(await p.call("move_item", { from: "self", slot: pick[0], to: "self", to_slot: hotbar })).toMatchObject({ state: "done", moved: "pick", to_slot: hotbar, left: 0 });
  expect(p.h.host.items.inv(p.rec).item[hotbar]).toBe(p.id("pick"));
  expect((await p.call("move_item", { from: "self", slot: 0, to: "box" })).state).toBe("refused");
  expect((await p.call("move_item", { from: "self", slot: 39, to: "self", to_slot: 0 })).state).toBe("refused");
  expect(p.h.host.items.audit()).toEqual([]);
});

/** The letter observe shows for the square that holds (x, z), found the way its `map` line tells a reader to. */
function letterAt(seen: Answer, x: number, z: number): string {
  const [, cell, x0, z0] = /square of (\d+) m\. The top left one is centred on x ([\d.]+), z ([\d.]+)\./.exec(seen.map as string)!.map(Number);
  return (seen.grid as string[])[Math.round((z0! - (Math.floor(z / cell!) + 0.5) * cell!) / cell!)]![Math.round((x0! - (Math.floor(x / cell!) + 0.5) * cell!) / cell!)]!;
}

test("observe shows the house with its doorway, the pool and the slopes, and lists what is near by id", async () => {
  const p = play();
  const wide = await p.call("observe", { radius: 96, cell: 4 });
  expect((wide.grid as string[]).length).toBe(49);
  // Itself, the pool, the cliff at the side of the slopes' plateau, and open ground.
  expect([letterAt(wide, 256, 240), letterAt(wide, 172, 256), letterAt(wide, 243, 310), letterAt(wide, 256, 200)]).toEqual(["@", "~", "^", "."]);
  // The 24 m wall is 0.2 m thick and stands on the line between two squares. It shows whole.
  for (let x = 277; x < 300; x += 4) expect(letterAt(wide, x, 262.05)).toBe("#");
  const usual = await p.call("observe");
  expect((usual.grid as string[]).length).toBe(33);
  expect(JSON.stringify(usual).length).toBeLessThan(1800);
  // A letter of 1 m shows no further than 32 m, whatever is asked.
  expect(((await p.call("observe", { radius: 96, cell: 1 })).grid as string[]).length).toBe(65);
  expect((await p.call("observe", { cell: 3 })).state).toBe("refused");

  await p.call("console", { line: "enablecheats" });
  p.run(200);
  await p.call("console", { line: "tp 239 262" });
  const grazer = p.h.host.spawnCreature("core:parasaur", 243, 264, 3);
  const box = p.h.world.structs.add(p.id("storage_box"), 233.5, 0.3125, 262.5, 0, p.rec.team, 500);
  const bo = p.h.join("bo");
  p.run(600);
  const near = await p.call("observe", { radius: 32, cell: 1 });
  // South wall, doorway, inside, west wall, and the ground outside it.
  expect([[240.5, 270.2], [237.5, 270.2], [239.5, 273.5], [236.2, 273.5], [235.5, 273.5]].map(([x, z]) => letterAt(near, x!, z!))).toEqual(["#", ".", ".", "#", "."]);
  const ents = p.h.world.ents;
  const [seen] = near.creature as [string, string, number, number, number, string, string, string][];
  expect([seen![0], seen![1], seen![6], seen![7], (near.creature as unknown[]).length]).toEqual([`e${grazer}`, "parasaur", "level 3", "wild", 1]);
  expect(Math.hypot(seen![2] - ents.x[grazer]!, seen![3] - ents.z[grazer]!)).toBeLessThan(1.5);
  expect(letterAt(near, seen![2], seen![3])).toMatch(/c|@/);
  expect(near.box).toEqual([[`s${box}`, "storage_box", 234, 263, 6, "E"]]);
  expect(near.player).toEqual([[`e${p.h.ent(bo)}`, "bo", 256, 240, 28, "SW"]]);
  expect([letterAt(near, 233.5, 262.5), letterAt(near, 239, 262), letterAt(near, 250, 262)]).toEqual(["B", "@", "#"]);
  expect(near.tree).toBeUndefined();

  // Among the trees every id names the node the server has in that slot.
  p.run(200);
  await p.call("console", { line: "tp 252 150" });
  p.run(600);
  const woods = await p.call("observe", { radius: 24, cell: 1 });
  const trees = woods.tree as [string, number, number, number, string][];
  expect(trees.length).toBeGreaterThan(4);
  for (const [id, x, z, far] of trees) {
    const [chunk, slot] = id.slice(1).split(".").map(Number);
    const t = p.h.world.nodeField!.store.chunks[chunk!]!;
    expect([p.h.world.nodeField!.standing(chunk!, slot!), Math.round(t.x[slot!]!), Math.round(t.z[slot!]!)]).toEqual([p.id("tree"), x, z]);
    expect(letterAt(woods, t.x[slot!]!, t.z[slot!]!)).toBe("T");
    expect(far).toBe(Math.round(Math.hypot(t.x[slot!]! - 252, t.z[slot!]! - 150)));
  }
  expect(trees.map((t) => t[3])).toEqual(trees.map((t) => t[3]).sort((a, b) => a - b));
  expect((woods.rock as unknown[]).length).toBeGreaterThan(0);
  expect((woods.bush as unknown[]).length).toBeGreaterThan(0);
});

test("commands go out no faster than ten a second", async () => {
  const p = play();
  const answers = await Promise.all(Array.from({ length: 12 }, () => p.call("use_item", { item: "berry" })));
  // None carries food, so each is refused before anything is sent, and the pace is not spent.
  expect(answers.every((a) => a.reason === "you carry no berry")).toBe(true);
  p.h.host.items.mint(p.rec, p.id("berry"), 30);
  p.run(100);
  const eaten = await Promise.all(Array.from({ length: 12 }, () => p.call("use_item", { item: "berry" })));
  expect(eaten.filter((a) => a.state === "done").length).toBe(10);
  expect(eaten.filter((a) => a.state === "refused").length).toBe(2);
  expect(p.h.host.items.inv(p.rec).total(p.id("berry"))).toBe(20);
});

test("a call left waiting when the server goes is answered, and so is every call after", async () => {
  const p = play();
  const walking = p.call("go_to", { x: 256, z: 200 });
  p.run(500);
  p.h.ends[0]!.peer.close();
  expect(await walking).toEqual({ state: "refused", reason: "not connected: the connection closed" });
  expect(await p.call("status")).toEqual({ state: "refused", reason: "not connected: the connection closed" });
  expect((await p.ask("tools/list"))!.result.tools.length).toBe(p.agent.list().length);
});

test("a server that lets in only signed-in browsers refuses the agent, and its tools say why in words", async () => {
  const p = play();
  expect(p.h.host.setSetting("SignIn", "discrod")).toBe("");
  const s = p.h.join("Bot", {}, { manual: true });
  const agent = new Agent(s, {});
  p.h.run(500, (now) => agent.tick(now));
  expect(s.state).toBe("closed");
  expect(await agent.call("status", {})).toEqual({ state: "refused", reason: "not connected: the server lets in only survivors signed in on its sign-in page in a browser, which a program cannot do" });
});
