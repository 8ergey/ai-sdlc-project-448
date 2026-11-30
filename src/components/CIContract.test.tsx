import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { STORAGE_KEY } from "../app/storage";

const open = () =>
  render(
    <MantineProvider>
      <App />
    </MantineProvider>,
  );
const choosePermission = async (subject = "Вера Лисицына") => {
  const events = userEvent.setup();
  await events.selectOptions(screen.getByTestId("permission-subject-select"), subject);
  await events.selectOptions(screen.getByTestId("permission-service-select"), "ledger");
  return events;
};
const evaluate = async (time: string) => {
  const events = userEvent.setup();
  await events.selectOptions(screen.getByTestId("user-select"), "vera");
  await events.selectOptions(screen.getByTestId("service-select"), "ledger");
  fireEvent.change(screen.getByTestId("evaluation-time"), { target: { value: time } });
};
afterEach(() => vi.useRealTimers());

it("показывает текущую минуту и выдаёт точный интервал без выбора режима", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-12-07T12:34:56.789Z"));
  open();
  expect(screen.getByTestId("evaluation-time")).toHaveValue("2027-12-07T12:34");
  const events = await choosePermission();
  fireEvent.change(screen.getByTestId("permission-starts-at"), {
    target: { value: "2027-12-08T09:15" },
  });
  fireEvent.change(screen.getByTestId("permission-expires-at"), {
    target: { value: "2027-12-08T10:45" },
  });
  await events.click(screen.getByTestId("permission-add"));
  expect(screen.getByTestId("permission-message")).toHaveTextContent("Разрешение выдано");
  expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).permissions.at(-1).validity).toEqual({
    kind: "period",
    startsAt: "2027-12-08T09:15:00.000Z",
    endsAt: "2027-12-08T10:45:00.000Z",
  });
  for (const [time, result] of [
    ["2027-12-08T09:14", "Доступа нет"],
    ["2027-12-08T09:15", "Доступ есть"],
    ["2027-12-08T10:44", "Доступ есть"],
    ["2027-12-08T10:45", "Доступа нет"],
  ]) {
    await evaluate(time);
    expect(screen.getByTestId("access-result")).toHaveTextContent(result);
  }
});

it("выдаёт постоянное разрешение с пустыми границами и временное рядом с ним", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-12-07T12:00:00Z"));
  open();
  const events = await choosePermission();
  expect(screen.getByTestId("permission-starts-at")).toHaveValue("");
  expect(screen.getByTestId("permission-expires-at")).toHaveValue("");
  await events.click(screen.getByTestId("permission-add"));
  expect(screen.getByTestId("permission-message")).toHaveTextContent("Разрешение выдано");
  fireEvent.change(screen.getByTestId("permission-starts-at"), {
    target: { value: "2027-12-08T09:15" },
  });
  fireEvent.change(screen.getByTestId("permission-expires-at"), {
    target: { value: "2027-12-08T10:45" },
  });
  await events.click(screen.getByTestId("permission-add"));
  expect(screen.getByTestId("permission-message")).toHaveTextContent("Разрешение выдано");
  expect(screen.getByTestId("permission-item-p6")).toHaveTextContent("Бессрочно");
  expect(screen.getByTestId("permission-item-p7")).toBeInTheDocument();
  await evaluate("2027-12-08T11:00");
  expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
});

it.each(["permission-starts-at", "permission-expires-at"])(
  "отклоняет незавершённое поле %s без выдачи бессрочного доступа",
  async (id) => {
    open();
    const events = await choosePermission();
    const before = localStorage.getItem(STORAGE_KEY);
    const field = screen.getByTestId<HTMLInputElement>(id);
    // jsdom не моделирует незавершённые native-сегменты datetime-local.
    const invalid = vi.spyOn(field.validity, "badInput", "get").mockReturnValue(true);
    try {
      await events.click(screen.getByTestId("permission-add"));
      expect(screen.getByTestId("permission-message")).toHaveTextContent("Недействительный момент");
      expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(5);
      expect(localStorage.getItem(STORAGE_KEY)).toBe(before);
      await evaluate("2026-03-15T12:00");
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    } finally {
      invalid.mockRestore();
    }
  },
);
