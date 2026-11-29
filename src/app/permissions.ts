import type { Config, PermissionValidity, Subject } from "../domain/model";
import type { PermissionRequest } from ".";
import { parseUtcDay, shiftUtcDay } from "./utc-days";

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

const resolveValidity = (request: PermissionRequest, at: Date): PermissionValidity | string => {
  if (request.kind === "permanent") {
    return { kind: "permanent" };
  }
  const { firstDay, lastDay } = request;
  if (!firstDay && !lastDay) {
    return "Укажите первую и последнюю даты периода";
  }
  if (!firstDay) {
    return "Укажите первую дату периода";
  }
  if (!lastDay) {
    return "Укажите последнюю дату периода";
  }
  const start = parseUtcDay(firstDay);
  if (start === null) {
    return "Первая дата периода недействительна";
  }
  const last = parseUtcDay(lastDay);
  if (last === null) {
    return "Последняя дата периода недействительна";
  }
  if (last.getTime() < start.getTime()) {
    return "Последняя дата периода раньше первой";
  }
  const end = shiftUtcDay(last, 1);
  if (end === null) {
    return "Для последней даты периода нельзя сохранить следующую дату UTC";
  }
  if (end.getTime() <= at.getTime()) {
    return "Указанный период уже истёк";
  }
  return { kind: "period", startsAt: start.toISOString(), endsAt: end.toISOString() };
};

export const addPermission = (
  config: Config,
  subject: Subject,
  serviceId: string,
  request: PermissionRequest,
  at: Date,
): AddPermissionResult => {
  const subjects = subject.type === "user" ? config.users : config.groups;
  if (
    !subjects.some(({ id }) => id === subject.id) ||
    !config.services.some(({ id }) => id === serviceId)
  ) {
    return { ok: false, message: "Выберите существующего получателя и сервис" };
  }
  const validity = resolveValidity(request, at);
  if (typeof validity === "string") {
    return { ok: false, message: validity };
  }

  const starts = validity.kind === "period" ? Date.parse(validity.startsAt) : at.getTime();
  const ends = validity.kind === "period" ? Date.parse(validity.endsAt) : Infinity;
  for (const permission of config.permissions) {
    if (permission.serviceId !== serviceId || !sameSubject(permission.subject, subject)) {
      continue;
    }
    const existing = permission.validity;
    if (existing.kind === "permanent") {
      return { ok: false, message: "Это разрешение уже выдано бессрочно" };
    }
    const existingStart = Date.parse(existing.startsAt);
    const existingEnd = Date.parse(permission.revokedAt ?? existing.endsAt);
    if (existingStart === existingEnd) continue;
    if (starts < existingEnd && existingStart < ends) {
      return { ok: false, message: `Срок пересекается с разрешением ${permission.id}` };
    }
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
