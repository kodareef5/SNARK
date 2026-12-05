// The own vehicle's step and prediction, given to the session as the vehicles' code comes (vehicle-late.ts).

import { stepVehicleBody, vehicleStep } from "../../shared/sim/vehicle-body.ts";
import { DRIVE_CODE } from "./vehicle-load.ts";
import { VehiclePrediction } from "./vehicle-prediction.ts";
import { PredictedTrees } from "./vehicle-trees.ts";

DRIVE_CODE.code = {
  step: stepVehicleBody,
  report: vehicleStep,
  trees: (world, reg, field) => new PredictedTrees(world, reg, field),
  prediction: (world, reg, trees, own) => new VehiclePrediction(world, reg, trees, own),
};
