import type { Config, Permission } from "../domain/model";

export type KeptPermission = { before: Permission; after: Permission };
export type ChangeCounts = { added: number; removed: number; changed: number };
export type ImportPreview = {
  summary: Record<"users" | "groups" | "services" | "memberships", ChangeCounts>;
  config: Config;
  previousConfig: Config | null;
  kept: KeptPermission[];
  added: Permission[];
  removed: Permission[];
  changed: KeptPermission[];
  empty: boolean;
};
export type PreparedImport = { ok: true; preview: ImportPreview } | { ok: false; errors: string[] };

const sameFields = (a: Permission, b: Permission): boolean =>
  a.subject.type === b.subject.type &&
  a.subject.id === b.subject.id &&
  a.serviceId === b.serviceId &&
  a.validity.kind === b.validity.kind &&
  (a.validity.kind !== "period" ||
    (b.validity.kind === "period" &&
      a.validity.startsAt === b.validity.startsAt &&
      a.validity.endsAt === b.validity.endsAt));

const countChanges = <T extends { id: string }>(
  before: T[],
  after: T[],
  equal: (a: T, b: T) => boolean,
): ChangeCounts => {
  const old = new Map(before.map((item) => [item.id, item]));
  const next = new Set(after.map((item) => item.id));
  return {
    added: after.filter((item) => !old.has(item.id)).length,
    removed: before.filter((item) => !next.has(item.id)).length,
    changed: after.filter((item) => {
      const previous = old.get(item.id);
      return previous !== undefined && !equal(previous, item);
    }).length,
  };
};
const memberships = (config: Config | null): { id: string }[] =>
  (config?.users ?? []).flatMap((user) =>
    [...new Set(user.groupIds)].map((groupId) => ({ id: JSON.stringify([user.id, groupId]) })),
  );

export const prepareImport = (current: Config | null, file: Config): PreparedImport => {
  const existing = new Map(current?.permissions.map((permission) => [permission.id, permission]));
  const errors: string[] = [];
  const kept: KeptPermission[] = [];
  const permissions = file.permissions.map((permission, index) => {
    const before = existing.get(permission.id);
    if (before?.revokedAt !== undefined && !sameFields(before, permission)) {
      errors.push(
        `permissions[${index}]: разрешение «${permission.id}» уже отозвано; изменён субъект, сервис или срок`,
      );
      return permission;
    }
    if (before?.revokedAt === undefined || before.revokedAt === permission.revokedAt)
      return permission;
    const after = { ...permission, revokedAt: before.revokedAt };
    kept.push({ before: permission, after });
    return after;
  });
  if (errors.length > 0) return { ok: false, errors };
  const incoming = new Set(permissions.map((permission) => permission.id));
  const added = permissions.filter((permission) => !existing.has(permission.id));
  const removed = (current?.permissions ?? []).filter((permission) => !incoming.has(permission.id));
  const changed = permissions.flatMap((after) => {
    const before = existing.get(after.id);
    return before && (!sameFields(before, after) || before.revokedAt !== after.revokedAt)
      ? [{ before, after }]
      : [];
  });
  return {
    ok: true,
    preview: {
      config: { ...file, permissions },
      previousConfig: current,
      kept,
      added,
      removed,
      changed,
      summary: {
        users: countChanges(current?.users ?? [], file.users, (a, b) => a.name === b.name),
        groups: countChanges(current?.groups ?? [], file.groups, (a, b) => a.name === b.name),
        services: countChanges(current?.services ?? [], file.services, (a, b) => a.name === b.name),
        memberships: countChanges(memberships(current), memberships(file), () => true),
      },
      empty: added.length + removed.length + changed.length + kept.length === 0,
    },
  };
};
