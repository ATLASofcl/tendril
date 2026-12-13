import {
  buildHeatmapWindowStart,
  calculateDailyHeatmap,
  calculateHabitStreaks,
  calculateWeekdayConsistency,
  serializeCsvExport,
  serializeJsonExport,
  type AnalyticsOverview,
  type CsvLogExportRow,
  type GoalType,
  type LogStatus,
  type RoutineRecord,
  type RoutineStepRecord,
} from "@tendril/shared";
import type { DbPool } from "../db/pool.js";
import { AppError } from "../middleware/security.js";
import { fetchUserHabitDataset } from "./habitService.js";

interface ExportUserRow {
  id: string;
  email: string | null;
  display_name: string;
  timezone: string;
}

interface ExportCsvDbRow {
  log_date: string;
  habit_name: string;
  goal_type: GoalType;
  value: number;
  target_at_log: number;
  goal_unit: string | null;
  status: LogStatus;
}

interface RoutineDbRow {
  id: string;
  name: string;
  description: string | null;
}

interface RoutineStepDbRow {
  routine_id: string;
  habit_id: string;
  position: number;
}

export async function getAnalyticsOverview(
  pool: DbPool,
  userId: string,
  userToday: string,
  days = 365,
): Promise<AnalyticsOverview> {
  if (!Number.isInteger(days) || days < 1 || days > 366) {
    throw new AppError(400, "INVALID_WINDOW", "Analytics window days must be between 1 and 366");
  }

  const startDate = buildHeatmapWindowStart(userToday, days);
  const dataset = await fetchUserHabitDataset(pool, userId, true);

  return {
    startDate,
    endDate: userToday,
    heatmap: calculateDailyHeatmap(
      dataset.habits,
      dataset.schedulesByHabit,
      dataset.logsByHabit,
      startDate,
      userToday,
    ),
    weekdays: calculateWeekdayConsistency(
      dataset.habits,
      dataset.schedulesByHabit,
      dataset.logsByHabit,
      startDate,
      userToday,
    ),
    habits: dataset.habits.map((habit) =>
      calculateHabitStreaks(
        habit,
        dataset.schedulesByHabit.get(habit.id) ?? [],
        dataset.logsByHabit.get(habit.id) ?? [],
        userToday,
      ),
    ),
  };
}

export async function buildJsonExport(pool: DbPool, userId: string): Promise<string> {
  const userRes = await pool.query<ExportUserRow>(
    "SELECT id, email, display_name, timezone FROM users WHERE id = $1",
    [userId],
  );
  const user = userRes.rows[0];
  if (!user) {
    throw new AppError(404, "USER_NOT_FOUND", "User not found");
  }

  const dataset = await fetchUserHabitDataset(pool, userId, true);
  const routinesRes = await pool.query<RoutineDbRow>(
    "SELECT id, name, description FROM routines WHERE user_id = $1 ORDER BY created_at ASC, id ASC",
    [userId],
  );
  const stepsRes = await pool.query<RoutineStepDbRow>(
    `
      SELECT rs.routine_id, rs.habit_id, rs.position
      FROM routine_steps rs
      JOIN routines r ON r.id = rs.routine_id
      WHERE r.user_id = $1
      ORDER BY rs.position ASC
    `,
    [userId],
  );

  const stepsByRoutine = new Map<string, RoutineStepRecord[]>();
  for (const row of stepsRes.rows) {
    const list = stepsByRoutine.get(row.routine_id) ?? [];
    list.push({
      routineId: row.routine_id,
      habitId: row.habit_id,
      position: row.position,
    });
    stepsByRoutine.set(row.routine_id, list);
  }

  const routines: RoutineRecord[] = routinesRes.rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    steps: stepsByRoutine.get(r.id) ?? [],
  }));

  return serializeJsonExport({
    exportedAt: new Date().toISOString(),
    user: {
      id: user.id,
      email: user.email,
      displayName: user.display_name,
      timezone: user.timezone,
    },
    habits: dataset.habits.map((habit) => ({
      ...habit,
      schedules: dataset.schedulesByHabit.get(habit.id) ?? [],
      logs: (dataset.logsByHabit.get(habit.id) ?? []).map((l) => ({
        id: l.id,
        logDate: l.logDate,
        value: l.value,
        targetAtLog: l.targetAtLog,
        status: l.status,
      })),
    })),
    routines,
  });
}

export async function buildCsvExport(pool: DbPool, userId: string): Promise<string> {
  const rowsRes = await pool.query<ExportCsvDbRow>(
    `
      SELECT
        l.log_date,
        h.name AS habit_name,
        h.goal_type,
        l.value,
        l.target_at_log,
        h.goal_unit,
        l.status
      FROM habit_logs l
      JOIN habits h ON h.id = l.habit_id
      WHERE h.user_id = $1
      ORDER BY l.log_date DESC, h.name ASC
    `,
    [userId],
  );

  const rows: CsvLogExportRow[] = rowsRes.rows.map((row) => ({
    logDate: row.log_date,
    habitName: row.habit_name,
    goalType: row.goal_type,
    value: row.value,
    targetAtLog: row.target_at_log,
    goalUnit: row.goal_unit,
    status: row.status,
  }));

  return serializeCsvExport(rows);
}
