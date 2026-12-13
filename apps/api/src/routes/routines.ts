import { Router } from "express";
import {
  completeRemainingInputSchema,
  createRoutineInputSchema,
  updateRoutineInputSchema,
} from "@tendril/shared";
import type { DbPool } from "../db/pool.js";
import { requireAuth } from "../middleware/auth.js";
import { parseUuidParam } from "../middleware/security.js";
import {
  completeRemainingRoutineSteps,
  createRoutine,
  deleteRoutine,
  listRoutines,
  updateRoutine,
} from "../services/routineService.js";

export function createRoutinesRouter(pool: DbPool): Router {
  const router = Router();

  router.get("/api/routines", requireAuth, async (req, res, next) => {
    try {
      const user = req.auth!.user;
      const date = typeof req.query.date === "string" ? req.query.date : user.userToday;
      const routines = await listRoutines(pool, user.id, date);
      res.json({ date, routines });
    } catch (err) {
      next(err);
    }
  });

  router.post("/api/routines", requireAuth, async (req, res, next) => {
    try {
      const user = req.auth!.user;
      const input = createRoutineInputSchema.parse(req.body);
      const routine = await createRoutine(pool, user.id, user.userToday, input);
      res.status(201).json(routine);
    } catch (err) {
      next(err);
    }
  });

  router.patch("/api/routines/:id", requireAuth, async (req, res, next) => {
    try {
      const user = req.auth!.user;
      const routineId = parseUuidParam(req.params.id);
      const input = updateRoutineInputSchema.parse(req.body);
      const routine = await updateRoutine(pool, user.id, routineId, user.userToday, input);
      res.json(routine);
    } catch (err) {
      next(err);
    }
  });

  router.delete("/api/routines/:id", requireAuth, async (req, res, next) => {
    try {
      const routineId = parseUuidParam(req.params.id);
      await deleteRoutine(pool, req.auth!.user.id, routineId);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  router.post("/api/routines/:id/complete-remaining", requireAuth, async (req, res, next) => {
    try {
      const user = req.auth!.user;
      const routineId = parseUuidParam(req.params.id);
      const input = completeRemainingInputSchema.parse(req.body ?? {});
      const targetDate = input.date ?? user.userToday;
      const result = await completeRemainingRoutineSteps(
        pool,
        user.id,
        routineId,
        targetDate,
        user.userToday,
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
