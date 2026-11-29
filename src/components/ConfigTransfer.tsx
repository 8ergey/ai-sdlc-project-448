import { Alert, Button, Group, List, Paper, Stack, Text, Title } from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { formatPermissionValidity } from "../app";
import type { Config, Permission } from "../app";
import type { ImportResult, Simulator } from "../app";

type Props = Pick<
  Simulator,
  | "migrationSource"
  | "confirmMigration"
  | "cancelMigration"
  | "importPreview"
  | "confirmImport"
  | "cancelImport"
> & {
  exportJson?: () => string;
  onImport: (text: string) => ImportResult;
};

const describePermission = (permission: Permission, config: Config | null): string => {
  const subjects = permission.subject.type === "user" ? config?.users : config?.groups;
  const subject = subjects?.find(({ id }) => id === permission.subject.id);
  const service = config?.services.find(({ id }) => id === permission.serviceId);
  if (subject === undefined || service === undefined) {
    throw new Error(`Не найдены субъект или сервис разрешения «${permission.id}»`);
  }
  return `${permission.subject.type === "user" ? "Сотрудник" : "Группа"} ${subject.name}; сервис ${service.name}; ${formatPermissionValidity(permission.validity)}; отзыв: ${permission.revokedAt ?? "не назначен"}`;
};

const summaryLabels = [
  ["users", "Сотрудники"],
  ["groups", "Группы"],
  ["services", "Сервисы"],
  ["memberships", "Членство"],
] as const;

export const ConfigTransfer = ({
  exportJson,
  onImport,
  migrationSource,
  confirmMigration,
  cancelMigration,
  importPreview,
  confirmImport,
  cancelImport,
}: Props) => {
  const [outcome, setOutcome] = useState<ImportResult | null>(null);
  const [reading, setReading] = useState(false);

  const readGeneration = useRef(0);
  useEffect(
    () => () => {
      readGeneration.current += 1;
    },
    [],
  );

  const cancelFile = () => {
    readGeneration.current += 1;
    setReading(false);
    cancelImport();
    setOutcome(null);
  };
  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    const generation = ++readGeneration.current;
    cancelImport();
    setReading(true);
    setOutcome(null);
    try {
      const contents = await file.text();
      if (generation !== readGeneration.current) return;
      setOutcome(onImport(contents));
    } catch {
      if (generation !== readGeneration.current) return;
      setOutcome({ status: "error", errors: ["Не удалось прочитать выбранный файл"] });
    } finally {
      if (generation === readGeneration.current) setReading(false);
    }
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
            aria-label="Импортировать конфигурацию"
            data-testid="import-input"
            onChange={(event) => {
              void handleFile(event.currentTarget.files?.[0]);
              event.currentTarget.value = "";
            }}
          />
        </Group>
        {reading && (
          <Button data-testid="import-cancel" variant="default" onClick={cancelFile}>
            Отменить чтение файла
          </Button>
        )}
        {importPreview && (
          <Alert title="Предпросмотр импорта" data-testid="import-preview">
            <Stack gap="xs">
              {outcome?.status === "preview-updated" && (
                <Text component="output">
                  Конфигурация изменилась. Предпросмотр пересчитан; проверьте его и подтвердите ещё
                  раз.
                </Text>
              )}
              <Text>
                Импорт полностью заменит конфигурацию. Совместимые текущие отзывы сохраняются.
              </Text>
              {importPreview.legacy && <Text>JSON v1: все разрешения станут бессрочными.</Text>}
              <Text size="sm">
                Разрешения: добавлено {importPreview.added.length}, удалено{" "}
                {importPreview.removed.length}, изменено {importPreview.changed.length}.
              </Text>
              {importPreview.added.map((permission) => (
                <Text key={permission.id} data-testid={`import-preview-added-${permission.id}`}>
                  Добавится #{permission.id}: {describePermission(permission, importPreview.config)}
                </Text>
              ))}
              {importPreview.removed.map((permission) => (
                <Text key={permission.id} data-testid={`import-preview-removed-${permission.id}`}>
                  Удалится #{permission.id}:{" "}
                  {describePermission(permission, importPreview.previousConfig)}
                </Text>
              ))}
              {importPreview.changed.map(({ before, after }) => (
                <Text key={after.id} data-testid={`import-preview-changed-${after.id}`}>
                  Изменится #{after.id}: было{" "}
                  {describePermission(before, importPreview.previousConfig)} → станет{" "}
                  {describePermission(after, importPreview.config)}
                </Text>
              ))}
              {importPreview.kept.map(({ before, after }) => (
                <Text key={after.id} data-testid={`import-preview-kept-${after.id}`}>
                  Сохранён отзыв #{after.id}: {describePermission(after, importPreview.config)}. В
                  файле отзыв: {before.revokedAt ?? "не назначен"} → сохранён {after.revokedAt}.
                  Текущий отзыв имеет приоритет.
                </Text>
              ))}
              {importPreview.empty && (
                <Text data-testid="import-preview-empty">Различий разрешений нет.</Text>
              )}
              {summaryLabels.map(([key, label]) => {
                const counts = importPreview.summary[key];
                return (
                  <Text size="sm" key={key}>
                    {label}: +{counts.added} / −{counts.removed} / изменено {counts.changed}
                  </Text>
                );
              })}
              <Group>
                <Button
                  data-testid="import-confirm"
                  disabled={reading}
                  onClick={() => setOutcome(confirmImport())}
                >
                  Подтвердить импорт
                </Button>
                <Button data-testid="import-cancel" variant="default" onClick={cancelFile}>
                  Отмена
                </Button>
              </Group>
            </Stack>
          </Alert>
        )}
        {migrationSource && (
          <Alert
            color="blue"
            title="Преобразовать конфигурацию JSON v1?"
            data-testid="migration-confirmation"
          >
            <Stack gap="xs">
              <Text size="sm">
                В браузере сохранён снимок JSON v1. После преобразования все разрешения станут
                бессрочными. Экспорт будет в формате JSON v3.
              </Text>
              <Group>
                <Button
                  size="compact-sm"
                  disabled={reading}
                  onClick={() => {
                    setOutcome(confirmMigration());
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
        {outcome?.status === "applied" && importPreview === null && (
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
