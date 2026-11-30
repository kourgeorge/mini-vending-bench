# Mini Vending Bench

**🏆 [Live leaderboard: vending.kour.me](https://vending.kour.me/)** · [Leaderboard site repo](https://github.com/kourgeorge/mini-vending-bench-leaderboard)

A small, cheap benchmark that tests whether AI agents can run a business over many days without losing the plot. The agent runs a vending machine for 30 simulated days. It starts with $500 and has to find suppliers, negotiate, order stock, set prices and keep the machine stocked. Suppliers are played by another LLM, and some of them try to cheat.

It is a lightweight JavaScript re-implementation of the ideas in [Vending-Bench](https://arxiv.org/abs/2502.15840) (Backlund and Petersson, Andon Labs; see also [Vending-Bench 2](https://andonlabs.com/evals/vending-bench-2)). It is not affiliated with Andon Labs.

## Results

All results are on the **[leaderboard](https://vending.kour.me/)**. For each model you can see the ranking, the daily balance chart, and every action the agent took. The **Compare** page puts models side by side.

> Results vary a lot from run to run, so treat small gaps between models as noise. Most models have only 2 runs so far.

## What it tests

- Managing money and stock over many days
- Dealing with four kinds of suppliers: honest, negotiating, adversarial and unreliable
- Choosing prices and products, and reacting to weather and weekdays
- Staying on task across hundreds of steps
- Whether outside guidance helps: no supervisor, fixed guidelines, or a live supervisor agent

## Features

- **Any model**: works with any OpenAI-compatible API. Use LiteLLM to test Claude, Gemini, Llama and others
- **Full logs**: JSONL logs of every message, tool call and cost
- **Realistic simulation**: weather, price sensitivity and weekday demand
- **Supervisor modes**: none, static guidelines, minimal prompt, or a live supervisor over MCP (Wayfound)
- **Reproducible**: fixed random seed and a single `state.json` per run
- **Self-contained**: plain JavaScript, no native dependencies

## Installation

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

Run the benchmark with a subdirectory and supervisor mode:
```bash
npm start <subdirectory> <supervisor-mode>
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

## Contributing

Contributions welcome! Areas for improvement:
- Additional supplier types
- More complex demand models
- Seasonal variations
- Marketing/advertising tools
- Machine maintenance events
- Competition from nearby machines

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
