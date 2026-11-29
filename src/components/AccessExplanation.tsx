import { List, Paper, Stack, Text, Title } from "@mantine/core";
import type { AccessResult, AccessSource, PermissionStatus } from "../app";
import { formatPermissionValidity, formatUtcTimestamp } from "../app";

type Props = {
  result: AccessResult;
  employee: string;
  service: string;
  describeSource: (source: AccessSource) => string;
};

const statusDisplay: Record<PermissionStatus, { attribute: string; label: string }> = {
  active: { attribute: "active", label: "действует" },
  upcoming: { attribute: "pending", label: "ещё не началось" },
  expired: { attribute: "expired", label: "истекло" },
  revoked: { attribute: "revoked", label: "отозвано" },
};

export const AccessExplanation = ({ result, employee, service, describeSource }: Props) => (
  <Paper withBorder p="md" data-testid="access-explanation">
    <Stack gap="sm">
      <Title order={2} size="h3">
        Объяснение доступа
      </Title>
      <div>
        <Text>Сотрудник: {employee}</Text>
        <Text>Сервис: {service}</Text>
        <Text>Момент расчёта: {formatUtcTimestamp(result.evaluatedAt)}</Text>
        <Text size="sm" c="dimmed">
          Основа расчёта: сохранённые разрешения и текущий состав групп
        </Text>
      </div>
      {result.granted ? (
        <Text fw={600} data-testid="explanation-summary">
          Доступ дают:{" "}
          {result.sources
            .map(
              (source) =>
                `#${source.permissionId} — ${describeSource(source)}${source.kind === "direct" ? ` (${employee})` : ""}`,
            )
            .join("; ")}
        </Text>
      ) : (
        <Text data-testid="explanation-summary">
          {result.explanation.length === 0
            ? "Разрешений для этой пары нет"
            : "На выбранный момент ни одно связанное разрешение не действует"}
        </Text>
      )}
      {result.explanation.length > 0 && (
        <List spacing="sm">
          {result.explanation.map((item) => (
            <List.Item
              key={item.permissionId}
              data-testid={`explanation-item-${item.permissionId}`}
              data-status={statusDisplay[item.status].attribute}
            >
              <Text>
                {describeSource(item)} — {statusDisplay[item.status].label}
              </Text>
              <Text size="sm">
                #{item.permissionId} · {formatPermissionValidity(item.validity)}
              </Text>
              {item.validity.kind === "period" && (
                <Text size="sm">
                  {item.status === "active" || item.status === "upcoming"
                    ? "Прекратится с"
                    : "Прекратилось с"}{" "}
                  {formatUtcTimestamp(item.revokedAt ?? item.validity.endsAt)} —{" "}
                  {item.revokedAt === undefined ? "окончание срока" : "отзыв"}
                </Text>
              )}
              {item.revokedAt !== undefined &&
                (item.status === "active" || item.status === "upcoming") && (
                  <Text size="sm">Назначен отзыв: {formatUtcTimestamp(item.revokedAt)}</Text>
                )}
              {item.status === "revoked" &&
                item.validity.kind === "period" &&
                item.revokedAt === item.validity.startsAt && (
                  <Text size="sm">Отозвано с начала периода; разрешение не давало доступа</Text>
                )}
            </List.Item>
          ))}
        </List>
      )}
    </Stack>
  </Paper>
);
