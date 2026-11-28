import { useState } from "react";
import { calculateAccess, evaluateValidity } from "../domain/access";
import type { AccessResult, PermissionStatus } from "../domain/access";
import type { Config, Permission, Subject } from "../domain/model";
import { convertLegacyConfig, exportConfig, parseConfigFile } from "./config-file";
import { addPermission, removePermission } from "./permissions";
import { loadConfig, saveConfig } from "./storage";
import { formatUtcDay, parseUtcDay, shiftUtcDay } from "./utc-days";

export type {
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
  permissions: Omit<Permission, "validity">[];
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
  evaluationDay: string;
  selectEvaluationDay: (day: string) => void;
  checkNow: () => void;
  refreshClock: () => void;
  checkAccess: (userId: string, serviceId: string) => AccessResult;
  grantPermission: (subject: Subject, serviceId: string, request: PermissionRequest) => GrantResult;
  revokePermission: (permissionId: string) => void;
  exportJson: () => string;
};

export type Simulator = {
  workspace: Workspace | null;
  startupErrors: string[];
  migrationSource: "storage" | "file" | null;
  confirmMigration: () => void;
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
    status: evaluateValidity(validity, at),
    dates:
      validity.kind === "period" && lastDay !== null
        ? {
            firstDay: formatUtcDay(new Date(validity.startsAt)),
            lastDay: formatUtcDay(lastDay),
          }
        : null,
  };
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

  const workspace: Workspace | null =
    config === null
      ? null
      : {
          config,
          permissionRows: config.permissions.map((permission) =>
            describePermission(permission, now),
          ),
          evaluationDay: evaluationDate === null ? "" : formatUtcDay(evaluationDate),
          selectEvaluationDay: (day) => {
            const date = parseUtcDay(day);
            if (date !== null || day === "") {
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
          revokePermission: (permissionId) => replace(removePermission(config, permissionId)),
          exportJson: () => exportConfig(config),
        };

  return {
    workspace,
    startupErrors: loaded.status === "error" ? loaded.errors : [],
    migrationSource: pendingFile !== null ? "file" : loaded.status === "legacy" ? "storage" : null,
    confirmMigration: () => {
      const legacy = pendingFile ?? (loaded.status === "legacy" ? loaded.legacy : null);
      if (legacy !== null) {
        replace(convertLegacyConfig(legacy));
        setPendingFile(null);
      }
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
        setPendingFile(result.legacy);
        return { status: "confirmation-required" };
      }
      replace(result.config);
      setPendingFile(null);
      return { status: "applied" };
    },
  };
};
