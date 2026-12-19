import path from "node:path";
import { z } from "zod";
import {
  ModelEffortSchema,
  ModelProviderSchema,
  VariantSchema,
} from "../contracts/domain.js";
import { HarnessError } from "../contracts/errors.js";

const BooleanStringSchema = z
  .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
  .transform((val) => val === true || val === "true" || val === "1");

const LogLevelSchema = z.enum(["debug", "info", "warn", "error"]);
export type LogLevel = z.infer<typeof LogLevelSchema>;

const DEV_GATEWAY_HOST_TOKEN = "dev-host-gateway-token";
const DEV_GATEWAY_WORKER_TOKEN = "dev-worker-gateway-token";
const DEV_GATEWAY_GRANT_SECRET = "dev-grant-signing-secret";
const DEV_CODEMODE_WORKER_TOKEN = "dev-host-worker-token";
const DEV_LITELLM_API_KEY = "sk-litellm-local-dev";

const EnvInputSchema = z.object({
  MODEL_PROVIDER: ModelProviderSchema.default("litellm"),
  LITELLM_BASE_URL: z.string().url().default("http://127.0.0.1:4000/v1"),
  LITELLM_API_KEY: z.string().trim().min(1).default(DEV_LITELLM_API_KEY),
  LITELLM_MODEL: z.string().trim().min(1).optional(),
  MODEL_ID: z.string().trim().min(1).optional(),
  MODEL_EFFORT: ModelEffortSchema.default("medium"),
  MODEL_MAX_TOKENS: z.coerce.number().int().min(1).max(200_000).default(16_000),
  ALLOW_FABLE_MODELS: BooleanStringSchema.default(true),
  HARNESS_DATA_DIR: z.string().trim().min(1).default("./data"),
  HARNESS_DB_PATH: z.string().trim().min(1).optional(),
  CHECKPOINTS_DB_PATH: z.string().trim().min(1).optional(),
  HARNESS_ENV: z.enum(["development", "test", "production"]).default("development"),
  HARNESS_LOG_LEVEL: LogLevelSchema.default("info"),
  HARNESS_USER_ID: z.string().trim().min(1).default("local-operator"),
  HARNESS_DEFAULT_VARIANT: VariantSchema.default("C_codemode"),
  HARNESS_MAX_MODEL_CALLS: z.coerce.number().int().min(1).max(100).default(12),
  HARNESS_MAX_CODE_EXECUTIONS: z.coerce.number().int().min(1).max(30).default(6),
  HARNESS_MAX_CORRECTIONS: z.coerce.number().int().min(0).max(10).default(2),
  HARNESS_MAX_WALL_TIME_MS: z.coerce
    .number()
    .int()
    .min(1_000)
    .max(1_800_000)
    .default(180_000),
  HARNESS_RECURSION_LIMIT: z.coerce.number().int().min(5).max(200).default(40),
  GATEWAY_PORT: z.coerce.number().int().min(1).max(65535).default(7100),
  GATEWAY_URL: z.string().url().default("http://127.0.0.1:7100/mcp"),
  GATEWAY_HOST_TOKEN: z.string().trim().min(1).default(DEV_GATEWAY_HOST_TOKEN),
  GATEWAY_WORKER_TOKEN: z.string().trim().min(1).default(DEV_GATEWAY_WORKER_TOKEN),
  GATEWAY_GRANT_SECRET: z.string().trim().min(1).default(DEV_GATEWAY_GRANT_SECRET),
  CODEMODE_WORKER_URL: z.string().url().default("http://127.0.0.1:8787/mcp"),
  CODEMODE_WORKER_TOKEN: z.string().trim().min(1).default(DEV_CODEMODE_WORKER_TOKEN),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  API_CORS_ORIGINS: z
    .string()
    .trim()
    .default("http://localhost:5173,http://127.0.0.1:5173"),
  RUN_LIVE_LITELLM_TESTS: BooleanStringSchema.default(false),
});

export interface HarnessConfig {
  readonly model: {
    readonly provider: z.infer<typeof ModelProviderSchema>;
    readonly baseUrl: string;
    readonly apiKey: string;
    readonly modelId: string;
    readonly effort: z.infer<typeof ModelEffortSchema>;
    readonly maxTokens: number;
    readonly allowFableModels: boolean;
  };
  readonly persistence: {
    readonly dataDir: string;
    readonly harnessDbPath: string;
    readonly checkpointsDbPath: string;
  };
  readonly runtime: {
    readonly env: "development" | "test" | "production";
    readonly logLevel: LogLevel;
    readonly userId: string;
    readonly defaultVariant: z.infer<typeof VariantSchema>;
    readonly maxModelCalls: number;
    readonly maxCodeExecutions: number;
    readonly maxCorrections: number;
    readonly maxWallTimeMs: number;
    readonly recursionLimit: number;
    readonly runLiveLitellmTests: boolean;
  };
  readonly mcp: {
    readonly gatewayPort: number;
    readonly gatewayUrl: string;
    readonly gatewayHostToken: string;
    readonly gatewayWorkerToken: string;
    readonly gatewayGrantSecret: string;
    readonly codemodeWorkerUrl: string;
    readonly codemodeWorkerToken: string;
  };
  readonly api: {
    readonly port: number;
    readonly corsOrigins: readonly string[];
  };
}

/**
 * Parses and validates runtime environment variables fail-closed.
 * Throws a HarnessError with errorClass "config_error" on invalid values or insecure production defaults.
 */
export function loadConfig(
  rawEnv: Record<string, string | undefined> = process.env,
): HarnessConfig {
  const parsed = EnvInputSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new HarnessError("config_error", `Invalid harness configuration: ${details}`);
  }

  const data = parsed.data;
  const effectiveModelId = data.LITELLM_MODEL ?? data.MODEL_ID ?? "codeonthefly-default";

  if (data.HARNESS_ENV === "production") {
    const insecureDefaults: string[] = [];
    if (data.GATEWAY_HOST_TOKEN === DEV_GATEWAY_HOST_TOKEN) {
      insecureDefaults.push("GATEWAY_HOST_TOKEN");
    }
    if (data.GATEWAY_WORKER_TOKEN === DEV_GATEWAY_WORKER_TOKEN) {
      insecureDefaults.push("GATEWAY_WORKER_TOKEN");
    }
    if (data.GATEWAY_GRANT_SECRET === DEV_GATEWAY_GRANT_SECRET) {
      insecureDefaults.push("GATEWAY_GRANT_SECRET");
    }
    if (data.CODEMODE_WORKER_TOKEN === DEV_CODEMODE_WORKER_TOKEN) {
      insecureDefaults.push("CODEMODE_WORKER_TOKEN");
    }
    if (insecureDefaults.length > 0) {
      throw new HarnessError(
        "config_error",
        `Production environment requires overriding dev defaults for: ${insecureDefaults.join(", ")}`,
      );
    }
  }

  const dataDir = path.resolve(data.HARNESS_DATA_DIR);
  const harnessDbPath =
    data.HARNESS_DB_PATH !== undefined
      ? data.HARNESS_DB_PATH === ":memory:"
        ? ":memory:"
        : path.resolve(data.HARNESS_DB_PATH)
      : path.join(dataDir, "harness.db");

  const checkpointsDbPath =
    data.CHECKPOINTS_DB_PATH !== undefined
      ? data.CHECKPOINTS_DB_PATH === ":memory:"
        ? ":memory:"
        : path.resolve(data.CHECKPOINTS_DB_PATH)
      : path.join(dataDir, "checkpoints.db");

  if (harnessDbPath !== ":memory:" && harnessDbPath === checkpointsDbPath) {
    throw new HarnessError(
      "config_error",
      "HARNESS_DB_PATH and CHECKPOINTS_DB_PATH must be separate SQLite database files",
    );
  }

  const corsOrigins = data.API_CORS_ORIGINS.split(",")
    .map((o) => o.trim())
    .filter((o) => o.length > 0);

  return {
    model: {
      provider: data.MODEL_PROVIDER,
      baseUrl: data.LITELLM_BASE_URL,
      apiKey: data.LITELLM_API_KEY,
      modelId: effectiveModelId,
      effort: data.MODEL_EFFORT,
      maxTokens: data.MODEL_MAX_TOKENS,
      allowFableModels: data.ALLOW_FABLE_MODELS,
    },
    persistence: {
      dataDir,
      harnessDbPath,
      checkpointsDbPath,
    },
    runtime: {
      env: data.HARNESS_ENV,
      logLevel: data.HARNESS_LOG_LEVEL,
      userId: data.HARNESS_USER_ID,
      defaultVariant: data.HARNESS_DEFAULT_VARIANT,
      maxModelCalls: data.HARNESS_MAX_MODEL_CALLS,
      maxCodeExecutions: data.HARNESS_MAX_CODE_EXECUTIONS,
      maxCorrections: data.HARNESS_MAX_CORRECTIONS,
      maxWallTimeMs: data.HARNESS_MAX_WALL_TIME_MS,
      recursionLimit: data.HARNESS_RECURSION_LIMIT,
      runLiveLitellmTests: data.RUN_LIVE_LITELLM_TESTS,
    },
    mcp: {
      gatewayPort: data.GATEWAY_PORT,
      gatewayUrl: data.GATEWAY_URL,
      gatewayHostToken: data.GATEWAY_HOST_TOKEN,
      gatewayWorkerToken: data.GATEWAY_WORKER_TOKEN,
      gatewayGrantSecret: data.GATEWAY_GRANT_SECRET,
      codemodeWorkerUrl: data.CODEMODE_WORKER_URL,
      codemodeWorkerToken: data.CODEMODE_WORKER_TOKEN,
    },
    api: {
      port: data.API_PORT,
      corsOrigins,
    },
  };
}
