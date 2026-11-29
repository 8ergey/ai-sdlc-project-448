import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSimulator } from ".";
import type { Config, PermissionRequest } from ".";
import { exportConfig } from "./config-file";
import { seedConfig } from "./seed";
import { STORAGE_KEY } from "./storage";
import { parseConfigFile as parseV1 } from "../../tests/fixtures/config-v1/app/config-file";
import { parseConfigFile as parseV2 } from "../../tests/fixtures/config-v2/app/config-file";

const timedConfig: Config = {
  ...seedConfig,
  permissions: [
    {
      ...seedConfig.permissions[1],
      validity: {
        kind: "period",
        startsAt: "2027-12-07T00:00:00.000Z",
        endsAt: "2027-12-14T00:00:00.000Z",
      },
    },
  ],
};

const renderSimulator = () => {
  const hook = renderHook(useSimulator);
  return {
    ...hook,
    workspace: () => {
      const { workspace } = hook.result.current;
      if (workspace === null) {
        throw new Error("Конфигурация должна быть доступна");
      }
      return workspace;
    },
  };
};

const clock = (iso: string) => vi.setSystemTime(new Date(iso));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe.each([0, 1])("защита отзыва для субъекта %s", (permissionIndex) => {
  it.each([
    ["v3 без отзыва", 3, undefined],
    ["v3 с более поздним отзывом", 3, "2027-12-11T09:00:00.000Z"],
    ["v3 с более ранним отзывом", 3, "2027-12-09T09:00:00.000Z"],
    ["v2 без отзыва", 2, undefined],
    ["v2 с неизвестным полем отзыва", 2, "2027-12-10T09:00:00.000Z"],
    ["v1 с преобразованием в бессрочное", 1, undefined],
    ["v1 с неизвестным полем отзыва", 1, "2027-12-10T09:00:00.000Z"],
  ])("импорт снимка до отзыва сохраняет отсутствие доступа: %s", (_, version, revokedAt) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    clock("2027-12-01T12:00:00.000Z");
    localStorage.setItem(
      STORAGE_KEY,
      exportConfig({
        users: [seedConfig.users[0]],
        groups: [seedConfig.groups[0]],
        services: [seedConfig.services[0]],
        permissions: [
          {
            ...seedConfig.permissions[permissionIndex],
            validity: timedConfig.permissions[0].validity,
          },
        ],
      }),
    );
    const { result, workspace } = renderSimulator();
    act(() => workspace().selectEvaluationTime("2027-12-11T12:00"));
    const id = seedConfig.permissions[permissionIndex].id;
    const exported = workspace().exportJson();
    expect(workspace().checkAccess("anna", "ledger").granted).toBe(true);
    act(() => expect(workspace().revokePermission(id, "2027-12-10T09:00")).toEqual({ ok: true }));
    expect(workspace().checkAccess("anna", "ledger").granted).toBe(false);
    const current = workspace().config;
    const saved = localStorage.getItem(STORAGE_KEY);
    const currentExport = workspace().exportJson();
    const access = workspace().checkAccess("anna", "ledger");
    const file = JSON.parse(exported);
    file.version = version;
    file.users[0].name = "Имя из старого снимка";
    if (revokedAt !== undefined) file.permissions[0].revokedAt = revokedAt;
    act(() =>
      expect(result.current.importJson(JSON.stringify(file))).toEqual(
        version === 1
          ? {
              status: "error",
              errors: [
                `permissions[0]: разрешение «${id}» уже отозвано; изменён субъект, сервис или срок`,
              ],
            }
          : { status: "confirmation-required" },
      ),
    );
    expect(workspace().config).toEqual(current);
    expect(workspace().exportJson()).toBe(currentExport);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
    expect(
      result.current.importPreview?.kept.map(({ before, after }) => ({
        id: after.id,
        fileRevocation: before.revokedAt,
        savedRevocation: after.revokedAt,
      })),
    ).toEqual(
      version === 1
        ? undefined
        : [
            {
              id,
              fileRevocation: version === 3 ? revokedAt : undefined,
              savedRevocation: "2027-12-10T09:00:00.000Z",
            },
          ],
    );
    if (version !== 1) act(() => result.current.confirmImport());
    expect(workspace().checkAccess("anna", "ledger").granted).toBe(false);
    expect(workspace().evaluationTime).toBe("2027-12-11T12:00");
    const expected =
      version === 1
        ? current
        : {
            ...current,
            users: current.users.map((u) => ({ ...u, name: "Имя из старого снимка" })),
          };
    expect(workspace().config).toEqual(expected);
    expect(workspace().exportJson()).toBe(exportConfig(expected));
    expect(workspace().checkAccess("anna", "ledger")).toEqual(access);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(exportConfig(expected));
    expect(result.current.migrationSource).toBeNull();
  });
});

describe("атомарность импорта при назначенном отзыве", () => {
  const revokedAt = "2027-12-10T09:00:12.345Z";
  const revokedConfig: Config = {
    ...seedConfig,
    permissions: seedConfig.permissions.slice(0, 2).map((permission) => ({
      ...permission,
      validity: timedConfig.permissions[0].validity,
      revokedAt,
    })),
  };

  it("собирает все конфликты по позициям файла, не применяя соседние корректные изменения", () => {
    localStorage.setItem(STORAGE_KEY, exportConfig(revokedConfig));
    const { result, workspace, unmount } = renderSimulator();
    act(() => workspace().selectEvaluationTime("2027-12-11T12:00"));
    const before = workspace().exportJson();
    const access = workspace().checkAccess("anna", "ledger");
    const file = {
      ...revokedConfig,
      users: [...revokedConfig.users].reverse(),
      groups: revokedConfig.groups.map((group) => ({ ...group, name: "Из файла" })),
      services: [...revokedConfig.services, { id: "new", name: "Новый сервис" }],
      permissions: [
        seedConfig.permissions[4],
        {
          ...revokedConfig.permissions[1],
          serviceId: "mail",
          revokedAt: "2027-12-11T00:00:00.000Z",
        },
        {
          ...seedConfig.permissions[0],
          serviceId: "mail",
          validity: timedConfig.permissions[0].validity,
        },
        seedConfig.permissions[2],
      ],
    };
    act(() =>
      expect(result.current.importJson(exportConfig(file))).toEqual({
        status: "error",
        errors: [
          "permissions[1]: разрешение «p2» уже отозвано; изменён субъект, сервис или срок",
          "permissions[2]: разрешение «p1» уже отозвано; изменён субъект, сервис или срок",
        ],
      }),
    );
    expect(workspace().config).toEqual(revokedConfig);
    expect(workspace().exportJson()).toBe(before);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(before);
    expect(workspace().evaluationTime).toBe("2027-12-11T12:00");
    expect(workspace().checkAccess("anna", "ledger")).toEqual(access);
    unmount();
    const restarted = renderSimulator();
    act(() => restarted.workspace().selectEvaluationTime("2027-12-11T12:00"));
    expect(restarted.workspace().exportJson()).toBe(before);
    expect(restarted.workspace().checkAccess("anna", "ledger")).toEqual(access);
  });

  it("принимает совпадающий точный отзыв с полной заменой и независимым источником", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    localStorage.setItem(STORAGE_KEY, exportConfig(revokedConfig));
    const { result, workspace } = renderSimulator();
    const file: Config = {
      ...revokedConfig,
      users: revokedConfig.users.map((user) => ({ ...user, name: "Из файла" })),
      permissions: [
        revokedConfig.permissions[0],
        { ...seedConfig.permissions[1], id: "independent" },
      ],
    };
    act(() =>
      expect(result.current.importJson(exportConfig(file))).toEqual({
        status: "confirmation-required",
      }),
    );
    act(() => expect(result.current.confirmImport()).toEqual({ status: "applied" }));
    expect(workspace().config).toEqual(file);
    expect(workspace().exportJson()).toBe(exportConfig(file));
    expect(localStorage.getItem(STORAGE_KEY)).toBe(exportConfig(file));
    clock("2027-12-10T09:00:12.344Z");
    act(() => workspace().checkNow());
    expect(workspace().checkAccess("anna", "ledger").sources).toEqual([
      { kind: "direct", permissionId: "p1" },
      { kind: "group", permissionId: "independent", groupId: "accounting" },
    ]);
    clock(revokedAt);
    act(() => workspace().checkNow());
    expect(workspace().checkAccess("anna", "ledger").sources).toEqual([
      { kind: "group", permissionId: "independent", groupId: "accounting" },
    ]);
    expect(workspace().checkAccess("anna", "ledger").inactiveSources).toEqual([
      { kind: "direct", permissionId: "p1", reason: "revoked" },
    ]);
  });

  it.each([1, 2, 3])("отсутствующие ID допускают пустую конфигурацию v%s", (version) => {
    localStorage.setItem(STORAGE_KEY, exportConfig(revokedConfig));
    const { result, workspace } = renderSimulator();
    const empty: Config = { users: [], groups: [], services: [], permissions: [] };
    act(() =>
      expect(result.current.importJson(JSON.stringify({ version, ...empty }))).toEqual({
        status: "confirmation-required",
      }),
    );
    act(() => result.current.confirmImport());
    expect(workspace().config).toEqual(empty);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(exportConfig(empty));
    expect(workspace().checkAccess("anna", "ledger").granted).toBe(false);
  });

  it.each(["ссылка", "срок"])(
    "неверный файл (%s) сохраняет отзывы, экспорт и момент проверки",
    (kind) => {
      localStorage.setItem(STORAGE_KEY, exportConfig(revokedConfig));
      const { result, workspace } = renderSimulator();
      act(() => workspace().selectEvaluationTime("2027-12-11T12:00"));
      const before = workspace().exportJson();
      const invalid =
        kind === "ссылка"
          ? { ...seedConfig.permissions[4], serviceId: "missing" }
          : {
              ...seedConfig.permissions[4],
              validity: {
                kind: "period",
                startsAt: "2027-02-30T00:00:00.000Z",
                endsAt: "2027-12-14T00:00:00.000Z",
              },
            };
      act(() =>
        expect(
          result.current.importJson(
            JSON.stringify({
              version: 3,
              ...revokedConfig,
              users: revokedConfig.users.map((user) => ({ ...user, name: "Из файла" })),
              permissions: [...revokedConfig.permissions, invalid],
            }),
          ),
        ).toEqual({ status: "error", errors: [expect.stringContaining("permissions[2]")] }),
      );
      expect(workspace().config).toEqual(revokedConfig);
      expect(workspace().exportJson()).toBe(before);
      expect(localStorage.getItem(STORAGE_KEY)).toBe(before);
      expect(workspace().evaluationTime).toBe("2027-12-11T12:00");
      expect(workspace().checkAccess("anna", "ledger").granted).toBe(false);
    },
  );
});

it("повторно проверяет отзыв после выбора v1 перед подтверждением", () => {
  localStorage.setItem(STORAGE_KEY, exportConfig(timedConfig));
  const { result, workspace } = renderSimulator();
  act(() => workspace().selectEvaluationTime("2027-12-11T12:00"));
  act(() =>
    expect(
      result.current.importJson(
        JSON.stringify({
          version: 1,
          ...timedConfig,
        }),
      ),
    ).toEqual({ status: "confirmation-required" }),
  );
  expect(result.current.importPreview).not.toBeNull();
  act(() => expect(workspace().revokePermission("p2", "2027-12-10T09:00")).toEqual({ ok: true }));
  const current = workspace().config;
  const before = workspace().exportJson();
  act(() =>
    expect(result.current.confirmImport()).toEqual({
      status: "error",
      errors: ["permissions[0]: разрешение «p2» уже отозвано; изменён субъект, сервис или срок"],
    }),
  );
  expect(result.current.migrationSource).toBeNull();
  expect(workspace().config).toEqual(current);
  expect(workspace().exportJson()).toBe(before);
  expect(localStorage.getItem(STORAGE_KEY)).toBe(before);
  expect(workspace().evaluationTime).toBe("2027-12-11T12:00");
  expect(workspace().checkAccess("anna", "ledger").granted).toBe(false);
});

describe("часы симулятора", () => {
  it("проверка сейчас сохраняет одно показание даже при меняющихся часах", () => {
    localStorage.setItem(STORAGE_KEY, exportConfig(timedConfig));
    const { workspace } = renderSimulator();
    act(() => workspace().selectEvaluationTime("2027-12-10T09:00"));
    let nextMoment = Date.parse("2027-12-14T00:00:00.123Z");
    vi.stubGlobal(
      "Date",
      class extends Date {
        constructor(value?: string | number) {
          super(value === undefined ? nextMoment++ : value);
        }
      },
    );
    act(() => workspace().checkNow());
    expect(workspace().checkAccess("anna", "ledger").evaluatedAt).toBe("2027-12-14T00:00:00.123Z");
    expect(workspace().permissionRowsAt).toBe("2027-12-14T00:00:00.123Z");
    expect(workspace().checkAccess("anna", "ledger").explanation[0].status).toBe("expired");
    expect(workspace().permissionRows[0].status).toBe("expired");
  });

  it("передаёт выбранный момент в объяснение, а панель и проверку сейчас связывает с одним свежим показанием", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    clock("2027-12-20T12:34:56.789Z");
    localStorage.setItem(STORAGE_KEY, exportConfig(timedConfig));
    const { workspace } = renderSimulator();
    act(() => workspace().selectEvaluationTime("2027-12-10T09:00"));
    const past = workspace().checkAccess("anna", "ledger");
    expect(past.evaluatedAt).toBe("2027-12-10T09:00:00.000Z");
    expect(past.granted).toBe(true);
    expect(past.explanation).toEqual([
      {
        kind: "group",
        permissionId: "p2",
        groupId: "accounting",
        status: "active",
        validity: timedConfig.permissions[0].validity,
      },
    ]);
    expect(workspace().permissionRowsAt).toBe("2027-12-20T12:34:56.789Z");
    expect(workspace().permissionRows[0].status).toBe("expired");
    clock("2027-12-14T00:00:00.123Z");
    act(() => workspace().checkNow());
    const present = workspace().checkAccess("anna", "ledger");
    expect(workspace().evaluationTime).toBe("");
    expect(present.evaluatedAt).toBe("2027-12-14T00:00:00.123Z");
    expect(workspace().permissionRowsAt).toBe(present.evaluatedAt);
    expect(present.explanation[0].status).toBe("expired");
    expect(present.granted).toBe(false);
  });

  it.each([
    ["", "", "первую и последнюю"],
    ["", "2027-12-09", "первую"],
    ["2027-12-09", "", "последнюю"],
    ["2027-02-29", "2027-12-09", "Первая дата"],
    ["2027-12-08", "2027-02-29", "Последняя дата"],
    ["2027-12-08", "2028-04-31", "Последняя дата"],
    ["2027-12-09", "2027-12-08", "раньше"],
    ["2027-12-07", "2027-12-07", "истёк"],
    ["275760-09-13", "275760-09-13", "нельзя сохранить следующую"],
  ])("отказ выдачи %s — %s сохраняет конфигурацию и хранилище", (firstDay, lastDay, reason) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    clock("2027-12-08T12:00:00Z");
    const previous = exportConfig(seedConfig);
    localStorage.setItem(STORAGE_KEY, previous);
    const { workspace } = renderSimulator();
    const request: PermissionRequest = { kind: "period", firstDay, lastDay };
    act(() =>
      expect(workspace().grantPermission({ type: "user", id: "vera" }, "ledger", request)).toEqual({
        ok: false,
        message: expect.stringContaining(reason),
      }),
    );
    expect(workspace().config).toEqual(seedConfig);
    expect(workspace().exportJson()).toBe(previous);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(previous);
  });
  it("перечитывает часы вперёд и назад при проверке сейчас", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    clock("2027-12-13T23:59:59.999Z");
    localStorage.setItem(STORAGE_KEY, exportConfig(timedConfig));
    const { workspace } = renderSimulator();

    expect(workspace().checkAccess("anna", "ledger").granted).toBe(true);
    clock("2027-12-14T00:00:00.000Z");
    act(() => workspace().checkNow());
    expect(workspace().checkAccess("anna", "ledger").inactiveSources).toEqual([
      { kind: "group", groupId: "accounting", permissionId: "p2", reason: "expired" },
    ]);
    clock("2027-12-13T23:59:59.999Z");
    act(() => workspace().checkNow());
    expect(workspace().checkAccess("anna", "ledger").granted).toBe(true);
  });

  it("выбранная дата влияет только на проверку, выдача использует часы в момент команды", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    clock("2027-12-13T23:59:59.999Z");
    const saved = exportConfig(timedConfig);
    localStorage.setItem(STORAGE_KEY, saved);
    const { workspace } = renderSimulator();
    act(() => workspace().selectEvaluationTime("2027-12-13T00:00"));

    clock("2027-12-14T00:00:00.000Z");
    act(() => {
      // Часы изменились после последнего рендера.
      expect(
        workspace().grantPermission({ type: "user", id: "vera" }, "ledger", {
          kind: "period",
          firstDay: "2027-12-13",
          lastDay: "2027-12-13",
        }),
      ).toMatchObject({ ok: false, message: expect.stringContaining("истёк") });
    });
    act(() => workspace().selectEvaluationTime("2027-12-13T00:00"));
    expect(workspace().checkAccess("anna", "ledger").granted).toBe(true);
    expect(workspace().permissionRows[0].status).toBe("expired");
    expect(workspace().config).toEqual(timedConfig);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);

    clock("2027-12-07T00:00:00.000Z");
    act(() => workspace().selectEvaluationTime("2027-12-13T00:00"));
    expect(workspace().checkAccess("anna", "ledger").granted).toBe(true);
    expect(workspace().permissionRows[0].status).toBe("active");
  });
});

describe("преобразование и восстановление конфигурации", () => {
  it.each([2, 3])(
    "переносит исходный v%s с истёкшими пересекающимися периодами между зонами после подтверждения и перезапуска",
    (version) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      clock("2027-12-08T12:00:00Z");
      vi.stubEnv("TZ", "Europe/Berlin");
      expect(new Date().getTimezoneOffset()).toBe(-60);
      const expired: Config = {
        ...seedConfig,
        permissions: [
          {
            ...seedConfig.permissions[0],
            validity: {
              kind: "period",
              startsAt: "2000-02-28T00:00:00.000Z",
              endsAt: "2000-03-01T00:00:00.000Z",
            },
          },
          {
            ...seedConfig.permissions[0],
            id: "overlap",
            validity: {
              kind: "period",
              startsAt: "2000-02-29T00:00:00.000Z",
              endsAt: "2000-03-02T00:00:00.000Z",
            },
          },
        ],
      };
      const source = JSON.stringify({ version, ...expired });
      localStorage.setItem(STORAGE_KEY, source);
      const first = renderSimulator();
      expect(first.workspace().config).toEqual(expired);
      expect(localStorage.getItem(STORAGE_KEY)).toBe(source);
      const atPresent = first.workspace().checkAccess("anna", "ledger");
      expect(atPresent).toEqual({
        granted: false,
        evaluatedAt: "2027-12-08T12:00:00.000Z",
        explanation: [
          {
            kind: "direct",
            permissionId: "p1",
            status: "expired",
            validity: expired.permissions[0].validity,
          },
          {
            kind: "direct",
            permissionId: "overlap",
            status: "expired",
            validity: expired.permissions[1].validity,
          },
        ],
        sources: [],
        inactiveSources: [
          { kind: "direct", permissionId: "p1", reason: "expired" },
          { kind: "direct", permissionId: "overlap", reason: "expired" },
        ],
      });
      act(() => first.workspace().selectEvaluationTime("2000-02-29T00:00"));
      const atPast = first.workspace().checkAccess("anna", "ledger");
      expect(atPast).toEqual({
        granted: true,
        evaluatedAt: "2000-02-29T00:00:00.000Z",
        explanation: [
          {
            kind: "direct",
            permissionId: "p1",
            status: "active",
            validity: expired.permissions[0].validity,
          },
          {
            kind: "direct",
            permissionId: "overlap",
            status: "active",
            validity: expired.permissions[1].validity,
          },
        ],
        sources: [
          { kind: "direct", permissionId: "p1" },
          { kind: "direct", permissionId: "overlap" },
        ],
        inactiveSources: [],
      });
      const text = first.workspace().exportJson();
      expect(JSON.parse(text)).toEqual({ version: 3, ...expired });
      first.unmount();
      vi.stubEnv("TZ", "America/New_York");
      expect(new Date().getTimezoneOffset()).toBe(300);
      localStorage.setItem(STORAGE_KEY, exportConfig(seedConfig));
      const receiving = renderSimulator();
      expect(receiving.workspace().checkAccess("anna", "ledger").granted).toBe(true);
      act(() =>
        expect(receiving.result.current.importJson(text)).toEqual({
          status: "confirmation-required",
        }),
      );
      expect(receiving.workspace().config).toEqual(seedConfig);
      expect(localStorage.getItem(STORAGE_KEY)).toBe(exportConfig(seedConfig));
      act(() => expect(receiving.result.current.confirmImport()).toEqual({ status: "applied" }));
      expect(receiving.workspace().checkAccess("anna", "ledger")).toEqual(atPresent);
      act(() => receiving.workspace().selectEvaluationTime("2000-02-29T00:00"));
      expect(receiving.workspace().checkAccess("anna", "ledger")).toEqual(atPast);
      expect(localStorage.getItem(STORAGE_KEY)).toBe(text);
      receiving.unmount();
      const restarted = renderSimulator();
      expect(restarted.workspace().checkAccess("anna", "ledger")).toEqual(atPresent);
      act(() => restarted.workspace().selectEvaluationTime("2000-02-29T00:00"));
      expect(restarted.workspace().checkAccess("anna", "ledger")).toEqual(atPast);
      expect(restarted.workspace().config).toEqual(expired);
      expect(restarted.workspace().exportJson()).toBe(text);
      expect(localStorage.getItem(STORAGE_KEY)).toBe(text);
    },
  );
  it("импорт пустого v2 очищает все четыре списка и сохранённый снимок", () => {
    localStorage.setItem(STORAGE_KEY, exportConfig(seedConfig));
    const { result, workspace, unmount } = renderSimulator();
    const empty = { users: [], groups: [], services: [], permissions: [] };
    const text = exportConfig(empty);
    act(() => expect(result.current.importJson(text)).toEqual({ status: "confirmation-required" }));
    act(() => expect(result.current.confirmImport()).toEqual({ status: "applied" }));
    expect(workspace().config).toEqual(empty);
    expect(workspace().exportJson()).toBe(text);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(text);
    unmount();
    expect(renderSimulator().workspace().config).toEqual(empty);
  });

  it("восстанавливается импортом после исключения чтения хранилища", () => {
    const previous = exportConfig(seedConfig);
    localStorage.setItem(STORAGE_KEY, previous);
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementationOnce(() => {
      throw new Error("denied");
    });
    const { result, workspace, unmount } = renderSimulator();
    expect(get).toHaveBeenCalledWith(STORAGE_KEY);
    expect(result.current.workspace).toBeNull();
    expect(result.current.startupErrors).toEqual(["Не удалось прочитать локальное хранилище"]);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(previous);
    act(() =>
      expect(result.current.importJson(exportConfig(timedConfig))).toEqual({
        status: "confirmation-required",
      }),
    );
    act(() => expect(result.current.confirmImport()).toEqual({ status: "applied" }));
    expect(workspace().config).toEqual(timedConfig);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(exportConfig(timedConfig));
    unmount();
    expect(renderSimulator().workspace().config).toEqual(timedConfig);
  });

  it.each([undefined, null, {}, { kind: null }, { kind: "" }, { kind: "temporary" }])(
    "отказ импорта неверного режима %j сохраняет вкладку и хранилище",
    (validity) => {
      const previous = exportConfig(seedConfig);
      localStorage.setItem(STORAGE_KEY, previous);
      const { result, workspace } = renderSimulator();
      const file = JSON.parse(previous);
      file.permissions[0].validity = validity;
      act(() =>
        expect(result.current.importJson(JSON.stringify(file))).toEqual({
          status: "error",
          errors: [expect.stringMatching(/^permissions\[0\].*validity.kind/)],
        }),
      );
      expect(workspace().config).toEqual(seedConfig);
      expect(workspace().exportJson()).toBe(previous);
      expect(localStorage.getItem(STORAGE_KEY)).toBe(previous);
    },
  );
  const permissions = seedConfig.permissions
    .slice(0, 2)
    .map(({ id, subject, serviceId }) => ({ id, subject, serviceId }));
  const legacy = JSON.stringify({ version: 1, ...seedConfig, permissions });
  const converted = exportConfig({
    ...seedConfig,
    permissions: seedConfig.permissions.slice(0, 2),
  });

  it.each(["file", "storage"] as const)(
    "применяет снимок из %s только после подтверждения",
    (source) => {
      const previous = source === "storage" ? legacy : exportConfig(timedConfig);
      localStorage.setItem(STORAGE_KEY, previous);
      const { result, workspace, unmount } = renderSimulator();
      if (source === "file") {
        act(() => {
          result.current.importJson(legacy);
        });
      }
      expect(result.current.workspace?.exportJson() ?? null).toBe(
        source === "file" ? previous : null,
      );
      expect(result.current.migrationSource).toBe(source === "storage" ? "storage" : null);
      expect(result.current.importPreview !== null).toBe(source === "file");
      expect(localStorage.getItem(STORAGE_KEY)).toBe(previous);

      act(() =>
        source === "storage" ? result.current.confirmMigration() : result.current.confirmImport(),
      );
      expect(result.current.migrationSource).toBeNull();
      expect(workspace().exportJson()).toBe(converted);
      expect(localStorage.getItem(STORAGE_KEY)).toBe(converted);
      unmount();
      const reloaded = renderSimulator();
      expect(reloaded.result.current.migrationSource).toBeNull();
      expect(reloaded.workspace().exportJson()).toBe(converted);
    },
  );

  it.each(["file", "storage"] as const)("отменяет преобразование из %s без записи", (source) => {
    const previous = source === "storage" ? legacy : exportConfig(timedConfig);
    localStorage.setItem(STORAGE_KEY, previous);
    const { result } = renderSimulator();
    if (source === "file") {
      act(() => {
        result.current.importJson(legacy);
      });
    }
    act(() =>
      source === "storage" ? result.current.cancelMigration() : result.current.cancelImport(),
    );

    expect(result.current.migrationSource).toBeNull();
    expect(result.current.workspace?.exportJson() ?? null).toBe(
      source === "file" ? previous : null,
    );
    expect(localStorage.getItem(STORAGE_KEY)).toBe(previous);
  });

  it.each(["{broken", JSON.stringify({ version: 4, ...seedConfig })])(
    "восстанавливается после ошибки запуска %s",
    (broken) => {
      localStorage.setItem(STORAGE_KEY, broken);
      const { result, workspace } = renderSimulator();
      expect(result.current.workspace).toBeNull();
      expect(result.current.startupErrors).toHaveLength(1);
      act(() => expect(result.current.importJson("[]")).toMatchObject({ status: "error" }));
      expect(result.current.workspace).toBeNull();
      expect(localStorage.getItem(STORAGE_KEY)).toBe(broken);

      const valid = exportConfig(timedConfig);
      act(() =>
        expect(result.current.importJson(valid)).toEqual({ status: "confirmation-required" }),
      );
      act(() => expect(result.current.confirmImport()).toEqual({ status: "applied" }));
      expect(result.current.startupErrors).toEqual([]);
      expect(workspace().config).toEqual(timedConfig);
      expect(localStorage.getItem(STORAGE_KEY)).toBe(valid);
    },
  );

  it("при отказе записи вкладка работает с импортом, а повторный запуск читает прежний снимок", () => {
    const previous = exportConfig(timedConfig);
    localStorage.setItem(STORAGE_KEY, previous);
    const { result, workspace, unmount } = renderSimulator();
    vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
      throw new Error("quota");
    });

    act(() =>
      expect(result.current.importJson(converted)).toEqual({ status: "confirmation-required" }),
    );
    act(() => expect(result.current.confirmImport()).toEqual({ status: "applied" }));
    expect(workspace().exportJson()).toBe(converted);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(previous);
    unmount();
    expect(renderSimulator().workspace().exportJson()).toBe(previous);
  });
});

describe("команда досрочного отзыва", () => {
  it.each(["2027-12-07T00:00", "2027-12-10T09:00"])(
    "отзывает истёкшее разрешение задним числом в %s и сохраняет историю",
    (input) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      clock("2027-12-20T12:00:00Z");
      localStorage.setItem(STORAGE_KEY, exportConfig(timedConfig));
      const { workspace } = renderSimulator();
      expect(workspace().permissionRows[0].status).toBe("expired");
      act(() => expect(workspace().revokePermission("p2", input)).toEqual({ ok: true }));
      const revokedAt = `${input}:00.000Z`;
      const expected = {
        ...timedConfig,
        permissions: [{ ...timedConfig.permissions[0], revokedAt }],
      };
      expect(workspace().config).toEqual(expected);
      expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).toEqual({ version: 3, ...expected });
      expect(JSON.parse(workspace().exportJson())).toEqual({ version: 3, ...expected });
      expect(workspace().permissionRows[0].status).toBe("revoked");
      act(() => workspace().selectEvaluationTime("2027-12-07T00:00"));
      expect(workspace().checkAccess("anna", "ledger").granted).toBe(input !== "2027-12-07T00:00");
      act(() => workspace().selectEvaluationTime(input));
      expect(workspace().checkAccess("anna", "ledger")).toEqual({
        granted: false,
        evaluatedAt: revokedAt,
        explanation: [
          {
            kind: "group",
            groupId: "accounting",
            permissionId: "p2",
            status: "revoked",
            validity: timedConfig.permissions[0].validity,
            revokedAt,
          },
        ],
        sources: [],
        inactiveSources: [
          { kind: "group", groupId: "accounting", permissionId: "p2", reason: "revoked" },
        ],
      });
    },
  );
  it("сохраняет запись, а отдельное удаление физически убирает только выбранный ID", () => {
    localStorage.setItem(STORAGE_KEY, exportConfig(timedConfig));
    const { workspace } = renderSimulator();
    act(() => expect(workspace().revokePermission("p2", "2027-12-10T09:00")).toEqual({ ok: true }));
    expect(workspace().config.permissions).toEqual([
      { ...timedConfig.permissions[0], revokedAt: "2027-12-10T09:00:00.000Z" },
    ]);
    act(() => workspace().removePermission("p2"));
    expect(workspace().config.permissions).toEqual([]);
  });
});
it.each([
  "",
  "bad",
  "2027-02-29T09:00",
  "2027-12-06T23:59",
  "2027-12-14T00:00",
  "2027-12-15T00:00",
])("неудачный отзыв %s сохраняет вкладку и хранилище", (input) => {
  const saved = exportConfig(timedConfig);
  localStorage.setItem(STORAGE_KEY, saved);
  const { workspace } = renderSimulator();
  act(() => expect(workspace().revokePermission("p2", input)).toMatchObject({ ok: false }));
  expect(workspace().config).toEqual(timedConfig);
  expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
});
it.each(["missing", "p1", "p2"])("отказ для ID %s не сохраняет снимок", (id) => {
  localStorage.setItem(
    STORAGE_KEY,
    exportConfig({
      ...seedConfig,
      permissions: [
        ...seedConfig.permissions.filter((p) => p.id !== "p2"),
        timedConfig.permissions[0],
      ],
    }),
  );
  const { workspace } = renderSimulator();
  act(() => expect(workspace().revokePermission("p2", "2027-12-10T09:00")).toEqual({ ok: true }));
  const saved = localStorage.getItem(STORAGE_KEY);
  const before = workspace().config;
  act(() =>
    expect(workspace().revokePermission(id, "2027-12-10T10:00")).toMatchObject({ ok: false }),
  );
  expect(workspace().config).toEqual(before);
  expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
});
it.each([
  ["2027-12-10T08:00", "2027-12-10T09:00", "2027-12-10T09:00:00.000Z", true],
  ["2027-12-10T08:00", "", "2027-12-10T08:00:00.000Z", false],
  ["", "", "2027-12-10T09:00:12.345Z", false],
])("момент отзыва: проверка %s, явный ввод %s", (selection, input, revokedAt, granted) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock("2027-12-08T00:00:00Z");
  localStorage.setItem(STORAGE_KEY, exportConfig(timedConfig));
  const { workspace } = renderSimulator();
  act(() => workspace().selectEvaluationTime(selection));
  clock("2027-12-10T09:00:12.345Z");
  act(() => expect(workspace().revokePermission("p2", input)).toEqual({ ok: true }));
  expect(workspace().evaluationTime).toBe(selection);
  expect(workspace().config.permissions[0].revokedAt).toBe(revokedAt);
  expect(workspace().checkAccess("anna", "ledger").granted).toBe(granted);
  expect(workspace().permissionRows[0].status).toBe("revoked");
  expect(JSON.parse(workspace().exportJson()).permissions[0].revokedAt).toBe(revokedAt);
});
it("импорт v2 требует подтверждения и сохраняет порядок, сроки и доступ", () => {
  const { result, workspace } = renderSimulator();
  act(() =>
    expect(
      result.current.importJson(
        JSON.stringify({
          version: 2,
          ...timedConfig,
          permissions: timedConfig.permissions.map((p) => ({ ...p, revokedAt: "unknown" })),
        }),
      ),
    ).toEqual({ status: "confirmation-required" }),
  );
  act(() => expect(result.current.confirmImport()).toEqual({ status: "applied" }));
  expect(result.current.migrationSource).toBeNull();
  expect(workspace().config).toEqual(timedConfig);
  act(() => workspace().selectEvaluationTime("2027-12-10T09:00"));
  expect(workspace().checkAccess("anna", "ledger").sources).toEqual([
    { kind: "group", groupId: "accounting", permissionId: "p2" },
  ]);
  expect(JSON.parse(workspace().exportJson()).version).toBe(3);
});
it("преобразование v1 исключает неизвестные validity и revokedAt", () => {
  const { result, workspace } = renderSimulator();
  act(() =>
    expect(
      result.current.importJson(
        JSON.stringify({
          version: 1,
          ...timedConfig,
          permissions: timedConfig.permissions.map((p) => ({
            ...p,
            revokedAt: "2027-12-10T09:00:00.000Z",
          })),
        }),
      ),
    ).toEqual({ status: "confirmation-required" }),
  );
  act(() => result.current.confirmImport());
  expect(workspace().config.permissions).toEqual([
    {
      id: "p2",
      subject: { type: "group", id: "accounting" },
      serviceId: "ledger",
      validity: { kind: "permanent" },
    },
  ]);
});
it("ошибка записи отзыва сохраняет изменение во вкладке и экспорте, после перезапуска читает прежнее", () => {
  localStorage.setItem(STORAGE_KEY, exportConfig(timedConfig));
  const { workspace, unmount } = renderSimulator();
  const before = workspace().exportJson();
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
    throw new Error("quota");
  });
  act(() => expect(workspace().revokePermission("p2", "2027-12-10T09:00")).toEqual({ ok: true }));
  expect(workspace().config.permissions[0].revokedAt).toBe("2027-12-10T09:00:00.000Z");
  expect(JSON.parse(workspace().exportJson()).permissions[0].revokedAt).toBe(
    "2027-12-10T09:00:00.000Z",
  );
  expect(localStorage.getItem(STORAGE_KEY)).toBe(before);
  unmount();
  expect(renderSimulator().workspace().exportJson()).toBe(before);
});
it("неверный отзыв в импорте атомарно сохраняет прежние данные", () => {
  localStorage.setItem(STORAGE_KEY, exportConfig(timedConfig));
  const { result, workspace } = renderSimulator();
  const saved = workspace().exportJson();
  act(() =>
    expect(
      result.current.importJson(
        JSON.stringify({
          version: 3,
          ...timedConfig,
          permissions: [
            ...timedConfig.permissions,
            { ...timedConfig.permissions[0], id: "invalid", revokedAt: null },
          ],
        }),
      ),
    ).toEqual({ status: "error", errors: [expect.stringContaining("permissions[1]")] }),
  );
  expect(workspace().exportJson()).toBe(saved);
  expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
});
it.each(["2027-12-10T00:00:00.000Z", "2027-12-10T09:00:12.345Z"])(
  "отзыв с пятницы %s переживает экспорт, импорт и перезапуск в другой зоне",
  (revokedAt) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.stubEnv("TZ", "Europe/Berlin");
    clock("2027-12-09T12:00:00Z");
    const config: Config = {
      ...seedConfig,
      permissions: [
        {
          ...seedConfig.permissions[0],
          validity: {
            kind: "period",
            startsAt: "2027-12-07T00:00:00.000Z",
            endsAt: "2027-12-15T00:00:00.000Z",
          },
        },
        seedConfig.permissions[1],
      ],
    };
    localStorage.setItem(STORAGE_KEY, exportConfig(config));
    const first = renderSimulator();
    clock(revokedAt);
    act(() => expect(first.workspace().revokePermission("p1")).toEqual({ ok: true }));
    const expected = {
      ...config,
      permissions: [{ ...config.permissions[0], revokedAt }, config.permissions[1]],
    };
    expect(first.workspace().config).toEqual(expected);
    const atBoundary = first.workspace().checkAccess("anna", "ledger");
    expect(atBoundary).toEqual({
      granted: true,
      evaluatedAt: revokedAt,
      explanation: [
        {
          kind: "direct",
          permissionId: "p1",
          status: "revoked",
          validity: config.permissions[0].validity,
          revokedAt,
        },
        {
          kind: "group",
          permissionId: "p2",
          groupId: "accounting",
          status: "active",
          validity: { kind: "permanent" },
        },
      ],
      sources: [{ kind: "group", groupId: "accounting", permissionId: "p2" }],
      inactiveSources: [{ kind: "direct", permissionId: "p1", reason: "revoked" }],
    });
    clock(new Date(Date.parse(revokedAt) - 1).toISOString());
    act(() => first.workspace().checkNow());
    const before = first.workspace().checkAccess("anna", "ledger");
    expect(before.sources).toEqual([
      { kind: "direct", permissionId: "p1" },
      { kind: "group", groupId: "accounting", permissionId: "p2" },
    ]);
    const exported = first.workspace().exportJson();
    first.unmount();
    vi.stubEnv("TZ", "America/New_York");
    localStorage.setItem(STORAGE_KEY, exportConfig(seedConfig));
    const imported = renderSimulator();
    act(() =>
      expect(imported.result.current.importJson(exported)).toEqual({
        status: "confirmation-required",
      }),
    );
    act(() => expect(imported.result.current.confirmImport()).toEqual({ status: "applied" }));
    expect(imported.workspace().checkAccess("anna", "ledger")).toEqual(before);
    expect(imported.workspace().config).toEqual(expected);
    clock(revokedAt);
    act(() => imported.workspace().checkNow());
    expect(imported.workspace().checkAccess("anna", "ledger")).toEqual(atBoundary);
    imported.unmount();
    vi.stubEnv("TZ", "Pacific/Auckland");
    const restarted = renderSimulator();
    expect(restarted.workspace().config).toEqual(expected);
    expect(restarted.workspace().checkAccess("anna", "ledger")).toEqual(atBoundary);
    clock(new Date(Date.parse(revokedAt) - 1).toISOString());
    act(() => restarted.workspace().checkNow());
    expect(restarted.workspace().checkAccess("anna", "ledger")).toEqual(before);
    expect(restarted.workspace().exportJson()).toBe(exported);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(exported);
  },
);

it("прежние клиенты v1 и v1/v2 отклоняют реальный экспорт приложения после отзыва", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock("2027-12-10T09:00:12.345Z");
  localStorage.setItem(STORAGE_KEY, exportConfig(timedConfig));
  const { workspace } = renderSimulator();
  act(() => expect(workspace().revokePermission("p2")).toEqual({ ok: true }));
  const text = workspace().exportJson();
  expect(JSON.parse(text)).toEqual({
    version: 3,
    ...timedConfig,
    permissions: [{ ...timedConfig.permissions[0], revokedAt: "2027-12-10T09:00:12.345Z" }],
  });
  expect(parseV1(text)).toEqual({ ok: false, errors: ["Версия формата 3 новее поддерживаемой 1"] });
  expect(parseV2(text)).toEqual({ ok: false, errors: ["Версия формата 3 новее поддерживаемой 2"] });
  expect(workspace().checkAccess("anna", "ledger").granted).toBe(false);
  expect(localStorage.getItem(STORAGE_KEY)).toBe(text);
});
