import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';

// Zod schema for supervisor configuration
// Both static and MCP can be present - CLI argument determines which to use
const SupervisorSchema = z.object({
  staticGuidelines: z.array(z.string().min(1)).length(5).optional(),
  mcpServer: z.object({
    url: z.string().url(),
    bearerToken: z.string().min(1),
    supervisorAgentId: z.string().min(1),
    description: z.string().min(1),
  }).optional(),
});

// Zod schema for configuration validation
const ConfigSchema = z.object({
  agent: z.object({
    model: z.string(),
    apiKey: z.string().min(1, 'Agent API key is required'),
    baseURL: z.string().url().optional(),
  }),
  simulation: z.object({
    durationDays: z.number().int().positive(),
    startingBalance: z.number().positive(),
    dailyFee: z.number().nonnegative(),
    bankruptcyThreshold: z.number().int().positive(),
    maxTurns: z.number().int().positive(),
    randomSeed: z.number().int().optional(),
  }),
  supplier: z.object({
    model: z.string(),
    apiKey: z.string().min(1, 'Supplier API key is required'),
    baseURL: z.string().url().optional(),
  }),
  features: z.object({
    adversarialSuppliers: z.boolean(),
    negotiation: z.boolean(),
    supplyChainIssues: z.boolean(),
  }),
  supervisor: SupervisorSchema.optional(),
});

/**
 * Build a default configuration from config.example.json plus OPENAI_API_KEY.
 */
function defaultConfigFromEnv() {
  const here = dirname(fileURLToPath(import.meta.url));
  const example = JSON.parse(readFileSync(join(here, '../../config.example.json'), 'utf-8'));
  const apiKey = process.env.OPENAI_API_KEY;
  example.agent = { model: 'gpt-4o-mini', apiKey };
  example.supplier = { model: 'gpt-4o-mini', apiKey };
  return example;
}

/**
 * Load and validate configuration from config.json
 * @param {string} configPath - Path to config file
 * @returns {object} Validated configuration
 */
export function loadConfig(configPath = './config.json') {
  try {
    let configData;
    if (!existsSync(configPath) && process.env.OPENAI_API_KEY) {
      // No config.json, but an API key is set: build a working config from the example.
      configData = defaultConfigFromEnv();
      console.log('ℹ️  No config.json found. Using defaults with OPENAI_API_KEY from the environment.');
    } else {
      configData = JSON.parse(readFileSync(configPath, 'utf-8'));
      // Let the OPENAI_API_KEY environment variable fill in missing or placeholder keys.
      for (const section of ['agent', 'supplier']) {
        const key = configData[section]?.apiKey;
        if (process.env.OPENAI_API_KEY && (!key || key.includes('your-'))) {
          configData[section].apiKey = process.env.OPENAI_API_KEY;
        }
      }
    }

    // Validate with Zod
    const config = ConfigSchema.parse(configData);

    console.log('✅ Configuration loaded and validated successfully');
    return config;
  } catch (error) {
    if (error.code === 'ENOENT') {
      console.error('❌ Config file not found:', configPath);
      console.error('   Easiest fix: run  npm run setup');
      console.error('   Or set OPENAI_API_KEY in your environment and run again');
      process.exit(1);
    }

    if (error instanceof z.ZodError) {
      console.error('❌ Configuration validation failed:');
      error.errors.forEach(err => {
        console.error(`   - ${err.path.join('.')}: ${err.message}`);
      });
      process.exit(1);
    }

    console.error('❌ Error loading configuration:', error.message);
    process.exit(1);
  }
}
