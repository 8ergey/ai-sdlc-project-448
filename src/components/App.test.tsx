import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Config } from "../app";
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

const pick = async (user: string, service: string) => {
  const events = userEvent.setup();
  await events.selectOptions(screen.getByTestId("user-select"), user);
  await events.selectOptions(screen.getByTestId("service-select"), service);
};

const employeeOptions = () =>
  within(screen.getByRole("combobox", { name: "Сотрудник" }))
    .getAllByRole("option")
    .map((option) => option.textContent);

afterEach(() => vi.useRealTimers());

const groupPeriod: Config["permissions"][number] = {
  ...seedConfig.permissions[1],
  validity: {
    kind: "period",
    startsAt: "2027-12-07T00:00:00.000Z",
    endsAt: "2027-12-14T00:00:00.000Z",
  },
};

const evaluateOn = (day: string) =>
  fireEvent.change(screen.getByTestId("evaluation-time"), { target: { value: `${day}T00:00` } });

const upload = (text: string) =>
  userEvent
    .setup()
    .upload(
      screen.getByTestId("import-input"),
      new File([text], "config.json", { type: "application/json" }),
    );

describe("преобразование и восстановление на экране", () => {
  const legacy = JSON.stringify({
    version: 1,
    ...seedConfig,
    permissions: seedConfig.permissions
      .slice(0, 2)
      .map(({ id, subject, serviceId }) => ({ id, subject, serviceId })),
  });

  it("сохраняет открытый снимок и фильтр после отмены v1 и ошибки импорта", async () => {
    const saved = exportConfig(seedConfig);
    localStorage.setItem(STORAGE_KEY, saved);
    renderApp();
    const events = userEvent.setup();
    const group = screen.getByRole("combobox", { name: "Группа" });
    await events.selectOptions(group, "Разработка");
    await pick("Вера Лисицына", "Репозиторий");
    await upload(legacy);
    const confirm = await screen.findByTestId("migration-confirmation");
    expect(confirm).toHaveTextContent("бессрочными");
    expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
    await events.click(within(confirm).getByRole("button", { name: "Отмена" }));
    expect(screen.queryByTestId("migration-confirmation")).not.toBeInTheDocument();
    expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);

    const broken = JSON.parse(saved);
    broken.permissions[2].validity = {
      kind: "period",
      startsAt: "2027-02-29T00:00:00.000Z",
      endsAt: "2027-03-02T00:00:00.000Z",
    };
    await upload(JSON.stringify(broken));
    expect(await screen.findByTestId("import-error")).toHaveTextContent("permissions[2]");
    expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(seedConfig.permissions.length);

    await upload(exportConfig({ ...seedConfig, permissions: [seedConfig.permissions[3]] }));
    await screen.findByTestId("import-status");
    expect(group).toHaveDisplayValue("Разработка");
    expect(screen.getByTestId("user-select")).toHaveDisplayValue("Вера Лисицына");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
  });

  it("ожидает подтверждения сохранённого v1 и затем открывает v3", async () => {
    localStorage.setItem(STORAGE_KEY, legacy);
    renderApp();
    const confirm = screen.getByTestId("migration-confirmation");
    expect(screen.queryByTestId("user-select")).not.toBeInTheDocument();
    expect(screen.queryByTestId("export-link")).not.toBeInTheDocument();
    expect(localStorage.getItem(STORAGE_KEY)).toBe(legacy);

    await userEvent.setup().click(within(confirm).getByRole("button", { name: "Преобразовать" }));
    expect(screen.queryByTestId("migration-confirmation")).not.toBeInTheDocument();
    expect(screen.getByTestId("export-link")).toBeInTheDocument();
    expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(2);
    expect(screen.getByTestId("permission-item-p1")).toHaveTextContent("Бессрочно");
    expect(localStorage.getItem(STORAGE_KEY)).toBe(
      exportConfig({ ...seedConfig, permissions: seedConfig.permissions.slice(0, 2) }),
    );
  });

  it("показывает причину ошибки запуска и открывает принятый файл", async () => {
    localStorage.setItem(STORAGE_KEY, "{broken");
    renderApp();
    expect(screen.getByTestId("startup-error")).toHaveTextContent("Файл не разбирается как JSON");
    expect(screen.queryByTestId("permission-add")).not.toBeInTheDocument();
    expect(screen.queryByTestId("export-link")).not.toBeInTheDocument();

    await upload("[]");
    await screen.findByTestId("import-error");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("{broken");
    const valid = exportConfig({ ...seedConfig, permissions: [groupPeriod] });
    await upload(valid);
    await screen.findByTestId("import-status");
    expect(screen.queryByTestId("startup-error")).not.toBeInTheDocument();
    expect(screen.getByTestId("permission-item-p2")).toBeInTheDocument();
    expect(localStorage.getItem(STORAGE_KEY)).toBe(valid);
  });
});

describe("экран расчёта доступа", () => {
  it("отказывает с двумя причинами истечения и не использует посторонние разрешения", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      exportConfig({
        ...seedConfig,
        permissions: [
          { ...seedConfig.permissions[0], validity: groupPeriod.validity },
          groupPeriod,
          ...seedConfig.permissions.slice(2),
          { ...seedConfig.permissions[4], id: "outsider", serviceId: "ledger" },
        ],
      }),
    );
    renderApp();
    await pick("Анна Белова", "Учёт");
    evaluateOn("2027-12-14");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
    const reasons = within(screen.getByTestId("inactive-access-sources"));
    expect(reasons.getAllByText(/Разрешение истекло/)).toHaveLength(2);
    expect(reasons.getByText(/Прямое разрешение.*p1/)).toBeInTheDocument();
    expect(reasons.getByText(/Бухгалтерия.*p2/)).toBeInTheDocument();
    expect(reasons.queryByText(/p3|p4|p5|outsider/)).not.toBeInTheDocument();
  });
  it("проверяет групповой период по дню UTC и возвращается к часам устройства", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-12-06T23:59:59.999Z"));
    localStorage.setItem(STORAGE_KEY, exportConfig({ ...seedConfig, permissions: [groupPeriod] }));
    renderApp();
    await pick("Анна Белова", "Учёт");

    evaluateOn("2027-12-06");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.getByTestId("inactive-access-sources")).toHaveTextContent("Ещё не действует");
    for (const day of ["2027-12-07", "2027-12-13"]) {
      evaluateOn(day);
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
      expect(screen.getByTestId("access-sources")).toHaveTextContent("Группа «Бухгалтерия»");
    }
    evaluateOn("2027-12-14");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.getByTestId("inactive-access-sources")).toHaveTextContent("Разрешение истекло");

    const events = userEvent.setup();
    const now = screen.getByRole("button", { name: "Проверить сейчас" });
    evaluateOn("2027-12-07");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    await events.click(now);
    expect(screen.getByTestId("evaluation-time")).toHaveValue("");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.getByTestId("inactive-access-sources")).toHaveTextContent("Ещё не действует");
    vi.setSystemTime(new Date("2027-12-13T23:59:59.999Z"));
    await events.click(now);
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    vi.setSystemTime(new Date("2027-12-14T00:00:00.000Z"));
    await events.click(now);
    expect(screen.getByTestId("inactive-access-sources")).toHaveTextContent("Разрешение истекло");
    vi.setSystemTime(new Date("2027-12-13T23:59:59.999Z"));
    await events.click(now);
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
  });

  it("показывает доступ через группу вместе с отдельными причинами для двух разрешений", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      exportConfig({
        ...seedConfig,
        users: seedConfig.users.map((user) =>
          user.id === "anna" ? { ...user, groupIds: ["accounting", "support"] } : user,
        ),
        permissions: [
          seedConfig.permissions[1],
          {
            ...seedConfig.permissions[0],
            validity: {
              kind: "period",
              startsAt: "2027-12-01T00:00:00.000Z",
              endsAt: "2027-12-06T00:00:00.000Z",
            },
          },
          { ...groupPeriod, id: "p6", subject: { type: "group", id: "support" } },
        ],
      }),
    );
    renderApp();
    await pick("Анна Белова", "Учёт");
    evaluateOn("2027-12-06");

    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Группа «Бухгалтерия»");
    const inactive = within(screen.getByTestId("inactive-access-sources")).getAllByRole("listitem");
    expect(inactive).toHaveLength(2);
    expect(inactive[0]).toHaveTextContent(/Прямое разрешение.*p1.*Разрешение истекло/);
    expect(inactive[1]).toHaveTextContent(/Группа «Поддержка».*p6.*Ещё не действует/);
  });

  it("предлагает выбрать сотрудника и сервис до расчёта", () => {
    renderApp();

    expect(screen.getByTestId("access-result")).toHaveTextContent("Выберите сотрудника и сервис");
  });

  it("показывает доступ по прямому разрешению", async () => {
    renderApp();
    await pick("Борис Каримов", "Репозиторий");

    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Прямое разрешение");
  });

  it("показывает доступ по разрешению группы", async () => {
    renderApp();
    await pick("Вера Лисицына", "Репозиторий");

    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Группа «Разработка»");
  });

  it("показывает прямой и групповой источники вместе", async () => {
    renderApp();
    await pick("Анна Белова", "Учёт");

    expect(screen.getByTestId("access-sources")).toHaveTextContent("Прямое разрешение");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Группа «Бухгалтерия»");
  });

  it("сообщает об отсутствии доступа", async () => {
    renderApp();
    await pick("Вера Лисицына", "Учёт");

    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
  });
});

describe("фильтр сотрудников по группе", () => {
  it("сохраняет порядок участников группы и возвращает полный список при сбросе", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      exportConfig({
        ...seedConfig,
        users: [
          ...seedConfig.users,
          { id: "alina", name: "Алина Юдина", groupIds: ["development"] },
          { id: "gleb", name: "Глеб Смирнов", groupIds: [] },
        ],
      }),
    );
    renderApp();
    const events = userEvent.setup();
    const group = screen.getByRole("combobox", { name: "Группа" });
    const allEmployees = [
      "Не выбран",
      "Анна Белова",
      "Борис Каримов",
      "Вера Лисицына",
      "Алина Юдина",
      "Глеб Смирнов",
    ];

    expect(group).toHaveDisplayValue("Все группы");
    expect(employeeOptions()).toEqual(allEmployees);

    await events.selectOptions(group, "Разработка");

    expect(employeeOptions()).toEqual(["Не выбран", "Вера Лисицына", "Алина Юдина"]);

    await events.selectOptions(group, "Все группы");

    expect(employeeOptions()).toEqual(allEmployees);
  });

  it("сбрасывает сотрудника из другой группы и сохраняет сервис", async () => {
    renderApp();
    const events = userEvent.setup();
    const group = screen.getByRole("combobox", { name: "Группа" });
    const employee = screen.getByRole("combobox", { name: "Сотрудник" });
    const service = screen.getByRole("combobox", { name: "Сервис" });
    await pick("Вера Лисицына", "Репозиторий");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Группа «Разработка»");

    await events.selectOptions(group, "Поддержка");

    expect(screen.getByTestId("access-result")).toHaveTextContent("Выберите сотрудника и сервис");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
    expect(employee).toHaveDisplayValue("Не выбран");
    expect(service).toHaveDisplayValue("Репозиторий");

    await events.selectOptions(group, "Все группы");
    expect(employee).toHaveDisplayValue("Не выбран");
    await events.selectOptions(group, "Поддержка");
    await events.selectOptions(employee, "Борис Каримов");

    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Прямое разрешение");
  });

  it("показывает пустой список и убирает результат при выборе группы без участников", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      exportConfig({
        ...seedConfig,
        groups: [...seedConfig.groups, { id: "hr", name: "Кадры" }],
      }),
    );
    renderApp();
    await pick("Вера Лисицына", "Репозиторий");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Группа «Разработка»");

    await userEvent
      .setup()
      .selectOptions(screen.getByRole("combobox", { name: "Группа" }), "Кадры");

    expect(employeeOptions()).toEqual(["Не выбран"]);
    expect(screen.getByTestId("access-result")).toHaveTextContent("Выберите сотрудника и сервис");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
  });

  it("сохраняет выбор и источник доступа при переходе между группами сотрудника", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      exportConfig({
        ...seedConfig,
        users: [
          ...seedConfig.users,
          { id: "alina", name: "Алина Юдина", groupIds: ["accounting", "development"] },
        ],
      }),
    );
    renderApp();
    const events = userEvent.setup();
    const group = screen.getByRole("combobox", { name: "Группа" });
    const employee = screen.getByRole("combobox", { name: "Сотрудник" });
    const service = screen.getByRole("combobox", { name: "Сервис" });
    await events.selectOptions(group, "Бухгалтерия");
    await pick("Алина Юдина", "Репозиторий");

    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Группа «Разработка»");

    await events.selectOptions(group, "Разработка");

    expect(employee).toHaveDisplayValue("Алина Юдина");
    expect(service).toHaveDisplayValue("Репозиторий");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Группа «Разработка»");
  });

  it("после импорта сбрасывает исчезнувшие группу и сотрудника", async () => {
    renderApp();
    const events = userEvent.setup();
    const group = screen.getByRole("combobox", { name: "Группа" });
    const employee = screen.getByRole("combobox", { name: "Сотрудник" });
    await events.selectOptions(group, "Разработка");
    await pick("Вера Лисицына", "Репозиторий");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Группа «Разработка»");

    const imported = exportConfig({
      groups: [{ id: "hr", name: "Кадры" }],
      users: [
        { id: "maria", name: "Мария Орлова", groupIds: ["hr"] },
        { id: "gleb", name: "Глеб Смирнов", groupIds: [] },
      ],
      services: seedConfig.services,
      permissions: [],
    });
    await events.upload(
      screen.getByLabelText("Импортировать конфигурацию"),
      new File([imported], "config.json", { type: "application/json" }),
    );
    await screen.findByText("Конфигурация заменена");

    expect(group).toHaveDisplayValue("Все группы");
    expect(employeeOptions()).toEqual(["Не выбран", "Мария Орлова", "Глеб Смирнов"]);
    expect(employee).toHaveDisplayValue("Не выбран");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Выберите сотрудника и сервис");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
  });
});
it("точная проверка UTC не меняет текущий статус списка и возвращается к часам", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-12-14T00:00:00Z"));
  localStorage.setItem(STORAGE_KEY, exportConfig({ ...seedConfig, permissions: [groupPeriod] }));
  renderApp();
  await pick("Анна Белова", "Учёт");
  const input = screen.getByTestId("evaluation-time");
  expect(input).toHaveAttribute("type", "datetime-local");
  expect(screen.getByLabelText("Время проверки (UTC)")).toBe(input);
  fireEvent.change(input, { target: { value: "2027-12-10T09:00" } });
  expect(input).toHaveValue("2027-12-10T09:00");
  expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
  expect(screen.getByTestId("permission-item-p2")).toHaveTextContent("Разрешение истекло");
  await userEvent.setup().click(screen.getByRole("button", { name: "Проверить сейчас" }));
  expect(input).toHaveValue("");
  expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
});
it.each(["direct", "group"])(
  "сохраняет прошлый доступ после отзыва %s и показывает причину на границе",
  async (kind) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-12-09T12:00:00Z"));
    const permission = {
      ...groupPeriod,
      ...(kind === "direct" ? { id: "p1", subject: { type: "user" as const, id: "anna" } } : {}),
    };
    localStorage.setItem(STORAGE_KEY, exportConfig({ ...seedConfig, permissions: [permission] }));
    renderApp();
    await pick("Анна Белова", "Учёт");
    fireEvent.change(screen.getByTestId("permission-revoked-at"), {
      target: { value: "2027-12-10T09:00" },
    });
    await userEvent.setup().click(screen.getByTestId(`permission-revoke-${permission.id}`));
    const row = screen.getByTestId(`permission-item-${permission.id}`);
    expect(row).toHaveTextContent("2027-12-07 — 2027-12-13 UTC");
    expect(row).toHaveTextContent("Действует");
    expect(row).toHaveTextContent("Запланирован отзыв");
    expect(row).toHaveTextContent("2027-12-10T09:00:00.000Z");
    vi.setSystemTime(new Date("2027-12-10T09:00:00Z"));
    await userEvent.setup().click(screen.getByRole("button", { name: "Проверить сейчас" }));
    expect(row).toHaveTextContent("Отозвано");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
    expect(screen.getByTestId("inactive-access-sources")).toHaveTextContent("Разрешение отозвано");
    for (const moment of ["2027-12-10T08:59", "2027-12-10T09:00", "2027-12-15T00:00"]) {
      fireEvent.change(screen.getByTestId("evaluation-time"), { target: { value: moment } });
      expect(screen.getByTestId("access-result")).toHaveTextContent(
        moment.endsWith("08:59") ? "Доступ есть" : "Доступа нет",
      );
      expect(row).toHaveTextContent("Отозвано");
    }
    expect(screen.getByTestId("inactive-access-sources")).toHaveTextContent("Разрешение отозвано");
  },
);
it("отзыв прямой записи оставляет независимую группу и удаление убирает только выбранную строку", async () => {
  localStorage.setItem(
    STORAGE_KEY,
    exportConfig({
      ...seedConfig,
      permissions: [
        { ...seedConfig.permissions[0], validity: groupPeriod.validity },
        seedConfig.permissions[1],
      ],
    }),
  );
  renderApp();
  await pick("Анна Белова", "Учёт");
  fireEvent.change(screen.getByTestId("evaluation-time"), {
    target: { value: "2027-12-10T09:00" },
  });
  await userEvent.setup().click(screen.getByTestId("permission-revoke-p1"));
  expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
  expect(screen.getByTestId("access-sources")).toHaveTextContent("Бухгалтерия");
  expect(screen.getByTestId("access-sources")).not.toHaveTextContent("Прямое разрешение");
  expect(screen.getByTestId("inactive-access-sources")).toHaveTextContent("Разрешение отозвано");
  const groupBefore = JSON.parse(localStorage.getItem(STORAGE_KEY)!).permissions[1];
  await userEvent.setup().click(screen.getByTestId("permission-remove-p1"));
  expect(screen.queryByTestId("permission-item-p1")).not.toBeInTheDocument();
  expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
  expect(screen.queryByTestId("inactive-access-sources")).not.toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).permissions).toEqual([groupBefore]);
});
it("импорт v1 требует прежнее подтверждение и создаёт бессрочные строки без кнопок отзыва", async () => {
  renderApp();
  const file = JSON.stringify({
    version: 1,
    ...seedConfig,
    permissions: seedConfig.permissions
      .slice(0, 2)
      .map((p) => ({ ...p, revokedAt: "2027-12-10T09:00:00.000Z" })),
  });
  await upload(file);
  const confirm = await screen.findByTestId("migration-confirmation");
  expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(5);
  await userEvent.setup().click(within(confirm).getByRole("button", { name: "Преобразовать" }));
  expect(await screen.findByTestId("import-status")).toHaveTextContent(/^Конфигурация заменена$/);
  expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(2);
  expect(screen.queryAllByTestId(/^permission-revoke-/)).toHaveLength(0);
  for (const id of ["p1", "p2"])
    expect(screen.getByTestId(`permission-item-${id}`)).toHaveTextContent("Бессрочно");
  expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).version).toBe(3);
});
