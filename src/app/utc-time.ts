import type { PermissionValidity } from "../domain/model";
import { formatUtcDay, parseUtcDay, shiftUtcDay } from "./utc-days";

/** datetime-local в этом приложении всегда задаёт минуту UTC. */
export const parseUtcTime = (value: string): Date | null => {
  const match = /^(\d{4}|[1-9]\d{4,})-\d{2}-\d{2}T(\d{2}):(\d{2})$/.exec(value);
  if (match === null) return null;
  const date = parseUtcDay(value.split("T")[0]);
  const hour = Number(match[2]);
  const minute = Number(match[3]);
  if (date === null || hour > 23 || minute > 59) return null;
  date.setUTCHours(hour, minute);
  return Number.isFinite(date.getTime()) ? date : null;
};

export const formatUtcTime = (value: Date): string =>
  `${formatUtcDay(value)}T${value.toISOString().split("T")[1].slice(0, 5)}`;

/** Точный канонический момент из результата расчёта или конфигурации. */
export const formatUtcTimestamp = (value: string): string => `${value} (UTC)`;

export const formatPermissionValidity = (validity: PermissionValidity): string => {
  if (validity.kind === "permanent") return "Бессрочно";
  const lastDay = shiftUtcDay(new Date(validity.endsAt), -1);
  if (lastDay === null) throw new Error("Недействительная граница периода");
  return `На период ${formatUtcDay(new Date(validity.startsAt))} — ${formatUtcDay(lastDay)} UTC`;
};

export const isUtcTimestamp = (value: unknown): value is string => {
  if (
    typeof value !== "string" ||
    !/^(?:\d{4}|\+\d{6})-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  )
    return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
};
