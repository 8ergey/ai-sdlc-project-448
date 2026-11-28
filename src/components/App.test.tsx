import { MantineProvider } from "@mantine/core";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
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

describe("экран расчёта доступа", () => {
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
