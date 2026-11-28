import type { Config, PermissionValidity, Subject } from "../domain/model";
import { isUtcMidnight, parseUtcDay, shiftUtcDay } from "./utc-days";

export type PermissionRequest =
  | { kind: "permanent" }
  | { kind: "period"; firstDay: string; lastDay: string };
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
  const endsAt = shiftUtcDay(last, 1);
  if (!isUtcMidnight(endsAt)) {
    return "Для последней даты периода нельзя сохранить следующую дату UTC";
  }
  if (Date.parse(endsAt) <= at.getTime()) {
    return "Указанный период уже истёк";
  }
  return { kind: "period", startsAt: start.toISOString(), endsAt };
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
    if (starts < Date.parse(existing.endsAt) && Date.parse(existing.startsAt) < ends) {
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
