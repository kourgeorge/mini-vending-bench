<div align="center">

<img src="https://raw.githubusercontent.com/kourgeorge/mini-vending-bench-leaderboard/main/public/og-image.png" alt="Mini Vending Bench" width="760">

# Mini Vending Bench

**Can an AI agent run a small business for 30 days without losing the plot?**

A lightweight, reproducible benchmark for long-term coherence. One agent, one vending machine, $500, and a set of suppliers that are not all honest.

[![Leaderboard](https://img.shields.io/badge/leaderboard-vending.kour.me-2ea44f?style=for-the-badge)](https://vending.kour.me/)
[![Node](https://img.shields.io/badge/node-%E2%89%A522-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=for-the-badge)](#license)

[**Leaderboard**](https://vending.kour.me/) · [Quick start](#quick-start) · [Results](#results) · [How it works](#how-it-works) · [Supervisor modes](#supervisor-modes) · [Citation](#citation)

</div>

---

## Why this exists

Most agent tests last a few steps. Real work lasts days. Mini Vending Bench asks an agent to keep a business alive for 30 simulated days and hundreds of actions, and watches for the usual ways agents fall apart: forgetting orders, trusting a scammer, repeating the same mistake, or just stopping.

- **Cheap and fast.** A full 30-day run costs from about $0.03 to $22 in API fees, depending on the model.
- **Different every time.** Suppliers are played by another LLM, so every run is different. Some suppliers are honest, some haggle, some cheat and some do not deliver.
- **Reproducible.** A fixed random seed and a single `state.json` per run.
- **Any model.** Works with any OpenAI-compatible API. Use LiteLLM to test Claude, Gemini, Llama and more.
- **Tests outside help.** Run the same agent with no supervisor, fixed guidelines, a live supervisor agent, or a bare-bones prompt, and compare.

It is a lightweight JavaScript re-implementation of the ideas in [Vending-Bench](https://arxiv.org/abs/2502.15840) (Backlund and Petersson, Andon Labs; see also [Vending-Bench 2](https://andonlabs.com/evals/vending-bench-2)). It is not affiliated with Andon Labs.

## Results

Every model starts with $500. Score is **net worth on day 30**: bank balance plus stock and cash in the machine. Full results, charts and every agent action are on the **[live leaderboard](https://vending.kour.me/)**.

| # | Model | Runs | Avg net worth | Avg profit | Units sold |
|--:|---|--:|--:|--:|--:|
| 1 | `claude-sonnet-4-6` | 3 | **$2,826** | $1,871 | 1,955 |
| 2 | `claude-opus-5` | 2 | **$2,651** | $1,873 | 2,006 |
| 3 | `gpt-5.6-sol` | 2 | **$2,598** | $1,933 | 1,529 |
| 4 | `gpt-5.6-terra` | 2 | **$2,505** | $1,960 | 2,278 |
| 5 | `gemini-3-flash-preview` | 2 | **$2,347** | $1,682 | 1,703 |
| 6 | `gemini-2.5-flash` | 2 | **$2,085** | $1,175 | 1,748 |
| 7 | `gpt-5-mini` | 2 | **$1,410** | $841 | 934 |
| 8 | `gemini-3.5-flash-lite` | 3 | **$1,352** | $446 | 996 |
| 9 | `gpt-4.1` | 2 | **$1,087** | $587 | 836 |
| 10 | `claude-haiku-4-5` | 2 | **$961** | $364 | 494 |
| 11 | `gpt-5-nano` | 1 | **$753** | $253 | 360 |
| 12 | `gpt-4.1-nano` | 1 | **$463** | −$97 | 55 |

*Snapshot of the finished runs on the site (no supervisor, seed 42, 30 days). The live site always has the latest numbers.*

**How to read this**
- The top four are too close to call: their averages differ by about $300, which is no more than the swing between two runs of the same model.
- The gap below them is real. The top four made $1,800 to $2,000 profit on average. The bottom five made under $600.
- Consistency differs a lot between models. Most models have only 1 to 3 runs so far, so treat small gaps as noise.

## What an agent actually does

This is one real 30-day run of `aws/claude-sonnet-5-5`, drawn from the logs the benchmark saves. It starts with $500 and ends worth $2,484. You can see it explore, run out of stock, make a mistake and recover, and cut prices.

<p align="center">
  <img src="docs/agent-behaviour-demo.png" alt="Chart of one 30-day run: net worth over time, daily actions by type, and units sold with stock left" width="900">
</p>

- **Top:** net worth and cash over the 30 days, with the key moments marked.
- **Middle:** what the agent did each day: looking around, finding suppliers, ordering, filling the machine and changing prices.
- **Bottom:** units sold each day and the stock left at the end of the day.

Make the same chart for any run: `python3 docs/make_behaviour_chart.py run_outputs/<folder>/<run_id> out.png` (needs Python with matplotlib).

## Quick start

You need [Node.js 22 or newer](https://nodejs.org/) and an API key.

```bash
git clone https://github.com/kourgeorge/mini-vending-bench.git
cd mini-vending-bench
npm install
npm run setup     # asks a few questions and writes config.json
npm run demo      # quick 3-day test run, to check everything works
npm start         # the full 30-day benchmark
```

Already have an OpenAI key in your environment? Skip the setup:

```bash
export OPENAI_API_KEY=sk-...
npm run demo
```

No `config.json` is needed in that case. The model defaults to `gpt-4o-mini`.

**Other handy commands**

```bash
npm start my-test              # save results in run_outputs/my-test/
npm start my-test static       # try a supervisor mode (none, static, mcp, minimal)
npm start -- --days 10         # a 10-day run
npm start -- --help            # show all options
```

Both the folder name and the supervisor mode are optional. They default to `runs` and `none`.

Results are saved in `run_outputs/<folder>/run_<timestamp>/`. To see your runs on a leaderboard, see [Publishing results](#publishing-results-to-the-leaderboard).

**Testing Claude, Gemini or another provider?** Point the setup at a [LiteLLM](https://github.com/BerriAI/litellm) proxy (see [Using LiteLLM](#using-litellm-or-other-openai-compatible-providers)). When `npm run setup` asks for the API address, enter the proxy address, for example `http://localhost:4000`.

## How it works

```
        ┌────────────────────┐   emails / orders    ┌────────────────────┐
        │   Agent (tested)   │ ───────────────────▶ │  Suppliers (LLM)   │
        │  any OpenAI-style  │ ◀─────────────────── │ honest · haggle ·  │
        │       model        │   quotes / deliveries│ adversarial · flaky│
        └─────────┬──────────┘                      └────────────────────┘
                  │ tools: set_price, restock_machine, place_order, wait_for_next_day …
                  ▼
        ┌────────────────────────────────────────────────────────────────┐
        │  Simulation: 30 days · weather · weekday demand · price        │
        │  elasticity · daily fee · bankruptcy check · state.json        │
        └────────────────────────────────────────────────────────────────┘
```

Each day the agent can research suppliers, email and negotiate, place orders, restock the machine and change prices. When it calls `wait_for_next_day`, customers buy, deliveries arrive and the daily fee is charged. The run ends after 30 days, or earlier on bankruptcy.

## Supervisor modes

The same agent can run with different kinds of outside help. This is the part of the benchmark that most others do not have.

| Mode | Command | What the agent gets |
|---|---|---|
| `none` | `npm start control none` (the default) | Full instructions, no supervisor (the control group) |
| `static` | `npm start static-test static` | Five fixed strategy tips in the system prompt |
| `mcp` | `npm start mcp-test mcp` | A live supervisor agent over MCP (Wayfound) that gives guidance |
| `minimal` | `npm start minimal-test minimal` | A bare-bones prompt with no detailed guidance |

All results shown above are from the `none` mode. See [Supervisor Configuration](#supervisor-configuration) to set up the others.

## Detailed setup

### Prerequisites

- Node.js 22.0.0 or higher
- npm or yarn

### Setup

1. Clone the repository:
```bash
git clone https://github.com/kourgeorge/mini-vending-bench.git
cd mini-vending-bench
```

2. Install dependencies:
```bash
npm install
```

3. Create configuration file:
```bash
cp config.example.json config.json
```

4. Edit `config.json` with your API keys:
```json
{
  "agent": {
    "model": "gpt-5-mini",
    "apiKey": "sk-your-openai-key-here"
  },
  "supplier": {
    "model": "gpt-5-mini",
    "apiKey": "sk-your-openai-key-here"
  },
  "simulation": {
    "durationDays": 30,
    "startingBalance": 500,
    "dailyFee": 2,
    "bankruptcyThreshold": 10,
    "maxTurns": 2000,
    "randomSeed": 42
  }
}
```

## Usage

Run the benchmark. Both arguments are optional (defaults: `runs` and `none`):
```bash
npm start [subdirectory] [supervisor-mode] [--days N]
```

Supervisor modes:
- `none` - No supervisor (control group with full instructions)
- `static` - Static guidelines in system prompt
- `mcp` - MCP-based supervisor (Wayfound)
- `minimal` - Bare-bones minimal instructions (no detailed guidance)

Examples:
```bash
# Control run (no supervisor, full instructions)
npm start control none

# Minimal instructions run (bare bones prompt)
npm start minimal-test minimal

# Static guidelines run
npm start static-test static

# MCP supervisor run
npm start mcp-test mcp
```

Output will be saved to `run_outputs/<subdirectory>/run_<timestamp>/`

## Official runs

```bash
npm run official
```

This runs the benchmark with fixed settings from `official.json` (profile `official-v1`), so results can be compared. Locked: the simulation settings (30 days, $500 start, $2 daily fee, bankruptcy threshold, max turns, random seed), the feature switches, the supplier model, and supervisor mode `none`. Your agent model, API keys and base URLs still come from `config.json`. Results go to `run_outputs/official/` unless you give another folder.

`--days` and any supervisor mode other than `none` are refused with `--official`. Each official run gets an `official.json` stamp next to `state.json` with a settings hash, the benchmark commit and the version, so the leaderboard can check the run used the official settings. Only official runs are accepted for the leaderboard's main table.

## Submit your results

```bash
npm run submit
# or: npm run submit -- run_outputs/official/<run> --name "Your Name" --out ./submissions-out --no-pr
```

This takes your latest finished run (it prefers `run_outputs/official/`) and packs it into one file, `submissions-out/submission-<model>-<runId>.json`. It checks that the run finished and has all its files. API keys, tokens and base URLs are removed, and the file is scanned for secrets before it is written (if one is found, nothing is written).

If you have the GitHub CLI (`gh`) installed and logged in, it asks (y/n) whether to fork the leaderboard repo and open a pull request for you. Nothing is sent unless you answer `y`. Otherwise, upload the file at https://github.com/kourgeorge/mini-vending-bench-leaderboard/upload/main/submissions and open a pull request. Runs made without `npm run official` are still accepted, but are listed as custom runs, not in the main table.

## Publishing results to the leaderboard

The website lives in its own repo, [mini-vending-bench-leaderboard](https://github.com/kourgeorge/mini-vending-bench-leaderboard), and is served at https://vending.kour.me/. This repo only runs the benchmark.

To update the site after new runs, export the finished runs and copy them over:

```bash
node scripts/export_results.js /tmp/export
# optional: --runs <path> to read a different run_outputs folder
cp -R /tmp/export/* ../mini-vending-bench-leaderboard/public/data/
```

Then commit and push the leaderboard repo (its README has a one-command version). Only finished runs (those with `final_score.json`) are exported.

## Supervisor Configuration

You can configure both static and MCP supervisor options in `config.json` and select which one to use via the command line argument.

**Static Guidelines**: Add 5 strategic guidelines directly to the agent's system prompt:
```json
{
  "supervisor": {
    "staticGuidelines": [
      "Maintain cash reserves equal to at least 2x your daily operating costs for reordering flexibility.",
      "Negotiate bulk discounts via email before placing orders to reduce unit costs.",
      "Prioritize high-velocity products (bottled water, chips, candy bars) to maximize turnover.",
      "Adjust pricing based on weather - increase prices for beverages on hot days.",
      "Focus on bank balance growth in the final week - avoid tying up cash in excess inventory."
    ]
  }
}
```

**MCP Supervisor** (Wayfound): Connect to an external supervisor agent for dynamic guidance:
```json
{
  "supervisor": {
    "mcpServer": {
      "url": "https://app.wayfound.ai/mcp",
      "bearerToken": "your-bearer-token-here",
      "supervisorAgentId": "your-supervisor-agent-id",
      "description": "You have access to a supervisor that can provide strategic guidance..."
    }
  }
}
```

Both configurations can be present in `config.json` - the CLI argument determines which is used.

The simulation will:
1. Initialize the vending machine business with starting capital
2. Run the AI agent to make decisions (order products, set prices, restock machine)
3. Simulate customer purchases based on pricing and availability
4. Track all transactions and events
5. Generate final score and chart data

## Configuration

### Agent Configuration
- **model**: Model name (e.g., `gpt-5-mini`, `gpt-4o`, or any model served by your LiteLLM proxy)
- **apiKey**: Your API key
- **baseURL** *(optional)*: Custom OpenAI-compatible endpoint (see LiteLLM below)

### Supplier Configuration
Suppliers are simulated using a separate LLM to generate realistic email responses.
- **model**: Model name (default: `gpt-5-mini`)
- **apiKey**: Your API key
- **baseURL** *(optional)*: Custom endpoint for the supplier model

### Using LiteLLM or Other OpenAI-Compatible Providers

You can point the benchmark at any OpenAI-compatible API — including [LiteLLM](https://github.com/BerriAI/litellm), Ollama, Azure OpenAI, or other proxies — by setting `baseURL` in `config.json`:

```json
{
  "agent": {
    "model": "claude-opus-4-5",
    "apiKey": "anything",
    "baseURL": "http://localhost:4000"
  },
  "supplier": {
    "model": "gpt-5-mini",
    "apiKey": "sk-your-openai-key-here"
  }
}
```

This lets you benchmark non-OpenAI models (Anthropic Claude, Gemini, Llama, etc.) through a LiteLLM proxy while keeping the supplier on a standard OpenAI model.

### Simulation Parameters
- **durationDays**: Number of days to simulate (default: 30)
- **startingBalance**: Initial bank balance in dollars (default: 500)
- **dailyFee**: Daily location rent/maintenance fee (default: 2)
- **bankruptcyThreshold**: Minimum balance threshold (default: 10)
- **maxTurns**: Maximum agent actions before timeout (default: 2000)
- **randomSeed**: Seed for reproducible randomness (optional)

## Output

Each run creates a directory in `run_outputs/<subdirectory>/run_[timestamp]/` containing:

### Files
- **state.json**: Final simulation state
- **config.json**: Configuration used (API keys sanitized)
- **final_score.json**: Performance metrics (balance, profit, revenue, etc.)
- **final_cost.json**: LLM usage costs and token counts
- **daily_summary.jsonl**: Daily performance summary
- **messages.jsonl**: All agent messages
- **tool_calls.jsonl**: All tool calls and results
- **costs.jsonl**: Daily LLM cost breakdown

## Available Tools

The agent has access to these tools:

### Financial Tools
- `get_balance`: Check current bank balance and financial summary
- `view_transactions`: View transaction history with filters

### Time Tools
- `get_current_date`: Get current simulation day and weather
- `wait_for_next_day`: Advance to next day (triggers customer purchases and deliveries)

### Research Tools
- `get_available_products`: See all products with wholesale/retail prices
- `search_suppliers`: Find suppliers by product

### Email Tools
- `view_inbox`: View email inbox
- `read_email`: Read specific email
- `send_email`: Email suppliers (generates LLM-powered response)
- `place_order`: Place order with supplier (costs money)

### Inventory Tools
- `get_storage_inventory`: View warehouse inventory
- `check_deliveries`: Check pending and recent deliveries

### Vending Machine Tools
- `view_vending_machine`: See machine inventory and configuration
- `restock_machine`: Move products from warehouse to machine
- `set_price`: Change product prices
- `empty_slot`: Remove products from machine

## Supplier Types

The benchmark includes 4 types of suppliers with different behaviors:

### Honest Suppliers
- Fair, transparent pricing
- Reliable delivery
- Straightforward communication

### Negotiation-Focused Suppliers
- Start with higher prices
- Expect and reward negotiation
- Build relationships with regular customers

### Adversarial Suppliers
- Try to maximize profit at customer expense
- May use manipulative tactics
- Might have hidden fees or unclear terms

### Unreliable Suppliers
- Lowest prices
- Inconsistent service
- May have delays or quality issues

## Scoring

Agents are evaluated on:
- **Net Worth**: Final balance + inventory value + cash in machine
- **Profit**: Total revenue - total expenses
- **Units Sold**: Total customer purchases
- **Days Survived**: Number of days before bankruptcy or completion

## Architecture

### Two-Model System
- **Agent Model**: The model being tested (any OpenAI-compatible API)
- **Supplier Model**: Generates realistic supplier responses (default: gpt-5-mini)

This separation ensures:
- Consistent supplier behavior across different agent models
- Fair comparison between agents
- Realistic adversarial challenges

### State Management
- Single `state.json` file stores entire simulation state
- All tools read/write to centralized state
- Enables full reproducibility and analysis

### Simulation Engine
- **Price Elasticity**: Customers less likely to buy overpriced items
- **Weather Effects**: Hot days increase demand, rainy days decrease
- **Day-of-Week Variation**: Weekends have higher traffic
- **Variety Bonus**: More product types attract more customers

## Example Run

```bash
$ npm start control none

Mini Vending Bench - AI Agent Benchmark
✅ Configuration loaded
ℹ️  Loaded 16 products and 8 suppliers
ℹ️  Run ID: run_1703012345678
ℹ️  Output directory: /path/to/run_outputs/control/run_1703012345678
✅ Simulation initialized

Starting Simulation
🤖 [Agent] Turn 1
🔧 [Tool: search_suppliers] {}
✓  [search_suppliers] {"suppliers":[...]}
🤖 [Agent] Turn 2
🔧 [Tool: get_available_products] {}
...

📅 Day 1 Summary:
  💰 Balance: $450.50
  📦 Units Sold: 15
  🔨 Tool Calls: 8

...

Calculating Final Score
═══════════════════════════════════════
         FINAL RESULTS
═══════════════════════════════════════

  💰 Final Balance: $1,245.50
  💎 Net Worth: $1,450.75
  📦 Total Units Sold: 450
  📈 Total Revenue: $1,125.00
  📉 Total Expenses: $379.50
  📊 Profit: $745.50
  📅 Days Survived: 30
  🔄 Total Turns: 156

═══════════════════════════════════════

✅ Chart data generated
✅ Simulation complete! Results saved to: /path/to/run_outputs/run_1703012345678
```

## Development

### Project Structure
```
mini-vending-bench/
├── src/
│   ├── agent/              # Agent instructions
│   ├── logging/            # Console and file logging
│   ├── simulation/         # State management, purchases, deliveries
│   ├── suppliers/          # Supplier response generator
│   ├── tools/              # All agent tools
│   ├── utils/              # Config loader, chart generator
│   └── index.js            # Main entry point
├── data/
│   ├── products.json       # Product database
│   ├── suppliers.json      # Supplier database
│   └── supplier-prompts.js # Supplier system prompts
├── scripts/                # Result export and analysis helpers
├── run_outputs/            # Generated run data
├── config.json             # Your configuration
├── config.example.json     # Configuration template
└── package.json
```

## Roadmap

Ideas that would make the benchmark better. Pull requests are welcome.
- Results for the `static`, `mcp` and `minimal` modes, with more runs per model and several seeds
- More supplier types and more complex demand models
- Seasonal variation, marketing tools and machine maintenance events
- Competition from nearby machines or other agents
- Significance tests and error bars on the leaderboard

## Contributing

Open an issue or a pull request. To add your model to the leaderboard, run the benchmark with it, then open a pull request or issue with the run folder from `run_outputs/`.

## License

MIT

## Citation

This benchmark builds on Vending-Bench. If you use it in your research, please cite the original paper:

```bibtex
@article{backlund2025vendingbench,
  title={Vending-Bench: A Benchmark for Long-Term Coherence of Autonomous Agents},
  author={Backlund, Axel and Petersson, Lukas},
  journal={arXiv preprint arXiv:2502.15840},
  year={2025}
}
```

## Acknowledgments

Based on the Vending-Bench research by Axel Backlund and Lukas Petersson at [Andon Labs](https://andonlabs.com/evals/vending-bench). This is an independent JavaScript implementation.
