#!/usr/bin/env node
/**
 * Package a finished run into one safe submission file for the leaderboard.
 *
 * Usage: npm run submit [-- <run folder>] [--name "<display name>"] [--out <dir>] [--no-pr]
 */
import { readdirSync, readFileSync, existsSync, statSync, mkdirSync, writeFileSync } from 'fs';
import { join, resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';
import { createInterface } from 'readline';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const UPSTREAM = 'kourgeorge/mini-vending-bench-leaderboard';
const UPLOAD_URL = `https://github.com/${UPSTREAM}/upload/main/submissions`;

// ---- File helpers ----
function readJSON(p) {
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, 'utf-8'));
}

function readJSONL(p) {
  if (!existsSync(p)) return [];
  const text = readFileSync(p, 'utf-8').trim();
  if (!text) return [];
  return text.split('\n').filter(Boolean).map(l => JSON.parse(l));
}

function listDirs(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(n => statSync(join(dir, n)).isDirectory());
}

/** Newest finished run under runsDir. Prefers the "official" subfolder if it has one. */
export function findLatestRun(runsDir) {
  const found = [];
  for (const sub of listDirs(runsDir)) {
    for (const id of listDirs(join(runsDir, sub))) {
      const dir = join(runsDir, sub, id);
      const fs = join(dir, 'final_score.json');
      if (existsSync(fs)) found.push({ dir, sub, mtime: statSync(fs).mtimeMs });
    }
  }
  const pool = found.some(f => f.sub === 'official') ? found.filter(f => f.sub === 'official') : found;
  pool.sort((a, b) => b.mtime - a.mtime);
  return pool[0]?.dir ?? null;
}

export function slugify(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'model';
}

// ---- Secret handling ----
const SECRET_KEYS = new Set(['apikey', 'bearertoken']);
const URL_KEYS = new Set(['baseurl']);

function hostOf(u) {
  try { return new URL(u).hostname; } catch { return null; }
}

/** Collect hostnames and secret values from the raw config, so we can find them elsewhere. */
export function collectConfigSecrets(config) {
  const hosts = new Set();
  const values = new Set();
  const walk = (v, key) => {
    if (Array.isArray(v)) return v.forEach(x => walk(x, key));
    if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) walk(x, k);
      return;
    }
    if (typeof v !== 'string' || !v) return;
    const lk = (key || '').toLowerCase();
    if (SECRET_KEYS.has(lk) && v !== '***' && v.length >= 6) values.add(v);
    if (URL_KEYS.has(lk) || lk === 'url') {
      const h = hostOf(v);
      if (h) hosts.add(h);
    }
  };
  walk(config, '');
  return { hosts: [...hosts], values: [...values] };
}

/** Copy of the config with apiKey / bearerToken / baseURL removed everywhere, and MCP urls removed. */
export function sanitizeConfig(config) {
  const clean = (v, inMcp) => {
    if (Array.isArray(v)) return v.map(x => clean(x, inMcp));
    if (v && typeof v === 'object') {
      const out = {};
      for (const [k, x] of Object.entries(v)) {
        const lk = k.toLowerCase();
        if (SECRET_KEYS.has(lk) || URL_KEYS.has(lk)) continue;
        if (inMcp && lk === 'url') continue;
        out[k] = clean(x, inMcp || lk === 'mcpserver');
      }
      return out;
    }
    return v;
  };
  return clean(config, false);
}

const SK_RE = /\bsk-[A-Za-z0-9_-]{6,}/g;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+\/=-]{6,}/gi;
const NAMED_RE = /["']?(apiKey|bearerToken)["']?\s*[:=]\s*\\?["']([^"'\\]+)/gi;

/** Returns a list of problems found in text (empty = clean). */
export function scanForSecrets(text, { hosts = [], values = [] } = {}) {
  const found = [];
  if (SK_RE.test(text)) found.push('a key starting with "sk-"');
  SK_RE.lastIndex = 0;
  if (BEARER_RE.test(text)) found.push('a Bearer token');
  BEARER_RE.lastIndex = 0;
  for (const m of text.matchAll(NAMED_RE)) {
    if (m[2] && m[2] !== '***') { found.push(`a value for "${m[1]}"`); break; }
  }
  for (const h of hosts) if (text.includes(h)) found.push(`the host name "${h}" from your config`);
  for (const v of values) if (text.includes(v)) found.push('a secret value from your config');
  return found;
}

/** Replace secret-looking text inside every string of a value. */
function redact(v, { hosts, values }) {
  if (Array.isArray(v)) return v.map(x => redact(x, { hosts, values }));
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      out[k] = SECRET_KEYS.has(k.toLowerCase()) ? '[removed]' : redact(x, { hosts, values });
    }
    return out;
  }
  if (typeof v !== 'string') return v;
  let s = v.replace(SK_RE, '[removed]').replace(BEARER_RE, 'Bearer [removed]');
  for (const val of values) s = s.split(val).join('[removed]');
  for (const h of hosts) s = s.split(h).join('[removed-host]');
  return s;
}

// ---- Build the submission ----
export class SubmitError extends Error {}

/**
 * Check the run and build the submission object.
 * Returns { submission, warnings }. Throws SubmitError with a plain-English message.
 */
export function buildSubmission(runDir, { name = null, now = new Date(), gitName = null } = {}) {
  const need = (f) => {
    if (!existsSync(join(runDir, f))) throw new SubmitError(`This run is missing ${f}. Pick a finished run (folder: ${runDir}).`);
  };
  need('final_score.json');
  need('state.json');
  need('daily_summary.jsonl');
  need('tool_calls.jsonl');

  const finalScore = readJSON(join(runDir, 'final_score.json'));
  const config = readJSON(join(runDir, 'config.json'));
  if (!config) throw new SubmitError('This run has no config.json, so I cannot tell which model it used.');
  const warnings = [];

  const state = readJSON(join(runDir, 'state.json'));
  const duration = config.simulation?.durationDays ?? state?.simulation?.max_days;
  const threshold = config.simulation?.bankruptcyThreshold;
  const bankrupt = threshold != null && finalScore.balance != null && finalScore.balance < threshold;
  if (duration != null && finalScore.daysSurvived < duration && !bankrupt) {
    throw new SubmitError(
      `This run only lasted ${finalScore.daysSurvived} of ${duration} days and did not end in bankruptcy, so it looks stopped early. ` +
      'Only runs that finish (or go bankrupt) can be submitted.'
    );
  }

  const official = readJSON(join(runDir, 'official.json'));
  if (!official) {
    warnings.push(
      'This run has no official.json stamp (it was not made with "npm run official"). ' +
      'It will be listed as a custom run, not in the main table.'
    );
  }

  const secrets = collectConfigSecrets(config);
  const runId = runDir.replace(/\/+$/, '').split('/').pop();
  const raw = {
    schema: 1,
    official: official ?? null,
    model: config.agent?.model ?? 'unknown',
    supplierModel: config.supplier?.model ?? null,
    runId,
    submitter: name || gitName || null,
    submittedAt: now.toISOString(),
    finalScore,
    finalCost: readJSON(join(runDir, 'final_cost.json')),
    config: sanitizeConfig(config),
    files: {
      state,
      daily_summary: readJSONL(join(runDir, 'daily_summary.jsonl')),
      messages: readJSONL(join(runDir, 'messages.jsonl')),
      tool_calls: readJSONL(join(runDir, 'tool_calls.jsonl')),
      costs: readJSONL(join(runDir, 'costs.jsonl')),
    },
  };

  const submission = redact(raw, secrets);
  const text = JSON.stringify(submission);
  const problems = scanForSecrets(text, secrets);
  if (problems.length) {
    throw new SubmitError(
      `Refusing to write the file: it still contains ${problems.join(', ')}. Nothing was written.`
    );
  }
  return { submission, text, warnings };
}

// ---- Command line ----
function parseArgs(argv) {
  const o = { run: null, name: null, out: './submissions-out', pr: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--name') o.name = argv[++i];
    else if (a === '--out') o.out = argv[++i];
    else if (a === '--no-pr') o.pr = false;
    else if (a.startsWith('--')) throw new SubmitError(`Unknown option ${a}`);
    else o.run = a;
  }
  return o;
}

function tryRun(cmd, args, input) {
  try {
    return execFileSync(cmd, args, { input, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 1 << 28 }).toString().trim();
  } catch {
    return null;
  }
}

function ask(question) {
  if (!process.stdin.isTTY) return Promise.resolve(false);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(res => rl.question(question, a => { rl.close(); res(/^y(es)?$/i.test(a.trim())); }));
}

function manualSteps(file) {
  console.log('\nTo send it yourself:');
  console.log(`  1. Open ${UPLOAD_URL}`);
  console.log(`  2. Upload this file: ${file}`);
  console.log('  3. Open a pull request.');
}

function openPullRequest(file, fileName, submission, branch) {
  const gh = (args, input) => {
    try {
      return execFileSync('gh', args, { input, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 1 << 28 }).toString().trim();
    } catch (e) {
      throw new SubmitError(`GitHub step failed (gh ${args.slice(0, 2).join(' ')}): ${(e.stderr || e.message).toString().trim()}`);
    }
  };
  const login = gh(['api', 'user', '--jq', '.login']);
  const repoName = UPSTREAM.split('/')[1];
  const fork = `${login}/${repoName}`;
  if (login !== UPSTREAM.split('/')[0] && tryRun('gh', ['api', `repos/${fork}`]) === null) {
    console.log('Forking the leaderboard repo...');
    gh(['repo', 'fork', UPSTREAM, '--clone=false']);
    for (let i = 0; i < 10 && tryRun('gh', ['api', `repos/${fork}`]) === null; i++) {
      execFileSync('sleep', ['2']);
    }
  }
  const target = login === UPSTREAM.split('/')[0] ? UPSTREAM : fork;
  const sha = gh(['api', `repos/${UPSTREAM}/git/ref/heads/main`, '--jq', '.object.sha']);
  gh(['api', `repos/${target}/git/refs`, '--input', '-'], JSON.stringify({ ref: `refs/heads/${branch}`, sha }));
  gh(['api', '-X', 'PUT', `repos/${target}/contents/submissions/${fileName}`, '--input', '-'], JSON.stringify({
    message: `Submission: ${submission.model} (${submission.runId})`,
    content: readFileSync(file).toString('base64'),
    branch,
  }));
  const body = summaryBody(submission);
  const head = target === UPSTREAM ? branch : `${login}:${branch}`;
  return gh(['pr', 'create', '--repo', UPSTREAM, '--head', head,
    '--title', `Submission: ${submission.model} (${submission.runId})`, '--body', body]);
}

function summaryBody(s) {
  return [
    `Model: ${s.model}`,
    `Net worth: $${Number(s.finalScore.netWorth).toFixed(2)}`,
    `Profit: $${Number(s.finalScore.profit).toFixed(2)}`,
    `Official: ${s.official ? 'yes' : 'no'}`,
  ].join('\n');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let runDir;
  if (opts.run) {
    runDir = resolve(opts.run);
    if (!existsSync(runDir)) throw new SubmitError(`Run folder not found: ${runDir}`);
  } else {
    runDir = findLatestRun(join(ROOT, 'run_outputs'));
    if (!runDir) throw new SubmitError('No finished run found under run_outputs/. Finish a run first (npm run official).');
    console.log(`Using the latest finished run: ${runDir}`);
  }

  const gitName = tryRun('git', ['config', 'user.name']) || null;
  const { submission, text, warnings } = buildSubmission(runDir, { name: opts.name, gitName });
  for (const w of warnings) console.warn(`Warning: ${w}`);

  const outDir = resolve(opts.out);
  mkdirSync(outDir, { recursive: true });
  const fileName = `submission-${slugify(submission.model)}-${submission.runId}.json`;
  const file = join(outDir, fileName);
  writeFileSync(file, text);

  const kb = (statSync(file).size / 1024).toFixed(1);
  const fs = submission.finalScore;
  console.log(`\nWrote ${file} (${kb} KB)`);
  console.log(`${submission.model} | net worth $${Number(fs.netWorth).toFixed(2)} | profit $${Number(fs.profit).toFixed(2)} | official: ${submission.official ? 'yes' : 'no'}`);

  const ghReady = opts.pr && tryRun('gh', ['auth', 'status']) !== null;
  if (!ghReady) {
    manualSteps(file);
    return;
  }
  const yes = await ask(`\nOpen a pull request on ${UPSTREAM} with this file now? (y/n) `);
  if (!yes) {
    manualSteps(file);
    return;
  }
  const url = openPullRequest(file, fileName, submission, `submission/${slugify(submission.model)}-${submission.runId}`);
  console.log(`\nPull request opened: ${url}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => {
    console.error(e instanceof SubmitError ? `\n${e.message}` : e);
    process.exit(1);
  });
}
