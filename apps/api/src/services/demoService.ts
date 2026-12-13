import {
  addDays,
  getIsoWeekdayIndex,
  getUserToday,
  type ConvertDemoInput,
  type ThemePreference,
  type UserProfile,
} from "@tendril/shared";
import { withTransaction, type DbClient, type DbPool } from "../db/pool.js";
import { mapUserRowToProfile } from "../middleware/auth.js";
import { AppError } from "../middleware/security.js";
import { createSession, hashPassword } from "./authService.js";

const DEFAULT_MAX_ACTIVE_DEMOS = 500;
const DEMO_SEED_DAYS = 90;

interface DemoUserRow {
  id: string;
  email: string | null;
  display_name: string;
  timezone: string;
  theme_preference: ThemePreference;
  is_demo: boolean;
  demo_expires_at: Date | null;
}

export async function cleanupExpiredDemos(pool: DbPool, batchLimit = 100): Promise<number> {
  const result = await pool.query(
    `
      DELETE FROM users
      WHERE id IN (
        SELECT id
        FROM users
        WHERE is_demo = true AND demo_expires_at < NOW()
        LIMIT $1
      )
    `,
    [batchLimit],
  );
  return result.rowCount ?? 0;
}

/**
 * Seeds 90 days of relative habits, schedule intervals, Tendril routines, and logs
 * using batched UNNEST inserts inside the caller's transaction (< 150 ms).
 */
export async function seedDemoDataForUser(
  client: DbClient,
  userId: string,
  userToday: string,
): Promise<void> {
  const createdDate = addDays(userToday, -(DEMO_SEED_DAYS - 1));
  const pauseStart = addDays(userToday, -20);
  const resumeStart = addDays(userToday, -14);

  const habitResult = await client.query<{ id: string }>(
    `
      INSERT INTO habits (
        user_id, name, description, color_key, icon_key,
        goal_type, target_value, goal_unit, created_date
      )
      VALUES
        ($1, 'Drink Water', 'Stay hydrated through study blocks', 'sage', 'droplet', 'numeric', 8, 'cups', $2),
        ($1, 'Study Data Structures', 'Focused problem solving and review', 'cobalt', 'book', 'numeric', 45, 'min', $2),
        ($1, 'Morning Stretch', 'Five-minute mobility warmup', 'amber', 'sun', 'binary', 1, NULL, $2),
        ($1, 'Strength Training', 'Mon / Wed / Fri gym session', 'terracotta', 'dumbbell', 'binary', 1, NULL, $2),
        ($1, 'Read 10 Pages', 'Evening non-screen reading', 'plum', 'bookmark', 'binary', 1, NULL, $2)
      RETURNING id
    `,
    [userId, createdDate],
  );

  const [waterId, studyId, stretchId, gymId, readId] = habitResult.rows.map((r) => r.id);
  if (!waterId || !studyId || !stretchId || !gymId || !readId) {
    throw new Error("Failed to insert demo seed habits");
  }

  // Schedules: Study includes a paused exam-week interval; Gym is Mon/Wed/Fri (mask 21).
  await client.query(
    `
      INSERT INTO habit_schedules (
        habit_id, effective_from, schedule_type, weekdays_mask, is_paused, allow_partial_credit
      )
      SELECT * FROM UNNEST(
        $1::uuid[],
        $2::date[],
        $3::text[],
        $4::smallint[],
        $5::boolean[],
        $6::boolean[]
      )
    `,
    [
      [waterId, studyId, studyId, studyId, stretchId, gymId, readId],
      [createdDate, createdDate, pauseStart, resumeStart, createdDate, createdDate, createdDate],
      ["daily", "weekdays", "weekdays", "weekdays", "daily", "weekdays", "daily"],
      [127, 31, 31, 31, 127, 21, 127],
      [false, false, true, false, false, false, false],
      [true, true, true, true, false, false, false],
    ],
  );

  const routineResult = await client.query<{ id: string }>(
    `
      INSERT INTO routines (user_id, name, description)
      VALUES
        ($1, 'Morning Tendril', 'Hydrate and loosen up before opening a laptop'),
        ($1, 'Evening Study Wind-Down', 'Wrap up algorithms practice and read before bed')
      RETURNING id
    `,
    [userId],
  );

  const [morningId, eveningId] = routineResult.rows.map((r) => r.id);
  if (!morningId || !eveningId) {
    throw new Error("Failed to insert demo seed routines");
  }

  await client.query(
    `
      INSERT INTO routine_steps (routine_id, habit_id, position)
      SELECT * FROM UNNEST($1::uuid[], $2::uuid[], $3::int[])
    `,
    [
      [morningId, morningId, eveningId, eveningId, eveningId],
      [stretchId, waterId, waterId, studyId, readId],
      [0, 1, 0, 1, 2],
    ],
  );

  const logHabitIds: string[] = [];
  const logDates: string[] = [];
  const logValues: number[] = [];
  const logTargets: number[] = [];

  for (let offset = 0; offset < DEMO_SEED_DAYS; offset += 1) {
    const date = addDays(createdDate, offset);
    const weekday = getIsoWeekdayIndex(date);
    const isToday = offset === DEMO_SEED_DAYS - 1;

    // Leave today partially completed so recruiters can test +1, check-off, and Complete Remaining.
    if (isToday) {
      logHabitIds.push(waterId, stretchId);
      logDates.push(date, date);
      logValues.push(5, 1);
      logTargets.push(8, 1);
      continue;
    }

    if (offset % 7 !== 4) {
      const cups = offset % 5 === 0 ? 6 : 8;
      logHabitIds.push(waterId);
      logDates.push(date);
      logValues.push(cups);
      logTargets.push(8);
    }

    const isPausedStudy = date >= pauseStart && date < resumeStart;
    if (!isPausedStudy && weekday < 5 && offset % 6 !== 2) {
      const minutes = offset % 4 === 1 ? 30 : 45;
      logHabitIds.push(studyId);
      logDates.push(date);
      logValues.push(minutes);
      logTargets.push(45);
    }

    if (offset % 5 !== 3) {
      logHabitIds.push(stretchId);
      logDates.push(date);
      logValues.push(1);
      logTargets.push(1);
    }

    if ((weekday === 0 || weekday === 2 || weekday === 4) && offset % 8 !== 3) {
      logHabitIds.push(gymId);
      logDates.push(date);
      logValues.push(1);
      logTargets.push(1);
    }

    if (offset % 4 !== 0) {
      logHabitIds.push(readId);
      logDates.push(date);
      logValues.push(1);
      logTargets.push(1);
    }
  }

  await client.query(
    `
      INSERT INTO habit_logs (habit_id, log_date, value, target_at_log)
      SELECT * FROM UNNEST($1::uuid[], $2::date[], $3::int[], $4::int[])
    `,
    [logHabitIds, logDates, logValues, logTargets],
  );
}

export async function provisionDemo(
  pool: DbPool,
  timezone: string,
  ttlHours: number,
  existingUser?: UserProfile,
  maxActiveDemos = DEFAULT_MAX_ACTIVE_DEMOS,
): Promise<{ userProfile: UserProfile; sessionToken: string | null; reused: boolean }> {
  if (existingUser?.isDemo) {
    return { userProfile: existingUser, sessionToken: null, reused: true };
  }

  await cleanupExpiredDemos(pool, 100);

  return withTransaction(pool, async (client) => {
    const countRes = await client.query<{ active_count: number }>(
      `
        SELECT COUNT(*)::int AS active_count
        FROM users
        WHERE is_demo = true AND demo_expires_at >= NOW()
      `,
    );
    if ((countRes.rows[0]?.active_count ?? 0) >= maxActiveDemos) {
      throw new AppError(
        503,
        "DEMO_CAPACITY_REACHED",
        "Live demo capacity is currently full. Please try again shortly.",
      );
    }

    const userRes = await client.query<DemoUserRow>(
      `
        INSERT INTO users (display_name, timezone, is_demo, demo_expires_at)
        VALUES ('Demo Explorer', $1, true, NOW() + INTERVAL '48 hours')
        RETURNING id, email, display_name, timezone, theme_preference, is_demo, demo_expires_at
      `,
      [timezone],
    );
    const demoUser = userRes.rows[0]!;
    const userToday = getUserToday(new Date(), demoUser.timezone);

    await seedDemoDataForUser(client, demoUser.id, userToday);
    const sessionToken = await createSession(client, demoUser.id, ttlHours);

    return {
      userProfile: mapUserRowToProfile(demoUser),
      sessionToken,
      reused: false,
    };
  });
}

export async function resetDemo(
  pool: DbPool,
  userId: string,
  timezone: string,
): Promise<UserProfile> {
  return withTransaction(pool, async (client) => {
    await client.query("DELETE FROM routines WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM habits WHERE user_id = $1", [userId]);

    const userRes = await client.query<DemoUserRow>(
      `
        UPDATE users
        SET demo_expires_at = NOW() + INTERVAL '48 hours'
        WHERE id = $1 AND is_demo = true
        RETURNING id, email, display_name, timezone, theme_preference, is_demo, demo_expires_at
      `,
      [userId],
    );
    const demoUser = userRes.rows[0];
    if (!demoUser) {
      throw new AppError(404, "DEMO_NOT_FOUND", "Active demo account not found");
    }

    const userToday = getUserToday(new Date(), timezone);
    await seedDemoDataForUser(client, userId, userToday);
    return mapUserRowToProfile(demoUser);
  });
}

export async function convertDemoToPermanent(
  pool: DbPool,
  userId: string,
  input: ConvertDemoInput,
  ttlHours: number,
): Promise<{ userProfile: UserProfile; sessionToken: string }> {
  const passwordHash = await hashPassword(input.password);

  return withTransaction(pool, async (client) => {
    let updated: DemoUserRow | undefined;
    try {
      const updateRes = await client.query<DemoUserRow>(
        `
          UPDATE users
          SET
            email = $2,
            password_hash = $3,
            display_name = $4,
            is_demo = false,
            demo_expires_at = NULL
          WHERE id = $1 AND is_demo = true
          RETURNING id, email, display_name, timezone, theme_preference, is_demo, demo_expires_at
        `,
        [userId, input.email, passwordHash, input.displayName],
      );
      updated = updateRes.rows[0];
    } catch (err) {
      if (typeof err === "object" && err !== null && "code" in err && err.code === "23505") {
        throw new AppError(409, "EMAIL_IN_USE", "An account with this email already exists");
      }
      throw err;
    }

    if (!updated) {
      throw new AppError(404, "DEMO_NOT_FOUND", "Active demo account not found");
    }

    // Rotate session tokens so any earlier demo session ID is invalidated.
    await client.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
    const sessionToken = await createSession(client, userId, ttlHours);

    return {
      userProfile: mapUserRowToProfile(updated),
      sessionToken,
    };
  });
}
