import { useState } from "react";
import { calculateAccess, evaluateValidity } from "../domain/access";
import type { AccessResult, PermissionStatus } from "../domain/access";
import type { Config, Permission, Subject } from "../domain/model";
import { convertLegacyConfig, exportConfig, parseConfigFile } from "./config-file";
import { addPermission, removePermission, revokePermission } from "./permissions";
import { loadConfig, saveConfig } from "./storage";
import { formatUtcDay, shiftUtcDay } from "./utc-days";
import { parseUtcTime, formatUtcTime } from "./utc-time";

export { formatPermissionValidity, formatUtcTimestamp } from "./utc-time";

export type {
  AccessExplanationItem,
  AccessResult,
  AccessSource,
  InactiveAccessSource,
  PermissionStatus,
} from "../domain/access";
export type {
  Config,
  Group,
  Permission,
  PermissionValidity,
  Service,
  Subject,
  User,
} from "../domain/model";
export type PermissionRequest =
  | { kind: "permanent" }
  | { kind: "period"; firstDay: string; lastDay: string };

export type LegacyConfig = Omit<Config, "permissions"> & {
  permissions: Omit<Permission, "validity" | "revokedAt">[];
};

export type ConfigLoad =
  | { status: "empty" | "ready"; config: Config }
  | { status: "legacy"; legacy: LegacyConfig }
  | { status: "error"; errors: string[] };

export type ParseResult =
  | { ok: true; config: Config }
  | { ok: true; legacy: LegacyConfig }
  | { ok: false; errors: string[] };

export type GrantResult = { ok: true } | { ok: false; message: string };
export type ImportResult =
  | { status: "applied" | "confirmation-required" }
  | { status: "error"; errors: string[] };

export type PermissionRow = {
  permission: Permission;
  status: PermissionStatus;
  dates: { firstDay: string; lastDay: string } | null;
};

type Workspace = {
  config: Config;
  permissionRows: PermissionRow[];
  permissionRowsAt: string;
  evaluationTime: string;
  selectEvaluationTime: (input: string) => void;
  checkNow: () => void;
  refreshClock: () => void;
  checkAccess: (userId: string, serviceId: string) => AccessResult;
  grantPermission: (subject: Subject, serviceId: string, request: PermissionRequest) => GrantResult;
  removePermission: (permissionId: string) => void;
  revokePermission: (permissionId: string, input?: string) => GrantResult;
  exportJson: () => string;
};

export type Simulator = {
  workspace: Workspace | null;
  startupErrors: string[];
  migrationSource: "storage" | "file" | null;
  confirmMigration: () => ImportResult;
  cancelMigration: () => void;
  importJson: (text: string) => ImportResult;
};

const describePermission = (permission: Permission, at: Date): PermissionRow => {
  const { validity } = permission;
  const lastDay = validity.kind === "period" ? shiftUtcDay(new Date(validity.endsAt), -1) : null;
  if (validity.kind === "period" && lastDay === null) {
    throw new Error(`У разрешения ${permission.id} недействительная граница периода`);
  }
  return {
    permission,
    status: evaluateValidity(permission, at),
    dates:
      validity.kind === "period" && lastDay !== null
        ? {
            firstDay: formatUtcDay(new Date(validity.startsAt)),
            lastDay: formatUtcDay(lastDay),
          }
        : null,
  };
};

const revocationImportErrors = (current: Config | null, next: Config): string[] => {
  const revocations = new Map(
    current?.permissions
      .filter((permission) => permission.revokedAt !== undefined)
      .map((permission) => [permission.id, permission.revokedAt]),
  );
  return next.permissions.flatMap((permission, index) =>
    revocations.has(permission.id) && revocations.get(permission.id) !== permission.revokedAt
      ? [
          `permissions[${index}]: импорт не может отменить или перенести отзыв разрешения «${permission.id}»`,
        ]
      : [],
  );
};

export const useSimulator = (): Simulator => {
  const [loaded, setLoaded] = useState(() => loadConfig());
  const [evaluationDate, setEvaluationDate] = useState<Date | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [pendingFile, setPendingFile] = useState<LegacyConfig | null>(null);
  const config = "config" in loaded ? loaded.config : null;

  const refreshClock = () => setNow(new Date());
  const replace = (next: Config, at = new Date()): void => {
    setLoaded({ status: "ready", config: next });
    setNow(at);
    saveConfig(next);
  };
  const applyImport = (next: Config): ImportResult => {
    const errors = revocationImportErrors(config, next);
    setPendingFile(null);
    if (errors.length > 0) return { status: "error", errors };
    replace(next);
    return { status: "applied" };
  };

  const workspace: Workspace | null =
    config === null
      ? null
      : {
          config,
          permissionRows: config.permissions.map((permission) =>
            describePermission(permission, now),
          ),
          permissionRowsAt: now.toISOString(),
          evaluationTime: evaluationDate === null ? "" : formatUtcTime(evaluationDate),
          selectEvaluationTime: (input) => {
            const date = parseUtcTime(input);
            if (date !== null || input === "") {
              setEvaluationDate(date);
              refreshClock();
            }
          },
          checkNow: () => {
            setEvaluationDate(null);
            refreshClock();
          },
          refreshClock,
          checkAccess: (userId, serviceId) =>
            calculateAccess(config, { userId, serviceId, at: evaluationDate ?? now }),
          grantPermission: (subject, serviceId, request) => {
            const at = new Date();
            const result = addPermission(config, subject, serviceId, request, at);
            if (!result.ok) {
              setNow(at);
              return result;
            }
            replace(result.config, at);
            return { ok: true };
          },
          removePermission: (permissionId) => replace(removePermission(config, permissionId)),
          revokePermission: (permissionId, input = "") => {
            const clock = new Date();
            const at = input === "" ? (evaluationDate ?? clock) : parseUtcTime(input);
            if (at === null) return { ok: false, message: "Момент отзыва недействителен" };
            const result = revokePermission(config, permissionId, at);
            if (!result.ok) return result;
            replace(result.config, clock);
            return { ok: true };
          },
          exportJson: () => exportConfig(config),
        };

  return {
    workspace,
    startupErrors: loaded.status === "error" ? loaded.errors : [],
    migrationSource: pendingFile !== null ? "file" : loaded.status === "legacy" ? "storage" : null,
    confirmMigration: () => {
      const legacy = pendingFile ?? (loaded.status === "legacy" ? loaded.legacy : null);
      if (legacy !== null) {
        return applyImport(convertLegacyConfig(legacy));
      }
      return { status: "error", errors: ["Нет конфигурации для преобразования"] };
    },
    cancelMigration: () => {
      if (pendingFile !== null) {
        setPendingFile(null);
      } else if (loaded.status === "legacy") {
        setLoaded({
          status: "error",
          errors: ["Преобразование сохранённой конфигурации отменено"],
        });
      }
    },
    importJson: (text) => {
      const result = parseConfigFile(text);
      if (!result.ok) {
        setPendingFile(null);
        return { status: "error", errors: result.errors };
      }
      if ("legacy" in result) {
        const errors = revocationImportErrors(config, convertLegacyConfig(result.legacy));
        if (errors.length > 0) {
          setPendingFile(null);
          return { status: "error", errors };
        }
        setPendingFile(result.legacy);
        return { status: "confirmation-required" };
      }
      return applyImport(result.config);
    },
  };
};
