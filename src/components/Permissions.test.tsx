import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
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

const pickAccess = async (user: string, service: string) => {
  const events = userEvent.setup();
  await events.selectOptions(screen.getByTestId("user-select"), user);
  await events.selectOptions(screen.getByTestId("service-select"), service);
};

const upload = async (text: string) => {
  const file = new File([text], "config.json", { type: "application/json" });
  await userEvent.setup().upload(screen.getByTestId("import-input"), file);
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const selectPeriod = async (subject: string) => {
  const events = userEvent.setup();
  await events.selectOptions(screen.getByTestId("permission-subject-select"), subject);
  await events.selectOptions(screen.getByTestId("permission-service-select"), "Учёт");
  return events;
};

const grantAndExportPeriod = async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-12-01T12:00:00Z"));
  const first = renderApp();
  const events = await selectPeriod("Вера Лисицына");
  fireEvent.change(screen.getByTestId("permission-starts-at"), {
    target: { value: "2027-12-07T00:00" },
  });
  fireEvent.change(screen.getByTestId("permission-expires-at"), {
    target: { value: "2027-12-14T00:00" },
  });
  await events.click(screen.getByTestId("permission-add"));
  await pickAccess("Вера Лисицына", "Учёт");
  const evaluateAfterRevoke = () =>
    fireEvent.change(screen.getByTestId("evaluation-time"), {
      target: { value: "2027-12-11T12:00" },
    });
  evaluateAfterRevoke();
  expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
  expect(screen.getByTestId("access-sources")).toHaveTextContent("Прямое разрешение");
  const exported = decodeURIComponent(
    screen.getByTestId("export-link").getAttribute("href") ?? "",
  ).split("charset=utf-8,")[1];
  return { first, events, exported, evaluateAfterRevoke };
};

it("импорт снимка до отзыва не возвращает доступ и сохраняет отзыв после перезапуска", async () => {
  const { first, events, exported, evaluateAfterRevoke } = await grantAndExportPeriod();
  fireEvent.change(screen.getByTestId("permission-revoked-at"), {
    target: { value: "2027-12-10T09:00" },
  });
  await events.click(screen.getByTestId("permission-revoke-p6"));
  expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
  expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
  const beforeImport = localStorage.getItem(STORAGE_KEY);
  await upload(exported);
  await screen.findByTestId("import-preview-kept-p6");
  expect(screen.queryByTestId("import-status")).not.toBeInTheDocument();
  expect(localStorage.getItem(STORAGE_KEY)).toBe(beforeImport);
  await userEvent.setup().click(screen.getByTestId("import-confirm"));
  expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
  expect(screen.getByTestId("import-status")).toHaveTextContent("Конфигурация заменена");
  expect(screen.queryByTestId("import-preview")).not.toBeInTheDocument();
  expect(
    JSON.parse(
      decodeURIComponent(screen.getByTestId("export-link").getAttribute("href")!).split(
        "charset=utf-8,",
      )[1],
    ).permissions.find((p: { id: string }) => p.id === "p6").revokedAt,
  ).toBe("2027-12-10T09:00:00.000Z");
  expect(
    JSON.parse(localStorage.getItem(STORAGE_KEY)!).permissions.find(
      (p: { id: string }) => p.id === "p6",
    ).revokedAt,
  ).toBe("2027-12-10T09:00:00.000Z");
  expect(screen.getByTestId("evaluation-time")).toHaveValue("2027-12-11T12:00");
  expect(screen.getByTestId("user-select")).toHaveValue("vera");
  expect(screen.getByTestId("service-select")).toHaveValue("ledger");
  expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
  expect(screen.queryByTestId("permission-revoke-p6")).not.toBeInTheDocument();
  expect(screen.getByTestId("import-status")).toBeInTheDocument();
  expect(localStorage.getItem(STORAGE_KEY)).toBe(beforeImport);
  first.unmount();
  renderApp();
  await pickAccess("Вера Лисицына", "Учёт");
  evaluateAfterRevoke();
  expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
  expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
  expect(screen.queryByTestId("permission-revoke-p6")).not.toBeInTheDocument();
  expect(localStorage.getItem(STORAGE_KEY)).toBe(beforeImport);
});

it("импорт снимка до отзыва без текущего отзыва сохраняет доступ", async () => {
  const { exported } = await grantAndExportPeriod();
  const beforeImport = localStorage.getItem(STORAGE_KEY);
  await upload(exported);
  await userEvent.setup().click(await screen.findByTestId("import-confirm"));
  expect(await screen.findByTestId("import-status")).toHaveTextContent("Конфигурация заменена");
  expect(screen.queryByTestId("import-error")).not.toBeInTheDocument();
  expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
  expect(screen.getByTestId("access-sources")).toHaveTextContent("Прямое разрешение");
  expect(screen.getByTestId("evaluation-time")).toHaveValue("2027-12-11T12:00");
  expect(localStorage.getItem(STORAGE_KEY)).toBe(beforeImport);
});

it.each(["ссылка", "срок"])(
  "ошибка файла (%s) сохраняет отозванную запись на экране",
  async (kind) => {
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
          revokedAt: "2027-12-10T09:00:12.345Z",
        },
      ],
    };
    const saved = exportConfig(config);
    localStorage.setItem(STORAGE_KEY, saved);
    renderApp();
    await pickAccess("Анна Белова", "Учёт");
    fireEvent.change(screen.getByTestId("evaluation-time"), {
      target: { value: "2027-12-11T12:00" },
    });
    const file = JSON.parse(saved);
    file.users[0].name = "Из файла";
    file.permissions.push(
      kind === "ссылка"
        ? { ...seedConfig.permissions[4], serviceId: "missing" }
        : {
            ...seedConfig.permissions[4],
            validity: {
              kind: "period",
              startsAt: "2027-02-30T00:00:00.000Z",
              endsAt: "2027-12-14T00:00:00.000Z",
            },
          },
    );
    await upload(JSON.stringify(file));
    expect(await screen.findByTestId("import-error")).toHaveTextContent("permissions[1]");
    expect(screen.queryByTestId("import-status")).not.toBeInTheDocument();
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
    expect(screen.getByTestId("evaluation-time")).toHaveValue("2027-12-11T12:00");
    expect(screen.getByTestId("permission-item-p1")).toHaveTextContent("2027-12-10T09:00:12.345Z");
    expect(
      decodeURIComponent(screen.getByTestId("export-link").getAttribute("href") ?? "").split(
        "charset=utf-8,",
      )[1],
    ).toBe(saved);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
  },
);

it("показывает конфликт вместо успеха при отзыве после выбора v1", async () => {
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
  renderApp();
  await pickAccess("Анна Белова", "Учёт");
  fireEvent.change(screen.getByTestId("evaluation-time"), {
    target: { value: "2027-12-11T12:00" },
  });
  await upload(JSON.stringify({ version: 1, ...config }));
  await screen.findByTestId("import-preview");
  fireEvent.change(screen.getByTestId("permission-revoked-at"), {
    target: { value: "2027-12-10T09:00" },
  });
  const events = userEvent.setup();
  await events.click(screen.getByTestId("permission-revoke-p1"));
  expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
  const before = localStorage.getItem(STORAGE_KEY);
  await events.click(screen.getByTestId("import-confirm"));
  expect(screen.queryByTestId("import-status")).not.toBeInTheDocument();
  expect(await screen.findByTestId("import-error")).toHaveTextContent(
    "permissions[0]: разрешение «p1» уже отозвано; изменён субъект, сервис или срок",
  );
  expect(screen.queryByTestId("migration-confirmation")).not.toBeInTheDocument();
  expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
  expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
  expect(screen.getByTestId("evaluation-time")).toHaveValue("2027-12-11T12:00");
  expect(localStorage.getItem(STORAGE_KEY)).toBe(before);
  const exported = decodeURIComponent(
    screen.getByTestId("export-link").getAttribute("href") ?? "",
  ).split("charset=utf-8,")[1];
  expect(exported).toBe(before);
});

describe("редактирование разрешений", () => {
  it.each([
    ["2026-03-29", "2026-03-30", -120],
    ["2026-10-25", "2026-10-26", -60],
  ])(
    "сохраняет однодневный период %s при DST и переносе Берлин → Нью-Йорк",
    async (day, nextDay, berlinOffset) => {
      vi.stubEnv("TZ", "Europe/Berlin");
      expect(new Date(`${day}T12:00:00Z`).getTimezoneOffset()).toBe(berlinOffset);
      vi.useFakeTimers({ toFake: ["Date"] });
      const moment = new Date("2026-01-01T12:00:00Z").getTime();
      vi.setSystemTime(moment);
      const first = renderApp();
      const events = await selectPeriod("Вера Лисицына");
      fireEvent.change(screen.getByTestId("permission-starts-at"), {
        target: { value: `${day}T00:00` },
      });
      fireEvent.change(screen.getByTestId("permission-expires-at"), {
        target: { value: `${nextDay}T00:00` },
      });
      await events.click(screen.getByTestId("permission-add"));
      expect(screen.getByTestId("permission-item-p6")).toHaveTextContent(
        `${day}T00:00:00.000Z — ${nextDay}T00:00:00.000Z`,
      );
      const exported = decodeURIComponent(
        screen.getByTestId("export-link").getAttribute("href") ?? "",
      ).split("charset=utf-8,")[1];
      const startsAt = `${day}T00:00:00.000Z`;
      const endsAt = `${nextDay}T00:00:00.000Z`;
      expect(JSON.parse(exported).permissions.at(-1).validity).toEqual({
        kind: "period",
        startsAt,
        endsAt,
      });
      vi.stubEnv("TZ", "America/New_York");
      expect(new Date(`${day}T12:00:00Z`).getTimezoneOffset()).toBe(240);
      expect(Date.now()).toBe(moment);
      await events.click(screen.getByTestId("permission-remove-p6"));
      expect(screen.queryByTestId("permission-item-p6")).not.toBeInTheDocument();
      expect(localStorage.getItem(STORAGE_KEY)).not.toBe(exported);
      await upload(exported);
      await userEvent.setup().click(await screen.findByTestId("import-confirm"));
      await screen.findByTestId("import-status");
      expect(screen.getByTestId("permission-item-p6")).toHaveTextContent(
        `${day}T00:00:00.000Z — ${nextDay}T00:00:00.000Z`,
      );
      expect(localStorage.getItem(STORAGE_KEY)).toBe(exported);
      first.unmount();
      renderApp();
      expect(screen.getByTestId("permission-item-p6")).toHaveTextContent(
        `${day}T00:00:00.000Z — ${nextDay}T00:00:00.000Z`,
      );
      await pickAccess("Вера Лисицына", "Учёт");
      fireEvent.change(screen.getByTestId("evaluation-time"), {
        target: { value: `${day}T00:00` },
      });
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
      fireEvent.change(screen.getByTestId("evaluation-time"), {
        target: { value: `${nextDay}T00:00` },
      });
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
      for (const [at, granted] of [
        [Date.parse(startsAt) - 1, false],
        [Date.parse(startsAt), true],
        [Date.parse(endsAt) - 1, true],
        [Date.parse(endsAt), false],
      ] as const) {
        vi.setSystemTime(at);
        await events.click(screen.getByRole("button", { name: "Проверить сейчас" }));
        expect(screen.getByTestId("access-result")).toHaveTextContent(
          granted ? "Доступ есть" : "Доступа нет",
        );
      }
      expect(screen.getByTestId("permission-item-p6")).toHaveTextContent("Разрешение истекло");
      expect(localStorage.getItem(STORAGE_KEY)).toBe(exported);
    },
  );
  it.each([
    {
      day: "9999-12-31",
      nextDay: "10000-01-01",
      followingDay: "10000-01-02",
      startsAt: "9999-12-31T00:00:00.000Z",
      endsAt: "+010000-01-01T00:00:00.000Z",
    },
    {
      day: "10000-01-02",
      nextDay: "10000-01-03",
      followingDay: "10000-01-04",
      startsAt: "+010000-01-02T00:00:00.000Z",
      endsAt: "+010000-01-03T00:00:00.000Z",
    },
  ])(
    "выдаёт день $day и проверяет следующие дни после импорта",
    async ({ day, nextDay, followingDay, startsAt, endsAt }) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("9999-12-31T12:00:00Z"));
      const first = renderApp();
      const events = await selectPeriod("Вера Лисицына");
      fireEvent.change(screen.getByTestId("permission-starts-at"), {
        target: { value: `${day}T00:00` },
      });
      fireEvent.change(screen.getByTestId("permission-expires-at"), {
        target: { value: `${nextDay}T00:00` },
      });
      await events.click(screen.getByTestId("permission-add"));
      expect(screen.getByTestId("permission-message")).toHaveTextContent("Разрешение выдано");
      const exported = decodeURIComponent(
        screen.getByTestId("export-link").getAttribute("href") ?? "",
      ).split("charset=utf-8,")[1];
      expect(JSON.parse(exported).permissions.at(-1).validity).toEqual({
        kind: "period",
        startsAt,
        endsAt,
      });
      await events.click(screen.getByTestId("permission-remove-p6"));
      expect(screen.queryByTestId("permission-item-p6")).not.toBeInTheDocument();
      expect(localStorage.getItem(STORAGE_KEY)).not.toBe(exported);
      await upload(exported);
      await userEvent.setup().click(await screen.findByTestId("import-confirm"));
      await screen.findByTestId("import-status");
      expect(screen.getByTestId("permission-item-p6")).toBeInTheDocument();
      first.unmount();
      renderApp();
      expect(screen.getByTestId("permission-item-p6")).toHaveTextContent(`${startsAt} — ${endsAt}`);
      await pickAccess("Вера Лисицына", "Учёт");
      fireEvent.change(screen.getByTestId("evaluation-time"), {
        target: { value: `${day}T00:00` },
      });
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
      fireEvent.change(screen.getByTestId("evaluation-time"), {
        target: { value: `${nextDay}T00:00` },
      });
      expect(screen.getByTestId("evaluation-time")).toHaveValue(`${nextDay}T00:00`);
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
      expect(screen.getByTestId("inactive-access-sources")).toHaveTextContent("Разрешение истекло");
      fireEvent.change(screen.getByTestId("evaluation-time"), {
        target: { value: `${followingDay}T00:00` },
      });
      expect(screen.getByTestId("evaluation-time")).toHaveValue(`${followingDay}T00:00`);
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    },
  );
  it("пустые поля срока выдают бессрочное разрешение без выбора режима", async () => {
    renderApp();
    const events = await selectPeriod("Вера Лисицына");
    expect(screen.getByTestId("permission-starts-at")).toHaveValue("");
    expect(screen.getByTestId("permission-expires-at")).toHaveValue("");
    expect(screen.getByTestId("permission-add")).toBeEnabled();
    await events.click(screen.getByTestId("permission-add"));
    await pickAccess("Вера Лисицына", "Учёт");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
  });
  it.each([
    ["permission-starts-at", "окончание"],
    ["permission-expires-at", "начало"],
  ])("отклоняет неполный период, когда заполнено поле %s", async (field, missing) => {
    const saved = exportConfig(seedConfig);
    localStorage.setItem(STORAGE_KEY, saved);
    renderApp();
    const events = await selectPeriod("Вера Лисицына");
    fireEvent.change(screen.getByTestId(field), { target: { value: "2040-12-31T00:00" } });
    await events.click(screen.getByTestId("permission-add"));

    expect(screen.getByTestId("permission-message")).toHaveTextContent(
      `Укажите ${missing} периода`,
    );
    expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(seedConfig.permissions.length);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
  });

  it.each(["Вера Лисицына", "Группа «Разработка»"])(
    "показывает выданный %s период, хранит историю и отзывает выбранную запись",
    async (subject) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2027-12-07T12:00:00Z"));
      renderApp();
      const events = await selectPeriod(subject);
      fireEvent.change(screen.getByTestId("permission-starts-at"), {
        target: { value: "2027-12-07T00:00" },
      });
      fireEvent.change(screen.getByTestId("permission-expires-at"), {
        target: { value: "2027-12-08T00:00" },
      });
      await events.click(screen.getByTestId("permission-add"));
      expect(screen.getByTestId("permission-item-p6")).toHaveTextContent("#p6");
      expect(screen.getByTestId("permission-item-p6")).toHaveTextContent(
        "2027-12-07T00:00:00.000Z — 2027-12-08T00:00:00.000Z (конец не включён, UTC)",
      );
      expect(screen.getByTestId("permission-item-p6")).toHaveTextContent("Действует");
      await pickAccess("Вера Лисицына", "Учёт");
      fireEvent.change(screen.getByTestId("evaluation-time"), {
        target: { value: "2027-12-07T00:00" },
      });
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
      fireEvent.change(screen.getByTestId("evaluation-time"), {
        target: { value: "2027-12-08T00:00" },
      });
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
      expect(screen.getByTestId("inactive-access-sources")).toHaveTextContent("#p6");

      vi.setSystemTime(new Date("2027-12-08T00:00:00Z"));
      await events.click(screen.getByRole("button", { name: "Проверить сейчас" }));
      expect(screen.getByTestId("permission-item-p6")).toHaveTextContent("Разрешение истекло");
      fireEvent.change(screen.getByTestId("permission-starts-at"), {
        target: { value: "2027-12-08T00:00" },
      });
      fireEvent.change(screen.getByTestId("permission-expires-at"), {
        target: { value: "2027-12-09T00:00" },
      });
      await events.click(screen.getByTestId("permission-add"));
      expect(screen.getByTestId("permission-item-p6")).toHaveTextContent("Разрешение истекло");
      expect(screen.getByTestId("permission-item-p7")).toHaveTextContent("Действует");
      const href = screen.getByTestId("export-link").getAttribute("href") ?? "";
      const exported = decodeURIComponent(href).split("charset=utf-8,")[1];
      expect(localStorage.getItem(STORAGE_KEY)).toBe(exported);
      expect(JSON.parse(exported).permissions.slice(-2)).toEqual([
        {
          id: "p6",
          subject: {
            type: subject.startsWith("Группа") ? "group" : "user",
            id: subject.startsWith("Группа") ? "development" : "vera",
          },
          serviceId: "ledger",
          validity: {
            kind: "period",
            startsAt: "2027-12-07T00:00:00.000Z",
            endsAt: "2027-12-08T00:00:00.000Z",
          },
        },
        {
          id: "p7",
          subject: {
            type: subject.startsWith("Группа") ? "group" : "user",
            id: subject.startsWith("Группа") ? "development" : "vera",
          },
          serviceId: "ledger",
          validity: {
            kind: "period",
            startsAt: "2027-12-08T00:00:00.000Z",
            endsAt: "2027-12-09T00:00:00.000Z",
          },
        },
      ]);
      await events.click(screen.getByTestId("permission-remove-p6"));
      expect(screen.queryByTestId("permission-item-p6")).not.toBeInTheDocument();
      expect(screen.getByTestId("permission-item-p7")).toHaveTextContent(subject);
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
      expect(screen.queryByTestId("inactive-access-sources")).not.toBeInTheDocument();
      expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}").permissions).toEqual(
        JSON.parse(exported).permissions.filter(({ id }: { id: string }) => id !== "p6"),
      );
    },
  );

  it("показывает все разрешения конфигурации", () => {
    renderApp();

    expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(seedConfig.permissions.length);
    expect(screen.getByTestId("permission-item-p3")).toHaveTextContent("Борис Каримов");
    expect(screen.getByTestId("permission-item-p3")).toHaveTextContent("Репозиторий");
  });

  it.each(["Вера Лисицына", "Группа «Разработка»"])(
    "выдаёт бессрочный доступ: %s",
    async (subject) => {
      renderApp();
      const events = userEvent.setup();
      await events.selectOptions(screen.getByTestId("permission-subject-select"), subject);
      await events.selectOptions(screen.getByTestId("permission-service-select"), "Учёт");
      await events.click(screen.getByTestId("permission-add"));
      await pickAccess("Вера Лисицына", "Учёт");

      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
      expect(screen.getByTestId("permission-item-p6")).toHaveTextContent(subject);
      expect(screen.getByTestId("permission-item-p6")).toHaveTextContent("Бессрочно");
    },
  );

  it("сообщает о повторной выдаче и не создаёт дубль", async () => {
    renderApp();
    const events = userEvent.setup();
    await events.selectOptions(screen.getByTestId("permission-subject-select"), "Анна Белова");
    await events.selectOptions(screen.getByTestId("permission-service-select"), "Учёт");
    await events.click(screen.getByTestId("permission-add"));

    expect(screen.getByTestId("permission-message")).toHaveTextContent("уже выдано");
    expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(seedConfig.permissions.length);
  });

  it("отзыв одного разрешения сохраняет независимый источник доступа", async () => {
    renderApp();
    await userEvent.setup().click(screen.getByTestId("permission-remove-p1"));
    await pickAccess("Анна Белова", "Учёт");

    expect(screen.queryByTestId("permission-item-p1")).not.toBeInTheDocument();
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Группа «Бухгалтерия»");
    expect(screen.getByTestId("access-sources")).not.toHaveTextContent("Прямое разрешение");
  });

  it("изменения переживают перезагрузку страницы", async () => {
    const first = renderApp();
    await userEvent.setup().click(screen.getByTestId("permission-remove-p3"));
    first.unmount();
    renderApp();

    expect(screen.queryByTestId("permission-item-p3")).not.toBeInTheDocument();
    expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(4);
  });
});

describe("импорт конфигурации", () => {
  const imported = {
    ...seedConfig,
    permissions: [seedConfig.permissions[4]],
  };

  it("заменяет конфигурацию целиком и сохраняет её в браузере", async () => {
    renderApp();
    await upload(exportConfig(imported));
    await userEvent.setup().click(await screen.findByTestId("import-confirm"));
    await screen.findByTestId("import-status");

    const items = screen.getAllByTestId(/^permission-item-/);
    expect(items).toHaveLength(1);
    expect(within(items[0]).getByText(/Поддержка/)).toBeInTheDocument();
    expect(localStorage.getItem(STORAGE_KEY)).toBe(exportConfig(imported));
  });

  it("отвергает некорректный файл, показывает причину и не меняет конфигурацию", async () => {
    renderApp();
    const broken = JSON.parse(exportConfig(seedConfig));
    broken.permissions[0].serviceId = "vault";
    await upload(JSON.stringify(broken));

    expect(await screen.findByTestId("import-error")).toHaveTextContent(
      "permissions[0]: нет сервиса «vault»",
    );
    expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(seedConfig.permissions.length);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("после ошибки следующий корректный файл принимается и сообщение об ошибке уходит", async () => {
    renderApp();
    await upload("{oops");
    await screen.findByTestId("import-error");
    await upload(exportConfig(imported));

    await userEvent.setup().click(await screen.findByTestId("import-confirm"));
    await screen.findByTestId("import-status");
    expect(screen.queryByTestId("import-error")).not.toBeInTheDocument();
  });
});

describe("экспорт конфигурации", () => {
  it("выдаёт, проверяет, экспортирует, импортирует и перезапускается без сетевых обращений", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2030-01-01T12:00:00Z"));
    const fetch = vi.fn<typeof globalThis.fetch>();
    const socket = vi.fn<(...args: ConstructorParameters<typeof WebSocket>) => WebSocket>();
    const beacon = vi.fn<typeof navigator.sendBeacon>();
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("WebSocket", socket);
    const xhr = vi.spyOn(XMLHttpRequest.prototype, "open");
    const descriptor = Object.getOwnPropertyDescriptor(navigator, "sendBeacon");
    Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: beacon });
    try {
      const first = renderApp();
      const events = await selectPeriod("Вера Лисицына");
      fireEvent.change(screen.getByTestId("permission-starts-at"), {
        target: { value: "2040-12-31T00:00" },
      });
      fireEvent.change(screen.getByTestId("permission-expires-at"), {
        target: { value: "2041-01-01T00:00" },
      });
      await events.click(screen.getByTestId("permission-add"));
      await pickAccess("Вера Лисицына", "Учёт");
      fireEvent.change(screen.getByTestId("evaluation-time"), {
        target: { value: "2040-12-31T00:00" },
      });
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
      fireEvent.change(screen.getByTestId("permission-revoked-at"), {
        target: { value: "2040-12-31T09:00" },
      });
      await events.click(screen.getByTestId("permission-revoke-p6"));
      expect(screen.getByTestId("permission-message")).toHaveTextContent("Разрешение отозвано");
      await events.click(screen.getByRole("button", { name: "Проверить сейчас" }));
      const href = screen.getByTestId("export-link").getAttribute("href") ?? "";
      expect(href).toMatch(/^data:application\/json;charset=utf-8,/);
      expect(screen.getByTestId("export-link")).toHaveAttribute(
        "download",
        "access-policy-config.json",
      );
      const exported = decodeURIComponent(href).split("charset=utf-8,")[1];
      expect(localStorage.getItem(STORAGE_KEY)).toBe(exported);
      await events.click(screen.getByTestId("permission-remove-p6"));
      await upload(exported);
      await userEvent.setup().click(await screen.findByTestId("import-confirm"));
      await screen.findByTestId("import-status");
      first.unmount();
      renderApp();
      await pickAccess("Вера Лисицына", "Учёт");
      fireEvent.change(screen.getByTestId("evaluation-time"), {
        target: { value: "2040-12-31T00:00" },
      });
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
      expect(screen.getByTestId("permission-item-p6")).toHaveTextContent(
        "2040-12-31T00:00:00.000Z — 2041-01-01T00:00:00.000Z (конец не включён, UTC)",
      );
      fireEvent.change(screen.getByTestId("evaluation-time"), {
        target: { value: "2040-12-31T09:00" },
      });
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
      expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
      expect(screen.queryByTestId("permission-revoke-p6")).not.toBeInTheDocument();
      expect(JSON.parse(exported).permissions.at(-1).revokedAt).toBe("2040-12-31T09:00:00.000Z");
      expect(localStorage.getItem(STORAGE_KEY)).toBe(exported);
      for (const requests of [fetch, xhr, beacon, socket]) expect(requests).not.toHaveBeenCalled();
    } finally {
      xhr.mockRestore();
      if (descriptor) Object.defineProperty(navigator, "sendBeacon", descriptor);
      else Reflect.deleteProperty(navigator, "sendBeacon");
    }
  });
  it("отдаёт текущую конфигурацию для скачивания в формате файла импорта", async () => {
    renderApp();
    await userEvent.setup().click(screen.getByTestId("permission-remove-p5"));

    const href = screen.getByTestId("export-link").getAttribute("href") ?? "";
    const expected = {
      ...seedConfig,
      permissions: seedConfig.permissions.slice(0, 4),
    };
    expect(decodeURIComponent(href)).toBe(
      `data:application/json;charset=utf-8,${exportConfig(expected)}`,
    );
    expect(screen.getByTestId("export-link")).toHaveAttribute(
      "download",
      "access-policy-config.json",
    );
  });
});

describe("досрочный отзыв на экране", () => {
  const period = {
    kind: "period" as const,
    startsAt: "2027-12-07T00:00:00.000Z",
    endsAt: "2027-12-15T00:00:00.000Z",
  };
  it.each(["", "2027-12-10T08:00"])(
    "отклоняет незавершённый ввод вместо подстановки времени проверки %s",
    async (evaluationTime) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2027-12-09T12:00:00Z"));
      const config = {
        ...seedConfig,
        permissions: [{ ...seedConfig.permissions[0], validity: period }],
      };
      const saved = exportConfig(config);
      localStorage.setItem(STORAGE_KEY, saved);
      renderApp();
      fireEvent.change(screen.getByTestId("evaluation-time"), {
        target: { value: evaluationTime },
      });
      const field = screen.getByTestId<HTMLInputElement>("permission-revoked-at");
      fireEvent.change(field, { target: { value: "2027-12-10T09:00" } });
      // jsdom не моделирует незавершённые сегменты native datetime-local.
      // В браузере такой ввод имеет пустой value при badInput=true.
      const badInput = vi.spyOn(field.validity, "badInput", "get").mockReturnValue(true);
      fireEvent.input(field, { target: { value: "" } });
      const events = userEvent.setup();
      await events.click(screen.getByTestId("permission-revoke-p1"));
      expect(screen.getByTestId("permission-message")).toHaveTextContent(
        "Момент отзыва недействителен",
      );
      expect(screen.getByTestId("permission-item-p1")).toBeInTheDocument();
      expect(screen.getByTestId("permission-revoke-p1")).toBeInTheDocument();
      expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
      const exported = decodeURIComponent(
        screen.getByTestId("export-link").getAttribute("href") ?? "",
      ).split("charset=utf-8,")[1];
      expect(JSON.parse(exported)).toEqual({ version: 3, ...config });
      expect(screen.getByTestId("evaluation-time")).toHaveValue(
        evaluationTime || "2027-12-09T12:00",
      );

      badInput.mockRestore();
      fireEvent.change(field, { target: { value: "2027-12-10T09:00" } });
      fireEvent.change(field, { target: { value: "" } });
      await events.click(screen.getByTestId("permission-revoke-p1"));
      expect(screen.getByTestId("permission-message")).toHaveTextContent("Разрешение отозвано");
      expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).permissions[0].revokedAt).toBe(
        evaluationTime ? "2027-12-10T08:00:00.000Z" : "2027-12-09T12:00:00.000Z",
      );
    },
  );
  it("одно общее UTC-поле отзывает разные строки, сохраняя ввод, записи и сообщение", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-12-09T12:00:00Z"));
    localStorage.setItem(
      STORAGE_KEY,
      exportConfig({
        ...seedConfig,
        permissions: [
          seedConfig.permissions[4],
          { ...seedConfig.permissions[0], validity: period },
          { ...seedConfig.permissions[1], validity: period },
          {
            ...seedConfig.permissions[2],
            validity: { ...period, startsAt: "2027-12-10T00:00:00.000Z" },
          },
          {
            ...seedConfig.permissions[3],
            validity: { ...period, endsAt: "2027-12-08T00:00:00.000Z" },
          },
          {
            ...seedConfig.permissions[0],
            id: "already",
            validity: period,
            revokedAt: "2027-12-08T00:00:00.000Z",
          },
        ],
      }),
    );
    renderApp();
    const field = screen.getByTestId("permission-revoked-at");
    expect(screen.getAllByTestId("permission-revoked-at")).toHaveLength(1);
    expect(field).toHaveAttribute("type", "datetime-local");
    expect(screen.getByLabelText("Момент отзыва (UTC)")).toBe(field);
    for (const id of ["p1", "p2", "p3", "p4"])
      expect(screen.getByTestId(`permission-revoke-${id}`)).toBeInTheDocument();
    for (const id of ["p5", "already"])
      expect(screen.queryByTestId(`permission-revoke-${id}`)).not.toBeInTheDocument();
    fireEvent.change(field, { target: { value: "2027-12-10T00:00" } });
    const events = userEvent.setup();
    for (const id of ["p1", "p2"]) {
      await events.click(screen.getByTestId(`permission-revoke-${id}`));
      expect(screen.getByTestId("permission-message")).toHaveTextContent(/^Разрешение отозвано$/);
      expect(screen.getByTestId(`permission-item-${id}`)).toHaveTextContent(
        "2027-12-07T00:00:00.000Z — 2027-12-15T00:00:00.000Z (конец не включён, UTC)",
      );
      expect(screen.getByTestId(`permission-remove-${id}`)).toBeInTheDocument();
      expect(screen.queryByTestId(`permission-revoke-${id}`)).not.toBeInTheDocument();
      expect(field).toHaveValue("2027-12-10T00:00");
    }
    expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(6);
    expect(
      JSON.parse(localStorage.getItem(STORAGE_KEY)!)
        .permissions.slice(1, 3)
        .map((p: { revokedAt: string }) => p.revokedAt),
    ).toEqual(["2027-12-10T00:00:00.000Z", "2027-12-10T00:00:00.000Z"]);
  });
});
