import {
  calculateRoutineStatusForDate,
  isValidDateString,
  resolveEffectiveSchedule,
  type CreateRoutineInput,
  type HabitRecord,
  type RoutineDateStatus,
  type RoutineRecord,
  type RoutineStepRecord,
  type UpdateRoutineInput,
} from "@tendril/shared";
import { withTransaction, type DbPool, type Queryable } from "../db/pool.js";
import { AppError } from "../middleware/security.js";
import { fetchUserHabitDataset, type UserHabitDataset } from "./habitService.js";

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

export interface RoutineWithStatus {
  readonly routine: RoutineRecord;
  readonly status: RoutineDateStatus;
}

function buildRoutineWithStatus(
  routine: RoutineRecord,
  dataset: UserHabitDataset,
  habitsById: ReadonlyMap<string, HabitRecord>,
  date: string,
): RoutineWithStatus {
  return {
    routine,
    status: calculateRoutineStatusForDate(
      routine.steps,
      habitsById,
      dataset.schedulesByHabit,
      dataset.logsByHabit,
      date,
    ),
  };
}

function assertUniqueHabitIds(habitIds: readonly string[]): void {
  if (new Set(habitIds).size !== habitIds.length) {
    throw new AppError(
      400,
      "DUPLICATE_ROUTINE_HABIT",
      "A routine cannot contain the same habit more than once",
    );
  }
}

async function assertHabitsOwnedByUser(
  db: Queryable,
  userId: string,
  habitIds: readonly string[],
): Promise<void> {
  const ownedRes = await db.query<{ id: string }>(
    `
      SELECT id
      FROM habits
      WHERE user_id = $1 AND id = ANY($2::uuid[])
    `,
    [userId, habitIds],
  );
  if (ownedRes.rows.length !== habitIds.length) {
    throw new AppError(404, "HABIT_NOT_FOUND", "One or more habits were not found");
  }
}

async function fetchRoutineWithSteps(
  db: Queryable,
  userId: string,
  routineId: string,
): Promise<RoutineRecord | null> {
  const routineRes = await db.query<RoutineDbRow>(
    "SELECT id, name, description FROM routines WHERE id = $1 AND user_id = $2",
    [routineId, userId],
  );
  const row = routineRes.rows[0];
  if (!row) {
    return null;
  }
  const stepsRes = await db.query<RoutineStepDbRow>(
    `
      SELECT routine_id, habit_id, position
      FROM routine_steps
      WHERE routine_id = $1
      ORDER BY position ASC
    `,
    [routineId],
  );
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    steps: stepsRes.rows.map((s) => ({
      routineId: s.routine_id,
      habitId: s.habit_id,
      position: s.position,
    })),
  };
}

export async function listRoutines(
  pool: DbPool,
  userId: string,
  date: string,
): Promise<RoutineWithStatus[]> {
  if (!isValidDateString(date)) {
    throw new AppError(400, "INVALID_DATE", "Expected valid date in YYYY-MM-DD format");
  }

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

  const dataset = await fetchUserHabitDataset(pool, userId, true);
  const habitsById = new Map(dataset.habits.map((h) => [h.id, h]));

  return routinesRes.rows.map((row) => {
    const routine: RoutineRecord = {
      id: row.id,
      name: row.name,
      description: row.description,
      steps: stepsByRoutine.get(row.id) ?? [],
    };
    return buildRoutineWithStatus(routine, dataset, habitsById, date);
  });
}

export async function createRoutine(
  pool: DbPool,
  userId: string,
  date: string,
  input: CreateRoutineInput,
): Promise<RoutineWithStatus> {
  assertUniqueHabitIds(input.habitIds);

  return withTransaction(pool, async (client) => {
    await assertHabitsOwnedByUser(client, userId, input.habitIds);

    const routineRes = await client.query<RoutineDbRow>(
      `
        INSERT INTO routines (user_id, name, description)
        VALUES ($1, $2, $3)
        RETURNING id, name, description
      `,
      [userId, input.name, input.description ?? null],
    );
    const created = routineRes.rows[0]!;

    const positions = input.habitIds.map((_id, idx) => idx);
    await client.query(
      `
        INSERT INTO routine_steps (routine_id, habit_id, position)
        SELECT $1::uuid, habit_id, position
        FROM UNNEST($2::uuid[], $3::int[]) AS t(habit_id, position)
      `,
      [created.id, input.habitIds, positions],
    );

    const routine: RoutineRecord = {
      id: created.id,
      name: created.name,
      description: created.description,
      steps: input.habitIds.map((habitId, position) => ({
        routineId: created.id,
        habitId,
        position,
      })),
    };

    const dataset = await fetchUserHabitDataset(client, userId, true);
    const habitsById = new Map(dataset.habits.map((h) => [h.id, h]));
    return buildRoutineWithStatus(routine, dataset, habitsById, date);
  });
}

export async function updateRoutine(
  pool: DbPool,
  userId: string,
  routineId: string,
  date: string,
  input: UpdateRoutineInput,
): Promise<RoutineWithStatus> {
  if (input.habitIds !== undefined) {
    assertUniqueHabitIds(input.habitIds);
  }

  return withTransaction(pool, async (client) => {
    const existingRes = await client.query<RoutineDbRow>(
      "SELECT id, name, description FROM routines WHERE id = $1 AND user_id = $2",
      [routineId, userId],
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new AppError(404, "ROUTINE_NOT_FOUND", "Routine not found");
    }

    await client.query(
      `
        UPDATE routines
        SET name = $3, description = $4
        WHERE id = $1 AND user_id = $2
      `,
      [
        routineId,
        userId,
        input.name ?? existing.name,
        input.description === undefined ? existing.description : input.description,
      ],
    );

    if (input.habitIds !== undefined) {
      await assertHabitsOwnedByUser(client, userId, input.habitIds);
      await client.query("DELETE FROM routine_steps WHERE routine_id = $1", [routineId]);

      const positions = input.habitIds.map((_id, idx) => idx);
      await client.query(
        `
          INSERT INTO routine_steps (routine_id, habit_id, position)
          SELECT $1::uuid, habit_id, position
          FROM UNNEST($2::uuid[], $3::int[]) AS t(habit_id, position)
        `,
        [routineId, input.habitIds, positions],
      );
    }

    const routine = await fetchRoutineWithSteps(client, userId, routineId);
    const dataset = await fetchUserHabitDataset(client, userId, true);
    const habitsById = new Map(dataset.habits.map((h) => [h.id, h]));
    return buildRoutineWithStatus(routine!, dataset, habitsById, date);
  });
}

export async function deleteRoutine(
  pool: DbPool,
  userId: string,
  routineId: string,
): Promise<void> {
  const result = await pool.query("DELETE FROM routines WHERE id = $1 AND user_id = $2", [
    routineId,
    userId,
  ]);
  if ((result.rowCount ?? 0) === 0) {
    throw new AppError(404, "ROUTINE_NOT_FOUND", "Routine not found");
  }
}

export async function completeRemainingRoutineSteps(
  pool: DbPool,
  userId: string,
  routineId: string,
  date: string,
  userToday: string,
): Promise<{ routine: RoutineRecord; status: RoutineDateStatus; updatedHabitIds: string[] }> {
  if (!isValidDateString(date)) {
    throw new AppError(400, "INVALID_DATE", "Expected valid date in YYYY-MM-DD format");
  }
  if (date > userToday) {
    throw new AppError(400, "FUTURE_DATE_NOT_ALLOWED", "Cannot complete routines for future dates");
  }

  return withTransaction(pool, async (client) => {
    const routine = await fetchRoutineWithSteps(client, userId, routineId);
    if (!routine) {
      throw new AppError(404, "ROUTINE_NOT_FOUND", "Routine not found");
    }

    const dataset = await fetchUserHabitDataset(client, userId, true);
    const habitsById = new Map(dataset.habits.map((h) => [h.id, h]));

    const habitIdsToComplete: string[] = [];
    const targetsToWrite: number[] = [];

    for (const step of routine.steps) {
      const habit = habitsById.get(step.habitId);
      if (!habit) {
        continue;
      }
      const schedules = dataset.schedulesByHabit.get(habit.id) ?? [];
      const effective = resolveEffectiveSchedule(habit, schedules, date);
      if (!effective.active || effective.paused || !effective.due) {
        continue;
      }

      const existingLog = (dataset.logsByHabit.get(habit.id) ?? []).find(
        (entry) => entry.logDate === date,
      );
      const targetForDay = existingLog ? existingLog.targetAtLog : habit.targetValue;
      if (existingLog && existingLog.value >= targetForDay) {
        continue;
      }

      habitIdsToComplete.push(habit.id);
      targetsToWrite.push(targetForDay);
    }

    if (habitIdsToComplete.length > 0) {
      await client.query(
        `
          INSERT INTO habit_logs (habit_id, log_date, value, target_at_log)
          SELECT habit_id, $2::date, target_val, target_val
          FROM UNNEST($1::uuid[], $3::int[]) AS t(habit_id, target_val)
          ON CONFLICT (habit_id, log_date) DO UPDATE
            SET value = GREATEST(habit_logs.value, EXCLUDED.value),
                updated_at = NOW()
        `,
        [habitIdsToComplete, date, targetsToWrite],
      );
    }

    const updatedDataset = await fetchUserHabitDataset(client, userId, true);
    const updatedHabitsById = new Map(updatedDataset.habits.map((h) => [h.id, h]));
    const status = calculateRoutineStatusForDate(
      routine.steps,
      updatedHabitsById,
      updatedDataset.schedulesByHabit,
      updatedDataset.logsByHabit,
      date,
    );

    return {
      routine,
      status,
      updatedHabitIds: habitIdsToComplete,
    };
  });
}
