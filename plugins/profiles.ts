import { model as claude } from "./claude/model.ts";
import { model as pi } from "./pi/model.ts";
import { markers } from "./claude/markers.ts";

export const bundledModels = [claude, pi];
export const inheritedMarkers = markers;
