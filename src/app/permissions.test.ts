import { describe, expect, it } from "vitest";
import { calculateAccess } from "../domain/access";
import { addPermission, removePermission, revokePermission } from "./permissions";
import type { PermissionRequest } from ".";
import type { Subject } from "../domain/model";
import { seedConfig } from "./seed";
import { exportConfig } from "./config-file";

const accessOf = (config: typeof seedConfig, userId: string, serviceId: string) =>
  calculateAccess(config, { userId, serviceId, at: new Date("2026-01-01T00:00:00Z") });

const at = new Date("2027-12-08T12:00:00Z");
const permanent = { kind: "permanent" } as const;
const period = (startsAt: string, expiresAt: string): PermissionRequest => ({
  kind: "period",
  startsAt,
  expiresAt,
});
const vera = { type: "user", id: "vera" } as const;
const grant = (
  config: typeof seedConfig,
  subject: Subject,
  serviceId: string,
  request: PermissionRequest = permanent,
) => {
  const result = addPermission(config, subject, serviceId, request);
  if (!result.ok) {
    throw new Error(result.message);
  }
  return result.config;
};

describe("добавление разрешения", () => {
  it("добавляет постоянное разрешение пользователю и не трогает остальные", () => {
    const next = grant(seedConfig, vera, "ledger");

    expect(next.permissions).toHaveLength(seedConfig.permissions.length + 1);
    expect(next.permissions.slice(0, seedConfig.permissions.length)).toEqual(
      seedConfig.permissions,
    );
    expect(accessOf(next, "vera", "ledger").granted).toBe(true);
  });

  it("добавляет разрешение группе, и доступ получают её участники", () => {
    const next = grant(seedConfig, { type: "group", id: "support" }, "ledger");

    expect(accessOf(next, "boris", "ledger").granted).toBe(true);
    expect(accessOf(next, "vera", "ledger").granted).toBe(false);
  });

  it("не создаёт дубль уже выданного разрешения", () => {
    const result = addPermission(seedConfig, { type: "user", id: "anna" }, "ledger", permanent);

    expect(result).toEqual({ ok: false, message: "Это разрешение уже выдано бессрочно" });
  });

  it("не мутирует исходную конфигурацию и выдаёт уникальные идентификаторы", () => {
    const before = structuredClone(seedConfig);
    const first = grant(seedConfig, vera, "ledger");
    const second = grant(first, vera, "mail");

    expect(seedConfig).toEqual(before);
    const ids = second.permissions.map((permission) => permission.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each([
    [
      "2027-12-08T09:15",
      "2027-12-08T15:45",
      "2027-12-08T09:15:00.000Z",
      "2027-12-08T15:45:00.000Z",
    ],
    [
      "2027-12-31T23:30",
      "2028-01-01T00:30",
      "2027-12-31T23:30:00.000Z",
      "2028-01-01T00:30:00.000Z",
    ],
    [
      "2028-02-29T12:00",
      "2028-03-01T09:00",
      "2028-02-29T12:00:00.000Z",
      "2028-03-01T09:00:00.000Z",
    ],
  ])("сохраняет точные границы %s – %s", (startsAt, expiresAt, start, end) => {
    const next = grant(seedConfig, vera, "ledger", period(startsAt, expiresAt));
    const expected = { kind: "period", startsAt: start, endsAt: end };
    expect(next.permissions.at(-1)?.validity).toEqual(expected);
    expect(JSON.parse(exportConfig(next)).permissions.at(-1).validity).toEqual(expected);
  });

  it.each([
    ["", "2027-12-09T09:00", "начало"],
    ["2027-12-09T09:00", "", "окончание"],
    ["2027-02-29T09:00", "2027-12-09T09:00", "Начало"],
    ["2027-12-08T09:00", "2028-04-31T09:00", "Окончание"],
    ["2027-12-09T09:00", "2027-12-08T09:00", "позже начала"],
    ["2027-12-09T09:00", "2027-12-09T09:00", "позже начала"],
  ])("отклоняет неверный ввод %s – %s", (startsAt, expiresAt, reason) => {
    expect(addPermission(seedConfig, vera, "ledger", period(startsAt, expiresAt))).toEqual({
      ok: false,
      message: expect.stringContaining(reason),
    });
  });

  it("сохраняет исторический интервал для проверки прошлого", () => {
    const result = addPermission(
      seedConfig,
      vera,
      "ledger",
      period("2027-12-07T00:00", "2027-12-08T00:00"),
    );

    expect(result).toMatchObject({ ok: true });
  });

  it("сохраняет пересекающиеся и соседние независимые разрешения", () => {
    const first = grant(seedConfig, vera, "ledger", period("2027-12-07T00:00", "2027-12-14T00:00"));
    const existing = first.permissions.at(-1);
    expect(
      addPermission(first, vera, "ledger", period("2027-12-13T00:00", "2027-12-14T00:00")),
    ).toMatchObject({ ok: true });

    const next = grant(first, vera, "ledger", period("2027-12-14T00:00", "2027-12-15T00:00"));
    const added = next.permissions[next.permissions.length - 1];
    expect(added.id).not.toBe(existing?.id);
    expect(removePermission(next, added.id)).toEqual(first);
  });

  it("выдаёт временное разрешение рядом с бессрочным", () => {
    const result = addPermission(
      seedConfig,
      { type: "user", id: "anna" },
      "ledger",
      period("2027-12-09T00:00", "2027-12-10T00:00"),
    );

    expect(result).toMatchObject({ ok: true });
  });

  it.each(["2027-12-08", "2027-12-09"])("бессрочная выдача сосуществует с периодом %s", (day) => {
    const first = grant(seedConfig, vera, "ledger", period(`${day}T00:00`, `${day}T23:59`));

    expect(addPermission(first, vera, "ledger", permanent)).toMatchObject({ ok: true });
  });

  it("бессрочная выдача сохраняет истёкшую запись с её ID", () => {
    const first = grant(seedConfig, vera, "ledger", period("2027-12-08T00:00", "2027-12-09T00:00"));
    const result = addPermission(first, vera, "ledger", permanent);

    expect(result).toMatchObject({
      ok: true,
      config: {
        permissions: [
          ...first.permissions,
          expect.objectContaining({ id: "p7", validity: permanent }),
        ],
      },
    });
  });
});

describe("отзыв разрешения", () => {
  it("убирает только выбранное разрешение", () => {
    const next = removePermission(seedConfig, "p1");

    expect(next.permissions.map((permission) => permission.id)).toEqual(["p2", "p3", "p4", "p5"]);
  });

  it("сохраняет независимый источник доступа того же сотрудника", () => {
    const next = removePermission(seedConfig, "p1");
    const result = accessOf(next, "anna", "ledger");

    expect(result.granted).toBe(true);
    expect(result.sources).toEqual([{ kind: "group", permissionId: "p2", groupId: "accounting" }]);
  });

  it("закрывает доступ, когда источник был единственным", () => {
    const next = removePermission(seedConfig, "p3");

    expect(accessOf(next, "boris", "repository").granted).toBe(false);
  });

  it("не меняет конфигурацию при неизвестном идентификаторе", () => {
    expect(removePermission(seedConfig, "missing")).toEqual(seedConfig);
  });
});

describe("досрочный отзыв без удаления", () => {
  const config = grant(seedConfig, vera, "ledger", period("2027-12-07T00:00", "2027-12-14T00:00"));
  it("меняет только выбранную запись, сохраняя её ID и исходный период", () => {
    const before = structuredClone(config);
    const result = revokePermission(config, "p6", at);
    expect(result).toEqual({
      ok: true,
      config: {
        ...config,
        permissions: [
          ...config.permissions.slice(0, -1),
          { ...config.permissions.at(-1), revokedAt: "2027-12-08T12:00:00.000Z" },
        ],
      },
    });
    expect(config).toEqual(before);
  });
});

it.each(["missing", "permanent", "repeated", "invalid", "before", "end", "after"])(
  "отказ отзыва %s не меняет конфигурацию",
  (caseName) => {
    const first = grant(seedConfig, vera, "ledger", period("2027-12-07T00:00", "2027-12-14T00:00"));
    const config =
      caseName === "repeated"
        ? {
            ...first,
            permissions: first.permissions.map((p) =>
              p.id === "p6" ? { ...p, revokedAt: "2027-12-08T00:00:00.000Z" } : p,
            ),
          }
        : first;
    const before = structuredClone(config);
    const moments: Record<string, Date> = {
      invalid: new Date(NaN),
      before: new Date("2027-12-06T23:59:59.999Z"),
      end: new Date("2027-12-14T00:00:00Z"),
      after: new Date("2027-12-15T00:00:00Z"),
    };
    expect(
      revokePermission(
        config,
        caseName === "missing" ? "absent" : caseName === "permanent" ? "p1" : "p6",
        moments[caseName] ?? at,
      ),
    ).toMatchObject({ ok: false, message: expect.any(String) });
    expect(config).toEqual(before);
  },
);
it("разрешает отзыв ровно в начале периода", () => {
  const config = grant(seedConfig, vera, "ledger", period("2027-12-07T00:00", "2027-12-14T00:00"));
  expect(revokePermission(config, "p6", new Date("2027-12-07T00:00:00Z"))).toMatchObject({
    ok: true,
    config: {
      permissions: expect.arrayContaining([
        expect.objectContaining({ id: "p6", revokedAt: "2027-12-07T00:00:00.000Z" }),
      ]),
    },
  });
});
it.each([
  ["2027-12-10T00:00:00.000Z", "2027-12-10", true],
  ["2027-12-10T09:00:00.000Z", "2027-12-10", true],
  ["2027-12-10T09:00:00.000Z", "2027-12-11", true],
  ["2027-12-07T00:00:00.000Z", "2027-12-07", true],
])("новая выдача после отзыва %s с %s: %s", (revokedAt, firstDay, ok) => {
  const first = grant(seedConfig, vera, "ledger", period("2027-12-07T00:00", "2027-12-14T00:00"));
  const config = {
    ...first,
    permissions: first.permissions.map((p) => (p.id === "p6" ? { ...p, revokedAt } : p)),
  };
  const result = addPermission(
    config,
    vera,
    "ledger",
    period(`${firstDay}T00:00`, "2027-12-15T00:00"),
  );
  expect(result.ok).toBe(ok);
});
it.each(["2027-12-07T00:00:00.000Z", "2027-12-08T12:00:00.000Z"])(
  "бессрочная выдача после фактического конца %s сохраняет отозванную запись",
  (revokedAt) => {
    const first = grant(seedConfig, vera, "ledger", period("2027-12-07T00:00", "2027-12-14T00:00"));
    const config = {
      ...first,
      permissions: first.permissions.map((p) => (p.id === "p6" ? { ...p, revokedAt } : p)),
    };
    expect(addPermission(config, vera, "ledger", permanent)).toMatchObject({ ok: true });
  },
);
