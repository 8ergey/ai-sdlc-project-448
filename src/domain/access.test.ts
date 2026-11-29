import { describe, expect, it, vi } from "vitest";
import { calculateAccess, evaluateValidity } from "./access";
import type { Config } from "./model";

const config: Config = {
  users: [
    { id: "anna", name: "Анна Белова", groupIds: ["accounting", "support"] },
    { id: "boris", name: "Борис Каримов", groupIds: ["support"] },
    { id: "vera", name: "Вера Лисицына", groupIds: [] },
  ],
  groups: [
    { id: "accounting", name: "Бухгалтерия" },
    { id: "support", name: "Поддержка" },
  ],
  services: [
    { id: "ledger", name: "Учёт" },
    { id: "mail", name: "Почта" },
  ],
  permissions: [
    {
      id: "p1",
      subject: { type: "user", id: "boris" },
      serviceId: "ledger",
      validity: { kind: "permanent" },
    },
    {
      id: "p2",
      subject: { type: "group", id: "accounting" },
      serviceId: "ledger",
      validity: { kind: "permanent" },
    },
    {
      id: "p3",
      subject: { type: "group", id: "support" },
      serviceId: "mail",
      validity: { kind: "permanent" },
    },
    {
      id: "p4",
      subject: { type: "user", id: "anna" },
      serviceId: "mail",
      validity: { kind: "permanent" },
    },
  ],
};

const at = new Date("2026-10-06T12:00:00Z");

describe("calculateAccess", () => {
  it.each(["user", "group"] as const)("считает границы периода по at для %s", (type) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2040-01-01T00:00:00Z"));
      const permission = {
        id: "period",
        subject: { type, id: type === "user" ? "anna" : "accounting" },
        serviceId: "ledger",
        validity: {
          kind: "period" as const,
          startsAt: "2026-12-07T00:00:00.000Z",
          endsAt: "2026-12-14T00:00:00.000Z",
        },
      };
      const check = (iso: string) =>
        calculateAccess(
          { ...config, permissions: [permission] },
          {
            userId: "anna",
            serviceId: "ledger",
            at: new Date(iso),
          },
        ).granted;

      expect([
        check("2026-12-06T23:59:59.999Z"),
        check("2026-12-07T00:00:00.000Z"),
        check("2026-12-13T23:59:59.999Z"),
        check("2026-12-14T00:00:00.000Z"),
        check("2026-12-15T00:00:00.000Z"),
      ]).toEqual([false, true, true, false, false]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("даёт доступ по прямому разрешению", () => {
    const result = calculateAccess(config, { userId: "boris", serviceId: "ledger", at });

    expect(result.granted).toBe(true);
    expect(result.sources).toEqual([{ kind: "direct", permissionId: "p1" }]);
  });

  it("сохраняет порядок действующих источников и объясняет каждый недействующий", () => {
    const expired = {
      kind: "period" as const,
      startsAt: "2026-10-01T00:00:00.000Z",
      endsAt: "2026-10-06T00:00:00.000Z",
    };
    const upcoming = {
      kind: "period" as const,
      startsAt: "2026-10-07T00:00:00.000Z",
      endsAt: "2026-10-08T00:00:00.000Z",
    };
    const group = config.permissions[2];
    const direct = config.permissions[3];
    const result = calculateAccess(
      {
        ...config,
        permissions: [
          group,
          direct,
          { ...group, id: "upcoming", validity: upcoming },
          { ...group, id: "g2" },
          { ...direct, id: "expired", validity: expired },
          { ...direct, id: "d2" },
          { ...direct, id: "unrelated", serviceId: "ledger", validity: expired },
        ],
      },
      { userId: "anna", serviceId: "mail", at },
    );

    expect(result).toEqual({
      granted: true,
      sources: [
        { kind: "direct", permissionId: "p4" },
        { kind: "direct", permissionId: "d2" },
        { kind: "group", permissionId: "p3", groupId: "support" },
        { kind: "group", permissionId: "g2", groupId: "support" },
      ],
      inactiveSources: [
        { kind: "direct", permissionId: "expired", reason: "expired" },
        { kind: "group", permissionId: "upcoming", groupId: "support", reason: "upcoming" },
      ],
    });
  });

  it("даёт доступ по разрешению группы", () => {
    const result = calculateAccess(config, { userId: "boris", serviceId: "mail", at });

    expect(result.granted).toBe(true);
    expect(result.sources).toEqual([{ kind: "group", permissionId: "p3", groupId: "support" }]);
  });

  it.each(["direct", "group"] as const)("сохраняет доступ, когда истекает источник %s", (kind) => {
    const endsAt = "2026-10-07T00:00:00.000Z";
    const permissionId = kind === "direct" ? "p4" : "p3";
    const withPeriod: Config = {
      ...config,
      permissions: config.permissions.map((permission) =>
        permission.id === permissionId
          ? {
              ...permission,
              validity: { kind: "period", startsAt: "2026-10-01T00:00:00.000Z", endsAt },
            }
          : permission,
      ),
    };
    const query = { userId: "anna", serviceId: "mail" };
    const before = calculateAccess(withPeriod, {
      ...query,
      at: new Date("2026-10-06T23:59:59.999Z"),
    });
    const after = calculateAccess(withPeriod, { ...query, at: new Date(endsAt) });

    expect(before.sources.map((source) => source.permissionId)).toEqual(["p4", "p3"]);
    expect(after.granted).toBe(true);
    expect(after.sources.map((source) => source.permissionId)).toEqual([
      kind === "direct" ? "p3" : "p4",
    ]);
    expect(after.inactiveSources).toEqual([
      kind === "direct"
        ? { kind, permissionId, reason: "expired" }
        : { kind, permissionId, groupId: "support", reason: "expired" },
    ]);
  });

  it("называет прямой и групповой источники вместе", () => {
    const result = calculateAccess(config, { userId: "anna", serviceId: "mail", at });

    expect(result.granted).toBe(true);
    expect(result.sources).toEqual([
      { kind: "direct", permissionId: "p4" },
      { kind: "group", permissionId: "p3", groupId: "support" },
    ]);
  });

  it("называет источники нескольких групп", () => {
    const result = calculateAccess(config, { userId: "anna", serviceId: "ledger", at });

    expect(result.sources).toEqual([{ kind: "group", permissionId: "p2", groupId: "accounting" }]);
  });

  it("не даёт доступ без разрешений", () => {
    const result = calculateAccess(config, { userId: "vera", serviceId: "ledger", at });

    expect(result).toEqual({ granted: false, sources: [], inactiveSources: [] });
  });

  it("не берёт разрешения чужих групп и других сервисов", () => {
    const result = calculateAccess(
      {
        ...config,
        groups: [...config.groups, { id: "outsiders", name: "Другая группа" }],
        permissions: config.permissions.map((permission) =>
          permission.id === "p2"
            ? { ...permission, subject: { type: "group", id: "outsiders" } }
            : permission,
        ),
      },
      { userId: "anna", serviceId: "ledger", at },
    );

    expect(result).toEqual({ granted: false, sources: [], inactiveSources: [] });
  });

  it("принимает момент расчёта параметром и даёт тот же ответ в любое время", () => {
    const early = calculateAccess(config, {
      userId: "boris",
      serviceId: "ledger",
      at: new Date("2020-01-01T00:00:00Z"),
    });
    const late = calculateAccess(config, {
      userId: "boris",
      serviceId: "ledger",
      at: new Date("2040-01-01T00:00:00Z"),
    });

    expect(early).toEqual(late);
  });
});

describe("досрочный отзыв", () => {
  const permission = {
    ...config.permissions[3],
    validity: {
      kind: "period" as const,
      startsAt: "2026-03-01T00:00:00.000Z",
      endsAt: "2026-03-04T00:00:00.000Z",
    },
    revokedAt: "2026-03-01T09:00:12.345Z",
  };
  it("считает статус по явному моменту, сохраняет период и не читает часы", () => {
    const before = structuredClone(permission);
    const moments = [
      "2026-02-28T23:59:59.999Z",
      permission.validity.startsAt,
      "2026-03-01T09:00:12.344Z",
      permission.revokedAt,
      "2026-03-05T00:00:00.000Z",
    ].map((iso) => new Date(iso));
    const date = vi.spyOn(globalThis, "Date").mockImplementation(() => {
      throw new Error("часы не разрешены");
    });
    try {
      expect(moments.map((at) => evaluateValidity(permission, at))).toEqual([
        "upcoming",
        "active",
        "active",
        "revoked",
        "revoked",
      ]);
      expect(permission).toEqual(before);
    } finally {
      date.mockRestore();
    }
  });
});

it.each(["user", "group"] as const)(
  "отзыв %s сохраняет независимые источники и порядок",
  (type) => {
    const revoked = {
      ...config.permissions[3],
      subject: { type, id: type === "user" ? "anna" : "accounting" },
      validity: {
        kind: "period" as const,
        startsAt: "2026-03-01T00:00:00.000Z",
        endsAt: "2026-03-04T00:00:00.000Z",
      },
      revokedAt: "2026-03-01T09:00:00.000Z",
    };
    const snapshot = {
      ...config,
      permissions: [config.permissions[2], revoked, { ...config.permissions[3], id: "second" }],
    };
    const check = (iso: string) =>
      calculateAccess(snapshot, { userId: "anna", serviceId: "mail", at: new Date(iso) });
    expect(check("2026-03-01T08:59:59.999Z").sources).toHaveLength(3);
    expect(check(revoked.revokedAt)).toEqual({
      granted: true,
      sources: [
        { kind: "direct", permissionId: "second" },
        { kind: "group", permissionId: "p3", groupId: "support" },
      ],
      inactiveSources: [
        type === "user"
          ? { kind: "direct", permissionId: "p4", reason: "revoked" }
          : { kind: "group", permissionId: "p4", groupId: "accounting", reason: "revoked" },
      ],
    });
    const empty = {
      ...snapshot,
      permissions: [{ ...revoked, revokedAt: revoked.validity.startsAt }],
    };
    for (const iso of [
      "2026-02-28T23:59:59.999Z",
      revoked.validity.startsAt,
      "2026-03-02T00:00:00.000Z",
    ])
      expect(
        calculateAccess(empty, { userId: "anna", serviceId: "mail", at: new Date(iso) }).granted,
      ).toBe(false);
  },
);

it("отзыв одной из двух пересекающихся временных прямых записей сохраняет вторую", () => {
  const first = {
    ...config.permissions[3],
    validity: {
      kind: "period" as const,
      startsAt: "2026-03-01T00:00:00.000Z",
      endsAt: "2026-03-04T00:00:00.000Z",
    },
    revokedAt: "2026-03-02T09:00:00.000Z",
  };
  const second = {
    ...config.permissions[3],
    id: "second",
    validity: {
      kind: "period" as const,
      startsAt: "2026-03-02T00:00:00.000Z",
      endsAt: "2026-03-05T00:00:00.000Z",
    },
  };
  const snapshot = { ...config, permissions: [first, second] };
  const before = structuredClone(snapshot);
  const check = (iso: string) =>
    calculateAccess(snapshot, {
      userId: "anna",
      serviceId: "mail",
      at: new Date(iso),
    });
  expect(check("2026-03-02T08:59:59.999Z").sources).toEqual([
    { kind: "direct", permissionId: "p4" },
    { kind: "direct", permissionId: "second" },
  ]);
  for (const at of [first.revokedAt, "2026-03-03T12:00:00.000Z"]) {
    expect(check(at)).toEqual({
      granted: true,
      sources: [{ kind: "direct", permissionId: "second" }],
      inactiveSources: [{ kind: "direct", permissionId: "p4", reason: "revoked" }],
    });
  }
  expect(snapshot).toEqual(before);
  expect(check(second.validity.endsAt).granted).toBe(false);
});
