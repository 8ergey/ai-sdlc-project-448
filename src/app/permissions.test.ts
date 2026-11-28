import { describe, expect, it } from "vitest";
import { calculateAccess } from "../domain/access";
import { addPermission, removePermission } from "./permissions";
import type { PermissionRequest } from ".";
import type { Subject } from "../domain/model";
import { seedConfig } from "./seed";
import { exportConfig } from "./config-file";

const accessOf = (config: typeof seedConfig, userId: string, serviceId: string) =>
  calculateAccess(config, { userId, serviceId, at: new Date("2026-01-01T00:00:00Z") });

const at = new Date("2027-12-08T12:00:00Z");
const permanent = { kind: "permanent" } as const;
const period = (firstDay: string, lastDay = firstDay): PermissionRequest => ({
  kind: "period",
  firstDay,
  lastDay,
});
const vera = { type: "user", id: "vera" } as const;
const grant = (
  config: typeof seedConfig,
  subject: Subject,
  serviceId: string,
  request: PermissionRequest = permanent,
) => {
  const result = addPermission(config, subject, serviceId, request, at);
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
    const result = addPermission(seedConfig, { type: "user", id: "anna" }, "ledger", permanent, at);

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
    ["2027-12-07", "2027-12-08", "2027-12-09"],
    ["2027-12-31", "2027-12-31", "2028-01-01"],
    ["2028-02-29", "2028-02-29", "2028-03-01"],
  ])("сохраняет период %s – %s с исключённой границей UTC", (firstDay, lastDay, exclusiveDay) => {
    const next = grant(seedConfig, vera, "ledger", period(firstDay, lastDay));

    const expected = {
      kind: "period",
      startsAt: firstDay + "T00:00:00.000Z",
      endsAt: exclusiveDay + "T00:00:00.000Z",
    };
    expect(next.permissions.at(-1)?.validity).toEqual(expected);
    expect(JSON.parse(exportConfig(next)).permissions.at(-1).validity).toEqual(expected);
  });

  it.each([
    ["", "", "первую и последнюю"],
    ["", "2027-12-09", "первую"],
    ["2027-12-09", "", "последнюю"],
    ["2027-02-29", "2027-12-09", "Первая дата"],
    ["2027-12-08", "2028-04-31", "Последняя дата"],
    ["2027-12-09", "2027-12-08", "раньше"],
  ])("отклоняет неверный ввод %s – %s", (firstDay, lastDay, reason) => {
    const result = addPermission(seedConfig, vera, "ledger", period(firstDay, lastDay), at);

    expect(result).toEqual({ ok: false, message: expect.stringContaining(reason) });
  });

  it("отклоняет выдачу ровно в момент окончания периода", () => {
    const result = addPermission(
      seedConfig,
      vera,
      "ledger",
      period("2027-12-07"),
      new Date("2027-12-08T00:00:00Z"),
    );

    expect(result).toEqual({ ok: false, message: expect.stringContaining("истёк") });
  });

  it("отклоняет пересечение, допускает соседство и отзывает только выбранный ID", () => {
    const first = grant(seedConfig, vera, "ledger", period("2027-12-07", "2027-12-13"));
    const existing = first.permissions.at(-1);
    expect(addPermission(first, vera, "ledger", period("2027-12-13"), at)).toEqual({
      ok: false,
      message: expect.stringContaining("пересекается"),
    });

    const next = grant(first, vera, "ledger", period("2027-12-14"));
    const added = next.permissions[next.permissions.length - 1];
    expect(added.id).not.toBe(existing?.id);
    expect(removePermission(next, added.id)).toEqual(first);
  });

  it("отклоняет временную выдачу при бессрочной записи", () => {
    const result = addPermission(
      seedConfig,
      { type: "user", id: "anna" },
      "ledger",
      period("2027-12-09"),
      at,
    );

    expect(result).toMatchObject({ ok: false, message: expect.stringContaining("бессрочно") });
  });

  it.each(["2027-12-08", "2027-12-09"])("бессрочная выдача конфликтует с периодом %s", (day) => {
    const first = grant(seedConfig, vera, "ledger", period(day));

    expect(addPermission(first, vera, "ledger", permanent, at)).toMatchObject({ ok: false });
  });

  it("бессрочная выдача сохраняет истёкшую запись с её ID", () => {
    const first = grant(seedConfig, vera, "ledger", period("2027-12-08"));
    const result = addPermission(
      first,
      vera,
      "ledger",
      permanent,
      new Date("2027-12-09T00:00:00Z"),
    );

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
