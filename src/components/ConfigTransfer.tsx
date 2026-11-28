import { Alert, Button, Group, List, Paper, Stack, Text, Title } from "@mantine/core";
import { useState } from "react";
import type { ImportResult, Simulator } from "../app";

type Props = Pick<Simulator, "migrationSource" | "confirmMigration" | "cancelMigration"> & {
  exportJson?: () => string;
  onImport: (text: string) => ImportResult;
};

export const ConfigTransfer = ({
  exportJson,
  onImport,
  migrationSource,
  confirmMigration,
  cancelMigration,
}: Props) => {
  const [outcome, setOutcome] = useState<ImportResult | null>(null);
  const [reading, setReading] = useState(false);

  const handleFile = async (file: File | undefined) => {
    if (!file) {
      return;
    }
    setReading(true);
    setOutcome(null);
    let contents: string;
    try {
      contents = await file.text();
    } catch {
      if (migrationSource === "file") {
        cancelMigration();
      }
      setOutcome({ status: "error", errors: ["Не удалось прочитать выбранный файл"] });
      return;
    } finally {
      setReading(false);
    }
    setOutcome(onImport(contents));
  };

  return (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <Title order={2} size="h3">
          Конфигурация
        </Title>
        <Group>
          {exportJson && (
            <Button
              component="a"
              variant="default"
              data-testid="export-link"
              download="access-policy-config.json"
              href={`data:application/json;charset=utf-8,${encodeURIComponent(exportJson())}`}
            >
              Экспортировать
            </Button>
          )}
          <input
            type="file"
            accept=".json,application/json"
            disabled={reading}
            aria-label="Импортировать конфигурацию"
            data-testid="import-input"
            onChange={(event) => {
              void handleFile(event.currentTarget.files?.[0]);
              event.currentTarget.value = "";
            }}
          />
        </Group>
        {migrationSource && (
          <Alert
            color="blue"
            title="Преобразовать конфигурацию JSON v1?"
            data-testid="migration-confirmation"
          >
            <Stack gap="xs">
              <Text size="sm">
                {migrationSource === "storage"
                  ? "В браузере сохранён снимок JSON v1."
                  : "В выбранном файле используется JSON v1."}{" "}
                После преобразования все разрешения станут бессрочными. Экспорт будет в формате JSON
                v2.
              </Text>
              <Group>
                <Button
                  size="compact-sm"
                  disabled={reading}
                  onClick={() => {
                    confirmMigration();
                    setOutcome({ status: "applied" });
                  }}
                >
                  Преобразовать
                </Button>
                <Button
                  size="compact-sm"
                  variant="default"
                  disabled={reading}
                  onClick={() => {
                    cancelMigration();
                    setOutcome(null);
                  }}
                >
                  Отмена
                </Button>
              </Group>
            </Stack>
          </Alert>
        )}
        {outcome?.status === "applied" && (
          <Text component="output" data-testid="import-status">
            Конфигурация заменена
          </Text>
        )}
        {outcome?.status === "error" && (
          <Alert
            color="red"
            title="Файл не принят, конфигурация осталась прежней"
            data-testid="import-error"
          >
            <List>
              {outcome.errors.map((error) => (
                <List.Item key={error}>{error}</List.Item>
              ))}
            </List>
          </Alert>
        )}
      </Stack>
    </Paper>
  );
};
