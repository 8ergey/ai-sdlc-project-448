import type { Config, PermissionValidity, Subject } from "../domain/model";
import type { PermissionRequest } from ".";
import { parseUtcTime } from "./utc-time";

type GrantFailure = { ok: false; message: string };
type AddPermissionResult = { ok: true; config: Config } | GrantFailure;

const sameSubject = (left: Subject, right: Subject): boolean =>
  left.type === right.type && left.id === right.id;

const nextPermissionId = (config: Config): string => {
  const taken = new Set(config.permissions.map(({ id }) => id));
  let number = config.permissions.length + 1;
  while (taken.has(`p${number}`)) {
    number += 1;
  }
  return `p${number}`;
};

const resolveValidity = (request: PermissionRequest): PermissionValidity | string => {
  if (request.kind === "permanent") {
    return { kind: "permanent" };
  }
  const { startsAt, expiresAt } = request;
  if (!startsAt) return "Укажите начало периода";
  if (!expiresAt) return "Укажите окончание периода";
  const start = parseUtcTime(startsAt);
  if (start === null) return "Начало периода недействительно";
  const end = parseUtcTime(expiresAt);
  if (end === null) return "Окончание периода недействительно";
  if (end.getTime() <= start.getTime()) return "Окончание периода должно быть позже начала";
  return { kind: "period", startsAt: start.toISOString(), endsAt: end.toISOString() };
};

export const addPermission = (
  config: Config,
  subject: Subject,
  serviceId: string,
  request: PermissionRequest,
): AddPermissionResult => {
  const subjects = subject.type === "user" ? config.users : config.groups;
  if (
    !subjects.some(({ id }) => id === subject.id) ||
    !config.services.some(({ id }) => id === serviceId)
  ) {
    return { ok: false, message: "Выберите существующего получателя и сервис" };
  }
  const validity = resolveValidity(request);
  if (typeof validity === "string") {
    return { ok: false, message: validity };
  }

  if (
    validity.kind === "permanent" &&
    config.permissions.some(
      (permission) =>
        permission.serviceId === serviceId &&
        sameSubject(permission.subject, subject) &&
        permission.validity.kind === "permanent",
    )
  ) {
    return { ok: false, message: "Это разрешение уже выдано бессрочно" };
  }

  return {
    ok: true,
    config: {
      ...config,
      permissions: [
        ...config.permissions,
        { id: nextPermissionId(config), subject: { ...subject }, serviceId, validity },
      ],
    },
  };
};

/** Снимает ровно одно разрешение по идентификатору. Остальные источники доступа не трогает. */
export const removePermission = (config: Config, permissionId: string): Config => ({
  ...config,
  permissions: config.permissions.filter(({ id }) => id !== permissionId),
});

/** Однократно завершает временную запись, сохраняя исходный период и идентичность. */
export const revokePermission = (
  config: Config,
  permissionId: string,
  at: Date,
): AddPermissionResult => {
  const permission = config.permissions.find(({ id }) => id === permissionId);
  if (!permission) return { ok: false, message: "Разрешение не найдено" };
  if (permission.validity.kind !== "period")
    return { ok: false, message: "Бессрочное разрешение нельзя отозвать" };
  if (permission.revokedAt !== undefined) return { ok: false, message: "Разрешение уже отозвано" };
  const moment = at.getTime();
  if (
    !Number.isFinite(moment) ||
    moment < Date.parse(permission.validity.startsAt) ||
    moment >= Date.parse(permission.validity.endsAt)
  ) {
    return { ok: false, message: "Момент отзыва должен входить в исходный период" };
  }
  return {
    ok: true,
    config: {
      ...config,
      permissions: config.permissions.map((item) =>
        item.id === permissionId ? { ...item, revokedAt: at.toISOString() } : item,
      ),
    },
  };
};
