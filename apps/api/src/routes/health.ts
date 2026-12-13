import { Router } from "express";
import type { HealthResponse } from "@tendril/shared";
import type { DbPool } from "../db/pool.js";

export function createHealthRouter(pool: DbPool): Router {
  const router = Router();

  router.get("/healthz", (_req, res) => {
    const body: HealthResponse = { status: "ok" };
    res.json(body);
  });

  router.get("/readyz", async (_req, res) => {
    try {
      await pool.query("SELECT 1");
      res.json({ status: "ready" });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });

  return router;
}
