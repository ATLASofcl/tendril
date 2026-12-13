import { describe, expect, it } from "vitest";
import {
  addDays,
  buildHeatmapWindowStart,
  calculateDailyCredit,
  calculateDailyHeatmap,
  calculateHabitStreaks,
  calculateRoutineStatusForDate,
  calculateWeekdayConsistency,
  createHabitInputSchema,
  createRoutineInputSchema,
  daysInMonth,
  diffDays,
  escapeCsvCell,
  formatDateString,
  fromEpochDays,
  getIsoWeekdayBit,
  getIsoWeekdayIndex,
  getUserToday,
  isLeapYear,
  isLogGoalMet,
  isValidDateString,
  isValidIanaTimezone,
  iterateDateRange,
  parseDateString,
  resolveEffectiveSchedule,
  serializeCsvExport,
  serializeJsonExport,
  toEpochDays,
  updateHabitInputSchema,
  updateProfileInputSchema,
  updateRoutineInputSchema,
  type HabitLogRecord,
  type HabitRecord,
  type HabitScheduleRecord,
  type RoutineStepRecord,
} from "../src/index.js";

const HABIT_ID_1 = "11111111-1111-4111-8111-111111111111";
const HABIT_ID_2 = "22222222-2222-4222-8222-222222222222";
const HABIT_ID_3 = "33333333-3333-4333-8333-333333333333";
const ROUTINE_ID = "44444444-4444-4444-8444-444444444444";
const USER_ID = "55555555-5555-4555-8555-555555555555";

function makeHabit(overrides: Partial<HabitRecord> = {}): HabitRecord {
  return {
    id: HABIT_ID_1,
    name: "Drink Water",
    description: null,
    colorKey: "sage",
    iconKey: null,
    goalType: "numeric",
    targetValue: 8,
    goalUnit: "cups",
    createdDate: "2026-12-01",
    archivedAt: null,
    ...overrides,
  };
}

function makeSchedule(overrides: Partial<HabitScheduleRecord> = {}): HabitScheduleRecord {
  return {
    id: "66666666-6666-4666-8666-666666666666",
    habitId: HABIT_ID_1,
    effectiveFrom: "2026-12-01",
    scheduleType: "daily",
    weekdaysMask: 127,
    weeklyTarget: null,
    isPaused: false,
    allowPartialCredit: true,
    ...overrides,
  };
}

function makeLog(overrides: Partial<HabitLogRecord> = {}): HabitLogRecord {
  return {
    id: "77777777-7777-4777-8777-777777777777",
    habitId: HABIT_ID_1,
    logDate: "2026-12-01",
    value: 8,
    targetAtLog: 8,
    status: "completed",
    ...overrides,
  };
}

describe("dates", () => {
  it("handles leap years, month lengths, and invalid date bounds", () => {
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2000)).toBe(true);
    expect(isLeapYear(1900)).toBe(false);
    expect(isLeapYear(2025)).toBe(false);

    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2025, 2)).toBe(28);
    expect(daysInMonth(2025, 4)).toBe(30);
    expect(() => daysInMonth(2025, 13)).toThrow(RangeError);
    expect(() => daysInMonth(2025, 0)).toThrow(RangeError);
    expect(() => daysInMonth(2025.5, 1)).toThrow(RangeError);

    expect(isValidDateString("2024-02-29")).toBe(true);
    expect(isValidDateString("2025-02-29")).toBe(false);
    expect(isValidDateString("2025-13-01")).toBe(false);
    expect(isValidDateString("not-a-date")).toBe(false);
    expect(isValidDateString("2025-01-00")).toBe(false);

    expect(parseDateString("2026-01-05")).toEqual({ year: 2026, month: 1, day: 5 });
    expect(formatDateString({ year: 2026, month: 1, day: 5 })).toBe("2026-01-05");
  });

  it("performs DST-free epoch day conversions, arithmetic, and ISO weekday bitmasks", () => {
    expect(toEpochDays("1970-01-01")).toBe(0);
    expect(fromEpochDays(0)).toBe("1970-01-01");
    expect(fromEpochDays(toEpochDays("2024-02-29"))).toBe("2024-02-29");
    expect(fromEpochDays(toEpochDays("2026-01-01"))).toBe("2026-01-01");
    expect(addDays("2024-02-28", 2)).toBe("2024-03-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(diffDays("2026-12-01", "2026-12-12")).toBe(11);
    expect(buildHeatmapWindowStart("2026-12-31", 365)).toBe("2026-01-01");

    // 2026-12-07 is Monday (bit 1), 2026-12-13 is Sunday (bit 64)
    expect(getIsoWeekdayIndex("1970-01-01")).toBe(3);
    expect(getIsoWeekdayIndex("2026-12-07")).toBe(0);
    expect(getIsoWeekdayBit("2026-12-07")).toBe(1);
    expect(getIsoWeekdayIndex("2026-12-13")).toBe(6);
    expect(getIsoWeekdayBit("2026-12-13")).toBe(64);

    expect(iterateDateRange("2026-12-05", "2026-12-03")).toEqual([]);
    expect(iterateDateRange("2026-12-01", "2026-12-03")).toEqual([
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
    ]);
  });

  it("resolves user local today across IANA timezones and rejects invalid zones", () => {
    const utcMoment = new Date("2026-12-12T04:30:00.000Z");
    expect(getUserToday(utcMoment, "UTC")).toBe("2026-12-12");
    expect(getUserToday(utcMoment, "America/Toronto")).toBe("2026-12-11");
    expect(getUserToday(new Date("2026-12-12T12:00:00.000Z"), "Pacific/Kiritimati")).toBe(
      "2026-12-13",
    );
    expect(isValidIanaTimezone("America/Toronto")).toBe(true);
    expect(isValidIanaTimezone("Mars/Olympus")).toBe(false);
    expect(() => getUserToday(utcMoment, "Invalid/Zone")).toThrow(RangeError);
  });
});

describe("schemas", () => {
  it("validates habit creation/update rules and rejects invalid combinations", () => {
    const validBinary = createHabitInputSchema.parse({
      name: "  Read 10 pages ",
      colorKey: "moss",
      goalType: "binary",
    });
    expect(validBinary.name).toBe("Read 10 pages");
    expect(validBinary.targetValue).toBe(1);
    expect(validBinary.allowPartialCredit).toBe(true);

    expect(
      createHabitInputSchema.safeParse({
        name: "Binary bad target",
        colorKey: "moss",
        goalType: "binary",
        targetValue: 3,
      }).success,
    ).toBe(false);

    expect(
      createHabitInputSchema.safeParse({
        name: "Empty weekdays",
        colorKey: "moss",
        goalType: "binary",
        scheduleType: "weekdays",
        weekdaysMask: 0,
      }).success,
    ).toBe(false);

    expect(
      updateHabitInputSchema.safeParse({
        targetValue: 5,
        allowPartialCredit: false,
      }).success,
    ).toBe(true);

    expect(updateProfileInputSchema.safeParse({}).success).toBe(false);
    expect(updateRoutineInputSchema.safeParse({}).success).toBe(false);
    expect(
      createRoutineInputSchema.safeParse({
        name: "Morning",
        habitIds: [HABIT_ID_1],
      }).success,
    ).toBe(true);
  });
});

describe("resolveEffectiveSchedule", () => {
  it("handles pre-creation, post-archive, missing schedules, unsorted history, and pauses", () => {
    const habit = makeHabit({
      createdDate: "2026-12-01",
      archivedAt: "2026-12-20",
    });
    // Mon/Wed/Fri mask = 1 | 4 | 16 = 21
    const schedules: HabitScheduleRecord[] = [
      makeSchedule({
        id: "sched-3",
        effectiveFrom: "2026-12-15",
        scheduleType: "daily",
        weekdaysMask: 127,
        isPaused: false,
        allowPartialCredit: false,
      }),
      makeSchedule({
        id: "sched-1",
        effectiveFrom: "2026-12-01",
        scheduleType: "weekdays",
        weekdaysMask: 21,
        isPaused: false,
        allowPartialCredit: true,
      }),
      makeSchedule({
        id: "sched-2",
        effectiveFrom: "2026-12-08",
        scheduleType: "weekdays",
        weekdaysMask: 21,
        isPaused: true,
        allowPartialCredit: true,
      }),
    ];

    expect(resolveEffectiveSchedule(habit, schedules, "2026-11-30").active).toBe(false);
    expect(resolveEffectiveSchedule(habit, schedules, "2026-12-21").active).toBe(false);
    expect(resolveEffectiveSchedule(habit, [], "2026-12-02").active).toBe(false);

    // 2026-12-01 is Tuesday (not due under Mon/Wed/Fri), 2026-12-02 is Wednesday (due)
    const tueWeek1 = resolveEffectiveSchedule(habit, schedules, "2026-12-01");
    expect(tueWeek1.active).toBe(true);
    expect(tueWeek1.due).toBe(false);

    const wedWeek1 = resolveEffectiveSchedule(habit, schedules, "2026-12-02");
    expect(wedWeek1.due).toBe(true);
    expect(wedWeek1.allowPartialCredit).toBe(true);

    // Paused Dec 8-14
    const pausedDay = resolveEffectiveSchedule(habit, schedules, "2026-12-09");
    expect(pausedDay.active).toBe(true);
    expect(pausedDay.paused).toBe(true);
    expect(pausedDay.due).toBe(false);

    // Unpaused + switched to daily on Dec 15 with partial credit disabled
    const activeDaily = resolveEffectiveSchedule(habit, schedules, "2026-12-16");
    expect(activeDaily.due).toBe(true);
    expect(activeDaily.allowPartialCredit).toBe(false);
  });
});

describe("streaks, partial credit, heatmap, weekday consistency, and routines", () => {
  it("preserves streaks across unscheduled days, paused intervals, target edits, and today grace", () => {
    const habit = makeHabit({
      createdDate: "2026-12-01",
      targetValue: 10,
    });
    const schedules: HabitScheduleRecord[] = [
      makeSchedule({
        effectiveFrom: "2026-12-01",
        scheduleType: "weekdays",
        weekdaysMask: 21, // Mon/Wed/Fri
        isPaused: false,
      }),
      makeSchedule({
        id: "sched-pause",
        effectiveFrom: "2026-12-08",
        scheduleType: "weekdays",
        weekdaysMask: 21,
        isPaused: true,
      }),
      makeSchedule({
        id: "sched-unpause",
        effectiveFrom: "2026-12-12",
        scheduleType: "daily",
        weekdaysMask: 127,
        isPaused: false,
      }),
    ];

    // Dec 2 (Wed), Dec 4 (Fri), Dec 7 (Mon), Dec 12 (Sat), Dec 13 (Sun) completed; Dec 14 (userToday) unfinished
    const logs: HabitLogRecord[] = [
      makeLog({ id: "l1", logDate: "2026-12-02", value: 6, targetAtLog: 6 }),
      makeLog({ id: "l2", logDate: "2026-12-04", value: 6, targetAtLog: 6 }),
      makeLog({ id: "l3", logDate: "2026-12-07", value: 6, targetAtLog: 6 }),
      makeLog({ id: "l4", logDate: "2026-12-12", value: 10, targetAtLog: 10 }),
      makeLog({ id: "l5", logDate: "2026-12-13", value: 10, targetAtLog: 10 }),
    ];

    const summary = calculateHabitStreaks(habit, schedules, logs, "2026-12-14");
    expect(summary.currentStreak).toBe(5);
    expect(summary.longestStreak).toBe(5);
    expect(summary.totalCompletions).toBe(5);
    expect(summary.completionRate).toBe(5 / 6);

    // Partial numeric log (5/8) on Dec 14 does NOT increment streak, while full completion does
    const withPartialToday = calculateHabitStreaks(
      habit,
      schedules,
      [...logs, makeLog({ id: "l6", logDate: "2026-12-14", value: 5, targetAtLog: 8 })],
      "2026-12-14",
    );
    expect(withPartialToday.currentStreak).toBe(5);
    expect(isLogGoalMet(undefined)).toBe(false);
  });

  it("handles missed days, archived habits, pre-creation windows, and userToday completion", () => {
    const habit = makeHabit({
      goalType: "binary",
      targetValue: 1,
      createdDate: "2026-12-05",
      archivedAt: "2026-12-07",
    });
    const schedules = [makeSchedule({ effectiveFrom: "2026-12-05" })];

    expect(calculateHabitStreaks(habit, schedules, [], "2026-12-04")).toEqual({
      habitId: HABIT_ID_1,
      currentStreak: 0,
      longestStreak: 0,
      totalCompletions: 0,
      completionRate: null,
    });

    // Completed Dec 5, missed Dec 6, completed Dec 7 (archivedAt)
    const archivedStats = calculateHabitStreaks(
      habit,
      schedules,
      [
        makeLog({ id: "a1", logDate: "2026-12-05", value: 1, targetAtLog: 1 }),
        makeLog({ id: "a2", logDate: "2026-12-07", value: 1, targetAtLog: 1 }),
      ],
      "2026-12-12",
    );
    expect(archivedStats.currentStreak).toBe(1);
    expect(archivedStats.longestStreak).toBe(1);

    // Non-due habit returns completionRate null
    const neverDueHabit = makeHabit({ createdDate: "2026-12-01" });
    const emptySchedule = [makeSchedule({ scheduleType: "weekdays", weekdaysMask: 0 })];
    expect(calculateHabitStreaks(neverDueHabit, emptySchedule, [], "2026-12-03").completionRate).toBe(
      null,
    );
  });

  it("evaluates partial credit toggle forward-only in daily heatmap and weekday consistency", () => {
    const water = makeHabit({ id: HABIT_ID_1, goalType: "numeric", targetValue: 6 });
    const stretch = makeHabit({ id: HABIT_ID_2, goalType: "binary", targetValue: 1 });
    const schedulesByHabit = new Map<string, HabitScheduleRecord[]>([
      [
        HABIT_ID_1,
        [
          makeSchedule({
            id: "w1",
            habitId: HABIT_ID_1,
            effectiveFrom: "2026-12-07",
            allowPartialCredit: true,
          }),
          makeSchedule({
            id: "w2",
            habitId: HABIT_ID_1,
            effectiveFrom: "2026-12-09",
            allowPartialCredit: false,
          }),
        ],
      ],
      [
        HABIT_ID_2,
        [
          makeSchedule({
            id: "s1",
            habitId: HABIT_ID_2,
            effectiveFrom: "2026-12-08",
            scheduleType: "daily",
          }),
        ],
      ],
    ]);

    const logsByHabit = new Map<string, HabitLogRecord[]>([
      [
        HABIT_ID_1,
        [
          // Dec 7 (Mon): partial credit ON -> 3/6 = 0.5
          makeLog({ id: "l1", habitId: HABIT_ID_1, logDate: "2026-12-07", value: 3, targetAtLog: 6 }),
          // Dec 8 (Tue): partial credit ON -> 3/6 = 0.5
          makeLog({ id: "l2", habitId: HABIT_ID_1, logDate: "2026-12-08", value: 3, targetAtLog: 6 }),
          // Dec 9 (Wed): partial credit OFF -> 3/6 = 0.0
          makeLog({ id: "l3", habitId: HABIT_ID_1, logDate: "2026-12-09", value: 3, targetAtLog: 6 }),
        ],
      ],
      [
        HABIT_ID_2,
        [
          // Dec 8 (Tue): 1/1 = 1.0 -> combined Tue = (0.5 + 1.0) / 2 = 0.75
          makeLog({ id: "l4", habitId: HABIT_ID_2, logDate: "2026-12-08", value: 1, targetAtLog: 1 }),
        ],
      ],
    ]);

    const heatmap = calculateDailyHeatmap(
      [water, stretch],
      schedulesByHabit,
      logsByHabit,
      "2026-12-06",
      "2026-12-09",
    );
    expect(heatmap[0]).toEqual({ date: "2026-12-06", dueCount: 0, completionRatio: null });
    expect(heatmap[1]).toEqual({ date: "2026-12-07", dueCount: 1, completionRatio: 0.5 });
    expect(heatmap[2]).toEqual({ date: "2026-12-08", dueCount: 2, completionRatio: 0.75 });
    expect(heatmap[3]).toEqual({ date: "2026-12-09", dueCount: 2, completionRatio: 0 });

    const weekdays = calculateWeekdayConsistency(
      [water, stretch],
      schedulesByHabit,
      logsByHabit,
      "2026-12-06",
      "2026-12-09",
    );
    expect(weekdays[0]).toEqual({ weekdayIndex: 0, dueCount: 1, averageRatio: 0.5 });
    expect(weekdays[1]).toEqual({ weekdayIndex: 1, dueCount: 2, averageRatio: 0.75 });
    expect(weekdays[2]).toEqual({ weekdayIndex: 2, dueCount: 2, averageRatio: 0 });
    expect(weekdays[6]).toEqual({ weekdayIndex: 6, dueCount: 0, averageRatio: null });

    expect(
      calculateDailyCredit(
        water,
        { allowPartialCredit: true },
        makeLog({ value: 12, targetAtLog: 6 }),
      ),
    ).toBe(1);
  });

  it("computes Tendril routine status skipping paused and unscheduled steps", () => {
    const h1 = makeHabit({ id: HABIT_ID_1, targetValue: 8 });
    const h2 = makeHabit({ id: HABIT_ID_2, goalType: "binary", targetValue: 1 });
    const h3 = makeHabit({ id: HABIT_ID_3, goalType: "binary", targetValue: 1 });
    const habitsById = new Map<string, HabitRecord>([
      [HABIT_ID_1, h1],
      [HABIT_ID_2, h2],
      [HABIT_ID_3, h3],
    ]);
    const schedulesByHabit = new Map<string, HabitScheduleRecord[]>([
      [HABIT_ID_1, [makeSchedule({ habitId: HABIT_ID_1 })]],
      [HABIT_ID_2, [makeSchedule({ habitId: HABIT_ID_2 })]],
      [HABIT_ID_3, [makeSchedule({ habitId: HABIT_ID_3, isPaused: true })]],
    ]);
    const logsByHabit = new Map<string, HabitLogRecord[]>([
      [HABIT_ID_1, [makeLog({ habitId: HABIT_ID_1, logDate: "2026-12-10", value: 8, targetAtLog: 8 })]],
      [HABIT_ID_2, [makeLog({ habitId: HABIT_ID_2, logDate: "2026-12-10", value: 1, targetAtLog: 1 })]],
    ]);
    const steps: RoutineStepRecord[] = [
      { routineId: ROUTINE_ID, habitId: HABIT_ID_2, position: 1 },
      { routineId: ROUTINE_ID, habitId: HABIT_ID_1, position: 0 },
      { routineId: ROUTINE_ID, habitId: HABIT_ID_3, position: 2 },
      { routineId: ROUTINE_ID, habitId: "99999999-9999-4999-8999-999999999999", position: 3 },
    ];

    const doneStatus = calculateRoutineStatusForDate(
      steps,
      habitsById,
      schedulesByHabit,
      logsByHabit,
      "2026-12-10",
    );
    expect(doneStatus.totalDueSteps).toBe(2);
    expect(doneStatus.completedDueSteps).toBe(2);
    expect(doneStatus.isComplete).toBe(true);
    expect(doneStatus.stepStatuses[0]?.habitId).toBe(HABIT_ID_1);
    expect(doneStatus.stepStatuses[2]?.paused).toBe(true);

    const incompleteStatus = calculateRoutineStatusForDate(
      steps,
      habitsById,
      schedulesByHabit,
      new Map(),
      "2026-12-10",
    );
    expect(incompleteStatus.completedDueSteps).toBe(0);
    expect(incompleteStatus.isComplete).toBe(false);
  });
});

describe("export serializers", () => {
  it("escapes CSV quotes, newlines, nulls, and spreadsheet formula triggers", () => {
    expect(escapeCsvCell(null)).toBe("");
    expect(escapeCsvCell(undefined)).toBe("");
    expect(escapeCsvCell("plain")).toBe("plain");
    expect(escapeCsvCell('a, "b"')).toBe('"a, ""b"""');
    expect(escapeCsvCell("=CMD()")).toBe("'=CMD()");
    expect(escapeCsvCell("+1+2")).toBe("'+1+2");
    expect(escapeCsvCell("-1")).toBe("'-1");
    expect(escapeCsvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(escapeCsvCell("\tfoo")).toBe("'\tfoo");
    expect(escapeCsvCell("\rbar")).toBe('"\'\rbar"');

    const csv = serializeCsvExport([
      {
        logDate: "2026-12-12",
        habitName: '=HYPERLINK("http://evil","Water")',
        goalType: "numeric",
        value: 6,
        targetAtLog: 8,
        goalUnit: "cups",
        status: "completed",
      },
      {
        logDate: "2026-12-11",
        habitName: "Read, Daily",
        goalType: "binary",
        value: 1,
        targetAtLog: 1,
        goalUnit: null,
        status: "completed",
      },
    ]);
    expect(csv).toBe(
      [
        "log_date,habit_name,goal_type,value,target_at_log,goal_unit,status",
        '2026-12-12,"\'=HYPERLINK(""http://evil"",""Water"")",numeric,6,8,cups,completed',
        '2026-12-11,"Read, Daily",binary,1,1,,completed',
        "",
      ].join("\r\n"),
    );
  });

  it("serializes formatted JSON export", () => {
    const json = serializeJsonExport({
      exportedAt: "2026-12-12T00:00:00.000Z",
      user: {
        id: USER_ID,
        email: "atlas@example.com",
        displayName: "ATLAS",
        timezone: "America/Toronto",
      },
      habits: [
        {
          ...makeHabit(),
          schedules: [makeSchedule()],
          logs: [
            {
              id: "77777777-7777-4777-8777-777777777777",
              logDate: "2026-12-01",
              value: 8,
              targetAtLog: 8,
              status: "completed",
            },
          ],
        },
      ],
      routines: [
        {
          id: ROUTINE_ID,
          name: "Morning",
          description: null,
          steps: [{ routineId: ROUTINE_ID, habitId: HABIT_ID_1, position: 0 }],
        },
      ],
    });
    expect(json.endsWith("\n")).toBe(true);
    expect(JSON.parse(json).user.displayName).toBe("ATLAS");
  });
});
