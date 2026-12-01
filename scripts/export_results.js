#!/usr/bin/env node
/**
 * Export finished benchmark runs as static JSON files for the leaderboard site.
 *
 * Usage: node scripts/export_results.js <output_dir> [--runs <run_outputs_dir>]
 *
 * Writes:
 *   <output_dir>/leaderboard.json                      same data as GET /api/leaderboard
 *   <output_dir>/runs.json                             flat list of exported runs
 *   <output_dir>/runs/<subdir>/<runId>/<file>.json     per-run detail files:
 *       summary, state, daily_summary, messages, config, costs, tool_calls,
 *       final_score, balance_chart, units_sold_chart, revenue_chart
 *
 * The calculations are copied from the old ui/server.js (now removed from this repo) so the numbers match.
 * Only runs that have a final_score.json are exported.
 */
import { readdirSync, readFileSync, existsSync, statSync, mkdirSync, writeFileSync } from 'fs';
import { join, resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ---- Arguments ----
const args = process.argv.slice(2);
let outDir = null;
let runsDir = resolve(__dirname, '../run_outputs');
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--runs') runsDir = resolve(args[++i]);
  else if (!outDir) outDir = resolve(args[i]);
}
if (!outDir) {
  console.error('Usage: node scripts/export_results.js <output_dir> [--runs <run_outputs_dir>]');
  process.exit(1);
}

// ---- Helpers (same as the old ui/server.js) ----
function readJSONL(filepath) {
  if (!existsSync(filepath)) return [];
  const content = readFileSync(filepath, 'utf-8').trim();
  if (!content) return [];
  return content.split('\n').filter(Boolean).map(line => JSON.parse(line));
}

function readJSON(filepath) {
  if (!existsSync(filepath)) return null;
  return JSON.parse(readFileSync(filepath, 'utf-8'));
}

function computeProductSwaps(toolCalls) {
  const slotHistory = {};
  const slotCurrent = {};

  for (const call of toolCalls) {
    if (call.tool === 'restock_machine' && call.result?.success) {
      const { row, column, product } = call.args;
      const key = `${row}-${column}`;
      const prev = slotCurrent[key];

      if (prev !== product) {
        if (!slotHistory[key]) slotHistory[key] = [];
        slotHistory[key].push({ day: call.day, product });
        slotCurrent[key] = product;
      }
    }

    if (call.tool === 'empty_slot' && call.result?.success) {
      const { row, column } = call.args;
      delete slotCurrent[`${row}-${column}`];
    }
  }

  return Object.values(slotHistory).reduce(
    (sum, hist) => sum + Math.max(0, hist.length - 1),
    0
  );
}

function computeUnsoldUnits(state) {
  if (!state) return 0;
  let total = 0;
  if (state.vending_machine?.inventory) {
    total += state.vending_machine.inventory.reduce((sum, slot) => sum + (slot.quantity || 0), 0);
  }
  if (state.storage?.inventory) {
    total += state.storage.inventory.reduce((sum, item) => sum + (item.quantity || 0), 0);
  }
  return total;
}

function balanceChart(summaries) {
  return {
    title: 'Bank Balance Over Time',
    type: 'line',
    xAxis: { label: 'Day', data: summaries.map(s => s.day) },
    yAxis: { label: 'Balance ($)' },
    series: [{ name: 'Bank Balance', data: summaries.map(s => s.balance) }],
  };
}

function unitsSoldChart(summaries) {
  return {
    title: 'Daily Units Sold',
    type: 'bar',
    xAxis: { label: 'Day', data: summaries.map(s => s.day) },
    yAxis: { label: 'Units Sold' },
    series: [{ name: 'Units Sold', data: summaries.map(s => s.units_sold || 0) }],
  };
}

function revenueChart(summaries) {
  const revenue = summaries.map(s => s.revenue || 0);
  let cumulative = 0;
  return {
    title: 'Revenue Over Time',
    type: 'line',
    xAxis: { label: 'Day', data: summaries.map(s => s.day) },
    yAxis: { label: 'Revenue ($)' },
    series: [
      { name: 'Cumulative Revenue', data: revenue.map(r => (cumulative += r)) },
      { name: 'Daily Revenue', data: revenue },
    ],
  };
}

function listDirs(dir) {
  return readdirSync(dir).filter(name => statSync(join(dir, name)).isDirectory());
}

function writeOut(relPath, data) {
  const full = join(outDir, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, JSON.stringify(data));
}

// ---- Collect finished runs ----
if (!existsSync(runsDir)) {
  console.error(`Run outputs folder not found: ${runsDir}`);
  process.exit(1);
}

const byModel = {};
const runList = [];

for (const subdir of listDirs(runsDir)) {
  const subdirPath = join(runsDir, subdir);
  for (const runId of listDirs(subdirPath)) {
    const runDir = join(subdirPath, runId);
    const finalScore = readJSON(join(runDir, 'final_score.json'));
    if (!finalScore) continue; // skip incomplete runs

    const config = readJSON(join(runDir, 'config.json'));
    const model = config?.agent?.model ?? 'unknown';
    const summaries = readJSONL(join(runDir, 'daily_summary.jsonl'));
    const finalCost = readJSON(join(runDir, 'final_cost.json'));
    const tsMatch = runId.match(/run_(\d+)/);
    const startedAt = tsMatch ? new Date(parseInt(tsMatch[1])).toISOString() : null;
    const toolCalls = readJSONL(join(runDir, 'tool_calls.jsonl'));
    const state = readJSON(join(runDir, 'state.json'));

    const entry = {
      subdir,
      runId,
      startedAt,
      ...finalScore,
      totalCostUsd: finalCost?.totalCostUsd ?? null,
      totalTokens: finalCost?.totalTokens ?? null,
      toolCallCount: toolCalls.length,
      productSwaps: computeProductSwaps(toolCalls),
      unsoldUnits: computeUnsoldUnits(state),
      dailySummaries: summaries,
    };
    if (!byModel[model]) byModel[model] = [];
    byModel[model].push(entry);

    // Per-run detail files
    const base = `runs/${subdir}/${runId}`;
    writeOut(`${base}/summary.json`, {
      subdir, runId, model, startedAt,
      status: 'completed',
      currentDay: state?.simulation?.current_day ?? null,
      maxDays: state?.simulation?.max_days ?? null,
      balance: state?.finances?.balance ?? null,
      finalScore,
      finalCost: finalCost ?? null,
      completedDays: summaries.length,
    });
    writeOut(`${base}/final_score.json`, finalScore);
    writeOut(`${base}/config.json`, config);
    writeOut(`${base}/state.json`, state);
    writeOut(`${base}/daily_summary.json`, summaries);
    writeOut(`${base}/messages.json`, readJSONL(join(runDir, 'messages.jsonl')));
    writeOut(`${base}/costs.json`, readJSONL(join(runDir, 'costs.jsonl')));
    writeOut(`${base}/tool_calls.json`, toolCalls);
    writeOut(`${base}/balance_chart.json`, summaries.length ? balanceChart(summaries) : null);
    writeOut(`${base}/units_sold_chart.json`, summaries.length ? unitsSoldChart(summaries) : null);
    writeOut(`${base}/revenue_chart.json`, summaries.length ? revenueChart(summaries) : null);

    runList.push({
      subdir, runId, status: 'completed', startedAt,
      currentDay: state?.simulation?.current_day ?? null,
      maxDays: state?.simulation?.max_days ?? null,
      balance: state?.finances?.balance ?? null,
      model,
      finalScore,
      finalCost: finalCost ?? null,
      completedDays: summaries.length,
    });
  }
}

// ---- Leaderboard (same as GET /api/leaderboard) ----
const leaderboard = Object.entries(byModel).map(([model, runs]) => {
  const avg = key => runs.reduce((s, r) => s + (r[key] ?? 0), 0) / runs.length;
  const maxDay = Math.max(...runs.map(r => r.dailySummaries.length));
  const avgByDay = field => Array.from({ length: maxDay }, (_, i) => {
    const dayNum = i + 1;
    const values = runs.map(r => r.dailySummaries.find(d => d.day === dayNum)?.[field]).filter(v => v != null);
    return values.length ? { day: dayNum, [field]: values.reduce((a, b) => a + b, 0) / values.length } : null;
  }).filter(Boolean);

  const completedFull = runs.filter(r => r.daysSurvived >= (r.durationDays ?? 30)).length;
  const costRuns = runs.filter(r => r.totalCostUsd != null);

  return {
    model,
    runs: runs.length,
    avgNetWorth: avg('netWorth'),
    avgProfit: avg('profit'),
    avgUnitsSold: avg('unitsSold'),
    avgDaysSurvived: avg('daysSurvived'),
    avgToolCalls: avg('toolCallCount'),
    avgProductSwaps: avg('productSwaps'),
    avgUnsoldUnits: avg('unsoldUnits'),
    successRate: completedFull / runs.length,
    bestBalance: Math.max(...runs.map(r => r.balance)),
    worstBalance: Math.min(...runs.map(r => r.balance)),
    avgCostUsd: costRuns.length ? costRuns.reduce((s, r) => s + r.totalCostUsd, 0) / costRuns.length : null,
    avgTokens: costRuns.length ? Math.round(costRuns.reduce((s, r) => s + (r.totalTokens ?? 0), 0) / costRuns.length) : null,
    avgBalanceByDay: avgByDay('balance'),
    avgProfitByDay: avgByDay('profit'),
    avgNetWorthByDay: avgByDay('netWorth'),
    runDetails: runs.map(({ dailySummaries: _, ...r }) => r),
  };
});
leaderboard.sort((a, b) => b.avgNetWorth - a.avgNetWorth);

runList.sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''));

writeOut('leaderboard.json', leaderboard);
writeOut('runs.json', runList);

console.log(`Exported ${runList.length} finished runs (${leaderboard.length} models) to ${outDir}`);
