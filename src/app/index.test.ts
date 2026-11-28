import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSimulator } from ".";
import type { Config, PermissionRequest } from ".";
import { exportConfig } from "./config-file";
import { seedConfig } from "./seed";
import { STORAGE_KEY } from "./storage";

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
});

describe("часы симулятора", () => {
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
    act(() => workspace().selectEvaluationDay("2027-12-13"));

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
    act(() => workspace().selectEvaluationDay("2027-12-13"));
    expect(workspace().checkAccess("anna", "ledger").granted).toBe(true);
    expect(workspace().permissionRows[0].status).toBe("expired");
    expect(workspace().config).toEqual(timedConfig);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);

    clock("2027-12-07T00:00:00.000Z");
    act(() => workspace().selectEvaluationDay("2027-12-13"));
    expect(workspace().checkAccess("anna", "ledger").granted).toBe(true);
    expect(workspace().permissionRows[0].status).toBe("active");
  });
});

describe("преобразование и восстановление конфигурации", () => {
  it("переносит истёкшие пересекающиеся периоды между зонами и повторным запуском без изменения доступа", () => {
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
    localStorage.setItem(STORAGE_KEY, exportConfig(expired));
    const first = renderSimulator();
    const atPresent = first.workspace().checkAccess("anna", "ledger");
    expect(atPresent).toEqual({
      granted: false,
      sources: [],
      inactiveSources: [
        { kind: "direct", permissionId: "p1", reason: "expired" },
        { kind: "direct", permissionId: "overlap", reason: "expired" },
      ],
    });
    act(() => first.workspace().selectEvaluationDay("2000-02-29"));
    const atPast = first.workspace().checkAccess("anna", "ledger");
    expect(atPast).toEqual({
      granted: true,
      sources: [
        { kind: "direct", permissionId: "p1" },
        { kind: "direct", permissionId: "overlap" },
      ],
      inactiveSources: [],
    });
    const text = first.workspace().exportJson();
    first.unmount();
    vi.stubEnv("TZ", "America/New_York");
    expect(new Date().getTimezoneOffset()).toBe(300);
    localStorage.setItem(STORAGE_KEY, exportConfig(seedConfig));
    const receiving = renderSimulator();
    expect(receiving.workspace().checkAccess("anna", "ledger").granted).toBe(true);
    act(() => expect(receiving.result.current.importJson(text)).toEqual({ status: "applied" }));
    expect(receiving.workspace().checkAccess("anna", "ledger")).toEqual(atPresent);
    act(() => receiving.workspace().selectEvaluationDay("2000-02-29"));
    expect(receiving.workspace().checkAccess("anna", "ledger")).toEqual(atPast);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(text);
    receiving.unmount();
    const restarted = renderSimulator();
    expect(restarted.workspace().checkAccess("anna", "ledger")).toEqual(atPresent);
    act(() => restarted.workspace().selectEvaluationDay("2000-02-29"));
    expect(restarted.workspace().checkAccess("anna", "ledger")).toEqual(atPast);
    expect(restarted.workspace().config).toEqual(expired);
    expect(restarted.workspace().exportJson()).toBe(text);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(text);
  });
  it("импорт пустого v2 очищает все четыре списка и сохранённый снимок", () => {
    localStorage.setItem(STORAGE_KEY, exportConfig(seedConfig));
    const { result, workspace, unmount } = renderSimulator();
    const empty = { users: [], groups: [], services: [], permissions: [] };
    const text = exportConfig(empty);
    act(() => expect(result.current.importJson(text)).toEqual({ status: "applied" }));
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
      expect(result.current.importJson(exportConfig(timedConfig))).toEqual({ status: "applied" }),
    );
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
      expect(result.current.migrationSource).toBe(source);
      expect(localStorage.getItem(STORAGE_KEY)).toBe(previous);

      act(() => result.current.confirmMigration());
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
    act(() => result.current.cancelMigration());

    expect(result.current.migrationSource).toBeNull();
    expect(result.current.workspace?.exportJson() ?? null).toBe(
      source === "file" ? previous : null,
    );
    expect(localStorage.getItem(STORAGE_KEY)).toBe(previous);
  });

  it.each(["{broken", JSON.stringify({ version: 3, ...seedConfig })])(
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
      act(() => expect(result.current.importJson(valid)).toEqual({ status: "applied" }));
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

    act(() => expect(result.current.importJson(converted)).toEqual({ status: "applied" }));
    expect(workspace().exportJson()).toBe(converted);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(previous);
    unmount();
    expect(renderSimulator().workspace().exportJson()).toBe(previous);
  });
});
