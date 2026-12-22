// Copied in after the agent finishes, so hard-coding the visible test values does not pass.
import assert from "node:assert/strict";
import { daysBetween } from "./src/days.js";

assert.equal(daysBetween("2026-02-01", "2026-03-01"), 28);
