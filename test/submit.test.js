import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildSubmission,
  scanForSecrets,
  sanitizeConfig,
  findLatestRun,
  slugify,
  SubmitError,
} from "../scripts/submit.js";

function makeRun({ official = true, days = 30, extraMessage = "hello", skip = null } = {}) {
  const root = mkdtempSync(join(tmpdir(), "submit-test-"));
  const dir = join(root, "official", "run_123");
  mkdirSync(dir, { recursive: true });
  const w = (f, v) => f !== skip && writeFileSync(join(dir, f), v);
  const j = (f, o) => w(f, JSON.stringify(o));
  const jl = (f, rows) => w(f, rows.map(r => JSON.stringify(r)).join("\n") + "\n");
  j("final_score.json", { balance: 700, netWorth: 750, profit: 250, daysSurvived: days });
  j("state.json", { simulation: { current_day: 31, max_days: 30 } });
  jl("daily_summary.jsonl", [{ day: 1, balance: 500 }]);
  jl("tool_calls.jsonl", [{ tool: "x", day: 1 }]);
  jl("messages.jsonl", [{ role: "assistant", content: extraMessage, day: 1 }]);
  j("config.json", {
    agent: { model: "Vendor/Model-1", apiKey: "***", baseURL: "https://litellm.secret.example/v1" },
    simulation: { durationDays: 30, bankruptcyThreshold: 0 },
    supplier: { model: "sup-model", apiKey: "***" },
    supervisor: { mcpServer: { url: "https://mcp.secret.example/x", bearerToken: "tok_abcdef123", description: "d" } },
  });
  if (official) j("official.json", { profile: "official-v1", settingsHash: "abc" });
  return dir;
}

test("builds a schema 1 submission with the exact keys", () => {
  const { submission, text } = buildSubmission(makeRun(), { name: "Ann", now: new Date("2026-01-01T00:00:00Z") });
  assert.deepEqual(Object.keys(submission), [
    "schema", "official", "model", "supplierModel", "runId", "submitter",
    "submittedAt", "finalScore", "finalCost", "config", "files",
  ]);
  assert.equal(submission.schema, 1);
  assert.equal(submission.official.profile, "official-v1");
  assert.equal(submission.model, "Vendor/Model-1");
  assert.equal(submission.supplierModel, "sup-model");
  assert.equal(submission.runId, "run_123");
  assert.equal(submission.submitter, "Ann");
  assert.equal(submission.submittedAt, "2026-01-01T00:00:00.000Z");
  assert.equal(submission.finalCost, null);
  assert.deepEqual(Object.keys(submission.files), ["state", "daily_summary", "messages", "tool_calls", "costs"]);
  assert.deepEqual(submission.files.costs, []);
  assert.equal(submission.files.tool_calls.length, 1);
  assert.ok(!/apiKey|bearerToken|baseURL|secret\.example|tok_abcdef/.test(text));
});

test("no official stamp gives official null and a warning", () => {
  const { submission, warnings } = buildSubmission(makeRun({ official: false }));
  assert.equal(submission.official, null);
  assert.match(warnings[0], /custom run/);
});

test("missing files and short runs are refused", () => {
  assert.throws(() => buildSubmission(makeRun({ skip: "tool_calls.jsonl" })), /tool_calls\.jsonl/);
  assert.throws(() => buildSubmission(makeRun({ days: 10 })), SubmitError);
});

test("secrets inside messages are removed, never written", () => {
  const { text } = buildSubmission(makeRun({
    extraMessage: "key sk-abcdefghijklmnop and Bearer abcdef123456 at litellm.secret.example",
  }));
  assert.deepEqual(scanForSecrets(text), []);
  assert.ok(!text.includes("sk-abcdefghijklmnop"));
  assert.ok(!text.includes("litellm.secret.example"));
});

test("scanForSecrets finds the usual leaks", () => {
  assert.equal(scanForSecrets('{"a":"sk-1234567890"}').length, 1);
  assert.equal(scanForSecrets("Authorization: Bearer abcdefghij").length, 1);
  assert.equal(scanForSecrets('{"apiKey":"realvalue"}').length, 1);
  assert.equal(scanForSecrets('{"apiKey":"***"}').length, 0);
  assert.equal(scanForSecrets("see host.example", { hosts: ["host.example"] }).length, 1);
  assert.deepEqual(scanForSecrets("all fine"), []);
});

test("sanitizeConfig strips keys at any depth", () => {
  const c = sanitizeConfig({ a: { apiKey: "x", baseURL: "u", keep: 1 }, b: [{ bearerToken: "t", ok: 2 }] });
  assert.deepEqual(c, { a: { keep: 1 }, b: [{ ok: 2 }] });
});

test("findLatestRun finds finished runs and slugify is safe", () => {
  const dir = makeRun();
  const runs = join(dir, "..", "..");
  assert.equal(findLatestRun(runs), dir);
  assert.equal(slugify("Vendor/Model 1.5"), "vendor-model-1-5");
});
