import { Router } from "express";
import {
  archiveHabitInputSchema,
  createHabitInputSchema,
  updateHabitInputSchema,
  upsertHabitLogInputSchema,
} from "@tendril/shared";
import type { DbPool } from "../db/pool.js";
import { requireAuth } from "../middleware/auth.js";
import { parseUuidParam } from "../middleware/security.js";
import {
  createHabit,
  deleteHabit,
  listHabits,
  setHabitArchived,
  updateHabit,
  upsertHabitLog,
} from "../services/habitService.js";

export function createHabitsRouter(pool: DbPool): Router {
  const router = Router();

  router.get("/api/habits", requireAuth, async (req, res, next) => {
    try {
      const user = req.auth!.user;
      const date = typeof req.query.date === "string" ? req.query.date : user.userToday;
      const includeArchived = req.query.includeArchived === "true";
      const habits = await listHabits(pool, user.id, date, user.userToday, includeArchived);
      res.json({ date, habits });
    } catch (err) {
      next(err);
    }
  });

  router.post("/api/habits", requireAuth, async (req, res, next) => {
    try {
      const user = req.auth!.user;
      const input = createHabitInputSchema.parse(req.body);
      const habit = await createHabit(pool, user.id, user.userToday, input);
      res.status(201).json(habit);
    } catch (err) {
      next(err);
    }
  });

  router.patch("/api/habits/:id", requireAuth, async (req, res, next) => {
    try {
      const user = req.auth!.user;
      const habitId = parseUuidParam(req.params.id);
      const input = updateHabitInputSchema.parse(req.body);
      const habit = await updateHabit(pool, user.id, habitId, user.userToday, input);
      res.json(habit);
    } catch (err) {
      next(err);
    }
  });

  router.post("/api/habits/:id/archive", requireAuth, async (req, res, next) => {
    try {
      const user = req.auth!.user;
      const habitId = parseUuidParam(req.params.id);
      const input = archiveHabitInputSchema.parse(req.body);
      const habit = await setHabitArchived(pool, user.id, habitId, user.userToday, input.archived);
      res.json({ habit });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/api/habits/:id", requireAuth, async (req, res, next) => {
    try {
      const habitId = parseUuidParam(req.params.id);
      await deleteHabit(pool, req.auth!.user.id, habitId);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  router.put("/api/habits/:id/logs/:date", requireAuth, async (req, res, next) => {
    try {
      const user = req.auth!.user;
      const habitId = parseUuidParam(req.params.id);
      const logDate = String(req.params.date ?? "");
      const input = upsertHabitLogInputSchema.parse(req.body);
      const result = await upsertHabitLog(
        pool,
        user.id,
        habitId,
        logDate,
        user.userToday,
        input.value,
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
