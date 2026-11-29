import { describe, expect, it } from "vitest";
import type { Config, Permission } from ".";
import { prepareImport } from "./prepare-import";
import { seedConfig } from "./seed";

const validity = {
  kind: "period" as const,
  startsAt: "2027-12-07T00:00:00.000Z",
  endsAt: "2027-12-14T00:00:00.000Z",
};
const revokedAt = "2027-12-10T09:00:12.345Z";
const configWith = (permissions: Permission[]): Config => ({ ...seedConfig, permissions });

describe.each([0, 1])("подготовка прямого/группового разрешения %s", (index) => {
  it.each([undefined, "2027-12-09T09:00:00.000Z", "2027-12-11T09:00:00.000Z", revokedAt])(
    "сохраняет точный текущий (в том числе будущий) отзыв вместо %s без мутации",
    (fileRevocation) => {
      const current = configWith([{ ...seedConfig.permissions[index], validity, revokedAt }]);
      const file = configWith([
        {
          ...seedConfig.permissions[index],
          validity,
          ...(fileRevocation ? { revokedAt: fileRevocation } : {}),
        },
      ]);
      const before = structuredClone({ current, file });
      const result = prepareImport(current, file);
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error("Ожидается совместимый импорт");
      expect(result.preview.config).toEqual(current);
      expect(result.preview.kept.map((row) => row.after.id)).toEqual(
        fileRevocation === revokedAt ? [] : [seedConfig.permissions[index].id],
      );
      expect({ current, file }).toEqual(before);
    },
  );
});

describe.each([0, 1])("несовместимость отозванного субъекта %s", (index) => {
  const currentPermission = { ...seedConfig.permissions[index], validity, revokedAt };
  it.each([
    { subject: { type: "user" as const, id: "vera" } },
    { subject: { type: "group" as const, id: "support" } },
    { serviceId: "mail" },
    { validity: { kind: "permanent" as const } },
    { validity: { ...validity, startsAt: "2027-12-08T00:00:00.000Z" } },
    { validity: { ...validity, endsAt: "2027-12-15T00:00:00.000Z" } },
  ])("отклоняет весь файл при изменении полей %j, даже с совпадающим отзывом", (change) => {
    const current = configWith([currentPermission]);
    const file = configWith([seedConfig.permissions[4], { ...currentPermission, ...change }]);
    const before = structuredClone({ current, file });
    expect(prepareImport(current, file)).toEqual({
      ok: false,
      errors: [
        expect.stringMatching(
          new RegExp(`permissions\\[1\\].*${currentPermission.id}.*субъект, сервис или срок`),
        ),
      ],
    });
    expect({ current, file }).toEqual(before);
  });
});

it("точные непересекающиеся различия: added-p5, removed-p6, changed-p3", () => {
  const current = configWith([
    ...seedConfig.permissions.slice(0, 4),
    { ...seedConfig.permissions[4], id: "p6" },
  ]);
  const file = configWith(
    seedConfig.permissions.map((p) => (p.id === "p3" ? { ...p, serviceId: "mail" } : p)),
  );
  const result = prepareImport(current, file);
  if (!result.ok) throw new Error("Ожидается совместимый импорт");
  expect(result.preview.added.map((p) => p.id)).toEqual(["p5"]);
  expect(result.preview.removed.map((p) => p.id)).toEqual(["p6"]);
  expect(result.preview.changed).toEqual([
    {
      before: seedConfig.permissions[2],
      after: { ...seedConfig.permissions[2], serviceId: "mail" },
    },
  ]);
  expect(result.preview.kept).toEqual([]);
  expect(result.preview.empty).toBe(false);
});
it("перестановка записей и ключей не создаёт различий; одинаковый отзыв не создаёт kept", () => {
  const current = configWith([
    { ...seedConfig.permissions[0], validity, revokedAt },
    seedConfig.permissions[1],
  ]);
  const file = configWith(
    [...current.permissions].reverse().map((p) => ({
      revokedAt: p.revokedAt,
      validity: p.validity,
      serviceId: p.serviceId,
      subject: { id: p.subject.id, type: p.subject.type },
      id: p.id,
    })),
  );
  const result = prepareImport(current, file);
  expect(result).toMatchObject({
    ok: true,
    preview: { added: [], removed: [], changed: [], kept: [], empty: true },
  });
});
it("только сохранённый отзыв не считается changed или empty", () => {
  expect(
    prepareImport(
      configWith([{ ...seedConfig.permissions[0], validity, revokedAt }]),
      configWith([{ ...seedConfig.permissions[0], validity }]),
    ),
  ).toMatchObject({
    ok: true,
    preview: {
      added: [],
      removed: [],
      changed: [],
      empty: false,
      kept: [{ after: { revokedAt } }],
    },
  });
});
it("изменение только членства отражается в сводке, без строк разрешений", () => {
  const file = {
    ...seedConfig,
    users: seedConfig.users.map((u) => (u.id === "anna" ? { ...u, groupIds: ["development"] } : u)),
  };
  expect(prepareImport(seedConfig, file)).toMatchObject({
    ok: true,
    preview: {
      empty: true,
      summary: {
        users: { added: 0, removed: 0, changed: 0 },
        groups: { added: 0, removed: 0, changed: 0 },
        services: { added: 0, removed: 0, changed: 0 },
        memberships: { added: 1, removed: 1, changed: 0 },
      },
    },
  });
});
it("сводка учитывает добавление, удаление и переименование сущностей", () => {
  const file = {
    ...seedConfig,
    users: [{ id: "new", name: "Новый", groupIds: [] }],
    groups: seedConfig.groups.slice(1),
    services: seedConfig.services.map((s) => ({ ...s, name: "Новое имя" })),
  };
  expect(prepareImport(seedConfig, file)).toMatchObject({
    ok: true,
    preview: {
      summary: {
        users: { added: 1, removed: 3, changed: 0 },
        groups: { added: 0, removed: 1, changed: 0 },
        services: { added: 0, removed: 0, changed: 3 },
        memberships: { added: 0, removed: 3, changed: 0 },
      },
    },
  });
});
it("отсутствующий отозванный ID удаляется, новый не наследует отзыв; пустой импорт допустим", () => {
  const current = configWith([{ ...seedConfig.permissions[0], validity, revokedAt }]);
  const file = configWith([{ ...seedConfig.permissions[0], id: "new", validity }]);
  expect(prepareImport(current, file)).toMatchObject({
    ok: true,
    preview: { added: [{ id: "new" }], removed: [{ id: "p1", revokedAt }], kept: [], changed: [] },
  });
  const result = prepareImport(current, file);
  if (!result.ok) throw new Error("Ожидается совместимый импорт");
  expect(result.preview.config.permissions[0].revokedAt).toBeUndefined();
  const empty = { users: [], groups: [], services: [], permissions: [] };
  expect(prepareImport(current, empty)).toMatchObject({
    ok: true,
    preview: { config: empty, added: [], removed: [{ id: "p1" }], kept: [] },
  });
});
