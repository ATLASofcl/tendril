import { Router } from "express";
import type { DbPool } from "../db/pool.js";
import { requireAuth } from "../middleware/auth.js";
import { buildCsvExport, buildJsonExport, getAnalyticsOverview } from "../services/analyticsService.js";

export function createAnalyticsRouter(pool: DbPool): Router {
  const router = Router();

  router.get("/api/analytics/overview", requireAuth, async (req, res, next) => {
    try {
      const user = req.auth!.user;
      const rawDays = typeof req.query.days === "string" ? Number(req.query.days) : 365;
      const overview = await getAnalyticsOverview(pool, user.id, user.userToday, rawDays);
      res.json(overview);
    } catch (err) {
      next(err);
    }
  });

  router.get("/api/export/json", requireAuth, async (req, res, next) => {
    try {
      const json = await buildJsonExport(pool, req.auth!.user.id);
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="tendril-export.json"');
      res.send(json);
    } catch (err) {
      next(err);
    }
  });

  router.get("/api/export/csv", requireAuth, async (req, res, next) => {
    try {
      const csv = await buildCsvExport(pool, req.auth!.user.id);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="tendril-logs.csv"');
      res.send(csv);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
