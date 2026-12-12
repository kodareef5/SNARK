// Routes for panels that share a screen, plus local sample sessions for uncommon game states.
import { MODE_WALK } from "../../shared/sim/character.ts";
import { castWorld, HIT_NONE, rayHit } from "../../shared/world/ray.ts";
import { key0, key1 } from "../../shared/world/lattice/module.ts";
import { FORM_LAYERS, SLOT_CLASSES } from "../../shared/world/lattice/forms.ts";
import { ALL_FORMS } from "../../content/building/forms.ts";
import { TURRET_MODELS } from "../../shared/content/turret-models.ts";
import type { PanelSession } from "./panel-session.ts";
import {
  CHOOSE_ARRIVED,
  CHOOSE_DIED,
  CHOOSE_TRAVEL,
  CMD_SELECT,
  OWN_RESPAWN,
  SESSION_DEAD,
  TEXT_GLOBAL,
} from "../../shared/net/protocol.ts";
import { STRUCT_NAME, STRUCT_PIN, STRUCT_USE } from "../../shared/world/upkeep.ts";

interface State {
  setup: string;
  visible: string;
}

const drawn = (key: number) => "!!document.querySelector('[data-k=\"" + key + "\"]')";
const shown = (text: string) => "document.body.innerText.toLowerCase().includes(" + JSON.stringify(text.toLowerCase()) + ")";
const visible = (name: string) => "snarkTrip.app.ui.opened(" + JSON.stringify(name) + ")";
const states: Record<string, State> = {};
function add(id: string, setup: string, marker: string) {
  states[id] = { setup, visible: marker };
}

for (const [tab, id] of ["display", "audio", "input", "interface", "storage-settings"].entries()) {
  add(id, `ui.pressKey("KeyO");ui.settings.tab=${tab};ui.settings.page=0`, visible("menu") + " && " + drawn(2300));
}
for (const [device, id] of ["keyboard", "controller", "touch-help"].entries()) {
  add(id, `menu.escape(ui.ctx);menu.help=true;menu.helpDevice=${device}`, visible("menu") + " && " + shown("controls"));
}
for (const [tab, id] of ["stats", "engrams", "hand-crafting"].entries()) {
  add(id, `ui.pressKey("KeyP");screen("character").selectTab(${tab})`, visible("character") + " && " + drawn(1101));
}

const pack = 'ui.pressKey("KeyI");const inv=s.inventory, p=screen("inventory");';
add(
  "item",
  pack + "p.card.deeper(inv,inv.item.findIndex(x=>x>0))",
  visible("inventory") + " && snarkTrip.app.ui.screen('inventory').card.depth===1",
);
add(
  "hotkey",
  pack + "const n=inv.item.findIndex(x=>x>0);p.card.deeper(inv,n);p.card.deeper(inv,n)",
  visible("inventory") + " && snarkTrip.app.ui.screen('inventory').card.depth===2",
);
const structure = (kind: string) =>
  `const k=reg.index.get("core:${kind}"), ref=s.world.structs.add(k,s.own.x+.6,s.own.y+reg.halfY[k],s.own.z+2,0,7,reg.maxHp[k]);const p=screen("structure");p.begin(ref);`;
add("structure", structure("storage_large"), visible("structure"));
add("structure-name", structure("bed") + "p.pad=" + STRUCT_NAME + ";p.typed='Beach camp'", visible("structure") + " && " + shown("name"));
add("set-pin", structure("storage_large") + "p.pad=" + STRUCT_PIN, visible("structure") + " && " + shown("pin"));
add("enter-pin", structure("storage_large") + "p.pad=" + STRUCT_USE, visible("structure") + " && " + shown("pin"));

for (const [id, mode] of [
  ["map-peek", "peek"],
  ["map-tools", "tools"],
  ["atlas", "atlas"],
  ["pins", "mark"],
  ["edit-pin", "mark"],
]) {
  add(
    id!,
    `const m=screen("map");m.show();m.mode="${mode}";` + (id === "edit-pin" ? "m.pins.typing=true;m.pins.edit('Beach camp');" : ""),
    visible("map") + " && " + drawn(951),
  );
}
add("emotes", 'ui.pressKey("KeyZ")', visible("emotes") + " && " + drawn(3701));
add("chat", "ui.chat.begin(" + TEXT_GLOBAL + ",s)", "snarkTrip.app.ui.chat.open && !!document.querySelector('input')");
add(
  "talk",
  's.talk={serial:31,speaker:9,name:"Rosa",line:"What will it be?",options:[{label:"Jerky",short:false},{label:"Bye.",short:false}]}',
  drawn(43301),
);
add(
  "creature-name",
  's.tamed.push({kind:reg.index.get("core:parasaur"),level:15,te:91,id:7})',
  visible("naming") + " && " + shown("parasaur"),
);
add("travel", 'screen("travel").openAt(0)', visible("travel") + " && " + drawn(6001));
add("console", 'ui.pressKey("Backquote")', "snarkTrip.app.ui.console.open");
add("creative", "menu.escape(ui.ctx);menu.creative=true;s.admin=false", visible("menu") + " && " + shown("creative"));
add("sundial", "menu.escape(ui.ctx);menu.creative=true;s.admin=true", visible("menu") + " && " + shown("sundial"));

for (const [tab, id] of ["creator-look", "creator-body", "creator-face"].entries()) {
  add(id, `s.remaking=true;screen("creator").tab=${tab}`, visible("creator") + " && " + shown("look"));
}
for (const [id, reason, words] of [
  ["respawn", CHOOSE_DIED, "Return to life"],
  ["bed-travel", CHOOSE_TRAVEL, "Travel to"],
  ["arrival", CHOOSE_ARRIVED, "Arrive at"],
] as const) {
  add(
    id,
    `s.sessionState=${SESSION_DEAD};s.choosing=${reason};s.respawnPoints.splice(0,s.respawnPoints.length,{id:0,name:"South Beach",x:326,z:230,readyAt:0},{id:4,name:"Beach camp",x:301,z:259,readyAt:0});s.placesList++`,
    shown(words),
  );
}
const creature = {
  taming: false,
  owned: true,
  level: 15,
  progress: 1,
  te: 0.91,
  torpor: 0,
  food: 0.74,
  id: 7,
  points: 1,
  stance: 1,
  following: true,
  wandering: false,
  saddled: true,
  breeds: true,
  mating: false,
  female: true,
  stage: 3,
  maturity: 1,
  mate: 0,
  wait: 0,
};
const openBox = (kind: string, name: string, takeOnly = false) => `
const inv=new s.inventory.constructor(32);
for(const [i,[id,n]] of [["fiber",28],["thatch",18],["wood",6],["stone",12],["hide",14]].entries())inv.set(i,reg.index.get("core:"+id),n,0,0,0);
s.open={name:${JSON.stringify(name)},inventory:inv,kind:reg.index.get("core:${kind}")??0,takeOnly:${takeOnly}};
screen("inventory").show();`;
add("storage", openBox("storage_large", "Storage box"), visible("inventory") + " && " + shown("storage"));
add("supply-drop", openBox("crate", "Supply drop", true), visible("inventory") + " && " + shown("supply drop"));
add("corpse", openBox("corpse", "Survivor's belongings"), visible("inventory") + " && " + shown("belongings"));
add("tame", openBox("parasaur", "Parasaur") + "s.subject=" + JSON.stringify(creature), visible("inventory") + " && " + shown("parasaur"));
add(
  "breeding",
  openBox("parasaur", "Parasaur") + "s.subject=" + JSON.stringify({ ...creature, stage: 1, maturity: 0.47, saddled: false, points: 0 }),
  visible("inventory") + " && " + shown("parasaur"),
);
const station = (id: string, kind: string, label: string) =>
  add(
    id,
    openBox(kind, label) + `s.station={kind:reg.index.get("core:${kind}"),ref:7,out:0,lanes:[],jobs:[]}`,
    visible("inventory") + " && " + shown(label),
  );
station("station-inventory", "smithy", "Smithy");
station("powered-station", "fabricator", "Fabricator");
station("processing", "forge", "Refining forge");
station("cooking-pot", "cooking_pot", "Cooking pot");
add(
  "drone-rack",
  'Object.assign(s.airSupport,{pod:1,pods:[{id:1,ent:0,hitched:false,open:1,slots:3,selected:0,x:0,y:0,z:0,yaw:0}]});screen("air").open=true',
  visible("air") + " && " + drawn(43131),
);
add("hud", "", "snarkTrip.app.ui.playingField");

const gear = (wardrobe: boolean) =>
  pack +
  `const slot=${wardrobe ? "inv.wardrobe" : "inv.armor"};p.held=slot;p.heldBox=0;
if(p.pack)p.pack.tab+=2;if(p.scope)p.scope.wardrobe=${wardrobe};`;
add("equipment", gear(false), visible("inventory") + " && (" + shown("armor") + "||" + shown("worn") + ")");
add("wardrobe", gear(true), visible("inventory") + " && (" + shown("wardrobe") + " || " + shown("clothes") + ")");
add(
  "blueprint",
  pack +
    "const index=inv.flags.findIndex(x=>(x&1)===1);p.heldBox=0;p.held=index;if(p.pack){p.pack.selected=index;p.pack.tab+=2;}if(p.scope&&p.card)p.card.deeper(inv,index)",
  visible("inventory") + " && " + shown("blueprint"),
);

const docks: Record<string, string> = {
  "field-menu": "emblem",
  "field-actions": "actions",
  moves: "moves",
  kit: "kit",
  whistles: "whistles",
  "quick-gestures": "gestures",
  "touch-wheel": "emblem",
};
for (const [id, name] of Object.entries(docks)) add(id, "", "snarkTrip.app.ui.screen('dock').page===" + JSON.stringify(name));
add("shelf", "", "snarkTrip.app.ui.screen('dock').rims?.mode==='bottom'");
add("vitals", "", visible("vitals") + " && " + drawn(18502));
const debugTabs = ["timeline", "frame", "network", "log", "shots", "assets", "server", "audio"];
for (const tab of debugTabs) add("debug-" + tab, "", `snarkTrip.app.ui.debug?.open && snarkTrip.app.ui.debug.tabs[snarkTrip.app.ui.debug.tab].name.toLowerCase()==="${tab}"`);

add("hammer", "", drawn(8201));
add("templates", "a.hammer.panel=true", drawn(8250));
add("placement", "", "snarkTrip.app.ui.building");
add("mounted-hud", "", "snarkTrip.app.session.driving>=0");
add("service", "", shown("refuel"));
add("cargo", "", visible("inventory") + " && (" + shown("cargo") + " || " + shown("zephyr") + " || " + shown("hull") + ")");
add("air-radio", 'screen("air").open=true', shown("freight dispatch"));
add("air-drop", 'screen("air").marking=true', shown("place here"));
add(
  "drone-feed",
  "Object.assign(s.airSupport,{tick:s.serverTick,flight:12,drones:[{id:12,pod:1,bay:1,x:s.own.x,y:s.own.y+22,z:s.own.z+10,yaw:0,pitch:-.2,launched:s.serverTick-30,ent:0,turn:0,fuel:.83,signal:.91,speed:1}]});s.airCamera.receive(s.airSupport,s.inputs,s.serverTick)",
  shown("srv-12"),
);
for (const [id, word] of [
  ["turret", "turret"],
  ["shield", "shield"],
  ["teleporter", "teleport"],
])
  add(id!, "", visible("device") + " && " + shown(word!));
add("fall", "", "snarkTrip.app.hud.fallenRed>.04 && snarkTrip.app.session.sessionState===0");

async function equip(game: PanelSession, id: string) {
  const { items, world } = game.server.host,
    inv = items.inv(game.survivor);
  const kind = id === "placement" ? world.reg.places.findIndex((x) => !!x?.length) : world.reg.index.get("core:template_hammer")!;
  inv.set(inv.hotbar, kind, 1, 0, items.maxDur(kind, 0), 0);
  await game.app("session.command(" + CMD_SELECT + ",w=>w.u8(0))");
  await game.wait(id === "placement" ? "snarkTrip.app.ui.building" : "snarkTrip.app.hammer?.active");
}

async function installDevice(game: PanelSession, id: string) {
  const { world, fixtures } = game.server.host,
    c = game.client,
    e = world.ents,
    reg = world.reg;
  const kind = id === "turret" ? TURRET_MODELS[0]!.id : id === "shield" ? "core:tek_shield" : "core:teleporter_large";
  const k = reg.index.get(kind)!;
  const ref = world.structs.add(k, e.x[c.ent]! + 1.2, e.y[c.ent]! + 0.3, e.z[c.ent]! + 1, 0, game.survivor.team, reg.maxHp[k]!);
  fixtures.ensure(ref);
  game.server.host.devices.placed(game.survivor.pid, ref);
  const result = game.server.host.devices.act(game.survivor, ref, 0, 0, "");
  if (result !== 0) throw Error("Device refused open with result " + result);
  console.log("Device", kind, ref);
}

export const statePanelIds = Object.keys(states);

export async function prepareStates(game: PanelSession, requested: string[]) {
  const { world, items } = game.server.host;
  for (const [id, n] of [
    ["pick", 1],
    ["fiber", 30],
    ["thatch", 18],
    ["hide", 7],
    ["berry", 12],
  ] as const)
    items.mint(game.survivor, world.reg.index.get("core:" + id)!, n);
  const inv = items.inv(game.survivor),
    reg = world.reg;
  for (const item of ["pick", "hatchet", "torch", "campfire"]) {
    const key = reg.index.get("core:engram-" + item);
    if (key && !game.survivor.engrams.includes(key)) game.survivor.engrams.push(key);
  }
  game.survivor.progVersion++;
  for (const [id, n] of [
    ["wood", 55],
    ["flint", 25],
    ["stone", 60],
  ] as const)
    items.mint(game.survivor, reg.index.get("core:" + id)!, n);
  if (requested.some((id) => id === "equipment" || id === "wardrobe"))
    for (const [slots, base] of [
      [reg.wearSlot, inv.armor],
      [reg.garmentSlot, inv.wardrobe],
    ] as const) {
      for (let i = 1; i < slots.length; i++) {
        const slot = slots[i]!;
        if (slot >= 0 && !inv.item[base + slot]) inv.set(base + slot, i, 1, 0, items.maxDur(i, 0), 0);
      }
    }
  const blueprint = reg.index.get("core:crossbow")!;
  inv.set(inv.free(), blueprint, 1, 2, 0, 0, 1);
  await game.key("KeyI");
  await game.wait("!!snarkTrip.app.ui.screen('inventory').card");
  await game.key("Escape");
  await game.key("KeyP");
  await game.wait("!!snarkTrip.app.ui.screen('character').selectTab");
  await game.key("Escape");
  await game.command("fly");
  await game.command("tp 202 49 281");
  await game.app("holdLook(0,-.18)");
}

export async function captureState(game: PanelSession, id: string) {
  const state = states[id]!;
  const vars = 'const a=snarkTrip.app,s=a.session,reg=a.reg,ui=a.ui,screen=id=>ui.screen(id),menu=screen("menu");';
  const run = (code: string) => game.value("(()=>{" + vars + code + "})()");
  await run(`
    for(const name of ["dock","map","menu","character","inventory","emotes","travel","structure","hammer","naming","air","device"])screen(name).close(ui.ctx);
    ui.console.open=false;ui.chat.open=false;s.tamed.length=0;s.talk=null;s.subject=null;s.open=null;s.station=null;s.remaking=false;s.sessionState=0;
    if(s.airSupport) {s.airSupport.flight=0;s.airSupport.order=0;s.airSupport.drones=[];s.airSupport.pod=0;s.airSupport.pods=[];}
    if(ui.debug)ui.debug.close();ui.settings.debug=false;
  `);
  await Bun.sleep(220);
  const host = game.server.host,
    subject = game.survivor,
    c = game.client;
  if (id === "chat") {
    host.game.sendText(c, TEXT_GLOBAL, "Mara: I left the spare hatchet in the storage box.");
    host.game.sendText(c, TEXT_GLOBAL, "Jules: Found it. I have enough hide for the next run.");
    await game.app("session.chat(" + TEXT_GLOBAL + ',"Meet at the beach camp when you are ready.")');
    await game.wait("snarkTrip.app.ui.chat.rows.length>1 || snarkTrip.app.session.texts.length>1").catch(() => {});
  }
  if (id === "shelf") {
    const inv = host.items.inv(subject);
    for (const [i, key] of ["torch", "pick", "hatchet", "compass", "canteen", "spyglass"].entries()) {
      const kind = host.world.reg.index.get("core:" + key)!;
      inv.set(inv.hotbar + i, kind, 1, 0, host.items.maxDur(kind, 0), 0);
    }
  }
  if (id === "vitals" && !game.before) {
    const effect = host.world.reg.index.get("core:stimulated") ?? host.world.reg.defs.findIndex((def) => def?.type === "buff" && def.label);
    if (effect > 0) host.buffs.give(subject, effect, 0, 90);
    await game.wait("!!snarkTrip.app.session.buffs.length");
  }
  if (id === "fall") {
    if (host.world.ents.mode[c.ent] !== MODE_WALK) await game.command("walk");
    await game.command("tp 326.45 229.65");
  }
  if (["placement", "hammer", "templates"].includes(id)) await equip(game, id);
  if (id === "templates") {
    const form = ALL_FORMS.foundation!,
      cls = SLOT_CLASSES.indexOf(form.cls),
      layer = FORM_LAYERS.indexOf(form.layer);
    const template = {
      name: "Beach camp floor",
      author: "Survivor",
      description: "Wood floor for the beach camp.",
      pieces: [{ form: "foundation", tier: 1, k0: key0(cls, 0, 0, 0), k1: key1(0, 0, 0, layer, 0, 0) }],
    };
    const error = await game.value("snarkTrip.app.hammer.templates.add(" + JSON.stringify(template) + ",snarkTrip.app.hammer.book)");
    if (error) throw Error("Template sample: " + error);
  }
  if (id.startsWith("creator-")) {
    const x = 202,
      z = 302,
      ceiling = 150;
    const hit = castWorld(host.world, x, ceiling, z, 0, -1, 0, 190);
    const y = hit === HIT_NONE ? host.world.hf.heightAt(x, z) : ceiling - rayHit.t;
    await game.command("tp " + x + " " + (y + 0.04) + " " + z);
    await game.command("remake");
    await game.wait("snarkTrip.app.session.remaking");
    await Bun.sleep(2100);
  }

  if (["turret", "shield", "teleporter"].includes(id)) await installDevice(game, id);
  const choosing = ["respawn", "bed-travel", "arrival"].includes(id);
  if (choosing) {
    await game.command("suicide");
    await game.wait("snarkTrip.app.session.sessionState===" + SESSION_DEAD);
    c.why = id === "arrival" ? CHOOSE_ARRIVED : id === "bed-travel" ? CHOOSE_TRAVEL : CHOOSE_DIED;
    c.sent[OWN_RESPAWN] = undefined;
  }
  let mount = -1;
  if (["mounted-hud", "service", "cargo", "air-radio", "air-drop"].includes(id)) {
    const e = host.world.ents,
      air = id.startsWith("air-");
    let x = 202,
      z = 281;
    const spots = [
      [202, 281],
      [237, 281],
      [252, 281],
      [202, 257],
      [216, 267],
      [283, 233],
    ];
    if (id === "air-drop") spots.unshift([202, 281]);
    let seatReady = false;
    for (const at of spots) {
      [x, z] = at as [number, number];
      mount = host.spawnVehicle(air ? "core:semi" : "core:zephyr", x, z, subject.team);
      if (mount < 0) continue;
      const door = [0, 0, 0];
      host.urban.door(mount, host.world.reg.vehicle[e.kind[mount]!]!.seats[0]!, host.world.reg.move[e.kind[c.ent]!]!.radius, door);
      e.setPosition(c.ent, door[0]!, door[1]!, door[2]!);
      host.world.history.discontinuity(c.ent);
      if (air || id === "mounted-hud") {
        const result = host.urban.mount(c, mount);
        if (result !== 0) continue;
        try {
          await game.wait("snarkTrip.app.session.driving>=0", 4200);
        } catch {
          host.urban.dismount(c);
          continue;
        }
      } else {
        const rec = host.records.byPid.get(e.pid[mount]!)!;
        rec.name = "Zephyr cargo";
        host.items.mint(rec, host.world.reg.index.get("core:gasoline")!, 4);
        c.open = rec.pid;
        await game.wait("!!snarkTrip.app.session.open && !!snarkTrip.app.session.subject");
        if (id === "cargo") await run('const p=screen("inventory");if(p.scope){p.scope.bind(s.open);p.scope.details=false;}');
      }
      seatReady = true;
      break;
    }
    if (!seatReady) throw Error("No vehicle could be staged in this Miami street sample");
  }
  if (id.startsWith("debug-")) {
    await run("ui.settings.debug=true");
    await game.wait("!!snarkTrip.app.ui.debug");
    await run(`ui.debug.show(ui.debug.tabs.findIndex(t=>t.name.toLowerCase()==="${id.slice(6)}"))`);
    if (id === "debug-frame") await game.wait("snarkTrip.app.ui.debug.spans.rows>3");
    if (id === "debug-log") await game.wait("snarkTrip.app.ui.debug.log.length>0");
    if (id === "debug-shots") await game.wait("snarkTrip.app.ui.debug.shots?.shots.length>0", 16000);
    if (id === "debug-server") await game.wait("!!snarkTrip.app.ui.debug.server", 12000);
  }
  await run(state.setup);
  if (id === "pins" || id === "edit-pin") {
    await game.wait(drawn(977));
    const pick = (fx: number, fy: number) =>
      run(
        'const m=screen("map"),b=a.hud.mapBox,x=b.x+b.size*' +
          fx +
          ",y=b.y+b.size*" +
          fy +
          ";m.pointer(0,977,x,y,0,ui.ctx);m.pointer(1,977,x,y,0,ui.ctx);",
      );
    if (!(await game.app<number>("session.pins.length"))) {
      await pick(0.46, 0.52);
      await run('const m=screen("map");m.pins.edit("Beach camp");m.save(ui.ctx);');
      await game.wait("snarkTrip.app.session.pins.length>0");
    }
    if (id === "edit-pin") {
      await pick(0.57, 0.43);
      await run('const m=screen("map");m.pins.edit("Water tower");');
      await game.wait("snarkTrip.app.ui.screen('map').pendingU>=0");
      if (!game.before) await game.wait("!!document.querySelector('.hud-page[data-panel=edit-pin]') && " + shown("Place pin"));
    }
  }
  if (id === "station-inventory") await run('const p=screen("inventory");if(p.work){p.work.bind(s.open);p.work.storage=true;}');
  if (id === "breeding") await run('const p=screen("inventory");if(p.scope){p.scope.bind(s.open);p.scope.breeding=true;}');
  const native = [
    "storage",
    "station-inventory",
    "supply-drop",
    "corpse",
    "tame",
    "breeding",
    "equipment",
    "wardrobe",
    "item",
    "hotkey",
    "blueprint",
    "cargo",
    "service",
    "powered-station",
    "processing",
    "cooking-pot",
    "debug-log",
    "debug-audio",
    "debug-shots",
  ];
  const instrument: Record<string, string> = { hammer: ".hammer-field", placement: ".placement-card" };
  const marker =
    !game.before && instrument[id]
      ? "!!document.querySelector('" + instrument[id] + "') && " + state.visible
      : !game.before && native.includes(id)
        ? "!!document.querySelector('.hud-page[data-panel=" + id + "]') && " + state.visible
        : state.visible;
  await game.views(id, marker, async (device) => {
    if (id === "fall") {
      if (!host.falls.knock(c.ent, 1, 0.6, 1, 0, 0.6, 0.4)) throw Error("Could not stage a local fallen body");
      return;
    }
    if (!docks[id] && id !== "shelf" && id !== "vitals") return;
    const touch = device !== "desktop" || ["touch-wheel", "shelf"].includes(id) || (id === "vitals" && game.before);
    if (touch) {
      await run("ui.inputDevice=2");
      await game.wait("snarkTrip.app.ui.screen('dock').touch && !!snarkTrip.app.ui.screen('dock').rims");
      if (id === "vitals") {
        await run('screen("vitals").open=true');
        return;
      }
      if (id === "shelf") {
        await run("const k=48062,n=ui.frame.find(k),x=n.x+n.w*.5,y=n.y+n.h*.5;a.pointer(0,k,x,y,0,1);a.pointer(2,k,x-16,y,0,1);");
        await game.wait("snarkTrip.app.ui.screen('dock').rims.preview>=0 && snarkTrip.app.ui.screen('dock').rims.view.focus!=null");
        return;
      }
      const mode = docks[id] === "emblem" ? "left" : "action";
      const families = ["moves", "kit", "whistles", "gestures"];
      const group = families.indexOf(docks[id]!);
      await run(
        'const d=screen("dock"),r=d.rims;r.mode=' +
          JSON.stringify(mode) +
          ";r.target=1;r.reveal=1;r.depth=" +
          (group < 0 ? 0 : 1) +
          ";r.group=" +
          Math.max(0, group) +
          ";r.rootPhase=r.group;",
      );
    } else if (id === "vitals") await run('screen("vitals").open=true');
    else await run('screen("dock").openPage(' + JSON.stringify(docks[id]) + ",ui.ctx)");
  });
  if (id === "fall" && !game.before) {
    await game.command("suicide");
    await game.wait("snarkTrip.app.fallen.diedAt>=0 && !!document.querySelector('[data-k=\"901\"]')");
    await game.shot("fall", "transition");
    host.death.respawn(c, 202, 281, 0);
  }
  if (id.startsWith("creator-")) await game.command("remake Survivor off");
  if (mount >= 0 && c.ent >= 0) {
    if (id === "mounted-hud" || id.startsWith("air-")) {
      host.urban.dismount(c);
      await Bun.sleep(1650);
    }
    host.containers.close(c);
    await game.command("tp 202 49 281");
  }
  if (choosing) {
    host.death.respawn(c, 202, 281, 0);
    await game.wait("snarkTrip.app.session.sessionState===0 && !!snarkTrip.app.session.own");
  }
  if (["placement", "hammer", "templates"].includes(id)) {
    const inv = host.items.inv(subject);
    inv.set(inv.hotbar, 0, 0, 0, 0, 0);
  }
}
