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

describe.each(["user", "group"] as const)("точное объяснение %s", (type) => {
  const validity = {
    kind: "period" as const,
    startsAt: "2026-03-01T00:00:00.000Z",
    endsAt: "2026-03-11T00:00:00.000Z",
  };
  const permission = {
    id: "boundary",
    subject: { type, id: type === "user" ? "anna" : "accounting" },
    serviceId: "ledger",
    validity,
  };
  const check = (iso: string, record = permission) =>
    calculateAccess(
      { ...config, permissions: [record] },
      { userId: "anna", serviceId: "ledger", at: new Date(iso) },
    );
  it.each([
    ["2026-02-28T23:59:59.999Z", "upcoming", false],
    ["2026-03-01T00:00:00.000Z", "active", true],
    ["2026-03-10T23:59:59.999Z", "active", true],
    ["2026-03-11T00:00:00.000Z", "expired", false],
  ])("на границе %s возвращает %s", (iso, status, granted) => {
    const result = check(iso);
    expect(result.evaluatedAt).toBe(iso);
    expect(result.explanation[0].status).toBe(status);
    expect(result.granted).toBe(granted);
    expect(result.sources).toHaveLength(granted ? 1 : 0);
    expect(result.explanation[0].validity).toEqual(validity);
  });
  it("возвращается к прошлому и сохраняет отзыв после исходного конца", () => {
    const revokedAt = "2026-03-05T09:00:12.345Z";
    const record = { ...permission, revokedAt };
    for (const [iso, status, granted] of [
      ["2026-03-05T09:00:12.344Z", "active", true],
      [revokedAt, "revoked", false],
      ["2026-03-11T00:00:00.000Z", "revoked", false],
      ["2026-03-05T09:00:12.344Z", "active", true],
    ] as const) {
      const result = check(iso, record);
      expect(result.evaluatedAt).toBe(iso);
      expect(result.explanation[0]).toMatchObject({ validity, revokedAt, status });
      expect(result.granted).toBe(granted);
      expect(result.sources).toHaveLength(granted ? 1 : 0);
    }
  });
  it("отзыв с начала не создаёт действующий интервал", () => {
    const record = { ...permission, revokedAt: validity.startsAt };
    expect(
      ["2026-02-28T23:59:59.999Z", validity.startsAt, "2026-03-12T00:00:00.000Z"].map((iso) => {
        const result = check(iso, record);
        expect(result.granted).toBe(false);
        expect(result.sources).toEqual([]);
        return result.explanation[0].status;
      }),
    ).toEqual(["upcoming", "revoked", "revoked"]);
  });
  it.each(["1900-01-01T00:00:00.001Z", "+010000-01-01T12:34:56.789Z"])(
    "бессрочное активно в %s",
    (iso) => {
      const result = calculateAccess(
        { ...config, permissions: [{ ...permission, validity: { kind: "permanent" } }] },
        { userId: "anna", serviceId: "ledger", at: new Date(iso) },
      );
      expect(result.evaluatedAt).toBe(iso);
      expect(result.explanation[0].status).toBe("active");
      expect(result.sources).toHaveLength(1);
      expect(result.granted).toBe(true);
    },
  );
});

describe("calculateAccess", () => {
  it("возвращает полный разбор сохранённых разрешений пары без изменения снимка", () => {
    const period = {
      kind: "period" as const,
      startsAt: "2026-03-01T00:00:00.000Z",
      endsAt: "2026-03-11T00:00:00.000Z",
    };
    const snapshot: Config = {
      ...config,
      permissions: [
        { ...config.permissions[1], id: "g1" },
        {
          ...config.permissions[3],
          id: "d1",
          serviceId: "ledger",
          validity: period,
          revokedAt: "2026-03-05T09:00:12.345Z",
        },
        { ...config.permissions[1], id: "g2", validity: period },
        { ...config.permissions[3], id: "d2", serviceId: "ledger" },
        ...config.permissions,
      ],
    };
    const before = structuredClone(snapshot);
    const result = calculateAccess(snapshot, {
      userId: "anna",
      serviceId: "ledger",
      at: new Date("2026-03-06T10:11:12.345Z"),
    });
    expect(result).toEqual({
      evaluatedAt: "2026-03-06T10:11:12.345Z",
      granted: true,
      sources: [
        { kind: "direct", permissionId: "d2" },
        { kind: "group", permissionId: "g1", groupId: "accounting" },
        { kind: "group", permissionId: "g2", groupId: "accounting" },
        { kind: "group", permissionId: "p2", groupId: "accounting" },
      ],
      inactiveSources: [{ kind: "direct", permissionId: "d1", reason: "revoked" }],
      explanation: [
        {
          kind: "direct",
          permissionId: "d1",
          validity: period,
          revokedAt: "2026-03-05T09:00:12.345Z",
          status: "revoked",
        },
        { kind: "direct", permissionId: "d2", validity: { kind: "permanent" }, status: "active" },
        {
          kind: "group",
          permissionId: "g1",
          groupId: "accounting",
          validity: { kind: "permanent" },
          status: "active",
        },
        {
          kind: "group",
          permissionId: "g2",
          groupId: "accounting",
          validity: period,
          status: "active",
        },
        {
          kind: "group",
          permissionId: "p2",
          groupId: "accounting",
          validity: { kind: "permanent" },
          status: "active",
        },
      ],
    });
    expect(snapshot).toEqual(before);
  });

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
      evaluatedAt: "2026-10-06T12:00:00.000Z",
      explanation: [
        { kind: "direct", permissionId: "p4", status: "active", validity: { kind: "permanent" } },
        { kind: "direct", permissionId: "expired", status: "expired", validity: expired },
        { kind: "direct", permissionId: "d2", status: "active", validity: { kind: "permanent" } },
        {
          kind: "group",
          permissionId: "p3",
          groupId: "support",
          status: "active",
          validity: { kind: "permanent" },
        },
        {
          kind: "group",
          permissionId: "upcoming",
          groupId: "support",
          status: "upcoming",
          validity: upcoming,
        },
        {
          kind: "group",
          permissionId: "g2",
          groupId: "support",
          status: "active",
          validity: { kind: "permanent" },
        },
      ],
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

    expect(result).toEqual({
      granted: false,
      sources: [],
      inactiveSources: [],
      explanation: [],
      evaluatedAt: "2026-10-06T12:00:00.000Z",
    });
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

    expect(result).toEqual({
      granted: false,
      sources: [],
      inactiveSources: [],
      explanation: [],
      evaluatedAt: "2026-10-06T12:00:00.000Z",
    });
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

    expect(early.evaluatedAt).toBe("2020-01-01T00:00:00.000Z");
    expect(late.evaluatedAt).toBe("2040-01-01T00:00:00.000Z");
    expect({ ...early, evaluatedAt: late.evaluatedAt }).toEqual(late);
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
      evaluatedAt: "2026-03-01T09:00:00.000Z",
      explanation:
        type === "user"
          ? [
              {
                kind: "direct",
                permissionId: "p4",
                status: "revoked",
                validity: revoked.validity,
                revokedAt: revoked.revokedAt,
              },
              {
                kind: "direct",
                permissionId: "second",
                status: "active",
                validity: { kind: "permanent" },
              },
              {
                kind: "group",
                permissionId: "p3",
                groupId: "support",
                status: "active",
                validity: { kind: "permanent" },
              },
            ]
          : [
              {
                kind: "direct",
                permissionId: "second",
                status: "active",
                validity: { kind: "permanent" },
              },
              {
                kind: "group",
                permissionId: "p3",
                groupId: "support",
                status: "active",
                validity: { kind: "permanent" },
              },
              {
                kind: "group",
                permissionId: "p4",
                groupId: "accounting",
                status: "revoked",
                validity: revoked.validity,
                revokedAt: revoked.revokedAt,
              },
            ],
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
      evaluatedAt: at,
      explanation: [
        {
          kind: "direct",
          permissionId: "p4",
          status: "revoked",
          validity: first.validity,
          revokedAt: "2026-03-02T09:00:00.000Z",
        },
        { kind: "direct", permissionId: "second", status: "active", validity: second.validity },
      ],
      sources: [{ kind: "direct", permissionId: "second" }],
      inactiveSources: [{ kind: "direct", permissionId: "p4", reason: "revoked" }],
    });
  }
  expect(snapshot).toEqual(before);
  expect(check(second.validity.endsAt).granted).toBe(false);
});
