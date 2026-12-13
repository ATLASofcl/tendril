import { addDays, getIsoWeekdayIndex, iterateDateRange } from "./dates.js";
import { resolveEffectiveSchedule, type EffectiveScheduleResult } from "./schedules.js";
import type {
  HabitLogRecord,
  HabitRecord,
  HabitScheduleRecord,
  HabitStreakSummary,
  HeatmapCell,
  RoutineStepRecord,
  WeekdayConsistency,
} from "./schemas.js";

export function isLogGoalMet(log: Pick<HabitLogRecord, "value" | "targetAtLog"> | undefined): boolean {
  return log !== undefined && log.value >= log.targetAtLog;
}

function indexLogsByDate(logs: readonly HabitLogRecord[]): Map<string, HabitLogRecord> {
  const byDate = new Map<string, HabitLogRecord>();
  for (const log of logs) {
    byDate.set(log.logDate, log);
  }
  return byDate;
}

/**
 * Computes streak and completion rate metrics for a single habit up to userToday.
 * Streaks strictly require full target attainment; paused/unscheduled days never break streaks.
 */
export function calculateHabitStreaks(
  habit: HabitRecord,
  schedules: readonly HabitScheduleRecord[],
  logs: readonly HabitLogRecord[],
  userToday: string,
): HabitStreakSummary {
  const endDate =
    habit.archivedAt !== null && habit.archivedAt < userToday ? habit.archivedAt : userToday;

  if (endDate < habit.createdDate) {
    return {
      habitId: habit.id,
      currentStreak: 0,
      longestStreak: 0,
      totalCompletions: 0,
      completionRate: null,
    };
  }

  const logsByDate = indexLogsByDate(logs);
  const dates = iterateDateRange(habit.createdDate, endDate);

  let longestStreak = 0;
  let runningStreak = 0;
  let totalCompletions = 0;
  let totalDueDays = 0;
  let totalCredit = 0;

  for (const date of dates) {
    const effective = resolveEffectiveSchedule(habit, schedules, date);
    if (!effective.active || !effective.due) {
      continue;
    }

    totalDueDays += 1;
    const log = logsByDate.get(date);
    totalCredit += calculateDailyCredit(habit, effective, log);

    if (isLogGoalMet(log)) {
      runningStreak += 1;
      totalCompletions += 1;
      if (runningStreak > longestStreak) {
        longestStreak = runningStreak;
      }
    } else if (date !== userToday) {
      runningStreak = 0;
    }
  }

  let currentStreak = 0;
  for (let i = dates.length - 1; i >= 0; i -= 1) {
    const date = dates[i]!;
    const effective = resolveEffectiveSchedule(habit, schedules, date);
    if (!effective.active || !effective.due) {
      continue;
    }

    const log = logsByDate.get(date);
    if (isLogGoalMet(log)) {
      currentStreak += 1;
    } else if (date === userToday) {
      // Unfinished userToday preserves the active streak earned through yesterday.
      continue;
    } else {
      break;
    }
  }

  return {
    habitId: habit.id,
    currentStreak,
    longestStreak,
    totalCompletions,
    completionRate: totalDueDays === 0 ? null : totalCredit / totalDueDays,
  };
}

export function calculateDailyCredit(
  habit: Pick<HabitRecord, "goalType">,
  effectiveSchedule: Pick<EffectiveScheduleResult, "allowPartialCredit">,
  log: Pick<HabitLogRecord, "value" | "targetAtLog"> | undefined,
): number {
  if (!log) {
    return 0;
  }
  if (habit.goalType === "numeric" && effectiveSchedule.allowPartialCredit) {
    return Math.min(log.value / log.targetAtLog, 1);
  }
  return log.value >= log.targetAtLog ? 1 : 0;
}

export function calculateDailyHeatmap(
  habits: readonly HabitRecord[],
  schedulesByHabit: ReadonlyMap<string, readonly HabitScheduleRecord[]>,
  logsByHabit: ReadonlyMap<string, readonly HabitLogRecord[]>,
  startDate: string,
  endDate: string,
): HeatmapCell[] {
  const dates = iterateDateRange(startDate, endDate);
  const indexedLogs = new Map<string, Map<string, HabitLogRecord>>();
  for (const habit of habits) {
    indexedLogs.set(habit.id, indexLogsByDate(logsByHabit.get(habit.id) ?? []));
  }

  return dates.map((date) => {
    let dueCount = 0;
    let totalCredit = 0;

    for (const habit of habits) {
      const schedules = schedulesByHabit.get(habit.id) ?? [];
      const effective = resolveEffectiveSchedule(habit, schedules, date);
      if (!effective.active || !effective.due) {
        continue;
      }
      dueCount += 1;
      const log = indexedLogs.get(habit.id)?.get(date);
      totalCredit += calculateDailyCredit(habit, effective, log);
    }

    return {
      date,
      dueCount,
      completionRatio: dueCount === 0 ? null : totalCredit / dueCount,
    };
  });
}

export function calculateWeekdayConsistency(
  habits: readonly HabitRecord[],
  schedulesByHabit: ReadonlyMap<string, readonly HabitScheduleRecord[]>,
  logsByHabit: ReadonlyMap<string, readonly HabitLogRecord[]>,
  startDate: string,
  endDate: string,
): WeekdayConsistency[] {
  const cells = calculateDailyHeatmap(habits, schedulesByHabit, logsByHabit, startDate, endDate);
  const dueTotals = [0, 0, 0, 0, 0, 0, 0];
  const ratioSums = [0, 0, 0, 0, 0, 0, 0];

  for (const cell of cells) {
    if (cell.dueCount === 0 || cell.completionRatio === null) {
      continue;
    }
    const weekday = getIsoWeekdayIndex(cell.date);
    dueTotals[weekday] = dueTotals[weekday]! + cell.dueCount;
    ratioSums[weekday] = ratioSums[weekday]! + cell.completionRatio * cell.dueCount;
  }

  return dueTotals.map((dueCount, weekdayIndex) => ({
    weekdayIndex,
    dueCount,
    averageRatio: dueCount === 0 ? null : ratioSums[weekdayIndex]! / dueCount,
  }));
}

export interface RoutineStepStatus {
  readonly habitId: string;
  readonly position: number;
  readonly active: boolean;
  readonly paused: boolean;
  readonly due: boolean;
  readonly completed: boolean;
  readonly currentValue: number;
  readonly targetValue: number;
}

export interface RoutineDateStatus {
  readonly date: string;
  readonly totalDueSteps: number;
  readonly completedDueSteps: number;
  readonly isComplete: boolean;
  readonly stepStatuses: readonly RoutineStepStatus[];
}

export function calculateRoutineStatusForDate(
  steps: readonly RoutineStepRecord[],
  habitsById: ReadonlyMap<string, HabitRecord>,
  schedulesByHabit: ReadonlyMap<string, readonly HabitScheduleRecord[]>,
  logsByHabit: ReadonlyMap<string, readonly HabitLogRecord[]>,
  date: string,
): RoutineDateStatus {
  const orderedSteps = [...steps].sort((a, b) => a.position - b.position);
  const stepStatuses: RoutineStepStatus[] = [];
  let totalDueSteps = 0;
  let completedDueSteps = 0;

  for (const step of orderedSteps) {
    const habit = habitsById.get(step.habitId);
    if (!habit) {
      continue;
    }
    const schedules = schedulesByHabit.get(habit.id) ?? [];
    const effective = resolveEffectiveSchedule(habit, schedules, date);
    const log = (logsByHabit.get(habit.id) ?? []).find((entry) => entry.logDate === date);
    const targetValue = log ? log.targetAtLog : habit.targetValue;
    const currentValue = log ? log.value : 0;
    const completed = isLogGoalMet(log);

    if (effective.active && effective.due) {
      totalDueSteps += 1;
      if (completed) {
        completedDueSteps += 1;
      }
    }

    stepStatuses.push({
      habitId: habit.id,
      position: step.position,
      active: effective.active,
      paused: effective.paused,
      due: effective.due,
      completed,
      currentValue,
      targetValue,
    });
  }

  return {
    date,
    totalDueSteps,
    completedDueSteps,
    isComplete: totalDueSteps > 0 && completedDueSteps === totalDueSteps,
    stepStatuses,
  };
}

export function buildHeatmapWindowStart(userToday: string, days = 365): string {
  return addDays(userToday, -(days - 1));
}
