import {
  calculateHabitStreaks,
  isValidDateString,
  resolveEffectiveSchedule,
  type CreateHabitInput,
  type EffectiveScheduleResult,
  type GoalType,
  type HabitLogRecord,
  type HabitRecord,
  type HabitScheduleRecord,
  type HabitStreakSummary,
  type LogStatus,
  type ScheduleType,
  type UpdateHabitInput,
} from "@tendril/shared";
import { withTransaction, type DbPool, type Queryable } from "../db/pool.js";
import { AppError } from "../middleware/security.js";

interface HabitDbRow {
  id: string;
  name: string;
  description: string | null;
  color_key: string;
  icon_key: string | null;
  goal_type: GoalType;
  target_value: number;
  goal_unit: string | null;
  created_date: string;
  archived_at: string | null;
}

interface HabitScheduleDbRow {
  id: string;
  habit_id: string;
  effective_from: string;
  schedule_type: ScheduleType;
  weekdays_mask: number;
  weekly_target: number | null;
  is_paused: boolean;
  allow_partial_credit: boolean;
}

interface HabitLogDbRow {
  id: string;
  habit_id: string;
  log_date: string;
  value: number;
  target_at_log: number;
  status: LogStatus;
}

export interface HabitWithContext {
  readonly habit: HabitRecord;
  readonly effectiveSchedule: EffectiveScheduleResult;
  readonly log: HabitLogRecord | null;
  readonly streaks: HabitStreakSummary;
}

export interface UserHabitDataset {
  readonly habits: HabitRecord[];
  readonly schedulesByHabit: Map<string, HabitScheduleRecord[]>;
  readonly logsByHabit: Map<string, HabitLogRecord[]>;
}

export function mapHabitRow(row: HabitDbRow): HabitRecord {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    colorKey: row.color_key,
    iconKey: row.icon_key,
    goalType: row.goal_type,
    targetValue: row.target_value,
    goalUnit: row.goal_unit,
    createdDate: row.created_date,
    archivedAt: row.archived_at,
  };
}

export function mapScheduleRow(row: HabitScheduleDbRow): HabitScheduleRecord {
  return {
    id: row.id,
    habitId: row.habit_id,
    effectiveFrom: row.effective_from,
    scheduleType: row.schedule_type,
    weekdaysMask: row.weekdays_mask,
    weeklyTarget: row.weekly_target,
    isPaused: row.is_paused,
    allowPartialCredit: row.allow_partial_credit,
  };
}

export function mapLogRow(row: HabitLogDbRow): HabitLogRecord {
  return {
    id: row.id,
    habitId: row.habit_id,
    logDate: row.log_date,
    value: row.value,
    targetAtLog: row.target_at_log,
    status: row.status,
  };
}

export async function fetchUserHabitDataset(
  db: Queryable,
  userId: string,
  includeArchived: boolean,
): Promise<UserHabitDataset> {
  const archiveClause = includeArchived ? "" : "AND archived_at IS NULL";
  const habitsRes = await db.query<HabitDbRow>(
    `
      SELECT
        id, name, description, color_key, icon_key,
        goal_type, target_value, goal_unit, created_date, archived_at
      FROM habits
      WHERE user_id = $1 ${archiveClause}
      ORDER BY created_at ASC, id ASC
    `,
    [userId],
  );

  const schedulesRes = await db.query<HabitScheduleDbRow>(
    `
      SELECT
        s.id, s.habit_id, s.effective_from, s.schedule_type,
        s.weekdays_mask, s.weekly_target, s.is_paused, s.allow_partial_credit
      FROM habit_schedules s
      JOIN habits h ON h.id = s.habit_id
      WHERE h.user_id = $1 ${includeArchived ? "" : "AND h.archived_at IS NULL"}
      ORDER BY s.effective_from ASC
    `,
    [userId],
  );

  const logsRes = await db.query<HabitLogDbRow>(
    `
      SELECT l.id, l.habit_id, l.log_date, l.value, l.target_at_log, l.status
      FROM habit_logs l
      JOIN habits h ON h.id = l.habit_id
      WHERE h.user_id = $1 ${includeArchived ? "" : "AND h.archived_at IS NULL"}
      ORDER BY l.log_date ASC
    `,
    [userId],
  );

  const schedulesByHabit = new Map<string, HabitScheduleRecord[]>();
  for (const row of schedulesRes.rows) {
    const list = schedulesByHabit.get(row.habit_id) ?? [];
    list.push(mapScheduleRow(row));
    schedulesByHabit.set(row.habit_id, list);
  }

  const logsByHabit = new Map<string, HabitLogRecord[]>();
  for (const row of logsRes.rows) {
    const list = logsByHabit.get(row.habit_id) ?? [];
    list.push(mapLogRow(row));
    logsByHabit.set(row.habit_id, list);
  }

  return {
    habits: habitsRes.rows.map(mapHabitRow),
    schedulesByHabit,
    logsByHabit,
  };
}

function buildHabitContext(
  habit: HabitRecord,
  schedules: readonly HabitScheduleRecord[],
  logs: readonly HabitLogRecord[],
  date: string,
  userToday: string,
): HabitWithContext {
  return {
    habit,
    effectiveSchedule: resolveEffectiveSchedule(habit, schedules, date),
    log: logs.find((entry) => entry.logDate === date) ?? null,
    streaks: calculateHabitStreaks(habit, schedules, logs, userToday),
  };
}

export async function listHabits(
  pool: DbPool,
  userId: string,
  date: string,
  userToday: string,
  includeArchived = false,
): Promise<HabitWithContext[]> {
  if (!isValidDateString(date)) {
    throw new AppError(400, "INVALID_DATE", "Expected valid date in YYYY-MM-DD format");
  }
  const dataset = await fetchUserHabitDataset(pool, userId, includeArchived);
  return dataset.habits.map((habit) =>
    buildHabitContext(
      habit,
      dataset.schedulesByHabit.get(habit.id) ?? [],
      dataset.logsByHabit.get(habit.id) ?? [],
      date,
      userToday,
    ),
  );
}

export async function createHabit(
  pool: DbPool,
  userId: string,
  userToday: string,
  input: CreateHabitInput,
): Promise<HabitWithContext> {
  const targetValue = input.goalType === "binary" ? 1 : input.targetValue;
  const goalUnit = input.goalType === "binary" ? null : (input.goalUnit ?? null);
  const weekdaysMask = input.scheduleType === "daily" ? 127 : input.weekdaysMask;
  const allowPartialCredit = input.goalType === "binary" ? false : input.allowPartialCredit;

  return withTransaction(pool, async (client) => {
    const habitRes = await client.query<HabitDbRow>(
      `
        INSERT INTO habits (
          user_id, name, description, color_key, icon_key,
          goal_type, target_value, goal_unit, created_date
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING
          id, name, description, color_key, icon_key,
          goal_type, target_value, goal_unit, created_date, archived_at
      `,
      [
        userId,
        input.name,
        input.description ?? null,
        input.colorKey,
        input.iconKey ?? null,
        input.goalType,
        targetValue,
        goalUnit,
        userToday,
      ],
    );
    const habit = mapHabitRow(habitRes.rows[0]!);

    const schedRes = await client.query<HabitScheduleDbRow>(
      `
        INSERT INTO habit_schedules (
          habit_id, effective_from, schedule_type, weekdays_mask, is_paused, allow_partial_credit
        )
        VALUES ($1, $2, $3, $4, false, $5)
        RETURNING
          id, habit_id, effective_from, schedule_type,
          weekdays_mask, weekly_target, is_paused, allow_partial_credit
      `,
      [habit.id, userToday, input.scheduleType, weekdaysMask, allowPartialCredit],
    );
    const schedule = mapScheduleRow(schedRes.rows[0]!);

    return buildHabitContext(habit, [schedule], [], userToday, userToday);
  });
}

export async function updateHabit(
  pool: DbPool,
  userId: string,
  habitId: string,
  userToday: string,
  input: UpdateHabitInput,
): Promise<HabitWithContext> {
  return withTransaction(pool, async (client) => {
    const existingRes = await client.query<HabitDbRow>(
      `
        SELECT
          id, name, description, color_key, icon_key,
          goal_type, target_value, goal_unit, created_date, archived_at
        FROM habits
        WHERE id = $1 AND user_id = $2
      `,
      [habitId, userId],
    );
    const existingRow = existingRes.rows[0];
    if (!existingRow) {
      throw new AppError(404, "HABIT_NOT_FOUND", "Habit not found");
    }
    if (
      existingRow.goal_type === "binary" &&
      input.targetValue !== undefined &&
      input.targetValue !== 1
    ) {
      throw new AppError(
        400,
        "INVALID_TARGET",
        "Binary habits must have targetValue equal to 1",
      );
    }

    const updatedRes = await client.query<HabitDbRow>(
      `
        UPDATE habits
        SET
          name = $3,
          description = $4,
          color_key = $5,
          icon_key = $6,
          target_value = $7,
          goal_unit = $8
        WHERE id = $1 AND user_id = $2
        RETURNING
          id, name, description, color_key, icon_key,
          goal_type, target_value, goal_unit, created_date, archived_at
      `,
      [
        habitId,
        userId,
        input.name ?? existingRow.name,
        input.description === undefined ? existingRow.description : input.description,
        input.colorKey ?? existingRow.color_key,
        input.iconKey === undefined ? existingRow.icon_key : input.iconKey,
        input.targetValue ?? existingRow.target_value,
        input.goalUnit === undefined ? existingRow.goal_unit : input.goalUnit,
      ],
    );
    const habit = mapHabitRow(updatedRes.rows[0]!);

    const hasScheduleChange =
      input.scheduleType !== undefined ||
      input.weekdaysMask !== undefined ||
      input.isPaused !== undefined ||
      input.allowPartialCredit !== undefined;

    if (hasScheduleChange) {
      const latestSchedRes = await client.query<HabitScheduleDbRow>(
        `
          SELECT
            id, habit_id, effective_from, schedule_type,
            weekdays_mask, weekly_target, is_paused, allow_partial_credit
          FROM habit_schedules
          WHERE habit_id = $1
          ORDER BY effective_from DESC
          LIMIT 1
        `,
        [habitId],
      );
      const latest = latestSchedRes.rows[0];
      if (!latest) {
        throw new Error(`Missing schedule record for habit ${habitId}`);
      }

      const nextScheduleType = input.scheduleType ?? latest.schedule_type;
      const nextWeekdaysMask =
        nextScheduleType === "daily" ? 127 : (input.weekdaysMask ?? latest.weekdays_mask);

      if (nextScheduleType === "weekdays" && nextWeekdaysMask === 0) {
        throw new AppError(
          400,
          "INVALID_WEEKDAYS",
          "Weekday schedule must select at least one day",
        );
      }

      const nextIsPaused = input.isPaused ?? latest.is_paused;
      const nextAllowPartialCredit =
        habit.goalType === "binary"
          ? false
          : (input.allowPartialCredit ?? latest.allow_partial_credit);

      await client.query(
        `
          INSERT INTO habit_schedules (
            habit_id, effective_from, schedule_type, weekdays_mask, is_paused, allow_partial_credit
          )
          VALUES ($1, $2, $3, $4, $5, $6)
          ON CONFLICT (habit_id, effective_from) DO UPDATE
            SET schedule_type = EXCLUDED.schedule_type,
                weekdays_mask = EXCLUDED.weekdays_mask,
                is_paused = EXCLUDED.is_paused,
                allow_partial_credit = EXCLUDED.allow_partial_credit
        `,
        [
          habitId,
          userToday,
          nextScheduleType,
          nextWeekdaysMask,
          nextIsPaused,
          nextAllowPartialCredit,
        ],
      );
    }

    const schedsRes = await client.query<HabitScheduleDbRow>(
      `
        SELECT
          id, habit_id, effective_from, schedule_type,
          weekdays_mask, weekly_target, is_paused, allow_partial_credit
        FROM habit_schedules
        WHERE habit_id = $1
        ORDER BY effective_from ASC
      `,
      [habitId],
    );
    const logsRes = await client.query<HabitLogDbRow>(
      `
        SELECT id, habit_id, log_date, value, target_at_log, status
        FROM habit_logs
        WHERE habit_id = $1
        ORDER BY log_date ASC
      `,
      [habitId],
    );

    return buildHabitContext(
      habit,
      schedsRes.rows.map(mapScheduleRow),
      logsRes.rows.map(mapLogRow),
      userToday,
      userToday,
    );
  });
}

export async function setHabitArchived(
  pool: DbPool,
  userId: string,
  habitId: string,
  userToday: string,
  archived: boolean,
): Promise<HabitRecord> {
  const result = await pool.query<HabitDbRow>(
    `
      UPDATE habits
      SET archived_at = $3
      WHERE id = $1 AND user_id = $2
      RETURNING
        id, name, description, color_key, icon_key,
        goal_type, target_value, goal_unit, created_date, archived_at
    `,
    [habitId, userId, archived ? userToday : null],
  );
  const row = result.rows[0];
  if (!row) {
    throw new AppError(404, "HABIT_NOT_FOUND", "Habit not found");
  }
  return mapHabitRow(row);
}

export async function deleteHabit(
  pool: DbPool,
  userId: string,
  habitId: string,
): Promise<void> {
  const result = await pool.query("DELETE FROM habits WHERE id = $1 AND user_id = $2", [
    habitId,
    userId,
  ]);
  if ((result.rowCount ?? 0) === 0) {
    throw new AppError(404, "HABIT_NOT_FOUND", "Habit not found");
  }
}

export async function upsertHabitLog(
  pool: DbPool,
  userId: string,
  habitId: string,
  logDate: string,
  userToday: string,
  value: number,
): Promise<{ log: HabitLogRecord | null }> {
  if (!isValidDateString(logDate)) {
    throw new AppError(400, "INVALID_DATE", "Expected valid log date in YYYY-MM-DD format");
  }

  const habitRes = await pool.query<HabitDbRow>(
    `
      SELECT
        id, name, description, color_key, icon_key,
        goal_type, target_value, goal_unit, created_date, archived_at
      FROM habits
      WHERE id = $1 AND user_id = $2
    `,
    [habitId, userId],
  );
  const habitRow = habitRes.rows[0];
  if (!habitRow) {
    throw new AppError(404, "HABIT_NOT_FOUND", "Habit not found");
  }

  if (logDate > userToday) {
    throw new AppError(400, "FUTURE_DATE_NOT_ALLOWED", "Cannot log completions for future dates");
  }
  if (logDate < habitRow.created_date) {
    throw new AppError(
      400,
      "BEFORE_HABIT_CREATED",
      "Cannot log completions before the habit creation date",
    );
  }
  if (habitRow.archived_at !== null && logDate > habitRow.archived_at) {
    throw new AppError(409, "HABIT_ARCHIVED", "Cannot log completions on an archived habit");
  }

  if (value === 0) {
    await pool.query("DELETE FROM habit_logs WHERE habit_id = $1 AND log_date = $2", [
      habitId,
      logDate,
    ]);
    return { log: null };
  }

  if (habitRow.goal_type === "binary" && value !== 1) {
    throw new AppError(400, "INVALID_LOG_VALUE", "Binary habits only accept log values of 0 or 1");
  }

  const logRes = await pool.query<HabitLogDbRow>(
    `
      INSERT INTO habit_logs (habit_id, log_date, value, target_at_log)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (habit_id, log_date) DO UPDATE
        SET value = EXCLUDED.value,
            target_at_log = CASE
              WHEN habit_logs.log_date = $5::date THEN EXCLUDED.target_at_log
              ELSE habit_logs.target_at_log
            END,
            updated_at = NOW()
      RETURNING id, habit_id, log_date, value, target_at_log, status
    `,
    [habitId, logDate, value, habitRow.target_value, userToday],
  );

  return { log: mapLogRow(logRes.rows[0]!) };
}
