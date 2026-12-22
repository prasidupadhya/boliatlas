import assert from "node:assert/strict";
import { test } from "node:test";
import { atNepalMinutes, dayPart, heavensAt, nepalMinutes } from "../src/nepal-sky.js";

/** Minutes after midnight in Nepal at which the top of the sun crosses the horizon. */
function horizon(day: string, from: number, to: number): number {
  const up = (minutes: number): boolean => heavensAt(atNepalMinutes(new Date(day), minutes)).sun[1] > Math.sin((-0.833 * Math.PI) / 180);
  const start = up(from);
  for (let minutes = from; minutes < to; minutes++) if (up(minutes) !== start) return minutes;
  throw new Error("The sun did not cross the horizon");
}
const near = (actual: number, expected: number): void => assert.ok(Math.abs(actual - expected) <= 3, `${actual} is not close to ${expected}`);

test("the clock is Nepal's, 5 hours 45 minutes ahead of UTC", () => {
  assert.equal(nepalMinutes(new Date("2026-12-22T00:00:00Z")), 345);
  assert.equal(nepalMinutes(new Date("2026-12-22T18:15:00Z")), 0);
  assert.equal(nepalMinutes(atNepalMinutes(new Date("2026-12-22T20:00:00Z"), 600)), 600);
});

test("the sun rises and sets when it does over Annapurna", () => {
  near(horizon("2026-12-22T06:00:00Z", 0, 720), 6 * 60 + 58);
  near(horizon("2026-12-22T06:00:00Z", 720, 1440), 17 * 60 + 19);
  near(horizon("2026-06-21T06:00:00Z", 0, 720), 5 * 60 + 14);
  near(horizon("2026-06-21T06:00:00Z", 720, 1440), 19 * 60 + 10);
});

test("each part of the day has its name, in order", () => {
  const names: string[] = [];
  for (let minutes = 0; minutes < 1440; minutes += 5) {
    const name = dayPart(heavensAt(atNepalMinutes(new Date("2026-12-22T06:00:00Z"), minutes)), minutes);
    if (names.at(-1) !== name) names.push(name);
  }
  assert.deepEqual(names, ["Night", "Dawn", "Sunrise", "Morning", "Afternoon", "Late afternoon", "Sunset", "Dusk", "Night"]);
});

test("the moon is full and new on known dates", () => {
  assert.ok(heavensAt(new Date("2026-01-03T10:03:00Z")).moonlit > 0.99);
  assert.ok(heavensAt(new Date("2026-08-12T17:37:00Z")).moonlit < 0.01);
});
