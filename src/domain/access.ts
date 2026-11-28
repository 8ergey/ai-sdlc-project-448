import type { Config, PermissionValidity } from "./model";

export type AccessQuery = {
  userId: string;
  serviceId: string;
  /** Момент расчёта. Модуль не читает часы, время приходит от вызывающего. */
  at: Date;
};

export type AccessSource =
  | { kind: "direct"; permissionId: string }
  | { kind: "group"; permissionId: string; groupId: string };

export type PermissionStatus = "active" | "upcoming" | "expired";

export type InactiveAccessSource = AccessSource & { reason: Exclude<PermissionStatus, "active"> };

export type AccessResult = {
  granted: boolean;
  sources: AccessSource[];
  inactiveSources: InactiveAccessSource[];
};

export const evaluateValidity = (validity: PermissionValidity, at: Date): PermissionStatus => {
  if (validity.kind === "permanent") {
    return "active";
  }
  const moment = at.getTime();
  if (moment < Date.parse(validity.startsAt)) {
    return "upcoming";
  }
  return moment < Date.parse(validity.endsAt) ? "active" : "expired";
};

export const calculateAccess = (config: Config, query: AccessQuery): AccessResult => {
  const user = config.users.find((candidate) => candidate.id === query.userId);
  const groupIds = user?.groupIds ?? [];
  const forService = config.permissions.filter(
    (permission) => permission.serviceId === query.serviceId,
  );

  const direct = forService
    .filter(({ subject }) => subject.type === "user" && subject.id === query.userId)
    .map(({ id, validity }) => ({
      source: { kind: "direct" as const, permissionId: id },
      validity,
    }));
  const viaGroups = forService
    .filter(({ subject }) => subject.type === "group" && groupIds.includes(subject.id))
    .map(({ id, subject, validity }) => ({
      source: { kind: "group" as const, permissionId: id, groupId: subject.id },
      validity,
    }));

  const sources: AccessSource[] = [];
  const inactiveSources: InactiveAccessSource[] = [];
  for (const { source, validity } of [...direct, ...viaGroups]) {
    const status = evaluateValidity(validity, query.at);
    if (status === "active") {
      sources.push(source);
    } else {
      inactiveSources.push({ ...source, reason: status });
    }
  }

  return { granted: sources.length > 0, sources, inactiveSources };
};
