// What Cast's people say when a player talks to them, and the answers a player may give: an archetype's own exchange,
// used wherever its beat offers none (shared/cast/catalogue.ts Exchange). Prices are set here, never by the planner.

import type { Exchange, TalkOption } from "../../shared/cast/catalogue.ts";

const THANKS: TalkOption = { label: "Thanks." };
const MORE: TalkOption = { label: "Something else...", to: "hello" };

/** The vendor's menu, offered again after each sale. */
const MENU: TalkOption[] = [
  { label: "Cooked meat, please. (8 berries)", cost: { "core:berry": 8 }, gives: { "core:meat_cooked": 2 }, to: "more" },
  { label: "Jerky for the road. (2 hide)", cost: { "core:hide": 2 }, gives: { "core:jerky": 1 }, to: "more" },
  { label: "Buy my raw meat? (5 meat for 10 berries)", cost: { "core:meat": 5 }, gives: { "core:berry": 10 }, to: "more" },
];

export const EXCHANGES: Record<string, Exchange> = {
  "cast:vendor_trade": {
    start: "menu",
    lines: {
      menu: ["What'll it be?", "Hungry? I got you.", "Fresh off the grill. What do you want?"],
      more: ["Enjoy! Anything else?", "Good choice. What else?", "There you go. More?"],
    },
    nodes: {
      menu: { line: "menu", options: [...MENU, { label: "Just looking." }] },
      more: { line: "more", options: [...MENU, { label: "That's all, thanks." }] },
    },
  },
  "cast:folk_talk": {
    start: "hello",
    lines: {
      hello: ["Hi. Need something?", "Yeah? What's up?", "Hey. You okay?"],
      way: ["Let me think. Try that way.", "That way, I think. Can't miss it."],
      wild: ["Something big was moving over there. Careful.", "Saw a dino that way a minute ago."],
      loot: ["Nobody's picked through that place yet, I bet.", "People say there's stuff left over there."],
      favour: ["Actually, yes. Bring me ten fiber? I'll pay in jerky.", "Could you spare ten fiber? I've got jerky for you."],
      thanks: ["You're a lifesaver. Here.", "Thank you! Take this."],
    },
    nodes: {
      hello: {
        line: "hello",
        options: [
          { label: "Where's somewhere worth seeing?", then: [{ do: "pin", label: "{where}", at: "safe_landmark" }], to: "way" },
          { label: "Seen anything wild about?", if: { chance: 0.7 }, then: [{ do: "pin", label: "{where} seen", at: "wild" }], to: "wild" },
          { label: "Anything worth finding nearby?", if: { chance: 0.6 }, then: [{ do: "pin", label: "{where}?", at: "loot" }], to: "loot" },
          { label: "Need a hand with anything?", to: "favour" },
        ],
      },
      way: { line: "way", options: [THANKS, MORE] },
      wild: { line: "wild", options: [THANKS, MORE] },
      loot: { line: "loot", options: [THANKS, MORE] },
      favour: {
        line: "favour",
        options: [
          { label: "Here's ten fiber. (10 fiber)", cost: { "core:fiber": 10 }, gives: { "core:jerky": 2 }, then: [{ do: "add", name: "favours", by: 1 }], to: "thanks" },
          { label: "Not right now." },
        ],
      },
      thanks: { line: "thanks", options: [{ label: "Glad to help." }] },
    },
  },
  "cast:cop_talk": {
    start: "hello",
    lines: {
      hello: ["Something you need?", "Everything all right here?", "Officer on duty. Go ahead."],
      wild: ["Something wild's been seen near here. I marked it. Keep clear.", "Animal reported over there. Stay away from it."],
      safe: ["Stick with the crowds. Try there.", "Busy places are safer. That way."],
      trouble: ["Gangs on the corners after dark. Don't stop for them.", "Cars getting broken into. Lock yours."],
    },
    nodes: {
      hello: {
        line: "hello",
        options: [
          { label: "Anything I should watch out for?", then: [{ do: "pin", label: "Police: {where}", at: "wild" }], to: "wild" },
          { label: "Where's safe around here?", then: [{ do: "pin", label: "{where}", at: "safe_landmark" }], to: "safe" },
          { label: "Any trouble lately?", to: "trouble" },
          { label: "Just passing." },
        ],
      },
      wild: { line: "wild", options: [{ label: "Thanks, officer." }] },
      safe: { line: "safe", options: [{ label: "Thanks, officer." }] },
      trouble: { line: "trouble", options: [{ label: "Thanks, officer." }] },
    },
  },
  "cast:gang_talk": {
    start: "hello",
    lines: { boast: ["We do. Remember that.", "You're looking at it."] },
    nodes: {
      hello: { line: "talk", options: [{ label: "Easy. Just passing through." }, { label: "Who runs this block?", to: "boast" }] },
      boast: { line: "boast", options: [{ label: "Got it." }] },
    },
  },
};
