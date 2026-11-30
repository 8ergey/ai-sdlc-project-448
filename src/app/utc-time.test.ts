import { afterEach, expect, it, vi } from "vitest";
import { parseUtcTime, formatUtcTime } from "./utc-time";
import { formatPermissionValidity, formatUtcTimestamp } from ".";
afterEach(() => vi.unstubAllEnvs());
it("сохраняет точный UTC timestamp объяснения независимо от минутного ввода", () => {
  vi.stubEnv("TZ", "Pacific/Auckland");
  expect(formatUtcTimestamp("2026-03-05T09:00:12.345Z")).toBe("2026-03-05T09:00:12.345Z (UTC)");
  expect(formatUtcTimestamp("+010000-01-01T00:00:01.002Z")).toBe(
    "+010000-01-01T00:00:01.002Z (UTC)",
  );
});
it("показывает бессрочность и точные границы периода в UTC", () => {
  vi.stubEnv("TZ", "America/New_York");
  expect(formatPermissionValidity({ kind: "permanent" })).toBe("Бессрочно");
  for (const [startsAt, endsAt, expected] of [
    [
      "2026-03-01T00:00:00.000Z",
      "2026-03-11T00:00:00.000Z",
      "На период 2026-03-01T00:00:00.000Z — 2026-03-11T00:00:00.000Z (конец не включён, UTC)",
    ],
    [
      "2026-02-28T00:00:00.000Z",
      "2026-03-01T00:00:00.000Z",
      "На период 2026-02-28T00:00:00.000Z — 2026-03-01T00:00:00.000Z (конец не включён, UTC)",
    ],
    [
      "2026-12-31T00:00:00.000Z",
      "2027-01-01T00:00:00.000Z",
      "На период 2026-12-31T00:00:00.000Z — 2027-01-01T00:00:00.000Z (конец не включён, UTC)",
    ],
    [
      "9999-12-31T00:00:00.000Z",
      "+010000-01-02T00:00:00.000Z",
      "На период 9999-12-31T00:00:00.000Z — +010000-01-02T00:00:00.000Z (конец не включён, UTC)",
    ],
  ])
    expect(formatPermissionValidity({ kind: "period", startsAt, endsAt })).toBe(expected);
});
it.each(["Europe/Berlin", "America/New_York", "Pacific/Auckland"])(
  "точное время в %s всегда означает UTC даже при DST",
  (zone) => {
    vi.stubEnv("TZ", zone);
    for (const input of [
      "2026-03-08T02:30",
      "2026-03-29T02:30",
      "2026-10-25T02:30",
      "2026-11-01T01:30",
      "0001-01-01T00:00",
      "10000-01-01T00:00",
    ]) {
      const date = parseUtcTime(input);
      expect(date?.toISOString()).toBe(
        input.startsWith("10000") ? "+010000-01-01T00:00:00.000Z" : `${input}:00.000Z`,
      );
      expect(formatUtcTime(date!)).toBe(input);
    }
  },
);
it.each([
  "",
  "2026-02-29T09:00",
  "2026-04-31T09:00",
  "2026-01-01T24:00",
  "2026-01-01T09:60",
  "2026-01-01",
  "2026-01-01T09:00Z",
  "2026-01-01T09:00:01",
])("отвергает %s", (input) => expect(parseUtcTime(input)).toBeNull());
