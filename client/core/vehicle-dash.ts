// The dash, placement and air support, given to the app and the HUD as the vehicles' code comes (vehicle-late.ts).

import { AirCamera } from "./air-camera.ts";
import { AirFeed } from "./air-feed.ts";
import { DASH_CODE } from "./dash-load.ts";
import { FEED, buildFeed } from "./hud/air-feed.ts";
import { SKATE } from "./hud/skate.ts";
import { TRACKS } from "./hud/tracks.ts";
import { Dash, VEHICLE } from "./hud/vehicle.ts";
import { AirSupport } from "./render/passes/air-support.ts";
import { SeatedAim } from "./seated-aim.ts";
import { AirRadioScreen } from "./ui/air-radio.ts";
import { VehiclePlacement } from "./vehicle-placement.ts";
import { nearbyBoard, vehiclePrompt } from "./vehicle-prompt.ts";

DASH_CODE.code = {
  widgets: { vehicle: VEHICLE, skate: SKATE, tracks: TRACKS, feed: FEED },
  buildFeed,
  dash: () => new Dash(),
  feed: (shown) => new AirFeed(shown),
  camera: () => new AirCamera(),
  airSupport: (assets, blur, details) => new AirSupport(assets, blur, details),
  placement: () => new VehiclePlacement(),
  seatedAim: (reg, pack) => new SeatedAim(reg, pack),
  vehiclePrompt,
  nearbyBoard,
  AirRadio: AirRadioScreen,
};
