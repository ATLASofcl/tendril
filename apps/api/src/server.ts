import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDbPool } from "./db/pool.js";
import { createLogger } from "./middleware/logger.js";
import { cleanupExpiredDemos } from "./services/demoService.js";

const DEMO_CLEANUP_INTERVAL_MS = 30 * 60 * 1000;

const config = loadConfig();
const logger = createLogger(config.nodeEnv);
const pool = createDbPool(config.databaseUrl);
const app = createApp(pool, config);

const server = app.listen(config.port, () => {
  logger.info({ port: config.port, env: config.nodeEnv }, "Tendril API listening");
});

const cleanupTimer = setInterval(() => {
  cleanupExpiredDemos(pool, 100)
    .then((deletedCount) => {
      if (deletedCount > 0) {
        logger.info({ deletedCount }, "demo.cleanup");
      }
    })
    .catch((err: unknown) => {
      logger.error({ err }, "demo.cleanup.error");
    });
}, DEMO_CLEANUP_INTERVAL_MS);
cleanupTimer.unref();

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, "Shutting down Tendril API");
  clearInterval(cleanupTimer);
  await new Promise<void>((resolve, reject) => {
    server.close((err) => {
      if (err) {
        reject(err);
        return;
      }
      resolve();
    });
  });
  await pool.end();
}

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    shutdown(signal)
      .then(() => {
        process.exit(0);
      })
      .catch((err: unknown) => {
        logger.error({ err }, "Shutdown failed");
        process.exit(1);
      });
  });
}
