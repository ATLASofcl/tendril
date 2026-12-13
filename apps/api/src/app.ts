import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cookieParser from "cookie-parser";
import express, { type Express } from "express";
import helmet from "helmet";
import type { AppConfig } from "./config.js";
import type { DbPool } from "./db/pool.js";
import { attachAuth } from "./middleware/auth.js";
import { createHttpLogger, createLogger } from "./middleware/logger.js";
import { AppError, errorHandler, originCsrfGuard } from "./middleware/security.js";
import { createAnalyticsRouter } from "./routes/analytics.js";
import { createAuthRouter, type AuthRouterOptions } from "./routes/auth.js";
import { createHabitsRouter } from "./routes/habits.js";
import { createHealthRouter } from "./routes/health.js";
import { createRoutinesRouter } from "./routes/routines.js";

const DEFAULT_WEB_DIST_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../apps/web/dist",
);

export interface CreateAppOptions extends AuthRouterOptions {
  readonly webDistDir?: string;
}

export function createApp(
  pool: DbPool,
  config: AppConfig,
  options: CreateAppOptions = {},
): Express {
  const app = express();
  const logger = createLogger(config.nodeEnv);

  app.set("trust proxy", config.trustProxy);
  app.use(helmet());
  app.use(createHttpLogger(logger));
  app.use(cookieParser());
  app.use(express.json({ limit: "1mb" }));

  const allowedOrigins = [config.appOrigin, `http://localhost:${config.port}`];
  app.use(originCsrfGuard(allowedOrigins, config.nodeEnv === "production"));
  app.use(attachAuth(pool));

  app.use(createHealthRouter(pool));
  app.use(createAuthRouter(pool, config, options));
  app.use(createHabitsRouter(pool));
  app.use(createRoutinesRouter(pool));
  app.use(createAnalyticsRouter(pool));

  const webDistDir = options.webDistDir ?? DEFAULT_WEB_DIST_DIR;
  if (config.nodeEnv === "production" && existsSync(webDistDir)) {
    app.use(express.static(webDistDir));
    app.use((req, res, next) => {
      if (req.method !== "GET" || req.path.startsWith("/api")) {
        next();
        return;
      }
      res.sendFile(path.join(webDistDir, "index.html"));
    });
  }

  app.use((_req, _res, next) => {
    next(new AppError(404, "NOT_FOUND", "Endpoint not found"));
  });
  app.use(errorHandler);

  return app;
}
