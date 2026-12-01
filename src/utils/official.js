import { createHash } from "crypto";
import { readFileSync } from "fs";
import { execSync } from "child_process";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");

/** Load the official profile (official.json in the repo root). */
export function loadOfficialProfile(path = join(ROOT, "official.json")) {
  return JSON.parse(readFileSync(path, "utf-8"));
}

/** The exact string that gets hashed. Key order is fixed. */
export function canonicalSettings(profile) {
  return JSON.stringify({
    profile: profile.profile,
    simulation: profile.simulation,
    features: profile.features,
    supplierModel: profile.supplierModel,
    supervisorMode: profile.supervisorMode,
  });
}

/** sha256 hex of the canonical settings string. */
export function settingsHash(profile) {
  return createHash("sha256").update(canonicalSettings(profile)).digest("hex");
}

/** Returns an error message if the command line breaks the official rules, else null. */
export function checkOfficialArgs({ official, daysOverride, supervisorMode }) {
  if (!official) return null;
  if (daysOverride != null) {
    return "--days cannot be used with --official (it would break comparability).";
  }
  if (supervisorMode != null && supervisorMode !== "none") {
    return `Official runs must use supervisor mode 'none' (got '${supervisorMode}').`;
  }
  return null;
}

/** Override config with the locked values. Returns the same config object. */
export function applyOfficial(config, profile) {
  config.simulation = { ...config.simulation, ...profile.simulation };
  config.features = { ...config.features, ...profile.features };
  config.supplier = { ...config.supplier, model: profile.supplierModel };
  return config;
}

function gitCommit() {
  try {
    return execSync("git rev-parse HEAD", {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "ignore"],
    }).toString().trim();
  } catch {
    return null;
  }
}

/** Build the stamp object written to official.json in the run folder. */
export function buildStamp(profile) {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf-8"));
  return {
    profile: profile.profile,
    settingsHash: settingsHash(profile),
    benchmarkCommit: gitCommit(),
    benchmarkVersion: pkg.version,
  };
}
