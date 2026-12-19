import type { Context, Day, HomeNeeds } from "./autopilot.ts";
import type { Assignment } from "./work.ts";
import type { EeState } from "./ee.ts";
import type { ProductionTask } from "./production.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { canon } from "../../shared/sim/alike.ts";
import { goals } from "./goals.ts";
import { geography } from "./geography.ts";
import { workshopBill } from "./round.ts";
import { TAME_ITEM } from "./collect.ts";
import { restingPen } from "./mind/pen-detour.ts";
import { chitinLack } from "./industry.ts";

/** Rounds of the stations in a row, after which whatever else there is to do has a turn first. */
const ROUNDS_MOST = 5;
const WORKSHOP = [
  ["piece_turret_auto", 2], ["round_advanced_rifle", 200], ["piece_foundation_metal", 12],
  ["electronics", 70], ["polymer", 90], ["paste", 600], ["ingot", 700],
] as const;

export function productionOffers(day: Day, plan: HomeNeeds, ctx: Context, state: {
  blockedRounds: WeakMap<EeState, string[]>;
  bills: WeakMap<Assignment, string>;
  nextRound: WeakMap<EeState, number>;
  rounds: WeakMap<EeState, number>;
  fetched: WeakSet<EeState>;
}) {
  const { c, st, pack, jobs, items, reg, me, p, now, boxes, pos, options, eligible, add, bag, load, limit, paused, loaded, site, works, supply } = day;
  const { shortage } = plan;
  // Only with nothing more pressing to do. Housekeeping (bringing the chests into the vault) is for when there is
  // nothing at all, below this, so it does not hold the turrets back.
  const pressing = options.some(o => o.purpose !== "optional");
  if (!loaded && !pressing && !works?.workshop && !works?.pad && !works?.production?.minimum && site?.progressive && site.finished === "metal" && site.vault && site.compound &&
      p.stock && p.build && p.expand && p.process && p.inventory && p.stores && jobs.stores.free(c, pos, 8)) {
    const shop = ctx.ee.work!.production;
    for (const [name, target] of WORKSHOP) {
      const key = "workshop-" + name, item = "core:" + name, id = reg.index.get(item) ?? 0;
      const def = reg.defs[id];
      if (def?.type !== "item") continue;
      const craft = def.craft;
      const installed = name === "round_advanced_rifle" ? works?.installed : name === "piece_turret_auto" ? works?.standingStock : 0;
      const remaining = target - (installed ?? 0);
      if (!craft || !eligible(key) || paused(key) || paused(name) || supply(id) >= remaining) continue;
      const protectedInput = goals.list(me).some(g => g.map === ctx.world.mapHash && g.priority !== "paused" &&
        !g.completed && g.reserved.some(([part, n]) => n > 0 && craft.needs.some(k => k.item === part)));
      if (protectedInput) continue;
      const batches = Math.min(10, ...craft.needs.map(n => Math.floor(supply(reg.index.get(n.item)!) / n.count)));
      if (batches < 1) continue;
      const station = shop.stationFor(c, pos, id);
      if (!station || station.jobs.length) continue;
      const quote = shop.learning.quote(me, [id], st.engram, station);
      if (quote.train || quote.why || quote.ask && (st.engram ?? "auto") !== "auto") continue;
      const stored = supply(id) - bag.total(id);
      const amount = Math.min(remaining - bag.total(id), stored + batches * (craft.count ?? 1));
      if (add(key, "reserve", "Prepare supplies after the perimeter", {
        ...pos, mode: "stock", item, amount, label: "Stocking " + (def.label ?? name),
      }, amount - stored)) break;
    }
  }
  // While a home upgrade is smelting, keep a small bill intact. A well stocked yard can still expand.
  const building = st.aside?.some(a => a.mode === "settle");
  const spare = !building || supply(reg.index.get("core:stone")!) >= 4000 &&
    supply(reg.index.get("core:wood")!) >= 2000 && supply(reg.index.get("core:thatch")!) >= 1000;
  if (works && !loaded && spare) {
    // A real load through an outpost takes precedence over a new gathering trip.
    if (p.gather && site?.works && eligible("relay")) {
      let demand: string[] | undefined;
      for (const w of site.works) {
        if (!w.done || !w.depot || !w.resource) continue;
        // A cached load replaces a mining trip when the home next needs that resource.
        demand ??= ctx.ee.work!.production.industry.fetch(c, pos, true);
        if (!demand.includes(w.resource) && !demand.some(material => !material.includes(":") && jobs.supply(material)?.keeps[0] === w.resource)) continue;
        const field = jobs.stores.box(c, w.depot), id = reg.index.get(w.resource);
        if (!field || !id || !field.inv?.total(id) || !ctx.ee.safeTrip(c, field.x, field.z, false)) continue;
        const room = Math.max(0, ...boxes.filter(b => b.pid !== field.pid && Math.hypot(b.x - pos.x, b.z - pos.z) <= 54)
          .map(b => items.inv(b).room(id, 0, items.table)));
        const count = Math.min(10000, room, field.inv.total(id), bag.room(id, 0, items.table),
          Math.floor((.8 - load) * limit / (items.table.weight[id] || 1)));
        if (count > 0) add("relay", "supply", "Bring the outpost load home", {
          ...pos, mode: "take", item: w.resource, target: w.depot, amount: count, label: "Collecting a field load",
          destination: { x: field.x, z: field.z },
          voyage: { where: { x: field.x, z: field.z }, want: [[w.resource, count]], expected: [[w.resource, count]], work: 10, unload: 10 },
        }, count);
        if (count > 0) break;
      }
    }
    // The home's industry: a station the list calls for, then one round of them all. Both name only what can be done now.
    const task = (item: number, amount: number): ProductionTask =>
      ({ mode: "works", item, amount, plan: 0, autopilot: true, home: st.home, stores: st.boxes, anchor: { ...pos } });
    const colonies = ctx.ee.work!.production.colonies;
    const field = p.expand && p.build && p.gather && site?.fr && site.finished && !paused("camp") &&
      eligible("camp") && colonies.offer(c, me);
    if (field && !works.stuck.has(reg.index.get("core:piece_bed")!)) {
      const amount = colonies.amount(field);
      add("camp", field.purpose === "reach" ? "prerequisite" : "finish",
        field.purpose === "reach" ? "Settle the site you chose" : "Build a workshop on a productive delivery route", {
          ...pos, mode: "make", task: { ...task(reg.index.get("core:template_hammer")!, amount), mode: "project", field: field.id },
          amount, item: "core:template_hammer", label: "Building the field camp", destination: field.ground,
        });
    }
    const links = ctx.ee.work!.production.links;
    const pair = p.teleport && p.expand && p.build && site?.finished && eligible("link") && !paused("link") && links.pair(c, me);
    if (pair) {
      const due = links.bill(pair);
      if (links.needsVisit(pair) && due.every(row => supply(row.item) >= row.count)) {
        const item = reg.index.get("core:piece_teleporter_large")!;
        add("link", "finish", "Both sites and the complete teleporter kit are ready", {
          ...pos, mode: "make", task: { ...task(item, 6), mode: "project", link: pair[1]!.id },
          amount: 6, item: reg.ids[item]!, label: "Linking the two bases", destination: pair[1]!.link,
        });
      }
    }
    const { build } = works, piece = build && reg.defs[build.piece];
    if (build) {
      add("station", "finish", "Another station makes more at once", {
        ...pos, mode: "make", task: task(build.piece, build.count), amount: build.count, item: reg.ids[build.piece]!,
        label: "Adding a " + (piece?.type === "item" && piece.label || "station"),
      });
    }
    // He tends them when he is home. From further off he comes only for a forge that is out or low, or for a goal: what
    // was ground for the house once lay in the mortar while he went from a building he had finished on to the next trip.
    const stops = works.chores + works.goalSteps;
    // Opening a free slot, dropping a heavy load or collecting a required input changes what he can do.
    const bill = stops ? workshopBill(works) + "#" + bag.used() + "/" + Math.floor(load * 10) : "";
    if (bill && !state.blockedRounds.get(st)?.includes(bill) && (works.chores || works.production?.minimum || now >= (state.nextRound.get(st) ?? 0))) {
      // With enough forges one of them is always low, and a round was always the first thing to do: one home went
      // seventy-six of them in a row and smelted nineteen thousand ingots, while the pearls it lacked lay in the sea.
      const again = (state.rounds.get(st) ?? 0) >= ROUNDS_MOST;
      const order: Assignment = {
        ...pos, mode: "make", task: task(reg.index.get("core:ingot")!, stops), amount: stops,
        item: "core:ingot", label: works.organize ? "Organizing the warehouse" : "Working the stations",
      };
      state.bills.set(order, bill);
      add("works", works.production?.minimum ? "prerequisite" : again ? "optional" : "finish",
        works.organize ? "Free working space by moving surplus to the warehouse" :
          works.production?.minimum ? "Prepare supplies for the next expedition" : "Collect, fuel and queue the next batch", order);
    }
    // What the goal nearest to done is short of. Stone, wood and the like come first: they lie near, and all waits on them.
    const wanted = works.next?.lacks, industry = ctx.ee.work!.production.industry;
    if (pack && p.gather && industry.pressing(c, pos).length) {
      add("gather", "supply", "Fetch the plain goods that the next thing to make waits on", { ...pos, mode: "pack", label: "Gathering" }, 1);
    }
    // What the home builds next, from a plan. A turret for an empty place goes up at once. The rest has its turn when
    // he comes home from a trip, and else after every trip for what the next goal is short of.
    const project = ctx.ee.work!.production.projects.offer(c, st), hammer = reg.index.get("core:template_hammer");
    // The smithy is minutes away. Keep the first tool upgrade ahead of a
    // second building while the materials for the metal stage are smelting.
    const waitingForTools = building && st.aside?.some(a => a.auto === "metal") && p.upgrade && p.tools &&
      (!supply(reg.index.get("core:pick_metal")!) || !supply(reg.index.get("core:hatchet_metal")!));
    if (project && !(waitingForTools && project.key === "warehouse") && !paused("project") && !paused(project.key) && !(project.key === "foundry" && paused("upgrade")) && hammer && (p.gather || project.key === "foundry") && (project.arm || !works.halted)) {
      const turn = project.arm || project.key === "keep" || !project.spare || state.fetched.has(st) ? "finish" : "reserve";
      add("project", project.key === "foundry" ? "prerequisite" : turn, "Build what the home has room and goods for", {
        ...pos, mode: "make", task: { ...task(hammer, project.left), mode: "project" }, amount: project.left,
        item: "core:template_hammer", label: project.title,
      });
    }
    // What no rock gives him the street's wrecks do: he takes them apart while one with it stands in reach.
    const pearl = reg.index.get("core:silica_pearls")!, pearlBill = works.wild.get(pearl) ?? 0;
    const clam = reg.index.get("core:clam"), { clams } = ctx.ee.work!.production;
    // Keep the first hour for the house and tools. Once the first workshop has run for
    // an hour, use a spare voyage to save for electronics even while another bill waits.
    const mature = site?.finished && site.finished !== "wood" &&
      goals.list(me).some(g => g.map === day.world.mapHash && day.world.tick - g.started >= 3600 * TICK_RATE);
    const saveForLink = !paused("link") && !paused("camp") ? works.travelStock ?? 0 : 0;
    // Individual orders must remain resumable even for a pair of pads.
    const pearls = Math.min(10000, Math.max(pearlBill, mature ? Math.max(saveForLink, clams.reserve(c, pearl)) - supply(pearl) : 0));
    if (clam && p.gather && pearls && eligible("clams") && clams.any(c, pos)) {
      const waiting = goals.list(me).some(g => g.map === ctx.world.mapHash && g.priority !== "paused" &&
        !g.completed && g.missing.some(([item]) => item === "core:silica_pearls") &&
        ctx.world.tick - g.started >= 10 * 60 * TICK_RATE);
      const where = clams.destination(c);
      add("clams", waiting || pearlBill ? "supply" : "reserve",
        pearlBill ? "Gather pearls on a coastal route" : saveForLink ? "Save pearls for the first pad and power" : "Save pearls for the next electronics order", {
        ...pos, mode: "make", task: task(clam, pearls), amount: pearls, item: "core:clam", label: "Gathering pearls",
        destination: where, packing: 60, risk: .1,
        voyage: where && { where, want: [["core:silica_pearls", pearls]], work: 110, unload: 15,
          expected: [["core:silica_pearls", Math.max(1, clams.reserve(c, pearl))]] },
      });
    }
    // Keratin does for chitin, and what gives it stands in every district: he pens one and shoots it (trap.ts). It
    // comes before a flight to a far shore for trilobites, and first of all when the house itself waits on it.
    // He hunts for what the next goal is short of and a quarter over, and then comes home and spends it. For all that
    // every goal will want he once stayed out for twenty minutes while the house stood waiting for thirty-four.
    const chitin = canon(reg, reg.index.get("core:chitin") ?? 0), keratin = reg.index.get("core:keratin");
    const held = shortage && canon(reg, shortage.item) === chitin ? shortage.lack : 0, soon = Math.ceil(1.25 * (wanted?.get(chitin) ?? 0));
    const lack = chitinLack(reg, works, shortage);
    if (keratin && lack && p.gather && p.hunt && p.build && !restingPen(st, "trap", day.world.tick) && eligible("trap") && ctx.ee.work!.production.trap.any(c, pos)) {
      const where = ctx.ee.work!.production.trap.destination(c);
      add("trap", site?.pen ? "recover" : held ? "prerequisite" : soon || works.projectChitin ? "supply" : "reserve", "Pen what gives keratin and shoot it, for the paste the build waits on", {
        ...pos, mode: "make", task: task(keratin, lack), amount: lack, item: "core:keratin", label: "Trapping for keratin", destination: where,
        voyage: where && { where, want: [["core:chitin", lack]], expected: [["core:chitin", Math.min(150, lack)]], work: 155, unload: 20 },
      });
    }
    // The animals on his list. Now and then one of them comes before his other trips, or a busy home would never see
    // one; between two of them he goes only when there is nothing nearer to do.
    const tame = reg.index.get(TAME_ITEM), { collector } = ctx.ee.work!.production;
    if (tame && p.gather && p.hunt && p.build && !restingPen(st, "tame", day.world.tick) && eligible("tame") && collector.any(c, pos)) {
      add("tame", site?.pen ? "recover" : collector.due(st.site) ? "supply" : "optional", "Tame the best animal on the list and bring it home", {
        ...pos, mode: "make", task: task(tame, 1), amount: 1, item: TAME_ITEM, label: "Taming an animal",
      });
    }
    if (tame && collector.bringing(me)) {
      add("deliver", "recover", "Bring the animal in his pack home", { ...pos, mode: "make", task: task(tame, 1), amount: 1, item: TAME_ITEM, label: "Bringing an animal home" });
    }
    const dry = works.scrap.has(pearl) && geography(day.world).dry;
    const first = dry ? pearl : [...works.scrap.keys()].find(item => wanted?.has(item));
    const voyage = p.gather && eligible("salvage") && industry.scrap.route(c, pos, works.scrap, first);
    if (voyage) {
      const [item, amount] = voyage.want[0]!, scrap = reg.index.get(item)!;
      const order = task(scrap, amount), name = item.slice(5).replaceAll("_", " ");
      industry.scrap.assign(order, voyage);
      const priority = !works.powerStock && (dry || voyage.want.some(([k]) => wanted?.has(reg.index.get(k)!))) ? "supply" : "reserve";
      add("salvage", priority, works.powerStock ? "Save pearls for power at the first landing camp" : "Recover " + name + " for the workshop", {
        ...pos, mode: "make", task: order, amount, item, label: "Salvaging " + name, destination: voyage.where, voyage, packing: 15,
      });
    }
  }
}
