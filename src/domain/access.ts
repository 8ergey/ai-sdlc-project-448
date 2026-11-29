import type { Config, Permission } from "./model";

export type AccessQuery = {
  userId: string;
  serviceId: string;
  /** Момент расчёта. Модуль не читает часы, время приходит от вызывающего. */
  at: Date;
};

export type AccessSource =
  | { kind: "direct"; permissionId: string }
  | { kind: "group"; permissionId: string; groupId: string };

export type PermissionStatus = "active" | "upcoming" | "expired" | "revoked";

export type InactiveAccessSource = AccessSource & { reason: Exclude<PermissionStatus, "active"> };

export type AccessResult = {
  granted: boolean;
  sources: AccessSource[];
  inactiveSources: InactiveAccessSource[];
};

export const evaluateValidity = (
  { validity, revokedAt }: Permission,
  at: Date,
): PermissionStatus => {
  if (validity.kind === "permanent") {
    return "active";
  }
  const moment = at.getTime();
  if (moment < Date.parse(validity.startsAt)) {
    return "upcoming";
  }
  if (revokedAt !== undefined && moment >= Date.parse(revokedAt)) {
    return "revoked";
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
    .map((permission) => ({
      source: { kind: "direct" as const, permissionId: permission.id },
      permission,
    }));
  const viaGroups = forService
    .filter(({ subject }) => subject.type === "group" && groupIds.includes(subject.id))
    .map((permission) => ({
      source: {
        kind: "group" as const,
        permissionId: permission.id,
        groupId: permission.subject.id,
      },
      permission,
    }));

  const sources: AccessSource[] = [];
  const inactiveSources: InactiveAccessSource[] = [];
  for (const { source, permission } of [...direct, ...viaGroups]) {
    const status = evaluateValidity(permission, query.at);
    if (status === "active") {
      sources.push(source);
    } else {
      inactiveSources.push({ ...source, reason: status });
    }
  }

  return { granted: sources.length > 0, sources, inactiveSources };
};
