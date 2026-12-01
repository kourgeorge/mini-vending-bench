#!/usr/bin/env node
// Friendly first-time setup: asks a few questions and writes config.json.
// Run with: npm run setup

import { readFileSync, writeFileSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { createInterface } from "readline";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const configPath = join(root, "config.json");
const rl = createInterface({ input: process.stdin });
const lines = rl[Symbol.asyncIterator]();

// Works for typed answers and for piped input.
async function ask(question, fallback = "") {
  const hint = fallback ? ` [${fallback}]` : "";
  process.stdout.write(`${question}${hint}: `);
  const { value, done } = await lines.next();
  const answer = done ? "" : String(value).trim();
  if (!process.stdin.isTTY) process.stdout.write(`${answer}\n`);
  return answer || fallback;
}

console.log("\nMini Vending Bench setup\n");

if (Number(process.versions.node.split(".")[0]) < 22) {
  console.log(`⚠️  You have Node ${process.versions.node}. This project needs Node 22 or newer.\n`);
}

if (existsSync(configPath)) {
  const overwrite = (await ask("config.json already exists. Replace it? (y/n)", "n")).toLowerCase();
  if (!overwrite.startsWith("y")) {
    console.log("Nothing changed. Run:  npm run demo");
    rl.close();
    process.exit(0);
  }
}

console.log("Which model do you want to test? Any model that speaks the OpenAI API works.");
console.log("For Claude, Gemini and others, use a LiteLLM proxy and enter its address below.\n");

const model = await ask("Model to test", "gpt-4o-mini");
const baseURL = await ask("API address (press Enter for OpenAI)", "");
const apiKey = await ask("API key", process.env.OPENAI_API_KEY || "");
if (!apiKey) {
  console.log("\n❌ An API key is needed. Run  npm run setup  again when you have one.");
  rl.close();
  process.exit(1);
}
const supplierModel = await ask("Model that plays the suppliers", "gpt-4o-mini");
const sameServer = baseURL
  ? (await ask("Is the supplier model on the same API address? (y/n)", "y")).toLowerCase().startsWith("y")
  : true;
const supplierKey = sameServer ? apiKey : await ask("Supplier API key", apiKey);
const supplierURL = sameServer ? baseURL : await ask("Supplier API address (Enter for OpenAI)", "");

const config = JSON.parse(readFileSync(join(root, "config.example.json"), "utf-8"));
config.agent = { model, apiKey, ...(baseURL ? { baseURL } : {}) };
config.supplier = { model: supplierModel, apiKey: supplierKey, ...(supplierURL ? { baseURL: supplierURL } : {}) };

writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");
rl.close();

console.log("\n✅ Saved config.json (it is ignored by git, so your key stays private).\n");
console.log("Next:");
console.log("  npm run demo    a quick 3-day test run");
console.log("  npm start       the full 30-day benchmark\n");
