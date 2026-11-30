import {
  Alert,
  Button,
  Container,
  Group,
  List,
  NativeSelect,
  Paper,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { useState } from "react";
import { useSimulator } from "../app";
import type { AccessSource, Config, Simulator } from "../app";
import { AccessExplanation } from "./AccessExplanation";
import { ConfigTransfer } from "./ConfigTransfer";
import { PermissionsPanel } from "./PermissionsPanel";

const describeSource = (source: AccessSource, config: Config): string => {
  if (source.kind === "direct") {
    return "Прямое разрешение";
  }
  const group = config.groups.find((candidate) => candidate.id === source.groupId);
  return `Группа «${group?.name ?? source.groupId}»`;
};

const AccessWorkspace = ({ workspace }: { workspace: NonNullable<Simulator["workspace"]> }) => {
  const {
    config,
    checkAccess,
    grantPermission,
    removePermission,
    revokePermission,
    permissionRows,
    permissionRowsAt,
    evaluationTime,
    selectEvaluationTime,
    checkNow,
    refreshClock,
  } = workspace;
  const [groupId, setGroupId] = useState("");
  const [userId, setUserId] = useState("");
  const [serviceId, setServiceId] = useState("");

  const visibleGroupId = config.groups.some((group) => group.id === groupId) ? groupId : "";
  const employees = visibleGroupId
    ? config.users.filter((user) => user.groupIds.includes(visibleGroupId))
    : config.users;
  const visibleUserId = employees.some((user) => user.id === userId) ? userId : "";

  if (groupId !== visibleGroupId) {
    setGroupId(visibleGroupId);
  }
  if (userId !== visibleUserId) {
    setUserId(visibleUserId);
  }
  const result = visibleUserId && serviceId ? checkAccess(visibleUserId, serviceId) : null;

  return (
    <>
      <NativeSelect
        label="Группа"
        data-testid="group-filter"
        value={visibleGroupId}
        onChange={(event) => {
          setGroupId(event.currentTarget.value);
          refreshClock();
        }}
        data={[
          { value: "", label: "Все группы" },
          ...config.groups.map((group) => ({ value: group.id, label: group.name })),
        ]}
      />
      <NativeSelect
        label="Сотрудник"
        data-testid="user-select"
        value={visibleUserId}
        onChange={(event) => {
          setUserId(event.currentTarget.value);
          refreshClock();
        }}
        data={[
          { value: "", label: "Не выбран" },
          ...employees.map((user) => ({ value: user.id, label: user.name })),
        ]}
      />
      <NativeSelect
        label="Сервис"
        data-testid="service-select"
        value={serviceId}
        onChange={(event) => {
          setServiceId(event.currentTarget.value);
          refreshClock();
        }}
        data={[
          { value: "", label: "Не выбран" },
          ...config.services.map((service) => ({ value: service.id, label: service.name })),
        ]}
      />
      <Group align="flex-end">
        <TextInput
          type="datetime-local"
          label="Время проверки (UTC)"
          data-testid="evaluation-time"
          value={evaluationTime}
          onChange={(event) => selectEvaluationTime(event.currentTarget.value)}
        />
        <Button variant="default" onClick={checkNow}>
          Проверить сейчас
        </Button>
      </Group>
      <Paper withBorder p="md" aria-live="polite">
        <Text data-testid="access-result" fw={600}>
          {result === null
            ? "Выберите сотрудника и сервис"
            : result.granted
              ? "Доступ есть"
              : "Доступа нет"}
        </Text>
        {result?.granted && (
          <List data-testid="access-sources" mt="sm">
            {result.sources.map((source) => (
              <List.Item key={source.permissionId}>{describeSource(source, config)}</List.Item>
            ))}
          </List>
        )}
        {result && result.inactiveSources.length > 0 && (
          <List data-testid="inactive-access-sources" mt="sm">
            {result.inactiveSources.map((source) => (
              <List.Item key={source.permissionId}>
                {describeSource(source, config)} (#{source.permissionId}) —{" "}
                {source.reason === "revoked"
                  ? "Разрешение отозвано"
                  : source.reason === "expired"
                    ? "Разрешение истекло"
                    : "Ещё не действует"}
              </List.Item>
            ))}
          </List>
        )}
      </Paper>
      {result && (
        <AccessExplanation
          result={result}
          employee={config.users.find((user) => user.id === visibleUserId)?.name ?? visibleUserId}
          service={config.services.find((service) => service.id === serviceId)?.name ?? serviceId}
          describeSource={(source) => describeSource(source, config)}
        />
      )}
      <PermissionsPanel
        config={config}
        rows={permissionRows}
        evaluatedAt={permissionRowsAt}
        onGrant={grantPermission}
        onRemove={removePermission}
        onRevoke={revokePermission}
      />
    </>
  );
};

export const App = () => {
  const {
    workspace,
    importJson,
    startupErrors,
    migrationSource,
    confirmMigration,
    cancelMigration,
    importPreview,
    confirmImport,
    cancelImport,
  } = useSimulator();

  return (
    <Container size="sm" py="xl">
      <Stack gap="md">
        <Title order={1}>Симулятор политик доступа</Title>
        {startupErrors.length > 0 && (
          <Alert
            color="red"
            title="Сохранённая конфигурация не открыта"
            data-testid="startup-error"
          >
            <List>
              {startupErrors.map((error) => (
                <List.Item key={error}>{error}</List.Item>
              ))}
            </List>
            <Text size="sm" mt="xs">
              Импортируйте корректный файл для восстановления.
            </Text>
          </Alert>
        )}
        {workspace && <AccessWorkspace workspace={workspace} />}
        <ConfigTransfer
          exportJson={workspace?.exportJson}
          onImport={importJson}
          importPreview={importPreview}
          confirmImport={confirmImport}
          cancelImport={cancelImport}
          migrationSource={migrationSource}
          confirmMigration={confirmMigration}
          cancelMigration={cancelMigration}
        />
      </Stack>
    </Container>
  );
};
