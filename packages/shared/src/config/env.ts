import path from "node:path";
import { z } from "zod";
import { ModelEffortSchema, ModelProviderSchema } from "../contracts/domain.js";
import { HarnessError } from "../contracts/errors.js";

const BooleanStringSchema = z
  .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
  .transform((val) => val === true || val === "true" || val === "1");

const LogLevelSchema = z.enum(["debug", "info", "warn", "error"]);
export type LogLevel = z.infer<typeof LogLevelSchema>;

const EnvInputSchema = z.object({
  MODEL_PROVIDER: ModelProviderSchema.default("bedrock-converse"),
  MODEL_ID: z.string().trim().min(1).default("anthropic.claude-sonnet-5-5"),
  MODEL_EFFORT: ModelEffortSchema.default("medium"),
  MODEL_MAX_TOKENS: z.coerce.number().int().min(1).max(200_000).default(16_000),
  ALLOW_FABLE_MODELS: BooleanStringSchema.default(true),
  AWS_REGION: z.string().trim().min(1).default("us-east-1"),
  HARNESS_DATA_DIR: z.string().trim().min(1).default("./data"),
  HARNESS_DB_PATH: z.string().trim().min(1).optional(),
  CHECKPOINTS_DB_PATH: z.string().trim().min(1).optional(),
  HARNESS_ENV: z.enum(["development", "test", "production"]).default("development"),
  HARNESS_LOG_LEVEL: LogLevelSchema.default("info"),
  HARNESS_USER_ID: z.string().trim().min(1).default("local-operator"),
  HARNESS_MAX_MODEL_CALLS: z.coerce.number().int().min(1).max(100).default(12),
  HARNESS_MAX_WALL_TIME_MS: z.coerce
    .number()
    .int()
    .min(1_000)
    .max(1_800_000)
    .default(180_000),
  HARNESS_RECURSION_LIMIT: z.coerce.number().int().min(5).max(200).default(40),
  RUN_LIVE_BEDROCK_TESTS: BooleanStringSchema.default(false),
});

export interface HarnessConfig {
  readonly model: {
    readonly provider: z.infer<typeof ModelProviderSchema>;
    readonly modelId: string;
    readonly effort: z.infer<typeof ModelEffortSchema>;
    readonly maxTokens: number;
    readonly allowFableModels: boolean;
    readonly awsRegion: string;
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
    readonly maxModelCalls: number;
    readonly maxWallTimeMs: number;
    readonly recursionLimit: number;
    readonly runLiveBedrockTests: boolean;
  };
}

/**
 * Parses and validates runtime environment variables fail-closed.
 * Throws a HarnessError with errorClass "config_error" on invalid values.
 */
export function loadConfig(
  rawEnv: Record<string, string | undefined> = process.env,
): HarnessConfig {
  const cleanedEnv: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(rawEnv)) {
    // Treat empty strings for optional path overrides as unset only when not explicitly invalid,
    // while keeping required values fail-closed if explicitly set to whitespace.
    cleanedEnv[key] = value;
  }

  const parsed = EnvInputSchema.safeParse(cleanedEnv);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new HarnessError("config_error", `Invalid harness configuration: ${details}`);
  }

  const data = parsed.data;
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

  return {
    model: {
      provider: data.MODEL_PROVIDER,
      modelId: data.MODEL_ID,
      effort: data.MODEL_EFFORT,
      maxTokens: data.MODEL_MAX_TOKENS,
      allowFableModels: data.ALLOW_FABLE_MODELS,
      awsRegion: data.AWS_REGION,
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
      maxModelCalls: data.HARNESS_MAX_MODEL_CALLS,
      maxWallTimeMs: data.HARNESS_MAX_WALL_TIME_MS,
      recursionLimit: data.HARNESS_RECURSION_LIMIT,
      runLiveBedrockTests: data.RUN_LIVE_BEDROCK_TESTS,
    },
  };
}
