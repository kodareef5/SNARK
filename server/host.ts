import { electricSwimmer } from "../shared/sim/school.ts";
import { tribePanelCommand } from "./tribe-panel.ts";
import { SurvivorActivity } from "./survivor-activity.ts";
import { bodyFields } from "../shared/sim/fields.ts";
import { SurvivorIds, idText } from "./survivor-ids.ts";
// The jet's family code, which a browser fetches late (shared/sim/families.ts JET_FAMILY): the server has it from the start.
import "../shared/sim/families/jet.ts";
import { CREATE_REQUEST, addBrowserHash, hasBrowserHash, ownerOf, ownsAs, setOwner } from "./survivor-access.ts";
import { SignIn } from "./signin/method.ts";
import { SignInStore } from "./signin/store.ts";
import { DiscordApi, type Fetch } from "./signin/discord-api.ts";
import { DiscordSignIn, accessLinkOf } from "./signin/discord.ts";
import { ABOUT_MAX, cut, discordOf, plain } from "../shared/listing.ts";
import { ZONE_NONE, ZONE_TORSO } from "../shared/anim/human.ts";
import { pinned } from "../shared/sim/seats.ts";
import { CreatureTraits, inventoryEffectiveWeight } from "./creature-traits.ts";
import { gigaRage } from "./giga.ts";
import { CreatureImpale } from "./creature-impale.ts";
import { FORK } from "../shared/sim/wyvern.ts";
import { makeHandle } from "../shared/ids.ts";
import { broadcastBreath } from "./wyvern.ts";
import { CreatureContacts, landCut, tellClash } from "./creature-combat.ts";
import { Guards, tellCrescent, tellFell } from "./wield.ts";
// Assembles a running world: map, records, persistence and the game loop. server/main.ts and the tests both use it.

import { withContent, type Registry } from "../shared/content/registry.ts";
import { CHOOSE_ARRIVED, CHOOSE_DIED, CHOOSE_TRAVEL, GATHER_BROKE, GATHER_EMPTY, SESSION_DEAD, CMD_CARRY, CMD_CHAT, CMD_EMOTE, CMD_CLOSE, CMD_FAR, CMD_FEED, CMD_SADDLE, CMD_NAME, CMD_OPEN, CMD_COMPANION, CMD_ORDER, CMD_UPGRADE, CMD_PLACE, CMD_PLAN_CANCEL, CMD_PLAN_COMMIT, CMD_PLAN_PART, CMD_STRUCT, CMD_TAKE, CMD_TEXT, CMD_THROW, CMD_TRAVEL, CMD_TRIBE, CMD_VEHICLE, MAX_CHAT_BYTES, MAX_TEXT_BYTES, RESULT_BUSY, RESULT_DENIED, RESULT_FAR, RESULT_HEAVY, RESULT_INVALID, RESULT_NOT_YOURS, RESULT_OK, TEXT_CONSOLE, TEXT_MOTD, TEXT_NOTICE, REJECT_DENIED, REJECT_KICKED, REJECT_SIGNIN, RESTART_MOST, RESTART_OFF } from "../shared/net/protocol.ts";
import { Rng } from "../shared/rng.ts";
import { Genome } from "../shared/sim/genome.ts";
import { Build } from "./build.ts";
import { Devices } from "./devices.ts";
import { TRAVEL_SHOW_TICKS, Teleports } from "./teleport.ts";
import { FieldSet, fieldOut, fieldRadiusOf } from "../shared/sim/field-set.ts";
import { FIELD_SAVE_EVERY, FieldEngine } from "./fields.ts";
import { Mounts } from "./mounts.ts";
import { Plans } from "./plans.ts";
import { PINS_SAVE_TICKS, Pins } from "./pins.ts";
import { Courses, TameOrders } from "./courses.ts";
import { Motion } from "./motion.ts";
import { Fixtures } from "./fixtures.ts";
import { Beds, type Place } from "./beds.ts";
import { BedRest, deskWork } from "./rest.ts";
import { CastHost } from "./cast/host.ts";
import { Decide } from "./decide/decide.ts";
import { Flight } from "./flight.ts";
import { Skating } from "./flight-skate.ts";
import { LineLog } from "./decide/log.ts";
import { addNav } from "./decide/nav.ts";
import { addDriveArc } from "./decide/drive-arc.ts";
import { addPick, pullToward } from "./decide/nav-pick.ts";
import { Reach } from "./decide/nav-reach.ts";
import { DecideCopy, settingsOf } from "./decide/shared.ts";
import type { CastSettings } from "../shared/cast/state.ts";
import { PitbullBond } from "./pitbull-bond.ts";
import { PitbullTrail } from "./pitbull-trail.ts";
import { PitbullRescue, recoveringPitbull } from "./pitbull-rescue.ts";
import { STRUCT_DOG_HOME } from "../shared/world/upkeep.ts";
import { Taming } from "./taming.ts";
import { TameLimits } from "./tame-limits.ts";
import { Riding } from "./riding.ts";
import { Urban } from "./urban.ts";
import { RoadLights } from "./road-lights.ts";
import { VehicleClaims } from "./vehicle-claims.ts";
import { foundVehicle, vehiclePlaceFree, VehicleService, VEHICLE_ORIGIN, type VehicleStart } from "./vehicle-service.ts";
import { Radio } from "./radio.ts";
import { isAircraft, isBoatVehicle, isJetVehicle, isSkateboard, isRotorVehicle, isWheelVehicle } from "../shared/sim/vehicle.ts";
import { vehicleRestFrame, vehicleRestY, type VehicleRestFrame } from "./vehicle-ball-place.ts";
import { VehicleContacts } from "./vehicle-contacts.ts";
import { Entangle } from "./entangle.ts";
import { Breeding } from "./breeding.ts";
import { Emotes } from "./emote.ts";
import { CHAINS, EMOTE_NUMBER } from "../shared/anim/emotes.ts";
import { Experience } from "./experience.ts";
import { Carry } from "./carry.ts";
import { Heavy } from "./heavy.ts";
import { Corpses } from "./corpses.ts";
import { CorpseReplication } from "./corpse-motion.ts";
import { CMD_ADMIN_GUN, CMD_AIR_SUPPORT, CMD_CLOCK, CMD_CORPSE, CMD_EYE, CMD_RADIO, CMD_SENTRY, RESULT_RATE, IMPACT_BLAST, IMPACT_SHOT, OWN_COMPANION, OWN_PEOPLE } from "../shared/net/protocol.ts";
import { PeopleStore } from "./people/store.ts";
import { Creative, NO_GROUPS } from "./creative.ts";
import { Balls } from "./balls.ts";
import { Eggs } from "./eggs.ts";
import { MountedRoars } from "./creature-roar.ts";
import { basilosaurus } from "./basilosaurus.ts";
import { DaeodonHealing } from "./daeodon.ts";
import { AllosaurPacks } from "./allosaur.ts";
import { YutyrannusRoars } from "./yutyrannus.ts";
import { ParasaurSentry } from "./sentry.ts";
import { Feces } from "./feces.ts";
import { Hurt } from "./hurt.ts";
import { Overhead } from "./overhead.ts";
import { Gaze } from "./gaze.ts";
import { growthStep, youngShare } from "../shared/sim/breeding.ts";
import { creatureAnims } from "../shared/anim/creature.ts";
import { mountSeats } from "../shared/anim/seat.ts";
import { buildRigs } from "../shared/anim/rigs.ts";
import type { CorpseImpact } from "../shared/anim/corpse.ts";
import type { PackRig } from "../shared/pack/pack.ts";
import { Stations, tellStation } from "./stations.ts";
import { wirePower } from "./power.ts";
import { TekPower } from "./tekpower.ts";
import { addTekStorage } from "./tek-storage.ts";
import { Coverage } from "./coverage.ts";
import { OpenSky, skyAt } from "./open-sky.ts";
import { UPLINK_BLOCKED, UPLINK_IDLE, UPLINK_OFF } from "../shared/net/uplink.ts";
import { wirePreserve } from "./preserve.ts";
import { TICK_RATE, chunkAt } from "../shared/coords.ts";
import { Chat, plainRuns } from "./chat.ts";
import { ChatRelay } from "./cluster/chat-relay.ts";
import { globalRefused, shownTagNames, speakerLine } from "./permissions/chat-tags.ts";
import { Tribes } from "./tribes.ts";
import { Fought } from "./fought.ts";
import { Voice } from "./voice.ts";
import { Console, OP_ADMIN } from "./console.ts";
import { Acts, OP_OPEN, OP_STAFF, PAGE_ACTOR, sessionActor, type Actor } from "./acts.ts";
import { PermissionStore } from "./permissions/store.ts";
import { Points } from "./shop/points.ts";
import { ShopFeed } from "./shop/feed.ts";
import { Shop } from "./shop/shop.ts";
import { TradeReceipts } from "./shop/receipts.ts";
import { ShopStore } from "./shop/store.ts";
import { Permissions, UNWRITTEN, type Acting, type PermissionSubject } from "./permissions/permissions.ts";
import { CHANGED_MEANWHILE, type PermissionOp } from "../shared/permissions/model.ts";
import { changeWords } from "../shared/permissions/commands.ts";
import { makePassword, passwordHash } from "./permissions/secrets.ts";
import { applyPlan, type Applied, type ImportPlan } from "./permissions/import.ts";
import { TribeStore } from "./tribe-store.ts";
import { TribeDiscord } from "./tribe-discord.ts";
import { DiscordFeeds } from "./discord/feeds.ts";
import { DiscordStore } from "./discord/store.ts";
import { WebhookSender } from "./discord/webhook.ts";
import { TribeBook } from "./tribe-book.ts";
import { savedAlliances } from "./trust.ts";
import { IdRegister, catchUp, tellLost } from "./permissions/register.ts";
import { RANK_ADMIN, RANK_CLUSTER, RANK_MAP, RANK_NAMES, RANK_OPEN, RANK_STAFF } from "../shared/ranks.ts";
import { CHEAT_GUESSES } from "../shared/console.ts";
import { DeadlineHeap } from "../shared/sim/schedule.ts";
import { Buffs } from "./buffs.ts";
import { CityCollapse } from "./city-collapse.ts";
import { CityRegrow } from "./city-regrow.ts";
import { Combat, type Source } from "./combat.ts";
import { DMG_MELEE } from "../shared/sim/damage.ts";
import { Creatures } from "./creatures.ts";
import { Containers, REACH } from "./containers.ts";
import { Ichthyornis } from "./ichthyornis.ts";
import { Death, OP_DEATH } from "./death.ts";
import { GrayzerDeck } from "./grayzer-deck.ts";
import { wireCollector } from "./grayzer.ts";
import { Harvest } from "./harvest.ts";
import { VehicleTrees } from "./vehicle-trees.ts";
import { Progression } from "./progression.ts";
import { JET_BOOTS, JET_CUIRASS, JET_HELMET, JET_KEYS_HELD, MODE_WALK, stanceEye, stepOut } from "../shared/sim/character.ts";
import { V_HEALTH } from "../shared/sim/vitals.ts";
import { ACT_COOL, ACT_EQUIP, ACT_NONE, FISTS, HOLD_CARRY, poseHold } from "../shared/sim/weapon.ts";
import { GameServer, type Client, type GameOptions } from "./game.ts";
import { VehicleWeapons } from "./vehicle-weapons.ts";
import { walk, type System } from "./system.ts";
import { Items } from "./items.ts";
import { COMMAND_FAMILIES } from "./commands/families.ts";
import { Led } from "./led.ts";
import { Ee } from "./ee/ee.ts";
import { travelPolicy } from "./ee/settings.ts";
import { Advice } from "./ee/advice.ts";
import { Care } from "./ee/care.ts";
import { Stores } from "./ee/storage.ts";
import { Jobs, type JobsContext } from "./ee/jobs.ts";
import { Work } from "./ee/work.ts";
import { Production } from "./ee/production.ts";
import { Orders } from "./ee/orders.ts";
import { addOwnCommands, addOwnState, moveStack, selectSlot, syncOwn, useSlot, type OwnContext } from "./own.ts";
import { Persistence, type LoadReport } from "./persist/persistence.ts";
import { Loose } from "./loose.ts";
import { wireSportAim } from "./sport-aim.ts";
import { SportsBalls } from "./sports-balls.ts";
import { Falls, type FallStart } from "./falls.ts";
import { Projectiles } from "./projectiles.ts";
import { Pheromones } from "./pheromones.ts";
import { concealed, wireBasilisk } from "./basilisk.ts";
import { wireSaddlePulses } from "./saddle-pulses.ts";
import { Clouds } from "./clouds.ts";
import type { ModuleDef } from "./api/module.ts";
import { Bus, event } from "./events/bus.ts";
import { ScreenSources } from "./screen-sources.ts";
import { Modules } from "./events/modules.ts";
import { workerKeeper } from "./persist/keeper.ts";
import { backupPhase, untilBackup, type BackupKeep } from "./persist/backup.ts";
import { WorldStore, type StoreOptions } from "./persist/store.ts";
import { Records, hashKey, type EntityRecord } from "./records.ts";
import { Use } from "./use.ts";
import { Rules, timersOf, wordsOf } from "./settings/rules.ts";
import { CATALOG, extendModules, fixedWhy, rowOf } from "./settings/catalog.ts";
import { KeptSettings, rowNamed } from "./settings/kept.ts";
import { Lists } from "./settings/lists.ts";
import { LIVE_FILE, applyLive, emptyReport, formatReport } from "./settings/config.ts";
import { TUNE_FILE, tuneOf, type Tune } from "./ee/mind/tune.ts";
import { difficultyOf, tuningOf, wildLevel } from "./settings/tune.ts";
import { deriveRegistry, tuningText, type Tuning } from "../shared/content/tuning.ts";
import { withSurfaces } from "../shared/world/structures.ts";
import { formatHour, hourOfDay, offsetForHour } from "../shared/sim/clock.ts";
import { CAUSE_WORDS, Survival, refreshMods, wornCarry, type WornCarry } from "./survival.ts";
import { tellOut } from "./out-told.ts";
import { createMapWorld, provingFile, type ServerWorld } from "./world.ts";
import { reachBarred, settle, settleNear } from "./place.ts";
import { Spawner, wildStep } from "./spawner.ts";
import { PART } from "./admin/parts.ts";
import { LANE_ROW } from "./lane.ts";
import { CarWrecks } from "./car-wrecks.ts";
import { CarReturn } from "./car-return.ts";
import { HANGARS, type HangarSite } from "../content/vehicles/hangars.ts";
import { withSites } from "../content/supply/sites.ts";
import { starterBook } from "../content/supply/starter.ts";
import { withLoot } from "../content/loot/starter.ts";
import { withSpecials } from "../content/loot/maps.ts";
import { Loot, seal as sealLoot } from "./loot.ts";
import { Holders } from "./holders.ts";
import { catalogOf } from "../shared/supply/catalog.ts";
import { SETTING as ARK_CRATES, arkCrates } from "./supply/ark.ts";
import { AirSupport } from "./air-support.ts";
import { helicopterAirspace } from "../shared/world/helicopter.ts";
import { Hitches } from "./hitches.ts";
import { Supply } from "./supply.ts";
import { BookStore, Store } from "./supply/store.ts";
import { MapEvents } from "./mapevent/events.ts";
import type { EventBook } from "../shared/mapevent/book.ts";
import { builtinLoadouts } from "../content/loadouts.ts";
import { Loadouts } from "./loadout/loadouts.ts";
import { LoadoutStore } from "./loadout/store.ts";
import { spawnTables } from "./settings/spawns.ts";
import { parseMap, type MapFile, type MapVehicle } from "../shared/world/mapfile.ts";
import { Tactical } from "./tactical.ts";
import { BaseRooms } from "./base-rooms.ts";
import { SightFeed } from "./sight-feed.ts";
import { SkySight } from "./may-see.ts";
import { SkyEyes } from "./sky-eye.ts";
import { Play } from "./play.ts";
import { Search } from "./search.ts";
import { Ion } from "./ion.ts";
import type { ClipSet } from "../shared/anim/clip.ts";
import { defaultLook } from "../shared/anim/look.ts";
import { F_ALIVE, F_GROUNDED, F_HELD, GEAR_COUNT, GEAR_HELD, GEAR_WORN, WORN_FIELDS, WORN_LENGTH } from "../shared/sim/entities.ts";
import { ARMOR_SLOTS, FLAG_ON, WARDROBE_SLOTS } from "../shared/sim/items.ts";
import { hairRate } from "../shared/people/hair.ts";
import { Relook } from "./people/look.ts";
import { CUE_HELD, CUE_OUT, CUE_TORPOR, HumanAnim } from "../shared/anim/pose.ts";
import { isDoorRecoil, skateRecoil } from "../shared/anim/reactions.ts";
import { REACT_RULES, TIER_FALL } from "../shared/sim/react.ts";
import { Reactions, SHOVE_MOST } from "./reactions.ts";
import { bodyMass } from "../shared/sim/body-mass.ts";
import { solidOf } from "../shared/sim/vehicle-movers.ts";
import { Cluster, mapLabel } from "./cluster/cluster.ts";
import { SurvivorLog, type SurvivorLogOptions } from "./survivor-log/log.ts";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** A connection changes its chat tags at most this often: each change is a write that every map reads. */
const TAG_CHANGES = 3;
const TAG_CHANGES_TICKS = 10 * TICK_RATE;

export interface HostOptions {
  /** SQLite file. Omit for a world that lives only in memory. */
  dbPath?: string;
  worldId?: number;
  /** Ticks between commits. 6 ticks is 200 ms. */
  commitEvery?: number;
  /** Journal entries the save keeps; a hundred thousand unless said. */
  journalKeep?: number;
  /** Milliseconds a survivor waits to replace a password they claimed; an hour unless said. */
  claimWaitMs?: number;
  /** "worker" gives checkpoints and backups to a thread of their own, as a running server wants. The default does them on the calling thread. */
  keeper?: "inline" | "worker";
  /** Back the save up beside itself at every autosave mark (AutoSavePeriodMinutes). */
  backups?: boolean;
  /**
   * The wall clock, in milliseconds, for the backup marks. With it each world backs up at its own share of the period,
   * so the worlds of one machine do not all copy their saves at once. Without it a mark is each period of ticks.
   */
  backupClock?: () => number;
  /** Modules to load, in order (server/api/module.ts). */
  modules?: readonly ModuleDef[];
  /** A clock in milliseconds, for timing what modules do. Without one nothing is timed. */
  now?: () => number;
  /** Where the host's own lines go. The console, where not given. */
  log?: (line: string) => void;
  game?: Partial<GameOptions>;
  store?: StoreOptions;
  /** Keep the map's spawn regions stocked with wild creatures (server/spawner.ts), as a running server does. Off where not given. */
  wild?: boolean;
  /** Cast's background people (server/cast): settings over its defaults, or true for them as they are. Off unless given. */
  cast?: boolean | Partial<CastSettings>;
  /** For a new world: wild creatures scattered near the spawn point, their species (core:grazer by default), and hunters further off. */
  startingCreatures?: number;
  startingSpecies?: string;
  startingHunters?: number;
  /** Where the jet is parked, for a map content/vehicles/hangars.ts has no site for, or null for none. */
  hangar?: HangarSite | null;
  /** Chunks around a player in which creatures are simulated. */
  wakeRadius?: number;
  /**
   * A map file (shared/world/mapfile.ts): its bytes, or its path, which is read here and not kept, as the server serves the
   * file from there. Without one, and without `world`, the proving ground.
   */
  map?: Uint8Array<ArrayBuffer> | string;
  /** Reads the map while it is being loaded, before the simulation drops its drawing data. */
  onMapLoaded?: (map: MapFile) => void;
  /** Use this world instead of creating one from a map file. Its structures are kept only if the save is new. */
  world?: ServerWorld;
  /** For a world the host creates: the most entities it holds, in place of the MaxEntities setting, and the size its store starts at. */
  entityMax?: number;
  entityStart?: number;
  seed?: number;
  /** Password for `enablecheats`. Without one, cheats are off unless `dev` is set. */
  adminPassword?: string;
  /** The cluster's password, which `enablecheats` and the admin pages take at the cluster's rank. */
  clusterPassword?: string;
  /** Discord sign-in uses the application credentials and addresses. Tribe logs and server feeds share the fetch and wall clock. */
  discord?: { secret?: string; botToken?: string; fetch?: Fetch; site?: string; now?: () => number; page?: string };
  /** Development server. Cheats need no password. Never set it in a public deployment. */
  dev?: boolean;
  /** Load a save whose item ledger does not match its contents, instead of refusing. */
  allowLedgerMismatch?: boolean;
  /** The animation clips of the asset pack the clients are served. They decide where hit zones are. */
  clips?: ClipSet;
  /** The rigs of that pack. Creatures are posed and hit on the rigs that have their own bones. */
  rigs?: readonly PackRig[];
  /** The server's rules (server/settings/config.ts). Without them, ARK's defaults. */
  config?: Rules;
  /**
   * Returns the live file's text, or null if there is none. With -UseDynamicConfig the host reads it every
   * AutoSavePeriodMinutes and on the forceupdatedynamicconfig command.
   */
  live?: () => string | null;
  /** Returns the text of Sir. EE's numbers (SirEE.ini), or null if there is none. The host reads it every second. */
  eeTune?: () => string | null;
  /** How the survivor log beside the save is written and read (server/survivor-log/log.ts). */
  survivorLog?: SurvivorLogOptions;
}

/** Ticks between console lines accepted from one session. */
const TEXT_INTERVAL = 6;

export interface Host {
  survivorIds(): IterableIterator<number>;
  survivorRecord(name: string): EntityRecord | undefined;
  /** The survivor here with this ID (shared/ids.ts), or null. */
  survivorById(id: string): EntityRecord | null;
  readonly world: ServerWorld;
  /**
   * The map file the world stands on, for clients to fetch: HostOptions.map's bytes, or the proving ground's. Null for a world
   * made in code and handed to the host, and for a map given by its path, which is served from its file.
   */
  readonly mapFile: Uint8Array<ArrayBuffer> | null;
  readonly records: Records;
  readonly activity: SurvivorActivity;
  /** Where each survivor was and what it held, over time, and the functions that read it back. */
  readonly survivorLog: SurvivorLog;
  readonly game: GameServer;
  readonly creatures: Creatures;
  /** Bodies the server flies with a player's keys (server/flight.ts). */
  readonly flight: Flight;
  /** Players' own survivors the server walks with a player's keys (server/led.ts). */
  readonly led: Led;
  /** Sir. EE for each player: whether he is out, and what he says (server/ee/ee.ts). */
  readonly ee: Ee;
  /** Sir. EE's numbers (server/ee/mind/tune.ts). */
  readonly tune: Tune;
  /** Work, care and orders for Sir. EE. */
  readonly jobs: Jobs;
  readonly care: Care;
  readonly eeOrders: Orders;
  /** Boards the server rides with a player's keys (server/flight-skate.ts). */
  readonly skating: Skating;
  readonly impale: CreatureImpale;
  readonly items: Items;
  readonly survival: Survival;
  readonly death: Death;
  readonly containers: Containers;
  readonly combat: Combat;
  readonly buffs: Buffs;
  readonly rules: Rules;
  readonly tribes: Tribes;
  readonly tribeDiscord: TribeDiscord;
  /** The server feeds to Discord (server/discord/feeds.ts). */
  readonly discordFeeds: DiscordFeeds;
  readonly tribeBook: TribeBook;
  /** When each body last fought another team (server/fought.ts). */
  readonly fought: Fought;
  readonly chat: Chat;
  readonly voice: Voice;
  readonly build: Build;
  /** Structures a module binds behaviour to (server/devices.ts). */
  readonly devices: Devices;
  readonly screenSources: ScreenSources;
  /** Group moves from pad to pad (server/teleport.ts). */
  readonly teleports: Teleports;
  /** Fields' pools, lives, fuel and feed (server/fields.ts); the table is `combat.fields.table`. */
  readonly fieldEngine: FieldEngine;
  /** Devices that acquire and fire (server/mounts.ts). */
  readonly mounts: Mounts;
  readonly plans: Plans;
  readonly pins: Pins;
  /** Movers sent through places in an order, and the tame orders that send them (server/courses.ts). */
  readonly courses: Courses;
  readonly tameOrders: TameOrders;
  readonly fixtures: Fixtures;
  readonly motion: Motion;
  readonly stations: Stations;
  /** What lit Tek Generators power (server/tekpower.ts). */
  readonly tekPower: TekPower;
  /** What devices that look up see of the sky (server/open-sky.ts), and the signal uplinks give (server/coverage.ts). */
  readonly openSky: OpenSky;
  readonly coverage: Coverage;
  readonly taming: Taming;
  readonly sentry: ParasaurSentry;
  readonly pitbull: PitbullBond;
  readonly riding: Riding;
  readonly urban: Urban;
  readonly claims: VehicleClaims;
  /** The city's background people (server/cast): always there, idle while CastEnabled is off. */
  readonly cast: CastHost;
  /** Small choices for movers (server/decide): every point off unless DecidePolicy names it. */
  readonly decide: Decide;
  /** The cluster's copy of the Decide settings this world takes part in (server/decide/shared.ts); null for a world alone. */
  readonly decideCopy: DecideCopy | null;
  readonly vehicles: VehicleService;
  readonly entangle: Entangle;
  readonly breeding: Breeding;
  readonly tactical: Tactical;
  /** Every base's closed rooms and openings, and what of them each session may be sent (server/sight-feed.ts). */
  readonly baseRooms: BaseRooms;
  readonly sight: SightFeed;
  /** What a session whose eye is away may be sent of strangers: `maySee`, `skyOpenAt` (server/may-see.ts). */
  readonly skySight: SkySight;
  /** The view from the sky of one seated at a desk (server/sky-eye.ts). */
  readonly skyEye: SkyEyes;
  /** The uplink's creature search, tame list and spots from afar (server/search.ts). */
  readonly search: Search;
  /** The uplink's ion cannon: a strike called from a desk, its warning and its fall (server/ion.ts). */
  readonly ion: Ion;
  /** The creature packages' modules, each still doing nothing. */
  readonly corpses: Corpses;
  /** Changes to a made survivor's look: cuts, dyes and remakes (server/people/look.ts). */
  readonly relook: Relook;
  readonly loot: Loot;
  readonly holders: Holders;
  readonly carry: Carry;
  /** Things too heavy to carry, lying and dragged (server/heavy.ts). */
  readonly heavy: Heavy;
  /** Sword play's guard: what it stops and parries (server/wield.ts). */
  readonly guards: Guards;
  /** Who walks to a bed or a desk's chair and lies or sits there (server/rest.ts). */
  readonly rest: BedRest;
  readonly emotes: Emotes;
  readonly feces: Feces;
  readonly eggs: Eggs;
  /** Things thrown from the hand, in flight (server/loose.ts). */
  readonly loose: Loose;
  readonly sportsBalls: SportsBalls;
  /** Survivors knocked off their feet, lying as ragdolls (server/falls.ts). */
  readonly falls: Falls;
  /** Survivors reeling from blows (server/reactions.ts). */
  readonly reactions: Reactions;
  /**
   * Knocks survivor `e` off its feet as a blow does, moving as it moves now and turning at (wx, wy, wz): a ragdoll where
   * the fall budget has room, a topple by its reaction where it has not (server/falls.ts, server/reactions.ts).
   */
  knock(e: number, wx?: number, wy?: number, wz?: number): void;
  /** What the ragdoll checkpoints sent to clients have cost (server/corpse-motion.ts). */
  readonly corpseMotion: { readonly stats: { readonly bytes: number; readonly checkpoints: number; readonly corrections: number; readonly deferred: number } };
  readonly balls: Balls;
  readonly play: Play;
  readonly overhead: Overhead;
  readonly gaze: Gaze;
  readonly hurt: Hurt;
  /** Null unless the host was asked to keep the wild stocked and the map has spawn regions. Under a -NoDinos flag it makes nothing. */
  readonly spawner: Spawner | null;
  /** Null for a map that parks no car. */
  readonly carReturn: CarReturn | null;
  /** The map's buildings coming down where what carried them broke (server/city-collapse.ts). */
  readonly cityCollapse: CityCollapse;
  /** The map's buildings returning whole when nobody is near (server/city-regrow.ts). */
  readonly cityRegrow: CityRegrow;
  /** Supply drops, and the drop book they are rolled from (server/supply.ts). */
  readonly supply: Supply;
  readonly airSupport: AirSupport;
  /** Trailers on fifth wheels (server/hitches.ts). */
  readonly hitches: Hitches;
  readonly supplyBook: BookStore;
  /** Map events, the kinds modules define, and the event book that switches, schedules and tunes them (server/mapevent/events.ts). */
  readonly mapEvents: MapEvents;
  readonly eventBook: Store<EventBook>;
  /** The loadouts new survivors are given, kept beside the save (server/loadout/store.ts). */
  readonly loadoutBook: LoadoutStore;
  /** Hands loadouts out: to a new survivor, after a death, and when an admin asks (server/loadout/loadouts.ts). */
  readonly loadouts: Loadouts;
  /** Creative mode and what a connection has with no sign-in (server/creative.ts). */
  readonly creative: Creative;
  /** Where a survivor without a body may rise, and its choosing (server/beds.ts). */
  readonly beds: Beds;
  /** The cluster the server is part of (-clusterid), or null for one alone. */
  readonly cluster: Cluster | null;
  /** The cluster's garment editions and, to come, its named people (server/people/store.ts): in its folder, else beside the save. */
  readonly people: PeopleStore;
  /** Bodies found inside a node or a piece as their chunk or a node near them loaded, and set free (server/place.ts). */
  readonly settled: { readonly bodies: number };
  /** The list settings that name classes, as tables, and the names this build lacks. */
  readonly lists: Lists;
  /** The content-changing settings the server skipped at startup, one line each. */
  readonly passed: readonly string[];
  /** A lingering body does not count. */
  online(pid: number): boolean;
  /** Sets a live setting by ARK's name. Returns "" if it was set, or the reason it was not. It lasts until the server restarts. */
  setSetting(name: string, words: string): string;
  /**
   * Sets a live setting from the admin page, a list or a command-line flag too (`-Name`), and keeps it across restarts
   * (settings/kept.ts). Null words take the page's value away. `why` is "" if it was done; `unkept` says why the
   * change, though made, was not written beside the save.
   */
  pageSetting(name: string, words: string | null, by?: Actor): { why: string; unkept?: string };
  /** What the admin page set. */
  readonly kept: KeptSettings;
  /** Reads the live file again now. Returns the report lines. */
  readLive(): string[];
  /** The setting values a loaded save's timers were computed under. Null for a new world. */
  readonly loadedUnder: Record<string, number> | null;
  readonly projectiles: Projectiles;
  readonly vehicleWeapons: VehicleWeapons;
  /** Smoke and gas where grenades went off (W5). */
  readonly clouds: Clouds;
  readonly progression: Progression;
  /** Each survivor's points, kept by ID in shop.sqlite (server/shop/points.ts). */
  readonly points: Points;
  /** Kits, offers and the things the shop buys, over each survivor's points (server/shop/shop.ts). */
  readonly shop: Shop;
  /** The shop's screen, sent to the sessions that have it open. */
  readonly shopFeed: ShopFeed;
  readonly shopStore: ShopStore;
  /** Null for a world whose map has no resource nodes. */
  readonly harvest: Harvest | null;
  readonly deadlines: DeadlineHeap;
  readonly persistence: Persistence | null;
  /** The folder the world's save is in, for a page's passing files; null for a world with no save. */
  readonly saveFolder: string | null;
  /** Who did what as an admin, and when (server/acts.ts). */
  readonly acts: Acts;
  /** The cluster's permission groups as this world holds them (server/permissions/permissions.ts). */
  readonly permissions: Permissions;
  /** Makes one permission change as `by`: the one way commands, pages and modules change them. Answers "" or why not. */
  changePermissions(by: Actor, op: PermissionOp): string;
  /**
   * The session's survivor claims its own staff password, giving `typed` as the one it has ("" for none). The new password
   * is in the answer and nowhere else. A wrong one given is counted as `enablecheats` counts a wrong password.
   */
  claimPassword(c: Client, typed: string): { readonly why: string; readonly password: string };
  /**
   * Works a session's standing out again from the permissions file as it is now, before it acts on what its groups give:
   * this map's view may be a poll behind another map's change. Answers false where the file could not be read.
   */
  freshStanding(c: Client): boolean;
  /** Takes survivor `id`'s password away as `by`. Answers "" or why not. */
  clearPassword(by: Actor, id: string): string;
  /** Shows or hides one of the session's survivor's own chat tags. Answers "" or why not. */
  chooseTag(c: Client, tag: string, show: boolean): string;
  /**
   * Makes an import's changes as `by`, who needs the top rank there is: each under the rule, all as one act that names
   * `what`. Where a group its plan saw changed before the write, nothing is made or logged, and `changed` says so.
   */
  importPermissions(by: Actor, what: string, plan: ImportPlan): Applied & { readonly why: string };
  /** A session as its groups know it, or null before it has a survivor with an ID. */
  subjectOf(c: Client): PermissionSubject | null;
  readonly loaded: LoadReport | null;
  readonly console: Console;
  /** Carries events to modules. */
  readonly bus: Bus;
  readonly modules: Modules;
  /** Writes a line to the host's own log. */
  readonly say: (line: string) => void;
  /** How survivors sign in here (server/signin/method.ts). */
  readonly signin: SignIn;
  readonly discord: DiscordSignIn;
  readonly adminPassword: string | null;
  readonly clusterPassword: string | null;
  readonly dev: boolean;
  /** `id` is a content id. Returns the entity index, or -1. */
  /** A creature at (x, z), on the ground there or with its feet at `y`. Its entity index, or -1 where there is no room. */
  spawnCreature(id: string, x: number, z: number, level: number, why?: string, y?: number): number;
  discardCreature(rec: EntityRecord): void;
  /** Creates a normal vehicle record/entity; ownerTeam is legal title, separate from its driver. */
  spawnVehicle(id: string, x: number, z: number, ownerTeam?: number, yaw?: number, start?: VehicleStart): number;
  /** Recomputes a body's vitals' maxima, movement modifiers, level and gear. Call it after changing its stat points or what it carries. */
  refreshBody(rec: EntityRecord): void;
  /** Run a console line as the operator, or as `client`. Returns what it printed. */
  exec(line: string, client?: Client): string;
  /** Time between ticks goes to Discord posts, the database checkpoint and Cast's region reads. */
  idle(spareMs?: number): void;
  /** Commit and close the store. */
  shutdown(): void;
  /** Settles once the posts to Discord that the shutdown sent are answered, two seconds at most. */
  flushed(): Promise<void>;
  /**
   * Says the server stops in `seconds`, to every session and to whoever joins meanwhile, and stops it then by
   * `onStop`. Returns "" if the stop is set, or why not. A stop already set is set again at the new time.
   */
  stopIn(seconds: number): string;
  /** Takes back a stop that was said. Returns whether there was one. */
  stopCancel(): boolean;
  /** Seconds until the stop that was said, or -1. */
  readonly stopLeft: number;
  /** Stops the process the host runs in, once it has said "go" to its pages. Whoever starts the server gives it. */
  onStop: (() => void) | null;
}

/** One minute, in ticks. */
const DECAY_SAVE_TICKS = 1800;
/** How long commits have failed, in ticks, before sessions are told and before logins are refused. */
const UNSAVED_TELL_TICKS = 10 * TICK_RATE;
/** An hour. A world no survivor has been in since its last backup is backed up this far apart at most. */
const DRIFT_TICKS = 3600 * TICK_RATE;
const UNSAVED_REFUSE_TICKS = 60 * TICK_RATE;

/** The registry a server with these rules runs on. A world built before its host must be built from this. */
export function contentFor(content: Registry, rules: Rules): Registry {
  return deriveRegistry(content, tuningOf(rules, new Lists(rules, content), content).tuning);
}

/** A host that fails to start lets go of its save, so the next try can open it. */

/** Seconds a survivor knocked off their feet has no hold on where they go, where it cannot fall as a ragdoll. */
const KNOCKDOWN_SECONDS = 1.2;
/** Seconds a skater who missed a landing stumbles before they can walk or ride again. */
const SKATE_STUMBLE_SECONDS = .6;
/** Seconds a survivor getting up from a fall is held still. */
const GET_UP_SECONDS = 0.5;
/** A car door's blow: so much and so much a metre a second the car goes, at most so much. */
const DOOR_HARM_BASE = 8;
const DOOR_HARM_PER = 1.5;
const DOOR_HARM_MOST = 50;
export function createHost(content: Registry, opts: HostOptions = {}): Host {
  const opened: { close(): void }[] = [];
  try {
    return makeHost(content, opts, opened);
  } catch (err) {
    for (const store of opened) {
      try {
        store.close();
      } catch {
        // The error that stopped the start is the one to report.
      }
    }
    throw err;
  }
}

const SERVER_START = event("server.start");
const SERVER_TICK = event("server.tick");
const SERVER_SECOND = event("server.second");
const SERVER_SAVE = event("server.save");
const SERVER_SAVE_FAILED = event("server.saveFailed");
const SERVER_SAVED = event("server.saved");
const SERVER_STOP = event("server.stop");
const SERVER_SETTINGS = event("server.settings");
const SESSION_JOIN = event("session.join");
const SESSION_PRESENCE = event("session.presence");
const SESSION_LEAVE = event("session.leave");
const SESSION_SPAWN = event("session.spawn");
const DEATH = event("death");
const BODY_OUT = event("body.out");
const PERM_CHANGED = event("perm.changed");

/**
 * The folder a server of cluster `id` shares with the others: ARK's -ClusterDirOverride, or where it is not given, `clusters`
 * beside the save, as ARK's servers of one installation share its Saved/clusters. Both hold a folder for each cluster id.
 */
export function clusterRoot(rules: Rules, dbPath: string, id: string): string {
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(id) || id.startsWith(".")) throw new Error(`-clusterid=${id}: a cluster id is 1 to 64 letters, digits, dots, dashes and underscores`);
  const over = rules.flag("ClusterDirOverride");
  return join(typeof over === "string" && over !== "" ? resolve(over) : join(dirname(resolve(dbPath)), "clusters"), id);
}

/** A file's bytes as a plain array: a Buffer's slice is a view, which would keep the whole file with what is copied out of it. */
function fileBytes(path: string): Uint8Array {
  const b = readFileSync(path);
  return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
}

function makeHost(core: Registry, opts: HostOptions, opened: { close(): void }[]): Host {
  // A map's landmarks bring their own definitions, compiled after the core's.
  const given = opts.world || !opts.map ? null : parseMap(typeof opts.map === "string" ? fileBytes(opts.map) : opts.map);
  const content = withContent(core, given?.content?.defs ?? []);
  // Before the rules are read: a module's rows are in the catalogue, and rules made earlier take their defaults.
  extendModules(opts.modules ?? []);
  // The config files are the truth at every start (D88). No rule is read from the save.
  const rules = opts.config ?? new Rules();
  rules.adopt();
  // The admin page's values are laid over them, from their own file beside the save.
  const kept = new KeptSettings(opts.dbPath ? `${opts.dbPath}.settings.json` : null, rules);
  const keptSaid = kept.load();
  kept.check = () => (contentNow().reg === null ? `gives content that does not compile: ${contentNow().fault}` : "");
  const lists = new Lists(rules, content);
  // Settings that change content are applied to the definitions once, before anything reads them (D90). From here on `reg` is the only registry.
  const tuned = tuningOf(rules, lists, content);
  lists.warm();
  const derived = deriveRegistry(content, tuned.tuning);
  if (opts.world && opts.world.reg.hash !== derived.hash) throw new Error("a world made before its host must be made of the content the host's settings give: contentFor(content, rules)");
  // The registry in force. A setting that changes content replaces it while the server runs (recontent, below).
  let reg = opts.world ? opts.world.reg : derived;
  const storeOptions = { ...opts.store, allowNetworkDisk: opts.store?.allowNetworkDisk ?? rules.flag("AllowNetworkSave") === true };
  const store = opts.dbPath ? new WorldStore(opts.dbPath, reg, storeOptions) : null;
  if (store) opened.push(store);
  const mapFile = opts.world || typeof opts.map === "string" ? null : (opts.map ?? provingFile(reg));
  const parsed = given ?? (mapFile ? parseMap(mapFile) : null);
  if (parsed) opts.onMapLoaded?.(parsed);
  // Every world starts from the map's statics. A save's chunks are laid over them (Persistence.load).
  const world = opts.world ?? createMapWorld(reg, parsed!, { entityMax: opts.entityMax ?? rules.num("MaxEntities"), entityStart: opts.entityStart });
  // The map's hangar: its one jet, a place of its own that keeps one to a world (server/car-return.ts). Its id makes its origin <map>/hangar.
  const site = opts.hangar !== undefined ? opts.hangar : HANGARS[world.mapId] ?? null;
  const hangar: MapVehicle[] = site && reg.index.has("core:jet") ? [{ kind: "core:jet", id: "hangar", x: site.x, z: site.z, yaw: Math.round(site.yaw / (2 * Math.PI) * 65536) & 65535 }] : [];
  world.trust.alliances.rules = rules;
  world.clock.cycle = rules.num("DayCycleSpeedScale");
  world.clock.day = rules.num("DayTimeSpeedScale");
  world.clock.night = rules.num("NightTimeSpeedScale");
  world.hairRate = hairRate(rules.num("HairGrowthSpeedMultiplier"));
  // A new world starts at nine in the morning.
  world.dayOffset = offsetForHour(world.tick, 9, world.clock);
  if (opts.clips) world.anim = new HumanAnim(opts.clips);
  if (opts.clips && opts.rigs) world.rigs = buildRigs(opts.rigs, opts.clips);
  world.anims = creatureAnims(reg, (d) => world.rigs.get(d.mesh), world.rigs.get("core:pitbull_pup"));
  let settingsAt: { dirty: boolean; version: number } | null = null;
  let settingsToldAt = -1;
  // A server of a cluster takes its world id there, and the save keeps it: its records are numbered under it for good.
  const clusterFlag = rules.flag("clusterid");
  const clusterId = typeof clusterFlag === "string" ? clusterFlag : "";
  if (clusterId !== "" && !store) throw new Error(`-clusterid=${clusterId}: a server of a cluster needs a save, so give it --db`);
  const cluster = store && clusterId !== "" ? Cluster.open(clusterRoot(rules, store.path, clusterId), clusterId, store) : null;
  if (cluster) opened.push({ close: () => cluster.stop() });
  // Alone, it would let a name be taken whose survivor is away, and never see it come back.
  const member = store?.meta("cluster") ?? null;
  if (!cluster && member !== null) throw new Error(`this save is in the cluster ${member}: start it with -clusterid=${member} and the folder it used, so that what left it can come back`);
  const records = new Records(opts.worldId ?? cluster?.world ?? (store && !store.fresh ? Number(store.meta("world_id") ?? 1) : 1));
  const activity = new SurvivorActivity(records);
  const radio = new Radio(world, records);
  const say = opts.log ?? ((line: string) => console.log(line));
  for (const line of keptSaid) say(line);
  // Carries events to modules. Made before the systems, so that each can raise its own.
  const bus = new Bus();
  bus.log = say;
  if (opts.now) bus.now = opts.now;
  // The physics lane is timed by the same clock: without one, nothing gives way to physics (server/lane.ts).
  const seats = rules.flag("WinLiveMaxPlayers");
  const game = new GameServer(world, {
    password: rules.text("ServerPassword"),
    motdSeconds: rules.num("Duration"),
    viewCap: rules.num("ViewCap"),
    snapshotBytesMax: rules.num("SnapshotBytesMax"),
    pendingPerAddress: rules.num("PendingPerAddress"),
    ...opts.game,
    maxClients: opts.game?.maxClients ?? (typeof seats === "string" && seats !== "" ? Number(seats) : rules.num("MaxPlayers")),
  });
  if (opts.now) game.lane.setClock(opts.now);
  game.bus = bus;
  // A full world still has a place for every survivor that may join.
  world.ents.reserve = game.clients.length;
  /** Survivors made since they were last told of: a module hears of each once, as new. */
  const made = new Set<number>();
  const joined = (c: Client): void => {
    if (c.joined) return;
    c.joined = true;
    activity.login(c.pid);
    survivorLog.enter(c);
    bus.after(SESSION_JOIN, { pid: c.pid, name: c.name, isNew: made.delete(c.pid) });
  };
  let started = false;
  /** Creates the entity store had refused when the log last said so, and the tick from which it may say so again. */
  let refusedTold = 0;
  let refusedNext = 0;
  // An admin's acts and a staff member's are each counted apart in the journal, so no number of deaths, open commands or
  // a moderator's own acts pushes an admin's out of the save.
  const persistence = store ? new Persistence(world, records, store, { journalApart: [OP_ADMIN, OP_STAFF], ...(opts.journalKeep ? { journalKeep: opts.journalKeep } : {}) }) : null;
  const loaded = persistence ? persistence.load() : null;
  const commitEvery = opts.commitEvery ?? 6;
  const survivor = reg.index.get("core:survivor")!;
  const survivorMove = reg.move[survivor]!;
  const names = new Map<string, number>();
  // One heap for every deadline. A system asks it for a kind of its own, and is given the entries of that kind as they come due.
  const deadlines = new DeadlineHeap();
  const survival = new Survival(world, records, deadlines);
  survival.rules = rules;
  survival.bus = bus;
  const items = new Items(world, records);
  const relook = new Relook({ world, game, records, items, survivor });
  items.bus = bus;
  // Inventory transactions finish before their derived movement and equipment state is refreshed.
  const inventoryChanged = new Set<EntityRecord>();
  items.onChange = (rec) => {
    if (rec.deathKit || reg.defs[rec.kind]?.type === "species") inventoryChanged.add(rec);
  };
  if (persistence) {
    // The ledger is written once something is minted, so a save without one has minted nothing.
    items.restore(loaded!.fresh ? "{}" : ((persistence.store.meta("ledger") as string | null) ?? "{}"));
    const dropped = persistence.store.dropped;
    if (dropped.count.size > 0) {
      // What went with the content an operator chose to go on without leaves the ledger too.
      for (const [item, n] of dropped.burn) items.burned[item] = items.burned[item]! + n;
      items.dirty = true;
      say(`left out, as --allow-missing-content asked, and gone from the save at its next commit: ${[...dropped.count].map(([id, n]) => `${n} of ${id}`).join(", ")}`);
      if (dropped.burn.size > 0) say(`what they held went with them: ${[...dropped.burn].map(([item, n]) => `${n} of ${reg.ids[item]}`).join(", ")}`);
    }
    const wrong = items.audit();
    if (wrong.length > 0 && !opts.allowLedgerMismatch) throw new Error("the item ledger does not balance:\n" + wrong.join("\n"));
    persistence.sidecar("ledger", items);
    if (!loaded!.fresh) game.sessions.refusals.restore(persistence.store.meta("refused") as string | null);
    persistence.sidecar("refused", game.sessions.refusals);
    persistence.open = (path) => new WorldStore(path, reg, storeOptions);
  }
  const creatures = new Creatures(world, game, records, survival, opts.seed ?? 1, opts.wakeRadius ?? 3);
  const creatureTraits = new CreatureTraits({ world, records, refresh: rec => refreshBody(rec), healthChanged: rec => survival.init(rec) });
  survival.healthMultiplier = rec => creatureTraits.healthOf(rec);
  creatures.bus = bus;
  creatures.swimGain = rules.num("OxygenSwimSpeedStatMultiplier");
  /** The chunk each session's focus keeps awake. */
  const focus = new Map<number, number>();
  /** The chunk a session's body standing apart keeps awake while the session plays a tame (server/play.ts). */
  const apartFocus = new Map<number, number>();
  const recordOf = (name: string) => {
    const pid = persistence ? persistence.survivors.get(name) : names.get(name);
    return pid === undefined ? undefined : records.byPid.get(pid);
  };

  const spawnCreature = (id: string, x: number, z: number, level: number, why = "wild", y?: number): number => {
    const kind = reg.index.get(id);
    const e = kind === undefined ? -1 : creatures.spawn(kind, x, z, level, why, y);
    if (e >= 0 && reg.vehicle[kind!]) urban.register(e);
    if (e >= 0 && persistence) persistence.attach(records.byPid.get(world.ents.pid[e]!)!, e);
    return e;
  };
  const restVehicle = (e: number, frame: VehicleRestFrame): void => {
    const ents = world.ents, v = ents.vrow[e]!, def = reg.vehicle[ents.kind[e]!]!;
    const { x, y, z, yaw } = frame;
    ents.yaw[e] = Math.round(yaw / (2 * Math.PI) * 65536) & 65535;
    ents.vx[e] = ents.vy[e] = ents.vz[e] = 0;
    ents.vehicleYawRate[v] = ents.vehiclePitchRate[v] = ents.vehicleRollRate[v] = 0;
    ents.steering[v] = 0;
    ents.vehicleGroundPitch[v] = ents.vehicleGroundRoll[v] = ents.vehicleRideOffset[v] = ents.vehicleRideVelocity[v] = 0;
    ents.vehicleEngineOn[v] = ents.vehicleCollective[v] = ents.vehicleRotorRpm[v] = ents.vehicleShiftTime[v] = 0;
    ents.vehicleRpm[v] = isWheelVehicle(def) ? def.spec.drivetrain?.idleRpm ?? 0 : 0;
    ents.vehicleGear[v] = isJetVehicle(def) ? 1 : 0;
    ents.flags[e] = isBoatVehicle(def) ? ents.flags[e]! & ~F_GROUNDED : ents.flags[e]! | F_GROUNDED;
    ents.vehicleYaw[v] = yaw; ents.vehiclePitch[v] = frame.pitch; ents.vehicleRoll[v] = frame.roll;
    ents.vehicleQx[v] = frame.qx; ents.vehicleQy[v] = frame.qy; ents.vehicleQz[v] = frame.qz; ents.vehicleQw[v] = frame.qw;
    if (ents.y[e] !== y) ents.setPosition(e, x, y, z);
  };
  const parkVehicle = (id: string, x: number, z: number, ownerTeam: number, yaw: number, why: string, start: VehicleStart = {}): number => {
    const kind = reg.index.get(id);
    if (kind === undefined || !reg.vehicle[kind] || !Number.isSafeInteger(ownerTeam) || ownerTeam < 0 || !Number.isFinite(yaw)) return -1;
    const def = reg.vehicle[kind]!;
    const y = start.y ?? vehicleRestY(world, def, x, z, yaw);
    if (!Number.isFinite(y) || [start.hull, start.engine, start.rotor, start.fuel].some(n => n !== undefined && (!Number.isFinite(n) || n < 0 || n > 1))) return -1;
    if (start.airborne && isRotorVehicle(def)) { if (!helicopterAirspace(world, x, y, z, yaw, def)) return -1; }
    else if ((why === "cast" || isAircraft(def) || isBoatVehicle(def)) && !vehiclePlaceFree(world, x, y, z, yaw, def)) return -1;
    const e = creatures.spawn(kind, x, z, 1, why, y);
    if (e < 0) return e;
    const rec = records.byPid.get(world.ents.pid[e]!)!;
    if (isSkateboard(def)) rec.name = "Street skateboard";
    rec.team = ownerTeam; rec.yaw = Math.round(yaw / (2 * Math.PI) * 65536) & 65535;
    world.ents.yaw[e] = rec.yaw;
    // Registered once turned, so the parked state it saves at once has its yaw.
    urban.register(e);
    const ents = world.ents, v = ents.vrow[e]!;
    restVehicle(e, vehicleRestFrame(world, def, ents.x[e]!, ents.y[e]!, ents.z[e]!, yaw, start.y === undefined));
    ents.fuel[v] = Math.fround((start.fuel ?? 1) * def.spec.fuelCapacity);
    ents.vehicleEngineCondition[v] = start.engine ?? 1; ents.vehicleRotorCondition[v] = start.rotor ?? 1;
    ents.vehicleHullCondition[v] = Math.max(.01, start.hull ?? 1); ents.vehicleFlooding[v] = 0;
    if (start.origin) {
      rec.extra.set(VEHICLE_ORIGIN, new TextEncoder().encode(start.origin));
      // A found vehicle's hold is rolled when it is first opened (server/loot.ts).
      sealLoot(rec, 0, opts.seed ?? 1, world.tick);
    }
    if (persistence) persistence.attach(rec, e);
    records.dirty.add(rec.pid);
    items.inv(rec);
    refreshBody(rec);
    if (start.hull !== undefined && rec.vitals) survival.add(rec, V_HEALTH, -(1 - Math.max(.01, start.hull)) * rec.vitals.max[V_HEALTH]! / 1e6);
    urban.initialized(e);
    return e;
  };
  const spawnVehicle = (id: string, x: number, z: number, ownerTeam = 0, yaw = 0, start: VehicleStart = {}): number => parkVehicle(id, x, z, ownerTeam, yaw, "admin", start);
  const containers = new Containers({ world, game, records, items });
  const death = new Death({ world, game, records, items, survival, creatures, persistence, deadlines, rules, bus, containers });
  items.spillHarvest = (rec, item, n) => death.overflow(rec, item, n);
  containers.emptied = (box) => death.remove(box);
  const progression = new Progression(world, records, items, deadlines);
  progression.rules = rules;
  progression.bus = bus;
  const harvest = world.nodeField ? new Harvest(world, game, records, items, progression, deadlines, (opts.seed ?? 1) + 31) : null;
  if (harvest) {
    harvest.rules = rules;
    harvest.lists = lists;
  }
  const buffs = new Buffs(world, records, survival, deadlines);
  const spawns = spawnTables(reg, rules, lists);
  // No spawn region here is forced, streamed, put by hand or in water, so each -NoDinosExcept flag is -NoDinos.
  const quiet = (): boolean => ["NoDinos", "NoDinosExceptForcedSpawn", "NoDinosExceptStreamingSpawn", "NoDinosExceptManualSpawn", "NoDinosExceptWaterSpawn"].some((f) => rules.flag(f) === true);
  const stocked = opts.wild ? new Spawner({ world, game, records, creatures, items, survival, buffs, persistence, rules, deadlines, tables: spawns.tables }, (opts.seed ?? 1) + 101) : null;
  const spawner = stocked && stocked.regions.length > 0 ? stocked : null;
  // A flag may be set and taken away while the server runs, so the spawner is there either way and is told.
  if (spawner) spawner.quiet = quiet();
  // The save keeps the setting values its timers were computed under, so they can be re-timed under other rules.
  const loadedUnder = persistence && !loaded!.fresh ? timersOf(persistence.store.meta("settings_at")) : null;
  if (persistence) {
    const at = { dirty: true, version: rules.version, serialize: () => JSON.stringify({ timers: rules.timers() }) };
    persistence.sidecar("settings_at", at);
    settingsAt = at;
  }
  const combat = new Combat({ world, game, records, items, survival, progression, creatures, buffs, rules, lists, harvest, bus, rigs: opts.rigs }, (opts.seed ?? 1) + 53);
  const fishers = new Ichthyornis(world, creatures, records, items, combat, death);
  containers.eye = (e, out) => { combat.eye(e, out); };
  creatures.onStrike = (e, punch) => combat.bite(e, punch);
  const tribes = new Tribes(world, records);
  const fought = new Fought(() => world.tick, world.trust);
  combat.onFought = (pidA, teamA, pidB, teamB) => fought.mark(pidA, teamA, pidB, teamB, world.tick);
  tribes.rules = rules;
  tribes.bus = bus;
  if (persistence && !loaded!.fresh) tribes.restore(persistence.store.meta("tribes"));
  const survivorLog = new SurvivorLog({ world, records, tribes, rules, persistence, opAdmin: OP_ADMIN, opActs: [OP_STAFF, OP_OPEN], opDeath: OP_DEATH, causes: CAUSE_WORDS, say }, opts.survivorLog);
  opened.push({ close: () => survivorLog.stop() });
  const ids = new SurvivorIds(records);
  // The cluster's permission groups, kept in its folder for every world, else beside the save, else in memory.
  const signinStore = new SignInStore(cluster ? join(cluster.folder.root, "signin.sqlite") : opts.dbPath ? `${opts.dbPath}.signin.sqlite` : ":memory:");
  const discord = new DiscordSignIn({
    store: signinStore,
    world: records.worldId,
    api: new DiscordApi(opts.discord?.fetch, opts.discord?.site),
    say,
    ...(opts.discord?.now ? { now: opts.discord.now } : {}),
    ...(opts.discord?.page ? { page: opts.discord.page } : {}),
    peers: () => cluster?.destinations() ?? [],
    config: () => ({
      clientId: rules.text("DiscordClientId").trim(),
      secret: opts.discord?.secret || rules.text("DiscordClientSecret"),
      botToken: opts.discord?.botToken || rules.text("DiscordBotToken"),
      guild: rules.text("DiscordGuild").trim(),
      roles: rules.text("DiscordRoles").split(/[\s,]+/).filter(Boolean),
      channel: rules.text("DiscordChannel").trim(),
      days: rules.num("DiscordSignInDays"),
      recheckMinutes: rules.num("DiscordRecheckMinutes"),
      outageHours: rules.num("DiscordOutageHours"),
      invite: discordOf(rules.text("DiscordUrl")),
      help: cut(plain(rules.text("DiscordAccessText")), ABOUT_MAX),
      helpUrl: accessLinkOf(rules.text("DiscordAccessUrl")),
    }),
  });
  const signin = new SignIn(rules, [discord]);
  const permissionStore = new PermissionStore(cluster ? join(cluster.folder.root, "permissions.sqlite") : opts.dbPath ? `${opts.dbPath}.permissions.sqlite` : ":memory:");
  opened.push(permissionStore);
  // Points are the cluster's, as its permissions are: by survivor ID, in no save.
  const shopStore = new ShopStore(cluster ? join(cluster.folder.root, "shop.sqlite") : opts.dbPath ? `${opts.dbPath}.shop.sqlite` : ":memory:", records.worldId, opts.survivorLog?.wall ?? Date.now);
  shopStore.patience(250);
  opened.push(shopStore);
  const receipts = persistence ? new TradeReceipts(shopStore, persistence, say) : null;
  // The cluster's people, shared by its worlds as its permission groups are; prints and manifests go with its screens' media.
  const root = cluster?.folder.root;
  const people = new PeopleStore(root ? { db: join(root, "people.sqlite"), media: join(root, "media"), tmp: join(root, "tmp") } : opts.dbPath ? { db: `${opts.dbPath}.people.sqlite`, media: `${opts.dbPath}.media` } : { db: ":memory:" });
  opened.push(people);
  items.editions = people;
  game.own.add<string>({ kind: OWN_PEOPLE, unsent: "", version: () => people.manifestId, write: (w) => w.string(people.manifestId) });
  const permissions: Permissions = new Permissions({
    store: permissionStore,
    world: cluster?.world ?? 0,
    now: opts.survivorLog?.wall ?? Date.now,
    say,
    ...(opts.claimWaitMs === undefined ? {} : { claimWaitMs: opts.claimWaitMs }),
    tribeMembers: (team) => (tribes.byId.get(team)?.members ?? []).map((pid) => records.byPid.get(pid)).map((rec) => (rec ? idText(rec) : "")).filter((id) => id !== ""),
  });
  // Before anything can make an ID or a team, so a save put back from a backup or started afresh makes none twice.
  const behindFrom = catchUp(permissions, records, say);
  const register = new IdRegister(permissions, records, say);
  const tribeStore = new TribeStore(permissionStore, records.worldId, () => permissions.now());
  // What the cluster's folder says came and went that the save does not know is done again now, before anything resumes.
  cluster?.start(
    {
      get reg() {
        return reg;
      },
      world,
      records,
      items,
      persistence: persistence!,
      rules,
      lists,
      tribes,
      game,
      bus,
      mayLeave: (c, rec) => (rec.out ? "you are unconscious" : riding.riding(c) ? "get off your mount first: it stays here" : urban.riding(c) ? "get out of the vehicle first: it stays here" : carry.holding(c) >= 0 ? "put down what is in your arms first" : ""),
      beforeSeal: () => receipts!.beforeSeal(),
      suspend: (rec, off) => { if (off) activity.checkpoint(rec.pid); survival.suspend(rec, off); },
      adopt: (rec) => {
        if (ids.take(rec)) register.made(rec);
        else register.knows(rec);
        survival.restore(rec, false);
        progression.resume(rec);
        buffs.restore(rec, false);
      },
      forget: (rec) => {
        ids.drop(rec);
        buffs.died(rec);
        survival.forget(rec.pid);
        inHand.delete(rec.pid);
        wornSeen.delete(rec.pid);
      },
      say,
      signin: () => signin.announced(),
    },
    loaded!.fresh,
  );
  // Survivors of a save made before IDs get theirs here, in pid order, so the same save numbers them alike every time.
  for (const pid of [...(persistence?.survivors.values() ?? [])].sort((a, b) => a - b)) {
    const rec = records.byPid.get(pid);
    if (!rec) continue;
    if (ids.take(rec)) register.made(rec);
    else register.knows(rec);
  }
  register.write();
  // MaxNumberOfPlayersInTribe counts a tribe on every world of the cluster. A save put back or started afresh no longer
  // holds some survivors the register placed here: they stop counting, unless they left by a transfer.
  tribes.book = tribeStore;
  // Server feeds and each webhook's send slot, kept in the cluster's folder for every world, else beside the save, else in memory.
  const discordStore = new DiscordStore(cluster ? join(cluster.folder.root, "discord.sqlite") : opts.dbPath ? `${opts.dbPath}.discord.sqlite` : ":memory:");
  opened.push(discordStore);
  const webhooks = new WebhookSender({
    slots: discordStore, log: say,
    ...(opts.discord?.fetch && { fetch: opts.discord.fetch }),
    ...(opts.discord?.now && { now: opts.discord.now }),
  });
  /** The name this world goes by, as its announcement says it. */
  const worldName = (): string => (rules.text("SessionName") || mapLabel(world.reg, world.mapId)).slice(0, 100).replace(/\s+/g, " ");
  const tribeDiscord = new TribeDiscord(bus, {
    tribes, store: tribeStore, sender: webhooks, enabled: () => rules.on("TribeLogDiscord"),
    prefix: () => `[${worldName()} ${formatHour(hourOfDay(world.tick, world.dayOffset, world.clock))}]`,
  });
  /** The stop's last Discord posts, which settle within two seconds. */
  let discordFlush: Promise<void> = Promise.resolve();
  const tribeBook = new TribeBook(tribeStore, tribes, records, ids, world);
  if (persistence) {
    const storeId = tribeStore.revision().id;
    const imported = persistence.store.meta("alliance_store") === storeId;
    persistence.sidecar("alliance_store", { dirty: false, serialize: () => storeId });
    if (!imported) {
      const groups = savedAlliances(persistence.store.meta("alliances"));
      if (groups.length) tribeStore.alliances.importSave(persistence.saveId, groups);
      persistence.writeSidecar("alliance_store");
    }
  }
  let rosterFailing = false;
  try {
    const swept = tribes.book.sweep((id, name) => ids.find(id) !== null || (cluster?.away.has(name) ?? false));
    if (swept > 0) say(`the tribe roster let go of ${swept} ${swept === 1 ? "survivor" : "survivors"} this save no longer holds`);
  } catch (err) {
    say(`the tribe roster could not be swept: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (behindFrom >= 0) tellLost(permissions, records.worldId, behindFrom, (id) => ids.find(id) !== null, say);
  const tameLimits = new TameLimits({ world, records, rules, remove: discardCreature, tell: (team, text) => {
    tribes.writeLog(team, text);
    tellTeam(team, text);
  } });
  tribes.tameMerge = (from, to) => tameLimits.mergeFull(from, to);
  // A bola prevents mounting.
  const entangle = new Entangle({ world, game, records, buffs });
  combat.entangle = (victim, buff, by) => void entangle.give(victim, buff, by);
  const riding = new Riding({ world, game, records, tribes, rigs: opts.rigs, refresh: (rec) => refreshBody(rec), tangled: (rec) => entangle.tangled(rec) || buffs.has(rec, reg.index.get("core:giga_rage") ?? -1), onMount: (rec) => sentry.end(rec) });
  const taming = new Taming({ world, game, records, riding, items, survival, buffs, rules, lists, tribes, deadlines, creatures, progression, limits: tameLimits, onNotice: notice, openOf: (c) => containers.openOf(c), refresh: (rec) => refreshBody(rec), onTamed: (rec, owner) => {
    const e = records.entOf.get(rec.pid);
    spawner?.left(rec);
    // A new tame stays where it woke until ordered otherwise.
    if (e !== undefined) {
      creatures.mind.stay(e, 0xffffffff);
      creatures.claimed(e);
    }
    pitbull.join(rec, owner);
  } }, (opts.seed ?? 1) + 71);
  // Closing a creature reschedules its meal, because its food may have changed.
  containers.onShut.on((rec) => taming.meal(rec));
  riding.training = (c, e) => taming.training(c, e);
  const claims = new VehicleClaims({
    world, records, rules, tribes, notice,
    driverOf: car => {
      const seat = reg.vehicle[car.kind]?.seats.find(s => s.driver);
      return seat && records.byPid.get(urban.occupancy.occupant(car.pid, seat.id));
    },
    reownTrailer: (pid, owner) => hitches.reownTrailer(pid, owner),
  });
  const urbanMay = (me: EntityRecord, car: EntityRecord, victim: EntityRecord | null): number => {
    // In PvP a carjack takes any car but a tribemate's or an ally's in the seat.
    if (!rules.on("serverPVE")) return victim && !world.trust.isTarget(me.team, victim.team) ? RESULT_BUSY : RESULT_OK;
    const team = claims.teamOf(car);
    if (team !== 0 && !tribes.may(me, team)) return RESULT_NOT_YOURS;
    if (victim && team !== 0 && !tribes.may(victim, team)) return RESULT_OK;
    const kind = reg.defs[victim?.kind ?? -1];
    return !victim || kind?.type !== "species" || kind.class !== "survivor" || tribes.may(me, victim.team) ? RESULT_OK : RESULT_NOT_YOURS;
  };
  // A building's support is judged where its pieces break, and after a load where a save holds them broken.
  const cityCollapse: CityCollapse = new CityCollapse({ world, rules, game, records, survival, city: combat.city, harmed: (ref) => cityRegrow.harmed(ref) });
  combat.city.support = cityCollapse;
  cityCollapse.begin();
  // What was harmed returns when nobody is near, by the game's clock from its last harm.
  const cityRegrow = new CityRegrow({ world, rules, game, busy: (id) => cityCollapse.doubted(id) });
  combat.city.onHarm = (ref) => cityRegrow.harmed(ref);
  cityRegrow.begin(persistence && !loaded!.fresh ? (persistence.store.meta("cityRegrow") as string | null) : null);
  persistence?.sidecar("cityRegrow", cityRegrow.saved);
  const trees = new VehicleTrees(world, harvest, harvest ? combat.city : null, () => records.byPid.get(game.players.driving) ?? null);
  game.players.vehicleStep = trees.step;
  // Nothing inside a safe field is harmed, a vehicle's blow neither.
  const safeIn = (rec: EntityRecord): boolean => {
    const t = combat.fields.table, e = records.entOf.get(rec.pid);
    return t.safe > 0 && e !== undefined && t.safeAt(world.ents.x[e]!, world.ents.y[e]! + world.reg.bodyHeight[world.ents.kind[e]!]! * 0.5, world.ents.z[e]!, world.tick);
  };
  const ballSick = reg.index.get("core:ball_sick") ?? 0;
  const urban = new Urban({ world, game, records, items, creatures, rules, vehicleStep: game.players.vehicleStep, rigs: opts.rigs ?? [], refresh: (rec) => refreshBody(rec), may: urbanMay, tangled: rec => entangle.tangled(rec),
    disabled: car => ballSick !== 0 && buffs.has(car, ballSick),
    damage: (rec, points, by) => reg.vehicle[rec.kind] && safeIn(rec) ? 0 : wrecks.hurt(rec, points * (reg.vehicle[rec.kind] ? buffs.takenOf(rec) : 1), by),
    collisionDamage: (rec, points, by) => safeIn(rec) ? 0 : combat.vehicleHurt(rec, points * buffs.takenOf(rec), by, wrecks.hurt),
    settleClaim: car => claims.settle(car),
    claim: (actor, car, victim) => claims.claim(actor, car, victim),
    mayDisplaceRider: (by, vehicle, rider) => combat.vehicleDisplaces(by, vehicle, rider),
  });
  combat.onPanelHit.on((target, panel, damage) => urban.hitPanel(target, panel, damage));
  const vehicles = new VehicleService({ world, game, records, items, survival, urban,
    may: (actor, vehicle) => urbanMay(actor, vehicle, null) === RESULT_OK,
    hot: vehicle => claims.hot(vehicle),
    loot: (vehicle, by) => void loot.vehicle(vehicle, by),
    spawn: (kind, x, z, team, yaw, start) => parkVehicle(kind, x, z, team, yaw, "crafted", start),
    discard: e => { const pid = world.ents.pid[e]!; persistence?.detach(pid); creatures.remove(e); survival.forget(pid); records.delete(pid); },
  });
  // Its tribe may open a tamed creature while it is awake, and whoever may use a vehicle may open it.
  containers.canOpen.on((c, rec) => {
    const actor = records.byPid.get(c.pid);
    return !!actor && (reg.vehicle[rec.kind] ? urbanMay(actor, rec, null) === RESULT_OK : rec.team !== 0 && tribes.may(actor, rec.team));
  });
  containers.keepsBoatCargo = (c, e) => vehicles.keepsBoatCargo(c, e);
  const hitches = new Hitches({ world, game, records, urban, rules, claims, reowned: (pid, team, owner) => airSupport.reowned(pid, team, owner) });
  game.players.pairStep = (e, b, x, z, buttons, def, pilot) => hitches.step(e, b, x, z, buttons, def, pilot);
  urban.pairStep = game.players.pairStep;
  urban.towedBy = e => hitches.tractorOf(e);
  game.players.onVehicleStep.on(e => urban.impact(e));
  survival.onRated.on((rec) => {
    if (reg.vehicle[rec.kind]) urban.rated(rec.pid);
    else urban.checkJackHealth(rec);
  });
  game.players.feet.boarding = (actor, vehicle) => urban.boarding(actor, vehicle);
  urban.contacts = new VehicleContacts({
    world, records, combat, driverOf: e => urban.riderOf(e), pair: pair => urban.collisionPair(pair), linked: (a, b) => hitches.linked(a, b) || airSupport.joined(world.ents.pid[a]!, world.ents.pid[b]!), towing: e => hitches.trailerOf(e),
    // A car that strikes a survivor staggers them, or knocks them off their feet (Knockdowns) as a door does.
    struck: (body, dv, dx, dz, y, wx, wy, wz, by) => {
      if (reactions.shove(body, dv, dx, dz, y - world.ents.y[body]!, true, true) === TIER_FALL) knockDown(body, wx, wy, wz, by);
    },
    // A body lying as its ragdoll is not struck again where its entity stands in for it.
    down: (e) => falls.isDown(e),
    parkingBrake: e => urban.parkingBrake(e),
    resting: e => urban.resting(e),
    asleep: e => urban.asleep(e),
    boarding: (actor, vehicle) => urban.boarding(actor, vehicle),
    anchored: (e, opposing) => {
      const vehicle = records.byPid.get(world.ents.pid[e]!);
      if (!vehicle || vehicle.claim?.driven || !rules.on("serverPVE") || opposing.team === 0) return false;
      const team = claims.teamOf(vehicle);
      return team !== 0 && !world.trust.sameTribe(team, opposing.team) && urban.parked(e);
    },
  });
  // The use button gets off a mount, and sets down what is in the arms.
  const usingVehicleSeat = (c: Client) => urban.riding(c) || urban.jacking(c.pid);
  // A creature driven with no seat (possessed, or played from its ball) is let go of where it stands.
  const seatless = (c: Client) => c.drive >= 0 && c.ent >= 0 && world.ents.seat[c.ent] === 0 && !usingVehicleSeat(c);
  containers.riding = (c) => heavy.holding(c) || impale.held(c.pid) || usingVehicleSeat(c) || riding.riding(c) || carry.holding(c) >= 0 || seatless(c);
  // A drag is let go of first, and a rider looking at something heavy has its mount take it in its mouth.
  containers.offMount = (c) => (taming.calm(c) || heavy.letGo(c) || (!usingVehicleSeat(c) && heavy.useMounted(c) === RESULT_OK) || impale.held(c.pid) ? undefined : usingVehicleSeat(c) ? urban.dismount(c, true) : riding.riding(c) ? riding.dismount(c)
    : seatless(c) ? void (play.letGo(c) || game.release(c)) : void carry.drop(c));
  const breeding = new Breeding({ world, game, records, rules, lists, deadlines, creatures, persistence,
    full: (team, rec) => taming.full(team, rec), admitted: (rec) => tameLimits.admitted(rec), notice, tell: tellTeam,
    place: (rec) => death.place(rec), refresh: (rec) => refreshBody(rec), meal: (rec) => taming.meal(rec),
    take: (rec, item) => items.burnOne(rec, item, -1) }, (opts.seed ?? 1) + 89);
  breeding.imprint.riderOf = (rec) => {
    const e = records.entOf.get(rec.pid);
    return e === undefined ? null : riding.riderOf(e);
  };
  taming.onMate = (rec, what, by) => breeding.order(rec, what, by);
  const corpses = new Corpses({ world, game, records, items, deadlines, rules, lists, progression, death, containers, moved: () => movedSolids() }, (opts.seed ?? 1) + 103);
  // The vehicles that moved this tick and the heavy creatures walking, which wake the bodies near them.
  const solidsMoved: number[] = [];
  const movedSolids = (): readonly number[] => {
    solidsMoved.length = 0;
    for (const e of urban.contacts?.moved ?? []) solidsMoved.push(e);
    const ents = world.ents;
    for (let k = 0; k < creatures.awakeCount; k++) {
      const e = creatures.awake[k]!;
      if (ents.vx[e]! * ents.vx[e]! + ents.vz[e]! * ents.vz[e]! > 0.25 && solidOf(reg, ents.kind[e]!)) solidsMoved.push(e);
    }
    return solidsMoved;
  };
  death.corpses = containers.corpses = combat.corpses = corpses;
  const carry = new Carry({ world, game, records, items, survival, creatures, tribes, refresh: (rec) => refreshBody(rec) });
  breeding.imprint.carrierOf = (rec) => {
    const e = records.entOf.get(rec.pid);
    return e === undefined ? 0 : (carry.carrierOf(e)?.pid ?? 0);
  };
  const heavy = new Heavy({ world, game, records, place: (rec) => death.place(rec), refresh: (rec) => refreshBody(rec), arms: (c) => carry.holding(c) >= 0 });
  carry.heavy = (c, action, e) => heavy.command(c, action, e);
  creatures.mouthFull = (e) => heavy.mouthFull(e);
  containers.onHeavy = (c, e) => heavy.use(c, e);
  containers.meets = (e, ox, oy, oz, dx, dy, dz) => heavy.meets(e, ox, oy, oz, dx, dy, dz);
  const emotes = new Emotes({ world, game, rootChanged: e => {
    const rec = records.byPid.get(world.ents.pid[e]!);
    if (rec) refreshBody(rec);
  } }, (opts.seed ?? 1) + 127);
  const experience = new Experience({
    world, records, game, progression,
    awake: () => [creatures.awake, creatures.awakeCount],
    mountOf: (rec) => {
      const place = riding.occupancy.seatOf(rec.pid);
      return place ? (records.byPid.get(place.host) ?? null) : null;
    },
    riderOf: (rec) => combat.riderOf?.(rec) ?? null,
  });
  if (spawner) spawner.nest = (a, b, e) => breeding.nest(a, b, e);
  const eggs = new Eggs({ world, game, records, items, rules, deadlines, creatures, breeding, place: (rec) => death.place(rec) });
  breeding.warm = (e, team) => eggs.warm(e, team);
  function releaseCreature(rec: EntityRecord): void {
    impale.release(rec.pid);
    carry.release(rec.pid);
    heavy.release(rec.pid);
    creatureTraits.remove(rec);
  }

  function discardCreature(rec: EntityRecord): void {
    const e = records.entOf.get(rec.pid);
    releaseCreature(rec);
    for (const c of game.clients) if (c?.active && c.open === rec.pid) containers.close(c);
    if (rec.inv) items.burnAll(rec);
    buffs.died(rec);
    spawner?.left(rec);
    persistence?.detach(rec.pid);
    if (e !== undefined) creatures.remove(e);
    survival.forget(rec.pid);
    records.delete(rec.pid);
  }

  const balls = new Balls({
    world, game, records, items, rules, creatures, survival, buffs, taming, breeding, tribes, riding, carry, death, containers,
    claims, urban, vehicles, hitches, log: say,
    freight: pid => airSupport.engaged(pid),
    park: (e, frame) => {
      restVehicle(e, frame);
      urban.initialized(e);
    },
    detach: (rec, e) => {
      const ents = world.ents;
      rec.x = ents.x[e]!;
      rec.y = ents.y[e]!;
      rec.z = ents.z[e]!;
      rec.yaw = ents.yaw[e]!;
      rec.creatureMode = ents.creatureMode[e]!;
      persistence?.detach(rec.pid);
    },
    attach: (rec, e) => {
      persistence?.attach(rec, e);
      if (reg.vehicle[rec.kind]) urban.register(e);
      // What its body's load makes of it is worked out at the next tick, as it is for every body a load brings back.
      inventoryChanged.add(rec);
    },
    release: (rec, e) => {
      // A vehicle kept in a ball leaves the streets' own lists; a creature lets go of what it held.
      if (reg.vehicle[rec.kind]) {
        urban.changed(e);
        urban.retire(rec.pid);
        return;
      }
      releaseCreature(rec);
    },
    refresh: (rec) => refreshBody(rec),
    notice: (pid, text) => notice(pid, text),
    tell: tellTeam,
  });
  // What a slot stood for goes with its item: an egg's young (server/eggs.ts), or a soul ball's tame.
  items.onRefGone.on((ref) => balls.gone(ref));
  combat.onBall.on((c, rec, slot) => balls.click(c, rec, slot));
  const feces = new Feces({ world, records, items, deadlines, rules, eggs, woke: creatures.onWake, place: (rec) => death.place(rec) }, (opts.seed ?? 1) + 107);
  taming.leaveFeces = (rec, e) => feces.go(rec, e, false) !== null;
  const roars = new MountedRoars({ world, records, creatures, feces });
  game.players.onMountSecondary.on(e => roars.use(e));
  const healing = new DaeodonHealing({ world, records, rules, survival, game, taming, visible: (c, e) => skySight.maySee(c, e) });
  const sentry = new ParasaurSentry({ world, records, rules, survival, game, taming, creatures, tribes, tell: tellTeam,
    mark: (team, e, kind) => tactical.sensed(team, e, kind) });
  taming.sentry = sentry;
  const overhead = new Overhead({ world, records, breeding, game, survival, tribes, claims });
  // A sight's cone widens its session's view and holds what it is on awake (server/gaze.ts, D1079).
  // A look through a sight tells what it is on as far as the sight's gaze reaches (D1082).
  overhead.reach = (c) => gaze.lookReach(c);
  const wakeView = (chunk: number, delta: number): void => {
    creatures.watch(chunk, delta, woke);
    if (woke.length > 0) settled.bodies += settle(world, woke, relocated);
    woke.length = 0;
  };
  const gaze = new Gaze({ world, records, items, game, spot: (team, e, until) => tactical.spot(team, e, until), unspot: (team, e) => tactical.unspot(team, e), wake: wakeView });
  const hurt = new Hurt({ world, records, survival, deadlines });
  creatures.onAdopt.on((_e, rec) => hurt.follow(rec));
  taming.bred = (rec) => breeding.subject(rec);
  containers.onNearby = (c) => {
    const e = riding.deckSeat(c);
    return e < 0 ? urban.nearbyBoard(c) : containers.onRide!(c, e);
  };
  containers.onRide = (c, e) => {
    if (impale.held(c.pid) || pinned(world.ents.seatSlot[e])) return RESULT_BUSY;
    // Nothing is ridden, carried or boarded across a shell that bars the one reaching for it.
    if (c.ent >= 0 && reachBarred(world, c.ent, e)) return RESULT_DENIED;
    if (carry.holding(c) < 0) {
      const vehicle = urban.mount(c, e);
      if (vehicle >= 0) return vehicle;
    }
    // Using whoever sits on a creature is using the creature, as using a car's occupant is using the car.
    const on = world.ents.seat[e]! - 1;
    if (on >= 0 && world.ents.seatSlot[e] !== 0 && world.ents.gen[on] === world.ents.seatGen[e] && (world.ents.flags[on]! & F_ALIVE) !== 0) e = on;
    const rec = records.byPid.get(world.ents.pid[e]!);
    if (rec && rec.kind === pitbull.kind) {
      const code = pitbull.use(c, e, rec);
      if (code >= 0) return code;
    }
    // The use button claims an unclaimed young creature, and gives a claimed one the care it wants.
    if (rec && breeding.unclaimed(rec)) return breeding.claim(c, rec);
    if (rec && rec.grown !== 0) {
      const cared = breeding.imprint.care(c, rec);
      if (cared >= 0) return cared;
    }
    // Nobody rides, takes or opens what is in someone's arms. A small creature of the session's tribe is picked up.
    if (carry.held(e)) return RESULT_BUSY;
    if (rec && world.reg.taming[rec.kind]?.handSeconds) {
      const code = taming.offer(c, e, rec);
      if (code >= 0) return code;
    }
    const taken = carry.use(c, e);
    if (taken >= 0) return taken;
    // An ally may take a passenger seat on a tame that has seats.
    if (rules.on("bDisableDinoRiding")) return -1;
    if (!rec || rec.keyHash !== null || !mountSeats(world.reg, rec.kind, rec.saddle) || rec.out || rec.grown !== 0 || !world.trust.mayUse(records.byPid.get(c.pid)?.team ?? 0, rec.team)) return -1;
    return riding.mount(c, e);
  };
  // A held creature's peck spares its carrier and is credited to it, as a mount's bite is to its rider.
  combat.riderOf = (mount) => {
    const e = records.entOf.get(mount.pid);
    return e === undefined ? null : (play.playerRecOf(mount) ?? urban.riderOf(e) ?? riding.riderOf(e) ?? carry.carrierOf(e));
  };
  riding.played = (e) => play.playerOf(e) !== null;
  combat.playerOf = (tame) => {
    const e = records.entOf.get(tame.pid);
    return e === undefined ? null : play.playerOf(e);
  };
  // Who sits on a mount is spared its blows, whoever steers it.
  combat.seatedOn = (mount) => {
    const e = records.entOf.get(mount.pid);
    return e === undefined ? null : (urban.riderOf(e) ?? riding.riderOf(e) ?? carry.carrierOf(e));
  };
  // A tame its imprinter rides deals more and takes less (server/imprint.ts).
  const packs = new AllosaurPacks({ world, records, creatures, game, combat, buffs });
  combat.damageModifier = rec => creatureTraits.damageOf(rec) * packs.dealt(rec) * (1 + breeding.imprint.ridden(rec));
  combat.resistanceModifier = rec => {
    const seat = riding.occupancy.seatOf(rec.pid);
    const shield = seat && reg.saddlePulse[records.byPid.get(seat.host)?.saddle ?? 0]?.volley;
    return creatureTraits.takenOf(rec) * packs.taken(rec) * (shield ? .2 : 1) * (1 - breeding.imprint.ridden(rec));
  };
  const impale = new CreatureImpale({ world, records, survival,
    hostile: (by, victim) => combat.creatureHostile(by, victim),
    refresh: rec => refreshBody(rec),
    forceDismount: victim => {
      const e = records.entOf.get(victim.pid);
      if (e === undefined) return false;
      const host = world.ents.seat[e]! - 1;
      if (host < 0) return true;
      if (world.ents.gen[host] !== world.ents.seatGen[e] || reg.vehicle[world.ents.kind[host]!] || reg.combat[world.ents.kind[host]!] ?.protectsRider) return false;
      riding.standDown(victim.pid);
      return world.ents.seat[e] === 0;
    },
    damage: (by, victim, attack, mode, points) => {
      const e = records.entOf.get(victim.pid);
      if (e !== undefined) combat.creatureContact(by, e, attack, mode, [world.ents.x[e]!, world.ents.y[e]! + reg.bodyHeight[victim.kind]! * .5, world.ents.z[e]!], ZONE_TORSO, 1, true, points);
    },
  });
  const breath = broadcastBreath(game, (c, e) => skySight.maySee(c, e));
  combat.onCreatureHit.on((by, target, attack, mode) => {
    // What a guard let through neither slows, pushes, lifts nor staggers.
    if (combat.last.through < 1) return;
    const victim = records.byPid.get(world.ents.pid[target]!);
    const slow = mode?.slow ?? attack.slow;
    if (victim && attack.leap && by.kind === reg.index.get("core:archaeopteryx")) {
      const rider = victim.kind === reg.index.get("core:survivor") ? victim : riding.riderOf(target);
      if (rider && !rider.dead && !rider.out && combat.creatureHostile(by, rider) && !buffs.has(rider, reg.index.get("core:wing_guard")!)) {
        const seat = riding.occupancy.seatOf(rider.pid), mount = seat && records.byPid.get(seat.host);
        if (!mount || !reg.combat[mount.kind]?.protectsRider) {
          if (mount) riding.standDown(rider.pid);
          buffs.give(rider, reg.index.get("core:wing_stun")!, by.pid);
          buffs.give(rider, reg.index.get("core:wing_guard")!, by.pid);
        }
      }
    }
    if (victim && by.kind === reg.index.get("core:giga") && !by.team && attack.damage > 0) packs.gash(by, victim, false);
    if (victim && attack.impale && by.kind === reg.index.get("core:kentrosaurus")) packs.gash(by, victim, false);
    if (victim && attack.leaderOnly) packs.gash(by, victim);
    if (victim && ((attack.leap && by.kind === reg.index.get("core:deinonychus")) ||
      (attack.clip === "charge" && by.kind === reg.index.get("core:carno")))) packs.gash(by, victim, false);
    if (victim && attack.spit?.blinding && combat.creatureHostile(by, victim)) {
      buffs.give(victim, reg.index.get("core:dilo_venom")!, by.pid);
    }
    if (victim && electricSwimmer(reg.ids[by.kind]) && combat.creatureHostile(by, victim)) {
      const seat = riding.occupancy.seatOf(victim.pid);
      const mount = seat ? records.byPid.get(seat.host) : victim;
      const eel = reg.ids[by.kind] === "core:electrophorus";
      const guard = reg.index.get(eel ? "core:eel_guard" : "core:jelly_guard")!;
      if (mount && mount.kind !== reg.index.get("core:basilosaurus") && !reg.combat[mount.kind]?.protectsRider &&
          !buffs.has(mount, guard)) {
        const caster = records.entOf.get(by.pid), { ents } = world;
        const rider = seat ? victim : riding.riderOf(target);
        for (const rec of [mount, rider]) {
          if (!rec || rec.dead || rec.out || buffs.has(rec, guard) || !combat.creatureHostile(by, rec)) continue;
          if (!eel && rec === rider) riding.standDown(rec.pid);
          buffs.give(rec, reg.index.get(eel ? "core:eel_shock" : "core:jelly_stun")!, by.pid);
          buffs.give(rec, guard, by.pid);
          const hit = records.entOf.get(rec.pid);
          if (caster !== undefined && hit !== undefined) {
            breath(caster, FORK, by.kind, makeHandle(hit, ents.gen[hit]!),
              [ents.x[caster]!, ents.y[caster]! + (eel ? reg.bodyHeight[by.kind]! * .5 : .96), ents.z[caster]!],
              [ents.x[hit]!, ents.y[hit]! + reg.bodyHeight[rec.kind]! * .52, ents.z[hit]!], hit);
          }
        }
      }
    }
    if (victim && attack.clip === "breath_fire") buffs.give(victim, reg.index.get("core:burning")!, by.pid, 1.3);
    if (victim && attack.clip === "tailspin" && !victim.out && reg.drag[victim.kind]! <= 300 && combat.creatureHostile(by, victim)) {
      const kind = reg.defs[victim.kind], seconds = rules.num("BaryonyxStunSeconds"), stun = reg.index.get("core:tailspin_stun")!;
      if (seconds > 0 && kind?.type === "species" && !kind.boss && (kind.class === "creature" || kind.class === "survivor") &&
        !buffs.has(victim, stun)) buffs.give(victim, stun, by.pid, seconds);
    }
    if (victim && slow) creatureTraits.applySlow(victim, slow.multiplier, slow.seconds);
    if (attack.impale && attack.leap) {
      const rider = riding.riderOf(target), passenger = rider && records.entOf.get(rider.pid);
      if (passenger != null && impale.tryStart(by, passenger, attack)) return;
    }
    if (attack.impale && impale.tryStart(by, target, attack)) return;
    const e = records.entOf.get(by.pid), impulse = attack.knockback ?? 0;
    // A heavier body is pushed, and thrown up, by less.
    const share = Math.min(1, (reg.drag[by.kind]! || 50) / Math.max(1, reg.drag[world.ents.kind[target]!]! || 50));
    if (e !== undefined && impulse > 0 && world.ents.seat[target] === 0) {
      const ents = world.ents, dx = ents.x[target]! - ents.x[e]!, dz = ents.z[target]! - ents.z[e]!, distance = Math.hypot(dx, dz);
      const force = impulse * share;
      if (distance > .001) { ents.vx[target] = Math.fround(ents.vx[target]! + dx / distance * force); ents.vz[target] = Math.fround(ents.vz[target]! + dz / distance * force); }
    }
    landCut(world, target, attack, share);
  });
  // A raised guard has its say on every hand's and creature's blow, and keeps each on a rider's for their lag.
  const guards = new Guards({ world, game, records, combat, creatures });
  combat.guard = (src, target, full, x, y, z) => guards.judge(src, target, full, x, y, z);
  combat.keep = (target, land) => guards.keeps(target, land);
  const creatureContacts = new CreatureContacts({ world, records, harvest,
    breath, breathFields: combat,
    grip: (by, target, attack) => impale.tryStart(by, target, attack),
    test: (target, from, to, radius) => combat.creatureTest(target, from, to, radius),
    hit: (by, target, attack, mode, point, zone, power, flown) => guards.contact(by, target, attack, mode, point, zone, power, flown),
    structure: (by, ref, attack, mode, point, power) => combat.creatureStructure(by, ref, attack, mode, point, power),
    clash: (_a, _b, point) => tellClash(game, point),
    crescent: (e, centre, yaw, reach) => tellCrescent(game, world, e, centre, yaw, reach),
    fell: (e, trees, n) => tellFell(game, world, e, trees, n),
  });
  combat.onHarm.on((victim, points) => urban.harmed(victim.pid, points));
  combat.onHarm.on((victim, points) => taming.harmed(victim, points));
  combat.onHarm.on((victim, points) => hurt.harmed(victim, points));
  const chat = new Chat({ game, records, rules, tribes, bus });
  // A survivor's line is made from their groups; an NPC's, and one from a session with no survivor yet, stay plain.
  chat.format = (speaker, channel, text, map) => {
    const subject = typeof speaker === "string" ? null : subjectOf(speaker);
    if (typeof speaker === "string" || !subject) return plainRuns(speaker, channel, text, map);
    const words = { sender: speaker.name, tribe: tribes.byId.get(subject.team)?.name ?? "", message: text };
    return speakerLine(permissions, subject, speaker.rank, words, map, world.mapId);
  };
  chat.globalRefused = (c) => {
    const subject = subjectOf(c);
    return subject ? globalRefused(permissions, subject) : "";
  };
  chat.tagsOf = (c) => {
    const subject = subjectOf(c);
    return subject ? shownTagNames(permissions, subject, c.rank) : [];
  };
  // ClusterChat sends global lines to the cluster's other maps and shows theirs here; reading goes on while it is off, so switching it on replays nothing.
  const chatRelay = cluster ? new ChatRelay({ root: cluster.folder.root, world: cluster.world, now: () => cluster.now(), say, onLine: (l) => void (rules.on("ClusterChat") && chat.fromOtherMap(l.speaker, l.runs)) }) : null;
  if (chatRelay) {
    chat.mapName = mapLabel(world.reg, world.mapId);
    chat.relay = (speaker, runs) => void (rules.on("ClusterChat") && chatRelay.send(speaker, runs));
  }
  // Cast is always there, doing nothing while CastEnabled is off, so the admin page can turn it on live.
  const castHost = new CastHost({
    world, game, records, creatures, emotes, chat, items, urban, bus, combat, refresh: (rec) => refreshBody(rec), seed: (opts.seed ?? 1) + 907,
    park: (id, x, z, yaw) => parkVehicle(id, x, z, 0, yaw, "cast"),
    places: (parsed?.content?.landmarks ?? []).map((l) => ({ name: l.name, kind: "landmark", x: l.x, z: l.z })),
    rules,
    ...(typeof opts.cast === "object" ? { settings: { enabled: true, ...opts.cast } } : opts.cast === true ? { settings: { enabled: true } } : {}),
    // A folder of the save's own, as its backups have, so no two worlds write one file.
    logDir: opts.dbPath ? `${resolve(opts.dbPath)}.cast` : null,
    people, harvest, corpses, death, riding,
    spill: (x, y, z, name) => death.spill(x, y, z, name),
  });
  containers.onTalk = (c, e) => castHost.use(c, e);
  const fixtures = new Fixtures(world, records, items);
  fixtures.rules = rules;
  fixtures.index();
  const motion = new Motion(world, records, fixtures, game);
  const stations = new Stations(world, records, items, fixtures, deadlines);
  // A powered station (the fabricator) makes things only while it burns; why it refuses is told as a notice.
  wirePower(world, stations, progression);
  // Lit Tek Generators power their tribe's devices; the saved world's lit ones are found here.
  const tekPower = new TekPower(world, rules, stations, fixtures, bus);
  tekPower.listen(game);
  progression.onNotice = (pid, text) => notice(pid, text);
  // A preserving bin keeps food longer only while lit: its clocks are rescaled at the tick it swaps.
  wirePreserve(stations, items);
  // A death refills the survivor. One that arrives or travels comes as it left.
  function rise(c: Client, p: Place, why: number): number {
    const at = Number.isNaN(p.y) ? undefined : p.y;
    if (why === CHOOSE_DIED) return death.respawn(c, p.x, p.z, p.yaw, at);
    if (why === CHOOSE_ARRIVED && cluster) {
      const code = cluster.rise(c, p.x, p.z, p.yaw, at);
      if (code === RESULT_OK && c.ent >= 0) teleports.arrive(c.ent);
      return code;
    }
    const rec = records.byPid.get(c.pid);
    if (!rec) return RESULT_INVALID;
    rec.dead = false;
    if (!game.sessions.revive(c, p.x, p.z, p.yaw, at)) {
      rec.dead = true;
      return RESULT_INVALID;
    }
    records.dirty.add(rec.pid);
    return RESULT_OK;
  }
  const beds = new Beds({
    rest: (c, ref, bed, sit) => rest.enter(c, ref, bed, sit ? "edge" : "rest"),
    world, game, records, tribes, fixtures, rules, bus,
    rise: (c, p, why) => {
      const code = rise(c, p, why);
      const rec = code === RESULT_OK ? records.byPid.get(c.pid) : undefined;
      if (rec) loadouts.risen(c, rec, why);
      if (rec && why === CHOOSE_DIED) shop.spawned(rec.pid);
      return code;
    },
    mayLeave: (c, rec) => (rec.out ? "you are unconscious" : riding.riding(c) ? "get off your mount first" : urban.riding(c) ? "get out of the vehicle first" : carry.holding(c) >= 0 ? "put down what is in your arms first" : ""),
    drop: (rec, x, y, z) => void death.dropAll(rec, x, y, z),
  });
  const rest = new BedRest(world, emotes, records, (rec, ref, bed) => beds.mayUse(rec, ref, bed));
  // A desk's chair (server/rest.ts): its sitter's commands move their hands, a hurt stands them up, a save keeps them beside it.
  game.players.onDone.on((c, op, code) => {
    const work = code === RESULT_OK ? deskWork(op) : null;
    if (work) rest.deskActivity(c, work);
  });
  combat.onHarm.on((victim) => rest.harmed(victim.pid));
  if (persistence) persistence.heldAt = (e) => rest.standOf(e);
  if (persistence && !loaded!.fresh) beds.restore(persistence.store.meta("beds"));
  persistence?.sidecar("beds", beds.saved);
  const trail = new PitbullTrail(world, creatures.mind, {
    bark: (dog, threat) => pitbull.bark(dog, threat),
    keepMoving: (dog, on) => creatures.keepMoving(dog, on),
  });
  const rescue = new PitbullRescue({ world, records, game, items, creatures, survival, death, beds, persistence,
    cooldown: () => rules.num("ArmadoggoDeathCooldown"), dogOf: owner => pitbull.dogOf(owner),
    walkTo: (e, x, z) => trail.walkTo(e, x, z), stop: e => trail.stop(e), guard: (e, owner) => trail.guard(e, owner),
  });
  const pitbull: PitbullBond = new PitbullBond({ world, records, creatures, items, taming, beds, trail, notice,
    online: pid => sessionOf(pid) !== null,
    tameAllowed: dog => !rules.on("bDisableDinoTaming") && !lists.kinds("PreventDinoTameClassNames").has(dog.kind),
    travel: owner => {
      const e = records.entOf.get(owner.pid);
      return e !== undefined && world.ents.seat[e] !== 0;
    },
  }, rescue);
  game.own.add({ kind: OWN_COMPANION, unsent: false, version: c => !!pitbull.dogOf(c.pid), write: (w, c) => w.bool(!!pitbull.dogOf(c.pid)) });

  taming.companionOrder = (e, dog, owner, what, target) => pitbull.order(e, dog, owner, what, target);
  creatures.onSpawn.on((e, rec, why) => {
    if (rec.kind === pitbull.kind && why === "wild") breeding.newborn(rec, e);
  });
  const build = new Build({ world, game, records, items, tribes, rules, fixtures, bus, motion: (ref) => motion.throw(ref), light: (ref) => stations.toggle(ref), hammer: e => emotes.cue(e, EMOTE_NUMBER.get("repair")!), bed: (c, ref, action, name) => action === STRUCT_DOG_HOME ? pitbull.home(c, fixtures.find(ref)) : beds.act(c, ref, action, name), sit: (c, ref, box) => rest.enter(c, ref, box, "desk"), spill: (x, y, z, name, owner) => death.spill(x, y, z, name, owner) });
  build.onPlaced.on((by, ref) => beds.placed(by, ref));
  const devices = new Devices({ world, game, records, fixtures, build, idOf: (pid) => idOfPid(pid), tell: (pid, text) => notice(pid, text), log: say });
  build.devices = devices;
  balls.bindFridge(devices);
  stations.bindGrid(devices);
  build.onPlaced.on((by, ref) => devices.placed(by.pid, ref));
  build.onLeaving.on((ref, rec, how, byPid) => devices.leaving(ref, rec, how, byPid));
  build.onLanded.on((rec) => devices.landed(rec));
  // A device that is also a station (the uplink) is lit and put out by the fuel clock, which swaps its kind itself.
  stations.onSwap((rec, _t, from, to) => devices.rekinded(rec, from, to));
  // Uplink: devices whose def looks at the sky are watched for what stands over them. One its module links gives its
  // tribe signal. Neither is saved: a load finds the devices, looks again, and its module links them again.
  const openSky = new OpenSky(world, deadlines);
  const coverage = new Coverage(world, game, bus, (id) => {
    const d = devices.byId.get(id);
    if (!d || d.ref < 0) return null;
    return { team: d.team, x: d.x, z: d.z, state: world.reg.burning[d.k] !== 1 ? UPLINK_OFF : d.sky?.open ? UPLINK_IDLE : UPLINK_BLOCKED };
  });
  devices.onAdded.on((id) => {
    const d = devices.byId.get(id)!;
    if (!d.bound.def.sky) return;
    openSky.watch(id, () => d.ref, () => world.reg.burning[d.k] === 1);
    coverage.add(id);
  });
  devices.onGone.on((id) => {
    openSky.unwatch(id);
    coverage.remove(id);
  });
  openSky.onSky.on((id, sky) => {
    devices.skyChanged(id, sky);
    coverage.changed();
  });
  stations.onSwap((rec) => {
    const d = rec.at >= 0 ? devices.at(rec.at) : null;
    if (!d) return;
    openSky.recheck(d.id);
    coverage.changed();
  });
  // A device within reach of its tribe's lit Tek Generator is powered, and swaps to its `_on` twin. Power is not saved:
  // the devices a load finds are added here too, and powered as the generators stand.
  devices.onAdded.on((id, ref) => {
    const d = devices.byId.get(id)!;
    tekPower.follow(id, () => (d.ref < 0 ? null : d));
    devices.setPower(ref, tekPower.powered(id));
  });
  devices.onGone.on((id) => tekPower.unwatch(id));
  tekPower.onPower.on((id, on) => {
    const d = devices.byId.get(id);
    if (d && d.ref >= 0) devices.setPower(d.ref, on);
  });
  const NO_PIDS: readonly number[] = [];
  const fieldEngine = new FieldEngine({ world, game, records, items, deadlines, fields: combat.fields, has: (pid, perm) => {
    const s = subjectOfPid(pid);
    return s !== null && permissions.has(s, perm);
  }, permsVersion: () => permissions.version, log: say, orbs: world.orbs, rules, riders: (c) => {
    if (c.drive >= 0) return urban.riders(c.drive);
    const held = carry.holding(c);
    return held >= 0 ? [world.ents.pid[held]!] : NO_PIDS;
  }, deviceRec: (id) => devices.byId.get(id)?.rec ?? null, wound: (id, keep) => {
    const ref = devices.byId.get(id)?.ref ?? -1;
    const t = ref >= 0 ? world.structs.chunks[ref >>> 16] : undefined;
    if (!t) return;
    const slot = ref & 65535;
    const cut = t.hp[slot]! - Math.floor(world.reg.maxHp[t.kind[slot]!]! * keep);
    if (cut > 0 && world.structs.damage(ref, cut, world.tick) > 0) combat.onStructureHurt.emit(ref);
  } });
  game.players.fieldTable = creatures.fieldTable = world.shells = combat.fields.table;
  world.hf.dry = combat.fields.table;
  fieldEngine.onEbb = (x, y, z, r) => stations.flood(x, y, z, r);
  game.players.standingOf = (c) => fieldEngine.standingOf(c);
  game.players.bodyStandingOf = (c) => fieldEngine.bodyStanding(c);
  urban.fieldsFor = (e, b) => {
    const t = combat.fields.table;
    // One compare with no field, one grid read with none near; only then its riders and what they pass.
    const radius = fieldRadiusOf(world.reg, b.kind), h = world.reg.bodyHeight[b.kind]!;
    if (t.rows === 0 || !t.anyNear(b.x, b.z, h * 0.5 + radius + 2 + Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz) / 15)) return null;
    return bodyFields(t, b.x, b.y, b.z, h, radius, b.vx, b.vy, b.vz, world.tick, 0, fieldEngine.riddenStanding(world.ents.team[e]!, urban.riders(e)));
  };
  world.standingOf = (e) => {
    for (const c of game.clients) if (c?.active && (c.ent === e || c.drive === e)) return fieldEngine.standingOf(c);
    return null;
  };
  containers.onUseBuilt = (c, ref) => build.use(c, ref);
  containers.keepsBuilt = (c, ref) => build.keeps(c, ref);
  if (persistence && !loaded!.fresh) build.decay.restore(persistence.store.meta("decay"));
  persistence?.sidecar("decay", build.decay, DECAY_SAVE_TICKS);
  if (persistence && !loaded!.fresh) build.resume(persistence.store.meta("collapse"));
  persistence?.sidecar("collapse", build.unsettled);
  combat.onStructureHurt.on((ref) => build.hurt(ref));
  const voice = new Voice({ game, muted: (listener, speaker) => chat.muted(listener.name, speaker.name), everywhere: () => rules.on("globalVoiceChat") }, (out) => void crypto.getRandomValues(out));
  /** Lingering bodies are not counted. */
  const sessionOf = (pid: number) => game.clients.find((c) => c?.active && !c.closed && c.pid === pid) ?? null;
  items.onGained = (rec, item, n) => {
    combat.feedbackFor(rec)?.gain(item, n);
    if (reg.ids[rec.kind] === "core:baryonyx" && reg.ids[item] === "core:meat_fish") taming.meal(rec);
  };
  items.onFull = (rec) => {
    const c = combat.feedbackFor(rec);
    if (c) c.gatherFull = true;
  };
  items.onToolBroke = (rec, item) => {
    const c = sessionOf(rec.pid);
    if (c) game.gatherNotice(c, GATHER_BROKE, item);
  };
  function notice(pid: number, text: string): void {
    const to = sessionOf(pid);
    if (to) game.sendText(to, TEXT_NOTICE, text);
  }
  function tellTeam(team: number, text: string): void {
    for (const c of game.clients) if (c?.active && !c.closed) {
      const rec = records.byPid.get(c.pid);
      if (rec && world.trust.sameOwner(rec.team, team)) game.sendText(c, TEXT_NOTICE, text);
    }
  }
  const tribesSaved = { dirty: false, serialize: () => tribes.serialize() };
  persistence?.sidecar("tribes", tribesSaved);
  if (persistence) {
    if (!loaded!.fresh) for (const row of persistence.store.loadBlobs(tribes.logs.tag)) tribes.restoreLog(row.chunk, row.data);
    persistence.blobs.push(tribes.logs);
  }
  tribes.onSave = () => {
    tribesSaved.dirty = true;
  };
  tribes.onNotice = (pid, text) => notice(pid, text);
  // Templates set down and not yet built: they follow their team, and go with it.
  const plans = new Plans({ world, game, records, items, tribes, rules, limits: build.limits });
  build.plans = plans;
  // Pins on the map follow their team and go with it, as plans do.
  const pins = new Pins({ world, game, records, tribes, deadlines, reach: (c) => gaze.lookReach(c) });
  if (persistence && !loaded!.fresh) pins.restore(persistence.store.meta("pins"));
  persistence?.sidecar("pins", pins, PINS_SAVE_TICKS);
  castHost.survivors.pins = pins;
  tribes.onMerged = (from, to) => {
    world.trust.alliances.dropTribe(from);
    devices.merged(from, to);
    coverage.changed();
    fieldEngine.merged(from, to);
    mounts.merged(from, to);
    plans.moved(from, to);
    pins.merge(from, to);
  };
  tribes.onGone = (team) => {
    world.trust.alliances.dropTribe(team);
    plans.dropTeam(team);
    pins.drop(team);
  };
  tribes.onLeft = (rec, from, last) => {
    pins.left(from, rec.team, rec.pid, last);
    coverage.changed();
    const c = sessionOf(rec.pid);
    if (c) game.replication.refillAll(c);
  };
  // Courses walk a body by its goal; a tame keeps its move or patrol on its record and takes it up with each new body.
  const courses = new Courses({ world, mind: creatures.mind });
  const tameOrders = new TameOrders({ world, records, pins, courses, mind: creatures.mind, reach: (c) => gaze.lookReach(c), tell: (pid, text) => notice(pid, text) });
  taming.courses = tameOrders;
  creatures.onAdopt.on((e, rec) => tameOrders.adopted(e, rec));
  creatures.onRemove.on((e) => void courses.stop(e));
  // Bodies the server flies (server/flight.ts): none until something is asked to fly. Made before the world loads, so a
  // tame flyer's saved order is flown as it is adopted.
  const flightSettings = { reaction: 0, turnRate: 0, steps: 0, policy: "off" };
  const flight = new Flight(world, game.lane, () => {
    flightSettings.reaction = rules.num("FlightReactionTicks");
    flightSettings.turnRate = rules.num("FlightTurnRate");
    flightSettings.steps = rules.num("FlightStepsPerTick");
    flightSettings.policy = rules.text("FlightSuitPolicy");
    return flightSettings;
  });
  creatures.flight = flight;
  // A flying kind's own flight is flown by the moves its step takes, and tames on a course fly by it (server/courses.ts).
  flight.moves = (e) => creatures.movesOf(e);
  courses.flight = flight;
  flight.safeLanding = (kind) => survival.safeLanding(kind);
  // A player's own survivor walked by the server, with the keys a player has (server/led.ts).
  const led = new Led({
    world, mind: creatures.mind, courses, flight,
    rides: {
      world, records, riding, urban, cast: castHost, flight, mind: creatures.mind, devices, build,
      teleports: () => teleports,
      free: c => c.ent >= 0 && c.drive < 0 && !world.ents.seat[c.ent] && !containers.riding!(c),
      policy: c => travelPolicy(records.byPid.get(c.pid)),
      team: rec => reg.vehicle[rec.kind] ? claims.teamOf(rec) : rec.team,
      available: (c, e) => carry.holding(c) < 0 && !heavy.holding(c) && !carry.held(e) &&
        (reg.vehicle[world.ents.kind[e]!] ? hitches.tractorOf(e) < 0 && hitches.trailerOf(e) < 0 :
          !rules.on("bDisableDinoRiding") && !courses.has(e)),
      board: (c, e, yaw, pitch) => containers.target(c, REACH, yaw, pitch) === e && containers.onRide!(c, e) === RESULT_OK,
      unsafe: (c, ax, az, x, z, escape) => care.unsafeLeg(c, ax, az, x, z, escape),
    },
    assist: (c, from, to) => {
      const { ents } = world, e = c.ent, team = ents.team[e]!;
      if (carry.holding(c) >= 0 || carry.held(e) || heavy.holding(c) ||
          world.claims.enemyNear(team, from.x, from.z, 40, 40) || world.claims.enemyNear(team, to.x, to.z, 40, 40)) return false;
      const yaw = ents.yaw[e]! * Math.PI * 2 / 65536;
      ents.setPosition(e, to.x, to.y, to.z);
      world.history.discontinuity(e);
      ents.vx[e] = ents.vy[e] = ents.vz[e] = c.body.vx = c.body.vy = c.body.vz = 0;
      teleports.plain(e, { ...from, yaw }, { ...to, yaw });
      return true;
    },
    descent: c => {
      const e = c.ent, rec = records.byPid.get(c.pid);
      if (!rec) return 0;
      if (world.ents.jetGear[e]! & JET_BOOTS) return Infinity;
      return survival.walkOff(rec, reg.tamedMove[rec.kind]!.gravity);
    },
    // Only doors the player can open without a PIN qualify.
    doors: { mayPass: (c, ref) => build.mayPass(c, ref) },
    allowed: () => rules.on("SirEE"),
    eyeAway: (c) => game.eyes.holder(c) !== null,
    // With the setting off he says so himself (server/ee/ee.ts).
    tell: (c, text) => void (c.conn.open && rules.on("SirEE") && game.sendText(c, TEXT_NOTICE, text)),
  });
  game.players.ledStepped = (c, dx, dz, moves) => led.stepped(c, dx, dz, moves);
  game.sessions.onBodyGone.on((c) => led.release(c, "you have no living body", true));
  // He hears a trip end and a lead end, and a trip asked for at the console ends its lead as it ends.
  const ee = new Ee({ world, game, records, chat, led, allowed: () => rules.on("SirEE"), settings: () => rules.version });
  if (persistence) {
    if (!loaded!.fresh) plans.load(persistence.store.loadPlans());
    persistence.plans = plans;
  }
  const projectiles = new Projectiles({ world, game, records, items, combat, bus }, (opts.seed ?? 1) + 97);
  const grayzerDeck = new GrayzerDeck({ rules, world, game, records, items, tribes, combat, harvest, limits: build.limits, tameLimits, notice, pin: e => riding.syncAfterContact(e) });
  wireBasilisk(world, game, records, items, combat, buffs, projectiles, notice);
  const delaySaddlePulse = wireSaddlePulses(world, game, records, items, progression, projectiles, notice);
  const loose = new Loose({ world, game, records, items, combat, death });
  const sportsBalls = new SportsBalls({ world, records, items, combat, death });
  wireSportAim(game, world, sportsBalls);
  combat.onSportThrow = (c, rec, slot, style, charge) => sportsBalls.release(c, rec, slot, style, charge);
  const falls = new Falls(world);
  // Staggers (server/reactions.ts): only a living survivor on its own feet reels.
  /** Whether body `e` is a living survivor on its feet, not seated, lying, held or out. */
  const upright = (e: number): boolean => {
    const ents = world.ents;
    return (ents.flags[e]! & F_ALIVE) !== 0 && ents.kind[e] === survivor && ents.seat[e] === 0 && !falls.isDown(e) &&
      (ents.cue[e]! & (CUE_HELD | CUE_OUT)) === 0 && ents.mode[e] === MODE_WALK;
  };
  const reactions = new Reactions({
    world,
    standing: (e) => upright(e) && rules.on("Staggers"),
    upright: (e) => upright(e),
    rules: () => ({ bump: REACT_RULES.bump, stagger: rules.num("StaggerSpeed"), fall: rules.on("Knockdowns") ? rules.num("KnockdownSpeed") : Infinity }),
    creatureMayFall: (e) => falls.creatureMayFall(e),
    creature: (e) => {
      const ents = world.ents;
      return !falls.isDown(e) && (ents.flags[e]! & F_ALIVE) !== 0 && ents.kind[e] !== survivor && !reg.vehicle[ents.kind[e]!] && ents.seat[e] === 0 &&
        (ents.cue[e]! & (CUE_HELD | CUE_OUT)) === 0 && rules.on("Staggers");
    },
    mass: (e) => bodyMass(reg, world.ents.kind[e]!),
  });
  game.players.isDown = (e) => falls.isDown(e);
  combat.downPose = (e, tick) => falls.poseAt(e, tick);
  combat.riseFrom = (e, tick) => falls.riseFrom(e, tick);
  combat.downSize = (e, tick) => falls.sizeAt(e, tick);
  // A blow or a blast may stagger a survivor, or fell them; a shot never does.
  combat.onBlow = (target, kind, taken, dx, dz, up, by) => {
    if (kind === IMPACT_SHOT) return;
    if (reactions.blow(target, kind === IMPACT_BLAST, taken, dx, dz, up) === TIER_FALL) {
      const ents = world.ents, push = Math.min(SHOVE_MOST * 2, taken / 20);
      ents.vx[target] = ents.vx[target]! + dx * push;
      ents.vz[target] = ents.vz[target]! + dz * push;
      knockDown(target, dz * 2, 0.3, -dx * 2, by);
    }
  };
  corpses.handOff = (e) => falls.take(e);
  // A sight's zero lifts its flying rounds (D1083).
  projectiles.zero = (c) => gaze.zeroOf(c);
  // Every shot and blast, hit or miss, is heard by Cast's people near it.
  projectiles.heard.push((kind, x, z, by, silenced, from) => castHost.heard(kind, x, z, by, silenced, from));
  // Cast's people fire the guns in their hands through the same rounds.
  castHost.shots = (e, rec, weapon, quality, ammo, yaw, pitch) => projectiles.fireFrom(e, rec, weapon, quality, ammo, yaw, pitch);
  combat.onFire.on((c, rec, weapon, quality, ammo, draw) => projectiles.launch(c, rec, weapon, quality, ammo, draw));
  // A thrown thing with an ammo facet of its own flies and hits (the bola); any other is lobbed and goes off on its fuse.
  combat.onThrow.on((c, rec, item, quality, draw) => (reg.ammoSpeed[item]! > 0 ? projectiles.fling(c, rec, item, quality, draw) : projectiles.lob(c, rec, item, quality)));
  // A vehicle's own guns and missiles, through the same rounds and blasts (planning/workstreams/jet.md).
  const vehicleWeapons = new VehicleWeapons({ world, game, records, combat, projectiles, remote: (c, tick) => game.players.remoteInput?.(c, tick) ?? false,
    far: (e, reach) => game.replication.far(e, reach) }, (opts.seed ?? 1) + 101);
  vehicles.ctx.arms = (rec) => vehicleWeapons.words(rec);
  vehicles.ctx.armed = (rec) => vehicleWeapons.full(rec);
  vehicles.ctx.rearm = (rec) => vehicleWeapons.rearm(rec);
  // Turrets: devices that fire. A mount's magazine goes back to its inventory before the piece's contents are cached.
  const mounts = new Mounts({ world, game, records, items, projectiles, combat, devices, rules, bus,
    awake: () => creatures.awake, awakeCount: () => creatures.awakeCount, ridden: (e) => riding.occupied(e) || play.playerOf(e) !== null,
    tribeName: (team) => tribes.byId.get(team)?.name ?? "", spill: (x, y, z, name) => death.spill(x, y, z, name) });
  castHost.mounts = mounts;
  build.stock = (c, ref, split, access) => {
    const open = containers.openOf(c);
    return open?.at === ref ? mounts.stock(c, open, split, access) : RESULT_DENIED;
  };
  build.onLeaving.on((ref, rec, how, byPid) => mounts.leaving(ref, rec, how, byPid));
  build.onLanded.on((rec) => mounts.landed(rec));
  const clouds = new Clouds({ world, records, buffs, rules });
  projectiles.onCloud = (item, x, y, z, by) => clouds.make(item, x, y, z, by);
  // The killer is credited before death.die, which may delete the record.
  const dying = new Set<number>();
  survival.onDeath = (rec, cause, by, impact) => {
    // Removing the body touches its vitals again, and so does setting down what dies held. It must die only once.
    if (rec.dead || dying.has(rec.pid)) return;
    urban.harmed(rec.pid);
    dying.add(rec.pid);
    try {
      died(rec, cause, by, impact);
    } finally {
      dying.delete(rec.pid);
    }
  };
  /** What a survivor's death takes of its points, judged by who struck last; a store that cannot be written takes nothing. */
  const shopDied = (rec: EntityRecord, by: number): void => {
    const killer = by !== 0 ? records.byPid.get(by) : undefined;
    const credit = !killer ? null : killer.kind === survivor ? killer : (combat.riderOf?.(killer) ?? null);
    try {
      points.died(rec, { team: killer?.team ?? 0, credit });
    } catch (err) {
      say(`the shop could not settle a death: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  const died = (rec: EntityRecord, cause: number, by: number, impact?: CorpseImpact): void => {
    sentry.end(rec, "death");
    if (bus.n[DEATH] !== 0) {
      // The killer is whoever struck last, or gave the buff that did it. A kill by a ridden creature is credited to its rider.
      const killer = by !== 0 ? records.byPid.get(by) : undefined;
      const rider = killer ? (combat.riderOf?.(killer) ?? null) : null;
      const struck = combat.blow.victim === rec.pid;
      bus.after(DEATH, { victim: rec.pid, kind: reg.ids[rec.kind]!, cause: CAUSE_WORDS[cause] ?? "", killer: killer ? killer.pid : 0, rider: rider ? rider.pid : 0, credit: !killer ? 0 : killer.kind === survivor ? killer.pid : rider ? rider.pid : 0, team: rec.team, item: struck && combat.blow.item !== 0 ? reg.ids[combat.blow.item]! : "", far: struck ? combat.blow.far : 0 });
    }
    // What a carrier held is set down while its body is still there to set it down by, and what dies held is let go.
    impale.release(rec.pid);
    carry.release(rec.pid);
    heavy.release(rec.pid);
    if (rec.kind === pitbull.kind && rescue.defeat(rec)) {
      buffs.died(rec);
      return;
    }
    grayzerDeck.lost(rec.pid, rec.kind);
    combat.killed(rec, by);
    // A creature may eat of what its kill left it.
    const taker = by !== 0 ? records.byPid.get(by) : undefined;
    if (taker) {
      if (reg.ids[taker.kind] === "core:baryonyx" && reg.move[rec.kind]?.aquatic && combat.creatureHostile(taker, rec)) {
        survival.add(taker, V_HEALTH, 25 * rules.num("BaryonyxFishHealingMultiplier"));
      }
      if (reg.ids[taker.kind] === "core:hyaenodon" && combat.creatureHostile(taker, rec)) survival.add(taker, V_HEALTH, 25);
      taming.meal(taker);
    }
    buffs.died(rec);
    spawner?.left(rec);
    if (reg.vehicle[rec.kind]?.movement === "boat") urban.releaseHost(rec.pid);
    castHost.fell(rec, by);
    corpses.fell(rec, cause, by, impact);
    fishers.fell(rec, by);
    if (rec.kind === survivor) beds.died(rec, by !== 0 ? (records.byPid.get(by)?.team ?? 0) : 0);
    if (rec.kind === survivor) shopDied(rec, by);
    death.die(rec, cause);
  };
  // Unconsciousness, an injury and any buff change how a body moves.
  const injured = reg.index.get("core:injured") ?? 0;
  const fed = reg.index.get("core:fed") ?? 0;
  const fedDef = reg.defs[fed];
  const fedRate = fedDef?.type === "buff" ? (fedDef.health ?? 0) : 0;
  survival.onOut = (rec, out) => {
    if (out) sentry.end(rec);
    bus.after(BODY_OUT, { pid: rec.pid, out });
    if (out && rec.kind === survivor) rescue.ownerDown(rec);
    if (out) impale.release(rec.pid);
    refreshBody(rec);
    taming.out(rec, out);
    const e = records.entOf.get(rec.pid);
    if (e !== undefined) {
      if (out && isDoorRecoil(world.ents.react[e]!)) {
        reactions.end(e);
        world.ents.vx[e] = world.ents.vz[e] = 0;
      }
      creatures.knocked(e, out);
      // A person's going down is told to others (EVENT_OUT); a creature's is in its cue word.
      const d = reg.defs[rec.kind];
      if (d?.type === "species" && (d.class === "survivor" || d.class === "civilian")) tellOut(game, e, out);
    }
  };
  survival.onInjured = (rec, on) => void (on ? buffs.give(rec, injured) : buffs.take(rec, injured));
  const pheromones = new Pheromones(world, records, creatures, buffs, game);
  buffs.onChange = rec => { pheromones.follow(rec); refreshBody(rec); };
  const use = new Use({ world, game, records, items, survival, buffs });
  // E with nothing else to use picks a bush, else drinks the water the survivor stands in.
  containers.onUse.on((c) => {
    const picked = harvest?.pick(c);
    if (picked === "empty") game.gatherNotice(c, GATHER_EMPTY);
    else if (!picked) use.drink(c);
  });
  if (harvest) {
    if (persistence) {
      if (!loaded!.fresh) for (const row of persistence.store.loadBlobs(harvest.tag)) harvest.decode(row.chunk, row.data);
      persistence.blobs.push(harvest);
    }
  }
  const wakeRadius = opts.wakeRadius ?? 3;
  const woke: number[] = [];
  const settled = { bodies: 0 };
  const relocated = (e: number): void => creatures.relocated(e);
  /** A session's focus left `from` and entered `to`. Either may be -1 for none. */
  const moved = (from: number, to: number): void => {
    creatures.playerMoved(from, to, woke);
    if (harvest && wakeRadius >= 0) {
      if (to >= 0) harvest.retain(to, wakeRadius, 1);
      if (from >= 0) harvest.retain(from, wakeRadius, -1);
    }
    // Nodes load over the chunks that wake. A body a save or a changed map left inside a node or a piece there is set free.
    if (woke.length > 0) settled.bodies += settle(world, woke, relocated);
    woke.length = 0;
  };
  if (harvest) harvest.onGrown = (x, z, reach) => void (settled.bodies += settleNear(world, x, z, reach, relocated));
  // The shells about a trip's two ends, and those holding either.
  const crossing = new FieldSet();
  const holding: number[] = [];
  const teleports = new Teleports({
    world, game, records, devices, deadlines, bus, riding, carry, creatures, emotes,
    tangled: (rec) => entangle.tangled(rec),
    warm: (chunk, delta) => {
      creatures.watch(chunk, delta, woke);
      if (harvest && wakeRadius >= 0) harvest.retain(chunk, 0, delta);
      if (woke.length > 0) settled.bodies += settle(world, woke, relocated);
      woke.length = 0;
    },
    wakeRadius: Math.max(0, wakeRadius),
    foughtAgo: (pid) => fought.ago(pid),
    crosses: (e, x0, y0, z0, x1, y1, z1, out) => {
      const table = combat.fields.table;
      if (table.rows === 0) return false;
      const ents = world.ents, kind = ents.kind[e]!, r = reg.bodyRadius[kind]!, h = reg.bodyHeight[kind]!;
      // The pass and standing the body walks with: its session's for a survivor, its team for any other.
      const rec = records.byPid.get(ents.pid[e]!) ?? null, c = rec ? sessionOf(rec.pid) : null;
      const pass = combat.passOf(rec), standing = c ? fieldEngine.standingOf(c) : null, tick = world.tick;
      // Only the two ends are compared, so only the shells about each end are asked: near it, or holding it.
      const set = crossing;
      set.n = 0;
      const take = (i: number): void => {
        for (let k = 0; k < set.n; k++) if (set.id[k] === i) return;
        if (set.n === FieldSet.MOST || !table.solid(i, tick) || (standing ? standing.passes(i, tick) : table.passes(i, pass, tick))) return;
        const k = set.n++;
        [set.id[k], set.x[k], set.y[k], set.z[k]] = [i, table.x[i]!, table.y[i]!, table.z[i]!];
        set.r[k] = set.rWas[k] = table.radiusAt(i, tick);
        set.flags[k] = table.flagsAt(i, tick);
      };
      for (const [x, y, z] of [[x0, y0, z0], [x1, y1, z1]] as const) {
        table.at(x, y + h * 0.5, z, tick, holding);
        for (const i of holding) take(i);
        const near = table.gather(x, y + h * 0.5, z, h + r + 1, tick, pass, standing);
        if (near) for (let k = 0; k < near.n; k++) take(near.id[k]!);
      }
      if (set.n === 0 || !set.across(x0, y0, z0, x1, y1, z1, r, h)) return false;
      // Where it would cross, the nearest place on the shell's own side, as a step is set back.
      if (!out || !set.push(x0, y0, z0, x1, y1, z1, r, h)) return true;
      [out[0], out[1], out[2]] = [fieldOut.x, fieldOut.y, fieldOut.z];
      return true;
    },
    stay: (e) => {
      const rec = records.byPid.get(world.ents.pid[e]!);
      if (!rec) return;
      rec.follow = 0;
      creatures.mind.follow(e, -1);
      records.dirty.add(rec.pid);
    },
    tell: (pid, text) => notice(pid, text),
    log: say,
  });
  game.replication.ahead = (c) => teleports.ahead(c);
  /**
   * The setting values the world's timers and rates were computed under. A save's own until retime brings it to this server's.
   * A setting the save omits was at its default.
   */
  let under: Record<string, number> = loadedUnder ?? rules.timers();
  const wasAt = (name: string): number => under[name] ?? (rowOf(name)!.def as number);
  const RATES = CATALOG.filter((row) => row.retime === "rate").map((row) => row.name);
  /**
   * Re-times everything in progress from the values it was computed under to the server's current ones (D91). It runs once at a
   * load, for a save made under other settings, and whenever a live rule changes. Spoilage and fires are computed only when
   * read, so they are first settled by the table they ran under: at a load the save's, made again from its values, and
   * while running the registry that was in force until the change (`timed`).
   */
  const retime = (atLoad: boolean): void => {
    const now = rules.timers();
    let any = false;
    for (const name in now) if (wasAt(name) !== now[name]) any = true;
    if (!any) {
      under = now;
      return;
    }
    breeding.retime({ hatch: wasAt("EggHatchSpeedMultiplier"), mature: wasAt("BabyMatureSpeedMultiplier"), interval: wasAt("MatingIntervalMultiplier"), mating: wasAt("MatingSpeedMultiplier"), cuddle: wasAt("BabyCuddleIntervalMultiplier") });
    death.retime(wasAt("GlobalItemDecompositionTimeMultiplier"), wasAt("GlobalCorpseDecompositionTimeMultiplier") * wasAt("UseCorpseLifeSpanMultiplier"), wasAt("SurvivorDeathCacheMinutes"));
    const spoilWas = wasAt("GlobalSpoilingTimeMultiplier");
    const fuelWas = wasAt("FuelConsumptionIntervalMultiplier");
    if (spoilWas !== now.GlobalSpoilingTimeMultiplier || fuelWas !== now.FuelConsumptionIntervalMultiplier) {
      const old = atLoad ? deriveRegistry(content, { ...tuning, spoil: spoilWas, fuel: fuelWas }) : timed;
      items.table = old;
      stations.refuel(old, fuelWas, now.FuelConsumptionIntervalMultiplier!);
      items.respoil(old, spoilWas, now.GlobalSpoilingTimeMultiplier!);
      items.table = reg;
    }
    timed = reg;
    harvest?.retime(wasAt("ResourcesRespawnPeriodMultiplier"));
    if (!atLoad && RATES.some((name) => wasAt(name) !== now[name])) {
      // A body keeps the rates it was last given until something touches it, so each body in the world is rated again and
      // its next meal set. One kept in a soul ball is left: its time stands still, and it is rated when it is let out.
      for (const pid of [...records.entOf.keys()]) {
        const rec = records.byPid.get(pid);
        if (!rec || rec.dead || rec.egg !== null || rec.stored !== 0 || !rec.vitals) continue;
        survival.touch(rec);
        taming.rerate(rec);
      }
    }
    if (!atLoad) {
      // The hour of day survives a change of the clock's pace, as at a load. Every session is told the pace with the offset.
      const pace = { cycle: wasAt("DayCycleSpeedScale"), day: wasAt("DayTimeSpeedScale"), night: wasAt("NightTimeSpeedScale") };
      const is = { cycle: now.DayCycleSpeedScale!, day: now.DayTimeSpeedScale!, night: now.NightTimeSpeedScale! };
      if (pace.cycle !== is.cycle || pace.day !== is.day || pace.night !== is.night) {
        world.dayOffset = offsetForHour(world.tick, hourOfDay(world.tick, world.dayOffset, pace), is);
        Object.assign(world.clock, is);
        game.replication.markAllOwn();
      }
    }
    under = now;
    if (settingsAt) settingsAt.dirty = true;
  };
  let retimedAt = rules.version;
  /** The tuning the registry in force was made from, and what of the content settings was skipped in making it. */
  let tuning: Tuning = tuned.tuning;
  let contentPassed: readonly string[] = tuned.passed;
  /** The registry the spoiling and burning now under way were timed by. */
  let timed = reg;
  /** The content the settings now give, made once for each change of them, or why it does not compile. */
  let contentMade: { version: number; tuning: Tuning; passed: readonly string[]; reg: Registry | null; fault: string } | null = null;
  const contentNow = (): NonNullable<typeof contentMade> => {
    if (contentMade?.version === rules.version) return contentMade;
    const next = tuningOf(rules, lists, content);
    contentMade = { version: rules.version, tuning: next.tuning, passed: next.passed, reg: null, fault: "" };
    try {
      contentMade.reg = tuningText(next.tuning) === reg.tuning ? reg : deriveRegistry(content, next.tuning);
    } catch (err) {
      contentMade.fault = (err instanceof Error ? err.message : String(err)).split("\n").slice(0, 3).join("; ");
    }
    return contentMade;
  };
  /** What the host gave a copy of at start, by setting, as it last gave it. */
  const lastGiven = new Map<string, string>();
  /** Whether a setting has another value than when it was last asked of here. The first asking only notes it. */
  const turned = (...names: string[]): boolean => {
    let any = false;
    for (const name of names) {
      const row = name.startsWith("-") ? rowOf(name.slice(1), true)! : rowOf(name)!;
      const words = wordsOf(row, rules.valueOf(row));
      if (lastGiven.has(name) && lastGiven.get(name) !== words) any = true;
      lastGiven.set(name, words);
    }
    return any;
  };
  /**
   * Gives again what was copied out of the settings at start, where a setting has changed: the game's options, the
   * sizes, the spawn tables. What is already made is left as it is, and a size made smaller only stops more being added.
   */
  const keepNow = (): BackupKeep => ({
    days: rules.num("BackupKeepDays"),
    hours: rules.num("BackupKeepHours"),
    bytes: Math.round(rules.num("BackupMaxGigabytes") * 2 ** 30),
  });
  const reoption = (): void => {
    const o = game.opts;
    if (turned("SessionName")) tribes.panel.refresh();
    if (turned("TribeLogDiscord") && !rules.on("TribeLogDiscord")) tribeDiscord.clear();
    if (turned("ServerPassword")) o.password = rules.text("ServerPassword");
    if (turned("Duration")) o.motdSeconds = rules.num("Duration");
    if (turned("PendingPerAddress")) o.pendingPerAddress = rules.num("PendingPerAddress");
    if (turned("SnapshotBytesMax")) o.snapshotBytesMax = rules.num("SnapshotBytesMax");
    if (turned("ViewCap")) {
      o.viewCap = rules.num("ViewCap");
      game.replication.recap();
    }
    if (turned("MaxPlayers")) {
      game.setSeats(rules.num("MaxPlayers"));
      tactical.seats(game.clients.length);
      world.ents.reserve = game.clients.length;
    }
    if (turned("MaxEntities")) world.ents.setMax(rules.num("MaxEntities"));
    if (turned("AutoSavePeriodMinutes")) {
      liveEvery = Math.max(1, Math.round(rules.num("AutoSavePeriodMinutes") * 60 * TICK_RATE));
      backupAt = nextBackup(backupTime(world.tick));
    }
    // The next backup is made, and the old ones kept, by the limits as they now stand.
    if (turned("BackupKeepDays", "BackupKeepHours", "BackupMaxGigabytes") && persistence) persistence.backupKeep = keepNow();
    if (turned("OxygenSwimSpeedStatMultiplier")) creatures.swimGain = rules.num("OxygenSwimSpeedStatMultiplier");
    if (turned("HairGrowthSpeedMultiplier")) {
      world.hairRate = hairRate(rules.num("HairGrowthSpeedMultiplier"));
      game.replication.markAllOwn();
    }
    if (turned(ARK_CRATES)) recrate();
    if (spawner) {
      spawner.quiet = quiet();
      if (turned("DinoCountMultiplier", "DinoSpawnWeightMultipliers", "NPCReplacements", "ConfigAddNPCSpawnEntriesContainer", "ConfigSubtractNPCSpawnEntriesContainer", "ConfigOverrideNPCSpawnEntriesContainer")) {
        const next = spawnTables(reg, rules, lists);
        spawnsPassed = next.passed;
        spawner.retable(next.tables);
      }
    }
  };
  let spawnsPassed: readonly string[] = spawns.passed;
  // The first asking notes each setting as it stands at the start.
  reoption();
  /**
   * Puts the content the settings now give in force, if it is another: the registry is replaced, what kept a table of
   * the old one takes the new, and every session is told the tuning, to derive the same. Indices never change under a
   * tuning, so whatever names content by index is as it was. What is already contentMade is left as it is.
   */
  const recontent = (): void => {
    const next = contentNow();
    if (next.reg === null) return void say(`the content settings give content that does not compile, so the content stays as it was: ${next.fault}`);
    contentPassed = next.passed;
    if (next.reg === reg) return;
    stations.retimeGrid(next.reg);
    const wasMaxHp = reg.maxHp;
    reg = world.reg = next.reg;
    tuning = next.tuning;
    // Unless the spoiling or burning times changed, which the re-time settles by the old registry, the new one times them.
    if (wasAt("GlobalSpoilingTimeMultiplier") === rules.num("GlobalSpoilingTimeMultiplier") && wasAt("FuelConsumptionIntervalMultiplier") === rules.num("FuelConsumptionIntervalMultiplier")) timed = reg;
    items.table = reg;
    stations.retable();
    world.nodeField?.retable(reg);
    // A wheel's ray reads each road piece's surface, and the ground's grips, from the parts.
    world.structs.parts = withSurfaces(world.structs.parts, reg.parts);
    world.structs.fullHp = reg.maxHp;
    // A piece standing keeps its share of its health under a new most.
    world.structs.rescale(wasMaxHp, reg.maxHp);
    progression.rebuild();
    supply.retable();
    urban.retable();
    game.players.feet.retable();
    // A turret's rate, spending and turn are its facet's.
    mounts.retable();
    flight.retable();
    skating.retable();
    // A body's limits are worked out from its species' numbers, so each body in the world is worked out again.
    wornSeen.clear();
    for (const pid of [...records.entOf.keys()]) {
      const rec = records.byPid.get(pid);
      if (rec) refreshBody(rec);
    }
    game.sendTuning();
  };
  /** In ticks. ARK reads its live file at every world save. */
  let liveEvery = Math.max(1, Math.round(rules.num("AutoSavePeriodMinutes") * 60 * TICK_RATE));
  if (persistence) persistence.backupKeep = keepNow();
  /** This world's share of the backup period, from 0 to 1. */
  const backupShare = persistence ? backupPhase(cluster ? cluster.world : 0, cluster ? cluster.id : "", persistence.saveId) : 0;
  const backupTime = (tick: number): number => opts.backupClock?.() ?? tick;
  const nextBackup = (now: number): number => {
    if (!opts.backupClock) return (Math.floor(now / liveEvery) + 1) * liveEvery;
    return Math.ceil(now + untilBackup(now, (liveEvery / TICK_RATE) * 1000, backupShare));
  };
  let backupAt = nextBackup(backupTime(world.tick));
  /** The tick at which a stop that was said comes, or -1 (Host.stopIn). */
  let stopAt = -1;
  const tellAll = (text: string): void => {
    for (const c of game.clients) if (c?.active && !c.closed) game.sendText(c, TEXT_NOTICE, text);
  };
  const readLive = (): string[] => {
    if (!opts.live || rules.flag("UseDynamicConfig") !== true) return ["the live file is not in use: the server was not started with -UseDynamicConfig"];
    const text = opts.live();
    if (text === null) return [`there is no ${LIVE_FILE} to read`];
    const report = emptyReport();
    applyLive(rules, text, report);
    const [first, ...rest] = formatReport(report, rules);
    return [`${LIVE_FILE} read again: ${first!.slice("settings: ".length)}`, ...rest];
  };
  // What refreshBody works with, made before the load: a buff restored there refreshes its body, and a saddled creature
  // saved with a buff on it (a tame ball sick, or poisoned) stopped the start when these were made after it.
  const gear = new Uint16Array(GEAR_COUNT);
  const wardrobe = new Uint32Array(WORN_LENGTH);
  /** The held slot of each record at its last refresh. */
  const inHand = new Map<number, number>();
  /** Per survivor pid, the inventory's worn stamp and the body that refreshBody last worked out what it wears for. */
  const wornSeen = new Map<number, { worn: number; e: number; gen: number }>();
  if (loaded && !loaded.fresh) {
    // Bodies saved under other rates are rated again as they load.
    survival.rerate = RATES.some((name) => wasAt(name) !== rules.num(name));
    if (loadedUnder?.SurvivorDeathCacheMinutes === undefined) death.restoreKitLinks();
    const survivors = new Set(persistence!.survivors.values());
    let bodiless = 0;
    for (const rec of records.byPid.values()) {
      if (recoveringPitbull(rec)) continue;
      if (survivors.has(rec.pid)) {
        // A survivor stays out of the world until its owner returns, with its vitals stopped.
        survival.restore(rec, false);
        continue;
      }
      // A structure's record has no entity, and neither has carried young, nor a tame kept in a soul ball.
      if (rec.at >= 0 || reg.defs[rec.kind]?.type === "structure" || (rec.egg !== null && rec.egg.carrier !== 0) || rec.stored !== 0) continue;
      if (reg.defs[rec.kind]?.type === "prop") death.place(rec);
      else {
        const e = creatures.adopt(rec);
        if (e >= 0) {
          persistence!.attach(rec, e);
          if (reg.vehicle[rec.kind]) urban.register(e);
          inventoryChanged.add(rec);
        }
      }
      if (!records.entOf.has(rec.pid)) bodiless++;
    }
    // Their records stay in the save, and get bodies at a start that allows more.
    if (bodiless > 0) say(`no body for ${bodiless} of the creatures and things in the save, which stay in it without one: the world holds ${world.ents.count} of the ${world.ents.max} that MaxEntities allows, with ${world.ents.reserve} kept for survivors`);
    refusedTold = world.ents.refused;
    // Each thing too heavy to carry lies as it was saved.
    heavy.restore();
    // Before the rest resume: a kept tame that no ball names is set back in the world here, and is theirs to resume as
    // any other with a body is.
    balls.resume();
    survival.rerate = false;
    // The hour of day survives a change of clock pace, so the offset is recomputed for the new pace.
    const pace = { cycle: wasAt("DayCycleSpeedScale"), day: wasAt("DayTimeSpeedScale"), night: wasAt("NightTimeSpeedScale") };
    if (pace.cycle !== world.clock.cycle || pace.day !== world.clock.day || pace.night !== world.clock.night) {
      world.dayOffset = offsetForHour(world.tick, hourOfDay(world.tick, world.dayOffset, pace), world.clock);
      if (settingsAt) settingsAt.dirty = true;
    }
    retime(true);
    // These resume once every body is back and its limits are known.
    for (const rec of records.byPid.values()) progression.resume(rec);
    taming.resume();
    breeding.resume();
    rescue.resume();
    eggs.resume();
    sportsBalls.resume();
    // Last, because a buff's change refreshes its body, and that settles what the body carries.
    for (const rec of records.byPid.values()) buffs.restore(rec, persistence!.store.unrated.has(rec.pid));
  } else {
    const rng = new Rng((opts.seed ?? 1) + 17);
    // A wild creature's level is one of thirty steps, drawn by ARK's weights, each the size of the server's difficulty.
    const difficulty = difficultyOf(rules);
    // A place off the zone or inside a structure is tried again. A map with no spawn zone starts empty, and so does ARK's -NoDinos.
    const scatter = (zone: ServerWorld["zones"][number] | undefined, species: string, wanted: number): void => {
      if (!zone || rules.flag("NoDinos") === true) return;
      const [cx, cz] = zone.at;
      const [hx, hz] = zone.half ?? [zone.radius ?? 0, zone.radius ?? 0];
      const def = reg.defs[reg.index.get(species) ?? 0];
      const scale = def?.type === "species" ? def.family?.levelScale ?? 1 : 1;
      for (let tries = wanted * 20; wanted > 0 && tries > 0; tries--) {
        const x = rng.range(cx - hx, cx + hx);
        const z = rng.range(cz - hz, cz + hz);
        const level = wildLevel(wildStep(rng), difficulty * scale);
        if (!zone.half && (x - cx) * (x - cx) + (z - cz) * (z - cz) > hx * hx) continue;
        if (spawnCreature(species, x, z, level) >= 0) wanted--;
      }
    };
    // The herd starts in the map's first spawn zone and the hunters in its last.
    scatter(world.zones[0], opts.startingSpecies ?? "core:grazer", opts.startingCreatures ?? 0);
    scatter(world.zones[world.zones.length - 1], "core:raptor", opts.startingHunters ?? 0);
    // The map's parked vehicles, owned by nobody. From here on the save keeps them, as it keeps any record.
    const missed = new Map<string, number>();
    for (const v of [...parsed?.vehicles ?? [], ...hangar]) {
      if (parkVehicle(v.kind, v.x, v.z, 0, (v.yaw / 65536) * 2 * Math.PI, "wild", foundVehicle(world.mapId, v, opts.seed ?? 1)) < 0) missed.set(v.kind, (missed.get(v.kind) ?? 0) + 1);
    }
    if (missed.size > 0) say(`not parked, for want of the content or of room: ${[...missed].map(([id, n]) => `${n} of the map's ${id}`).join(", ")}`);
  }
  if (spawner) {
    const fresh = !loaded || loaded.fresh;
    // -ForceRespawnDinos, or ServerAutoForceRespawnWildDinosInterval come round, replaces the wild of a saved world at its start.
    const forced = !spawner.quiet && spawner.forced(persistence && !fresh ? persistence.store.meta("spawner") : null, Date.now() / 1000);
    const wiped = forced && !fresh ? spawner.wipe() : -1;
    // Under a -NoDinos flag nothing is put in: what a save holds is counted, and the regions wait for the flag to go.
    spawner.begin(!spawner.quiet && (fresh || wiped >= 0));
    if (wiped >= 0) say(`destroyed ${wiped} wild creatures at the start, to be replaced`);
    persistence?.sidecar("spawner", spawner.saved);
  }
  // A place where the map parks a car gets another some days after its car went (server/car-return.ts).
  const returning = new CarReturn({ world, game, records, rules, deadlines, seed: opts.seed ?? 1,
    park: (v, start) => parkVehicle(v.kind, v.x, v.z, 0, (v.yaw / 65536) * 2 * Math.PI, "wild", start) }, parsed?.vehicles ?? [], hangar);
  const wrecks: CarWrecks = new CarWrecks({ world, records, rules, survival, deadlines,
    changed: e => urban.changed(e),
    keep: (rec, e) => urban.occupancy.busy(rec.pid) || hitches.trailerOf(e) >= 0 || !urban.resting(e) ||
      returning.inView(world.ents.x[e]!, world.ents.z[e]!),
    clear: rec => { urban.retire(rec.pid); discardCreature(rec); },
  });
  wrecks.begin(persistence && !loaded!.fresh ? persistence.store.meta("carWrecks") as string | null : null);
  persistence?.sidecar("carWrecks", wrecks.saved);
  const carReturn = returning.places.length > 0 ? returning : null;
  if (carReturn) {
    carReturn.begin(persistence && !loaded!.fresh ? (persistence.store.meta("carReturn") as string | null) : null);
    persistence?.sidecar("carReturn", carReturn.saved);
  }
  // Supply drops (server/supply.ts). The drop book is a file beside the save, which a wipe of the world leaves; the
  // drops that are live are the save's, written in the commit that writes their capsules.
  // The starter book comes with the map's own sites and circuits (content/supply/sites.ts).
  const supplyBook = new BookStore(opts.dbPath ? `${opts.dbPath}.supply.json` : null, world.mapId, () => withSpecials(withSites(starterBook(), world.mapId), world.mapId), say);
  const loadoutBook = new LoadoutStore(opts.dbPath ? `${opts.dbPath}.loadouts.json` : null, builtinLoadouts, reg, say);
  const supply = new Supply({ world, game, records, items, death, containers, progression, deadlines, bus, book: supplyBook, seed: opts.seed ?? 1, rules, say });
  /** ARK's own override of what a crate holds wins over the book, tier by tier, as an ARK operator expects. */
  const recrate = (): void => {
    const loot = catalogOf(reg);
    const ark = arkCrates(rules.list(ARK_CRATES), supplyBook.book.tiers, (name) => lists.ids(ARK_CRATES, name, "item"), (id) => loot.byId.get(id)?.never !== true);
    supply.overrides = ark.tables;
    for (const line of ark.passed) say(line);
  };
  recrate();
  const loot = new Loot({ world, records, items, rules, bus, compiled: () => supply.compiled(), seed: opts.seed ?? 1 });
  supply.sourced = (book) => loot.sourced(withLoot(book, world.mapId));
  corpses.loot = loot;
  corpses.onScavenge = rec => survival.add(rec, V_HEALTH, 50);
  const holders = new Holders({ world, game, creatures, records, items, fixtures, containers, death, deadlines, rules, loot, held: (x, z) => harvest?.held(x, z, 0) ?? false });
  build.holders = holders;
  combat.city.onFell = (ref) => holders.gone(ref);
  holders.begin(persistence && !loaded!.fresh ? (persistence.store.meta("holders") as string | null) : null);
  persistence?.sidecar("holders", holders.saved);
  supply.begin(persistence && !loaded!.fresh ? (persistence.store.meta("supply") as string | null) : null);
  persistence?.sidecar("supply", supply.saved);
  // Map events (server/mapevent/events.ts). Made before the modules, which define its kinds; begun after them.
  const mapEvents = new MapEvents({ world, game, records, items, death, combat, projectiles, supply, containers, deadlines, bus, seed: opts.seed ?? 1, say, now: opts.now, courses,
    place: (kind, x, z) => spawnCreature(reg.ids[kind]!, x, z, 1, "mapevent"),
    unplace: (pid) => {
      const e = records.entOf.get(pid);
      persistence?.detach(pid);
      if (e !== undefined) creatures.remove(e);
      survival.forget(pid);
      records.delete(pid);
    } });
  hitches.begin(persistence && !loaded!.fresh ? persistence.store.meta("hitches") as string | null : null);
  persistence?.sidecar("hitches", hitches.saved);
  const airSupport = new AirSupport({ world, game, records, rules, combat, projectiles, urban, hitches, items, wake: wakeView,
    spawn: (id, at, team, opts = {}) => {
      const def = reg.vehicle[reg.index.get(id) ?? 0];
      const e = parkVehicle(id, at.x, at.z, team, at.yaw, "air freight", { y: at.y, airborne: !!def && isRotorVehicle(def) });
      if (e < 0) return e;
      const rec = records.byPid.get(world.ents.pid[e]!)!;
      // Health is the content's most, cut down to what the settings give it.
      if (opts.health !== undefined && rec.vitals) {
        const have = rec.vitals.at(V_HEALTH, world.tick) / 1e6;
        if (opts.health < have) survival.add(rec, V_HEALTH, opts.health - have);
        // What it is built with is its baseline, not a blow: its engine and rotors stay whole.
        urban.initialized(e);
      }
      const ents = world.ents, v = ents.vrow[e]!;
      ents.vehicleQx[v] = Math.fround(at.qx); ents.vehicleQy[v] = Math.fround(at.qy); ents.vehicleQz[v] = Math.fround(at.qz); ents.vehicleQw[v] = Math.fround(at.qw);
      ents.setPosition(e, at.x, at.y, at.z);
      urban.syncAfterContact(e);
      return e;
    },
    discard: e => {
      const pid = world.ents.pid[e]!;
      hitches.release(pid);
      persistence?.detach(pid); creatures.remove(e); survival.forget(pid); records.delete(pid);
    },
  });
  game.handle(CMD_AIR_SUPPORT, (c, r) => airSupport.command(c, r));
  urban.autopilot = (e, b) => airSupport.pilot(e, b);
  urban.external = e => airSupport.flights.flies(world.ents.pid[e]!) || airSupport.carries(world.ents.pid[e]!);
  urban.doorsHeld = () => airSupport.doors();
  airSupport.begin(persistence && !loaded!.fresh ? persistence.store.meta("air-support") as string | null : null);
  persistence?.sidecar("air-support", airSupport.saved);
  build.keepClear.on((x, z) => supply.buildFault(x, z));
  // Cast's people and planned stories are kept a minute at a time; its bodies never are (a start sweeps them).
  castHost.cast.load(persistence && !loaded!.fresh ? (persistence.store.meta("cast") as string | null) : null);
  persistence?.sidecar("cast", castHost.saved, 60 * TICK_RATE);

  // A name belongs to the first device key that takes a body under it.
  game.sessions.sameCreation=(name,key,request)=>{
    const rec=recordOf(name), prior=rec?.extra.get(CREATE_REQUEST);
    return !!rec && !!prior && owns(rec,key) && prior.length===request.length && request.every((b,i)=>prior[i]===b);
  };
  // Under a sign-in method with accounts, a survivor an account has taken is that account's on any browser.
  const subjectOfKey = (key: Uint8Array): string => signin.method.subject(hashKey(key));
  const owns = (rec: EntityRecord, key: Uint8Array): boolean => ownsAs(rec, key, subjectOfKey(key));
  game.sessions.signedIn = (key, name, ticket) => {
    const method = signin.method;
    const subject = ticket && method.id === "discord" ? cluster?.arrivingAccount(name, ticket) : undefined;
    const why = method.admits(hashKey(key), subject);
    return typeof why === "string" ? why === "" : why.then((reply) => reply === "" && signin.method === method);
  };
  game.sessions.owns = (name, key) => { const rec = recordOf(name); return !!rec && owns(rec, key); };
  game.sessions.authorize = (name, key) => {
    // Nobody joins a world that has not saved for a minute.
    if (persistence?.failing && world.tick - persistence.failing.since >= UNSAVED_REFUSE_TICKS) return false;
    const rec = recordOf(name);
    return !rec || !rec.keyHash || owns(rec,key);
  };
  // A survivor no account has taken becomes the account's that plays it, and keeps each browser it is played from.
  const takeFor = (rec: EntityRecord, key: Uint8Array): void => {
    const subject = subjectOfKey(key);
    const hash = hashKey(key);
    if (subject === "" || (ownerOf(rec) !== "" && hasBrowserHash(rec, hash))) return;
    if (ownerOf(rec) === "") setOwner(rec, subject);
    if (!hasBrowserHash(rec, hash)) addBrowserHash(rec, hash);
    records.dirty.add(rec.pid);
  };
  // The account each session came in as, so a survivor made in the creator is that account's even if the sign-in ends meanwhile.
  const enteredAs = new WeakMap<Client, string>();
  // Remember the owner after admission for both a new session and a reconnect.
  const signedInAs = (c: Client): void => {
    enteredAs.set(c, subjectOfKey(c.key));
    const rec = recordOf(c.name);
    if (rec) takeFor(rec, c.key);
  };
  // A name is the world's: one this map or another of the cluster holds is taken, in any case.
  game.sessions.nameTaken = (name) => {
    const lower = name.toLowerCase();
    return [...(persistence?.survivors ?? names).keys()].some((n) => n !== name && n.toLowerCase() === lower) || !!cluster?.nameElsewhere(name);
  };
  game.sessions.onEnter.on(signedInAs);
  game.sessions.onRelink.on(signedInAs);
  if (cluster) {
    cluster.signedAs = subjectOfKey;
    cluster.accountsRequired = () => signin.method.id !== "key";
    cluster.carry = (keyHash, subject) => signin.method.carry(keyHash, subject);
    game.sessions.arrive = (name, key, ticket) => (persistence?.failing && world.tick - persistence.failing.since >= UNSAVED_REFUSE_TICKS ? "this server has not been able to save for a minute, so nobody may come yet" : cluster.arrive(name, key, ticket));
    game.sessions.nameAway = name => cluster.away.has(name);
    game.sessions.away = (name, key) => cluster.awayCheck(name, key);
  }
  // A survivor that came from another server and has not risen joins as one that died does: with no body, choosing where.
  game.sessions.savedPosition = (name) => {
    const rec = recordOf(name);
    return rec && cluster?.arriving.has(rec.pid) ? { x: rec.x, y: rec.y, z: rec.z, yaw: rec.yaw, dead: true, team: rec.team } : (rec ?? null);
  };
  game.sessions.needsLook = (name) => !recordOf(name)?.look;
  game.sessions.onBody.on((c) => {
    let rec = recordOf(c.name);
    const first = !rec;
    if (!rec) {
      rec = records.create(survivor, c.name);
      if(c.createRequest)rec.extra.set(CREATE_REQUEST,c.createRequest.slice());
      if (persistence) persistence.bindSurvivor(c.name, rec.pid);
      else names.set(c.name, rec.pid);
      made.add(rec.pid);
      const subject = enteredAs.get(c) ?? "";
      if (subject !== "") setOwner(rec, subject);
    }
    if (!rec.keyHash) {
      rec.keyHash = hashKey(c.key);
      records.dirty.add(rec.pid);
    }
    takeFor(rec, c.key);
    // A survivor without a look takes the one it came with, or the default.
    if (!rec.look) {
      rec.look = c.look ?? defaultLook();
      records.dirty.add(rec.pid);
    }
    relook.wear(rec, c.ent);
    world.ents.jetSpent[c.ent] = rec.jetSpent;
    // Every survivor is on a team, even a team of one.
    if (rec.team === 0) {
      rec.team = records.newTeam();
      records.dirty.add(rec.pid);
    }
    // A survivor is named as it is made and never renamed, so the register takes its name here.
    if (ids.take(rec)) register.made(rec);
    // A survivor's stat points live in a genome, like any body's.
    rec.genome ??= new Genome();
    const had = c.pid;
    c.pid = rec.pid;
    if (persistence) persistence.attach(rec, c.ent);
    else {
      records.entOf.set(rec.pid, c.ent);
      world.ents.pid[c.ent] = rec.pid;
    }
    if (first) loadouts.first(c, rec);
    if (first) shop.spawned(rec.pid);
    refreshBody(rec);
    survival.suspend(rec, false);
    // A save from a server that stopped without standing its drivers down has them inside their cars.
    urban.settle(c.ent);
    bus.after(SESSION_SPAWN, { pid: rec.pid, first, why: first ? "made" : c.entered ? "respawned" : "returned" });
    // A session that was in the creator has its survivor only now, and with it its groups.
    if (c.entered) joined(c);
    if (c.entered && had !== rec.pid) creative.stand(c);
    // Now that the body is its record's: one whose companion is out wears his bit.
    ee.embody(c);
  });
  game.sessions.onBodyGone.on((c) => {
    impale.release(c.pid);
    carry.release(c.pid);
    heavy.release(c.pid);
    // Seats are not saved: a survivor in a car or on a creature is saved standing beside it.
    urban.standDown(c.pid);
    riding.standDown(c.pid);
    // Out of the world, a survivor neither eats nor drowns.
    const gone = records.byPid.get(c.pid);
    if (gone) survival.suspend(gone, true);
    inHand.delete(c.pid);
    wornSeen.delete(c.pid);
    glidingSince.delete(c.pid);
    if (persistence) persistence.detach(c.pid);
    else {
      const rec = records.byPid.get(c.pid);
      if (rec) {
        rec.jetSpent = world.ents.jetSpent[c.ent]!;
        rec.x = world.ents.x[c.ent]!;
        rec.y = world.ents.y[c.ent]!;
        rec.z = world.ents.z[c.ent]!;
        rec.yaw = world.ents.yaw[c.ent]!;
      }
      records.entOf.delete(c.pid);
    }
  });
  // Timed by the survivor log's clock, so a command's mark there stands at its own time.
  const acts = new Acts({ persistence, tick: () => world.tick, wall: opts.survivorLog?.wall ?? Date.now, say, shown: () => rules.on("AdminLogging"), tellAll });
  const adminPassword = opts.adminPassword || rules.text("ServerAdminPassword") || null;
  const clusterPassword = opts.clusterPassword || rules.text("ClusterAdminPassword") || null;
  if (adminPassword !== null && adminPassword === clusterPassword) say("settings: ServerAdminPassword is the same as ClusterAdminPassword: they should differ, or every map admin is the cluster's");
  const subjectOf = (c: Client): PermissionSubject | null => {
    const rec = c.pid !== 0 ? records.byPid.get(c.pid) : undefined;
    const id = rec ? idText(rec) : "";
    return rec && id ? { id, team: tribes.byId.has(rec.team) ? rec.team : 0, signed: c.signed, world: permissions.world } : null;
  };
  const points = new Points({
    store: shopStore, rules, game, records, world, bus, say,
    groupsOf: (c) => {
      const subject = subjectOf(c);
      return subject ? permissions.groupsOf(subject).map((g) => g.name) : [];
    },
    levelOf: (rec) => progression.levelOf(rec.xp),
  });
  const creative = new Creative(world, game, rules, bus, acts, records, buffs);
  creative.groups = (c) => {
    const subject = subjectOf(c);
    return subject ? { rank: permissions.rankOf(subject), every: permissions.has(subject, "*") } : NO_GROUPS;
  };
  creative.granted = (c, command) => {
    const subject = subjectOf(c);
    return subject !== null && permissions.mayRun(subject, command);
  };
  /** Tells a staff member once a connection to claim their own password, or once to sign in with it. */
  const tellPassword = (c: Client): void => {
    if (c.toldClaim && c.toldSignIn) return;
    const subject = subjectOf(c);
    if (!subject) return;
    if (permissions.secretOf(subject.id) === "") {
      if (c.toldClaim || permissions.staffRank(subject.id) < RANK_STAFF) return;
      c.toldClaim = true;
      game.sendText(c, TEXT_NOTICE, "You are in a staff group. Claim your own password: open the console and type claimpassword.");
    } else if (!c.toldSignIn && !c.signed && permissions.rankOf({ ...subject, signed: true }) >= RANK_STAFF) {
      c.toldSignIn = true;
      game.sendText(c, TEXT_NOTICE, "Your staff group counts once you sign in: type enablecheats and your password in the console.");
    }
  };
  /** Every live session's standing, worked out again after groups changed. A sign-in by a password since replaced or cleared ends. */
  const restand = (): void => {
    const gone = permissions.takeGone();
    for (const c of game.clients) {
      if (!c?.active) continue;
      if (c.signed && gone.length > 0 && gone.includes(subjectOf(c)?.id ?? "")) {
        c.signed = false;
        c.signedHash = "";
      }
      creative.stand(c);
      if (!c.closed) tellPassword(c);
    }
  };
  /** The permissions' version every live session was last worked out at. */
  let settledAt = permissions.version;
  /** Once the permissions moved, for whatever reason: modules hear what changed, and every live session is worked out again. */
  const settleStanding = (): void => {
    if (permissions.version === settledAt) return;
    settledAt = permissions.version;
    for (const changed of permissions.takeChanged()) bus.after(PERM_CHANGED, { account: changed.account, group: changed.group });
    restand();
  };
  /** Who `by` is to a permission change: the rank it holds apart from any group, and a survivor's own sign-in. */
  const acting = (by: Actor): Acting => ({
    rank: by.rank,
    name: by.name,
    world: permissions.world,
    baseRank: by.baseRank,
    signedIn: by.signedHash ? { id: by.id, hash: by.signedHash } : undefined,
    id: by.id,
    via: by.via,
  });
  const changePermissions = (by: Actor, op: PermissionOp): string => {
    register.write();
    const actor = acting(by);
    // The act says it in the words and at the rank the store's history row does: as judged inside the write.
    const { why, words, rank } = permissions.make(actor, op);
    // A change the store already held wrote nothing, and has no words.
    if (why === "") { if (words !== "") acts.write(by, words, "change", rank); }
    // An editor who began from a value since changed is answered, not logged: they did nothing wrong.
    else if (why !== CHANGED_MEANWHILE) {
      // An op from a page may be any JSON: changeWords copes, and the act holds no value of a secret.
      const everyWorld = op?.op === "addMember" && permissions.world !== 0 && op.world === 0;
      acts.refused(by, rank, changeWords(op, everyWorld), why);
    }
    settleStanding();
    return why;
  };
  const claimPassword = (c: Client, typed: string): { why: string; password: string } => {
    register.write();
    const subject = subjectOf(c);
    if (!subject) return { why: "You need a survivor to claim a password.", password: "" };
    const guesses = game.sessions.cheatGuesses;
    const who = c.conn.address ?? c.name;
    const wait = typed === "" ? 0 : guesses.wait(who, world.tick);
    if (wait > 0) return { why: `too many wrong passwords: wait ${Math.ceil(wait / TICK_RATE)} s`, password: "" };
    const password = makePassword();
    const claimed = permissions.claim(subject.id, passwordHash(password), typed === "" ? "" : passwordHash(typed), { name: c.name, rank: c.rank, via: "session" });
    if (claimed.wrong) {
      guesses.wrong(who, world.tick);
      if (++c.cheatAttempts >= CHEAT_GUESSES) game.sessions.reject(c, REJECT_DENIED);
    }
    if (claimed.why === "") {
      acts.write(sessionActor(c, records), "claimed their own password", "change");
      // The answer says how to sign in with it.
      c.toldSignIn = true;
    }
    settleStanding();
    return { why: claimed.why, password: claimed.why === "" ? password : "" };
  };
  const importPermissions = (by: Actor, what: string, plan: ImportPlan): Applied & { why: string } => {
    const top = cluster ? RANK_CLUSTER : RANK_MAP;
    if (by.rank < top) {
      const why = `An import needs the ${RANK_NAMES[top]} rank.`;
      acts.refused(by, permissions.actingRank(acting(by)), `import ${what}`, why);
      return { why, changed: false, done: 0, refused: [], rank: null };
    }
    const actor: Acting = { ...acting(by), needs: top };
    const applied = applyPlan(permissions, actor, plan);
    // A plan overtaken before its write made nothing: the page is answered, and nothing is logged.
    if (applied.changed) return { why: "", ...applied };
    const rank = applied.rank ?? permissions.actingRank(actor);
    acts.write(by, `imported ${what}: ${applied.done} ${applied.done === 1 ? "change" : "changes"}`, "change", rank);
    const first = applied.refused[0];
    if (first) acts.refused(by, rank, `${applied.refused.length} of the import's ${plan.ops.length} changes, the first ${changeWords(first.op, false)}`, first.reason);
    settleStanding();
    return { why: "", ...applied };
  };
  /** The ticks of each survivor's latest tag changes, by ID: a new connection does not start the count again. */
  const tagged = new Map<string, number[]>();
  const chooseTag = (c: Client, tag: string, show: boolean): string => {
    const subject = subjectOf(c);
    if (!subject) return "That needs a survivor with an ID.";
    if (permissions.tagChoice(subject.id, tag) !== false === show) return "";
    // What ran out is dropped as it is met, so the map holds only those who changed a tag in the last seconds.
    for (const [id, ticks] of tagged) if (world.tick - ticks.at(-1)! >= TAG_CHANGES_TICKS) tagged.delete(id);
    const recent = (tagged.get(subject.id) ?? []).filter((at) => world.tick - at < TAG_CHANGES_TICKS);
    if (recent.length >= TAG_CHANGES) return "You changed your tags a moment ago. Try again shortly.";
    tagged.set(subject.id, [...recent, world.tick]);
    const why = permissions.apply(acting(sessionActor(c, records)), { op: "tag", id: subject.id, tag, show });
    settleStanding();
    return why;
  };
  // A tribe's groups are its members'.
  tribes.onTeam = (rec) => {
    sentry.end(rec);
    tameLimits.clearMark(rec);
    if (reg.vehicle[rec.kind]) airSupport.reowned(rec.pid, rec.team);
    register.knows(rec);
    refreshBody(rec);
    const c = sessionOf(rec.pid);
    if (c) {
      creative.stand(c);
      if (world.trust.alliances.alliesOf(rec.team).size > 0) game.replication.refillAll(c);
      else sight.recheck(c);
    }
  };
  // A loadout's vehicle is set down beside its owner and kept at once, as a soul ball keeps one in play.
  const keptVehicle = (owner: EntityRecord, kind: number): EntityRecord | string => {
    const e = records.entOf.get(owner.pid);
    const x = e !== undefined ? world.ents.x[e]! : owner.x, z = e !== undefined ? world.ents.z[e]! : owner.z;
    const car = spawnVehicle(reg.ids[kind]!, x, z, owner.team, 0);
    if (car < 0) return "no room for the vehicle";
    const rec = records.byPid.get(world.ents.pid[car]!);
    if (!rec) return "no room for the vehicle";
    balls.stow(rec, car);
    return rec;
  };
  const loadouts = new Loadouts({ world, records, items, creative, store: loadoutBook, refresh: (rec) => refreshBody(rec), keptVehicle }, (opts.seed ?? 1) + 113);
  // What the shop does in a survivor's name is the shop's act; the round brackets keep it from being any survivor's name.
  const shopActor: Actor = Object.freeze({ name: "(shop)", id: "", pid: 0, rank: RANK_ADMIN, via: "module", from: "", baseRank: RANK_ADMIN, open: false });
  const shop = new Shop({
    store: shopStore, receipts, points, rules, world, records, items, game, progression, fought, say,
    groupsOf: (c) => {
      const subject = subjectOf(c);
      return subject ? permissions.groupsOf(subject).map((g) => g.name) : [];
    },
    levelOf: (rec) => progression.levelOf(rec.xp),
    give: (rec, loadout) => loadouts.give(rec, loadout, { tames: true }),
    run: (c, line) => con.exec({ host, client: c, actor: shopActor, asAdmin: true }, line),
    group: (name) => permissions.group(name),
    join: (id, group, hours) => changePermissions(shopActor, { op: "addMember", kind: "survivor", key: id, group, world: permissions.world, ...(hours > 0 ? { hours } : {}) }),
  });
  const shopFeed = new ShopFeed(shop, points, game, records);
  game.sessions.onEnter.on((c) => {
    // A survivor that joins dead gets no onBody call, so its pid is set here.
    if (c.pid === 0) c.pid = recordOf(c.name)?.pid ?? 0;
    creative.enter(c);
    focus.set(c.id, c.chunk);
    moved(-1, c.chunk);
    c.entered = true;
    // One that joins with no body chooses where to rise, for the reason it left its body.
    if (c.state === SESSION_DEAD) c.why = cluster?.arriving.has(c.pid) ? CHOOSE_ARRIVED : beds.whyOf(c.pid);
    // One still making its survivor is told of when it has made it.
    if (c.pid !== 0) joined(c);
    const rec = records.byPid.get(c.pid);
    if (rec) tribes.panel.refresh(rec.team);
    // The Message setting separates its lines with a literal backslash and n.
    const name = rules.text("SessionName");
    if (name !== "") game.sendText(c, TEXT_MOTD, name);
    for (const line of rules.text("Message").split("\\n")) if (line.trim() !== "") game.sendText(c, TEXT_MOTD, line.trim());
    tellPassword(c);
    // One who joins during the countdown to a stop is told of it too.
    if (stopAt >= 0) game.sendRestart(Math.max(1, Math.ceil((stopAt - world.tick) / TICK_RATE)), c);
  });
  game.sessions.onRelink.on((c) => {
    creative.stand(c);
    tellPassword(c);
  });
  game.sessions.onPresence.on((c) => {
    if (c.closed) {
      activity.leave(c.pid);
      ee.work?.mind.ended(c);
    } else activity.login(c.pid);
    bus.after(SESSION_PRESENCE, { pid: c.pid, connected: !c.closed });
    const rec = records.byPid.get(c.pid);
    if (rec) tribes.panel.refresh(rec.team);
    // The voice socket belonged to the old connection.
    voice.revoke(c);
  });
  game.sessions.onExit.on((c) => {
    activity.leave(c.pid);
    survivorLog.leave(c, c.left);
    bus.after(SESSION_LEAVE, { pid: c.pid, why: c.left });
    const rec = records.byPid.get(c.pid);
    if (rec) tribes.panel.refresh(rec.team);
    voice.revoke(c);
    moved(focus.get(c.id) ?? -1, -1);
    focus.delete(c.id);
    moved(apartFocus.get(c.id) ?? -1, -1);
    apartFocus.delete(c.id);
  });
  const seatedHead = new Float64Array(3);
  const parts = game.parts;
  const lane = game.lane;
  // The decider (server/decide): every point is off, and costs nothing, until DecidePolicy names it.
  const decide = new Decide({
    world, lane, say,
    settings: () => ({ policy: rules.text("DecidePolicy"), sample: rules.num("DecideSample"), megabytes: rules.num("DecideLogMegabytes") }),
    log: opts.dbPath ? new LineLog(join(dirname(resolve(opts.dbPath)), "decide"), `decide-w${records.worldId}`) : null,
  });
  const skating = new Skating(world, urban, lane, () => rules.num("FlightSkateStepsPerTick"));
  // The stuck ladder's points (server/decide/nav.ts): movers that are snagged or stuck get out.
  creatures.mind.decide = decide;
  const nav = addNav(decide, world, creatures.mind, game.players.blocking);
  // Objectives pick by `nav.pick` (server/decide/nav-pick.ts), and a leg `nav.reach` doubts is given up early.
  addPick(decide, world, creatures.mind, courses, (team) => pins.of(team), lane);
  nav.rings.pullOf = (e, x, z, out) => void (world.ents.team[e] !== 0 && pullToward(pins.of(world.ents.team[e]!), x, z, out));
  const reacher = creatures.mind.reacher;
  if (reacher instanceof Reach) {
    reacher.ends = (e) => courses.legEnds(e);
    courses.reach = (e) => reacher.placeOf(e);
    courses.legEnded = (e, ok, x, z) => reacher.ended(e, ok, x, z);
  }
  // Cast's cars ask which arc to take when something that moves is in their way (server/decide/drive-arc.ts).
  addDriveArc(decide, world, castHost.cast.world, (pid) => records.entOf.get(pid) ?? -1, (x, z) => !castHost.cast.world.seen(x, z));
  // A cluster's worlds take the Decide settings one of them copies to its folder (server/decide/shared.ts).
  const decideCopy = cluster ? new DecideCopy({
    root: cluster.folder.root, world: cluster.world, now: () => cluster.now(), say,
    settings: () => settingsOf(rules),
    set: (name, words, by) => host.pageSetting(name, words, by).why,
    keep: () => persistence?.writeSidecar("decideCopy"),
  }) : null;
  if (decideCopy) {
    decideCopy.restore(persistence && !loaded!.fresh ? (persistence.store.meta("decideCopy") as string | null) : null);
    persistence?.sidecar("decideCopy", decideCopy.saved);
  }
  // A car door held open strikes whoever stands where it swings (server/urban.ts doorStrikes): a blow by the car's
  // driver, by its speed, told to everyone near as a car's (EVENT_IMPACT), and a creature it kills tumbles.
  // A survivor knocked off their feet (Knockdowns) goes limp as its ragdoll, thrown as the blow left it moving, and gets
  // up where it comes to rest (server/falls.ts), stunned a moment more as it does. Where no ragdoll may fall it is stunned
  // standing: the body has no hold on where it goes (shared/sim/character.ts, MF_ROOTED), and its client predicts it so.
  const stunned = reg.index.get("core:stunned") ?? -1;
  // `by` is who knocked it down, carried with its fall as the blame for whatever it strikes as it flies.
  const knockDown = (body: number, wx = 0, wy = 0, wz = 0, by: EntityRecord | null = null, exit?: FallStart, breach = false): boolean => {
    if (stunned < 0 || !rules.on("Knockdowns")) return false;
    const rec = records.byPid.get(world.ents.pid[body]!);
    if (!rec || (rec.kind !== survivor && (exit || !falls.creatureMayFall(body)))) return false;
    const ents = world.ents;
    const fell = falls.knock(body, ents.vx[body]!, ents.vy[body]!, ents.vz[body]!, wx, wy, wz, by?.pid ?? 0, exit, breach);
    if (!fell && rec.kind === survivor) {
      const duration = exit || reactions.standing(body) ? reactions.topple(body, !!exit) : KNOCKDOWN_SECONDS;
      if (exit) ents.vx[body] = ents.vy[body] = ents.vz[body] = 0;
      buffs.give(rec, stunned, 0, duration);
    }
    refreshBody(rec);
    return fell || rec.kind === survivor;
  };
  const breachHit = (e: number, vehicle: number): void => {
    const ents = world.ents, rec = records.byPid.get(ents.pid[e]!), breach = reg.tamedMove[ents.kind[e]!]?.breach;
    if (!rec || !breach || rec.dead) return;
    const { breachHit: speed, breachNx: nx, breachNy: ny, breachNz: nz, breachRef: ref, breachX: x, breachY: y, breachZ: z } = stepOut;
    delaySaddlePulse(rec, breach.tumbleTicks);
    const mass = bodyMass(reg, rec.kind), rider = riding.riderOf(e), by = rider ?? rec;
    const impact = { victimPid: rec.pid, victimHandle: ents.handleOf(e), vx: ents.vx[e]!, vy: ents.vy[e]!, vz: ents.vz[e]!,
      wx: nz * 2, wy: .3, wz: -nx * 2 };
    if (vehicle >= 0) urban.strikeHull(vehicle, mass, speed, by);
    else if (ref >= 0) combat.city.ram(by, ref, .5 * mass * speed * speed, x, y, z);
    if (speed <= breach.raw.hitSafe) return;
    if (rules.on("Knockdowns") && riding.throwOff(e, nx, ny, nz, riders => falls.admits(e, riders),
        (actor, pose) => { knockDown(actor, impact.wx, impact.wy, impact.wz, rider, pose, true); })) {
      falls.knock(e, impact.vx, impact.vy, impact.vz, impact.wx, impact.wy, impact.wz, by.pid, undefined, true);
    }
    survival.struck(rec, (speed - breach.raw.hitSafe) * breach.raw.hitDamage, impact);
  };
  game.players.onMountBreachHit.on(breachHit);
  creatures.onBreachHit.on(breachHit);
  urban.onSeatMove = body => reactions.end(body);
  urban.onJackShake = (body, dx, dz, recoil) => {
    reactions.stumble(body, dx, dz, recoil);
    world.ents.vx[body]! += dx * 2;
    world.ents.vz[body]! += dz * 2;
  };
  urban.onJackOut = (body, byPid, solved, rotation) => {
    const ents = world.ents, length = Math.hypot(ents.vx[body]!, ents.vz[body]!) || 1;
    const dx = ents.vx[body]! / length, dz = ents.vz[body]! / length;
    if (knockDown(body, dz * 2, .35, -dx * 2, records.byPid.get(byPid) ?? null, { solved, rotation })) return true;
    ents.vx[body] = ents.vy[body] = ents.vz[body] = 0;
    reactions.stumble(body, dx, dz);
    return false;
  };
  urban.onSkateFall = (actor, yaw, hard, switched, solved, rotation) => {
    const dx = Math.sin(yaw), dz = Math.cos(yaw);
    if (hard) {
      world.ents.vx[actor] = dx * 1.1; world.ents.vz[actor] = dz * 1.1;
      if (knockDown(actor, dz * 2, .35, -dx * 2, records.byPid.get(world.ents.pid[actor]!) ?? null, { solved, rotation })) return;
    }
    world.ents.vx[actor] = dx * 2.2; world.ents.vz[actor] = dz * 2.2;
    reactions.stumble(actor, dx, dz, skateRecoil(yaw, switched));
    const rec = records.byPid.get(world.ents.pid[actor]!);
    if (rec && stunned >= 0) { buffs.give(rec, stunned, 0, SKATE_STUMBLE_SECONDS); refreshBody(rec); }
  };
  // A body thrown into a survivor standing in its way may stagger them, or knock them down too, as whoever threw it may.
  falls.onStrike = (e, dv, dx, dz, up, byPid) => {
    const by = byPid ? records.byPid.get(byPid) ?? null : null, victim = records.byPid.get(world.ents.pid[e]!);
    if (!victim || !combat.mayShove(by, victim)) return;
    if (reactions.shove(e, dv, dx, dz, up, by !== null) !== TIER_FALL) return;
    const ents = world.ents;
    ents.vx[e] = ents.vx[e]! + dx * dv * 0.6;
    ents.vz[e] = ents.vz[e]! + dz * dv * 0.6;
    knockDown(e, dz * 2, 0.3, -dx * 2, by);
  };
  combat.onSportImpact = (e, blow, by) => {
    const ents = world.ents, flat = Math.hypot(blow.dx, blow.dz);
    const dx = flat > 1e-6 ? blow.dx / flat : 0, dz = flat > 1e-6 ? blow.dz / flat : 0;
    if (reactions.shove(e, blow.balance, dx, dz, blow.up, true) !== TIER_FALL) return;
    if (!rules.on("Knockdowns") || !upright(e)) return;
    ents.vx[e] += blow.dx * blow.push;
    ents.vy[e] += blow.dy * blow.push;
    ents.vz[e] += blow.dz * blow.push;
    knockDown(e, blow.wx, blow.wy, blow.wz, by);
  };
  falls.onUp = (body, up, way, facing) => {
    const rec = records.byPid.get(world.ents.pid[body]!);
    if (rec && stunned >= 0) buffs.give(rec, stunned, 0, GET_UP_SECONDS);
    if (rec) refreshBody(rec);
    // It gets up as every machine poses it, and is calm a while, as after a stagger.
    if (world.ents.kind[body] === survivor) reactions.rise(body, up, way, facing);
    else creatures.cue(body, CUE_TORPOR, false);
  };
  const doorBlow: Source = { by: null, x: 0, z: 0, item: 0, base: 0, type: DMG_MELEE, quality: 1, draw: 1, attack: 1, torporInstant: 0, torporOver: 0, torporSeconds: 0, buff: 0, vehicle: true };
  urban.onDoorStrike = (vehicle, body, speed, dx, dz) => {
    const ents = world.ents, driver = game.clients.find((c) => c?.active && c.drive === vehicle);
    doorBlow.by = driver ? records.byPid.get(driver.pid) ?? null : null;
    doorBlow.x = ents.x[vehicle]!;
    doorBlow.z = ents.z[vehicle]!;
    doorBlow.base = Math.min(DOOR_HARM_MOST, DOOR_HARM_BASE + speed * DOOR_HARM_PER);
    const impact = { victimHandle: ents.handleOf(body), victimPid: ents.pid[body]!, vx: ents.vx[body]!, vy: ents.vy[body]!, vz: ents.vz[body]!, wx: dz * 3, wy: 0, wz: -dx * 3 };
    // A door knocks down only those its blow may land on.
    const victim = records.byPid.get(ents.pid[body]!);
    if (victim && combat.mayShove(doorBlow.by, victim)) knockDown(body, impact.wx, impact.wy, impact.wz, doorBlow.by);
    combat.land(doorBlow, body, ZONE_NONE, ents.x[body]!, ents.y[body]! + 1, ents.z[body]!, 0, impact);
  };
  game.players.blockBodies = () => [creatures.awake, creatures.awakeCount];
  // The host's own work in the tick. Each is a row of `systems` below, which says when it runs.
  /** A session whose focus left its chunk wakes what is round the new one. */
  const followFocus = (): void => {
    for (const c of game.clients) {
      if (!c?.active) continue;
      const was = focus.get(c.id)!;
      if (c.chunk !== was) {
        focus.set(c.id, c.chunk);
        moved(was, c.chunk);
      }
      // A body standing apart keeps its own surroundings awake, as an idle player's does.
      const apart = c.apart && c.drive >= 0 && c.ent >= 0 ? chunkAt(world.dims, world.ents.x[c.ent]!, world.ents.z[c.ent]!) : -1;
      const had = apartFocus.get(c.id) ?? -1;
      if (apart === had) continue;
      if (apart >= 0) apartFocus.set(c.id, apart);
      else apartFocus.delete(c.id);
      moved(had, apart);
    }
  };
  /** Whether each survivor's head is under water, a seated one's where its seat puts it. */
  const markSubmerged = (): void => {
    for (const c of game.clients) {
      if (!c?.active || c.ent < 0) continue;
      const rec = records.byPid.get(c.pid);
      if (rec) {
        const seated = riding.eye(c.ent, seatedHead) || urban.eye(c.ent, seatedHead);
        const x = seated ? seatedHead[0]! : world.ents.x[c.ent]!, z = seated ? seatedHead[2]! : world.ents.z[c.ent]!;
        const eye = seated ? seatedHead[1]! : world.ents.y[c.ent]! + stanceEye(survivorMove, world.ents.stance[c.ent]!);
        survival.setSubmerged(rec, eye < world.hf.waterTop(x, eye, z) || (seated && concealed(world, c.ent)));
        if ((world.tick + c.pid) % TICK_RATE === 0) survival.warmth(rec, c.ent);
      }
    }
  };
  const contacts = (): void => {
    guards.step();
    creatureContacts.step(creatures.awake, creatures.awakeCount);
    for (const e of urban.contacts!.step()) {
      urban.syncAfterContact(e);
      riding.syncAfterContact(e);
    }
    grayzerDeck.step();
  };
  const keepHouse = (tick: number): void => {
    // A full entity store is logged when it first refuses, and then at most once a minute.
    if (world.ents.refused !== refusedTold && tick >= refusedNext) {
      say(`the world has no place for more bodies (${world.ents.refused - refusedTold} refused): it holds ${world.ents.count} of the ${world.ents.max} that MaxEntities allows, with ${world.ents.reserve} kept for survivors`);
      refusedTold = world.ents.refused;
      refusedNext = tick + 60 * TICK_RATE;
    }
    // The idle kick runs only with ARK's -EnableIdlePlayerKick.
    if (tick % TICK_RATE === 0 && rules.flag("EnableIdlePlayerKick") === true) {
      const most = Math.round(rules.num("KickIdlePlayersPeriod") * TICK_RATE);
      for (const c of game.clients) if (c?.active && !c.closed && tick - c.activeAt > most) game.sessions.reject(c, REJECT_KICKED);
    }
    // Under Discord sign-in, a survivor whose account no longer passes is put out (server/signin/discord.ts sweep).
    if (tick % TICK_RATE === 0 && signin.method === discord) {
      const online = game.clients.filter((c): c is Client => !!c?.active && !c.closed);
      for (const c of discord.sweep(online, (c) => c.key)) game.sessions.reject(c, REJECT_SIGNIN);
    }
    if (tick % TICK_RATE === 0) readTune();
    // The report is logged only when the live file changed a rule.
    if (opts.live && tick % liveEvery === 0 && rules.flag("UseDynamicConfig") === true) {
      const before = rules.version;
      const said = readLive();
      if (rules.version !== before) for (const line of said) console.log(line);
    }
    // A stop that was said: the chat counts it down, and at its tick the process is stopped (main.ts stopGently).
    if (stopAt >= 0) {
      const left = stopAt - tick;
      if (left <= 0) {
        stopAt = -1;
        host.onStop?.();
      } else if (left % TICK_RATE === 0) {
        const seconds = left / TICK_RATE;
        if (seconds % 60 === 0 || seconds === 30 || seconds <= 10) tellAll(`The server restarts in ${seconds >= 60 ? `${seconds / 60} min` : `${seconds} s`}. Stay on this page and you will be brought back.`);
      }
    }
    if (retimedAt !== rules.version) {
      retimedAt = rules.version;
      // Before the re-time, which settles what spoils and burns by the registry this replaces.
      recontent();
      reoption();
      retime(false);
    }
    // The next commit saves the values the timers now run under.
    if (settingsAt && settingsAt.version !== rules.version) {
      settingsAt.version = rules.version;
      settingsAt.dirty = true;
    }
  };
  /** What happened this tick is told to modules before it is committed. */
  const tellModules = (tick: number): void => {
    if (!started) bus.after(SERVER_START, { tick, map: world.mapId, fresh: loaded ? loaded.fresh : true });
    started = true;
    if (bus.n[SERVER_TICK] !== 0) bus.after(SERVER_TICK, { tick });
    if (tick % (30 * TICK_RATE) === 0) activity.checkpointAll();
    if (tick % TICK_RATE === 0) bus.after(SERVER_SECOND, { tick });
    if (settingsToldAt !== rules.version) {
      // The first is the settings as they stood at start, which is not a change.
      if (settingsToldAt >= 0) bus.after(SERVER_SETTINGS, { names: "", source: "" });
      settingsToldAt = rules.version;
    }
  };
  /** Whether this tick's mark asks for a backup: decided before the modules are told of it. */
  let backupNow = false;
  /** A survivor has been in the world since the last backup was asked for, and the tick that was. */
  let playedSince = false;
  let backupAskedAt = -Infinity;
  /** The log has said that nothing changed. It says so again only after another backup. */
  let unchangedSaid = false;
  const announceBackup = (tick: number): void => {
    backupNow = false;
    if (!persistence || !opts.backups) return;
    if (game.playerCount > 0) playedSince = true;
    const now = backupTime(tick);
    if (now < backupAt) return;
    backupAt = nextBackup(now);
    // Not before the run's first commit, which is what makes the file a world, and not while one is being made.
    if (persistence.commits === 0 || persistence.backingUp) return;
    if (persistence.unchanged) {
      if (!unchangedSaid) console.log("nothing has changed since the last backup, so none is made until something does");
      unchangedSaid = true;
      return;
    }
    // What changed with nobody in the world is its own drift, which nobody saw.
    if (!playedSince && tick - backupAskedAt < DRIFT_TICKS) return;
    backupNow = true;
    bus.after(SERVER_SAVE, { tick, folder: `${persistence.store.path}.backups` });
  };
  const save = (tick: number): void => {
    if (persistence && backupNow) {
      persistence.backup();
      playedSince = game.playerCount > 0;
      backupAskedAt = tick;
      unchangedSaid = false;
    }
    if (persistence && !persistence.tryCommit(commitEvery)) {
      const late = tick - persistence.failing!.since;
      if (late === UNSAVED_TELL_TICKS || (late > UNSAVED_TELL_TICKS && late % (60 * TICK_RATE) === 0)) {
        for (const c of game.clients) if (c?.active && !c.closed) game.sendText(c, TEXT_NOTICE, `the server has not been able to save for ${Math.round(late / TICK_RATE)} seconds; what happens now is lost if it stops`);
      }
    }
  };
  if (persistence) {
    persistence.onFailing = (f) => {
      if (f === null) bus.after(SERVER_SAVED, { tick: world.tick });
      else if (f.tries === 1) bus.after(SERVER_SAVE_FAILED, { code: f.code, since: f.since });
      if (f === null) console.log("saving again");
      else if (f.tries === 1) console.log(`the world could not be saved (${f.code}: ${f.error}); trying again, and the world runs on`);
    };
    persistence.onMoved = (path) => console.log(`the save file is broken; the world is now saved in ${path}, so start the server with --db ${path} next time`);
    persistence.onBackup = (r) => {
      const went = r.removed > 0 ? `, ${r.removed} removed` : "";
      const held = `${r.kept} kept in ${(r.keptBytes / 1e9).toFixed(2)} GB${went}`;
      console.log(r.path === "" ? `no backup was made: ${r.why} (${held})` : `backup of tick ${r.tick} in ${r.path} (${(r.bytes / 1e6).toFixed(1)} MB, ${Math.round(r.ms)} ms); ${held}`);
    };
    // Last, so a host that fails to start has no thread to stop.
    if (opts.keeper === "worker") persistence.keepWith((s) => workerKeeper(s.path));
  }
  // A command that threw may have left the world half done. Its ledger is what a save is checked by as it loads, so while that
  // balances the world goes on; else the server stops as at any other throw, saving nothing but the refusal.
  game.players.onFault = (c, op, command, err) => {
    const detail = op === CMD_TEXT ? "console text withheld" : `the message ${Buffer.from(command).toString("hex")}:\n${err instanceof Error ? err.stack : String(err)}`;
    say(`a command of ${c.name} (survivor ${c.pid}) threw at tick ${world.tick}; it is put out, and its device and machine refused for 10 minutes. Op ${op}, ${detail}`);
    const wrong = items.audit();
    if (wrong.length === 0) return true;
    say(`the item ledger does not balance after it, so the server stops without saving the tick:\n${wrong.join("\n")}`);
    try {
      persistence?.writeSidecar("refused");
    } catch {
      // The stop goes on.
    }
    return false;
  };
  // An unconscious survivor can talk, use the console and the sundial, shut what it had open and say how far off it is sent bases. Its client
  // can make it do nothing else.
  game.players.allows.on((c, op) => op === CMD_TEXT || op === CMD_CLOCK || op === CMD_CHAT || op === CMD_CLOSE || op === CMD_FAR || !records.byPid.get(c.pid)?.out);
  game.players.onLand.on((c, speed) => {
    const rec = records.byPid.get(c.pid);
    if (rec && !(world.ents.jetGear[c.ent]! & JET_BOOTS)) survival.landed(rec, speed);
  });
  // A glider wears as it is flown and is charged as it folds, never in the air: one use for each of its `seconds` it was
  // open, and at least one a flight (GlideFacet). The one charged is the one refreshBody says it flies.
  const glidingSince = new Map<number, number>();
  /** The slot of the best serviceable glider `rec` carries, the first of them, or -1. */
  function gliderSlot(rec: EntityRecord): number {
    const inv = rec.inv;
    let best = -1;
    if (inv) for (let s = 0; s < inv.cap; s++) {
      const grade = reg.glide[inv.item[s]!]!;
      if (grade > 0 && inv.dur[s]! > 0 && (best < 0 || grade > reg.glide[inv.item[best]!]!)) best = s;
    }
    return best;
  }
  game.players.onGlide.on((c, opened) => {
    if (opened) {
      glidingSince.set(c.pid, world.tick);
      return;
    }
    const since = glidingSince.get(c.pid);
    glidingSince.delete(c.pid);
    const rec = records.byPid.get(c.pid);
    const slot = rec ? gliderSlot(rec) : -1;
    if (!rec || since === undefined || slot < 0) return;
    const item = rec.inv!.item[slot]!;
    const used = Math.max(1, Math.ceil((world.tick - since) / reg.glideTicks[item]!));
    const def = reg.defs[item];
    if (items.wear(rec, slot, used) === 0) notice(c.pid, `Your ${(def?.type === "item" && def.label) || "glider"} has come apart.`);
  });
  const own: OwnContext = {
    world, game, records, items, survival, progression, rules, voice,
    use,
    relook,
    openOf: (c) => containers.openOf(c),
    closeOpen: (c) => containers.close(c),
    beds,
    subject: (rec) => taming.subject(rec),
    ridden: (rec) => {
      const place = riding.occupancy.seatOf(rec.pid);
      const mount = place ? records.byPid.get(place.host) : undefined;
      return mount && mount.keyHash === null && mount.vitals ? mount : null;
    },
    refresh: (rec) => refreshBody(rec),
    mend: (rec, points) => {
      // Health from food comes over time, at the rate of the buff that shows it, and one meal at a time.
      if (fedRate > 0) buffs.give(rec, fed, 0, points / fedRate);
      else survival.add(rec, V_HEALTH, points);
    },
    dose: (rec, item, by) => taming.dose(rec, item, by),
    rearm: (rec) => {
      // No slot is -2, so the refresh sees a change of what is in hand.
      inHand.set(rec.pid, -2);
      refreshBody(rec);
    },
    // An egg is set down as an egg where it lies.
    drop: (rec, slot, n) => sportsBalls.drop(rec, slot, n) ?? eggs.put(rec, slot, n) ?? death.drop(rec, slot, n),
  };
  const baseRooms = new BaseRooms(world.structs, world.reg);
  const tactical = new Tactical(world, game, records, rules, baseRooms);
  const teamOf = (c: Client): number => records.byPid.get(c.pid)?.team ?? 0;
  const sight = new SightFeed(world, baseRooms, teamOf);
  // An eye away from its body is held to the far rule (server/may-see.ts) in its view and the feeds that skip sight.
  sight.away = (c) => game.eyes.away(c);
  const skySight = new SkySight(world, sight, game.eyes, combat.fields.table, teamOf);
  if (harvest) wireCollector(world, game, records, items, harvest, creatures, notice, skySight, rec => combat.passOf(rec));
  gaze.farHides = (c, e, sky) => skySight.farHides(c, e, sky);
  mounts.targetHidden = (c, e) => game.eyes.away(c) && !skySight.maySee(c, e);
  const roadLights = new RoadLights(world, game, urban, skySight);
  // The view from the sky at a desk: an eye looking down, held to the sky rule, its furnishings and events too.
  sight.fromSky = (c) => game.eyes.holder(c)?.sky === true;
  sight.covered = (x, y, z) => !skySight.skyOpenAt(x, y, z);
  const skyEye = new SkyEyes({ world, game, records, coverage, sky: skySight, hold: (k) => gaze.hold(k), letGo: (k) => gaze.letGo(k), log: (team, text) => void tribes.writeLog(team, text) });
  // Playing as a tame through its soul ball (server/play.ts).
  const play = new Play({
    world, game, records, items, balls, survival, tribes, rules,
    held: (e) => world.ents.seat[e] !== 0 || (world.ents.flags[e]! & F_HELD) !== 0,
    heldSlot: (rec) => combat.heldSlot(rec),
    notice: (pid, text) => notice(pid, text),
    reins: (e) => riding.handOver(e),
  });
  // Getting up shuts the eye as the chair's exit begins, not once it ends.
  skyEye.operating = (c) => (emotes.playingOf(c.ent) === CHAINS.desk.exit ? -1 : rest.seatedAt(c));
  // The desk's hook moves the mouse on RESULT_OK; a jump answered RATE still pans the eye there.
  game.players.onDone.on((c, op, code) => void (op === CMD_EYE && code === RESULT_RATE && rest.deskActivity(c, "mouse")));
  combat.onHarm.on((victim, points) => void (points > 0 && skyEye.harmed(victim.pid)));
  // Tracker: the uplink's creature search walks the store a slice a tick, and finds what a sky eye of its asker may see.
  const search = new Search({
    world, game, records, coverage,
    seatedAt: (c) => rest.seatedAt(c),
    dishRecord: (id) => devices.byId.get(id)?.rec ?? null,
    hides: (c, e) => skySight.farHides(c, e, true),
    tamesOf: (team) => tactical.tamesOf(team),
    onCourse: (e) => courses.has(e),
    spot: (team, e, until) => tactical.spot(team, e, until),
    unspot: (team, e) => tactical.unspot(team, e),
  });
  creatures.onAdopt.on((e, rec) => search.adopted(e, rec));
  // Ion cannon: a desk's strike burns a charge from its dish, warns for its seconds, then comes down as the caller's blast.
  const ion = new Ion({
    world, game, records, coverage, items, combat,
    dish: (id) => {
      const d = devices.byId.get(id);
      return d && d.ref >= 0 && d.bound.def.sky ? { rec: d.rec, team: d.team, x: d.x, z: d.z, name: d.name } : null;
    },
    dishes: () => [...devices.byId.keys()],
    tribeName: (team) => tribes.byId.get(team)?.name ?? "",
    boom: (x, y, z, radius, by, item, surface, made, nx, ny, nz) => projectiles.boom(x, y, z, radius, by, undefined, item, surface, made, 0, nx, ny, nz),
    isDown: (e) => game.players.isDown(e),
    log: (team, text) => void tribes.writeLog(team, text),
  });
  ion.operating = (c) => (emotes.playingOf(c.ent) === CHAINS.desk.exit ? -1 : rest.seatedAt(c));
  // Each dish's charges and wait ride the uplink's owner state, for the desk's Strike app.
  const ionCharge = world.reg.index.get("core:ion_charge") ?? 0;
  coverage.ionAt = (id) => {
    const d = devices.byId.get(id), inv = d?.rec.inv;
    return { charges: inv && ionCharge !== 0 ? inv.total(ionCharge) : 0, ready: ion.readyOf(id) };
  };
  devices.onAdded.on((id) => ion.loaded(id));
  world.trust.alliances.changed.on(teams => {
    for (const c of game.clients) if (c?.active && !c.closed && teams.has(records.byPid.get(c.pid)?.team ?? 0)) game.replication.refillAll(c);
  });
  game.replication.sight = sight;
  mounts.hidden = (c, ref) => sight.withhold(c, Math.floor(ref / 65536), ref & 0xffff);
  game.replication.contactProxies = (c, out) => { if (c.drive >= 0) urban.contacts?.proxies(c.drive, out); };
  const corpseReplication = new CorpseReplication(game, [corpses, falls], falls.ejections);
  game.replication.fallSnapshot = (c, view, w) => corpseReplication.snapshot(c, view, w);
  game.handle(CMD_CORPSE, (c, r) => corpseReplication.request(c, r));
  progression.onChange = (rec) => refreshBody(rec);
  addOwnCommands(own);
  addOwnState(own);
  addTekStorage(game, fixtures, items, sight);
  const stores = new Stores({ own, containers, fixtures, build, ee, led });
  const moveForEe: JobsContext["move"] = (c, a, i, b, j, n, k) => moveStack(own, c, a, i, b, j, n, k);
  const jobs = new Jobs({
    world, records, items, harvest, led, ee, stores, mind: creatures.mind,
    allowed: () => rules.on("SirEEJobs"),
    builtAhead: (c, yaw, pitch) => containers.builtAhead(c, yaw, pitch),
    move: moveForEe,
    personal: (rec) => !tribes.of(rec),
    canCarry: (c, rec) => containers.canOpen.ask(c, rec) && (reg.vehicle[rec.kind] ? urban.parked(records.entOf.get(rec.pid)!) : riding.riders(records.entOf.get(rec.pid)!).length === 0),
    carrierAhead: (c, yaw, pitch) => containers.target(c, 3.5, yaw, pitch),
    openCarrier: (c, e) => reg.vehicle[world.ents.kind[e]!] ? vehicles.inspect(c, world.ents.handleOf(e)) : taming.openNear(c, e),
    pickPlant: (c, key) => harvest?.target(c) === key && containers.target(c, 3.5) < 0 && harvest.pick(c) === true,
    select: (c, slot) => selectSlot(own, c, slot),
    close: (c) => containers.close(c),
    load: (rec) => inventoryEffectiveWeight(world.reg, rec, items.table),
  });
  ee.jobs = jobs;
  const tune = tuneOf();
  let tuneUnavailable = false;
  const readTune = (): void => {
    if (!opts.eeTune) return;
    let text: string | null;
    try {
      text = opts.eeTune();
    } catch {
      if (!tuneUnavailable) say(`Cannot read ${TUNE_FILE}. Keeping the last settings and retrying.`);
      tuneUnavailable = true;
      return;
    }
    const before = tune.version, refused = tune.read(text);
    if (tune.version !== before) say([`${TUNE_FILE} read: ${refused.length} refused`, ...refused.map(line => "  " + line)].join("\n"));
    else if (tuneUnavailable) say(`Can read ${TUNE_FILE} again.`);
    tuneUnavailable = false;
  };
  readTune();
  const production = new Production({
    world, records, items, harvest, jobs, corpses, containers, fixtures, build, plans, progression, led, stores, tune, ee, move: moveForEe,
    select: (c, slot) => selectSlot(own, c, slot), pins, rules,
    name: (c, rec, name) => taming.call(c, rec, name), bagOwner: (pid) => death.ownerOf(pid),
  });
  // His tribe hears where he is when something has him.
  const distress = (c: Client, why: string): void => {
    const me = records.byPid.get(c.pid);
    if (!me || !tribes.of(me) || c.ent < 0) return;
    const x = Math.round(world.ents.x[c.ent]!), z = Math.round(world.ents.z[c.ent]!);
    for (const to of game.clients) {
      if (to?.active && !to.closed && to !== c && records.byPid.get(to.pid)?.team === me.team) {
        game.sendText(to, TEXT_NOTICE, `Sir. EE needs help at ${x}, ${z} for ${me.name || "a tribemate"}. ${why}`);
      }
    }
  };
  const work = new Work({
    world, records, items, led, ee, jobs, beds, containers, move: moveForEe, advice: new Advice(rules, undefined, Date.now, say),
    say: opts.log ?? (opts.dev && !opts.wild && !opts.dbPath ? undefined : say),
    supply, progression, urban, vehicles, balls, carPlaces: () => carReturn?.places ?? [], allowed: () => rules.on("SirEEJobs"),
    use: (c, slot, item) => useSlot(own, c, slot, item),
    drink: (c) => use.drink(c),
    behavior: creatures.mind, harm: combat.onHarm, pvp: () => !rules.on("serverPVE"), distress, tune,
    visible: (c, e) => skySight.maySee(c, e) && creatures.mind.sees(c.ent, e),
  }, production);
  ee.work = work;
  // His ledger counts the pieces he sets down.
  build.onPlaced.on(by => work.activity.placed(by.pid, work.production.trap.penning(by.pid) || work.production.collector.penning(by.pid)));
  game.sessions.onEnter.on(c => ee.returned(c));
  // A page that is back within seconds takes its open session over and enters nothing: that is a return as well, and
  // the one a reloaded tab or a phone that woke makes (Work.dropped).
  game.sessions.onRelink.on(c => ee.returned(c));
  death.onSurvivorCache = (owner, cache) => {
    rescue.ownerDied(owner, cache);
    work.died(owner, cache);
  };
  // Meals and drinks follow the same rules as player actions.
  const care = new Care({
    rules, move: moveForEe,
    select: (c, slot) => selectSlot(own, c, slot), corpses,
    world, records, items, led, ee, jobs, harvest, mind: creatures.mind,
    visible: (c, e) => skySight.maySee(c, e),
    pvp: () => !rules.on("serverPVE"),
    close: (c) => containers.close(c),
    suspend: (c) => work.suspend(c),
    resume: (c) => work.resume(c),
    harm: combat.onHarm,
    use: (c, slot, expect) => useSlot(own, c, slot, expect),
    drink: (c) => use.drink(c),
    beds: (rec) => beds.places(rec, CHOOSE_TRAVEL).filter((p) => p.ref >= 0),
  });
  ee.care = care;
  const eeOrders = new Orders({ world, game, records, pins, led, ee, jobs, work, plans, landmarks: parsed?.content?.landmarks });
  tribes.tell(game, pid => sessionOf(pid) !== null, (world, id) => cluster?.online.get(world)?.has(id) ?? false,
    id => id === records.worldId ? rules.text("SessionName") || mapLabel(world.reg, world.mapId) : cluster?.serverName(id) ?? `world ${id}`);
  tellStation(game, records);

  function refreshInventories(): void {
    for (const rec of inventoryChanged) {
      inventoryChanged.delete(rec);
      if (records.byPid.get(rec.pid) !== rec) continue;
      if (rec.deathKit) {
        if (!rec.inv?.used()) death.remove(rec);
      } else refreshBody(rec);
    }
  }

  const wornScratch: WornCarry = { times: 1, greaves: false };
  function refreshBody(rec: EntityRecord): void {
    if (rec.stored !== 0 || recoveringPitbull(rec)) return;
    survival.init(rec);
    const e = records.entOf.get(rec.pid);
    if (e === undefined || reg.defs[rec.kind]?.type !== "species") return;
    // A mount's load includes what its riders carry, at its species' share (a pteranodon's 0.85), and a survivor's half of
    // what a creature in its arms carries.
    const driver = urban.riderOf(e);
    let carried = driver?.inv ? items.inv(driver).weight(items.table) : 0;
    for (const rider of riding.riders(e)) if (rider.inv) carried += items.inv(rider).weight(items.table);
    const arms = carry.heldBy(rec.pid);
    if (rec.inv) items.inv(rec); // Settle spoilage before weighing the remaining stacks.
    const load = inventoryEffectiveWeight(reg, rec, items.table) + carried * reg.riderWeight[rec.kind]! + (arms >= 0 ? carry.load(rec) : 0);
    if (reg.vehicle[rec.kind]) {
      const v = world.ents.vrow[e]!, mass = Math.fround(urban.payloadMass(e));
      // A sleeping vehicle whose load changes, as when what it holds spoils, settles on its springs at its next heartbeat.
      if (mass !== world.ents.vehiclePayloadMass[v]) urban.rouse(e);
      world.ents.vehiclePayloadMass[v] = mass;
    }
    // A creature in someone's arms weighs on them.
    const carrier = carry.carrierOf(e);
    if (carrier && carrier !== rec) refreshBody(carrier);
    // Changing a rider's pack also changes the mount's load.
    const seat = world.ents.seat[e]! - 1;
    const mount = seat >= 0 && (riding.occupancy.seatOf(rec.pid)?.host === world.ents.pid[seat] || urban.occupancy.seatOf(rec.pid)?.host === world.ents.pid[seat]) ? records.byPid.get(world.ents.pid[seat]!) : undefined;
    if (mount && mount !== rec) refreshBody(mount);
    // A young creature carries a share of a grown one's capacity, so its load is scaled up.
    const strength = youngShare(growthStep(rec.span, rec.grown, world.tick));
    const worn = rec.kind === survivor && rec.inv ? wornCarry(reg, items.inv(rec), wornScratch) : undefined;
    const capacity = refreshMods(reg, world.ents, e, rec, load / strength, buffs.speedOf(rec) * creatureTraits.speedOf(rec) * heavy.speedOf(rec), buffs.rooted(rec) || emotes.rooted(e), rec.out, creatures.swimGain, worn) * strength;
    world.ents.mflags[e] = world.ents.mflags[e]! | heavy.flagsOf(rec);
    if (load !== rec.carryWeight?.[0] || capacity !== rec.carryWeight[1]) rec.carryWeight = [load, capacity];
    const level = rec.kind === survivor ? progression.levelOf(rec.xp) : rec.genome ? rec.genome.level : 1;
    world.ents.setLook(e, level, rec.genome ? rec.genome.colors : null, rec.name);
    world.ents.setTeam(e, rec.team);
    const inv = rec.inv;
    if (inv && inv.hotbar >= 0) {
      const ents = world.ents;
      // Arms round a creature hold nothing else: what is chosen stays put away until it is set down.
      if ((arms >= 0 || heavy.handFull(rec)) && rec.held >= 0) {
        rec.held = -1;
        records.dirty.add(rec.pid);
      }
      const slot = rec.held >= 0 && inv.item[inv.hotbar + rec.held] !== 0 ? inv.hotbar + rec.held : -1;
      const item = slot >= 0 ? inv.item[slot]! : 0;
      const was = ents.gears.get(e)?.[GEAR_HELD] ?? 0;
      gear[GEAR_HELD] = item;
      for (let k = 0; k < ARMOR_SLOTS; k++) gear[GEAR_WORN + k] = inv.item[inv.armor + k]!;
      // What it wears is worked out again only when its armor or wardrobe changed, or it is a new body. A shot changes neither.
      let seen = wornSeen.get(rec.pid);
      if (seen?.worn !== inv.worn || seen.e !== e || seen.gen !== ents.gen[e]) {
        if (!seen) wornSeen.set(rec.pid, (seen = { worn: 0, e: 0, gen: 0 }));
        seen.worn = inv.worn;
        seen.e = e;
        seen.gen = ents.gen[e]!;
        // What it wears in its wardrobe is part of its identity, sent to watchers only when it changes.
        for (let k = 0; k < WARDROBE_SLOTS; k++) {
          const s = inv.wardrobe + k, item = inv.item[s]!;
          wardrobe[k * WORN_FIELDS] = item;
          wardrobe[k * WORN_FIELDS + 1] = item !== 0 ? inv.editionOf(s) : 0;
          wardrobe[k * WORN_FIELDS + 2] = item !== 0 ? inv.dyeOf(s) : 0;
        }
        ents.setWardrobe(e, wardrobe);
        let suit = 0;
        // A piece that flies (WearFacet.jet) and is not worn out lends its slot's bit.
        for (let k = 0; k < ARMOR_SLOTS; k++) if (inv.dur[inv.armor + k]! > 0) suit |= reg.wearJet[inv.item[inv.armor + k]!]! << k;
        const helmetChanged = ((ents.jetGear[e]! ^ suit) & JET_HELMET) !== 0;
        ents.jetGear[e] = suit;
        // Its air under water follows the helmet at once, not at the vitals' next deadline.
        if (helmetChanged) survival.touch(rec);
      }
      const suit = ents.jetGear[e]!;
      // The glider it flies is the best serviceable one it carries, wherever it lies. Arms round a creature fly none.
      const flown = arms < 0 ? gliderSlot(rec) : -1;
      ents.glideGear[e] = flown >= 0 ? reg.glide[inv.item[flown]!]! : 0;
      if (!(suit & JET_CUIRASS)) {
        ents.jetThrust[e] = ents.jetJumpTap[e] = ents.jetArmed[e] = ents.jetCharge[e] = ents.jetCoast[e] = 0;
        ents.jetKeys[e] = suit !== 0 ? JET_KEYS_HELD : 0;
      }
      ents.setGear(e, gear);
      // Only the thing in hand has its attachment on, and taking another in hand switches it off: "it does require you to
      // press N each time you switch" (Flashlight Attachment). Others see a laser on (weapons-plan.md, M10).
      const before = inHand.get(rec.pid);
      items.switchOff(rec, before === undefined || before === slot ? slot : -1);
      ents.setOn(e, slot >= 0 && (inv.flags[slot]! & FLAG_ON) !== 0 && items.attachmentOf(inv, slot) === "laser");
      ents.setRadio(e, radio.held(rec, item));
      // A worn-out weapon counts as holding no rounds and takes none.
      const params = reg.weapon[item] ?? FISTS;
      const works = slot >= 0 && params.clip > 0 && inv.dur[slot]! > 0;
      const loaded = works ? inv.loaded[slot]! : 0;
      const ammo = works ? combat.ammoFor(rec, slot) : 0;
      ents.hold[e] = arms >= 0 ? HOLD_CARRY : poseHold(params);
      const fueled = params.saw && slot >= 0 && !inv.flags[slot] && inv.dur[slot] &&
        (inv.loaded[slot] || inv.total(reg.index.get("core:element")!));
      ents.rounds[e] = fueled ? 1 : loaded;
      ents.reloadTo[e] = works ? Math.min(params.clip, (ammo === inv.ammo[slot] ? loaded : 0) + (ammo !== 0 ? inv.total(ammo) : 0)) : 0;
      // A change of held item stops its action and starts the equip delay. A soul ball turned in its slot by its click is
      // the same ball, and its act goes on.
      const sameSlot = slot === (inHand.get(rec.pid) ?? -1);
      const turned = sameSlot && item !== 0 && (reg.ballFull[was] === item || reg.ballEmpty[was] === item);
      const followed = item === 0 && was !== 0 && ents.sportGrip[e] !== 0 && ents.act[e] === ACT_COOL && !!reg.sportBall[was];
      if ((item !== was || !sameSlot) && !turned && !followed) {
        ents.sportGrip[e] = (reg.sportBall[item]?.grips[0] ?? -1) + 1;
        ents.sportPower[e] = 0;
        // Only player bodies step the equip timer. Cast workers take their tools in hand here.
        ents.act[e] = item !== 0 && rec.kind === survivor ? ACT_EQUIP : ACT_NONE;
        ents.actTicks[e] = 0;
        // What this tick's action step decided was decided for the thing it held before. Combat resolves it after commands run.
        const session = sessionOf(rec.pid);
        if (session) session.did = 0;
      }
      inHand.set(rec.pid, slot);
    } else if (rec.saddle !== 0 || world.ents.gears.has(e)) {
      // A creature's gear names the saddle it wears, which every client draws on it (D491).
      gear.fill(0);
      gear[GEAR_WORN] = rec.saddle;
      world.ents.setGear(e, gear);
    }
  }
  tribeBook.start();
  refreshInventories();

  const con = new Console();
  con.bus = bus;
  for (const [, add] of COMMAND_FAMILIES) add(con);
  const discordFeeds = new DiscordFeeds(bus, {
    store: discordStore, sender: webhooks, log: say,
    ...(opts.discord?.now && { now: opts.discord.now }),
    world: {
      here: records.worldId,
      cluster: cluster !== null,
      name: worldName,
      announcements: () => cluster?.folder.announcements() ?? [],
      wall: () => cluster?.now() ?? Date.now(),
      nameOf: (pid) => records.byPid.get(pid)?.name ?? "",
      kindOf: (pid) => {
        const rec = records.byPid.get(pid);
        return rec ? (reg.ids[rec.kind] ?? "") : "";
      },
      survivor: (pid) => records.byPid.get(pid)?.kind === survivor,
      inTribe: (pid) => tribes.byId.has(records.byPid.get(pid)?.team ?? 0),
      label: (id) => {
        const def = reg.defs[reg.index.get(id) ?? -1] as { label?: unknown } | null | undefined;
        const words = typeof def?.label === "string" && def.label !== "" ? def.label : id.slice(id.indexOf(":") + 1).replace(/_/g, " ");
        return words.charAt(0).toUpperCase() + words.slice(1);
      },
      eventLabel: (kind) => mapEvents.kinds.get(kind)?.def.label ?? kind,
      drop: (id) => {
        const d = supply.get(id);
        return d ? { tier: d.tierName, cls: d.clsName } : null;
      },
      adminCommand: (name, byPid) => {
        const cmd = con.commands.get(name.toLowerCase());
        if (!cmd?.admin || cmd.secret) return false;
        return byPid === 0 || (sessionOf(byPid)?.proved ?? RANK_OPEN) >= RANK_STAFF;
      },
    },
  });
  const idOfPid = (pid: number): string => {
    const rec = pid !== 0 ? records.byPid.get(pid) : undefined;
    return rec?.kind === survivor ? idText(rec) : "";
  };
  // One with no live session has not signed in.
  const subjectOfPid = (pid: number): PermissionSubject | null => {
    const c = sessionOf(pid);
    if (c) return subjectOf(c);
    const id = idOfPid(pid);
    const team = records.byPid.get(pid)?.team ?? 0;
    return id ? { id, team: tribes.byId.has(team) ? team : 0, signed: false, world: permissions.world } : null;
  };
  // After the server's own commands, so a module can take no name of theirs.
  const screenSources = new ScreenSources(devices);
  const modules = new Modules(
    {
      bus,
      world: {
        get tick() {
          return world.tick;
        },
        online: () => game.clients.flatMap((c) => (c?.active && !c.closed ? [{ pid: c.pid, id: idOfPid(c.pid), name: c.name }] : [])),
        survivor: (pid) => {
          const rec = records.byPid.get(pid);
          if (!rec || rec.kind !== survivor) return null;
          const e = records.entOf.get(pid);
          const at = e === undefined ? rec : { x: world.ents.x[e]!, y: world.ents.y[e]!, z: world.ents.z[e]! };
          return { pid, id: idText(rec), name: rec.name, team: rec.team, rank: rec.rank, online: sessionOf(pid) !== null, alive: e !== undefined, x: at.x, y: at.y, z: at.z };
        },
        tribe: (team) => {
          const t = tribes.byId.get(team);
          return t ? { team, name: t.name, owner: t.owner, members: [...t.members] } : null;
        },
        friendly: (a, b) => world.trust.mayUse(a, b),
        sameTribe: world.trust.sameTribe,
        mayBuildNear: (a, b) => world.trust.mayBuildNear(a, b),
        foughtAgo: (pid) => fought.ago(pid),
        enemyNear: (team, x, z, metres) => world.claims.enemyNear(team, x, z, metres, 0),
        clearings: (x, z, metres) => {
          const out: { x: number; y: number; z: number; radius: number; height: number; team: number }[] = [];
          for (const d of devices.byId.values()) {
            const clear = d.ref >= 0 ? world.reg.device[devices.kindAt(d.ref)]?.clear : undefined;
            if (clear && Math.hypot(d.x - x, d.z - z) <= metres) out.push({ x: d.x, y: d.y, z: d.z, radius: clear.radius, height: clear.height, team: d.team });
          }
          return out;
        },
        sky: (x, y, z, kind) => {
          const k = kind === undefined ? undefined : world.reg.index.get(kind);
          const { open, clear, sides, trees } = skyAt(world, x, y + (k === undefined ? 0 : world.structs.top[k]!), z);
          return { open, clear, sides, trees };
        },
      },
      perms: {
        has: (pid, permission) => {
          const s = subjectOfPid(pid);
          return s !== null && permissions.has(s, permission);
        },
        inGroup: (pid, group) => {
          const s = subjectOfPid(pid);
          return s !== null && permissions.inGroup(s, group);
        },
        groups: (pid) => {
          const s = subjectOfPid(pid);
          return s ? permissions.groupsOf(s).map((g) => g.name) : [];
        },
        id: idOfPid,
      },
      permissionWorld: permissions.world,
      changePermissions,
      rules: {
        num: (k) => rules.num(k),
        on: (k) => rules.on(k),
        text: (k) => rules.text(k),
        list: (k) => rules.words(k),
      },
      act: {
        tell: (pid, text) => notice(pid, text),
        tribeLog: (team, text) => void tribes.writeLog(team, text),
        broadcast: (text) => {
          for (const c of game.clients) if (c?.active && !c.closed) game.sendText(c, TEXT_NOTICE, text);
        },
      },
      defineEvent: (module, def) => mapEvents.define(module, def),
      device: (module, def) => devices.define(module, def),
      panel: (module, pid, id, panel) => devices.panel(module, pid, id, panel),
      teleports: (module) => teleports.api(module),
      fields: (module) => fieldEngine.api(module),
      field: (module, def) => fieldEngine.define(module, def),
      mounts: mounts.api(),
      screens: (module) => screenSources.api(module),
      links: (module) => {
        const own = (id: number): boolean => {
          const d = devices.byId.get(id);
          if (d && d.bound.module !== module) throw new Error(`${module}: device ${id} is none of its own`);
          return d !== undefined;
        };
        return {
          set: (id, radius, allies) => {
            if (!own(id)) throw new Error(`${module}: device ${id} is none of its own`);
            coverage.set(id, radius, allies);
          },
          clear: (id) => void (own(id) && coverage.clear(id)),
          at: (team, x, z) => coverage.linkOf(team, x, z),
        };
      },
      events: (module) => mapEvents.api(module),
      addCommand: (module, c) => {
        if (con.commands.has(c.name.toLowerCase())) throw new Error(`module ${module}: there is already a command "${c.name}"`);
        con.add({ name: c.name.toLowerCase(), usage: c.usage, help: c.help, admin: c.admin, run: (ctx, args) => c.run({ pid: ctx.client?.pid ?? 0, id: idOfPid(ctx.client?.pid ?? 0), name: ctx.client?.name ?? "(operator)", operator: ctx.client === null }, args) });
      },
      log: say,
    },
    opts.modules ?? [],
  );
  // A module's default permissions go to Default once in the cluster's store, so an admin who takes one away keeps it away.
  // Loading a module is the operator's act, so it is made at the top rank, and only ever as a grant to Default.
  for (const def of opts.modules ?? []) {
    const names = (def.permissions ?? []).filter((p) => p.default).map((p) => p.name);
    if (names.length === 0) continue;
    const top = cluster ? RANK_CLUSTER : RANK_MAP;
    const by: Actor = { name: `(${def.name})`, id: "", pid: 0, rank: top, via: "module", from: "", baseRank: top, open: false };
    for (const made of permissions.seedDefaults(acting(by), def.name, names)) {
      if (made.why === "" && made.words !== "") acts.write(by, made.words, "change", made.rank);
      else if (made.why === UNWRITTEN) say(`module ${def.name}: its default permissions could not be written, and are given at the next start`);
    }
  }
  settleStanding();
  // The modules have bound their kinds: the devices the world holds are found, and each def resumes its own.
  devices.begin();
  // The fields the save held, once the devices they stand for are known.
  fieldEngine.load(persistence && !loaded!.fresh ? (persistence.store.meta("fields") as string | null) : null, (id) => devices.byId.has(id));
  persistence?.sidecar("fields", fieldEngine.saved, FIELD_SAVE_EVERY);
  fieldEngine.layOrbs();
  // A save can catch a Vacuum shield between switching off and the water returning.
  if (persistence && !loaded!.fresh) {
    world.hf.dryTick = world.tick;
    stations.resume();
  }
  // The event book is a file beside the save, as the drop book is, checked against the kinds the modules defined. The
  // events that are live are the save's, written in the commit that writes their crates.
  const eventBook = new Store<EventBook>(mapEvents.bookKind(), opts.dbPath ? `${opts.dbPath}.events.json` : null, world.mapId, () => mapEvents.starterBook(), say);
  mapEvents.begin(persistence && !loaded!.fresh ? (persistence.store.meta("mapevent") as string | null) : null, eventBook);
  persistence?.sidecar("mapevent", mapEvents.saved);
  const mark = (part: number): System => ({ step: () => parts.mark(part) });
  /** Physics: its time is the lane's, kept in row `row` (server/lane.ts). */
  const physics = (s: System, row: number): System => ({ step: (tick) => { lane.enter(row); s.step!(tick); lane.leave(); } });
  // The tick. Each hook walks this list from the top, so a row's place here is its place in every hook it has: a new
  // system is a row where its work belongs. The simulation is the same on every run only while the order is.
  const systems: System[] = [
    { beforeStep: refreshInventories },
    creative,
    {
      step: () => {
        register.write();
        if (cluster && world.tick % TICK_RATE === 0) {
          try {
            tribeBook.poll();
            if (rosterFailing) say("the tribe roster can be read again");
            rosterFailing = false;
          } catch (err) {
            // Said once, not each second, until it reads again.
            if (!rosterFailing) say(`the tribe roster could not be read: ${err instanceof Error ? err.message : String(err)}`);
            rosterFailing = true;
          }
        }
        permissions.poll();
        settleStanding();
      },
    },
    { step: (tick) => points.step(tick) },
    { step: (tick) => shop.step(tick) },
    { step: (tick) => shopFeed.step(tick) },
    gaze,
    { step: followFocus },
    mark(PART.focus),
    { step: markSubmerged },
    { step: (tick) => void deadlines.run(tick) },
    { step: refreshInventories },
    mark(PART.deadlines),
    // Struggling, and the grace after a bola, once the buffs that came due have ended.
    entangle,
    { step: () => creatureTraits.step(creatures.awake, creatures.awakeCount) },
    basilosaurus(world, creatures, records, survival, items),
    healing,
    packs,
    gigaRage({ world, records, creatures, riding, combat, buffs, notice }),
    pheromones,
    new YutyrannusRoars({ world, game, rules, records, creatures, buffs, combat, visible: (c, e) => skySight.maySee(c, e) }),
    sentry,
    containers,
    death,
    supply,
    mark(PART.life),
    // Riders move with their mounts before combat aims at either.
    skating,
    urban,
    { step: () => hitches.latch() },
    { step: (tick) => airSupport.step(tick) },
    riding,
    { beforeStep: () => void (game.players.blocking.survivorsPass = !rules.on("SurvivorsBlock")) },
    carry,
    heavy,
    rest,
    emotes,
    experience,
    mark(PART.riders),
    // Combat resolves this tick's swings and shots now that every body has moved.
    combat,
    projectiles,
    vehicleWeapons,
    mounts,
    // A vehicle's gun and a mount fire after the tick's rounds were told: theirs are told now, not a tick late.
    { step: () => projectiles.flush() },
    // After this tick's shots and missiles, so the kinds hear of what they did in the same tick.
    mapEvents,
    // An ion strike lands with the tick's other blasts, before building, so what it breaks falls from this tick.
    { step: () => ion.step() },
    physics(loose, LANE_ROW.loose),
    physics({ step: () => heavy.settle() }, LANE_ROW.loose),
    physics(sportsBalls, LANE_ROW.sports),
    clouds,
    mark(PART.combat),
    led,
    flight,
    mark(PART.flight),
    courses,
    // After the courses, which say a trip arrived: his line for it goes out in its tick.
    ee,
    rescue,
    pitbull,
    creatures,
    balls,
    play,
    mark(PART.creatures),
    decide,
    ...(decideCopy ? [decideCopy] : []),
    mark(PART.decide),
    physics({ step: contacts }, LANE_ROW.contacts),
    mark(PART.contacts),
    impale,
    ...(spawner ? [spawner] : []),
    mark(PART.spawner),
    // Cast's director and stage; its bodies' walking is in creatures.
    castHost,
    // Cast's people fire here, and their rounds are told this tick too.
    { step: () => projectiles.flush() },
    mark(PART.cast),
    build,
    plans,
    cityCollapse,
    cityRegrow,
    // What dishes see of the sky, after the tick's pieces changed and before their devices hear of it.
    { step: () => openSky.step() },
    // After building, so what a module's devices hear of this tick's pieces runs in this tick.
    devices,
    { step: () => teleports.step() },
    fieldEngine,
    // After the tick's building and breaking, so a room opened this tick is seen into before its rows are sent.
    { step: () => baseRooms.step() },
    skyEye,
    mark(PART.build),
    taming,
    breeding,
    tameLimits,
    feces,
    overhead,
    { step: () => search.step() },
    physics(corpses, LANE_ROW.corpses),
    physics({ step: () => falls.step() }, LANE_ROW.falls),
    physics({ step: () => reactions.step() }, LANE_ROW.react),
    voice,
    mark(PART.world),
    { step: keepHouse },
    { step: tellModules },
    ...(cluster ? [cluster] : []),
    ...(chatRelay ? [{ step: () => void chatRelay.poll() }] : []),
    { step: announceBackup },
    modules,
    { step: () => bus.flush() },
    { step: refreshInventories },
    survivorLog,
    mark(PART.modules),
    { step: save },
    // Each session's feeds, just before its snapshot, and what follows the view it was sent.
    { replicate: (c) => motion.sync(c) },
    { replicate: (c) => syncOwn(own, c) },
    { replicate: (c) => game.syncGains(c) },
    ...(harvest ? [{ replicate: (c: Client) => harvest.sync(c) }] : []),
    { replicate: (c) => tactical.sync(c) },
    { replicate: (c) => sight.sync(c) },
    roadLights,
    { replicate: (c) => supply.sync(c) },
    { replicate: (c) => airSupport.sync(c) },
    { replicate: (c) => mapEvents.sync(c) },
    { replicate: (c) => fieldEngine.sync(c) },
    { replicate: (c) => mounts.sync(c) },
    { snapshot: (_, view) => wrecks.seen(view) },
    { snapshot: (c, view) => corpseReplication.sync(c, view) },
  ];
  // After the mating bits are masked, bodies in rooms a session does not see into are left out.
  const masked = game.replication.viewFor;
  game.replication.viewFor = (c, cur) => skySight.view(c, sight.view(c, masked ? masked(c, cur) : cur, world.tick), world.tick);
  const tick = walk(systems);
  game.onBeforeStep = tick.beforeStep;
  game.onStep = tick.step;
  game.replication.onReplicate = tick.replicate;
  game.replication.onSnapshot = tick.snapshot;
  const host: Host = {
    world,
    mapFile,
    records,
    game,
    creatures,
    impale,
    items,
    survival,
    death,
    containers,
    combat,
    buffs,
    rules,
    tribes,
    tribeDiscord,
    discordFeeds,
    tribeBook,
    fought,
    points,
    shop,
    shopFeed,
    shopStore,
    chat,
    voice,
    build,
    devices,
    screenSources,
    teleports,
    fieldEngine,
    mounts,
    plans,
    pins,
    courses,
    tameOrders,
    fixtures,
    motion,
    stations,
    tekPower,
    openSky,
    coverage,
    taming,
    sentry,
    pitbull,
    riding,
    urban,
    claims,
    cast: castHost,
    decide,
    decideCopy,
    vehicles,
    entangle,
    breeding,
    tactical,
    baseRooms,
    sight,
    skySight,
    skyEye,
    search,
    ion,
    corpses,
    relook,
    loot,
    holders,
    carry,
    heavy,
    guards,
    rest,
    emotes,
    feces,
    eggs,
    loose,
    sportsBalls,
    falls,
    reactions,
    knock: (e, wx = 0, wy = 0, wz = 0) => knockDown(e, wx, wy, wz),
    corpseMotion: corpseReplication,
    balls,
    play,
    overhead,
    gaze,
    hurt,
    spawner,
    carReturn,
    cityCollapse,
    cityRegrow,
    supply,
    airSupport,
    hitches,
    supplyBook,
    mapEvents,
    eventBook,
    loadoutBook,
    loadouts,
    creative,
    beds,
    cluster,
    people,
    settled,
    survivorIds: () => (persistence?.survivors ?? names).values(),
    survivorRecord: recordOf,
    survivorById: (id) => ids.find(id),
    online: (pid) => sessionOf(pid) !== null,
    setSetting(name, words) {
      const row = rowOf(name);
      if (!row) return `there is no setting called ${name}`;
      const fixed = fixedWhy(row);
      if (fixed !== "") return `${row.name} ${fixed}`;
      const was = { value: rules.valueOf(row), source: rules.sourceOf(row) };
      const no = rules.assign(row.name, words, "console");
      if (no !== "" || contentNow().reg !== null) return no;
      // A value the content cannot be made with is not taken.
      const fault = contentNow().fault;
      rules.put(row, was.value, was.source);
      return `${row.name} gives content that does not compile: ${fault}`;
    },
    pageSetting(name, words, by = PAGE_ACTOR) {
      const row = rowNamed(name);
      if (!row) return { why: `there is no setting called ${name}` };
      const fixed = fixedWhy(row);
      if (fixed !== "") return { why: `${row.name} ${fixed}` };
      const did = words === null ? kept.reset(row) : kept.set(row, words);
      if (did.why !== "") return { why: words === null ? did.why : `${row.name} ${did.why}` };
      // In the admin journal as the console's `setting` is, a list by its size and a secret not at all.
      const shown = words === null ? "(as before the page set it)" : row.secret ? "****" : words.includes("\n") ? `(${words.split("\n").length} lines)` : words;
      acts.write(by, `setting ${name} ${shown}`);
      return did;
    },
    kept,
    onStop: null,
    get stopLeft() {
      return stopAt < 0 ? -1 : Math.max(0, Math.ceil((stopAt - world.tick) / TICK_RATE));
    },
    stopIn(seconds) {
      if (!host.onStop) return "this server was not started in a way that can stop itself";
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > RESTART_MOST) return `a stop is from 0 to ${RESTART_MOST} seconds ahead`;
      const ticks = Math.max(1, Math.round(seconds * TICK_RATE));
      stopAt = world.tick + ticks;
      game.sendRestart(Math.max(1, Math.ceil(ticks / TICK_RATE)));
      tellAll(`The server restarts in ${seconds >= 60 ? `${Math.round(seconds / 60)} min` : `${Math.round(seconds)} s`} for an update. Stay on this page and you will be brought back.`);
      return "";
    },
    stopCancel() {
      if (stopAt < 0) return false;
      stopAt = -1;
      game.sendRestart(RESTART_OFF);
      tellAll("The server will not restart after all.");
      return true;
    },
    readLive,
    loadedUnder,
    projectiles,
    vehicleWeapons,
    clouds,
    progression, activity, survivorLog,
    harvest,
    deadlines,
    persistence,
    saveFolder: opts.dbPath ? dirname(resolve(opts.dbPath)) : null,
    acts,
    permissions,
    changePermissions,
    claimPassword,
    freshStanding: (c) => {
      permissions.lookNow();
      settleStanding();
      return permissions.readable && !c.closed;
    },
    clearPassword: (by, id) => changePermissions(by, { op: "clearSecret", id }),
    chooseTag,
    importPermissions,
    subjectOf,
    loaded,
    console: con,
    bus,
    modules,
    say,
    signin,
    discord,
    adminPassword,
    clusterPassword,
    lists,
    get passed() {
      return [...contentPassed, ...spawnsPassed];
    },
    dev: opts.dev ?? false,
    spawnCreature,
    discardCreature,
    spawnVehicle,
    refreshBody,
    flight,
    led,
    ee,
    tune,
    jobs,
    care,
    eeOrders,
    skating,
    exec: (line, client) => con.exec({ host, client: client ?? null }, line),
    idle: (spareMs = 0) => {
      discordFeeds.idle();
      webhooks.idle();
      persistence?.idle();
      castHost.idle(spareMs);
    },
    flushed: () => discordFlush,
    shutdown() {
      ee.prepareRestart();
      activity.checkpointAll();
      survivorLog.stop();
      // Told at once: there is no later tick to tell it in.
      bus.after(SERVER_STOP, { why: "stopped" });
      bus.flush();
      // It reads every webhook now, before the stores close, and sends what is queued.
      discordFlush = webhooks.flush(2000);
      impale.stop();
      register.write();
      permissionStore.close();
      signinStore.close();
      discordStore.close();
      people.close();
      castHost.log.close();
      if (!persistence) return shopStore.close();
      // A creature in someone's arms is saved standing where it is set down, not where the arms had it, and so is whoever
      // sits in a car or on a creature.
      carry.releaseAll();
      heavy.releaseAll();
      urban.standDownAll();
      riding.standDownAll();
      // Every body that can have moved is saved where it stands.
      for (let r = 0; r < world.history.rows; r++) {
        const pid = world.ents.pid[world.history.tracked(r)]!;
        if (pid !== 0) records.dirty.add(pid);
      }
      persistence.commit(true);
      shopStore.close();
      persistence.close();
      cluster?.stop();
    },
  };
  game.handle(CMD_TRIBE, (c, r) => tribePanelCommand(host, c, r));
  game.handle(CMD_VEHICLE, (c, r) => vehicles.command(c, r));
  game.handle(CMD_RADIO, (c, r) => radio.tune(c, r));
  game.handle(CMD_CLOCK, (c, r) => creative.turn(c, r));
  game.handle(CMD_UPGRADE, (c, r) => {
    const ref = r.varint(), from = r.varint(), to = r.varint();
    if (r.overflow || ref < 0 || !from || world.structs.chunks[ref >>> 16]?.kind[ref & 65535] !== from) return RESULT_INVALID;
    return build.upgradeAt(c, ref, to);
  });
  game.handle(CMD_ADMIN_GUN, (c, r, seq) => creative.gun(host, c, r, seq));
  game.handle(CMD_PLACE, (c, r, seq) => build.place(c, r, seq));
  game.handle(CMD_PLAN_PART, (c, r) => plans.part(c, r));
  game.handle(CMD_PLAN_COMMIT, (c, r, seq) => plans.commit(c, r, seq));
  game.handle(CMD_PLAN_CANCEL, (c, r) => plans.cancel(c, r));
  game.handle(CMD_STRUCT, (c, r) => build.act(c, r));
  game.handle(CMD_FEED, (c, r) => taming.feed(c, r));
  game.handle(CMD_SADDLE, (c, r) => taming.saddle(c, r));
  game.handle(CMD_COMPANION, (c, r) => {
    const action = r.u8();
    return r.overflow ? RESULT_INVALID : pitbull.whistle(c, action);
  });
  game.handle(CMD_ORDER, (c, r) => taming.order(c, r));
  game.handle(CMD_SENTRY, (c, r) => taming.watch(c, r));
  game.handle(CMD_OPEN, (c, r) => taming.open(c, r));
  game.handle(CMD_NAME, (c, r) => taming.rename(c, r));
  game.handle(CMD_CARRY, (c, r) => carry.command(c, r));
  game.handle(CMD_EMOTE, (c, r) => emotes.command(c, r));
  game.handle(CMD_TAKE, (c, r) => {
    const which = r.u32();
    if (r.overflow) return RESULT_INVALID;
    if (heavy.is(which)) return RESULT_HEAVY;
    const ball = sportsBalls.take(c, which);
    if (ball !== null) return ball;
    const took = loose.take(c, which);
    return took >= 0 ? took : eggs.take(c, which);
  });
  game.handle(CMD_THROW, (c) => sportsBalls.quick(c) ?? loose.command(c));
  game.handle(CMD_TRAVEL, (c, r) => {
    const to = r.u16();
    const at = r.u32();
    if (r.overflow || !cluster) return RESULT_INVALID;
    // A survivor travels from a terminal it stands at, as ARK's from an obelisk's.
    if (!cluster.atTerminal(c, at)) return RESULT_FAR;
    const why = cluster.whyNotLeave(c, to);
    if (why !== "") {
      game.sendText(c, TEXT_NOTICE, why);
      return RESULT_DENIED;
    }
    // The leaving half of the show plays first; the survivor goes as it ends, if it still may.
    teleports.leave(c, TRAVEL_SHOW_TICKS, () => (cluster.atTerminal(c, at) ? cluster.leave(c, to) : "you walked away from the terminal"));
    return RESULT_OK;
  });
  game.handle(CMD_CHAT, (c, r) => {
    const channel = r.bits(3);
    const words = r.string(MAX_CHAT_BYTES);
    if (r.overflow) return RESULT_INVALID;
    return chat.say(c, channel, words);
  });
  game.handle(CMD_TEXT, (c, r) => {
    const line = r.string(MAX_TEXT_BYTES);
    if (r.overflow) return RESULT_INVALID;
    if (world.tick < c.textReadyAt) return RESULT_BUSY;
    c.textReadyAt = world.tick + TEXT_INTERVAL;
    const out = con.exec({ host, client: c }, line);
    if (out) game.sendText(c, TEXT_CONSOLE, out);
    return RESULT_OK;
  });
  return host;
}
