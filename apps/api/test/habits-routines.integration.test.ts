import { addDays } from "@tendril/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { loadOptionalEnvFile } from "../src/config.js";
import { runMigrations } from "../src/db/migrate.js";
import { createDbPool, type DbPool } from "../src/db/pool.js";

loadOptionalEnvFile();

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error("TEST_DATABASE_URL must be set in .env or environment to run API integration tests");
}

const TEST_CONFIG: AppConfig = {
  port: 3000,
  nodeEnv: "test",
  databaseUrl: testDatabaseUrl,
  appOrigin: "http://localhost:5173",
  sessionTtlHours: 168,
  trustProxy: 0,
};

describe("habits, routines, analytics, and exports API integration", () => {
  let pool: DbPool;

  beforeAll(async () => {
    pool = createDbPool(testDatabaseUrl);
    await runMigrations(pool);
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE TABLE users CASCADE");
  });

  afterAll(async () => {
    await pool.end();
  });

  async function signupAgent(email: string, displayName: string) {
    const app = createApp(pool, TEST_CONFIG);
    const agent = request.agent(app);
    const res = await agent.post("/api/auth/signup").send({
      email,
      password: "strong-password-123",
      displayName,
      timezone: "UTC",
    });
    expect(res.status).toBe(201);
    return { app, agent, user: res.body.user };
  }

  it("enforces habit validation, ownership isolation, countable logs, and archive rules", async () => {
    const { app, agent, user } = await signupAgent("owner@example.com", "Owner");
    const other = await signupAgent("other@example.com", "Other");
    const userToday: string = user.userToday;
    const tomorrow = addDays(userToday, 1);
    const yesterday = addDays(userToday, -1);

    // Reject binary habit with targetValue != 1
    const invalidBinary = await agent.post("/api/habits").send({
      name: "Bad Binary",
      colorKey: "sage",
      goalType: "binary",
      targetValue: 3,
    });
    expect(invalidBinary.status).toBe(400);

    // Malformed UUID returns 400
    const badUuid = await agent.patch("/api/habits/not-a-uuid").send({ name: "X" });
    expect(badUuid.status).toBe(400);
    expect(badUuid.body.code).toBe("INVALID_ID");

    // Create numeric countable habit
    const createRes = await agent.post("/api/habits").send({
      name: "Drink Water",
      colorKey: "sage",
      goalType: "numeric",
      targetValue: 8,
      goalUnit: "cups",
      scheduleType: "daily",
      allowPartialCredit: true,
    });
    expect(createRes.status).toBe(201);
    const habitId: string = createRes.body.habit.id;
    expect(createRes.body.effectiveSchedule.allowPartialCredit).toBe(true);

    // Another user cannot edit or delete this habit
    const crossUserPatch = await other.agent
      .patch(`/api/habits/${habitId}`)
      .send({ name: "Hijack" });
    expect(crossUserPatch.status).toBe(404);

    // Log 5/8 then 8/8 then 0 (deletes log row)
    const partialLog = await agent
      .put(`/api/habits/${habitId}/logs/${userToday}`)
      .send({ value: 5 });
    expect(partialLog.status).toBe(200);
    expect(partialLog.body.log.value).toBe(5);
    expect(partialLog.body.log.targetAtLog).toBe(8);

    const fullLog = await agent
      .put(`/api/habits/${habitId}/logs/${userToday}`)
      .send({ value: 8 });
    expect(fullLog.status).toBe(200);
    expect(fullLog.body.log.value).toBe(8);

    const zeroLog = await agent
      .put(`/api/habits/${habitId}/logs/${userToday}`)
      .send({ value: 0 });
    expect(zeroLog.status).toBe(200);
    expect(zeroLog.body.log).toBeNull();

    // Reject future and pre-creation dates
    const futureRes = await agent
      .put(`/api/habits/${habitId}/logs/${tomorrow}`)
      .send({ value: 1 });
    expect(futureRes.status).toBe(400);
    expect(futureRes.body.code).toBe("FUTURE_DATE_NOT_ALLOWED");

    const beforeCreatedRes = await agent
      .put(`/api/habits/${habitId}/logs/${yesterday}`)
      .send({ value: 1 });
    expect(beforeCreatedRes.status).toBe(400);
    expect(beforeCreatedRes.body.code).toBe("BEFORE_HABIT_CREATED");

    // Archive hides from default GET /api/habits and blocks future-after-archive writes
    const archiveRes = await agent
      .post(`/api/habits/${habitId}/archive`)
      .send({ archived: true });
    expect(archiveRes.status).toBe(200);
    expect(archiveRes.body.habit.archivedAt).toBe(userToday);

    const activeList = await agent.get("/api/habits");
    expect(activeList.status).toBe(200);
    expect(activeList.body.habits).toHaveLength(0);

    const archivedList = await agent.get("/api/habits?includeArchived=true");
    expect(archivedList.status).toBe(200);
    expect(archivedList.body.habits).toHaveLength(1);

    // Simulate habit archived yesterday -> logging today returns 409 HABIT_ARCHIVED
    await pool.query("UPDATE habits SET created_date = $2, archived_at = $3 WHERE id = $1", [
      habitId,
      addDays(userToday, -5),
      yesterday,
    ]);
    const logAfterArchive = await agent
      .put(`/api/habits/${habitId}/logs/${userToday}`)
      .send({ value: 2 });
    expect(logAfterArchive.status).toBe(409);
    expect(logAfterArchive.body.code).toBe("HABIT_ARCHIVED");

    // Restore and delete permanently
    const restoreRes = await agent
      .post(`/api/habits/${habitId}/archive`)
      .send({ archived: false });
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.body.habit.archivedAt).toBeNull();

    const delRes = await agent.delete(`/api/habits/${habitId}`);
    expect(delRes.status).toBe(204);

    const afterDelete = await request(app).get("/api/habits");
    expect(afterDelete.status).toBe(401);
  });

  it("preserves historical target_at_log and schedule history across edits and pauses", async () => {
    const { agent, user } = await signupAgent("history@example.com", "History");
    const userToday: string = user.userToday;
    const d1 = addDays(userToday, -2);
    const d2 = addDays(userToday, -1);

    const createRes = await agent.post("/api/habits").send({
      name: "Hydrate",
      colorKey: "sage",
      goalType: "numeric",
      targetValue: 4,
      goalUnit: "cups",
      scheduleType: "daily",
      allowPartialCredit: true,
    });
    const habitId: string = createRes.body.habit.id;

    // Anchor habit created_date and initial schedule 4 days ago, then log d1 and d2 at target=4
    await pool.query("UPDATE habits SET created_date = $2 WHERE id = $1", [habitId, d1]);
    await pool.query("UPDATE habit_schedules SET effective_from = $2 WHERE habit_id = $1", [
      habitId,
      d1,
    ]);
    await agent.put(`/api/habits/${habitId}/logs/${d1}`).send({ value: 4 });
    await agent.put(`/api/habits/${habitId}/logs/${d2}`).send({ value: 4 });

    // Edit habit today: raise target to 8, disable partial credit, and pause
    const patchRes = await agent.patch(`/api/habits/${habitId}`).send({
      targetValue: 8,
      allowPartialCredit: false,
      isPaused: true,
    });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.habit.targetValue).toBe(8);
    expect(patchRes.body.effectiveSchedule.paused).toBe(true);
    expect(patchRes.body.effectiveSchedule.allowPartialCredit).toBe(false);

    // Past logs retain target_at_log = 4 and keep the earlier streak intact
    const logsRes = await pool.query<{ log_date: string; value: number; target_at_log: number }>(
      "SELECT log_date, value, target_at_log FROM habit_logs WHERE habit_id = $1 ORDER BY log_date ASC",
      [habitId],
    );
    expect(logsRes.rows).toEqual([
      { log_date: d1, value: 4, target_at_log: 4 },
      { log_date: d2, value: 4, target_at_log: 4 },
    ]);

    // Streak summary keeps 2-day streak because today is paused
    expect(patchRes.body.streaks.currentStreak).toBe(2);
    expect(patchRes.body.streaks.longestStreak).toBe(2);
  });

  it("supports Tendril routines, reordering, shared completion, and Complete Remaining", async () => {
    const { agent, user } = await signupAgent("routines@example.com", "Routine User");
    const userToday: string = user.userToday;

    const hWater = await agent.post("/api/habits").send({
      name: "Water",
      colorKey: "sage",
      goalType: "numeric",
      targetValue: 8,
      goalUnit: "cups",
      scheduleType: "daily",
    });
    const hReview = await agent.post("/api/habits").send({
      name: "Review",
      colorKey: "cobalt",
      goalType: "binary",
      scheduleType: "daily",
    });
    const hStretch = await agent.post("/api/habits").send({
      name: "Stretch",
      colorKey: "amber",
      goalType: "binary",
      scheduleType: "daily",
    });

    const waterId: string = hWater.body.habit.id;
    const reviewId: string = hReview.body.habit.id;
    const stretchId: string = hStretch.body.habit.id;

    // Pause Stretch so Complete Remaining must skip it
    await agent.patch(`/api/habits/${stretchId}`).send({ isPaused: true });

    // Partial log 5/8 on standalone Water habit
    await agent.put(`/api/habits/${waterId}/logs/${userToday}`).send({ value: 5 });

    // Duplicate habit in routine is rejected
    const dupRoutine = await agent.post("/api/routines").send({
      name: "Invalid",
      habitIds: [waterId, waterId],
    });
    expect(dupRoutine.status).toBe(400);
    expect(dupRoutine.body.code).toBe("DUPLICATE_ROUTINE_HABIT");

    // Create Morning Tendril routine
    const routineRes = await agent.post("/api/routines").send({
      name: "Morning Tendril",
      description: "Daily kickoff",
      habitIds: [waterId, reviewId, stretchId],
    });
    expect(routineRes.status).toBe(201);
    const routineId: string = routineRes.body.routine.id;
    expect(routineRes.body.status.totalDueSteps).toBe(2);
    expect(routineRes.body.status.completedDueSteps).toBe(0);
    expect(routineRes.body.status.isComplete).toBe(false);

    // Reorder steps via PATCH (reversing water and review)
    const reorderRes = await agent.patch(`/api/routines/${routineId}`).send({
      habitIds: [reviewId, waterId, stretchId],
    });
    expect(reorderRes.status).toBe(200);
    expect(reorderRes.body.routine.steps.map((s: { habitId: string }) => s.habitId)).toEqual([
      reviewId,
      waterId,
      stretchId,
    ]);

    // Complete Remaining completes Water (8/8) and Review (1/1) while leaving paused Stretch unlogged
    const completeRes = await agent
      .post(`/api/routines/${routineId}/complete-remaining`)
      .send({});
    expect(completeRes.status).toBe(200);
    expect(completeRes.body.updatedHabitIds).toEqual([reviewId, waterId]);
    expect(completeRes.body.status.totalDueSteps).toBe(2);
    expect(completeRes.body.status.completedDueSteps).toBe(2);
    expect(completeRes.body.status.isComplete).toBe(true);

    const stretchLogs = await pool.query(
      "SELECT * FROM habit_logs WHERE habit_id = $1",
      [stretchId],
    );
    expect(stretchLogs.rows).toHaveLength(0);

    // Shared log is reflected on GET /api/habits as well
    const habitsList = await agent.get("/api/habits");
    const waterItem = habitsList.body.habits.find(
      (item: { habit: { id: string } }) => item.habit.id === waterId,
    );
    expect(waterItem.log.value).toBe(8);

    // Deleting the routine leaves habits intact
    const delRoutine = await agent.delete(`/api/routines/${routineId}`);
    expect(delRoutine.status).toBe(204);
    const afterDelHabits = await agent.get("/api/habits");
    expect(afterDelHabits.body.habits).toHaveLength(3);
  });

  it("computes 90-day demo analytics and exports JSON + formula-escaped CSV", async () => {
    const app = createApp(pool, TEST_CONFIG);
    const demoAgent = request.agent(app);

    const demoRes = await demoAgent.post("/api/demo").send({ timezone: "America/Toronto" });
    expect(demoRes.status).toBe(201);
    const userToday: string = demoRes.body.user.userToday;

    // Create a habit with a spreadsheet formula trigger and log it today
    const formulaHabit = await demoAgent.post("/api/habits").send({
      name: "=SUM(A1:A2)",
      colorKey: "rose",
      goalType: "binary",
      scheduleType: "daily",
    });
    expect(formulaHabit.status).toBe(201);
    await demoAgent
      .put(`/api/habits/${formulaHabit.body.habit.id}/logs/${userToday}`)
      .send({ value: 1 });

    const analyticsRes = await demoAgent.get("/api/analytics/overview?days=90");
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.endDate).toBe(userToday);
    expect(analyticsRes.body.heatmap).toHaveLength(90);
    expect(analyticsRes.body.weekdays).toHaveLength(7);
    expect(analyticsRes.body.habits).toHaveLength(6);

    const jsonRes = await demoAgent.get("/api/export/json");
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers["content-disposition"]).toContain("tendril-export.json");
    const parsedJson = JSON.parse(jsonRes.text);
    expect(parsedJson.habits).toHaveLength(6);
    expect(parsedJson.routines).toHaveLength(2);

    const csvRes = await demoAgent.get("/api/export/csv");
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers["content-disposition"]).toContain("tendril-logs.csv");
    expect(csvRes.text).toContain("log_date,habit_name,goal_type,value,target_at_log,goal_unit,status");
    expect(csvRes.text).toContain("'=SUM(A1:A2)");
  });
});
