import { getIsoWeekdayBit } from "./dates.js";
import type { HabitRecord, HabitScheduleRecord } from "./schemas.js";

export interface EffectiveScheduleResult {
  readonly active: boolean;
  readonly paused: boolean;
  readonly due: boolean;
  readonly allowPartialCredit: boolean;
  readonly schedule: HabitScheduleRecord | null;
}

/**
 * Resolves the schedule rule in effect for a habit on calendar date `date`.
 * Returns inactive outside [createdDate, archivedAt] and evaluates due status
 * from the latest habit_schedules row with effectiveFrom <= date.
 */
export function resolveEffectiveSchedule(
  habit: Pick<HabitRecord, "createdDate" | "archivedAt">,
  schedules: readonly HabitScheduleRecord[],
  date: string,
): EffectiveScheduleResult {
  if (date < habit.createdDate || (habit.archivedAt !== null && date > habit.archivedAt)) {
    return {
      active: false,
      paused: false,
      due: false,
      allowPartialCredit: false,
      schedule: null,
    };
  }

  let matched: HabitScheduleRecord | null = null;
  for (const row of schedules) {
    if (row.effectiveFrom <= date) {
      if (matched === null || row.effectiveFrom > matched.effectiveFrom) {
        matched = row;
      }
    }
  }

  if (matched === null) {
    return {
      active: false,
      paused: false,
      due: false,
      allowPartialCredit: false,
      schedule: null,
    };
  }

  if (matched.isPaused) {
    return {
      active: true,
      paused: true,
      due: false,
      allowPartialCredit: matched.allowPartialCredit,
      schedule: matched,
    };
  }

  const due =
    matched.scheduleType === "daily" ||
    (matched.scheduleType === "weekdays" &&
      (matched.weekdaysMask & getIsoWeekdayBit(date)) !== 0);

  return {
    active: true,
    paused: false,
    due,
    allowPartialCredit: matched.allowPartialCredit,
    schedule: matched,
  };
}
