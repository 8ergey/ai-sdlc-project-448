import type { Config, Permission } from "../domain/model";

// Только типы публичного входа v2; runtime-код приложения парсеру не нужен.
export type LegacyConfig = Omit<Config, "permissions"> & {
  permissions: Omit<Permission, "validity">[];
};

export type ParseResult =
  | { ok: true; config: Config }
  | { ok: true; legacy: LegacyConfig }
  | { ok: false; errors: string[] };
