import { MantineProvider } from "@mantine/core";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { Config, Permission } from "../app";
import { exportConfig } from "../app/config-file";
import { seedConfig } from "../app/seed";
import { STORAGE_KEY } from "../app/storage";
import { App } from "./App";

const renderApp = () =>
  render(
    <MantineProvider>
      <App />
    </MantineProvider>,
  );
const upload = async (text: string) =>
  userEvent
    .setup()
    .upload(
      screen.getByTestId("import-input"),
      new File([text], "config.json", { type: "application/json" }),
    );
const saved = () =>
  Object.fromEntries(
    Object.keys(localStorage)
      .sort()
      .map((key) => [key, localStorage.getItem(key)]),
  );
const exported = () => screen.getByTestId("export-link").getAttribute("href");
const setMoment = (value: string) =>
  fireEvent.change(screen.getByTestId("evaluation-time"), { target: { value } });
const pick = async () => {
  await userEvent.setup().selectOptions(screen.getByTestId("user-select"), "anna");
  await userEvent.setup().selectOptions(screen.getByTestId("service-select"), "ledger");
};
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("выбор, отмена и перезапуск с preview сохраняют доступ, экспорт, все ключи и выбранные значения", async () => {
  localStorage.setItem(STORAGE_KEY, exportConfig(seedConfig));
  localStorage.setItem("another-feature", "value");
  const first = renderApp();
  await pick();
  setMoment("2027-12-11T12:00");
  const before = saved();
  const href = exported();
  const empty = exportConfig({ users: [], groups: [], services: [], permissions: [] });
  await upload(empty);
  expect(await screen.findByTestId("import-preview")).toBeInTheDocument();
  const unchanged = () => {
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(exported()).toBe(href);
    expect(saved()).toEqual(before);
    expect(screen.getByTestId("user-select")).toHaveValue("anna");
    expect(screen.getByTestId("service-select")).toHaveValue("ledger");
    expect(screen.getByTestId("evaluation-time")).toHaveValue("2027-12-11T12:00");
    expect(screen.queryByTestId("import-status")).not.toBeInTheDocument();
  };
  unchanged();
  await userEvent.setup().click(screen.getByTestId("import-cancel"));
  expect(screen.queryByTestId("import-preview")).not.toBeInTheDocument();
  unchanged();
  await upload(empty);
  await screen.findByTestId("import-preview");
  first.unmount();
  renderApp();
  await pick();
  setMoment("2027-12-11T12:00");
  expect(screen.queryByTestId("import-preview")).not.toBeInTheDocument();
  unchanged();
});

it("показывает ровно added-p5, removed-p6, changed-p3 с было → станет и применяет ровно файл", async () => {
  renderApp();
  const original = JSON.parse(decodeURIComponent(exported()!).split("charset=utf-8,")[1]);
  const events = userEvent.setup();
  await events.selectOptions(screen.getByTestId("permission-subject-select"), "user:vera");
  await events.selectOptions(screen.getByTestId("permission-service-select"), "ledger");
  await events.selectOptions(screen.getByRole("combobox", { name: "Срок действия" }), "permanent");
  await events.click(screen.getByTestId("permission-add"));
  await events.click(screen.getByTestId("permission-remove-p5"));
  original.permissions[2].serviceId = "mail";
  await upload(JSON.stringify(original));
  const preview = await screen.findByTestId("import-preview");
  expect(
    within(preview)
      .getAllByTestId(/^import-preview-(added|removed|changed|kept)-/)
      .map((row) => row.getAttribute("data-testid")),
  ).toEqual(["import-preview-added-p5", "import-preview-removed-p6", "import-preview-changed-p3"]);
  const changed = screen.getByTestId("import-preview-changed-p3");
  expect(changed).toHaveTextContent("Репозиторий");
  expect(changed).toHaveTextContent("Почта");
  expect(changed).toHaveTextContent("→");
  expect(preview).toHaveTextContent("полностью заменит");
  await events.click(screen.getByTestId("import-confirm"));
  expect(screen.getByTestId("import-status")).toHaveTextContent("Конфигурация заменена");
  expect(screen.queryByTestId("import-preview")).not.toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).toEqual(original);
  expect(JSON.parse(decodeURIComponent(exported()!).split("charset=utf-8,")[1])).toEqual(original);
});
it.each([1, 2, 3])(
  "одинаковый файл v%s показывает empty, один confirm, только v1 предупреждает о бессрочности",
  async (version) => {
    renderApp();
    await upload(JSON.stringify({ version, ...seedConfig }));
    const preview = await screen.findByTestId("import-preview");
    expect(screen.getByTestId("import-preview-empty")).toBeInTheDocument();
    expect(
      within(preview).queryAllByTestId(/^import-preview-(added|removed|changed|kept)-/),
    ).toEqual([]);
    expect(screen.queryByTestId("migration-confirmation")).not.toBeInTheDocument();
    expect(preview.textContent!.includes("бессрочными")).toBe(version === 1);
    expect(screen.queryByTestId("import-status")).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByTestId("import-confirm"));
    expect(screen.getByTestId("import-status")).toBeInTheDocument();
    expect(screen.queryByTestId("import-preview")).not.toBeInTheDocument();
  },
);
it("изменение членства оставляет empty разрешений и показывает отдельную сводку", async () => {
  renderApp();
  await upload(
    exportConfig({
      ...seedConfig,
      users: seedConfig.users.map((u) => (u.id === "anna" ? { ...u, groupIds: [] } : u)),
    }),
  );
  expect(await screen.findByTestId("import-preview-empty")).toBeInTheDocument();
  expect(screen.getByTestId("import-preview")).toHaveTextContent("Членство: +0 / −1 / изменено 0");
});

it("ошибка чтения или формата после A убирает A, а следующий B убирает ошибку и старый статус", async () => {
  renderApp();
  const before = saved();
  await upload(exportConfig(seedConfig));
  await screen.findByTestId("import-preview");
  await upload("[]");
  expect(await screen.findByTestId("import-error")).toBeInTheDocument();
  expect(screen.queryByTestId("import-preview")).not.toBeInTheDocument();
  expect(screen.queryByTestId("import-confirm")).not.toBeInTheDocument();
  const brokenFile = new File([], "unreadable.json", { type: "application/json" });
  vi.spyOn(brokenFile, "text").mockRejectedValue(new Error("denied"));
  await upload(exportConfig(seedConfig));
  await screen.findByTestId("import-preview");
  await userEvent.setup().upload(screen.getByTestId("import-input"), brokenFile);
  expect(await screen.findByTestId("import-error")).toHaveTextContent("Не удалось прочитать");
  expect(screen.queryByTestId("import-preview")).not.toBeInTheDocument();
  expect(saved()).toEqual(before);
  await upload(exportConfig(seedConfig));
  await screen.findByTestId("import-preview");
  expect(screen.queryByTestId("import-error")).not.toBeInTheDocument();
  await userEvent.setup().click(screen.getByTestId("import-confirm"));
  expect(screen.getByTestId("import-status")).toBeInTheDocument();
  await upload(exportConfig(seedConfig));
  await screen.findByTestId("import-preview");
  expect(screen.queryByTestId("import-status")).not.toBeInTheDocument();
});
it.each(["resolve", "reject"])(
  "запоздалое чтение A (%s) не подменяет уже выбранный B",
  async (completion) => {
    renderApp();
    let resolve!: (text: string) => void;
    let reject!: (error: Error) => void;
    const delayed = new Promise<string>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    const file = new File([], "A.json", { type: "application/json" });
    vi.spyOn(file, "text").mockReturnValue(delayed);
    await userEvent.setup().upload(screen.getByTestId("import-input"), file);
    expect(screen.getByTestId("import-input")).toBeEnabled();
    const fileB = { ...seedConfig, permissions: [] };
    await upload(exportConfig(fileB));
    await screen.findByTestId("import-preview");
    await act(async () => {
      if (completion === "resolve") resolve(exportConfig(seedConfig));
      else reject(new Error("old read error"));
      await delayed.catch(() => {});
    });
    expect(screen.getAllByTestId(/^import-preview-removed-/)).toHaveLength(5);
    expect(screen.queryByTestId("import-error")).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByTestId("import-confirm"));
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).toEqual({ version: 3, ...fileB });
  },
);
it("отмена чтения не позволяет позднему файлу открыть preview или примениться", async () => {
  localStorage.setItem(STORAGE_KEY, exportConfig(seedConfig));
  renderApp();
  const before = saved();
  let resolve!: (text: string) => void;
  const delayed = new Promise<string>((yes) => {
    resolve = yes;
  });
  const file = new File([], "A.json", { type: "application/json" });
  vi.spyOn(file, "text").mockReturnValue(delayed);
  await userEvent.setup().upload(screen.getByTestId("import-input"), file);
  await userEvent.setup().click(screen.getByTestId("import-cancel"));
  await act(async () => {
    resolve(exportConfig({ ...seedConfig, permissions: [] }));
    await delayed;
  });
  expect(screen.queryByTestId("import-preview")).not.toBeInTheDocument();
  expect(screen.queryByTestId("import-status")).not.toBeInTheDocument();
  expect(saved()).toEqual(before);
});

it.each(["confirm", "cancel"])(
  "отзыв между выбором и confirm: пересчёт без записи, затем %s сохраняет отзыв",
  async (finish) => {
    const config = {
      ...seedConfig,
      permissions: [
        {
          ...seedConfig.permissions[0],
          validity: {
            kind: "period" as const,
            startsAt: "2027-12-07T00:00:00.000Z",
            endsAt: "2027-12-14T00:00:00.000Z",
          },
        },
      ],
    };
    localStorage.setItem(STORAGE_KEY, exportConfig(config));
    const first = renderApp();
    await pick();
    setMoment("2027-12-11T12:00");
    await upload(exportConfig(config));
    expect(await screen.findByTestId("import-preview-empty")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("permission-revoked-at"), {
      target: { value: "2027-12-10T09:00" },
    });
    await userEvent.setup().click(screen.getByTestId("permission-revoke-p1"));
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    const before = saved();
    const href = exported();
    await userEvent.setup().click(screen.getByTestId("import-confirm"));
    expect(screen.getByTestId("import-preview")).toHaveTextContent("Конфигурация изменилась");
    expect(screen.queryByTestId("import-status")).not.toBeInTheDocument();
    const kept = screen.getByTestId("import-preview-kept-p1");
    expect(kept).toHaveTextContent("В файле отзыв: не назначен");
    expect(kept).toHaveTextContent("2027-12-10T09:00:00.000Z");
    expect(kept).toHaveTextContent("Текущий отзыв имеет приоритет");
    expect(screen.queryByTestId("import-preview-changed-p1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("import-preview-empty")).not.toBeInTheDocument();
    expect(saved()).toEqual(before);
    expect(exported()).toBe(href);
    await userEvent.setup().click(screen.getByTestId(`import-${finish}`));
    expect(screen.queryByTestId("import-preview")).not.toBeInTheDocument();
    expect(Boolean(screen.queryByTestId("import-status"))).toBe(finish === "confirm");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
    expect(saved()).toEqual(before);
    expect(exported()).toBe(href);
    first.unmount();
    renderApp();
    await pick();
    setMoment("2027-12-11T12:00");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(saved()).toEqual(before);
  },
);

it("подтверждение загрузочной миграции не показывает успех неподтверждённого файла", async () => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, ...seedConfig }));
  renderApp();
  const empty = { users: [], groups: [], services: [], permissions: [] };
  await upload(exportConfig(empty));
  await screen.findByTestId("import-preview");
  await userEvent.setup().click(
    within(screen.getByTestId("migration-confirmation")).getByRole("button", {
      name: "Преобразовать",
    }),
  );
  expect(screen.queryByTestId("migration-confirmation")).not.toBeInTheDocument();
  expect(screen.getByTestId("import-preview")).toBeInTheDocument();
  expect(screen.queryByTestId("import-status")).not.toBeInTheDocument();
  expect(localStorage.getItem(STORAGE_KEY)).toBe(exportConfig(seedConfig));
  await userEvent.setup().click(screen.getByTestId("import-confirm"));
  expect(screen.getByTestId("import-preview")).toHaveTextContent("Конфигурация изменилась");
  expect(screen.queryByTestId("import-status")).not.toBeInTheDocument();
  expect(localStorage.getItem(STORAGE_KEY)).toBe(exportConfig(seedConfig));
  await userEvent.setup().click(screen.getByTestId("import-confirm"));
  expect(screen.queryByTestId("import-preview")).not.toBeInTheDocument();
  expect(screen.getByTestId("import-status")).toBeInTheDocument();
  expect(localStorage.getItem(STORAGE_KEY)).toBe(exportConfig(empty));
});

const revokedPermission: Permission = {
  ...seedConfig.permissions[0],
  validity: {
    kind: "period",
    startsAt: "2027-12-07T00:00:00.000Z",
    endsAt: "2027-12-14T00:00:00.000Z",
  },
  revokedAt: "2027-12-10T09:00:12.345Z",
};
const revokedConfig: Config = {
  ...seedConfig,
  permissions: [revokedPermission, seedConfig.permissions[2]],
};
const renderRevokedWorkspace = async () => {
  localStorage.setItem(STORAGE_KEY, exportConfig(revokedConfig));
  localStorage.setItem("another-feature", "untouched");
  renderApp();
  await pick();
  setMoment("2027-12-11T12:00");
  const before = saved();
  const href = exported();
  return () => {
    expect(saved()).toEqual(before);
    expect(exported()).toBe(href);
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
    expect(screen.getByTestId("user-select")).toHaveValue("anna");
    expect(screen.getByTestId("service-select")).toHaveValue("ledger");
    expect(screen.getByTestId("evaluation-time")).toHaveValue("2027-12-11T12:00");
    expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(2);
    expect(screen.getByTestId("permission-item-p1")).toHaveTextContent("2027-12-10T09:00:12.345Z");
    expect(screen.getByTestId("permission-remove-p1")).toBeInTheDocument();
    expect(screen.queryByTestId("permission-revoke-p1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("import-status")).not.toBeInTheDocument();
    expect(screen.queryByTestId("import-preview")).not.toBeInTheDocument();
    expect(screen.queryByTestId("import-confirm")).not.toBeInTheDocument();
  };
};

it("выбор файла более новой версии показывает причину отказа без preview и изменения данных", async () => {
  const unchanged = await renderRevokedWorkspace();
  await upload(exportConfig(revokedConfig));
  await screen.findByTestId("import-preview");
  await upload(JSON.stringify({ version: 4, ...seedConfig }));
  expect(await screen.findByTestId("import-error")).toHaveTextContent(
    "Версия формата 4 новее поддерживаемой 3",
  );
  unchanged();
});

it.each([
  {
    label: "v2: невозможная календарная дата",
    version: 2,
    invalid: {
      ...seedConfig.permissions[4],
      validity: {
        kind: "period",
        startsAt: "2027-02-30T00:00:00.000Z",
        endsAt: "2027-12-14T00:00:00.000Z",
      },
    },
    reason: "startsAt и endsAt должны быть существующими датами",
  },
  {
    label: "v3: невозможная календарная дата",
    version: 3,
    invalid: {
      ...seedConfig.permissions[4],
      validity: {
        kind: "period",
        startsAt: "2027-02-30T00:00:00.000Z",
        endsAt: "2027-12-14T00:00:00.000Z",
      },
    },
    reason: "startsAt и endsAt должны быть существующими датами",
  },
  {
    label: "v3: ошибочная ссылка",
    version: 3,
    invalid: { ...seedConfig.permissions[4], serviceId: "missing" },
    reason: "нет сервиса «missing»",
  },
  {
    label: "v3: ошибочный отзыв",
    version: 3,
    invalid: { ...revokedPermission, revokedAt: null },
    reason: "revokedAt должен быть каноническим UTC-моментом",
  },
])(
  "$label среди корректных записей атомарно сохраняет текущий отзыв и весь экран",
  async ({ version, invalid, reason }) => {
    const unchanged = await renderRevokedWorkspace();
    await upload(exportConfig(revokedConfig));
    await screen.findByTestId("import-preview");
    await upload(
      JSON.stringify({
        version,
        ...revokedConfig,
        users: revokedConfig.users.map((u) => ({ ...u, name: "Имя из файла" })),
        permissions: [...revokedConfig.permissions, { ...invalid, id: "invalid" }],
      }),
    );
    const error = await screen.findByTestId("import-error");
    expect(error).toHaveTextContent("permissions[2]");
    expect(error).toHaveTextContent(reason);
    unchanged();
  },
);

it.each([
  { subject: { type: "user", id: "vera" } },
  { subject: { type: "group", id: "accounting" } },
  { serviceId: "mail" },
  { validity: { kind: "permanent" } },
  {
    validity: {
      kind: "period",
      startsAt: "2027-12-08T00:00:00.000Z",
      endsAt: "2027-12-14T00:00:00.000Z",
    },
  },
  {
    validity: {
      kind: "period",
      startsAt: "2027-12-07T00:00:00.000Z",
      endsAt: "2027-12-15T00:00:00.000Z",
    },
  },
] satisfies Partial<Permission>[])(
  "выбор несовместимого отозванного ID (%j) сохраняет прежние элементы экрана",
  async (change) => {
    const unchanged = await renderRevokedWorkspace();
    const { revokedAt: _revocation, ...unrevoked } = revokedPermission;
    const permission: Permission = { ...unrevoked, ...change };
    await upload(
      exportConfig({
        ...revokedConfig,
        users: revokedConfig.users.map((u) => ({ ...u, name: "Из файла" })),
        permissions: [seedConfig.permissions[4], permission],
      }),
    );
    expect(await screen.findByTestId("import-error")).toHaveTextContent(
      "permissions[1]: разрешение «p1» уже отозвано; изменён субъект, сервис или срок",
    );
    unchanged();
  },
);

it("добавленные разрешения показывают Анна Белова, Учёт и Почта вместо ID", async () => {
  renderApp();
  await upload(
    exportConfig({
      ...seedConfig,
      permissions: [
        ...seedConfig.permissions,
        { ...revokedPermission, id: "p6" },
        { ...seedConfig.permissions[0], id: "p7", serviceId: "mail" },
      ],
    }),
  );
  const ledger = await screen.findByTestId("import-preview-added-p6");
  const mail = screen.getByTestId("import-preview-added-p7");
  expect(ledger).toHaveTextContent("Сотрудник Анна Белова; сервис Учёт");
  expect(mail).toHaveTextContent("Сотрудник Анна Белова; сервис Почта");
  expect(ledger).not.toHaveTextContent(/\banna\b|\bledger\b/);
  expect(mail).not.toHaveTextContent(/\banna\b|\bmail\b/);
});

it("названия каждой стороны preview берутся из соответствующей конфигурации", async () => {
  const current = {
    ...seedConfig,
    permissions: [revokedPermission, seedConfig.permissions[2], seedConfig.permissions[4]],
  };
  localStorage.setItem(STORAGE_KEY, exportConfig(current));
  renderApp();
  const before = saved();
  const href = exported();
  const { revokedAt: _revocation, ...withoutRevocation } = revokedPermission;
  const file: Config = {
    ...seedConfig,
    users: seedConfig.users.map((user) => ({
      ...user,
      name: `${user.name} после импорта`,
      groupIds: user.groupIds.filter((id) => id !== "support"),
    })),
    groups: [
      ...seedConfig.groups.filter((group) => group.id !== "support"),
      { id: "new-group", name: "Новая группа" },
    ],
    services: [
      ...seedConfig.services.map((service) => ({
        ...service,
        name: `${service.name} после импорта`,
      })),
      { id: "new-service", name: "Новый сервис" },
    ],
    permissions: [
      withoutRevocation,
      { ...seedConfig.permissions[2], serviceId: "mail" },
      {
        id: "p6",
        subject: { type: "group", id: "new-group" },
        serviceId: "new-service",
        validity: { kind: "permanent" },
      },
    ],
  };
  await upload(exportConfig(file));
  expect(await screen.findByTestId("import-preview-added-p6")).toHaveTextContent(
    "Группа Новая группа; сервис Новый сервис",
  );
  expect(screen.getByTestId("import-preview-removed-p5")).toHaveTextContent(
    "Группа Поддержка; сервис Почта;",
  );
  expect(screen.getByTestId("import-preview-changed-p3")).toHaveTextContent(
    /было Сотрудник Борис Каримов; сервис Репозиторий;.*→ станет Сотрудник Борис Каримов после импорта; сервис Почта после импорта;/,
  );
  expect(screen.getByTestId("import-preview-kept-p1")).toHaveTextContent(
    "Сотрудник Анна Белова после импорта; сервис Учёт после импорта",
  );
  expect(saved()).toEqual(before);
  expect(exported()).toBe(href);
});
