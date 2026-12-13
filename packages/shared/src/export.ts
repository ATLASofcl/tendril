import type { HabitRecord, HabitScheduleRecord, LogStatus, RoutineRecord } from "./schemas.js";

export interface CsvLogExportRow {
  readonly logDate: string;
  readonly habitName: string;
  readonly goalType: "binary" | "numeric";
  readonly value: number;
  readonly targetAtLog: number;
  readonly goalUnit: string | null;
  readonly status: LogStatus;
}

export interface JsonUserExport {
  readonly exportedAt: string;
  readonly user: {
    readonly id: string;
    readonly email: string | null;
    readonly displayName: string;
    readonly timezone: string;
  };
  readonly habits: readonly (HabitRecord & {
    readonly schedules: readonly HabitScheduleRecord[];
    readonly logs: readonly {
      readonly id: string;
      readonly logDate: string;
      readonly value: number;
      readonly targetAtLog: number;
      readonly status: LogStatus;
    }[];
  })[];
  readonly routines: readonly RoutineRecord[];
}

const FORMULA_TRIGGER_PATTERN = /^[=+\-@\t\r]/;
const CSV_NEEDS_QUOTING_PATTERN = /[",\r\n]/;

/**
 * Escapes a single CSV field per RFC 4180 and neutralizes spreadsheet formula
 * injection by prefixing leading =, +, -, @, tab, or carriage-return bytes with '.
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return "";
  }
  const raw = String(value);
  const safe = FORMULA_TRIGGER_PATTERN.test(raw) ? `'${raw}` : raw;
  if (CSV_NEEDS_QUOTING_PATTERN.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function serializeCsvExport(rows: readonly CsvLogExportRow[]): string {
  const header = "log_date,habit_name,goal_type,value,target_at_log,goal_unit,status";
  const lines = rows.map((row) =>
    [
      escapeCsvCell(row.logDate),
      escapeCsvCell(row.habitName),
      escapeCsvCell(row.goalType),
      escapeCsvCell(row.value),
      escapeCsvCell(row.targetAtLog),
      escapeCsvCell(row.goalUnit),
      escapeCsvCell(row.status),
    ].join(","),
  );
  return `${[header, ...lines].join("\r\n")}\r\n`;
}

export function serializeJsonExport(payload: JsonUserExport): string {
  return `${JSON.stringify(payload, null, 2)}\n`;
}
