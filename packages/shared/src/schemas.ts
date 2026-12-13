import { z } from "zod";
import { isValidDateString, isValidIanaTimezone } from "./dates.js";

export const TENDRIL_APP_NAME = "Tendril" as const;

export const healthResponseSchema = z.object({
  status: z.literal("ok"),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const dateStringSchema = z
  .string()
  .refine(isValidDateString, "Expected valid calendar date in YYYY-MM-DD format");

export const ianaTimezoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(isValidIanaTimezone, "Invalid IANA timezone");

export const themePreferenceSchema = z.enum(["light", "dark", "system"]);
export type ThemePreference = z.infer<typeof themePreferenceSchema>;

export const goalTypeSchema = z.enum(["binary", "numeric"]);
export type GoalType = z.infer<typeof goalTypeSchema>;

export const v2ScheduleTypeSchema = z.enum(["daily", "weekdays"]);
export type V2ScheduleType = z.infer<typeof v2ScheduleTypeSchema>;

export const scheduleTypeSchema = z.enum(["daily", "weekdays", "weekly_quota"]);
export type ScheduleType = z.infer<typeof scheduleTypeSchema>;

export const logStatusSchema = z.enum(["completed", "frozen", "skipped"]);
export type LogStatus = z.infer<typeof logStatusSchema>;

const emailSchema = z.string().trim().toLowerCase().pipe(z.email());
const passwordSchema = z.string().min(8).max(128);
const displayNameSchema = z.string().trim().min(1).max(80);
const colorKeySchema = z.string().trim().min(1).max(32);
const iconKeySchema = z.string().trim().min(1).max(32);

export const signupInputSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: displayNameSchema,
  timezone: ianaTimezoneSchema.default("UTC"),
});
export type SignupInput = z.infer<typeof signupInputSchema>;

export const loginInputSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof loginInputSchema>;

export const demoProvisionInputSchema = z.object({
  timezone: ianaTimezoneSchema.default("UTC"),
});
export type DemoProvisionInput = z.infer<typeof demoProvisionInputSchema>;

export const convertDemoInputSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: displayNameSchema,
});
export type ConvertDemoInput = z.infer<typeof convertDemoInputSchema>;

export const updateProfileInputSchema = z
  .object({
    displayName: displayNameSchema.optional(),
    timezone: ianaTimezoneSchema.optional(),
    themePreference: themePreferenceSchema.optional(),
  })
  .refine(
    (val) =>
      val.displayName !== undefined ||
      val.timezone !== undefined ||
      val.themePreference !== undefined,
    "At least one profile field must be provided",
  );
export type UpdateProfileInput = z.infer<typeof updateProfileInputSchema>;

export const userProfileSchema = z.object({
  id: z.uuid(),
  email: z.string().nullable(),
  displayName: z.string(),
  timezone: z.string(),
  themePreference: themePreferenceSchema,
  isDemo: z.boolean(),
  demoExpiresAt: z.string().nullable(),
  userToday: dateStringSchema,
});
export type UserProfile = z.infer<typeof userProfileSchema>;

function validateScheduleFields(
  data: {
    goalType?: GoalType | undefined;
    targetValue?: number | undefined;
    scheduleType?: V2ScheduleType | undefined;
    weekdaysMask?: number | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  if (data.goalType === "binary" && data.targetValue !== undefined && data.targetValue !== 1) {
    ctx.addIssue({
      code: "custom",
      path: ["targetValue"],
      message: "Binary habits must have targetValue equal to 1",
    });
  }
  if (data.scheduleType === "weekdays" && data.weekdaysMask === 0) {
    ctx.addIssue({
      code: "custom",
      path: ["weekdaysMask"],
      message: "Weekday schedule must select at least one day",
    });
  }
}

export const createHabitInputSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(280).nullable().optional(),
    colorKey: colorKeySchema,
    iconKey: iconKeySchema.nullable().optional(),
    goalType: goalTypeSchema,
    targetValue: z.number().int().min(1).max(100000).default(1),
    goalUnit: z.string().trim().max(24).nullable().optional(),
    scheduleType: v2ScheduleTypeSchema.default("daily"),
    weekdaysMask: z.number().int().min(0).max(127).default(127),
    allowPartialCredit: z.boolean().default(true),
  })
  .superRefine(validateScheduleFields);
export type CreateHabitInput = z.infer<typeof createHabitInputSchema>;

export const updateHabitInputSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(280).nullable().optional(),
    colorKey: colorKeySchema.optional(),
    iconKey: iconKeySchema.nullable().optional(),
    targetValue: z.number().int().min(1).max(100000).optional(),
    goalUnit: z.string().trim().max(24).nullable().optional(),
    scheduleType: v2ScheduleTypeSchema.optional(),
    weekdaysMask: z.number().int().min(0).max(127).optional(),
    isPaused: z.boolean().optional(),
    allowPartialCredit: z.boolean().optional(),
  })
  .superRefine(validateScheduleFields);
export type UpdateHabitInput = z.infer<typeof updateHabitInputSchema>;

export const archiveHabitInputSchema = z.object({
  archived: z.boolean(),
});
export type ArchiveHabitInput = z.infer<typeof archiveHabitInputSchema>;

export const upsertHabitLogInputSchema = z.object({
  value: z.number().int().min(0).max(100000),
});
export type UpsertHabitLogInput = z.infer<typeof upsertHabitLogInputSchema>;

export const habitRecordSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  colorKey: z.string(),
  iconKey: z.string().nullable(),
  goalType: goalTypeSchema,
  targetValue: z.number().int().min(1),
  goalUnit: z.string().nullable(),
  createdDate: dateStringSchema,
  archivedAt: dateStringSchema.nullable(),
});
export type HabitRecord = z.infer<typeof habitRecordSchema>;

export const habitScheduleRecordSchema = z.object({
  id: z.uuid(),
  habitId: z.uuid(),
  effectiveFrom: dateStringSchema,
  scheduleType: scheduleTypeSchema,
  weekdaysMask: z.number().int().min(0).max(127),
  weeklyTarget: z.number().int().min(1).max(7).nullable(),
  isPaused: z.boolean(),
  allowPartialCredit: z.boolean(),
});
export type HabitScheduleRecord = z.infer<typeof habitScheduleRecordSchema>;

export const habitLogRecordSchema = z.object({
  id: z.uuid(),
  habitId: z.uuid(),
  logDate: dateStringSchema,
  value: z.number().int().min(1),
  targetAtLog: z.number().int().min(1),
  status: logStatusSchema,
});
export type HabitLogRecord = z.infer<typeof habitLogRecordSchema>;

export const createRoutineInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(280).nullable().optional(),
  habitIds: z.array(z.uuid()).min(1).max(50),
});
export type CreateRoutineInput = z.infer<typeof createRoutineInputSchema>;

export const updateRoutineInputSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(280).nullable().optional(),
    habitIds: z.array(z.uuid()).min(1).max(50).optional(),
  })
  .refine(
    (val) => val.name !== undefined || val.description !== undefined || val.habitIds !== undefined,
    "At least one routine field must be provided",
  );
export type UpdateRoutineInput = z.infer<typeof updateRoutineInputSchema>;

export const completeRemainingInputSchema = z.object({
  date: dateStringSchema.optional(),
});
export type CompleteRemainingInput = z.infer<typeof completeRemainingInputSchema>;

export const routineStepRecordSchema = z.object({
  routineId: z.uuid(),
  habitId: z.uuid(),
  position: z.number().int().min(0),
});
export type RoutineStepRecord = z.infer<typeof routineStepRecordSchema>;

export const routineRecordSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  steps: z.array(routineStepRecordSchema),
});
export type RoutineRecord = z.infer<typeof routineRecordSchema>;

export const heatmapCellSchema = z.object({
  date: dateStringSchema,
  dueCount: z.number().int().min(0),
  completionRatio: z.number().min(0).max(1).nullable(),
});
export type HeatmapCell = z.infer<typeof heatmapCellSchema>;

export const weekdayConsistencySchema = z.object({
  weekdayIndex: z.number().int().min(0).max(6),
  dueCount: z.number().int().min(0),
  averageRatio: z.number().min(0).max(1).nullable(),
});
export type WeekdayConsistency = z.infer<typeof weekdayConsistencySchema>;

export const habitStreakSummarySchema = z.object({
  habitId: z.uuid(),
  currentStreak: z.number().int().min(0),
  longestStreak: z.number().int().min(0),
  totalCompletions: z.number().int().min(0),
  completionRate: z.number().min(0).max(1).nullable(),
});
export type HabitStreakSummary = z.infer<typeof habitStreakSummarySchema>;

export const analyticsOverviewSchema = z.object({
  startDate: dateStringSchema,
  endDate: dateStringSchema,
  heatmap: z.array(heatmapCellSchema),
  weekdays: z.array(weekdayConsistencySchema),
  habits: z.array(habitStreakSummarySchema),
});
export type AnalyticsOverview = z.infer<typeof analyticsOverviewSchema>;

export const apiErrorSchema = z.object({
  error: z.string(),
  code: z.string(),
  requestId: z.string().optional(),
});
export type ApiError = z.infer<typeof apiErrorSchema>;
