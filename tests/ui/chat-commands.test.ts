import { expect, test } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import { ChatState, chatHelp } from "../../client/core/ui/chat.ts";
import { TEXT_CONSOLE, TEXT_GLOBAL, TEXT_NOTICE } from "../../shared/net/protocol.ts";

test("a chat line that begins with a slash is a command: /help says the keys there and then, any other is the console's line, answered in the box", () => {
  const sent: string[] = [], said: string[] = [];
  const log: { channel: number; text: string }[] = [];
  const s = {
    serverTick: 100, state: "active", log, logVersion: 0, motdSeconds: 20, globalChat: true, tribe: { name: "" },
    text: (line: string) => (sent.push(line), 1),
    chat: (_channel: number, line: string) => (said.push(line), 1),
  };
  const session = s as unknown as ClientSession;
  const chat = new ChatState();
  const type = (line: string): void => { chat.begin(TEXT_GLOBAL, session); chat.edit(line); chat.submit(session); };
  const answer = (text: string): void => { log.push({ channel: TEXT_CONSOLE, text }); s.logVersion++; chat.absorb(session); };

  // /help alone is answered by the client: nothing is sent or said, and its lines are notices that stay a while.
  type("/help");
  expect([chat.open, sent, said]).toEqual([false, [], []]);
  expect(chat.lines.length).toBeGreaterThan(1);
  expect(chat.lines.every((l) => l.channel === TEXT_NOTICE && l.text.length > 0 && l.hold >= 10 * 30)).toBe(true);
  expect(chat.lines.some((l) => l.text.includes("/"))).toBe(true);
  const keys = ["I opens the inventory", "Shift+I Craft", "P Survivor", "Shift+P Engrams", "\\ Tribe", "[ and ] step through the tabs", "; the actions: 1 whistles, 2 kit", "a digit picks", "Shift+R back", "G makes one", "Backspace stops"];
  expect(keys.filter((k) => !chat.lines.some((l) => l.text.includes(k)))).toEqual([]);
  const watch = chat.lines.find(l => l.text.includes("Parasaur"))!.text;
  for (const word of ["Hold E", "wheel", "inventory", "Watch tribes"]) expect(watch).toContain(word);
  // One line of Sir. EE: what he does, the keys to his screen, and the console's words.
  const ee = chat.lines.filter((l) => l.text.includes("Sir. EE")).map((l) => l.text);
  expect(ee.length).toBe(1);
  expect(["F2 then 2 opens Sir. EE", "/ee go <pin>", "/ee home", "/ee store", "/ee sort", "/ee then", "/ee stop", "/ee resume", "/ee gather", "/ee queue", "WASD or Space"].filter((k) => !ee[0]!.includes(k))).toEqual([]);
  const guide = chat.lines.length;

  // Any other is the console's line without the slash, and what the console answers shows in the box, a line a row.
  type("/help give");
  expect([sent, said]).toEqual([["help give"], []]);
  answer("give <item> [n]\nPut an item in your inventory. (cheat)");
  expect(chat.lines.slice(guide).map((l) => [l.channel, l.text])).toEqual([[TEXT_NOTICE, "give <item> [n]"], [TEXT_NOTICE, "Put an item in your inventory. (cheat)"]]);

  // The console's lines at any other time are the console's alone.
  s.serverTick += 10 * 30;
  answer("saved");
  expect(chat.lines.length).toBe(guide + 2);

  // A slash alone is /help; a line with no slash is talk.
  type("/");
  expect(chat.lines.length).toBe(guide * 2 + 2);
  type("hello, island");
  expect([sent, said]).toEqual([["help give"], ["hello, island"]]);
});

test("/help before its text has come is said once it has; a failed fetch says so", async () => {
  const lines = chatHelp.code!, late = chatHelp as unknown as { load: () => Promise<readonly string[]> }, load = late.load;
  const s = { serverTick: 100, state: "active", log: [], logVersion: 0, motdSeconds: 20, globalChat: true, tribe: { name: "" }, text: () => 1, chat: () => 1 };
  const session = s as unknown as ClientSession;
  const chat = new ChatState();
  const help = (): void => { chat.begin(TEXT_GLOBAL, session); chat.edit("/help"); chat.submit(session); };
  try {
    chatHelp.code = null;
    // The text is asked for as the command is typed. Until it comes nothing is said.
    help();
    chat.absorb(session);
    expect(chat.lines).toEqual([]);
    await Bun.sleep(0);
    s.serverTick = 130;
    chat.absorb(session);
    chat.absorb(session);
    expect(chatHelp.code as unknown).toBe(lines);
    expect(chat.lines.map((l) => [l.channel, l.text, l.at])).toEqual(lines.map((text) => [TEXT_NOTICE, text, 130]));
    // Once it has come /help answers there and then.
    help();
    expect(chat.lines.length).toBe(lines.length * 2);
    // A fetch that fails says so once, and the next /help asks again.
    chatHelp.code = null;
    chat.lines.length = 0;
    late.load = () => Promise.reject(new Error("offline"));
    help();
    await Bun.sleep(0);
    chat.absorb(session);
    chat.absorb(session);
    expect(chat.lines.map((l) => l.text)).toEqual(["The help could not be fetched. Say /help to try again."]);
    late.load = load;
    help();
    await Bun.sleep(0);
    chat.absorb(session);
    expect(chat.lines.map((l) => l.text).slice(1)).toEqual([...lines]);
  } finally {
    late.load = load;
    chatHelp.code = lines;
  }
});
