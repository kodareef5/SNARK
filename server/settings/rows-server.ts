// The catalogue rows for GameUserSettings.ini and the command line. Names, defaults and meanings are ARK's, from its server
// configuration reference (planning/reference/round5-settings.md). Where the reference gives no default, the row's note says so.

import { DRAG_MOST, GRIP_MOST, ROLLING_MOST, STORAGE_SLOTS_MAX, TEK_VAULT_SLOTS_MAX } from "../../shared/content/tuning.ts";
import { GONE_RADIUS } from "../../shared/world/gone.ts";
import { FAR_RADIUS } from "../../shared/world/tactical.ts";
import { ASPHALT, GRAVEL, MUD, OFFROAD, PAVING, SAND } from "../../shared/world/vehicle-surface.ts";
import { Sheet, live, none, plan, type Row } from "./row.ts";
import { JET_ARMS, JET_SPECIES, JET_VEHICLE } from "../../content/vehicles/jet.ts";
import { BARYONYX_SPIN_COOLDOWN, BARYONYX_STUN_SECONDS } from "../../content/creatures/baryonyx.ts";
import { ANKYLO_ORE_WEIGHT, ANKYLO_ORE_YIELD, ANKYLO_ROCK_WEIGHT, ANKYLO_ROCK_YIELD } from "../../content/creatures/ankylo.ts";
import { TEK_ANKY_HEALTH, TEK_ANKY_SPEED, TEK_ANKY_WEIGHT, TEK_ANKY_YIELD } from "../../content/creatures/tek_anky.ts";
import { CASTOROIDES_WOOD_WEIGHT, CASTOROIDES_WOOD_YIELD } from "../../content/creatures/castoroides.ts";
import { ELEMENT_HOURS, TEK_FORGE } from "../../content/items/tek-power.ts";
import { UPLINK_HOURS } from "../../content/items/uplink.ts";
import { LAUNCHER } from "../../content/items/launcher.ts";
import { MAX_CONE } from "../../shared/sim/aim.ts";
import { FLIGHT_TICKS } from "../../shared/sim/projectiles.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { PLASMA } from "../../content/items/plasma.ts";
import { SKATE_ROWS } from "../../shared/sim/skate-params.ts";
import { BREACH_ROWS } from "../../shared/sim/breach-params.ts";
import { SUIT_ROWS } from "../../shared/sim/suit-params.ts";

export const SERVER_ROWS: Row[] = [];

const s = new Sheet(SERVER_ROWS, "server", "Rates and world");
s.f("XPMultiplier", 1, "Experience gained by survivors and tames. Higher is more. Each gain is also multiplied by its source's own multiplier.", live({ public: true, live: true }))
  .f("TamingSpeedMultiplier", 1, "What each piece of food is worth to a creature being tamed. Higher is faster.", live({ public: true, live: true }))
  .f("HarvestAmountMultiplier", 1, "What each harvesting blow yields. Higher is more.", live({ public: true, live: true }))
  .f("AnkylosaurusMetalWeightMultiplier", ANKYLO_ORE_WEIGHT, "The share of normal metal ore weight in an Ankylosaurus bag. Ingots keep their full weight.", live({ live: true, public: true, client: true, min: 0, max: 1, note: "Ours." }))
  .f("AnkylosaurusMetalHarvestMultiplier", ANKYLO_ORE_YIELD, "Metal ore the Ankylosaurus club gathers on top of server harvest rates. Other drops and rock health stay the same.", live({ live: true, public: true, client: true, min: 0, max: 1000, note: "Ours." }))
  .f("AnkylosaurusRockHarvestMultiplier", ANKYLO_ROCK_YIELD, "Yield of stone, flint, obsidian, crystal and oil from an Anky club after server harvest rates.", live({ live: true, public: true, client: true, min: 0, max: 1000, note: "Ours." }))
  .f("AnkylosaurusRockWeightMultiplier", ANKYLO_ROCK_WEIGHT, "Share of normal weight for stone, flint, obsidian, crystal and oil in an Anky bag.", live({ live: true, public: true, client: true, min: 0, max: 1, note: "Ours." }))
  .b("AnkylosaurusOneHitRocks", true, "Both Anky clubs gather the whole remaining rock in one hit. Disable to use melee and creature harvest damage.", live({ live: true, public: true, note: "Ours." }))
  .f("TekAnkyHarvestMultiplier", TEK_ANKY_YIELD, "Tek Anky yield relative to the regular Anky for all mined resources. The combined multiplier caps at 1000.", live({ live: true, public: true, client: true, min: 0, max: 1000, note: "Ours." }))
  .f("TekAnkyWeightMultiplier", TEK_ANKY_WEIGHT, "Weight of mined resources in a Tek Anky bag relative to a regular Anky bag.", live({ live: true, public: true, client: true, min: 0, max: 1, note: "Ours." }))
  .f("TekAnkySpeedMultiplier", TEK_ANKY_SPEED, "Tek Anky walk and sprint speeds relative to the regular Anky.", live({ live: true, public: true, client: true, min: .05, max: 10, note: "Ours." }))
  .f("TekAnkyHealth", TEK_ANKY_HEALTH, "Base health of a Tek Anky before levels and taming bonuses.", live({ live: true, public: true, client: true, min: 1, max: 1000000, note: "Ours." }))
  .f("CastoroidesWoodWeightMultiplier", CASTOROIDES_WOOD_WEIGHT, "The share of normal wood weight in a Castoroides bag. Use 0 for weightless wood, 0.5 for half weight or 1 for full weight.", live({ live: true, public: true, client: true, min: 0, max: 1, note: "Ours." }))
  .f("CastoroidesWoodHarvestMultiplier", CASTOROIDES_WOOD_YIELD, "Wood a Castoroides gathers per tree, on top of the server's harvest rates. Use 1 for ordinary yield. Thatch and tree health stay the same.", live({ live: true, public: true, client: true, min: 0, max: 1000, note: "Ours." }))
  .f("BaryonyxSpinCooldown", BARYONYX_SPIN_COOLDOWN, "Seconds between Baryonyx tailspins.", live({ live: true, public: true, client: true, min: 1, max: 34, note: "Ours." }))
  .f("BaryonyxStunSeconds", BARYONYX_STUN_SECONDS, "Seconds a tailspin stuns a swimmer. Use 0 for damage alone.", live({ live: true, public: true, min: 0, max: 30, note: "Ours." }))
  .f("BaryonyxFishHealingMultiplier", 1, "Health a Baryonyx recovers from killing fish and eating fish meat. Use 0 to disable both.", live({ live: true, public: true, min: 0, max: 100, note: "Ours." }))
  .f("HarvestHealthMultiplier", 1, "Health of trees, rocks, bushes and bodies. Higher takes more blows and gives more in all.", live({ live: true, public: true, min: 0.01 }))
  .f("ResourcesRespawnPeriodMultiplier", 1, "Time before a harvested node grows back. Lower is sooner.", live({ live: true, public: true, retime: "period", min: 0.001 }))
  .f("ItemStackSizeMultiplier", 1, "Stack sizes. What stacks to 1 is left alone.", live({ live: true, public: true, client: true, min: 0.01 }))
  .f("DayCycleSpeedScale", 1, "Speed of the game clock through the whole day. Higher is faster; about 0.035 is a day as long as a real one.", live({ live: true, public: true, client: true, retime: "clock", min: 0.01, max: 1000 }))
  .f("DayTimeSpeedScale", 1, "Speed of the clock by day. Higher is a shorter day.", live({ live: true, public: true, client: true, retime: "clock", min: 0.01, max: 1000 }))
  .f("NightTimeSpeedScale", 1, "Speed of the clock by night. Higher is a shorter night.", live({ live: true, public: true, client: true, retime: "clock", min: 0.01, max: 1000 }))
  .f("DifficultyOffset", 1, "Difficulty is offset x (map difficulty - 0.5) + 0.5. Wild creatures are levelled in 30 steps of the difficulty. Ignored when OverrideOfficialDifficulty is set.", live({ live: true, public: true, max: 100, note: "One host gives the default as 0.2." }))
  .f("OverrideOfficialDifficulty", 0, "The difficulty itself, when above 0: 5.0 gives wild creatures up to level 150.", live({ live: true, public: true, max: 100, note: "A patch note says the most is 5; hosts recommend up to 6. Not verified." }))
  .f("DinoCountMultiplier", 1, "How many wild creatures each spawn region keeps. Higher is more.", live({ live: true, public: true, note: "Each region holds its number times this, rounded. A region already over it is not thinned." }))
  .f("ServerAutoForceRespawnWildDinosInterval", 0, "At a start, every wild creature is replaced if this many seconds have passed since a start last did so. 0 is never.", live({ note: "Seconds of the wall clock, as official servers use it for weekly respawns. The reference does not say what it counts from; here, from the last start that replaced them, or the first start that kept the count." }))
  .b("RandomSupplyCratePoints", false, "Supply drops land on open ground drawn at random, and not at the drop book's sites.", live({ live: true }))
  .t("OrbScene", "auto", "What an orb's screen shows. auto runs its programme, a scene every four minutes; watcher, moon, core, storm or tide holds that scene.", live({ live: true, client: true }))
  .f("OrbBrightness", 1, "How bright an orb's screen and the light it casts are. 0 turns it off.", live({ live: true, client: true, min: 0, max: 4 }))
  .b("DisableWeatherFog", false, "No fog.", plan("weather"))
  .t("ExtinctionEventTimeInterval", "", "Seconds between wipes of the whole world.", none("expansion"))
  .t("WorldBossKingKaijuSpawnTime", "19:00:00", "When a world boss appears, by the wall clock.", none("expansion", { game: "A" }));

s.under("Damage")
  .f("PlayerDamageMultiplier", 1, "Damage survivors deal. Higher is more.", live({ live: true }))
  .f("PlayerResistanceMultiplier", 1, "Damage survivors take. Higher takes more: 0.5 halves it.", live({ live: true }))
  .f("DinoDamageMultiplier", 1, "Damage wild creatures deal. Higher is more.", live({ live: true }))
  .f("DinoResistanceMultiplier", 1, "Damage wild creatures take. Higher takes more.", live({ live: true }))
  .f("TamedDinoDamageMultiplier", 1, "Damage tamed creatures deal. Higher is more.", live({ live: true }))
  .f("TamedDinoResistanceMultiplier", 1, "Damage tamed creatures take. Higher takes more.", live({ live: true }))
  .f("StructureResistanceMultiplier", 1, "Damage things built take. Higher takes more.", live({ live: true }))
  .f("StructureDamageMultiplier", 1, "Damage dealt by things built, such as turrets. Higher is more.", live({ live: true }))
  .b("ShowFloatingDamageText", false, "The damage of a hit is shown as a number where it landed.", live({ live: true, client: true }))
  .b("AllowHitMarkers", true, "A mark is shown at the crosshair when a hit lands.", live({ live: true, client: true }))
  .b("AllowMultipleAttachedC4", false, "More than one charge may be stuck to a creature.", plan("defences"))
  .f("CosmoWeaponAmmoReloadAmount", 1, "Ammunition one of the expansions' creatures gains at a reload.", none("expansion", { game: "A" }))
  .f("MaxCosmoWeaponAmmo", -1, "The most of that ammunition; -1 scales with level.", none("expansion", { game: "A", min: -1 }))
  .b("IgnorePVPMountedWeaponryRestrictions", false, "Some mounts may use their weapons in PvP.", none("expansion", { game: "A" }));

s.under("Vitals")
  .f("PlayerCharacterFoodDrainMultiplier", 1, "How fast survivors hunger. Higher is faster.", live({ live: true, public: true, retime: "rate" }))
  .f("PlayerCharacterWaterDrainMultiplier", 1, "How fast survivors thirst. Higher is faster.", live({ live: true, public: true, retime: "rate" }))
  .f("PlayerCharacterStaminaDrainMultiplier", 1, "How fast survivors tire. Higher is faster.", live({ live: true, public: true, client: true, max: 1000 }))
  .f("PlayerCharacterHealthRecoveryMultiplier", 1, "How fast survivors mend. Higher is faster.", live({ live: true, retime: "rate" }))
  .f("DinoCharacterFoodDrainMultiplier", 1, "How fast creatures hunger, wild and tamed. Higher is faster, and one being tamed eats sooner.", live({ live: true, public: true, retime: "rate" }))
  .f("DinoCharacterStaminaDrainMultiplier", 1, "How fast creatures tire. Higher is faster.", live({ live: true, client: true, max: 1000 }))
  .f("DinoCharacterHealthRecoveryMultiplier", 1, "How fast creatures mend. Higher is faster.", live({ live: true, retime: "rate" }))
  .f("DaeodonHealingRadius", 25, "Metres a Daeodon can heal around itself. Each pulse helps up to 30 injured allies.", live({ live: true, public: true, min: 1, max: 100, note: "Ours." }))
  .f("DaeodonHealingPercent", .5, "Percent of each ally's maximum health restored per second. Set to 0 to disable healing.", live({ live: true, public: true, max: 100, note: "Ours." }))
  .f("DaeodonHealingMin", 20, "Minimum health restored per second before the cap. Survivors get half this minimum.", live({ live: true, public: true, max: 100000, note: "Ours." }))
  .f("DaeodonHealingCap", 400, "Maximum health restored per ally per second. Survivors get three quarters of this limit and the healer gets one quarter.", live({ live: true, public: true, max: 100000, note: "Ours." }))
  .f("DaeodonHealingStartFood", 100, "Extra food spent on the first successful healing pulse.", live({ live: true, public: true, note: "Ours." }))
  .f("DaeodonHealingFoodPerSecond", 40, "Food spent each second a Daeodon heals, before the cost per health point.", live({ live: true, public: true, note: "Ours." }))
  .f("DaeodonHealingFoodPerHP", 1, "Extra food spent for each point of health a Daeodon restores.", live({ live: true, public: true, note: "Ours." }))
  .f("DaeodonStimberryFoodCost", 25, "Food spent when a tamed Daeodon is fed a Stimberry to produce medium feces.", live({ live: true, public: true, min: 1, note: "Ours." }))
  .f("DaeodonStimberryCooldown", 5, "Seconds a Daeodon waits between Stimberries.", live({ live: true, public: true, min: 1, max: 3600, note: "Ours." }))
  .f("YutyrannusRoarRadius", 25, "Roars reach up to 30 creatures within this many metres in sight.", live({ live: true, public: true, min: 1, max: 100, note: "Ours." }))
  .f("YutyrannusRoarCooldown", 4, "Seconds between roars, shared by fear and courage.", live({ live: true, public: true, min: 1.5, max: 300, note: "Ours." }))
  .f("YutyrannusRoarStamina", 40, "Stamina a ridden Yutyrannus spends per roar.", live({ live: true, public: true, max: 65535, note: "Ours." }))
  .f("YutyrannusCourageSeconds", 20, "Seconds allied creatures deal 25% more damage, take 20% less and resist fear. Zero disables courage.", live({ live: true, public: true, max: 300, note: "Ours." }))
  .f("YutyrannusFearSeconds", 6, "Seconds frightened creatures deal 30% less damage and take 50% more. Unridden creatures flee. Zero disables fear.", live({ live: true, public: true, max: 300, note: "Ours." }))
  .f("YutyrannusFearMaxDrag", 400, "Largest drag weight a fear roar affects. Apex creatures always resist.", live({ live: true, public: true, max: 10000, note: "Ours." }))
  .f("YutyrannusFearImmunity", 12, "Extra seconds before a creature can be frightened again once fear wears off.", live({ live: true, public: true, max: 3600, note: "Ours." }))
  .f("ParasaurSentryRadius", 30, "Metres a Parasaur on watch senses enemies around itself. A Tek Parasaur senses half as far again. Set to 0 to disable the watch.", live({ live: true, public: true, max: 200, note: "Ours. ARK publishes none." }))
  .f("ParasaurSentryFoodMultiplier", 10, "How much faster a Parasaur hungers while on watch.", live({ live: true, public: true, min: 1, max: 100, retime: "rate", note: "Ours. ARK says only that it eats much faster." }))
  .f("ParasaurSentryNoticeSeconds", 30, "Seconds before one watching Parasaur can warn its online tribe again.", live({ live: true, public: true, min: 1, max: 3600, note: "Ours." }))
  .f("ParasaurSentryLogSeconds", 300, "Seconds before one watching Parasaur can write to the tribe log again. The tribe log takes one alarm line every 30 seconds at most.", live({ live: true, public: true, min: 30, max: 86400, note: "Ours." }))
  .f("OxygenSwimSpeedStatMultiplier", 1, "Swimming speed gained by each level of oxygen. Higher is more.", live({ live: true }))
  .f("RaidDinoCharacterFoodDrainMultiplier", 1, "How fast raid creatures hunger.", plan("dinoHarvest"))
  .b("AllowFlyingStaminaRecovery", false, "Stamina comes back while standing on a flyer.", plan("flyers"))
  .b("PreventDiseases", false, "Nobody catches a disease.", plan("weather"))
  .b("NonPermanentDiseases", false, "A disease is gone when its bearer returns to life.", plan("weather"))
  .b("ForceGachaUnhappyInCaves", true, "One of the expansions' creatures is unhappy in caves.", none("expansion", { game: "A" }));

s.under("Harvesting")
  .b("ClampResourceHarvestDamage", false, "A creature's harvesting blow counts for no more than the health the node has left.", plan("dinoHarvest"))
  .b("UseOptimizedHarvestingHealth", false, "A cheaper way of harvesting at high amounts, with fewer rare things.", none("unreal"))
  .f("StructurePreventResourceRadiusMultiplier", 1, "How far from a foundation or pillar nodes will not grow back. Higher is further.", live({ live: true }));

s.under("Creatures")
  .i("MaxTamedDinos", 5000, "Tamed creatures the whole server may hold.", live({ live: true }))
  .i("MaxPersonalTamedDinos", 500, "Tamed creatures one tribe may hold. Official PvE servers use 500 and official PvP servers use 300. Zero lifts the tribe limit.", live({ live: true }))
  .b("AllowAnyoneBabyImprintCuddle", false, "Anyone of the tribe may care for a baby, not only whoever it is imprinted on.", live({ live: true }))
  .b("DisableImprintDinoBuff", false, "No bonus for riding a creature one is imprinted on.", live({ live: true }))
  .b("PreventMateBoost", false, "No boost for standing near a mate.", plan("tameBonus"))
  .b("AllowRaidDinoFeeding", false, "Raid creatures may be fed, and so kept.", plan("dinoHarvest"))
  .b("AllowFlyerCarryPvE", false, "Flyers may carry wild creatures in PvE.", plan("flyers"))
  .b("bForceCanRideFliers", false, "Flyers may be ridden on maps that forbid them.", plan("flyers", { note: "No default given." }))
  .i("PersonalTamedDinosSaddleStructureCost", 0, "Extra places a tame carrying a built platform uses against tame limits.", live({ live: true }))
  .i("MaxTamedDinos_SoftTameLimit", 5000, "The server marks the newest tames above this limit and warns their owners.", live({ live: true, game: "A" }))
  .i("MaxTamedDinos_SoftTameLimit_CountdownForDeletionDuration", 604800, "Seconds a tame may stay marked before the server can remove it.", live({ live: true, game: "A" }))
  .b("DestroyTamesOverTheSoftTameLimit", false, "Remove marked tames once their countdown ends.", live({ live: true, game: "A" }))
  .f("ArmadoggoDeathCooldown", 3600, "Seconds a bonded pit bull rests after defeat.", live({ live: true, min: 0, game: "A" }))
  .f("YoungIceFoxDeathCooldown", 3600, "Seconds before one of the expansions' creatures returns.", none("expansion", { game: "A" }))
  .offs(["AllowCryoFridgeOnSaddle", "DisableCryopodEnemyCheck", "DisableCryopodFridgeRequirement"], "Cryopods.", none("expansion", { game: "A" }))
  .b("EnableCryoSicknessPVE", false, "On PvE, a tame loosed from a soul ball while its survivor is ball chilled is knocked out and takes ten times the harm, as it always is on PvP.", live({ live: true }))
  .f("SoulBallChillSeconds", 300, "Seconds a survivor is ball chilled after loosing a body from a soul ball: a tame loosed meanwhile comes out sick, and a vehicle waits for it to pass. 0 turns the chill off.", live({ live: true, min: 0, note: "Ours: ARK's is five minutes and fixed." }))
  .b("SoulBallPlay", true, "A survivor may throw a full soul ball to play as the tame in it, where its species allows, while the survivor stands where it threw.", live({ live: true }))
  .b("EnableCryopodNerf", false, "A tame loosed from a soul ball deals less and takes more for a while.", plan("polish"))
  .i("CryopodNerfDuration", 0, "Seconds that lasts.", plan("polish"))
  .f("CryopodNerfDamageMult", 0.01, "What it then deals.", plan("polish"))
  .f("CryopodNerfIncomingDamageMultPercent", 0, "What more it then takes.", plan("polish"))
  .offs(["FreezeReaperPregnancy"], "One of the expansions' creatures.", none("expansion"))
  .f("CryoHospitalHoursToRegenHP", 1, "Cryo hospital.", none("expansion", { game: "A" }))
  .f("CryoHospitalHoursToRegenFood", 24, "Cryo hospital.", none("expansion", { game: "A" }))
  .f("CryoHospitalHoursToDrainTorpor", 1, "Cryo hospital.", none("expansion", { game: "A" }))
  .f("CryoHospitalMatingCooldownReduction", 2, "Cryo hospital.", none("expansion", { game: "A" }));

s.under("Decay")
  .b("DisableStructureDecayPvE", false, "Nothing built decays.", live({ live: true }))
  .f("PvEStructureDecayPeriodMultiplier", 1, "Time before something built that its tribe has not come near decays. Higher is longer.", live({ live: true, note: "Applies in PvP too when decay is on there, despite the name." }))
  .b("PvPStructureDecay", false, "Things built decay on a PvP server too.", live({ live: true }))
  .f("AutoDestroyOldStructuresMultiplier", 0, "What has decayed is taken down by the server after this many decay periods. 0 leaves it standing for anyone to demolish. Needs -AutoDestroyStructures.", live({ live: true }))
  .b("FastDecayUnsnappedCoreStructures", false, "A foundation or pillar joined to nothing decays in FastDecayInterval.", live({ live: true }))
  .b("OnlyAutoDestroyCoreStructures", false, "Only core pieces are taken down by the server.", plan("decay"))
  .b("OnlyDecayUnsnappedCoreStructures", false, "Only core pieces joined to nothing decay.", plan("decay"))
  .b("ClampItemSpoilingTimes", false, "Spoil times are held to the most each thing may have.", plan("polish"))
  .b("DisableDinoDecayPvE", false, "Tamed creatures are never left unclaimed by neglect.", plan("decay"))
  .f("PvEDinoDecayPeriodMultiplier", 1, "Time before a neglected tame may be claimed by another. Higher is longer.", plan("decay"))
  .b("AutoDestroyDecayedDinos", false, "Tames that could be claimed are removed at a restart.", plan("decay"))
  .b("PvPDinoDecay", false, "Tames are neglected into the open on a PvP server too.", plan("decay"))
  .b("DestroyUnconnectedWaterPipes", false, "Pipes joined to nothing are removed after two days.", plan("farming", { game: "E" }))
  .b("DisableBurrowDecayTimers", false, "One of the expansions' burrows does not decay.", none("expansion", { game: "A" }));

s.under("Structures")
  .b("AlwaysAllowStructurePickup", false, "A piece may be taken back into the hands at any time while it is whole.", live({ live: true }))
  .f("StructurePickupTimeAfterPlacement", 30, "Seconds after it is set down that a piece may be taken back.", live({ live: true }))
  .b("ForceAllStructureLocking", false, "Everything that can be locked is locked when it is built.", live({ live: true }))
  .b("PreventOutOfTribePinCodeUse", false, "A PIN opens nothing for those outside the tribe.", live({ live: true }))
  .f("StructurePickupHoldDuration", 0.5, "Seconds the key is held to take a piece back.", plan("polish"))
  .i("TheMaxStructuresInRange", 10500, "Up to 10,500 pieces by default across all tribes within about 96 m. The count covers 16 m squares whose middles lie within 96 m of the new piece's square. 0 turns this limit off.", live({ live: true, note: "ARK's distance is fixed and unpublished." }))
  .i("MaxPlansPerTribe", 4, "Plans a tribe may have standing at once: templates set down with the template hammer and not yet built.", live({ live: true, max: 64, note: "Ours. ARK's Template Hammer has no such limit that its pages give." }))
  .i("MaxPlanPieces", 2000, "The most pieces one plan may have.", live({ live: true, max: 2000, note: "Ours. A template holds 2,000 at most, as ARK's does." }))
  .i("MaxPlansPerChunk", 8, "Plans that may stand in one 64 m square of the map, whoever set them down.", live({ live: true, max: 255, note: "Ours." }))
  .f("PlanPasteCooldown", 10, "Seconds a tribe waits between setting down two plans.", live({ live: true, note: "Ours." }))
  .f("PlanExpiryHours", 24, "Hours a plan stands after the last piece of it was built. 0 is for good.", live({ live: true, note: "Ours. Real hours, while the server runs." }))
  .b("IgnoreLimitMaxStructuresInRangeTypeFlag", false, "No separate limit on decorations.", plan("limits"))
  .i("MaxPlatformSaddleStructureLimit", 75, "Frames that carriers may hold on the whole map. Zero bars new platforms.", live({ live: true }))
  .i("GrayzerMaxStructures", 512, "Base piece limit for one Grayzer, including its foundations. The platform multiplier still applies.", live({ live: true, min: 10, max: 4096 }))
  .i("GrayzerMaxFloors", 10, "Three-metre storeys above a Grayzer deck when platform multi-floor construction is enabled.", live({ live: true, min: 1, max: 16 }))
  .i("GrayzerDeckWidth", 12, "Width in metres allowed for a Grayzer base including overhangs.", live({ live: true, min: 6, max: 18 }))
  .b("GrayzerDriveway", true, "Allow parked Grayzers to extend their loading ramp. Retraction remains available.", live({ live: true }))
  .b("GrayzerHeadSupport", true, "Allow a pillar to bear on the crown of the locked Grayzer mast.", live({ live: true }))
  .f("PerPlatformMaxStructuresMultiplier", 1, "How many pieces each carrier can hold, as a share of its usual count. A fraction of a piece rounds down.", live({ live: true }))
  .f("PlatformSaddleBuildAreaBoundsMultiplier", 1, "How far a piece's middle may be from its carrier, as a share of its usual reach.", live({ live: true }))
  .b("OverrideStructurePlatformPrevention", false, "Turrets and spike walls may be built on platforms.", live({ live: true }))
  .i("MaxGateFrameOnSaddles", 0, "Gateways one platform may carry. Zero bars gateways.", live({ live: true }))
  .b("AllowCaveBuildingPvE", false, "Building in caves in PvE.", plan("limits"))
  .b("AllowCaveBuildingPvP", true, "Building in caves in PvP.", plan("limits"))
  .b("EnableExtraStructurePreventionVolumes", false, "No building where resources are rich.", plan("limits"))
  .i("MaxStructuresInSmallRadius", 40, "By default you can build up to 40 pieces within 2.25 m of the new piece. It counts each built piece owned by your tribe or by nobody, even on the same base. RadiusStructuresInSmallRadius sets the distance. 0 turns this limit off.", live({ live: true, note: "Official servers use 40." }))
  .f("RadiusStructuresInSmallRadius", 225, "The small-radius limit measures between the middles of pieces in any direction. It rounds to the nearest centimetre. The default of 225 cm gives 2.25 m. 0 turns this limit off.", live({ live: true, note: "Official servers use 225." }))
  .i("MaxStructuresToProcess", 0, "Structures looked at in one tick. 0 is all.", none("unreal"))
  .b("PvEAllowStructuresAtSupplyDrops", false, "On a PvE server, building within 30 m of a place the drop book lands drops at.", live({ live: true }))
  .b("AllowCrateSpawnsOnTopOfStructures", false, "Supply drops may land on what a tribe built, and near it: a floor there counts as ground, and the drop book's distance from a base is not asked.", live({ live: true }))
  .b("AllowIntegratedSPlusStructures", true, "Pieces that came from a mod.", none("expansion"))
  .i("MaxTrainCars", 8, "Carts in a train.", none("expansion", { game: "A" }))
  .b("LimitBunkersPerTribe", true, "Tek bunkers.", none("expansion", { game: "A" }))
  .i("LimitBunkersPerTribeNum", 3, "Tek bunkers.", none("expansion", { game: "A" }))
  .b("AllowBunkersInPreventionZones", false, "Tek bunkers.", none("expansion", { game: "A" }))
  .b("AllowRidingDinosInsideBunkers", true, "Tek bunkers.", none("expansion", { game: "A" }))
  .b("AllowBunkerModulesAboveGround", false, "Tek bunkers.", none("expansion", { game: "A" }))
  .b("AllowDinoAIInsideBunkers", true, "Tek bunkers.", none("expansion", { game: "A" }))
  .b("AllowBunkerModulesInPreventionZones", false, "Tek bunkers.", none("expansion", { game: "A" }))
  .f("MinDistanceBetweenBunkers", 3000, "Tek bunkers.", none("expansion", { game: "A" }))
  .f("EnemyAccessBunkerHPThreshold", 0.25, "Tek bunkers.", none("expansion", { game: "A" }))
  .f("BunkerUnderHPThresholdDmgMultiplier", 0.05, "Tek bunkers.", none("expansion", { game: "A" }))
  .f("BloodforgeReinforceExtraDurability", 0.3, "The Bloodforge.", none("expansion", { game: "A" }))
  .f("BloodforgeReinforceResourceCostMultiplier", 3, "The Bloodforge.", none("expansion", { game: "A", note: "Name as the reference abbreviates it." }))
  .f("BloodforgeReinforceSpeedMultiplier", 0.1, "The Bloodforge.", none("expansion", { game: "A", note: "Name as the reference abbreviates it." }))
  .i("MaxActiveOutposts", 0, "Outposts.", none("expansion", { game: "A" }))
  .i("MaxActiveResourceCaches", 0, "Outposts.", none("expansion", { game: "A" }))
  .i("MaxActiveCityOutposts", 0, "Outposts.", none("expansion", { game: "A" }))
  .f("OutpostSigilRewardMultiplier", 1, "Outposts.", none("expansion", { game: "A" }));

s.under("PvP and PvE")
  .b("serverPVE", false, "Survivors, their tames and what they build cannot be harmed by other tribes. What is built decays when its tribe stays away.", live({ public: true, live: true, client: true }))
  .b("Knockdowns", true, "A hard blow from a car or a car's door knocks a survivor off their feet for a moment: thrown, with no hold on where they go. Off, they are thrown as far but keep their footing.", live({ live: true, note: "Ours. ARK has no key." }))
  .b("Staggers", true, "A hard blow from a car, a weapon, a creature or a blast staggers a survivor: shoved a little, with little hold on where they go for a moment, and every player sees them reel. Off, blows only hurt.", live({ live: true, note: "Ours. ARK has no key." }))
  .f("StaggerSpeed", 2.5, "The change of speed, in metres a second, that staggers a survivor. Gunfire alone stays below it.", live({ live: true, min: 0.5, max: 20, note: "Ours. ARK has no key." }))
  .f("KnockdownSpeed", 6, "The change of speed, in metres a second, that knocks a survivor off their feet (with Knockdowns on). A second stagger while still reeling knocks them down too.", live({ live: true, min: 1, max: 40, note: "Ours. ARK has no key." }))
  .b("SurvivorsBlock", true, "Survivors cannot walk through one another, as they cannot through creatures. Members of one tribe always pass through each other. Off, survivors of different tribes pass through one another too.", live({ public: true, live: true, client: true, note: "Ours. ARK has no key." }))
  .b("AllowThirdPersonPlayer", true, "The body may be looked at from outside: over the shoulder (V) and in the orbit camera (K).", live({ live: true, client: true }))
  .b("ServerCrosshair", true, "A crosshair is shown.", live({ live: true, client: true }))
  .b("ShowMapPlayerLocation", true, "The map shows where its reader is.", live({ live: true, client: true }))
  .b("ServerHardcore", false, "A survivor who dies begins again at level 1.", plan("offline"))
  .b("PreventOfflinePvP", false, "What an offline tribe owns cannot be harmed.", plan("offline"))
  .f("PreventOfflinePvPInterval", 0, "Seconds after the last of a tribe leaves before that begins.", plan("offline"))
  .b("ServerForceNoHUD", false, "Nothing is shown over creatures that are not one's tribe's.", plan("polish"))
  .b("PreventSpawnAnimations", false, "No waking up when returning to life.", plan("polish"))
  .offs(["EnablePvPGamma", "DisablePvEGamma"], "Whether clients may change their gamma.", none("unreal"))
  .b("AllowTekSuitPowersInGenesis", false, "Tek suits.", none("expansion"))
  .b("UseAstraeosTraversalBuff", true, "Travel on one of ARK's maps.", none("expansion", { game: "A" }))
  .b("UseFjordurTraversalBuff", false, "Travel on one of ARK's maps.", none("expansion"))
  .b("EnableMeshBitingProtection", true, "A guard against biting through the world's mesh.", none("anticheat"));

s.under("Tribes")
  .b("PreventTribeAlliances", false, "Tribe owners cannot offer or accept alliances on this world.", live({ live: true }))
  .f("TribeNameChangeCooldown", 15, "Minutes between changes of a tribe's name.", plan("tribes"))
  .b("TribeLogDestroyedEnemyStructures", false, "A tribe's log says what of its enemies' it destroyed.", plan("tribes"))
  .b("AllowHideDamageSourceFromLogs", true, "A log may leave out what did the damage.", plan("tribes"))
  .b("TribeMergeAllowed", true, "Tribes may merge.", plan("tribes"))
  .f("TribeMergeCooldown", 0, "Seconds between merges.", plan("tribes"));

s.under("Transfers")
  .b("PreventUploadSurvivors", false, "No survivor may leave this server for another of its cluster.", live({ live: true }))
  .b("PreventDownloadSurvivors", false, "No survivor may come to this server from another of its cluster.", live({ live: true }))
  .b("PreventUploadItems", false, "Nothing may leave this server: a survivor carrying anything may not travel.", live({ live: true, note: "Uploading things on their own waits for terminals; what a survivor carries is refused now, as ARK refuses it." }))
  .b("PreventDownloadItems", false, "Nothing may come to this server: a survivor carrying anything may not come.", live({ live: true, note: "Downloading things on their own waits for terminals; a survivor carrying anything is refused now, as ARK refuses it." }))
  .b("noTributeDownloads", false, "Nothing may come to this server from another: no survivor, creature or thing.", live({ live: true }))
  .b("PreventUploadDinos", false, "No creature may leave this server: a survivor carrying a full soul ball may not travel.", live({ live: true, note: "Uploading creatures on their own waits for terminals; a full soul ball is refused now, tame or vehicle." }))
  .b("PreventDownloadDinos", false, "No creature may come to this server: a survivor carrying a full soul ball may not come.", live({ live: true, note: "Downloading creatures on their own waits for terminals; a full soul ball is refused now, tame or vehicle." }))
  .b("CrossARKAllowForeignDinoDownloads", false, "Creatures native to another of ARK's maps may come.", plan("transfers"))
  .f("MinimumDinoReuploadInterval", 0, "Seconds before a creature may be carried off again.", plan("transfers"))
  .i("TributeCharacterExpirationSeconds", 0, "Seconds an uploaded survivor is kept. 0 is for ever.", plan("transfers"))
  .i("TributeDinoExpirationSeconds", 86400, "Seconds an uploaded creature is kept.", plan("transfers"))
  .i("TributeItemExpirationSeconds", 86400, "Seconds an uploaded thing is kept.", plan("transfers"))
  .i("MaxTributeDinos", 20, "Creatures that may be uploaded.", plan("transfers"))
  .i("MaxTributeItems", 50, "Things that may be uploaded.", plan("transfers"))
  .i("MaxTributeCharacters", 10, "Survivors that may be uploaded.", plan("transfers"));

s.under("Chat")
  .b("globalVoiceChat", false, "A voice is heard by everyone, wherever they are.", live({ live: true }))
  .b("ProximityChat", false, "What is written reaches only those near.", live({ live: true, client: true }))
  .b("ClusterChat", false, "Global chat is shown on every map of the cluster.", live({ live: true }))
  .t("ClusterName", "", "The world's name on the start page: a cluster's maps show as one world by this name.", live({ live: true, note: "Empty is the cluster id. Give every map of the cluster the same name. A map alone is shown by its SessionName." }))
  .b("AlwaysNotifyPlayerLeft", false, "Everyone is told when someone leaves.", plan("polish"))
  .b("DontAlwaysNotifyPlayerJoined", false, "Nobody is told when someone joins.", plan("polish"))
  .t("BadWordListURL", "", "A list of words not to be written.", plan("ops"))
  .t("BadWordWhiteListURL", "", "Words allowed in spite of that list.", plan("ops"))
  .offs(["bFilterCharacterNames", "bFilterChat", "bFilterTribeNames", "LogChatMessages"], "Filtering and keeping what is written.", plan("ops"))
  .i("ChatLogFileSplitIntervalSeconds", 86400, "Seconds between chat log files.", plan("ops"))
  .i("ChatLogFlushIntervalSeconds", 86400, "Seconds between writes of the chat log.", plan("ops"))
  .i("ChatLogMaxAgeInDays", 5, "Days a chat log is kept.", plan("ops"));

s.under("Admin and session")
  .t("ServerPassword", "", "Asked of everyone who joins.", live({ live: true, secret: true, note: "A browser gives it in the address it opens: `?password=...`." }))
  .t("ServerAdminPassword", "", "Asked of whoever would use cheats, and of a browser that opens the admin pages.", live({ secret: true }))
  .t("ClusterAdminPassword", "", "Gives the cluster's admin rank, above the map's, on every world started with it: in game with enablecheats, and on the admin pages. It should differ from ServerAdminPassword.", live({ secret: true, note: "Ours. ARK has no key. SNARK_CLUSTER_PASSWORD gives it too." }))
  .f("KickIdlePlayersPeriod", 3600, "Seconds without doing anything before a survivor is put off the server. Needs -EnableIdlePlayerKick.", live({ live: true }))
  .f("AutoSavePeriodMinutes", 15, "Minutes between saves. Here the world is saved continuously; this is how often the live file is read again.", live({ live: true, min: 0.1 }))
  .t("SpectatorPassword", "", "Asked of whoever would only watch.", plan("ops", { secret: true }))
  .b("RCONEnabled", false, "The server may be commanded from outside.", plan("ops"))
  .i("RCONPort", 27020, "The port for that.", plan("ops"))
  .f("RCONServerGameLogBuffer", 600, "Lines of the game's log it may be sent.", plan("ops"))
  .b("AdminLogging", false, "Every admin command is shown to everyone.", live({ live: true, note: "As a notice: who ran it, then the line, with any password left out." }))
  .f("EnableAFKKickPlayerCountPercent", 0, "The idle are put off only when the server is at least this full.", plan("ops"))
  .t("BanListURL", "", "A list of those who may not join.", plan("ops"))
  .t("AdminListURL", "", "A list of admins.", plan("ops", { game: "A" }))
  .t("AllowedCheatersURL", "", "A list of admins.", plan("ops", { game: "E" }))
  .f("UpdateAllowedCheatersInterval", 600, "Seconds between reads of those lists.", plan("ops"))
  .b("UseExclusiveList", false, "Only those on a list may join.", plan("ops"))
  .t("CustomDynamicConfigUrl", "", "Where the live file is fetched from. Here it is a file beside the others.", plan("ops"))
  .t("CustomLiveTuningUrl", "", "Where ARK's live tuning is fetched from.", plan("ops"))
  .f("AutoRestartIntervalSeconds", 0, "Seconds between restarts.", plan("ops", { game: "A", note: "Said to shut the server down and not start it again." }))
  .b("ClampItemStats", false, "ItemStatClamps apply.", plan("loot"))
  .b("AllowSharedConnections", false, "Shared store accounts may join.", none("platform"))
  .b("UseCharacterTracker", false, "ARK's character tracking.", none("platform", { game: "A" }))
  .t("ActiveMods", "", "Mods.", none("mods"))
  .t("ActiveMapMod", "", "Mods.", none("mods"))
  .t("ActiveTotalConversion", "", "Mods.", none("mods"))
  .t("CosmeticWhitelistOverride", "", "Mods.", none("mods", { game: "A" }))
  .b("DontRestoreBackup", false, "A corrupt save is not replaced by a backup.", none("platform"))
  .b("ServerEnableMeshChecking", false, "A check on foliage.", none("anticheat"))
  .i("NPCNetworkStasisRangeScalePlayerCountStart", 0, "Creatures are sent less far as the server fills.", none("unreal"))
  .i("NPCNetworkStasisRangeScalePlayerCountEnd", 0, "Creatures are sent less far as the server fills.", none("unreal"))
  .f("NPCNetworkStasisRangeScalePercentEnd", 0.55, "Creatures are sent less far as the server fills.", none("unreal"))
  .i("MaxHexagonsPerCharacter", 2000000000, "Hexagons.", none("expansion"))
  .f("ImplantSuicideCD", 28800, "Seconds between uses of the implant.", none("expansion", { game: "A" }))
  .f("ListenServerTetherDistanceMultiplier", 1, "How far apart players of a session that is not dedicated may be.", none("platform"))
  .offs(["AllowDeprecatedStructures", "bAllowFlyerCarryPVE", "bDisableStructureDecayPvE", "ForceFlyerExplosives"], "An older name or behaviour.", none("deprecated"))
  .i("MaxStructuresInRange", 1300, "An older structure limit.", none("deprecated"))
  .i("NewMaxStructuresInRange", 6000, "An older structure limit.", none("deprecated"))
  .f("PvEStructureDecayDestructionPeriod", 0, "An older decay setting.", none("deprecated"));

new Sheet(SERVER_ROWS, "session", "Admin and session")
  .t("SessionName", "", "The server's name, as those who join are told it.", live({ live: true }))
  .i("Port", 8787, "The port the server listens on.", live({ min: 1, max: 65535, note: "ARK's default is 7777." }))
  .i("QueryPort", 27015, "The port a store asks about the server on.", none("platform"))
  .t("MultiHome", "", "The address to listen on.", none("platform"));

new Sheet(SERVER_ROWS, "gamesession", "Admin and session").i("MaxPlayers", 70, "The most survivors at once.", live({ live: true, min: 1, max: 1000 }));

new Sheet(SERVER_ROWS, "motd", "Admin and session")
  .t("Message", "Welcome to SNARK. Type /help", "Said in the chat box to each survivor who joins, from when it is in the world. \\n begins a new line.", live({ live: true }))
  .i("Duration", 20, "Seconds it is shown.", live({ live: true, client: true }));

new Sheet(SERVER_ROWS, "map", "Other")
  .b("AllowMultipleTamedUnicorns", false, "One of ARK's maps.", none("expansion", { game: "E" }))
  .b("EnableVolcano", true, "One of ARK's maps.", none("expansion", { game: "E" }))
  .i("UnicornSpawnInterval", 24, "One of ARK's maps.", none("expansion", { game: "E" }))
  .f("VolcanoIntensity", 1, "One of ARK's maps.", none("expansion", { game: "E" }))
  .i("VolcanoInterval", 0, "One of ARK's maps.", none("expansion", { game: "E" }));

new Sheet(SERVER_ROWS, "snark", "Admin and session")
  .t("ModulesOff", "", "The game's own modules not to load, by name, separated by commas or spaces: ufo keeps the UFO out of the world. Read as the server starts. --no-module <name> on the command line does the same.", live({ note: "Ours. ARK has no key. A module of the same name may then be loaded from the config folder's modules in its place." }))
  .i("ViewCap", 1024, "The most bodies any survivor is shown at once. A client asks for what its graphics setting names, up to this.", live({ live: true, min: 64, max: 2048, note: "Ours. ARK has no key." }))
  .i("SnapshotBytesMax", 1100, "The most bytes of a snapshot a client may ask for. Thirty snapshots are sent a second, so 1100 is 33 KB/s to each survivor.", live({ live: true, min: 720, max: 2200, note: "Ours. ARK has no key." }))
  .i("MaxEntities", 524288, "The most bodies the world holds at once: creatures wild and tamed, survivors, eggs, bags, caches, arrows left standing and things thrown. Memory is taken as the world fills, 188 bytes a body: 0.8 MB to start with and 94 MB for all 524288. A place is kept for each of MaxPlayers.", live({ live: true, min: 4096, max: 1048576, note: "Ours. ARK has no key." }))
  .i("PendingPerAddress", 8, "The most connections from one network address that may be waiting to join at once. One more closes the one that has waited longest, or is itself turned away if none has waited half a second. 0 is no limit: set it behind a proxy on another machine, where every survivor comes from the proxy's address.", live({ live: true, max: 1000, note: "Ours. ARK has no key." }))
  .t("AllowedOrigins", "", "The web sites whose pages may connect besides the server's own, as origins such as https://play.example.com, separated by commas or spaces. * is any site. A server whose page is served from elsewhere, or behind a proxy that does not pass the Host on, names that site here. A program that is not a browser is not asked.", live({ live: true, note: "Ours. ARK has no key." }))
  .t("WikiUrl", "/wiki/", "Where the wiki link of the game's menu and of the start screen goes: an http or https address, or a path of the site the page came from. /wiki/ is the wiki `bun run wiki` builds, which the server serves. Empty hides the link.", live({ live: true, note: "Ours. ARK has no key." }))
  .t("RepositoryUrl", "https://github.com/kodareef5/SNARK", "Where the source code link of the game's menu and of the start screen goes: an http or https address, or a path of the site the page came from. Empty hides the link.", live({ live: true, note: "Ours. ARK has no key." }))
  .t("ServerDescription", "", "A line or two about the server, shown with it in the server lists of the directories it is listed in (SNARK_DIRECTORY_URL). Up to 300 characters.", live({ live: true, note: "Ours. ARK has no key." }))
  .t("DiscordUrl", "", "The server's Discord invite, shown with it in server lists: https://discord.gg/... or https://discord.com/invite/.... Anything else is not shown.", live({ live: true, note: "Ours. ARK has no key." }))
  .b("TribeLogDiscord", true, "Tribe owners may set a Discord webhook. This world sends each tribe's log to its webhook while the setting is on.", live({ live: true, note: "Ours. ARK has no key." }))
  .t("SignIn", "key", "How survivors sign in. key is the browser's own key and asks nothing. discord lets in only those signed in with Discord, and each survivor is its Discord account's, on any browser.", live({ live: true, public: true, note: "Ours. ARK has no key. A word that names no way to sign in lets nobody in." }))
  .t("DiscordClientId", "", "The id of the host's Discord application, for SignIn=discord. Each world's page address followed by /signin/discord/callback is listed among the application's redirects.", live({ live: true, note: "Ours. ARK has no key." }))
  .t("DiscordClientSecret", "", "The Discord application's client secret. SNARK_DISCORD_SECRET in the environment, when set, is used instead.", live({ secret: true, note: "Ours. Read as the server starts, from the host's files only." }))
  .t("DiscordBotToken", "", "The token of the Discord application's bot, which must be in the Discord server DiscordGuild names. SNARK_DISCORD_BOT_TOKEN in the environment, when set, is used instead. It is used to ask Discord about one member at a time. No bot is kept connected.", live({ secret: true, note: "Ours. Read as the server starts, from the host's files only." }))
  .t("DiscordGuild", "", "The id of the Discord server whose members may join. Empty lets any Discord account in.", live({ live: true, note: "Ours. ARK has no key." }))
  .t("DiscordRoles", "", "Ids of roles in that Discord server, separated by commas or spaces. A member holding any one of them may join. Empty lets every member in. The discord command lists the roles with their ids.", live({ live: true, note: "Ours. ARK has no key. Asked of Discord at sign-in, at every join and every DiscordRecheckMinutes; while Discord cannot be reached, its last answer stands, for DiscordOutageHours at most." }))
  .i("DiscordSignInDays", 30, "Days a browser stays signed in with Discord before it is asked again.", live({ live: true, min: 1, max: 365, note: "Ours. ARK has no key." }))
  .t("DiscordAccessText", "", "What a player who may not join is told to do, under the list of what they need: such as which channel to read or whom to ask for the role.", live({ live: true, note: "Ours. ARK has no key. Plain text, 300 characters at most." }))
  .t("DiscordAccessUrl", "", "Where a player who may not join goes to get access: a channel's link from Discord (right-click the channel, Copy Link) or a web page. https only.", live({ live: true, note: "Ours. ARK has no key. The invite in DiscordUrl is shown beside it, for players not yet in the Discord server." }))
  .t("DiscordChannel", "", "The id of a channel in that Discord server. When set, a member may join only if they can see the channel, and must also hold one of DiscordRoles when those are set. The bot must be able to see the channel too.", live({ live: true, note: "Ours. ARK has no key. Worked out from the server's roles and the channel's overwrites, which are asked of Discord at most once a minute. The server's owner sees every channel." }))
  .i("DiscordRecheckMinutes", 5, "Each survivor online who signed in with Discord is checked again once in this many minutes, the checks spread over that time. One who no longer passes is put out. 0 turns it off.", live({ live: true, min: 0, max: 1440, note: "Ours. ARK has no key. Nobody is put out while Discord cannot answer." }))
  .i("DiscordOutageHours", 24, "Hours that Discord's last answer letting an account in still stands while Discord cannot be reached. After that the account may not join until Discord answers again.", live({ live: true, min: 1, max: 720, note: "Ours. ARK has no key." }))
  .t("ServerTags", "", "Short facts for server lists to show, sort and filter by, as name=value pairs separated by commas: rates=3x, region=eu, wipe=monthly. A name is lowercase letters, digits and dashes, up to 24; a value up to 40 characters, and a number is kept a number. Up to 12. Whether the server is PvE is said from serverPVE.", live({ live: true, note: "Ours. ARK has no key." }))
  .i("SurvivorLogMegabytes", 1024, "The most disk the survivor log may take, in megabytes: where each survivor in the world was, what it held and when it played, kept in a folder beside the save for admins to look back over, the oldest dropped first. At the other two settings' defaults a gigabyte holds about 9 days of 200 survivors, 5 weeks of 50 and half a year of 10. 0 keeps none. Lowered while the server runs, the oldest goes at once; set to 0, the log stops and what it holds stays.", live({ live: true, max: 1048576, note: "Ours. ARK has no such log. A server with no save keeps none." }))
  .f("SurvivorLogPositionSeconds", 1, "Seconds between two notes of where each survivor is, and what it rides or sits in.", live({ live: true, min: 0.2, max: 60, note: "Ours. ARK has no key." }))
  .f("SurvivorLogInventorySeconds", 5, "Seconds the survivor log waits once a survivor's inventory changes before it notes what it holds, so a burst of changes is one entry.", live({ live: true, min: 1, max: 600, note: "Ours. ARK has no key." }))
  .i("BackupKeepDays", 7, "Keep the newest backup on each of this many days with backups, in addition to the newest dozen. 0 keeps recent copies only unless hourly retention is set.", live({ live: true, max: 1000000, note: "Takes effect at the next backup." }))
  .i("BackupKeepHours", 0, "Keep the newest backup in each of this many hours with backups. 0 turns off hourly retention.", live({ live: true, max: 1000000, note: "Takes effect at the next backup." }))
  .f("BackupMaxGigabytes", 0, "Disk limit for one world's backups in GiB. 0 leaves retention to the copy counts. When backups exceed this limit the oldest hourly copies go first, then daily and recent copies. The newest stays.", live({ live: true, max: 1000000, note: "Each backup removes at most 24 old copies." }))
  .b("CreativeForAll", true, "While bShowCreativeMode is on, every survivor who joins has the admin role without the password, as enablecheats gives it, and so has cheats from the moment it is in the world. A server open to strangers sets this False, or bShowCreativeMode False. Switched on while the server runs, those already in get it too; switched off, those with no other reason for it lose it at once, with whatever a cheat left running.", live({ live: true, note: "Ours. ARK has no key; off is its behaviour, and was ours until D956 made it on unless set. It gives the role in the game only: the admin pages still ask for the password. Each grant is told to modules as session.admin, and who shows it." }));

new Sheet(SERVER_ROWS, "snark", "Transfers")
  .n("PreventTransferForItemClassNames", "Things that may not leave this server or come to it, besides those that never travel: a survivor carrying one is refused.", live({ live: true, note: "Ours. ARK has no key; its things that never travel are Element, tributes and trophies." }))
  .n("AllowTransferForItemClassNames", "Things that travel although the game keeps them on their server, such as Element.", live({ live: true, note: "Ours. ARK has no key." }))
  .i("TravelTicketSeconds", 600, "Seconds a survivor that left has to arrive. Past them it goes back to the server it left.", live({ live: true, min: 10, max: 86400, note: "Ours. ARK has no ticket: an upload waits in the cluster." }));

new Sheet(SERVER_ROWS, "snark", "Structures")
  .f("EarlyBuildingXPMultiplier", 1, "Experience for making thatch, wood and stone foundations, walls, ceilings and doors. Multiplies XPMultiplier and CraftXPMultiplier.", live({ live: true, public: true }))
  .i("StorageBoxSlots", 15, "Slots in a storage box. Saved boxes keep every occupied slot on restart.", live({ public: true, min: 1, max: STORAGE_SLOTS_MAX }))
  .i("LargeStorageBoxSlots", 45, "Slots in a large storage box. Saved boxes keep every occupied slot on restart.", live({ public: true, min: 1, max: STORAGE_SLOTS_MAX }))
  .i("TekVaultSlots", 1750, "Slots in a Tek Vault. Occupied slots survive a reduction.", live({ public: true, min: 1, max: TEK_VAULT_SLOTS_MAX }))
  .i("VaultSlots", 350, "Slots in a vault. Saved vaults keep every occupied slot on restart.", live({ public: true, min: 1, max: STORAGE_SLOTS_MAX }))
  .i("MaxStructuresPerChunk", 12000, "Up to 12,000 built pieces by default in each 64 m square, across all tribes. 0 turns this limit off. A chunk has 65,535 slots in total, including those kept for the map.", live({ live: true, note: "Ours." }));

new Sheet(SERVER_ROWS, "snark", "Damage")
  .b("HeadMultipliers", true, "Where a hit lands matters: a head counts for more. Off, every part counts once.", live({ live: true, note: "Ours. ARK has no key; this is its behaviour." }))
  .f("SelfDamageMultiplier", 1, "What a survivor's own blast does to them.", live({ live: true, note: "Ours. ARK has no key; 1 is its behaviour." }))
  .b("FullFriendlyFire", false, "Members of a tribe can hurt each other, their tames and what they built with anything, not only with blasts.", live({ live: true, note: "Ours. ARK has no key; off is its behaviour as far as the research could tell." }));

new Sheet(SERVER_ROWS, "snark", "Cast")
  .b("CastEnabled", false, "The city's background people (Cast): stories planned about the map and played out near survivors by people who come in and leave where nobody can see.", live({ live: true, public: true, note: "Ours (D1050 to D1058). Off unless set while it is new; the admin page's Cast panel sets it live." }))
  .i("CastSize", 300, "Stories Cast keeps planned and running about the map at most.", live({ live: true, min: 0, max: 5000, note: "Ours." }))
  .f("CastActivity", 1, "How lively the city is: 0 is nobody, 1 the middle, 2 busy.", live({ live: true, public: true, min: 0, max: 3, note: "Ours." }))
  .f("CastSpikiness", 0.6, "0 keeps the city's liveliness even; toward 1 the quiet runs longer and the busy moments are sharper.", live({ live: true, min: 0, max: 1, note: "Ours." }))
  .i("CastMaxBodies", 400, "People of Cast's in the world at once, at most: the server's hard cap, whatever the places ask.", live({ live: true, min: 0, max: 2000, note: "Ours." }))
  .t("CastTonesOff", "", "Kinds of humour Cast never plays in this world, by a scene's tone, comma between: wholesome, comic, crude, racy, political, dark, absurd, obnoxious. cast tone sets it from the game.", live({ live: true, note: "Ours. All on unless set." }))
  .t("CastLevelHeads", "0,8,25,70,200", "People of Cast's in a survivor's view (150 m about it) at each level a place may have: none, rare, slow, medium and busy, five whole numbers, rising. CastActivity scales them.", live({ live: true, note: "Ours. Guessed for the look; busy is held up by CastWalkersMost. Anything else reads as the default." }))
  .i("CastWalkersMost", 100, "People of Cast's walking in one survivor's view at most: past it, a new walk waits and the person stands, or goes on with what it is doing. Running from trouble never waits.", live({ live: true, min: 0, max: 1000, note: "Ours. Measured: 100 walking left no update late, 200 left 8.7% late (planning/quality/performance.md)." }))
  .i("CastVehiclesMost", 6, "Cars, boats and helicopters of Cast's in one survivor's view at most: past it, a new one waits out of sight. Each also counts as one of CastMaxBodies.", live({ live: true, min: 0, max: 100, note: "Ours. Guessed: a vehicle costs about what a few walkers do on the wire and the tick (planning/quality/performance.md, the vessels rows)." }))
  .t("CastDriver", "network", "Who drives Cast's cars: network, the default, is the trained road driver (server/drive-weights/ordinary.json) on cruise and hurry errands, with its car and pedestrian brakes, and the hand driver parks and makes getaways. hand (or off) is the hand driver alone. A change takes the cars that come in after it.", live({ live: true, note: "Ours (planning/workstreams/road-policy.md)." }))
  .f("CastTickBudgetMs", 1.5, "Cast's milliseconds a tick (median, with its share of the creature systems) above which it asks fewer people everywhere, a tenth at a time every 10 s.", live({ live: true, min: 0.05, max: 50, note: "Ours. Guessed: 200 walkers measured 0.26 ms on flat ground." }))
  .f("CastLateBudget", 0.05, "The share of a survivor's updates sent late for want of bytes above which Cast asks fewer people everywhere; under 70% of both budgets for 30 s, it asks more again.", live({ live: true, min: 0.001, max: 1, note: "Ours. Smoothed over about a second; an entry burst passes 70% for under a second." }))
  .i("CastCrowdMax", 200, "People in one crowd scene (a beach, a flash mob) at most.", live({ live: true, min: 0, max: 1000, note: "Ours." }))
  .i("CastHostility", 2, "0: Cast's people never fight. 1: they fight back. 2: some scenes may start a fight with a survivor (a gang standoff), never within ten minutes of its rise nor near its own buildings.", live({ live: true, public: true, min: 0, max: 2, note: "Ours." }))
  .b("CastPrey", true, "Wild hunters may go for Cast's people near survivors, as they go for survivors; people near scream and run, and an officer shoots. Never one nobody is near.", live({ live: true, note: "Ours." }))
  .i("CastHostileCooldown", 1200, "Seconds between hostile scenes for the same survivor.", live({ live: true, min: 0, note: "Ours." }))
  .t("CastModel", "anthropic/claude-haiku-5.5", "The OpenRouter model Cast's planner asks; empty runs Cast on its rules alone.", live({ live: true, note: "Ours. Needs CastModelKey or OPENROUTER_API_KEY." }))
  .t("CastModelKey", "", "The OpenRouter key Cast's planner uses; empty takes OPENROUTER_API_KEY from the environment.", live({ live: true, secret: true, note: "Ours." }))
  .i("CastCallsPerHour", 90, "Calls Cast's planner may make an hour at most.", live({ live: true, min: 0, max: 3600, note: "Ours. About $0.0006 a call with Claude Haiku 5.5." }))
  .i("CastHourlyBatch", 50, "Featured people the planner's hourly pass looks in on.", live({ live: true, min: 0, max: 500, note: "Ours." }))
  .i("CastLogMegabytes", 256, "The most disk the log of Cast's decisions may take, in megabytes: a line for each answer its planner gave, in a folder beside the save, a file a day, the oldest day dropped first. 0 keeps none.", live({ live: true, max: 1048576, note: "Ours. The lines are written every few seconds off the tick, and a disk that cannot keep up loses lines, not ticks." }));

new Sheet(SERVER_ROWS, "snark", "Decide")
  .t("DecidePolicy", "", "Who makes each of the movers' small choices, as point=policy pairs with a comma between; * is every point not named. off is today's behaviour, watch answers and logs without acting, rule acts on the hand rule, model on trained weights. Empty is all off.", live({ live: true, note: "Ours (planning/workstreams/decide.md). The points are listed at /admin/decide.json." }))
  .i("DecideSample", 256, "One answer in this many is written to the decision log, with what became of the mover; 0 writes none.", live({ live: true, min: 0, max: 1000000, note: "Ours." }))
  .i("DecideLogMegabytes", 64, "Megabytes of decision log a world may write in a day.", live({ live: true, min: 0, max: 4096, note: "Ours." }));

new Sheet(SERVER_ROWS, "snark", "Sir. EE")
  .b("SirEE", true, "Sir. EE may lead a survivor: the server walks it where its player asks, with the keys that player has, until a movement key takes it back.", live({ live: true, public: true, note: "Ours (planning/workstreams/sir-ee.md)." }))
  .f("SirEEStorageReach", 8, "Metres from the survivor that Sir. EE can move supplies through walls in tribe storage. Zero requires ordinary reach and a clear view.", live({ live: true, public: true, min: 0, max: 32, note: "Ours (planning/workstreams/sir-ee.md)." }))
  .b("SirEEJev", false, "Allow OpenRouter Jev to choose between permitted autopilot tasks.", live({ live: true }))
  .t("SirEEModelKey", "", "OpenRouter key for autopilot. Defaults to OPENROUTER_API_KEY.", live({ live: true, secret: true }))
  .i("SirEECallsPerHour", 6000, "Maximum autopilot requests per server per hour.", live({ live: true, min: 0, max: 36000 }))
  .i("SirEEPlayerCallsPerHour", 600, "Maximum autopilot requests per survivor per hour.", live({ live: true, min: 0, max: 3600 }))
  .b("SirEEJobs", true, "Sir. EE may gather, store and make supplies for a survivor. Turning this off ends work and still allows trips.", live({ live: true, public: true, note: "Ours (planning/workstreams/sir-ee.md)." }));

new Sheet(SERVER_ROWS, "snark", "Flight")
  .i("FlightReactionTicks", 6, "Ticks before a body the server flies sees another move or come into view: its reaction time, at 30 ticks a second. 6 is 0.2 s.", live({ live: true, min: 0, max: 15, note: "Ours (planning/workstreams/flight.md). Fairness for flyers in a fight." }))
  .f("FlightTurnRate", 720, "Degrees a second a flyer's view may turn at most, as a player's hand would; 0 is no limit.", live({ live: true, min: 0, max: 100000, note: "Ours. It strafes freely, so this limits where it looks and aims, not where it goes." }))
  .i("FlightStepsPerTick", 300, "Look-ahead steps all flyers together may take in a tick. A look that would pass it waits a tick and the flyer keeps what it is doing. At least two of a look's 24-tick manoeuvres.", live({ live: true, min: 48, max: 100000, note: "Ours. A step is a few microseconds; the bench in tools/flight/bench.ts sets the default." }))
  .i("FlightSkateStepsPerTick", 600, "Look-ahead steps all skateboards the server rides may take in a tick, on their own budget. The horizon follows a charged pop and its flight. A smaller budget spreads a look across ticks.", live({ live: true, min: 68, max: 100000, note: "Ours. Boards are not in fights, so their cap is apart from the flyers'." }))
  .i("FlightHeliStepsPerTick", 120, "Look-ahead steps all helicopters the server flies may take in a tick, on their own budget. The look steps a model of the rotor measured from its physics, about a microsecond and a half a step, so a look of its 11 manoeuvres 45 ticks ahead takes some 0.5 ms whole; at 120 it is spread over about four ticks.", live({ live: true, min: 45, max: 100000, note: "Ours (planning/workstreams/flight.md). At 120 the lab's helicopter scenes (6 families of 12) arrive best; at 250 and 400 the pilot switches more and loses 4 to 5. One helicopter costs about 0.08 ms a tick on average and 0.4 ms at the 99th (a busy machine)." }))
  .t("FlightSuitPolicy", "city-player", "Who flies a suit the server flies: city-player, the default, is the trained city flyer on player keys (server/flight-weights/suit-city-player.json.gz), and flies to landings, through gates, after a body and away from one; the hand pilot takes a hover and the last metres of a chase to punch. off is the hand pilot alone. Without the weights the hand pilot flies.", live({ live: true, note: "Ours (planning/workstreams/city-player.md)." }));

new Sheet(SERVER_ROWS, "snark", "Loot")
  .b("WorldLootEnabled", true, "Loot lies in the world besides supply drops: in creatures' bodies, by the drop book's sources. Off, nothing of it is rolled.", live({ live: true, public: true, note: "Ours (planning/workstreams/loot.md)." }))
  .b("BodyLootEnabled", true, "A wild creature's body holds loot, more for a bigger creature of a higher level. Off, a body holds only what the creature carried.", live({ live: true, public: true, note: "Ours." }))
  .b("VehicleLootEnabled", true, "A found car or boat holds loot, rolled when its hold is first opened, and dead wrecks and hulls are searched. Off, a found vehicle is empty and a wreck is only salvage.", live({ live: true, public: true, note: "Ours." }))
  .b("StreetLootEnabled", true, "Street things hold loot: bins, mailboxes, newspaper boxes and pay stations are searched by holding the use key. Off, they are scenery.", live({ live: true, public: true, note: "Ours." }))
  .f("WorldLootRefillPeriodMultiplier", 1, "How long a searched thing takes to hold loot again. Higher is longer.", live({ live: true, public: true, min: 0.001, note: "Ours. A thing already searched keeps the time it was given." }))
  .f("WorldLootChanceMultiplier", 1, "How often a thing that may hold loot does: every source's chance is multiplied by it.", live({ live: true, public: true, max: 100, note: "Ours." }))
  .f("WorldLootAmountMultiplier", 1, "How many of each thing is found in world loot. A blueprint stays one.", live({ live: true, public: true, max: 1000, note: "Ours." }))
  .s("ConfigOverrideLootSource", "One of the drop book's sources changed, a source to an entry: `(Source=\"body/apex\",Enabled=False)` switches it off, `(Source=\"body/large\",Chance=0.5)` sets the share of such things that hold its loot.", live({ live: true, note: "Ours. The drops page lists the sources and their keys." }));

new Sheet(SERVER_ROWS, "snark", "PvP and PvE")
  .i("TacticalRadius", 512, "Metres. Another tribe's structures are put on a survivor's map once it has been this near them, and stay there. Its own tribe's show wherever they are. 0 shows only its own tribe's.", live({ live: true, max: 16384, note: "Ours. ARK's map shows no structures." }))
  .t("MapPlayers", "off", "Which survivors of other tribes are marked on the map: off for none, view for those in view, all for every one. Tribe mates and tames are always marked.", live({ live: true, note: "Ours. ARK marks nobody. Any other word is off." }))
  .i("FarRadius", FAR_RADIUS, "Metres. Every tribe's structures within this distance of a survivor are sent to it as 4 m blocks of colour and height, with no owner, so its client can draw bases on the horizon; a client on a lower graphics setting asks for less. Containers, crafting stations and beds are left out. A base behind a hill is sent too, so a changed client could show it. Nothing of this reaches the map. 0 sends none.", live({ live: true, max: 16384, note: "Ours. ARK sends structures by distance alone, with no test of sight, at ranges it never published." }))
  .i("GoneRadius", GONE_RADIUS, "Metres. A client that holds the map file draws the map's own buildings from it far past the pieces it is sent. Within this distance of a survivor it is told which of them no longer stand, a few bytes a chunk, so a tower brought down is gone from the skyline for everyone who can see it; a client asks for no more than it draws. 0 sends none, and a far building then stands until it is come near.", live({ live: true, max: 65535, note: "Ours. ARK's buildings do not break." }));

new Sheet(SERVER_ROWS, "snark", "Shop")
  .b("ShopEnabled", false, "Survivors hold points, as ArkShop gives them: paid for time played, spent, traded, and taken by deaths where ShopDeathLoss says so. A balance is kept by survivor ID in shop.sqlite, the same on every map of a cluster. Off, nothing is paid or taken and the shop's commands say it is closed.", live({ live: true, public: true, note: "Ours. ArkShop is a plugin of ARK's private servers." }))
  .t("ShopCurrency", "Points", "What the points are called: Points, Coins, Gold, Dollars.", live({ live: true, public: true, note: "Ours." }))
  .i("ShopRewardMinutes", 5, "Minutes between payments for time played. The world has one clock: at each round everyone logged in is paid its groups' amount at once. A survivor's first round only checks it in, so its first payment comes within two rounds of joining. 0 pays nothing for time.", live({ live: true, public: true, min: 0, max: 1440, note: "ArkShop's TimedPointsReward Interval." }))
  .t("ShopRewardGroups", "Default=10", "What time pays the members of each permission group, as Group=Amount separated by commas: Default=10, Vip=25. Everyone is in Default. A survivor in several groups is paid the best amount, or their sum with ShopRewardStack.", live({ live: true, note: "ArkShop's TimedPointsReward Groups." }))
  .b("ShopRewardStack", false, "A survivor in several groups of ShopRewardGroups is paid the sum of their amounts, not the best one.", live({ live: true, public: true, note: "ArkShop's StackRewards." }))
  .f("ShopIdleMinutes", 0, "A survivor who has pressed nothing for this many minutes is idle, and a round neither pays it nor counts its time. 0 pays whoever is logged in.", live({ live: true, public: true, min: 0, max: 1440, note: "Ours. ArkShop pays whoever is connected, as 0 does." }))
  .b("ShopBank", false, "Each survivor has a bank beside its wallet: deposit and withdraw move points between them, a death never takes what is banked, and buying spends the wallet first, then the bank.", live({ live: true, public: true, note: "Ours." }))
  .f("ShopDepositFee", 0, "The share of a deposit the bank keeps, 0 to 1. A fee of any share is at least one point.", live({ live: true, public: true, min: 0, max: 1, note: "Ours." }))
  .b("ShopTrade", true, "Survivors may give each other points with trade.", live({ live: true, public: true, note: "ArkShop's /trade." }))
  .f("ShopTradeTax", 0, "The share of a trade that goes to nobody, 0 to 1. A tax of any share is at least one point.", live({ live: true, public: true, min: 0, max: 1, note: "Ours." }))
  .t("ShopDeathLoss", "off", "Which deaths take points from the wallet: off for none; pvp for a death by another tribe's survivor, creature or turret on a PvP server; any for every death. What is banked is never taken.", live({ live: true, public: true, note: "Ours. ArkShop takes nothing. Any other word is off." }))
  .f("ShopDeathLossLeast", 0, "The least share of the wallet a death takes, 0 to 1.", live({ live: true, public: true, min: 0, max: 1, note: "Ours." }))
  .f("ShopDeathLossMost", 0.5, "The most share of the wallet a death takes, 0 to 1. The share is drawn at random between the least and the most.", live({ live: true, public: true, min: 0, max: 1, note: "Ours." }))
  .t("ShopDeathLossTo", "killer", "Where the points a death takes go: killer for the survivor who killed, or rode the creature that did; none for nobody. A death by a turret or a creature nobody rode gives them to nobody.", live({ live: true, public: true, note: "Ours. Any other word is none." }))
  .i("ShopDeathLossFloor", 0, "Points a death never takes.", live({ live: true, public: true, min: 0, max: 1000000000, note: "Ours." }))
  .i("ShopDeathLossLevel", 0, "A survivor below this level loses nothing by dying.", live({ live: true, public: true, min: 0, max: 1000, note: "Ours." }))
  .f("ShopDeathLossWaitMinutes", 10, "Minutes after a death took points before another can, so a survivor killed again and again is not emptied.", live({ live: true, public: true, min: 0, max: 10080, note: "Ours." }))
  .f("ShopCombatSeconds", 30, "Seconds after a fight with another tribe in which a survivor may not buy, sell, take a kit, deposit or trade points. 0 lets it at any time.", live({ live: true, public: true, min: 0, max: 3600, note: "Ours. ArkShop refuses only the unconscious, the carried and the handcuffed." }))
  .t("ShopPlayRanks", "", "Ranks earned by hours played, as Hours=Group separated by commas: 10=Regular, 100=Veteran. A survivor who has played that many hours on any map, counted a round at a time, joins the group for good. Only an open group that holds no cheat is given.", live({ live: true, note: "Ours. Private servers give such ranks by hand or by other plugins." }));

new Sheet(SERVER_ROWS, "snark", "Vehicles")
  .f("CarjackSeconds", 1, "Seconds it takes to pull a driver from the wheel.", live({ live: true, min: 0.2, max: 10, note: "Ours." }))
  .f("CarjackSlipMetres", 0.5, "Metres a car may roll before the attempt to pull its driver out fails.", live({ live: true, min: 0.1, max: 5, note: "Ours." }))
  .f("CarjackCooldownSeconds", 5, "Seconds a survivor waits to try again after failing to pull a driver out.", live({ live: true, min: 0, max: 600, note: "Ours." }))
  .f("StolenVehicleHotMinutes", 10, "Real minutes a vehicle stays hot after another tribe takes it. A hot vehicle cannot be kept in a soul ball or picked up as a skateboard.", live({ live: true, min: 0, max: 1440, note: "Ours." }))
  .f("VehicleClaimLapseDays", 3, "Real days a tribe keeps a vehicle that once belonged to nobody after a member last took the wheel. A member at the wheel keeps the claim. 0 keeps it forever.", live({ live: true, min: 0, max: 365, note: "Ours." }))
  .b("AirSupportEnabled", true, "Allow new freight carrier calls from a semi.", live({ live: true, public: true }))
  .b("AirSupportOrderRequired", true, "Each freight call spends one Air freight order from the caller's inventory. False makes calls free. Its recipe and level are set with ConfigOverrideItemCraftingCosts and OverrideNamedEngramEntries (core:freight_order).", live({ live: true, public: true }))
  .i("AirSupportTrailers", 1, "Drone trailers a tribe may have at once, delivered or on their way; a survivor with no tribe counts alone. Recalling one frees its place. 0 is no limit.", live({ live: true, min: 0, max: 50 }))
  .f("AirSupportCooldown", 90, "Seconds between accepted freight calls from the same rig.", live({ live: true, min: 0, max: 86400 }))
  .f("AirCarrierSpeed", 70, "Metres a second the freight carrier cruises at; above 60 it flies nose down at full cruise.", live({ live: true, min: 10, max: 90 }))
  .f("AirCarrierHealth", 900, "Health a freight carrier takes off with. Gunfire and blasts bring it down; a load it holds falls with it.", live({ live: true, min: 1, max: 20000 }))
  .f("AirDroneHealth", 60, "Health a launched drone has. A shot or a blast that takes it brings it down.", live({ live: true, min: 1, max: 2000 }))
  .f("AirDroneRange", 1200, "Metres from its rack a drone's link reaches. The picture breaks up toward the edge and the link drops past it.", live({ live: true, min: 50, max: 8000 }))
  .f("AirSupportEta", 40, "Seconds of flight out of sight the carrier starts from, at its cruising speed, at most 3 km away.", live({ live: true, min: 5, max: 300 }))
  .f("AirSupportWait", 90, "Seconds a carrier can wait for the handoff at a rig.", live({ live: true, min: 3, max: 3600 }))
  .f("AirSupportStop", 2, "Seconds the driver must hold still before delivery.", live({ live: true, min: 0.25, max: 30 }))
  .f("AirSupportReach", 10, "Metres from the rack that its owner can operate it.", live({ live: true, min: 2, max: 40 }))
  .i("AirSupportStock", 6, "Loaded bays on a new six-bay rack.", live({ live: true, min: 1, max: 6 }))
  .f("AirDroneFuel", 45, "Fuel units in a freshly launched drone.", live({ live: true, min: 1, max: 600 }))
  .f("AirDroneBurn", 1, "Fuel units consumed per second at cruise.", live({ live: true, min: 0.05, max: 100 }))
  .f("AirDroneBoostBurn", 2.5, "Total fuel units consumed per second during boost.", live({ live: true, min: 0.05, max: 100 }))
  .f("AirDroneSpeed", 22, "Drone cruise speed in metres per second.", live({ live: true, min: 3, max: 90 }))
  .f("AirDroneTurnRate", 100, "Maximum change of flight direction in degrees per second.", live({ live: true, min: 10, max: 360 }))
  .f("AirDroneDamage", 180, "Base game damage from one drone payload.", live({ live: true, min: 0, max: 5000 }))
  .f("AirDroneRadius", 5, "Game payload radius in metres.", live({ live: true, min: 1, max: 30 }));

/** A surface's grip: a car on it takes the new value at once, and its driver's page with it. */
const grip = live({ live: true, public: true, min: 0.1, max: GRIP_MOST, note: "Ours. ARK has no cars." });
const rolling = live({ live: true, public: true, min: 0, max: ROLLING_MOST, note: "Ours. ARK has no cars." });
const drag = live({ live: true, public: true, min: 0, max: DRAG_MOST, note: "Ours. ARK has no cars." });
const handling = (min: number, max: number) => live({ live: true, public: true, min, max, note: "Ours. ARK has no cars. A vehicle's own ConfigOverrideVehicle wins." });
new Sheet(SERVER_ROWS, "snark", "Vehicles")
  .f("WreckClearDays", 3, "An empty, unowned crash wreck clears after this many game days out of view. Zero keeps wrecks.", live({ live: true, max: 365 }))
  .f("FoundCarReturnDays", 3, "Days of the game's clock after a place where the map parks a car has lost its car, destroyed or driven off, before another is parked there, owned by nobody, its condition and fuel rolled again. One comes only while no survivor is near enough to see it come, nothing a tribe built stands within 60 m, and no body stands where it would. 0 brings none back.", live({ live: true, max: 365, note: "Ours. ARK has no cars. A place is looked at every ten minutes." }))
  .f("JetReturnHours", 6, "Real hours after the last jet from a map's hangar is destroyed before another is parked there, owned by nobody. While one lives anywhere, flown off or kept by a tribe, none comes. One comes whether or not anyone is near, once nothing stands where it would. 0 brings none back.", live({ live: true, max: 8760, note: "Ours. ARK has no jets. The hangar is looked at every ten minutes." }))
  .f("ThrusterBoostCooldown", 4, "Seconds after a thruster car's boost ends before it may boost again (the Zephyr; Shift at the wheel). 0 is none: held, the boost runs on.", live({ live: true, public: true, min: 0, max: 600, note: "Ours. ARK has no cars." }))
  .f("ThrusterFlipCooldown", 3, "Seconds from a thruster car's flip before it may flip again (Q at the wheel, with a direction held or none). 0 is none.", live({ live: true, public: true, min: 0, max: 600, note: "Ours." }))
  .f("SurfaceGripAsphalt", ASPHALT.grip, "Grip a wheel finds on asphalt: streets, highways, lots, and road pieces of asphalt. Higher holds the road; lower slides and spins. Each car's own tyres multiply it.", grip)
  .f("SurfaceGripPaving", PAVING.grip, "Grip a wheel finds on paving: sidewalks, plazas, decks and floors.", grip)
  .f("SurfaceGripGround", OFFROAD.grip, "Grip a wheel finds on plain ground, and on whatever is built that names no surface of its own.", grip)
  .f("SurfaceGripGravel", GRAVEL.grip, "Grip a wheel finds on gravel: walkways, yards, desert, and road pieces of gravel.", grip)
  .f("SurfaceGripSand", SAND.grip, "Grip a wheel finds on sand: beaches and dunes.", grip)
  .f("SurfaceGripMud", MUD.grip, "Grip a wheel finds on mud: marsh, pools, fords, and road pieces of mud.", grip)
  .f("SurfaceRollingAsphalt", ASPHALT.rolling, "Rolling resistance on asphalt, as a share of a car's weight: higher slows a car that coasts and takes more engine to hold speed.", rolling)
  .f("SurfaceRollingPaving", PAVING.rolling, "Rolling resistance on paving.", rolling)
  .f("SurfaceRollingGround", OFFROAD.rolling, "Rolling resistance on plain ground.", rolling)
  .f("SurfaceRollingGravel", GRAVEL.rolling, "Rolling resistance on gravel.", rolling)
  .f("SurfaceRollingSand", SAND.rolling, "Rolling resistance on sand.", rolling)
  .f("SurfaceRollingMud", MUD.rolling, "Rolling resistance on mud.", rolling)
  .f("SurfaceDragAsphalt", ASPHALT.drag, "Drag on asphalt, growing with the square of speed: higher lowers the speed a car can reach there.", drag)
  .f("SurfaceDragPaving", PAVING.drag, "Drag on paving.", drag)
  .f("SurfaceDragGround", OFFROAD.drag, "Drag on plain ground.", drag)
  .f("SurfaceDragGravel", GRAVEL.drag, "Drag on gravel.", drag)
  .f("SurfaceDragSand", SAND.drag, "Drag on sand.", drag)
  .f("SurfaceDragMud", MUD.drag, "Drag on mud.", drag)
  .f("VehicleCrashDamageMultiplier", .5, "Scales the damage a powered road vehicle takes in a collision or hard landing.", live({ live: true, max: 10 }))
  .f("VehicleSpeedMultiplier", 1, "Multiplies every car's and boat's top speed and reverse speed.", handling(0.1, 3))
  .f("VehicleGripMultiplier", 1, "Multiplies every car's tyre grip, front and rear, on every surface.", handling(0.1, 5))
  .f("VehicleSteerMultiplier", 1, "Multiplies every car's and boat's steering lock: higher turns tighter.", handling(0.1, 3))
  .s("ConfigOverrideVehicle", "One car's or boat's handling, on a line each: `(VehicleClass=\"core:compact\",TopSpeed=40,ReverseSpeed=6,Power=1.2,Brake=13,Steer=0.55,SteerRate=2.4,FrontGrip=1.2,RearGrip=1.25,HandbrakeGrip=0.18,Mass=1100)`. Speeds in metres a second, steering in radians and radians a second, Power multiplies the engine's torque (a boat's thrust). Road tyres also take FrontTraction, RearTraction, FrontAntiLock and RearAntiLock (sideways grip shares), BrakeHold (m/s), SteerSlack, SteerTime (seconds), PeakSlip (side/forward speed at peak grip), SlideGrip and SteerAlign (shares). Any field may be left out. A boat takes TopSpeed, ReverseSpeed, Power, Steer and SteerRate. A boat's TopSpeed caps its drive, and one above its own is given the thrust to reach it. It wins over the multipliers above.", live({ live: true, public: true, note: "Ours. ARK has no cars. A car's gearing still tops out where it does, about 60 to 87 m/s for most." }))
  .f("FoundBoatReturnDays", 3, "Days of the game's clock after a berth where the map moors a vessel has lost it, sunk or sailed off, before another of its kind is moored there, owned by nobody, its condition and fuel rolled again. One comes as a car does, and only while the berth still has water enough under its keel. 0 brings none back.", live({ live: true, max: 365, note: "Ours. ARK's rafts and boats are only built. Its own setting, so the yachts can be made rarer than the cars." }));

const skateSheet = new Sheet(SERVER_ROWS, "snark", "Skateboard");
for (const r of SKATE_ROWS) {
  const options = live({ live: true, public: true, min: r.min, max: r.max, note: "Ours." });
  if (r.key === "spin") skateSheet.i(r.name, r.def, r.doc, options);
  else skateSheet.f(r.name, r.def, r.doc, options);
}

const breachSheet = new Sheet(SERVER_ROWS, "snark", "Shark breach");
for (const r of BREACH_ROWS) breachSheet.f(r.name, r.def, r.doc, live({ live: true, public: true, min: r.min, max: r.max }));

// Server and rider read the same flight settings after a live edit.
const suitSheet = new Sheet(SERVER_ROWS, "snark", "Flight suit");
for (const r of SUIT_ROWS) suitSheet.f(r.name, r.def, r.doc, live({ live: true, public: true, min: r.min, max: r.max, note: "Ours. ARK gives no figure for its Tek suit's flight." }));

// The jet's numbers, each the content's where left alone (content/vehicles/jet.ts). A change is made at once, to the jet
// in the air and to every client's prediction of it (shared/content/tuning.ts, vehicles).
const jetSpec = JET_VEHICLE.spec, cannon = JET_VEHICLE.weapons!.cannon!, missiles = JET_VEHICLE.weapons!.missiles!;
const jetItem = (id: string) => JET_ARMS.find((d) => d.id === id)!;
const roundDamage = (jetItem(cannon.ammo) as { ammo: { damage: number } }).ammo.damage;
const missileAmmo = (jetItem(missiles.ammo) as { ammo: { damage: number; blast: number } }).ammo;
const jetRow = (min: number, max: number, note = "") => live({ live: true, public: true, min, max, note: `Ours. ARK has no jets.${note}` });
new Sheet(SERVER_ROWS, "snark", "Jet")
  .f("JetHealth", JET_SPECIES.stats!.health![0], "The jet's health.", jetRow(1, 1e7))
  .f("JetCruiseSpeed", jetSpec.cruiseSpeed, "Metres a second the jet flies at on full military thrust. Kept below its top speed and above its stall.", jetRow(1, 180, " Clamped between the stall and the top speed."))
  .f("JetTopSpeed", jetSpec.topSpeed, "Metres a second the jet flies at on its burner (Shift), 180 at the most.", jetRow(60, 180, " The faster it flies, the further back a shot at it is judged."))
  .f("JetStallSpeed", jetSpec.stallSpeed, "Metres a second under which the jet's wings stop holding it up; VTOL holds it below 40.", jetRow(1, 180))
  .f("JetGLimit", jetSpec.gLimit, "The most g the jet pulls in a turn: higher turns tighter.", jetRow(1, 12))
  .i("JetCannonRounds", cannon.rounds, "Rounds in the jet's cannon drum, filled again at a vehicle bench.", jetRow(1, 65535))
  .f("JetCannonDamage", roundDamage, "Damage of one cannon round.", jetRow(0, 100000))
  .f("JetCannonInterval", cannon.interval, "Seconds between the cannon's rounds: 0.1 is ten a second.", jetRow(0.02, 10))
  .i("JetMissiles", missiles.count, "Missiles on the jet's rails, filled again at a vehicle bench.", jetRow(1, 255))
  .f("JetMissileDamage", missileAmmo.damage, "Damage of a missile's blast at its middle.", jetRow(0, 100000))
  .f("JetMissileBlast", missileAmmo.blast, "Metres a missile's blast reaches.", jetRow(0.5, 60))
  .f("JetMissileLockSeconds", missiles.lock, "Seconds a target must stay in the jet's sights, right mouse held, before a missile locks it.", jetRow(0.1, 30))
  .f("JetMissileRange", missiles.range, "Metres out a missile may lock a target.", jetRow(50, 3000))
  .f("JetMissileSpeed", missiles.speed, "Metres a second a missile flies.", jetRow(20, 400))
  .f("JetMissileReloadSeconds", missiles.reload, "Seconds between one missile's launch and the next one's being ready.", jetRow(0.1, 3600));

// The hand weapons that fire rounds which fly, each number the content's where left alone (content/items/launcher.ts,
// plasma.ts). A change reaches the server and every client's prediction at once (shared/content/tuning.ts, arms).
const handItem = (id: string) => [...LAUNCHER, ...PLASMA].find((d) => d.id === id) as { weapon?: { spread?: { hip: number; aim: number } }; ammo?: { damage: number; speed?: number; blast?: number; reach?: number } };
/** A round must cross its whole reach before its flight's time is up, so its slowest is its reach over that time. */
const slowest = (id: string): number => Math.ceil(roundOf(id).reach! / (FLIGHT_TICKS / TICK_RATE));
const roundOf = (id: string) => handItem(id).ammo!;
const coneOf = (id: string) => handItem(id).weapon!.spread!;
const armRow = (min: number, max: number) => live({ live: true, public: true, min, max, note: "Ours." });
new Sheet(SERVER_ROWS, "snark", "Weapons")
  .f("RocketSpeed", roundOf("core:rocket").speed!, "Metres a second a rocket flies. It bursts 300 m out, and so flies at least 30 m/s to get there in its 10 s.", armRow(slowest("core:rocket"), 1000))
  .f("RocketDamage", roundOf("core:rocket").damage, "Damage of a rocket's blast at its middle, to a body. A building takes the launcher's own multiple of it.", armRow(0, 100000))
  .f("RocketBlast", roundOf("core:rocket").blast!, "Metres a rocket's blast reaches.", armRow(0.5, 60))
  .f("RocketSpreadHip", coneOf("core:rocket_launcher").hip, "Degrees a rocket may stray from the aim, fired from the hip: half the cone's width. With sprinting and stance, a cone is 45° at most.", armRow(0, MAX_CONE))
  .f("RocketSpreadAim", coneOf("core:rocket_launcher").aim, "Degrees a rocket may stray, aimed down the sights and standing.", armRow(0, MAX_CONE))
  .f("PlasmaRifleBoltSpeed", roundOf("core:plasma_cell").speed!, "Metres a second a plasma rifle's bolt flies. It ends 300 m out, and so flies at least 30 m/s to get there in its 10 s.", armRow(slowest("core:plasma_cell"), 1000))
  .f("PlasmaRifleBoltDamage", roundOf("core:plasma_cell").damage, "Damage of one plasma rifle bolt.", armRow(0, 100000))
  .f("PlasmaRifleSpreadHip", coneOf("core:rifle_plasma").hip, "Degrees a plasma rifle's bolt may stray, from the hip. Sprinting and firing fast still widen it.", armRow(0, MAX_CONE))
  .f("PlasmaRifleSpreadAim", coneOf("core:rifle_plasma").aim, "Degrees a plasma rifle's bolt may stray, aimed and standing.", armRow(0, MAX_CONE))
  .f("PlasmaPistolBoltSpeed", roundOf("core:plasma_charge").speed!, "Metres a second a plasma pistol's bolt flies. It ends 150 m out, and so flies at least 15 m/s to get there in its 10 s.", armRow(slowest("core:plasma_charge"), 1000))
  .f("PlasmaPistolBoltDamage", roundOf("core:plasma_charge").damage, "Damage of one plasma pistol bolt.", armRow(0, 100000))
  .f("PlasmaPistolSpreadHip", coneOf("core:pistol_plasma").hip, "Degrees a plasma pistol's bolt may stray, from the hip.", armRow(0, MAX_CONE))
  .f("PlasmaPistolSpreadAim", coneOf("core:pistol_plasma").aim, "Degrees a plasma pistol's bolt may stray, aimed and standing.", armRow(0, MAX_CONE));

// How readily water splashes, drawn by each client from what it sees (client/core/water-hits.ts, render/splashes.ts).
const splashRow = (min: number, max: number) => live({ live: true, client: true, public: true, min, max, note: "Ours. Drawn by each client; the server simulates no water." });
new Sheet(SERVER_ROWS, "snark", "Water")
  .f("SplashSensitivity", 1, "How slow a body, car or hull may meet water and still splash: the speeds that make a splash (1.5 m/s down, 4 m/s across) are divided by it. 2 splashes at half the speed; 0.5 only at twice it.", splashRow(0.1, 20))
  .f("SplashStrength", 1, "How much water a splash throws for how fast it came in: higher throws a hit's whole share at a slower entry.", splashRow(0.1, 20))
  .f("SplashMeshSize", 0.35, "Metres. A splash at least this big is drawn as moving sheets of water, where the detail setting allows, and smaller ones as spray. It takes over fully 0.15 m above.", splashRow(0, 5));

new Sheet(SERVER_ROWS, "snark", "City")
  .b("AllowCityDamage", true, "The map's buildings break: a piece is worn, breached in the half that was hit, opened, and falls to a heap or to nothing; tools, bullets, fire and ramming harm what its material takes. Off, only explosives harm a piece of the map, heaps included, and one out of health is gone at once: none takes a broken form, none leaves a heap, and nothing is rammed through or mined. What already stands broken stays as it is.", live({ live: true, public: true, note: "Ours. ARK's maps do not break." }))
  .f("CityResistanceMultiplier", 1, "How much the map's pieces stand. Higher takes more: at 2 every hit on one does half, and ramming through one takes twice the energy.", live({ live: true, public: true, min: 0.01, note: "Ours. It divides, where StructureResistanceMultiplier multiplies; both apply to a piece of the map." }))
  .b("CityRamming", true, "A car that hits a piece of the map with its material's energy for one half breaks through that half, panes first, and loses that energy. A car cannot ram through bearing concrete. A ridden Grayzer can crush pieces of small map houses, billboards and street poles on contact.", live({ live: true, public: true, note: "Ours." }))
  .b("CityToolSalvage", true, "Tools and blows cut the map's sheet, timber, tile, plaster and glass, and mine a heap for what its material gives. Off, a blow does nothing to a piece of the map or to a heap.", live({ live: true, public: true, note: "Ours." }))
  .f("CityProtectRadius", 12, "Metres. A piece of the map within this of something a tribe built is spared as that tribe's own would be: from other tribes on a PvE server, and from its own tribe by the friendly-fire rules. A heap may still be mined. 0 spares none.", live({ live: true, public: true, max: 256, note: "Ours. Measured from the piece's box to the middle of what was built." }))
  .b("CityCollapse", true, "A building of the map comes down when what carried it is broken: a second after the loss, the pieces left standing on nothing fall two storeys every quarter second, lowest first, slabs beside what still stands hang, and what lands on something standing is left as a heap. Stairs never fall. Off, pieces break and nothing falls: what was over them stays where it was. A map built without its buildings acts as off.", live({ live: true, public: true, note: "Ours. ARK's maps do not break." }))
  .f("CityCollapseStoreyShare", 0.25, "A storey of a building of the map gives way, and all over it comes down, once less than this share is left of what the map stood on its floor to carry: its walls, piers, fins, panels and shop fronts, by their length along the ground. 0.25 is three quarters broken open. A stair does not hold a storey up. 0 asks no such thing, and then only what stands on nothing falls.", live({ live: true, public: true, min: 0, max: 1, note: "Ours." }))
  .i("CityCollapseMostAtOnce", 8, "The most buildings of the map that come down at once. Past it a building that has lost what carried it waits as it stands, and falls when another has finished.", live({ live: true, min: 1, max: 256, note: "Ours." }))
  .f("CityCollapseDamage", 1, "What a storey of the map coming down does to a body under it: 35 health for each quarter second it is under one, times this. 0 harms none.", live({ live: true, public: true, min: 0, note: "Ours. Dealt as a fall is, so a module is asked of it as of a fall." }))
  .f("CityRegrowDays", 7, "Days of the game's clock after a building of the map was last harmed before it returns whole, as the map placed it. It returns only while no survivor is within CityRegrowClearDistance, nothing a tribe built stands in it, no body is where a piece would return and it is not coming down. Broken pieces of no building return the same way. 0 brings nothing back.", live({ live: true, max: 3650, note: "Ours. A building is the unit, so a tower never returns half." }))
  .f("CityRegrowClearDistance", 256, "Metres. Nothing of the map returns while a survivor is this near it.", live({ live: true, min: 0, max: 16384, note: "Ours. Past the 192 m a client is sent pieces within, so none sees one return." }))
  .f("CityBreaksPerMinute", 600, "The most pieces of the map one survivor may break in a minute: each change of form, fall or emptied slot counts one, a mount's against its rider. Past it, that survivor's hits on the map do nothing until it refills, evenly through the minute.", live({ live: true, min: 1, max: 100000, note: "Ours." }))
  .f("RubbleYieldMultiplier", 1, "What a heap gives when mined. Higher is more. HarvestAmountMultiplier does not apply to a heap.", live({ live: true, public: true, note: "Ours." }))
  .f("WreckYieldMultiplier", 1, "What a street's wreck gives when salvaged. Higher is more. HarvestAmountMultiplier does not apply to a wreck.", live({ live: true, public: true, note: "Ours." }));

new Sheet(SERVER_ROWS, "snark", "Tek")
  .f("TekForgeSpeedMultiplier", TEK_FORGE.speed, "Tek Forge cycles per industrial forge cycle. A value of 2 halves all three cycle times.", live({ live: true, public: true, min: 0.1, max: 30 }))
  .f("TekForgeYieldMultiplier", TEK_FORGE.yield, "Tek Forge output per input relative to the industrial forge. Fractions carry over to the next batch of the same product.", live({ live: true, public: true, min: 1, max: 100 }))
  .i("TekForgeSlots", TEK_FORGE.slots, "Inventory slots in a Tek Forge. Occupied slots survive a reduction.", live({ public: true, min: 1, max: 300 }))
  .i("TekForgeHealth", TEK_FORGE.hp, "Health of a Tek Forge. A damaged forge keeps its fraction of health when this changes.", live({ live: true, public: true, min: 1, max: 1e9 }))
  .i("TekGeneratorHealth", 10000, "Health of the Tek Generator supplying power. A damaged generator keeps its fraction of health when this changes.", live({ live: true, public: true, min: 1, max: 1e9 }))
  .f("TekGeneratorRange", 60, "Metres a lit Tek Generator reaches along the ground. It powers devices belonging to its tribe or an ally.", live({ live: true, public: true, min: 1, max: 1000, note: "Ours, after ARK's generator. A device is told at once when a change brings it in or out of reach." }))
  .f("TekGeneratorElementHours", ELEMENT_HOURS, "Hours one Element burns in a Tek Generator. FuelConsumptionIntervalMultiplier multiplies it.", live({ live: true, public: true, min: 0.01, max: 720, note: "Ours, after ARK's 18 hours. The Element burning when it changes keeps the time it had left; the next takes the new time." }))
  .f("UplinkElementHours", UPLINK_HOURS, "Hours one Element burns in a Tek Uplink. FuelConsumptionIntervalMultiplier multiplies it.", live({ live: true, public: true, min: 0.01, max: 720, note: "Ours. The Element burning when it changes keeps the time it had left; the next takes the new time." }))
  .b("OrbShield", true, "Each orb on the map holds a field the world owns, a few metres outside its ball, with no pool to break.", live({ live: true, public: true, note: "Ours. Its mode is OrbShieldMode." }))
  .t("OrbShieldMode", "shots", "What an orb's field does. shots stops shots and blasts from outside and lets bodies through; sealed also bars bodies but those holding Fields.Orb.Enter; safe harms nothing inside and stops shots from outside; off is no field.", live({ live: true, public: true }))
  .f("OrbShieldGap", 6, "Metres from an orb's ball out to its field.", live({ live: true, public: true, min: 0, max: 100 }))
  .t("OrbShieldVisible", "rim", "How an orb's field is drawn: rim is a faint rim and ripples where it is struck; shell a full shell; hidden nothing.", live({ live: true, public: true }));

const c = new Sheet(SERVER_ROWS, "cli", "Command line");
c.flag("UseDynamicConfig", "The live file is read, and read again while the server runs.", live({ live: true }))
  .flag("AllowNetworkSave", "The save may be on a network disk, where it can be corrupted.", live({ note: "Ours. ARK has no such flag." }))
  .flag("AutoDestroyStructures", "What has decayed is taken down by the server (see AutoDestroyOldStructuresMultiplier).", live({ live: true }))
  .flag("EnableIdlePlayerKick", "The idle are put off the server (see KickIdlePlayersPeriod).", live({ live: true }))
  .flag("port", "The port the server listens on.", live({ game: "A", min: 1, max: 65535 }), true)
  .flag("WinLiveMaxPlayers", "The most survivors at once.", live({ game: "A", min: 1, max: 1000 }), true)
  .flag("NoDinos", "No wild creatures are put in the world. Those a save holds stay.", live({ live: true }))
  .flag("ForceRespawnDinos", "At the start, every wild creature is destroyed, with what it carries, and the regions fill again.", live())
  .flag("NoWildBabies", "No wild young are spawned.", none("ascended", { game: "A", note: "No wild young are spawned here in any case." }))
  .flags(["NoDinosExceptForcedSpawn", "NoDinosExceptStreamingSpawn", "NoDinosExceptManualSpawn", "NoDinosExceptWaterSpawn"], "No wild creatures are put in the world but those of one kind: forced, streamed, put by hand, or in water.", live({ live: true, game: "A", note: "Undocumented by ARK's makers. No spawn region here is of those kinds, so each acts as -NoDinos; an admin's spawn still works under all of them." }))
  .flags(["ForceAllowCaveFlyers", "AllowFlyerSpeedLeveling"], "Flyers.", plan("flyers"))
  .flag("imprintlimit", "Creatures imprinted beyond this are removed.", plan("polish"), true)
  .flag("UseTameEffectivenessClamp", "Taming effectiveness never above 100%.", plan("tameBonus", { game: "E" }))
  .flags(["pvedisallowtribewar", "pveallowtribewar"], "Tribe wars in PvE.", plan("tribes"))
  .flags(["exclusivejoin", "servergamelog", "servergamelogincludetribelogs", "ServerRCONOutputTribeLogs", "NotifyAdminCommandsInChat", "webalarm", "CustomNotificationURL=", "CustomAdminCommandTrackingURL=", "CustomMerticsURL=", "MaxNumOfSaveBackups=", "GBUsageToForceRestart=", "MaxConnectionsPerIP=", "AltSaveDirectoryName="], "Who may join, what is logged, and how the process is kept.", plan("ops"))
  .flag("clusterid", "The cluster the server is part of: servers with one cluster id and one folder list each other, and survivors travel between them.", live({ note: "Each needs a save of its own (--db); a new save takes the lowest world id the cluster has not given out." }), "text")
  .flag("ClusterDirOverride", "The folder the cluster's servers share, on a local disk of this machine. The cluster's files go in a folder of the cluster id inside it. Without it, a folder named clusters beside the save.", live(), "text")
  .flags(["NoTransferFromFiltering", "DisableCustomFoldersInTributeInventories"], "ARK data between single player and servers, and its folders.", plan("transfers"))
  .flags(["ActiveEvent=", "EasterColors", "ServerUseEventColors", "EventColorsChanceOverride=", "NewYearEvent", "NewYear1UTC=", "NewYear2UTC=", "MinimumTimeBetweenInventoryRetrieval=", "DisableRailgunPVP"], "ARK's events and expansions.", none("expansion"))
  .flags(["NoBattlEye", "insecure", "noantispeedhack", "speedhackbias=", "nocombineclientmoves", "noundermeshchecking", "noundermeshkilling", "forcedisablemeshchecking", "UseItemDupeCheck", "UseSecureSpawnRules", "SecureSendArKPayload", "EnableVictoryCoreDupeCheck", "ForceDupeLog", "DisableDupeLogDeletes", "ignoredupeditems", "UseServerNetSpeedCheck", "BattlEyeServerRecheck", "EnableOfficialOnlyVersioningCode", "pauseonddos", "AllowChatSpam", "EnableSteelShield"], "Anti-cheat and integrity.", none("anticheat"))
  .flags(["usestore", "converttostore", "BackupTransferPlayerDatas", "newsaveformat", "oldsaveformat", "MULTIHOME", "ip=", "ServerIP=", "ServerPlatform=", "crossplay", "epiconly", "PublicIPForEpic=", "UseVivox", "culture=", "disableCharacterTracker", "parseservertojson"], "Platforms, stores and save formats.", none("platform"))
  .flags(["NoAI", "NoHangDetection", "StasisKeepControllers", "UnstasisDinoObstructionCheck", "AlwaysTickDedicatedSkeletalMeshes", "disabledinonetrangescaling", "UseStructureStasisGrid", "structurememopts", "dedihibernation", "DormancyNetMultiplier=", "nodormancythrottling", "forceuseperfthreads", "noperfthreads", "onethread", "nosound"], "Unreal's performance switches.", none("unreal"))
  .flags(["mods=", "passivemods=", "automanagedmods", "GameModIds=", "MapModID=", "TotalConversionMod=", "PreventTotalConversionSaveDir", "DoCustomCosmeticValidation", "DisableCustomCosmetics"], "Mods.", none("mods"))
  .flags(["bRawSockets", "forcenetthreading", "nonetthreading", "inlinesaveload", "noninlinesaveload", "usecache", "ClearOldItems", "NoBiomeWalls", "nofishloot", "StructureDestructionTag=", "vday", "PVPDisablePenetratingHits", "listen"], "No longer does anything in ARK.", none("deprecated"));

new Sheet(SERVER_ROWS, "dynamic", "Other")
  .f("HexagonRewardMultiplier", 1, "Hexagons.", none("expansion"))
  .t("DisableWorldBuffs", "", "World buffs.", none("expansion"))
  .t("ActiveEventColors", "", "Event colours.", none("expansion", { game: "E" }))
  .t("DynamicColorset", "", "Event colours.", none("expansion"))
  .f("DynamicColorsetChanceOverride", 0.25, "Event colours.", none("expansion", { game: "A" }))
  .b("bEnableDinoStackingDetection", true, "A check on creatures standing in one place.", none("anticheat", { game: "A" }));
