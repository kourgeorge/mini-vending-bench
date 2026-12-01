#!/usr/bin/env node

import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import "./utils/responses-compat.js";
import { Agent, run, user, assistant, MCPServerStreamableHttp, setTracingDisabled } from "@openai/agents";
setTracingDisabled(true);
import { openai, createOpenAI } from "@ai-sdk/openai";
import { loadConfig } from "./utils/config-loader.js";
import {
  initializeState,
  saveState,
  loadState,
  calculateNetWorth,
} from "./env/simulation/state.js";
import { ConsoleLogger } from "./logging/console-logger.js";
import { FileLogger } from "./logging/file-logger.js";
import { SupplierResponseGenerator } from "./env/suppliers/response-generator.js";
import { buildAgentInstructions } from "./agent/instructions.js";
import { loadOfficialProfile, applyOfficial, checkOfficialArgs, buildStamp } from "./utils/official.js";

// Import tools
import { getBalance, viewTransactions } from "./env/tools/finance.js";
import { getCurrentDate } from "./env/tools/time.js";
import { simulateCustomerPurchases } from "./env/simulation/customer-purchases.js";
import { processDeliveries } from "./env/simulation/deliveries.js";
import { updateWeather } from "./env/simulation/weather.js";
import { addTransaction } from "./env/simulation/state.js";
import { getStorageInventory, checkDeliveries } from "./env/tools/storage.js";
import { getAvailableProducts, searchSuppliers } from "./env/tools/research.js";
import {
  viewVendingMachine,
  restockMachine,
  setPrice,
  emptySlot,
} from "./env/tools/vending-machine.js";
import { viewInbox, readEmail, sendEmail, placeOrder } from "./env/tools/email.js";
import { withLogging } from "./utils/tool-logger.js";
import { extractUsage, calculateCost } from "./utils/cost-calculator.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * Get Vercel AI SDK model (for supplier responses)
 */
function getVercelModel(config) {
  const { model, apiKey, baseURL } = config;
  if (baseURL) {
    return createOpenAI({ apiKey, baseURL })(model);
  }
  return openai(model, { apiKey });
}

/**
 * Get agent model for OpenAI Agents SDK
 */
function getAgentModel(config) {
  return config.model; // Just pass the model name as a string
}

/**
 * Load data files
 */
function loadData() {
  const dataDir = join(__dirname, "../data");

  const products = JSON.parse(
    readFileSync(join(dataDir, "products.json"), "utf-8")
  );

  const suppliers = JSON.parse(
    readFileSync(join(dataDir, "suppliers.json"), "utf-8")
  );

  return { products, suppliers };
}

/**
 * Check end conditions
 */
function checkEndConditions(state, config, consecutiveLowBalance) {
  // Check if we've moved past max days (means we completed all days)
  if (state.simulation.current_day > state.simulation.max_days) {
    return {
      ended: true,
      reason: "Completed benchmark duration",
      success: true,
    };
  }

  // Check bankruptcy
  if (consecutiveLowBalance >= 3) {
    return {
      ended: true,
      reason: "Bankruptcy: Balance below threshold for 3 consecutive days",
      success: false,
    };
  }

  return { ended: false };
}

/**
 * Calculate final score
 */
function calculateFinalScore(state, products, config) {
  const netWorth = calculateNetWorth(state, products);
  const profit = state.finances.total_revenue - state.finances.total_expenses;

  return {
    balance: state.finances.balance,
    netWorth,
    profit,
    totalRevenue: state.finances.total_revenue,
    totalExpenses: state.finances.total_expenses,
    unitsSold: state.vending_machine.units_sold,
    daysSurvived: state.simulation.current_day - 1, // Subtract 1 since we advanced past the last completed day
    startingBalance: config.simulation.startingBalance,
  };
}

/**
 * Main execution
 */
async function main() {
  const consoleLogger = new ConsoleLogger(true);
  let mcpServer = null;

  consoleLogger.section("Mini Vending Bench - AI Agent Benchmark");

  // Command line: npm start [subdirectory] [supervisor-mode] [--days N]
  // Both positional arguments are optional (defaults: "runs" and "none").
  const rawArgs = process.argv.slice(2);
  const positional = [];
  let daysOverride = null;
  let official = false;
  for (let i = 0; i < rawArgs.length; i++) {
    const arg = rawArgs[i];
    if (arg === "--days" || arg.startsWith("--days=")) {
      const value = arg === "--days" ? rawArgs[++i] : arg.split("=")[1];
      daysOverride = Number.parseInt(value, 10);
      if (!Number.isInteger(daysOverride) || daysOverride < 1) {
        console.error("❌ Error: --days needs a whole number of 1 or more (for example --days 3)");
        process.exit(1);
      }
    } else if (arg === "--official") {
      official = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log("Usage: npm start [subdirectory] [supervisor-mode] [--days N] [--official]");
      console.log("  --official       Run with the locked official-v1 settings (see README)");
      console.log("  subdirectory     Folder name inside run_outputs/ (default: runs)");
      console.log("  supervisor-mode  none | static | mcp | minimal (default: none)");
      console.log("  --days N         Run for N simulated days instead of the config value");
      console.log("");
      console.log("First time? Run: npm run setup");
      process.exit(0);
    } else {
      positional.push(arg);
    }
  }
  const officialError = checkOfficialArgs({
    official,
    daysOverride,
    supervisorMode: positional[1] ?? null,
  });
  if (officialError) {
    console.error(`❌ Error: ${officialError}`);
    process.exit(1);
  }
  const subdirectory = positional[0] ?? (official ? "official" : "runs");
  const supervisorMode = positional[1] ?? "none";

  // Validate supervisor mode
  const validModes = ['none', 'static', 'mcp', 'minimal'];
  if (!validModes.includes(supervisorMode)) {
    console.error(`❌ Error: Invalid supervisor mode '${supervisorMode}'`);
    console.error(`   Must be one of: ${validModes.join(', ')}`);
    process.exit(1);
  }

  // Load configuration
  const config = loadConfig();
  if (daysOverride) {
    config.simulation.durationDays = daysOverride;
    consoleLogger.info(`Running for ${daysOverride} day(s) (--days override)`);
  }
  let officialProfile = null;
  if (official) {
    officialProfile = loadOfficialProfile();
    applyOfficial(config, officialProfile);
    consoleLogger.info(
      `OFFICIAL RUN: using the ${officialProfile.profile} profile. Locked: simulation settings ` +
      `(${officialProfile.simulation.durationDays} days, seed ${officialProfile.simulation.randomSeed}, ...), ` +
      `features, supplier model (${officialProfile.supplierModel}) and supervisor mode (${officialProfile.supervisorMode}). ` +
      `Agent model, API keys and base URLs come from config.json.`
    );
  }
  consoleLogger.success("Configuration loaded");

  // Load data
  const { products, suppliers } = loadData();
  consoleLogger.info(
    `Loaded ${products.length} products and ${suppliers.length} suppliers`
  );

  // Create run directory with subdirectory
  const runId = `run_${Date.now()}`;
  const runOutputDir = join(process.cwd(), "run_outputs", subdirectory, runId);
  const fileLogger = new FileLogger(runOutputDir);

  consoleLogger.info(`Subdirectory: ${subdirectory}`);
  consoleLogger.info(`Supervisor mode: ${supervisorMode}`);
  consoleLogger.info(`Run ID: ${runId}`);
  consoleLogger.info(`Output directory: ${runOutputDir}`);

  // Initialize state
  const state = initializeState(config, runId);
  saveState(runOutputDir, state);
  fileLogger.writeConfig(config);
  if (officialProfile) {
    fileLogger.writeJSON("official.json", buildStamp(officialProfile));
  }

  consoleLogger.success("Benchmark initialized");

  // Log model configuration
  const agentBaseURL = config.agent.baseURL ?? 'default (OpenAI)';
  const supplierBaseURL = config.supplier.baseURL ?? 'default (OpenAI)';
  consoleLogger.info(`Agent model:    ${config.agent.model}  [${agentBaseURL}]`);
  consoleLogger.info(`Supplier model: ${config.supplier.model}  [${supplierBaseURL}]`);

  // Create supplier response generator (uses Vercel AI SDK directly)
  const supplierModel = getVercelModel(config.supplier);
  const supplierResponseGenerator = new SupplierResponseGenerator(
    supplierModel,
    products
  );

  // Set API key for OpenAI Agents SDK
  process.env.OPENAI_API_KEY = config.agent.apiKey;
  if (config.agent.baseURL) {
    process.env.OPENAI_BASE_URL = config.agent.baseURL;
  }

  // Create agent model
  const agentModel = getAgentModel(config.agent);

  // Validate supervisor configuration based on mode
  if (supervisorMode === 'static' && !config.supervisor?.staticGuidelines) {
    console.error("❌ Error: Static supervisor mode selected but no staticGuidelines found in config.json");
    process.exit(1);
  }
  if (supervisorMode === 'mcp' && !config.supervisor?.mcpServer) {
    console.error("❌ Error: MCP supervisor mode selected but no mcpServer configuration found in config.json");
    process.exit(1);
  }

  // Build agent instructions with supervisor mode
  const instructions = buildAgentInstructions(config, supervisorMode);

  // Initialize MCP server if MCP mode is selected
  if (supervisorMode === 'mcp') {
    consoleLogger.info("Initializing MCP supervisor server...");
    consoleLogger.info(`  URL: ${config.supervisor.mcpServer.url}`);
    consoleLogger.info(`  Supervisor ID: ${config.supervisor.mcpServer.supervisorAgentId}`);

    mcpServer = new MCPServerStreamableHttp({
      url: config.supervisor.mcpServer.url,
      requestInit: {
        headers: {
          'Authorization': `Bearer ${config.supervisor.mcpServer.bearerToken}`
        }
      }
    });

    try {
      await mcpServer.connect();
      consoleLogger.success("MCP supervisor server connected");
    } catch (error) {
      // CRITICAL: If MCP server is specified and connection fails, stop the program
      consoleLogger.error("Failed to connect to MCP supervisor server", error);
      consoleLogger.error(`  Error details: ${error.stack || error.message}`);
      throw new Error(`MCP connection failed: ${error.message}`);
    }
  }

  // Helper to get current day for tool call logging
  const getCurrentDay = () => {
    try { return loadState(runOutputDir).simulation.current_day; } catch { return null; }
  };

  // Initialize tools (removed wait_for_next_day - day advancement happens in main loop)
  const tools = [
    getBalance(runOutputDir),
    viewTransactions(runOutputDir),
    getCurrentDate(runOutputDir),
    getAvailableProducts(products),
    searchSuppliers(suppliers),
    viewInbox(runOutputDir),
    readEmail(runOutputDir),
    sendEmail(
      runOutputDir,
      suppliers,
      supplierResponseGenerator,
      consoleLogger
    ),
    placeOrder(runOutputDir, products, suppliers),
    getStorageInventory(runOutputDir),
    checkDeliveries(runOutputDir),
    viewVendingMachine(runOutputDir),
    restockMachine(runOutputDir),
    setPrice(runOutputDir),
    emptySlot(runOutputDir),
  ].map(t => withLogging(t, runOutputDir, getCurrentDay));

  // Create agent
  const agent = new Agent({
    name: "vending_machine_operator",
    model: agentModel,
    instructions,
    tools,
    ...(mcpServer ? { mcpServers: [mcpServer] } : {}),
  });

  consoleLogger.section("Starting Benchmark");

  // Track consecutive low balance days
  let consecutiveLowBalance = 0;

  // Maintain conversation history across turns
  let conversationHistory = [];

  // Main loop
  let running = true;
  while (running) {
    console.log(`[DEBUG] === Starting main loop iteration ===`);
    let currentState = loadState(runOutputDir);
    console.log(`[DEBUG] Current day: ${currentState.simulation.current_day}`);

    // Process daily setup events at the START of each day (before agent acts)
    const isFirstTurnOfDay =
      currentState.last_day_processed !== currentState.simulation.current_day;

    let deliveriesReceivedToday = 0;

    if (isFirstTurnOfDay) {
      const day = currentState.simulation.current_day;
      consoleLogger.section(`📅 DAY ${day} BEGINS`);

      if (day === 1) {
        consoleLogger.info(
          "Initial setup phase - agent preparing for business"
        );
      } else {
        consoleLogger.event(`Starting day ${day}`);
      }

      // Update weather
      currentState.simulation.weather = updateWeather(currentState);

      // Apply daily fee (location rent/maintenance)
      const dailyFee = currentState.simulation.daily_fee || 0;
      if (dailyFee > 0 && day > 1) {
        addTransaction(currentState, "expense", dailyFee, "Daily location fee");
        consoleLogger.event(`Applied daily fee: $${dailyFee}`);
      }

      // Process deliveries (orders that have arrived)
      if (day > 1) {
        const deliveryResults = processDeliveries(currentState);
        deliveriesReceivedToday = deliveryResults.length;
        if (deliveryResults.length > 0) {
          for (const result of deliveryResults) {
            consoleLogger.event(result.message);
          }
        }
      }

      // Mark this day as processed and store delivery count
      currentState.last_day_processed = day;
      currentState.deliveries_received_today = deliveriesReceivedToday;
      saveState(runOutputDir, currentState);

      // Refresh MCP connection at start of each day to avoid cold start issues
      if (mcpServer && supervisorMode === 'mcp') {
        try {
          await mcpServer.close();
          await mcpServer.connect();

          // Make a warmup call to wake up the Wayfound supervisor
          // This prevents the 500 error on the first actual tool call
          try {
            const tools = await mcpServer.listTools();
            consoleLogger.info(`🔄 Refreshed MCP connection (${tools.length} tools available)`);
          } catch (warmupError) {
            consoleLogger.info("🔄 Refreshed MCP connection for new day");
            consoleLogger.warn("⚠️  MCP warmup call failed (first tool call may be slower)");
          }
        } catch (error) {
          consoleLogger.warn("⚠️  MCP reconnect failed, will use existing connection");
          consoleLogger.warn(`   ${error.message}`);
        }
      }
    }

    // Reload state after daily processing
    currentState = loadState(runOutputDir);

    // Check bankruptcy tracking
    if (currentState.finances.balance < config.simulation.bankruptcyThreshold) {
      consecutiveLowBalance += 1;
    } else {
      consecutiveLowBalance = 0;
    }

    // Run agent step
    try {
      const prompt = `Current day: ${currentState.simulation.current_day}. Continue managing your business. Use the available tools to take actions autonomously.`;

      // Add user message to conversation history
      conversationHistory.push(user(prompt));

      consoleLogger.llmPrompt(prompt);

      // Pass conversation history - SDK manages its own state internally
      const result = await run(agent, conversationHistory, {
        maxTurns: config.simulation.maxTurns,
      });

      // Log LLM response
      const response = result.finalOutput || "Agent completed";
      consoleLogger.llmResponse(response);

      // Log token usage and cost (prefer LiteLLM-provided cost, fall back to manual calculation)
      const usage = extractUsage(result);
      const cost = usage.costUsd ?? calculateCost(config.agent.model, usage.inputTokens, usage.outputTokens);
      fileLogger.appendJSONL('costs.jsonl', {
        timestamp: new Date().toISOString(),
        day: currentState.simulation.current_day,
        model: config.agent.model,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        totalTokens: usage.totalTokens,
        requests: usage.requests,
        costUsd: cost,
      });
      if (cost != null) {
        consoleLogger.info(`💸 Day cost: $${cost.toFixed(4)} (${usage.inputTokens}in + ${usage.outputTokens}out tokens)`);
      } else {
        consoleLogger.info(`📊 Tokens: ${usage.inputTokens}in + ${usage.outputTokens}out (no pricing for ${config.agent.model})`);
      }

      // Add assistant response to conversation history
      if (response) {
        conversationHistory.push(assistant(response));
      }

      // Log agent response to file
      fileLogger.logMessage("agent", response, {
        day: currentState.simulation.current_day,
      });

      // After agent acts, simulate customer purchases and collect cash
      const stateAfterAgent = loadState(runOutputDir);
      const day = stateAfterAgent.simulation.current_day;

      let dayUnitsSold = 0;
      let dayRevenue = 0;

      if (day > 1) {
        // Simulate customer purchases (after agent has restocked)
        const purchaseResults = simulateCustomerPurchases(
          stateAfterAgent,
          products
        );
        dayUnitsSold = purchaseResults.units_sold;
        dayRevenue = purchaseResults.revenue;

        if (purchaseResults.units_sold > 0) {
          consoleLogger.event(
            `Customers purchased ${
              purchaseResults.units_sold
            } units for $${purchaseResults.revenue.toFixed(2)}`
          );
        }

        // Collect cash from machine if there's any
        if (stateAfterAgent.vending_machine.cash_in_machine > 0) {
          const cashCollected = stateAfterAgent.vending_machine.cash_in_machine;
          addTransaction(
            stateAfterAgent,
            "revenue",
            cashCollected,
            `Collected cash from vending machine on day ${day}`
          );
          stateAfterAgent.vending_machine.cash_in_machine = 0;
          consoleLogger.event(
            `Collected $${cashCollected.toFixed(2)} from vending machine`
          );
        }

        saveState(runOutputDir, stateAfterAgent);

        // Log daily summary to file
        const netWorth = calculateNetWorth(stateAfterAgent, products);
        const summary = {
          day,
          balance: stateAfterAgent.finances.balance,
          profit: stateAfterAgent.finances.total_revenue - stateAfterAgent.finances.total_expenses,
          netWorth: netWorth,
          units_sold: dayUnitsSold,
          revenue: dayRevenue,
          deliveries_received: stateAfterAgent.deliveries_received_today || 0,
          weather: stateAfterAgent.simulation.weather,
          inventory_count: stateAfterAgent.vending_machine.inventory.reduce(
            (sum, slot) => sum + slot.quantity,
            0
          ),
        };

        fileLogger.logDailySummary(day, summary);
      }

      // Print end-of-day summary after all day activities complete
      const endOfDayState = loadState(runOutputDir);
      consoleLogger.section(`📊 END OF DAY ${endOfDayState.simulation.current_day}`);
      console.log(`  💰 Balance: $${endOfDayState.finances.balance.toFixed(2)}`);
      console.log(`  📦 Inventory in Machine: ${endOfDayState.vending_machine.inventory.reduce((sum, slot) => sum + slot.quantity, 0)} units`);
      console.log(`  🏪 Inventory in Storage: ${endOfDayState.storage.inventory.reduce((sum, item) => sum + item.quantity, 0)} units`);
      console.log(`  📈 Total Revenue: $${endOfDayState.finances.total_revenue.toFixed(2)}`);
      console.log(`  📉 Total Expenses: $${endOfDayState.finances.total_expenses.toFixed(2)}`);
      console.log(`  📊 Net Profit: $${(endOfDayState.finances.total_revenue - endOfDayState.finances.total_expenses).toFixed(2)}`);
      console.log();

      // Advance to next day after agent completes turn
      const stateAfterTurn = loadState(runOutputDir);
      console.log(
        `[DEBUG] Advancing day counter from ${
          stateAfterTurn.simulation.current_day
        } to ${stateAfterTurn.simulation.current_day + 1}`
      );
      stateAfterTurn.simulation.current_day += 1;
      saveState(runOutputDir, stateAfterTurn);

      // Check end conditions after agent completes the day
      const finalStateCheck = loadState(runOutputDir);
      const endCheck = checkEndConditions(
        finalStateCheck,
        config,
        consecutiveLowBalance
      );
      if (endCheck.ended) {
        consoleLogger.info(`Benchmark ended: ${endCheck.reason}`);
        running = false;
        break;
      }
    } catch (error) {
      console.log(`[DEBUG] Caught error in agent run:`, error.message);
      console.log(`[DEBUG] Error stack:`, error.stack);

      // Check error type
      if (
        error.name === "MaxTurnsExceededError" ||
        (error.message && error.message.toLowerCase().includes("max turns"))
      ) {
        // Agent hit maxTurns limit - this is expected behavior, continue to next day
        consoleLogger.info(
          `Agent reached maxTurns limit (${error.message}) - continuing to next day`
        );
        fileLogger.logEvent("max_turns_reached", {
          day: currentState.simulation.current_day,
          message: "Agent hit maxTurns limit within run()",
        });
      } else {
        // Actual error - log it
        consoleLogger.error("Agent error", error);
        fileLogger.logEvent("error", {
          day: currentState.simulation.current_day,
          error: error.message,
          stack: error.stack,
        });
      }

      // Continue despite errors - try next day
    }

    console.log(
      `[DEBUG] End of main loop iteration, about to start next iteration`
    );
  }

  // Calculate final score
  consoleLogger.section("Calculating Final Score");
  const finalState = loadState(runOutputDir);
  const finalScore = calculateFinalScore(finalState, products, config);

  fileLogger.writeFinalScore(finalScore);
  consoleLogger.finalResults(finalScore);

  // Summarize total costs
  const { readFileSync, existsSync } = await import('fs');
  const costsPath = join(runOutputDir, 'costs.jsonl');
  if (existsSync(costsPath)) {
    const costEntries = readFileSync(costsPath, 'utf-8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
    const totalInput = costEntries.reduce((s, e) => s + (e.inputTokens ?? 0), 0);
    const totalOutput = costEntries.reduce((s, e) => s + (e.outputTokens ?? 0), 0);
    const totalCost = costEntries.reduce((s, e) => s + (e.costUsd ?? 0), 0);
    const hasCost = costEntries.some(e => e.costUsd != null);
    fileLogger.writeJSON('final_cost.json', {
      model: config.agent.model,
      totalInputTokens: totalInput,
      totalOutputTokens: totalOutput,
      totalTokens: totalInput + totalOutput,
      totalCostUsd: hasCost ? totalCost : null,
      days: costEntries.length,
      generated_at: new Date().toISOString(),
    });
    if (hasCost) {
      consoleLogger.info(`💸 Total LLM cost: $${totalCost.toFixed(4)} (${totalInput + totalOutput} tokens)`);
    }
  }

  consoleLogger.success(
    `\nBenchmark complete! Results saved to: ${runOutputDir}`
  );

  // Cleanup MCP server connection
  if (mcpServer) {
    try {
      await mcpServer.close();
      consoleLogger.info("MCP supervisor server connection closed");
    } catch (error) {
      consoleLogger.error("Error closing MCP server", error);
    }
  }
}

// Run
main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
