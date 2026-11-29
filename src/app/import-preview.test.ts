import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useSimulator } from ".";
import { exportConfig } from "./config-file";
import { seedConfig } from "./seed";
import { STORAGE_KEY } from "./storage";

const storageSnapshot = () =>
  Object.fromEntries(
    Object.keys(localStorage)
      .sort()
      .map((key) => [key, localStorage.getItem(key)]),
  );

it("выбор и отмена файла не меняют workspace, экспорт, момент и все ключи хранилища", () => {
  localStorage.setItem(STORAGE_KEY, exportConfig(seedConfig));
  localStorage.setItem("other-feature", "untouched");
  const { result } = renderHook(useSimulator);
  act(() => result.current.workspace!.selectEvaluationTime("2027-12-11T12:00"));
  const before = result.current.workspace!;
  const access = before.checkAccess("anna", "ledger");
  const saved = storageSnapshot();
  const empty = { users: [], groups: [], services: [], permissions: [] };
  act(() => {
    result.current.importJson(exportConfig(empty));
  });
  expect(result.current.workspace!.config).toEqual(before.config);
  expect(result.current.workspace!.exportJson()).toBe(before.exportJson());
  expect(result.current.workspace!.evaluationTime).toBe("2027-12-11T12:00");
  expect(result.current.workspace!.checkAccess("anna", "ledger")).toEqual(access);
  expect(storageSnapshot()).toEqual(saved);
  act(() => result.current.cancelImport());
  expect(result.current.importPreview).toBeNull();
  expect(result.current.workspace!.config).toEqual(before.config);
  expect(storageSnapshot()).toEqual(saved);
});

it.each([1, 2, 3])(
  "файл v%s применяется только отдельным подтверждением и не переживает перезапуск",
  (version) => {
    localStorage.setItem(STORAGE_KEY, exportConfig(seedConfig));
    localStorage.setItem("other", "keep");
    const first = renderHook(useSimulator);
    const empty = { users: [], groups: [], services: [], permissions: [] };
    const before = storageSnapshot();
    act(() =>
      expect(first.result.current.importJson(JSON.stringify({ version, ...empty }))).toEqual({
        status: "confirmation-required",
      }),
    );
    expect(first.result.current.workspace!.config).toEqual(seedConfig);
    expect(storageSnapshot()).toEqual(before);
    expect(first.result.current.importPreview).not.toBeNull();
    first.unmount();
    const restarted = renderHook(useSimulator);
    expect(restarted.result.current.importPreview).toBeNull();
    expect(restarted.result.current.workspace!.config).toEqual(seedConfig);
    act(() => restarted.result.current.importJson(JSON.stringify({ version, ...empty })));
    act(() => expect(restarted.result.current.confirmImport()).toEqual({ status: "applied" }));
    expect(restarted.result.current.importPreview).toBeNull();
    expect(restarted.result.current.workspace!.config).toEqual(empty);
    expect(storageSnapshot()).toEqual({ ...before, [STORAGE_KEY]: exportConfig(empty) });
  },
);

it.each(["revoke", "grant", "remove"])(
  "%s после выбора требует пересчёта без записи, затем нового подтверждения",
  (action) => {
    const timed = {
      ...seedConfig,
      permissions: [
        {
          ...seedConfig.permissions[0],
          validity: {
            kind: "period" as const,
            startsAt: "2027-12-07T00:00:00.000Z",
            endsAt: "2027-12-14T00:00:00.000Z",
          },
        },
      ],
    };
    localStorage.setItem(STORAGE_KEY, exportConfig(timed));
    const { result } = renderHook(useSimulator);
    act(() => result.current.workspace!.selectEvaluationTime("2027-12-11T12:00"));
    act(() => result.current.importJson(exportConfig(timed)));
    act(() => {
      if (action === "revoke") result.current.workspace!.revokePermission("p1", "2027-12-10T09:00");
      if (action === "grant")
        result.current.workspace!.grantPermission({ type: "user", id: "vera" }, "mail", {
          kind: "permanent",
        });
      if (action === "remove") result.current.workspace!.removePermission("p1");
    });
    const before = result.current.workspace!.exportJson();
    const saved = storageSnapshot();
    act(() => expect(result.current.confirmImport()).toEqual({ status: "preview-updated" }));
    expect(storageSnapshot()).toEqual(saved);
    expect(result.current.workspace!.exportJson()).toBe(before);
    expect(result.current.importPreview!.kept).toHaveLength(action === "revoke" ? 1 : 0);
    expect(result.current.workspace!.checkAccess("anna", "ledger").granted).toBe(
      action === "grant",
    );
    expect(result.current.importPreview!.removed).toHaveLength(action === "grant" ? 1 : 0);
    expect(result.current.importPreview!.added.map((p) => p.id)).toEqual(
      action === "remove" ? ["p1"] : [],
    );
    act(() => expect(result.current.confirmImport()).toEqual({ status: "applied" }));
    const expected =
      action === "revoke"
        ? {
            ...timed,
            permissions: [{ ...timed.permissions[0], revokedAt: "2027-12-10T09:00:00.000Z" }],
          }
        : timed;
    expect(result.current.workspace!.config).toEqual(expected);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(exportConfig(expected));
  },
);
it("смена только момента не требует пересчёта, отмена не откатывает собственные действия", () => {
  const { result } = renderHook(useSimulator);
  act(() => result.current.importJson(exportConfig(seedConfig)));
  act(() => result.current.workspace!.selectEvaluationTime("2027-12-11T12:00"));
  act(() => expect(result.current.confirmImport()).toEqual({ status: "applied" }));
  expect(result.current.workspace!.evaluationTime).toBe("2027-12-11T12:00");
  act(() => result.current.importJson(exportConfig(seedConfig)));
  act(() => result.current.workspace!.removePermission("p1"));
  const before = result.current.workspace!.exportJson();
  const saved = storageSnapshot();
  act(() => result.current.cancelImport());
  expect(result.current.workspace!.exportJson()).toBe(before);
  expect(storageSnapshot()).toEqual(saved);
});

it("повторный пересчёт использует исходный файл, а не уже подставленный отзыв", () => {
  const timed = {
    ...seedConfig,
    permissions: [
      {
        ...seedConfig.permissions[0],
        validity: {
          kind: "period" as const,
          startsAt: "2027-12-07T00:00:00.000Z",
          endsAt: "2027-12-14T00:00:00.000Z",
        },
      },
    ],
  };
  localStorage.setItem(STORAGE_KEY, exportConfig(timed));
  const { result } = renderHook(useSimulator);
  act(() => result.current.importJson(exportConfig(timed)));
  act(() => result.current.workspace!.revokePermission("p1", "2027-12-10T09:00"));
  act(() => result.current.confirmImport());
  expect(result.current.importPreview!.kept).toHaveLength(1);
  act(() =>
    result.current.workspace!.grantPermission({ type: "user", id: "vera" }, "mail", {
      kind: "permanent",
    }),
  );
  act(() => expect(result.current.confirmImport()).toEqual({ status: "preview-updated" }));
  expect(result.current.importPreview!.kept).toHaveLength(1);
  const saved = storageSnapshot();
  act(() => result.current.cancelImport());
  expect(storageSnapshot()).toEqual(saved);
  expect(result.current.workspace!.config.permissions[0].revokedAt).toBe(
    "2027-12-10T09:00:00.000Z",
  );
});
it("ошибка после A исключает применение A, восстановление допускает только подтверждённый B", () => {
  localStorage.setItem(STORAGE_KEY, "{broken");
  const { result } = renderHook(useSimulator);
  act(() => result.current.importJson(exportConfig(seedConfig)));
  expect(result.current.workspace).toBeNull();
  expect(result.current.startupErrors).not.toEqual([]);
  act(() => expect(result.current.importJson("[]")).toMatchObject({ status: "error" }));
  expect(result.current.importPreview).toBeNull();
  act(() => expect(result.current.confirmImport()).toMatchObject({ status: "error" }));
  expect(localStorage.getItem(STORAGE_KEY)).toBe("{broken");
  const empty = { users: [], groups: [], services: [], permissions: [] };
  act(() => result.current.importJson(exportConfig(empty)));
  expect(result.current.workspace).toBeNull();
  expect(localStorage.getItem(STORAGE_KEY)).toBe("{broken");
  act(() => result.current.confirmImport());
  expect(result.current.workspace!.config).toEqual(empty);
  expect(localStorage.getItem(STORAGE_KEY)).toBe(exportConfig(empty));
});
it("файловая отмена и подтверждение не заменяют операции загрузочной миграции", () => {
  const legacy = JSON.stringify({ version: 1, ...seedConfig });
  localStorage.setItem(STORAGE_KEY, legacy);
  const { result } = renderHook(useSimulator);
  act(() =>
    result.current.importJson(
      exportConfig({ users: [], groups: [], services: [], permissions: [] }),
    ),
  );
  act(() => result.current.cancelImport());
  expect(result.current.migrationSource).toBe("storage");
  expect(localStorage.getItem(STORAGE_KEY)).toBe(legacy);
  act(() => result.current.confirmMigration());
  expect(result.current.workspace!.config).toEqual(seedConfig);
});
