import { beforeEach, describe, expect, it, vi } from "vitest";
import { exportConfig } from "./config-file";
import { seedConfig } from "./seed";
import { STORAGE_KEY, loadConfig, saveConfig } from "./storage";

const createStorage = (): Storage => {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, value),
  };
};

describe("хранение конфигурации в браузере", () => {
  let storage: Storage;
  beforeEach(() => {
    storage = createStorage();
  });

  it("отдаёт учебные данные, пока ничего не сохранено", () => {
    expect(loadConfig(storage)).toEqual({ status: "empty", config: seedConfig });
    expect(seedConfig.permissions.every(({ validity }) => validity.kind === "permanent")).toBe(
      true,
    );
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("возвращает сохранённую конфигурацию", () => {
    const changed = { ...seedConfig, permissions: seedConfig.permissions.slice(1) };
    saveConfig(changed, storage);

    expect(loadConfig(storage)).toEqual({ status: "ready", config: changed });
  });

  it("хранит конфигурацию в том же формате, что и экспорт", () => {
    saveConfig(seedConfig, storage);

    expect(storage.getItem(STORAGE_KEY)).toBe(exportConfig(seedConfig));
  });

  it("сохраняет повреждённый снимок и возвращает причину", () => {
    storage.setItem(STORAGE_KEY, "{oops");
    const write = vi.spyOn(storage, "setItem");

    expect(loadConfig(storage)).toEqual({
      status: "error",
      errors: ["Файл не разбирается как JSON"],
    });
    expect(write).not.toHaveBeenCalled();
    expect(storage.getItem(STORAGE_KEY)).toBe("{oops");
  });

  it("сообщает об ошибке ссылочной целостности", () => {
    const broken = { ...seedConfig, services: [] };
    storage.setItem(STORAGE_KEY, exportConfig(broken));

    expect(loadConfig(storage)).toMatchObject({
      status: "error",
      errors: expect.arrayContaining(["permissions[0]: нет сервиса «ledger»"]),
    });
  });

  it("ожидает подтверждения v1 и не переписывает снимок", () => {
    const legacy = {
      ...seedConfig,
      permissions: [{ id: "p1", subject: { type: "user", id: "anna" }, serviceId: "ledger" }],
    };
    const text = JSON.stringify({ version: 1, ...legacy });
    storage.setItem(STORAGE_KEY, text);

    expect(loadConfig(storage)).toEqual({ status: "legacy", legacy });
    expect(storage.getItem(STORAGE_KEY)).toBe(text);
  });

  it("при перезагрузке сохраняет разрешение, которое уже истекло", () => {
    const config = {
      ...seedConfig,
      permissions: [
        {
          ...seedConfig.permissions[0],
          validity: {
            kind: "period" as const,
            startsAt: "2000-01-01T00:00:00.000Z",
            endsAt: "2000-01-02T00:00:00.000Z",
          },
        },
      ],
    };
    storage.setItem(STORAGE_KEY, exportConfig(config));

    expect(loadConfig(storage)).toEqual({ status: "ready", config });
  });

  it("сообщает об отказе чтения хранилища", () => {
    vi.spyOn(storage, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });

    expect(loadConfig(storage)).toEqual({
      status: "error",
      errors: ["Не удалось прочитать локальное хранилище"],
    });
  });
});
it("сохраняет v3 под прежним ключом и восстанавливает точный отзыв", () => {
  const storage = createStorage();
  const config = {
    ...seedConfig,
    permissions: [
      {
        ...seedConfig.permissions[0],
        validity: {
          kind: "period" as const,
          startsAt: "2026-03-01T00:00:00.000Z",
          endsAt: "2026-03-04T00:00:00.000Z",
        },
        revokedAt: "2026-03-01T09:00:12.345Z",
      },
    ],
  };
  saveConfig(config, storage);
  expect(JSON.parse(storage.getItem(STORAGE_KEY)!).version).toBe(3);
  expect(loadConfig(storage)).toEqual({ status: "ready", config });
});
it("читает сохранённый v2 без переписывания и подтверждения", () => {
  const storage = createStorage();
  const text = JSON.stringify({ version: 2, ...seedConfig });
  storage.setItem(STORAGE_KEY, text);
  expect(loadConfig(storage)).toEqual({ status: "ready", config: seedConfig });
  expect(storage.getItem(STORAGE_KEY)).toBe(text);
});
it("не переписывает v3 с повреждённым отзывом", () => {
  const storage = createStorage();
  const text = JSON.stringify({
    version: 3,
    ...seedConfig,
    permissions: [{ ...seedConfig.permissions[0], revokedAt: "bad" }],
  });
  storage.setItem(STORAGE_KEY, text);
  expect(loadConfig(storage)).toMatchObject({
    status: "error",
    errors: [expect.stringContaining("permissions[0]")],
  });
  expect(storage.getItem(STORAGE_KEY)).toBe(text);
});
