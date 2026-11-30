// The survivor takes these movements from the CC0 libraries. The importer fits contacts before packing them.

import type { HumanClipsAsset } from "../../../../../tools/art/spec.ts";

type Library = HumanClipsAsset["libraries"][number];

function motion(file: string, source: string, id: string, loop = true, fit: Library["clips"][number]["fit"] = {}): Library {
  return {
    raw: `mesh2motion/human/${file}.glb`,
    joints: { Head: "head" },
    clips: [{ source, id: `human/emote/${id}`, loop, fit }],
  };
}

export default {
  kind: "human-clips",
  libraries: [
    {
      raw: "quaternius/animation-library/UAL1_Standard.glb",
      clips: [
        { source: "Idle_Loop", id: "human/idle" },
        { source: "Walk_Loop", id: "human/walk", gait: true },
        { source: "Jog_Fwd_Loop", id: "human/jog", gait: true },
        { source: "Sprint_Loop", id: "human/sprint", gait: true },
        { source: "Jump_Loop", id: "human/fall" },
        { source: "Swim_Idle_Loop", id: "human/swim_idle" },
        { source: "Swim_Fwd_Loop", id: "human/swim" },
        { source: "Crouch_Idle_Loop", id: "human/crouch_idle" },
        { source: "Crouch_Fwd_Loop", id: "human/crouch_walk", gait: true },
        { source: "Punch_Jab", id: "human/punch" },
        { source: "Punch_Cross", id: "human/punch_cross" },
        { source: "Sword_Attack", id: "human/tool_swing" },
        // Emotes (shared/anim/emotes.ts LIBRARY_EMOTES).
        { source: "Sitting_Enter", id: "human/emote/sit_enter", fit: {} },
        { source: "Sitting_Idle_Loop", id: "human/emote/sit_idle", fit: {} },
        { source: "Sitting_Exit", id: "human/emote/sit_exit", fit: {} },
        { source: "Sitting_Enter", id: "human/emote/edge_enter", fit: { seat: .375 } },
        { source: "Sitting_Idle_Loop", id: "human/emote/edge_idle", fit: { seat: .375 } },
        { source: "Sitting_Exit", id: "human/emote/edge_exit", fit: { seat: .375 } },
        { source: "Dance_Loop", id: "human/emote/groove", loop: true },
        { source: "Idle_Talking_Loop", id: "human/emote/talk", loop: true },
        { source: "Fixing_Kneeling", id: "human/emote/fix", loop: true },
        { source: "Spell_Simple_Idle_Loop", id: "human/emote/magic", loop: true },
        { source: "Spell_Simple_Shoot", id: "human/emote/cast" },
        { source: "Hit_Chest", id: "human/emote/flinch" },
      ],
    },
    {
      raw: "quaternius/animation-library-2/UAL2_Standard.glb",
      clips: [
        { source: "LayToIdle", id: "human/emote/rest_enter", reverse: true, fit: { lying: true } },
        { source: "LayToIdle", id: "human/emote/rest_exit", fit: { lying: true } },
        { source: "OverhandThrow", id: "human/throw" },
        // Emotes (shared/anim/emotes.ts LIBRARY_EMOTES).
        { source: "Idle_TalkingPhone_Loop", id: "human/emote/phone", loop: true },
        { source: "Idle_FoldArms_Loop", id: "human/emote/fold_arms", loop: true },
        { source: "Zombie_Idle_Loop", id: "human/emote/zombie_idle", loop: true },
        { source: "Yes", id: "human/emote/yes" },
        { source: "Idle_No_Loop", id: "human/emote/no", loop: false },
        { source: "Consume", id: "human/emote/eat" },
        { source: "Zombie_Scratch", id: "human/emote/zombie_scratch" },
        { source: "Farm_PlantSeed", id: "human/emote/plant" },
        { source: "Farm_Watering", id: "human/emote/water_plants" },
      ],
    },
    {
      raw: "mesh2motion/human/sleeping.glb", joints: { Head: "head" },
      clips: [{ source: "Sleeping", id: "human/emote/rest_sleep", loop: true, fit: { lying: true, rootXZ: [.003, -.23] } }],
    },
    {
      raw: "mesh2motion/human/spear-thrust.glb", joints: { Head: "head" },
      clips: [{ source: "Spear_Thrust", id: "human/spear_thrust", strike: 13, fit: {} }],
    },
    motion("sitting-talking", "Sitting_Talking", "sit_talk"),
    motion("sitting-talking", "Sitting_Talking", "edge_talk", true, { seat: .375 }),
    motion("sitting-writing", "Sitting Writing", "edge_write", true, { seat: .375, rootXZ: [.003, -.322] }),
    motion("sitting-writing", "Sitting Writing", "sit_write", true, { rootXZ: [.003, -.322] }),
    {
      raw: "mesh2motion/human/climb-ladder.glb", joints: { Head: "head" },
      clips: [
        { source: "Climb Ladder", id: "human/emote/bed_climb", loop: true },
        { source: "Climb Ladder", id: "human/emote/bed_descend", loop: true, reverse: true },
      ],
    },
    motion("spear-throw", "Spear_Throw", "spear_throw", false),
    motion("hammering", "Hammering", "work_hammer"),
    motion("mining", "Mining", "work_mine"),
    motion("shovel-dig", "Shovel Dig", "work_dig"),
    motion("chop-tree", "Chop_Tree", "work_chop"),
    motion("fishing-reel", "Fishing_Reel", "work_fish"),
    motion("farm-harvest", "Farm_Harvest", "work_harvest"),
    motion("dance-arm-pump", "Dance_Arm_Pump", "dance_arm_pump"),
    motion("dance-body-roll", "Dance Body Roll", "dance_body_roll"),
    motion("dance-charleston", "Dance Charleston", "dance_charleston"),
    motion("dance-reach-hip", "Dance Reach Hip", "dance_reach_hip", true, { clearance: .004 }),
    motion("cheer-two-arms", "Cheering_Two_Hands", "gesture_cheer", false),
  ],
} satisfies HumanClipsAsset;
