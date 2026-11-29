import type { Config, Group, Permission, Service, User } from "../domain/model";
import type { LegacyConfig, ParseResult } from ".";
import { isUtcMidnight } from "./utc-days";
import { isUtcTimestamp } from "./utc-time";
// Идентификаторы внутри списка уникальны. Разрешения и участие в группах ссылаются на
// существующие записи, иначе файл отвергается целиком. Неизвестные поля игнорируются: новые
// поля добавляются как необязательные, версия растёт только при несовместимой правке.

export const CONFIG_VERSION = 3;

type PermissionIdentity = Omit<Permission, "validity" | "revokedAt">;
type ConfigWithPermissions<P extends PermissionIdentity> = Omit<Config, "permissions"> & {
  permissions: P[];
};
type ParseFailure = { ok: false; errors: string[] };

export const convertLegacyConfig = (legacy: LegacyConfig): Config => ({
  ...legacy,
  permissions: legacy.permissions.map((permission) => ({
    ...permission,
    validity: { kind: "permanent" },
  })),
});

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

export const exportConfig = (config: Config): string =>
  JSON.stringify({ version: CONFIG_VERSION, ...config }, null, 2);

const readList = <T extends { id: string }>(
  root: Json,
  key: string,
  errors: string[],
  readItem: (item: Json, where: string, errors: string[]) => T | null,
): T[] => {
  const list = root[key];
  if (!Array.isArray(list)) {
    errors.push(`Поле ${key} должно быть списком`);
    return [];
  }
  const items: T[] = [];
  const ids = new Set<string>();
  list.forEach((item, index) => {
    const where = `${key}[${index}]`;
    if (!isObject(item)) {
      errors.push(`${where}: запись должна быть объектом`);
      return;
    }
    const before = errors.length;
    const read = readItem(item, where, errors);
    if (read === null || errors.length > before) {
      return;
    }
    const { id } = read;
    if (ids.has(id)) {
      errors.push(`${where}: идентификатор «${id}» уже занят`);
      return;
    }
    ids.add(id);
    items.push(read);
  });
  return items;
};

const readText = (item: Json, field: string, where: string, errors: string[]): string => {
  const value = item[field];
  if (!isText(value)) {
    errors.push(`${where}: поле ${field} должно быть непустой строкой`);
    return "";
  }
  return value;
};

const readNamed = (item: Json, where: string, errors: string[]): Group | Service => ({
  id: readText(item, "id", where, errors),
  name: readText(item, "name", where, errors),
});

const readUser = (item: Json, where: string, errors: string[]): User => {
  const { groupIds } = item;
  if (!Array.isArray(groupIds) || !groupIds.every(isText)) {
    errors.push(`${where}: поле groupIds должно быть списком строк`);
  }
  return {
    ...readNamed(item, where, errors),
    groupIds: Array.isArray(groupIds) ? groupIds.filter(isText) : [],
  };
};

const readPermissionIdentity = (
  item: Json,
  where: string,
  errors: string[],
): PermissionIdentity | null => {
  const { subject } = item;
  if (!isObject(subject)) {
    errors.push(`${where}: поле subject должно быть объектом`);
    return null;
  }
  if (subject.type !== "user" && subject.type !== "group") {
    errors.push(`${where}: тип субъекта должен быть user или group`);
    return null;
  }
  return {
    id: readText(item, "id", where, errors),
    subject: { type: subject.type, id: readText(subject, "id", `${where}.subject`, errors) },
    serviceId: readText(item, "serviceId", where, errors),
  };
};

const readPermission = (item: Json, where: string, errors: string[]): Permission | null => {
  const identity = readPermissionIdentity(item, where, errors);
  if (identity === null) {
    return null;
  }
  const { validity } = item;
  if (!isObject(validity) || (validity.kind !== "permanent" && validity.kind !== "period")) {
    errors.push(`${where}: поле validity.kind должно быть permanent или period`);
    return null;
  }
  if (validity.kind === "permanent") {
    return { ...identity, validity: { kind: "permanent" } };
  }
  const { startsAt, endsAt } = validity;
  if (!isUtcMidnight(startsAt) || !isUtcMidnight(endsAt)) {
    errors.push(
      `${where}: startsAt и endsAt должны быть существующими датами ISO 8601 с суффиксом T00:00:00.000Z`,
    );
    return null;
  }
  if (Date.parse(endsAt) <= Date.parse(startsAt)) {
    errors.push(`${where}: endsAt должно быть позже startsAt`);
    return null;
  }
  return {
    ...identity,
    validity: { kind: "period", startsAt, endsAt },
  };
};

const readPermissionV3 = (item: Json, where: string, errors: string[]): Permission | null => {
  const permission = readPermission(item, where, errors);
  if (permission === null || !Object.hasOwn(item, "revokedAt")) return permission;
  const { revokedAt } = item;
  const { validity } = permission;
  if (
    validity.kind !== "period" ||
    !isUtcTimestamp(revokedAt) ||
    Date.parse(revokedAt) < Date.parse(validity.startsAt) ||
    Date.parse(revokedAt) >= Date.parse(validity.endsAt)
  ) {
    errors.push(
      `${where}: revokedAt должен быть каноническим UTC-моментом внутри временного периода`,
    );
    return null;
  }
  return { ...permission, revokedAt };
};

const checkReferences = (config: LegacyConfig, source: Json, errors: string[]): void => {
  const groups = new Set(config.groups.map(({ id }) => id));
  const users = new Set(config.users.map(({ id }) => id));
  const services = new Set(config.services.map(({ id }) => id));
  // Индексы берём из исходного списка, чтобы они совпадали с позицией в файле.
  const position = <T extends { id: string }>(key: string, item: T): number =>
    (source[key] as Json[]).findIndex((candidate) => candidate.id === item.id);

  for (const user of config.users) {
    for (const groupId of user.groupIds) {
      if (!groups.has(groupId)) {
        errors.push(`users[${position("users", user)}]: нет группы «${groupId}»`);
      }
    }
  }
  for (const permission of config.permissions) {
    const where = `permissions[${position("permissions", permission)}]`;
    const { subject } = permission;
    if (subject.type === "user" && !users.has(subject.id)) {
      errors.push(`${where}: нет пользователя «${subject.id}»`);
    }
    if (subject.type === "group" && !groups.has(subject.id)) {
      errors.push(`${where}: нет группы «${subject.id}»`);
    }
    if (!services.has(permission.serviceId)) {
      errors.push(`${where}: нет сервиса «${permission.serviceId}»`);
    }
  }
};

const readConfig = <P extends PermissionIdentity>(
  root: Json,
  readPermissionItem: (item: Json, where: string, errors: string[]) => P | null,
): { ok: true; config: ConfigWithPermissions<P> } | ParseFailure => {
  const errors: string[] = [];
  const config: ConfigWithPermissions<P> = {
    users: readList(root, "users", errors, readUser),
    groups: readList(root, "groups", errors, readNamed),
    services: readList(root, "services", errors, readNamed),
    permissions: readList(root, "permissions", errors, readPermissionItem),
  };
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  checkReferences(config, root, errors);
  return errors.length > 0 ? { ok: false, errors } : { ok: true, config };
};

/** Проверяет файл целиком и ничего не меняет. Либо готовая конфигурация, либо список причин. */
export const parseConfigFile = (text: string): ParseResult => {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return { ok: false, errors: ["Файл не разбирается как JSON"] };
  }
  if (!isObject(root)) {
    return { ok: false, errors: ["Файл должен содержать объект конфигурации"] };
  }
  const { version } = root;
  if (typeof version !== "number" || !Number.isInteger(version)) {
    return { ok: false, errors: ["Нет поля version с целым числом"] };
  }
  if (version > CONFIG_VERSION) {
    return {
      ok: false,
      errors: [`Версия формата ${version} новее поддерживаемой ${CONFIG_VERSION}`],
    };
  }
  if (version === CONFIG_VERSION) {
    return readConfig(root, readPermissionV3);
  }
  if (version === 2) {
    return readConfig(root, readPermission);
  }
  if (version === 1) {
    const result = readConfig(root, readPermissionIdentity);
    return result.ok ? { ok: true, legacy: result.config } : result;
  }
  return { ok: false, errors: [`Версия формата ${version} не поддерживается`] };
};
