const UTC_MIDNIGHT = "T00:00:00.000Z";
const ISO_DAY = /^(?:\d{4}|\+\d{6})-\d{2}-\d{2}$/;
const CALENDAR_DAY = /^(\d{4}|[1-9]\d{4,})-(\d{2}-\d{2})$/;

export const isUtcMidnight = (value: unknown): value is string => {
  if (
    typeof value !== "string" ||
    !value.endsWith(UTC_MIDNIGHT) ||
    !ISO_DAY.test(value.slice(0, -UTC_MIDNIGHT.length))
  ) {
    return false;
  }
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
};

export const parseUtcDay = (value: string): Date | null => {
  const match = CALENDAR_DAY.exec(value);
  if (match === null) return null;
  const year = match[1];
  const isoYear = year.length === 4 ? year : `+${year.padStart(6, "0")}`;
  const midnight = `${isoYear}-${match[2]}${UTC_MIDNIGHT}`;
  return isUtcMidnight(midnight) ? new Date(midnight) : null;
};

export const formatUtcDay = (value: Date): string => {
  const day = value.toISOString().split("T")[0];
  return day.startsWith("+") ? `${Number(day.slice(1, 7))}${day.slice(7)}` : day;
};

export const shiftUtcDay = (midnight: Date, days: number): Date | null => {
  const date = new Date(midnight.getTime());
  date.setUTCDate(date.getUTCDate() + days);
  return Number.isFinite(date.getTime()) ? date : null;
};
