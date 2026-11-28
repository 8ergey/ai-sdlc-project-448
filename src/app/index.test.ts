import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSimulator } from ".";
import type { Config } from ".";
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
});

describe("часы симулятора", () => {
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
