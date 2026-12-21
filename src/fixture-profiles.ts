import { model as claude } from "../plugins/claude/model.ts";
import { model as pi } from "../plugins/pi/model.ts";
import { useProfiles } from "./harness-models.ts";

export const fixtureProfiles = [claude, pi];
useProfiles(fixtureProfiles);
