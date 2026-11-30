import { Button, Group, NativeSelect, Paper, Stack, Text, TextInput, Title } from "@mantine/core";
import { useRef, useState } from "react";
import { formatPermissionValidity, formatUtcTimestamp } from "../app";
import type {
  Config,
  GrantResult,
  Permission,
  PermissionRow,
  PermissionRequest,
  PermissionStatus,
  Subject,
} from "../app";

type Props = {
  config: Config;
  rows: PermissionRow[];
  evaluatedAt: string;
  onGrant: (subject: Subject, serviceId: string, request: PermissionRequest) => GrantResult;
  onRemove: (permissionId: string) => void;
  onRevoke: (permissionId: string, input: string) => GrantResult;
};

const subjectName = (subject: Subject, config: Config): string => {
  if (subject.type === "user") {
    return config.users.find(({ id }) => id === subject.id)?.name ?? subject.id;
  }
  const name = config.groups.find(({ id }) => id === subject.id)?.name ?? subject.id;
  return `Группа «${name}»`;
};

const describePermission = (permission: Permission, config: Config): string => {
  const service = config.services.find(({ id }) => id === permission.serviceId);
  return `${subjectName(permission.subject, config)}: ${service?.name ?? permission.serviceId}`;
};

const toSubject = (value: string): Subject | null => {
  const separator = value.indexOf(":");
  const type = value.slice(0, separator);
  const id = value.slice(separator + 1);
  return (type === "user" || type === "group") && id ? { type, id } : null;
};

const statusLabel: Record<PermissionStatus, string> = {
  active: "Действует",
  upcoming: "Ещё не действует",
  expired: "Разрешение истекло",
  revoked: "Отозвано",
};

export const PermissionsPanel = ({
  config,
  rows,
  evaluatedAt,
  onGrant,
  onRemove,
  onRevoke,
}: Props) => {
  const [subjectValue, setSubjectValue] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [message, setMessage] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [revokedAt, setRevokedAt] = useState("");
  const startsAtInput = useRef<HTMLInputElement>(null);
  const expiresAtInput = useRef<HTMLInputElement>(null);
  const revokedAtInput = useRef<HTMLInputElement>(null);

  const subject = toSubject(subjectValue);

  const grant = () => {
    if (!subject || !serviceId) {
      return;
    }
    if (startsAtInput.current?.validity.badInput || expiresAtInput.current?.validity.badInput) {
      setMessage("Недействительный момент начала или окончания периода");
      return;
    }
    const result = onGrant(
      subject,
      serviceId,
      startsAt || expiresAt ? { kind: "period", startsAt, expiresAt } : { kind: "permanent" },
    );
    setMessage(result.ok ? "Разрешение выдано" : result.message);
  };

  return (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <Title order={2} size="h3">
          Разрешения
        </Title>
        <Text size="sm" c="dimmed" data-testid="permission-status-time">
          Состояния разрешений на {formatUtcTimestamp(evaluatedAt)}
        </Text>
        <TextInput
          ref={revokedAtInput}
          type="datetime-local"
          label="Момент отзыва (UTC)"
          description="Если пусто — время проверки или текущие часы"
          data-testid="permission-revoked-at"
          value={revokedAt}
          onChange={(event) => setRevokedAt(event.currentTarget.value)}
        />
        {rows.map(({ permission, status }) => (
          <Group
            key={permission.id}
            justify="space-between"
            data-testid={`permission-item-${permission.id}`}
          >
            <div>
              <Text>{describePermission(permission, config)}</Text>
              <Text size="sm" c="dimmed">
                {`#${permission.id} · ${formatPermissionValidity(permission.validity)} · ${statusLabel[status]}`}
              </Text>
              {permission.revokedAt !== undefined && (
                <Text size="sm" c="dimmed">
                  {status === "revoked" ? "Отзыв" : "Запланирован отзыв"}: {permission.revokedAt}{" "}
                  (UTC)
                </Text>
              )}
            </div>
            <Group>
              {permission.validity.kind === "period" && permission.revokedAt === undefined && (
                <Button
                  size="xs"
                  data-testid={`permission-revoke-${permission.id}`}
                  onClick={() => {
                    if (revokedAtInput.current?.validity.badInput) {
                      setMessage("Момент отзыва недействителен");
                      return;
                    }
                    const result = onRevoke(permission.id, revokedAt);
                    setMessage(result.ok ? "Разрешение отозвано" : result.message);
                  }}
                >
                  Отозвать
                </Button>
              )}
              <Button
                variant="default"
                size="xs"
                data-testid={`permission-remove-${permission.id}`}
                onClick={() => onRemove(permission.id)}
              >
                Удалить
              </Button>
            </Group>
          </Group>
        ))}
        <Group align="flex-end">
          <NativeSelect
            label="Кому выдать"
            data-testid="permission-subject-select"
            value={subjectValue}
            onChange={(event) => setSubjectValue(event.currentTarget.value)}
            data={[
              { value: "", label: "Не выбрано" },
              ...config.users.map((user) => ({ value: `user:${user.id}`, label: user.name })),
              ...config.groups.map((group) => ({
                value: `group:${group.id}`,
                label: `Группа «${group.name}»`,
              })),
            ]}
          />
        </Group>
        <Group align="flex-end">
          <TextInput
            ref={startsAtInput}
            type="datetime-local"
            label="Начало периода (UTC)"
            description="Оба поля пусты — бессрочно"
            data-testid="permission-starts-at"
            value={startsAt}
            onChange={(event) => setStartsAt(event.currentTarget.value)}
          />
          <TextInput
            ref={expiresAtInput}
            type="datetime-local"
            label="Окончание периода (UTC)"
            description="Момент окончания не включён"
            data-testid="permission-expires-at"
            value={expiresAt}
            onChange={(event) => setExpiresAt(event.currentTarget.value)}
          />
          <NativeSelect
            label="К какому сервису"
            data-testid="permission-service-select"
            value={serviceId}
            onChange={(event) => setServiceId(event.currentTarget.value)}
            data={[
              { value: "", label: "Не выбран" },
              ...config.services.map((service) => ({ value: service.id, label: service.name })),
            ]}
          />
          <Button data-testid="permission-add" disabled={!subject || !serviceId} onClick={grant}>
            Выдать
          </Button>
        </Group>
        {message && (
          <Text component="output" data-testid="permission-message">
            {message}
          </Text>
        )}
      </Stack>
    </Paper>
  );
};
