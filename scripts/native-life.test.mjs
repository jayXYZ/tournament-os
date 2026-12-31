import assert from "node:assert/strict";
import test from "node:test";
import { clockStatus, expireDelta } from "./native-life.mjs";

test("an idle round has no countdown, even with a pending extension", () => {
  const pending = { extensionMs: 60000, overtimeCreditMs: 0 };
  const reading = clockStatus(null, pending, 1000);
  assert.equal(reading.clock, "idle");
  assert.equal(reading.baseMs, null);
  assert.equal(reading.playerMs, null);
});

test("a first grant in overtime counts from the grant and freezes on pause", () => {
  const running = { kind: "running", durationMs: 60000, endsAt: 60000 };
  const late = { extensionMs: 60000, overtimeCreditMs: 65000 };
  const reading = clockStatus(running, late, 125000);
  assert.equal(reading.baseMs, -65000);
  assert.equal(reading.playerMs, 60000);
  const paused = { kind: "paused", durationMs: 60000, remainingMs: -67000 };
  assert.equal(clockStatus(paused, late, 145000).playerMs, 58000);
});

test("expire requires a running deadline and targets 65 seconds of overtime", () => {
  assert.equal(expireDelta(undefined, 1000), null);
  assert.equal(expireDelta({ kind: "paused", remainingMs: 5000 }, 1000), null);
  assert.equal(expireDelta({ kind: "running", endsAt: 6000 }, 1000), -70000);
});
