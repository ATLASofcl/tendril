export interface CalendarDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAYS_PER_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  if (month < 1 || month > 12 || !Number.isInteger(month) || !Number.isInteger(year)) {
    throw new RangeError(`Invalid year/month: ${year}-${month}`);
  }
  if (month === 2 && isLeapYear(year)) {
    return 29;
  }
  return DAYS_PER_MONTH[month - 1]!;
}

export function parseDateString(dateStr: string): CalendarDate {
  const match = DATE_PATTERN.exec(dateStr);
  if (!match) {
    throw new RangeError(`Invalid date string: ${dateStr}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new RangeError(`Out-of-range calendar date: ${dateStr}`);
  }
  return { year, month, day };
}

export function isValidDateString(value: string): boolean {
  try {
    parseDateString(value);
    return true;
  } catch {
    return false;
  }
}

export function formatDateString(date: CalendarDate): string {
  const y = String(date.year).padStart(4, "0");
  const m = String(date.month).padStart(2, "0");
  const d = String(date.day).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Converts a YYYY-MM-DD calendar date to integer days since 1970-01-01
 * using Howard Hinnant's civil-to-days algorithm (timezone- and DST-free).
 */
export function toEpochDays(dateStr: string): number {
  const { year, month, day } = parseDateString(dateStr);
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const mAdj = month + (month > 2 ? -3 : 9);
  const doy = Math.floor((153 * mAdj + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/**
 * Inverse of toEpochDays: converts integer days since 1970-01-01 back to YYYY-MM-DD.
 */
export function fromEpochDays(epochDays: number): string {
  const z = epochDays + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365,
  );
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp + (mp < 10 ? 3 : -9);
  const year = month <= 2 ? y + 1 : y;
  return formatDateString({ year, month, day });
}

export function addDays(dateStr: string, deltaDays: number): string {
  return fromEpochDays(toEpochDays(dateStr) + deltaDays);
}

export function diffDays(startDateStr: string, endDateStr: string): number {
  return toEpochDays(endDateStr) - toEpochDays(startDateStr);
}

/**
 * Returns Monday-indexed ISO weekday (0 = Monday .. 6 = Sunday).
 * 1970-01-01 (epochDay 0) was a Thursday (index 3).
 */
export function getIsoWeekdayIndex(dateStr: string): number {
  const days = toEpochDays(dateStr);
  return (((days + 3) % 7) + 7) % 7;
}

/**
 * Returns the single-bit mask (1 = Mon .. 64 = Sun) for a YYYY-MM-DD date.
 */
export function getIsoWeekdayBit(dateStr: string): number {
  return 1 << getIsoWeekdayIndex(dateStr);
}

export function iterateDateRange(startDateStr: string, endDateStr: string): string[] {
  const startDays = toEpochDays(startDateStr);
  const endDays = toEpochDays(endDateStr);
  if (startDays > endDays) {
    return [];
  }
  const dates: string[] = [];
  for (let d = startDays; d <= endDays; d += 1) {
    dates.push(fromEpochDays(d));
  }
  return dates;
}

export function isValidIanaTimezone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function getUserToday(now: Date, ianaTimezone: string): string {
  if (!isValidIanaTimezone(ianaTimezone)) {
    throw new RangeError(`Invalid IANA timezone: ${ianaTimezone}`);
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: ianaTimezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  if (!year || !month || !day) {
    throw new Error(`Failed to format date parts for timezone: ${ianaTimezone}`);
  }
  return `${year}-${month}-${day}`;
}
