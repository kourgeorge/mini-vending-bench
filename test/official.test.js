import { test } from "node:test";
import assert from "node:assert/strict";
import {
  loadOfficialProfile,
  canonicalSettings,
  settingsHash,
  checkOfficialArgs,
  applyOfficial,
  buildStamp,
} from "../src/utils/official.js";

test("settingsHash is stable and ignores extra keys / key order", () => {
  const p = loadOfficialProfile();
  const h = settingsHash(p);
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(h, settingsHash(loadOfficialProfile()));
  assert.equal(h, settingsHash({ ...p, extra: 1 }));
  assert.ok(canonicalSettings(p).startsWith('{"profile":"official-v1","simulation"'));
});

test("settingsHash changes when a setting changes", () => {
  const p = loadOfficialProfile();
  const q = { ...p, simulation: { ...p.simulation, randomSeed: 1 } };
  assert.notEqual(settingsHash(p), settingsHash(q));
});

test("flag rules", () => {
  assert.equal(checkOfficialArgs({ official: false, daysOverride: 3, supervisorMode: "mcp" }), null);
  assert.equal(checkOfficialArgs({ official: true, daysOverride: null, supervisorMode: null }), null);
  assert.equal(checkOfficialArgs({ official: true, daysOverride: null, supervisorMode: "none" }), null);
  assert.match(checkOfficialArgs({ official: true, daysOverride: 3 }), /--days/);
  assert.match(checkOfficialArgs({ official: true, supervisorMode: "static" }), /supervisor/);
});

test("applyOfficial overrides locked values only", () => {
  const p = loadOfficialProfile();
  const cfg = applyOfficial(
    {
      agent: { model: "x" },
      supplier: { model: "y", apiKey: "k" },
      simulation: { durationDays: 5, startingBalance: 1 },
      features: {},
    },
    p
  );
  assert.equal(cfg.simulation.durationDays, 30);
  assert.equal(cfg.supplier.model, p.supplierModel);
  assert.equal(cfg.supplier.apiKey, "k");
  assert.equal(cfg.agent.model, "x");
});

test("buildStamp has expected fields", () => {
  const s = buildStamp(loadOfficialProfile());
  assert.deepEqual(Object.keys(s), ["profile", "settingsHash", "benchmarkCommit", "benchmarkVersion"]);
});
