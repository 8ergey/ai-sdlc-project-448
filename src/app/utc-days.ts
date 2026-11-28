const UTC_MIDNIGHT = "T00:00:00.000Z";
const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;

export const isUtcMidnight = (value: unknown): value is string => {
  if (
    typeof value !== "string" ||
    !value.endsWith(UTC_MIDNIGHT) ||
    !CALENDAR_DAY.test(value.slice(0, -UTC_MIDNIGHT.length))
  ) {
    return false;
  }
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
};

export const parseUtcDay = (value: string): Date | null => {
  const midnight = value + UTC_MIDNIGHT;
  return isUtcMidnight(midnight) ? new Date(midnight) : null;
};

export const shiftUtcDay = (midnight: Date, days: number): string => {
  const date = new Date(midnight.getTime());
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString();
};
