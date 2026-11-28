import type { Config } from "../domain/model";
import { exportConfig, parseConfigFile } from "./config-file";
import type { ConfigLoad } from ".";
import { seedConfig } from "./seed";

export const STORAGE_KEY = "access-policy-simulator:config";

export const loadConfig = (storage?: Storage): ConfigLoad => {
  let saved: string | null;
  try {
    saved = (storage ?? window.localStorage).getItem(STORAGE_KEY);
  } catch {
    return { status: "error", errors: ["Не удалось прочитать локальное хранилище"] };
  }
  if (saved === null) {
    return { status: "empty", config: seedConfig };
  }
  const result = parseConfigFile(saved);
  if (!result.ok) {
    return { status: "error", errors: result.errors };
  }
  return "legacy" in result
    ? { status: "legacy", legacy: result.legacy }
    : { status: "ready", config: result.config };
};

export const saveConfig = (config: Config, storage?: Storage): void => {
  try {
    (storage ?? window.localStorage).setItem(STORAGE_KEY, exportConfig(config));
  } catch {
    // Хранилище может быть закрыто или переполнено. Работа в текущей вкладке продолжается.
  }
};
