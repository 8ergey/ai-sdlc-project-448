import { describe, expect, it } from "vitest";
import { CONFIG_VERSION, convertLegacyConfig, exportConfig, parseConfigFile } from "./config-file";
import { seedConfig } from "./seed";
// Неизменённые parser/model из main 89e89bc143215c6051a13497a6c741701dc6b19f.
// Fixture хранится в репозитории: проверка работает и в shallow checkout без main.
import { parseConfigFile as parseV1 } from "../../tests/fixtures/config-v1/app/config-file";
import { parseConfigFile as parseV2 } from "../../tests/fixtures/config-v2/app/config-file";

const parseWith = (change: (file: Record<string, any>) => void) => {
  const file = JSON.parse(exportConfig(seedConfig));
  change(file);
  return parseConfigFile(JSON.stringify(file));
};

const errorsOf = (result: ReturnType<typeof parseConfigFile>) => (result.ok ? [] : result.errors);

describe("формат v1", () => {
  it("прежний неизменённый парсер читает v1 и отклоняет экспорт v3", () => {
    const old = {
      ...seedConfig,
      permissions: seedConfig.permissions.map(({ id, subject, serviceId }) => ({
        id,
        subject,
        serviceId,
      })),
    };
    expect(parseV1(JSON.stringify({ version: 1, ...old }))).toEqual({ ok: true, config: old });
    const temporary = {
      ...seedConfig,
      permissions: [
        {
          ...seedConfig.permissions[0],
          validity: {
            kind: "period" as const,
            startsAt: "2028-02-29T00:00:00.000Z",
            endsAt: "2028-03-01T00:00:00.000Z",
          },
        },
      ],
    };
    expect(parseV1(exportConfig(temporary))).toEqual({
      ok: false,
      errors: ["Версия формата 3 новее поддерживаемой 1"],
    });
  });
  const legacy = {
    ...seedConfig,
    permissions: [
      {
        id: "legacy-group",
        subject: { type: "group" as const, id: "accounting" },
        serviceId: "ledger",
      },
      { id: "legacy-direct", subject: { type: "user" as const, id: "anna" }, serviceId: "ledger" },
    ],
  };

  it("проверяет v1 отдельно и преобразует его с сохранением ID, связей и порядка", () => {
    const result = parseConfigFile(JSON.stringify({ version: 1, ...legacy }));

    expect(result).toEqual({ ok: true, legacy });
    if (!result.ok || !("legacy" in result)) {
      throw new Error("Ожидался проверенный снимок v1");
    }
    expect(JSON.parse(exportConfig(convertLegacyConfig(result.legacy)))).toEqual({
      version: 3,
      ...legacy,
      permissions: legacy.permissions.map((permission) => ({
        ...permission,
        validity: { kind: "permanent" },
      })),
    });
  });

  it("отклоняет повреждённый v1 до преобразования", () => {
    expect(
      errorsOf(parseConfigFile(JSON.stringify({ version: 1, ...legacy, groups: [] }))),
    ).toContain("permissions[0]: нет группы «accounting»");
  });

  it("отклоняет более старые версии", () => {
    expect(errorsOf(parseConfigFile(JSON.stringify({ version: 0, ...legacy })))).toContain(
      "Версия формата 0 не поддерживается",
    );
  });
});

describe("экспорт и импорт конфигурации", () => {
  it("пишет в файл целочисленную версию формата", () => {
    const file = JSON.parse(exportConfig(seedConfig));

    expect(file.version).toBe(3);
    expect(Number.isInteger(file.version)).toBe(true);
  });

  it("сохраняет после экспорта и чтения истёкшие и пересекающиеся периоды", () => {
    const period = {
      kind: "period" as const,
      startsAt: "2000-02-28T00:00:00.000Z",
      endsAt: "2000-03-01T00:00:00.000Z",
    };
    const permission = { ...seedConfig.permissions[0], validity: period };
    const config = {
      ...seedConfig,
      permissions: [
        permission,
        {
          ...permission,
          id: "overlap",
          validity: { ...period, startsAt: "2000-02-29T00:00:00.000Z" },
        },
      ],
    };

    expect(parseConfigFile(exportConfig(config))).toEqual({ ok: true, config });
  });

  it.each([
    ["отсутствующий режим", undefined],
    ["null вместо режима", null],
    ["объект без kind", {}],
    ["kind равен null", { kind: null }],
    ["пустой режим", { kind: "" }],
    ["неизвестный режим", { kind: "temporary" }],
    ["отсутствующий конец", { kind: "period", startsAt: "2028-02-29T00:00:00.000Z" }],
    ...[
      "2028-02-29T00:00:00Z",
      "2028-02-29T00:00:00.000+00:00",
      "2027-02-29T00:00:00.000Z",
      "2028-02-29T01:00:00.000Z",
      "2028-03-01T00:00:00.000Z",
      "2028-03-02T00:00:00.000Z",
    ].map((startsAt): [string, unknown] => [
      startsAt,
      { kind: "period", startsAt, endsAt: "2028-03-01T00:00:00.000Z" },
    ]),
  ])("отклоняет неверный срок: %s", (_, validity) => {
    const result = parseWith((file) => (file.permissions[0].validity = validity));

    expect(errorsOf(result)).toEqual([expect.stringMatching(/^permissions\[0\].+/)]);
  });

  it("принимает точную полночь UTC високосного дня в корректном периоде", () => {
    const validity = {
      kind: "period",
      startsAt: "2028-02-29T00:00:00.000Z",
      endsAt: "2028-03-01T00:00:00.000Z",
    };
    expect(
      parseWith((file) => {
        file.permissions[0].validity = validity;
      }),
    ).toEqual({
      ok: true,
      config: {
        ...seedConfig,
        permissions: seedConfig.permissions.map((permission, index) =>
          index === 0 ? { ...permission, validity } : permission,
        ),
      },
    });
  });

  it("возвращает ту же конфигурацию после экспорта и импорта", () => {
    const result = parseConfigFile(exportConfig(seedConfig));

    expect(result).toEqual({ ok: true, config: seedConfig });
  });

  it("принимает пустую конфигурацию", () => {
    const empty = { users: [], groups: [], services: [], permissions: [] };

    expect(parseConfigFile(exportConfig(empty))).toEqual({ ok: true, config: empty });
  });

  it("игнорирует неизвестные поля, чтобы файлы с будущими необязательными полями читались", () => {
    const result = parseWith((file) => {
      file.exportedBy = "later";
      file.users[0].nickname = "an";
    });

    expect(result).toEqual({ ok: true, config: seedConfig });
  });
});

describe("проверка файла импорта", () => {
  it("отвергает текст, который не разбирается как JSON", () => {
    expect(errorsOf(parseConfigFile("{oops"))).toEqual(["Файл не разбирается как JSON"]);
  });

  it("отвергает корень, который не объект", () => {
    expect(errorsOf(parseConfigFile("[]"))).toEqual(["Файл должен содержать объект конфигурации"]);
    expect(errorsOf(parseConfigFile("null"))).toEqual([
      "Файл должен содержать объект конфигурации",
    ]);
  });

  it("отвергает файл без версии", () => {
    expect(errorsOf(parseWith((file) => delete file.version))).toEqual([
      "Нет поля version с целым числом",
    ]);
  });

  it("отвергает нецелую версию", () => {
    expect(errorsOf(parseWith((file) => (file.version = "1")))).toEqual([
      "Нет поля version с целым числом",
    ]);
  });

  it("отвергает версию новее поддерживаемой", () => {
    expect(errorsOf(parseWith((file) => (file.version = CONFIG_VERSION + 1)))).toEqual([
      `Версия формата ${CONFIG_VERSION + 1} новее поддерживаемой ${CONFIG_VERSION}`,
    ]);
  });

  it("отвергает отсутствующий список", () => {
    expect(errorsOf(parseWith((file) => delete file.groups))).toEqual([
      "Поле groups должно быть списком",
    ]);
  });

  it("отвергает запись неправильной формы с указанием места", () => {
    expect(errorsOf(parseWith((file) => (file.users[1].name = 5)))).toEqual([
      "users[1]: поле name должно быть непустой строкой",
    ]);
  });

  it("отвергает повтор идентификатора", () => {
    const result = parseWith((file) => (file.services[1].id = "ledger"));

    expect(errorsOf(result)).toContain("services[1]: идентификатор «ledger» уже занят");
  });

  it("отвергает разрешение на несуществующего пользователя", () => {
    const result = parseWith((file) => (file.permissions[0].subject.id = "nobody"));

    expect(errorsOf(result)).toEqual(["permissions[0]: нет пользователя «nobody»"]);
  });

  it("отвергает разрешение на несуществующую группу", () => {
    const result = parseWith((file) => (file.permissions[1].subject.id = "ghosts"));

    expect(errorsOf(result)).toEqual(["permissions[1]: нет группы «ghosts»"]);
  });

  it("отвергает разрешение на несуществующий сервис", () => {
    const result = parseWith((file) => (file.permissions[2].serviceId = "vault"));

    expect(errorsOf(result)).toEqual(["permissions[2]: нет сервиса «vault»"]);
  });

  it("отвергает пользователя в несуществующей группе", () => {
    const result = parseWith((file) => file.users[0].groupIds.push("ghosts"));

    expect(errorsOf(result)).toEqual(["users[0]: нет группы «ghosts»"]);
  });

  it("отвергает неизвестный тип субъекта", () => {
    const result = parseWith((file) => (file.permissions[0].subject.type = "team"));

    expect(errorsOf(result)).toEqual(["permissions[0]: тип субъекта должен быть user или group"]);
  });

  it("собирает все ошибки файла, а не только первую", () => {
    const result = parseWith((file) => {
      file.permissions[0].serviceId = "vault";
      file.permissions[1].subject.id = "ghosts";
    });

    expect(errorsOf(result)).toHaveLength(2);
  });
});

describe("JSON v3 с отзывом", () => {
  const permission = {
    ...seedConfig.permissions[0],
    validity: {
      kind: "period" as const,
      startsAt: "2026-03-01T00:00:00.000Z",
      endsAt: "2026-03-04T00:00:00.000Z",
    },
    revokedAt: "2026-03-01T09:00:12.345Z",
  };
  it("экспортирует v3 с точным отзывом и восстанавливает исходный период", () => {
    const config = { ...seedConfig, permissions: [permission] };
    expect(JSON.parse(exportConfig(config))).toEqual({ version: 3, ...config });
    expect(parseConfigFile(exportConfig(config))).toEqual({ ok: true, config });
  });
});
it.each([
  null,
  "",
  12,
  {},
  "2026-03-01T09:00:00Z",
  "2026-03-01T09:00:00.000+00:00",
  "2026-02-29T09:00:00.000Z",
  "2026-03-01T24:00:00.000Z",
  "2026-02-28T23:59:59.999Z",
  "2026-03-04T00:00:00.000Z",
  "2026-03-05T00:00:00.000Z",
])("атомарно отвергает неверный revokedAt %j с позицией записи", (revokedAt) => {
  const result = parseWith((file) => {
    file.permissions[1].validity = {
      kind: "period",
      startsAt: "2026-03-01T00:00:00.000Z",
      endsAt: "2026-03-04T00:00:00.000Z",
    };
    file.permissions[1].revokedAt = revokedAt;
  });
  expect(result).toEqual({
    ok: false,
    errors: [expect.stringMatching(/^permissions\[1\].*revokedAt/)],
  });
});
it("отвергает поле отзыва у бессрочного разрешения", () => {
  expect(
    parseWith((file) => {
      file.permissions[0].revokedAt = "2026-03-01T09:00:00.000Z";
    }),
  ).toEqual({ ok: false, errors: [expect.stringMatching(/^permissions\[0\].*revokedAt/)] });
});
it.each([undefined, "2026-03-01T00:00:00.000Z", "2026-03-03T23:59:59.999Z"])(
  "принимает отсутствие отзыва или допустимую границу %s",
  (revokedAt) => {
    const permission = {
      ...seedConfig.permissions[0],
      validity: {
        kind: "period",
        startsAt: "2026-03-01T00:00:00.000Z",
        endsAt: "2026-03-04T00:00:00.000Z",
      },
      ...(revokedAt === undefined ? {} : { revokedAt }),
    };
    const config = { ...seedConfig, permissions: [permission] };
    expect(parseConfigFile(JSON.stringify({ version: 3, ...config }))).toEqual({
      ok: true,
      config,
    });
  },
);
it("принимает канонический отзыв в расширенном году", () => {
  const config = {
    ...seedConfig,
    permissions: [
      {
        ...seedConfig.permissions[0],
        validity: {
          kind: "period",
          startsAt: "+010000-01-01T00:00:00.000Z",
          endsAt: "+010000-01-02T00:00:00.000Z",
        },
        revokedAt: "+010000-01-01T09:00:12.345Z",
      },
    ],
  };
  expect(parseConfigFile(JSON.stringify({ version: 3, ...config }))).toEqual({ ok: true, config });
});
it("v2 читает прежние сроки и игнорирует неизвестный revokedAt без подтверждения", () => {
  const config = {
    ...seedConfig,
    permissions: [
      seedConfig.permissions[1],
      {
        ...seedConfig.permissions[0],
        validity: {
          kind: "period",
          startsAt: "2026-03-01T00:00:00.000Z",
          endsAt: "2026-03-04T00:00:00.000Z",
        },
      },
    ],
  };
  const file = {
    version: 2,
    ...config,
    permissions: config.permissions.map((p) => ({ ...p, revokedAt: "invalid" })),
  };
  expect(parseConfigFile(JSON.stringify(file))).toEqual({ ok: true, config });
});

it("неизменённый клиент v1/v2 отклоняет экспорт v3 с отзывом", () => {
  const permission = {
    ...seedConfig.permissions[0],
    validity: {
      kind: "period" as const,
      startsAt: "2026-03-01T00:00:00.000Z",
      endsAt: "2026-03-04T00:00:00.000Z",
    },
  };
  const config = { ...seedConfig, permissions: [permission, seedConfig.permissions[1]] };
  expect(parseV2(JSON.stringify({ version: 2, ...config }))).toEqual({ ok: true, config });
  expect(
    parseV2(
      JSON.stringify({
        version: 1,
        ...config,
        permissions: config.permissions.map(({ id, subject, serviceId }) => ({
          id,
          subject,
          serviceId,
        })),
      }),
    ),
  ).toMatchObject({ ok: true, legacy: { permissions: expect.any(Array) } });

  const revoked = {
    ...config,
    permissions: [{ ...permission, revokedAt: "2026-03-01T09:00:12.345Z" }, config.permissions[1]],
  };
  const exported = exportConfig(revoked);
  expect(JSON.parse(exported)).toEqual({ version: 3, ...revoked });
  expect(parseV2(exported)).toEqual({
    ok: false,
    errors: ["Версия формата 3 новее поддерживаемой 2"],
  });
});
