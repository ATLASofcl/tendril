import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const DEFAULT_ROOT_ENV_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../.env",
);

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().trim().min(1, "DATABASE_URL is required"),
  APP_ORIGIN: z.string().trim().url().default("http://localhost:5173"),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(8760).default(168),
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).optional(),
});

export interface AppConfig {
  readonly port: number;
  readonly nodeEnv: "development" | "test" | "production";
  readonly databaseUrl: string;
  readonly appOrigin: string;
  readonly sessionTtlHours: number;
  readonly trustProxy: number;
}

export function loadOptionalEnvFile(envPath = DEFAULT_ROOT_ENV_PATH): void {
  if (existsSync(envPath)) {
    process.loadEnvFile(envPath);
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  loadOptionalEnvFile();
  const parsed = envSchema.parse(env);
  const trustProxy = parsed.TRUST_PROXY ?? (parsed.NODE_ENV === "production" ? 1 : 0);
  return {
    port: parsed.PORT,
    nodeEnv: parsed.NODE_ENV,
    databaseUrl: parsed.DATABASE_URL,
    appOrigin: parsed.APP_ORIGIN,
    sessionTtlHours: parsed.SESSION_TTL_HOURS,
    trustProxy,
  };
}
