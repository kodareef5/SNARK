import type { DeviceUser, DeviceView, Panel, PanelRow } from "../server/api/device.ts";
import type { ModuleContext, ModuleDef } from "../server/api/module.ts";
import { TICK_RATE } from "../shared/coords.ts";
import { fitBytes } from "../shared/net/codec.ts";
import { channelKey } from "../shared/video/source.ts";

const KIND = "core:tv_wall";
const PAGE = 8;

function tv(m: ModuleContext): void {
  const enabled = (): boolean => m.rules.on("TvEnabled");
  const sync = (d: DeviceView): void => {
    const name = d.bag.channel;
    m.screens.show(d.id, !enabled() || d.bag.on === false ? { off: true } : typeof name === "string" && name ? { channel: name } : null);
  };

  const panel = (d: DeviceView, by: DeviceUser, page = 0): Panel => {
    const title = d.name || "Wall TV";
    if (!enabled()) return { title, rows: [{ type: "text", text: "TVs are off on this server." }] };
    const names = m.screens.channels("tv"), on = d.bag.on !== false;
    const selected = typeof d.bag.channel === "string" && names.includes(d.bag.channel) ? d.bag.channel : m.screens.standing("tv");
    const status = !on ? "Switched off." : selected ? `Showing ${selected}.` : "No programme.";
    const start = Math.max(0, Math.min(page, Math.ceil(names.length / PAGE) - 1)) * PAGE;
    const rows: PanelRow[] = [];
    if (m.world.sameTribe(by.team, d.team)) {
      rows.push(
        { type: "input", action: "name", label: "Name", value: d.name, most: 24 },
        { type: "switch", action: "power", label: "Power", on },
      );
    }
    rows.push(
      { type: "text", text: status },
      { type: "button", action: "standing", label: "Show the server's channel" },
      { type: "list", action: "tune", label: "Channels", items: names.slice(start, start + PAGE).map((name) => ({ arg: channelKey(name) | 0, text: fitBytes(name, 48) })) },
    );
    if (start > 0) rows.push({ type: "button", action: "open", label: "Previous channels", arg: start / PAGE - 1 });
    if (start + PAGE < names.length) rows.push({ type: "button", action: "open", label: "More channels", arg: start / PAGE + 1 });
    return { title, rows };
  };

  const devices = m.device({
    kinds: [KIND],
    actions: ["open", "name", "power", "tune", "standing"],
    on: {
      placed: (d) => {
        d.bag.on = true;
        d.bag.channel = "";
        d.touch();
        sync(d);
      },
      resume: sync,
      panel,
      used: (d, by, action, arg, text) => {
        if (action === "open") {
          m.panel(by.pid, d.id, panel(d, by, arg));
          return "";
        }
        if (!enabled()) return "TVs are off on this server.";
        if ((action === "name" || action === "power") && !m.world.sameTribe(by.team, d.team)) return "Only its tribe may name or switch this TV.";
        if (d.readyAt > m.world.tick) return "Wait a moment before changing this TV again.";
        if (action === "tune") {
          const name = m.screens.channels("tv").find((n) => channelKey(n) === (arg >>> 0));
          if (!name) return "That channel is no longer available.";
          d.bag.channel = name;
        } else if (action === "standing") d.bag.channel = "";
        else if (action === "power") d.bag.on = d.bag.on === false;
        else if (action === "name") d.rename(text);
        d.setReady(m.world.tick + TICK_RATE);
        sync(d);
        d.touch();
        return "";
      },
    },
  });
  m.on("build.place", (e) => {
    if (e.data.kind === KIND && !enabled()) e.refuse("TVs are off on this server.");
  });
  let lastEnabled = enabled();
  m.on("server.settings", () => {
    if (lastEnabled === enabled()) return;
    lastEnabled = enabled();
    for (const d of devices.near(0, 0, Infinity)) {
      sync(d);
      d.touch();
    }
  });
}

const def: ModuleDef = {
  name: "tv",
  api: 1,
  settings: { section: "Tv", rows: [{ name: "TvEnabled", kind: "bool", default: true, public: true, live: true, doc: "Wall TVs can be placed and show their programmes." }] },
  setup: tv,
};
export default def;
