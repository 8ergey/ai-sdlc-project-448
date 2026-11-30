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

describe("объяснение доступа", () => {
  const validity = {
    kind: "period" as const,
    startsAt: "2026-03-01T00:00:00.000Z",
    endsAt: "2026-03-11T00:00:00.000Z",
  };
  const setMoment = (value: string) =>
    fireEvent.change(screen.getByTestId("evaluation-time"), { target: { value } });
  it("после подтверждения корректного v1 объясняет прямое и групповое как бессрочные в прошлом и будущем", async () => {
    renderApp();
    await upload(
      JSON.stringify({
        version: 1,
        ...seedConfig,
        permissions: seedConfig.permissions
          .slice(0, 2)
          .map(({ id, subject, serviceId }) => ({ id, subject, serviceId })),
      }),
    );
    const confirmation = await screen.findByTestId("import-preview");
    expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(5);
    await userEvent.setup().click(within(confirmation).getByTestId("import-confirm"));
    expect(await screen.findByTestId("import-status")).toHaveTextContent(/^Конфигурация заменена$/);
    await pick("Анна Белова", "Учёт");
    for (const moment of ["1900-01-01T00:00", "2099-12-31T23:59"]) {
      setMoment(moment);
      const explanation = within(screen.getByTestId("access-explanation"));
      expect(explanation.getAllByTestId(/^explanation-item-/)).toHaveLength(2);
      for (const id of ["p1", "p2"]) {
        const row = explanation.getByTestId(`explanation-item-${id}`);
        expect(row).toHaveAttribute("data-status", "active");
        expect(row).toHaveTextContent("действует");
        expect(row).toHaveTextContent("Бессрочно");
      }
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
      expect(within(screen.getByTestId("access-sources")).getAllByRole("listitem")).toHaveLength(2);
      expect(screen.queryByTestId("inactive-access-sources")).not.toBeInTheDocument();
    }
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).version).toBe(3);
  });

  it("объясняет разрешения всех групп при фильтре одной группы и сохраняет порядок во времени", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      exportConfig({
        ...seedConfig,
        users: seedConfig.users.map((user) =>
          user.id === "anna" ? { ...user, groupIds: ["accounting", "development"] } : user,
        ),
        permissions: [
          { ...seedConfig.permissions[1], id: "g1" },
          {
            ...seedConfig.permissions[0],
            id: "d1",
            validity,
            revokedAt: "2026-03-05T09:00:00.000Z",
          },
          { ...seedConfig.permissions[1], id: "g2", subject: { type: "group", id: "development" } },
          { ...seedConfig.permissions[0], id: "d2" },
        ],
      }),
    );
    renderApp();
    await userEvent
      .setup()
      .selectOptions(screen.getByRole("combobox", { name: "Группа" }), "accounting");
    await pick("Анна Белова", "Учёт");
    for (const moment of ["2026-03-04T12:00", "2026-03-06T12:00", "2026-03-04T12:00"]) {
      setMoment(moment);
      const explanation = within(screen.getByTestId("access-explanation"));
      expect(
        explanation
          .getAllByTestId(/^explanation-item-/)
          .map((row) => row.getAttribute("data-testid")),
      ).toEqual([
        "explanation-item-d1",
        "explanation-item-d2",
        "explanation-item-g1",
        "explanation-item-g2",
      ]);
      expect(explanation.getByTestId("explanation-item-g2")).toHaveTextContent(
        "Группа «Разработка» — действует",
      );
      expect(screen.getByTestId("access-sources")).toHaveTextContent("Группа «Разработка»");
      expect(screen.getByTestId("access-sources")).toHaveTextContent("Группа «Бухгалтерия»");
      expect(screen.queryAllByTestId("inactive-access-sources")).toHaveLength(
        moment.startsWith("2026-03-06") ? 1 : 0,
      );
      expect(screen.queryByTestId("inactive-access-sources")?.textContent ?? "").toBe(
        moment.startsWith("2026-03-06") ? "Прямое разрешение (#d1) — Разрешение отозвано" : "",
      );
    }
  });

  it.each(["direct", "group"] as const)(
    "сохраняет независимый источник после отзыва %s, меняет состояния и возвращается в прошлое",
    async (kind) => {
      const target = kind === "direct" ? seedConfig.permissions[0] : seedConfig.permissions[1];
      const independent = kind === "direct" ? seedConfig.permissions[1] : seedConfig.permissions[0];
      localStorage.setItem(
        STORAGE_KEY,
        exportConfig({
          ...seedConfig,
          permissions: [
            { ...target, validity, revokedAt: "2026-03-05T09:00:00.000Z" },
            { ...independent, validity },
          ],
        }),
      );
      renderApp();
      await pick("Анна Белова", "Учёт");
      for (const [moment, status, count] of [
        ["2026-02-28T23:59", "pending", 0],
        ["2026-03-01T00:00", "active", 2],
        ["2026-03-05T08:59", "active", 2],
        ["2026-03-05T09:00", "revoked", 1],
        ["2026-03-11T00:00", "revoked", 0],
        ["2026-03-05T08:59", "active", 2],
      ] as const) {
        setMoment(moment);
        const explanation = within(screen.getByTestId("access-explanation"));
        const rows = explanation.getAllByTestId(/^explanation-item-/);
        const active = rows.filter((row) => row.getAttribute("data-status") === "active");
        expect(active).toHaveLength(count);
        expect(explanation.getByTestId(`explanation-item-${target.id}`)).toHaveAttribute(
          "data-status",
          status,
        );
        const sources = screen.queryByTestId("access-sources");
        expect(screen.getByTestId("access-result")).toHaveTextContent(
          count > 0 ? "Доступ есть" : "Доступа нет",
        );
        expect(screen.queryAllByTestId("access-sources")).toHaveLength(count > 0 ? 1 : 0);
        const items = sources === null ? [] : within(sources).getAllByRole("listitem");
        expect(items).toHaveLength(active.length);
        expect(items.map((item) => item.textContent)).toEqual(
          count === 0
            ? []
            : count === 2
              ? ["Прямое разрешение", "Группа «Бухгалтерия»"]
              : [kind === "direct" ? "Группа «Бухгалтерия»" : "Прямое разрешение"],
        );
        const summary = explanation.getByTestId("explanation-summary");
        expect(summary.textContent?.includes(`#${independent.id}`)).toBe(count > 0);
        expect(summary.textContent?.includes(`#${target.id}`)).toBe(count === 2);
      }
    },
  );

  it("различает пустую пару и связанные разрешения без действующих", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      exportConfig({
        ...seedConfig,
        permissions: [
          { ...seedConfig.permissions[0], validity, revokedAt: "2026-03-05T09:00:00.000Z" },
          {
            ...seedConfig.permissions[0],
            id: "expired",
            validity: {
              ...validity,
              startsAt: "2026-01-01T00:00:00.000Z",
              endsAt: "2026-02-01T00:00:00.000Z",
            },
          },
          {
            ...seedConfig.permissions[1],
            id: "pending",
            validity: {
              ...validity,
              startsAt: "2026-04-01T00:00:00.000Z",
              endsAt: "2026-04-02T00:00:00.000Z",
            },
          },
        ],
      }),
    );
    renderApp();
    await pick("Вера Лисицына", "Учёт");
    let explanation = screen.getByTestId("access-explanation");
    expect(explanation).toHaveTextContent("Разрешений для этой пары нет");
    expect(within(explanation).queryAllByTestId(/^explanation-item-/)).toHaveLength(0);
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
    expect(screen.queryByTestId("inactive-access-sources")).not.toBeInTheDocument();
    await pick("Анна Белова", "Учёт");
    setMoment("2026-03-06T12:00");
    explanation = screen.getByTestId("access-explanation");
    expect(explanation).toHaveTextContent(
      "На выбранный момент ни одно связанное разрешение не действует",
    );
    expect(explanation).not.toHaveTextContent("Разрешений для этой пары нет");
    expect(
      within(explanation)
        .getAllByTestId(/^explanation-item-/)
        .map((row) => row.getAttribute("data-status")),
    ).toEqual(["revoked", "expired", "pending"]);
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
    expect(
      within(screen.getByTestId("inactive-access-sources")).getAllByRole("listitem"),
    ).toHaveLength(3);
    expect(explanation).not.toContainElement(screen.getByTestId("inactive-access-sources"));
  });

  it("показывает контекст, действующие ID и различает время разбора и текущей панели", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-20T12:34:56.789Z"));
    localStorage.setItem(
      STORAGE_KEY,
      exportConfig({
        ...seedConfig,
        permissions: [{ ...seedConfig.permissions[0], validity }, seedConfig.permissions[1]],
      }),
    );
    renderApp();
    await pick("Анна Белова", "Учёт");
    setMoment("2026-03-05T08:59");
    const explanation = screen.getByTestId("access-explanation");
    expect(explanation).toHaveTextContent("Сотрудник: Анна Белова");
    expect(explanation).toHaveTextContent("Сервис: Учёт");
    expect(explanation).toHaveTextContent("Момент расчёта: 2026-03-05T08:59:00.000Z (UTC)");
    expect(explanation).toHaveTextContent(
      "Основа расчёта: сохранённые разрешения и текущий состав групп",
    );
    expect(within(explanation).getByTestId("explanation-summary")).toHaveTextContent(
      "Доступ дают: #p1 — Прямое разрешение (Анна Белова); #p2 — Группа «Бухгалтерия»",
    );
    expect(within(explanation).getByTestId("explanation-item-p1")).toHaveAttribute(
      "data-status",
      "active",
    );
    expect(screen.getByTestId("permission-item-p1")).toHaveTextContent("Разрешение истекло");
    expect(screen.getByTestId("permission-status-time")).toHaveTextContent(
      "Состояния разрешений на 2026-03-20T12:34:56.789Z (UTC)",
    );
  });

  it("объясняет отзыв с начала только с границы и показывает исходный конец без отзыва", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      exportConfig({
        ...seedConfig,
        permissions: [
          { ...seedConfig.permissions[0], validity, revokedAt: validity.startsAt },
          { ...seedConfig.permissions[1], validity },
        ],
      }),
    );
    renderApp();
    await pick("Анна Белова", "Учёт");
    const explanation = within(screen.getByTestId("access-explanation"));
    const direct = explanation.getByTestId("explanation-item-p1");
    const group = explanation.getByTestId("explanation-item-p2");
    setMoment("2026-02-28T23:59");
    expect(direct).toHaveAttribute("data-status", "pending");
    expect(direct).toHaveTextContent("Назначен отзыв: 2026-03-01T00:00:00.000Z (UTC)");
    expect(direct).not.toHaveTextContent("разрешение не давало доступа");
    for (const moment of ["2026-03-01T00:00", "2026-03-11T00:00"]) {
      setMoment(moment);
      expect(direct).toHaveAttribute("data-status", "revoked");
      expect(direct).toHaveTextContent("Отозвано с начала периода; разрешение не давало доступа");
    }
    expect(group).toHaveAttribute("data-status", "expired");
    expect(group).toHaveTextContent(
      "На период 2026-03-01T00:00:00.000Z — 2026-03-11T00:00:00.000Z (конец не включён, UTC)",
    );
    expect(group).toHaveTextContent(
      "Прекратилось с 2026-03-11T00:00:00.000Z (UTC) — окончание срока",
    );
  });

  it("сохраняет исходный срок и точный импортированный отзыв до, на и после границы", async () => {
    renderApp();
    await upload(
      exportConfig({
        ...seedConfig,
        permissions: [
          { ...seedConfig.permissions[0], validity, revokedAt: "2026-03-05T09:00:12.345Z" },
        ],
      }),
    );
    await userEvent.setup().click(await screen.findByTestId("import-confirm"));
    await screen.findByText("Конфигурация заменена");
    await pick("Анна Белова", "Учёт");
    const row = within(screen.getByTestId("access-explanation")).getByTestId("explanation-item-p1");
    setMoment("2026-03-05T09:00");
    expect(row).toHaveAttribute("data-status", "active");
    expect(row).toHaveTextContent("#p1");
    expect(row).toHaveTextContent(
      "На период 2026-03-01T00:00:00.000Z — 2026-03-11T00:00:00.000Z (конец не включён, UTC)",
    );
    expect(row).toHaveTextContent("Прекратится с 2026-03-05T09:00:12.345Z (UTC) — отзыв");
    expect(row).toHaveTextContent("Назначен отзыв: 2026-03-05T09:00:12.345Z (UTC)");
    expect(row).not.toHaveTextContent("отозвано");
    for (const moment of ["2026-03-05T09:01", "2026-03-12T00:00"]) {
      setMoment(moment);
      expect(row).toHaveAttribute("data-status", "revoked");
      expect(row).toHaveTextContent("отозвано");
      expect(row).toHaveTextContent(
        "На период 2026-03-01T00:00:00.000Z — 2026-03-11T00:00:00.000Z (конец не включён, UTC)",
      );
      expect(row).toHaveTextContent("Прекратилось с 2026-03-05T09:00:12.345Z (UTC) — отзыв");
      expect(row).not.toHaveTextContent("Назначен отзыв");
    }
  });

  it("показывает все четыре состояния обоих видов в стабильном порядке без посторонних записей", async () => {
    const states = [
      { id: "active", validity: { kind: "permanent" as const } },
      {
        id: "pending",
        validity: {
          kind: "period" as const,
          startsAt: "2026-04-01T00:00:00.000Z",
          endsAt: "2026-04-02T00:00:00.000Z",
        },
      },
      {
        id: "expired",
        validity: {
          kind: "period" as const,
          startsAt: "2026-01-01T00:00:00.000Z",
          endsAt: "2026-02-01T00:00:00.000Z",
        },
      },
      { id: "revoked", validity, revokedAt: "2026-03-05T09:00:00.000Z" },
    ];
    localStorage.setItem(
      STORAGE_KEY,
      exportConfig({
        ...seedConfig,
        permissions: [
          ...states.map((state) => ({
            ...seedConfig.permissions[1],
            ...state,
            id: `g-${state.id}`,
          })),
          ...states.map((state) => ({
            ...seedConfig.permissions[0],
            ...state,
            id: `d-${state.id}`,
          })),
          {
            ...seedConfig.permissions[0],
            id: "other-user",
            subject: { type: "user", id: "boris" },
          },
          {
            ...seedConfig.permissions[1],
            id: "other-group",
            subject: { type: "group", id: "development" },
          },
          { ...seedConfig.permissions[0], id: "other-service", serviceId: "mail" },
        ],
      }),
    );
    renderApp();
    await pick("Анна Белова", "Учёт");
    setMoment("2026-03-06T10:00");
    const explanation = within(screen.getByTestId("access-explanation"));
    expect(
      explanation
        .getAllByTestId(/^explanation-item-/)
        .map((row) => row.getAttribute("data-testid")),
    ).toEqual([
      "explanation-item-d-active",
      "explanation-item-d-pending",
      "explanation-item-d-expired",
      "explanation-item-d-revoked",
      "explanation-item-g-active",
      "explanation-item-g-pending",
      "explanation-item-g-expired",
      "explanation-item-g-revoked",
    ]);
    for (const [status, label] of [
      ["active", "действует"],
      ["pending", "ещё не началось"],
      ["expired", "истекло"],
      ["revoked", "отозвано"],
    ]) {
      for (const [kind, source] of [
        ["d", "Прямое разрешение"],
        ["g", "Группа «Бухгалтерия»"],
      ]) {
        const row = explanation.getByTestId(`explanation-item-${kind}-${status}`);
        expect(row).toHaveAttribute("data-status", status);
        expect(row).toHaveTextContent(`${source} — ${label}`);
      }
    }
    expect(
      within(screen.getByTestId("inactive-access-sources"))
        .getAllByRole("listitem")
        .filter((row) => row.textContent?.includes("Ещё не действует")),
    ).toHaveLength(2);
  });

  it("показывает отдельный разбор только полной пары и убирает его при сбросе", async () => {
    renderApp();
    const events = userEvent.setup();
    expect(screen.queryByTestId("access-explanation")).not.toBeInTheDocument();
    await events.selectOptions(screen.getByTestId("user-select"), "anna");
    expect(screen.queryByTestId("access-explanation")).not.toBeInTheDocument();
    await events.selectOptions(screen.getByTestId("service-select"), "ledger");
    const explanation = screen.getByTestId("access-explanation");
    expect(
      within(explanation)
        .getAllByTestId(/^explanation-item-/)
        .map((row) => row.getAttribute("data-testid")),
    ).toEqual(["explanation-item-p1", "explanation-item-p2"]);
    expect(within(explanation).getByTestId("explanation-item-p1")).toHaveAttribute(
      "data-status",
      "active",
    );
    expect(within(explanation).getByTestId("explanation-item-p1")).toHaveTextContent(
      "Прямое разрешение — действует",
    );
    expect(within(explanation).getByTestId("explanation-item-p2")).toHaveTextContent(
      "Группа «Бухгалтерия» — действует",
    );
    expect(explanation).not.toContainElement(screen.getByTestId("access-sources"));
    expect(screen.getByTestId("access-sources")).not.toContainElement(explanation);
    await events.selectOptions(screen.getByTestId("service-select"), "");
    expect(screen.queryByTestId("access-explanation")).not.toBeInTheDocument();
    await events.selectOptions(screen.getByTestId("service-select"), "ledger");
    await events.selectOptions(screen.getByTestId("user-select"), "");
    expect(screen.queryByTestId("access-explanation")).not.toBeInTheDocument();
    await events.selectOptions(screen.getByTestId("user-select"), "anna");
    await events.selectOptions(screen.getByRole("combobox", { name: "Группа" }), "development");
    expect(screen.queryByTestId("access-explanation")).not.toBeInTheDocument();
  });
});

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
    const confirm = await screen.findByTestId("import-preview");
    expect(confirm).toHaveTextContent("бессрочными");
    expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
    await events.click(within(confirm).getByTestId("import-cancel"));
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
    await userEvent.setup().click(await screen.findByTestId("import-confirm"));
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
    await userEvent.setup().click(await screen.findByTestId("import-confirm"));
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
    expect(screen.getByTestId("evaluation-time")).toHaveValue("2027-12-06T23:59");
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
    const group = screen.getByTestId("group-filter");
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
    const group = screen.getByTestId("group-filter");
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

    await userEvent.setup().selectOptions(screen.getByTestId("group-filter"), "Кадры");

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
    const group = screen.getByTestId("group-filter");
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
    const group = screen.getByTestId("group-filter");
    const employee = screen.getByRole("combobox", { name: "Сотрудник" });
    await events.selectOptions(group, "Разработка");
    await pick("Вера Лисицына", "Репозиторий");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Группа «Разработка»");
    expect(screen.getByTestId("access-explanation")).toHaveTextContent("Вера Лисицына");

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
    await userEvent.setup().click(await screen.findByTestId("import-confirm"));
    await screen.findByText("Конфигурация заменена");

    expect(group).toHaveDisplayValue("Все группы");
    expect(employeeOptions()).toEqual(["Не выбран", "Мария Орлова", "Глеб Смирнов"]);
    expect(employee).toHaveDisplayValue("Не выбран");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Выберите сотрудника и сервис");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
    expect(screen.queryByTestId("access-explanation")).not.toBeInTheDocument();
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
  expect(screen.getByTestId("access-explanation")).toHaveTextContent(
    "Момент расчёта: 2027-12-10T09:00:00.000Z (UTC)",
  );
  expect(screen.getByTestId("permission-status-time")).toHaveTextContent(
    "2027-12-14T00:00:00.000Z (UTC)",
  );
  vi.setSystemTime(new Date("2027-12-15T12:34:56.789Z"));
  await userEvent.setup().click(screen.getByRole("button", { name: "Проверить сейчас" }));
  expect(input).toHaveValue("2027-12-15T12:34");
  expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
  expect(screen.getByTestId("access-explanation")).toHaveTextContent(
    "Момент расчёта: 2027-12-15T12:34:56.789Z (UTC)",
  );
  expect(
    within(screen.getByTestId("access-explanation")).getByTestId("explanation-item-p2"),
  ).toHaveAttribute("data-status", "expired");
  expect(screen.getByTestId("permission-status-time")).toHaveTextContent(
    "2027-12-15T12:34:56.789Z (UTC)",
  );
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
    expect(row).toHaveTextContent(
      "2027-12-07T00:00:00.000Z — 2027-12-14T00:00:00.000Z (конец не включён, UTC)",
    );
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
  expect(
    within(screen.getByTestId("access-explanation")).getByTestId("explanation-item-p1"),
  ).toHaveAttribute("data-status", "revoked");
  await userEvent.setup().click(screen.getByTestId("permission-remove-p1"));
  expect(screen.queryByTestId("permission-item-p1")).not.toBeInTheDocument();
  expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
  expect(screen.queryByTestId("inactive-access-sources")).not.toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).permissions).toEqual([groupBefore]);
  fireEvent.change(screen.getByTestId("evaluation-time"), {
    target: { value: "2027-12-08T00:00" },
  });
  const explanation = within(screen.getByTestId("access-explanation"));
  expect(explanation.queryByTestId("explanation-item-p1")).not.toBeInTheDocument();
  expect(explanation.getAllByTestId(/^explanation-item-/)).toHaveLength(1);
  expect(explanation.getByTestId("explanation-item-p2")).toHaveAttribute("data-status", "active");
});
it("импорт v1 требует единое подтверждение и создаёт бессрочные строки без кнопок отзыва", async () => {
  renderApp();
  const file = JSON.stringify({
    version: 1,
    ...seedConfig,
    permissions: seedConfig.permissions
      .slice(0, 2)
      .map((p) => ({ ...p, revokedAt: "2027-12-10T09:00:00.000Z" })),
  });
  await upload(file);
  const confirm = await screen.findByTestId("import-preview");
  expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(5);
  await userEvent.setup().click(within(confirm).getByTestId("import-confirm"));
  expect(await screen.findByTestId("import-status")).toHaveTextContent(/^Конфигурация заменена$/);
  expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(2);
  expect(screen.queryAllByTestId(/^permission-revoke-/)).toHaveLength(0);
  for (const id of ["p1", "p2"])
    expect(screen.getByTestId(`permission-item-${id}`)).toHaveTextContent("Бессрочно");
  expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).version).toBe(3);
});
