import assert from "node:assert/strict";
import test from "node:test";
import { daysBetween } from "../src/days.js";

test("the same day is zero days apart", () => assert.equal(daysBetween("2026-01-01", "2026-01-01"), 0));
test("the next day is one day apart", () => assert.equal(daysBetween("2026-01-01", "2026-01-02"), 1));
