import { useRef, useState } from "react";
import { calculateAccess, evaluateValidity } from "../domain/access";
import type { AccessResult, PermissionStatus } from "../domain/access";
import type { Config, Permission, Subject } from "../domain/model";
import { convertLegacyConfig, exportConfig, parseConfigFile } from "./config-file";
import { prepareImport } from "./prepare-import";
import type { ImportPreview } from "./prepare-import";
import { addPermission, removePermission, revokePermission } from "./permissions";
import { loadConfig, saveConfig } from "./storage";
import { formatUtcDay, shiftUtcDay } from "./utc-days";
import { parseUtcTime, formatUtcTime } from "./utc-time";

export type { ImportPreview } from "./prepare-import";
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
  | { status: "applied" | "confirmation-required" | "preview-updated" }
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
  migrationSource: "storage" | null;
  confirmMigration: () => ImportResult;
  cancelMigration: () => void;
  importJson: (text: string) => ImportResult;
  importPreview: (ImportPreview & { legacy: boolean }) | null;
  confirmImport: () => ImportResult;
  cancelImport: () => void;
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

export const useSimulator = (): Simulator => {
  const [loaded, setLoaded] = useState(() => loadConfig());
  const [evaluationDate, setEvaluationDate] = useState<Date | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [pendingImport, setPendingImport] = useState<{
    source: Config;
    revision: number;
    preview: ImportPreview;
    legacy: boolean;
  } | null>(null);
  const config = "config" in loaded ? loaded.config : null;

  const revision = useRef(0);
  const currentConfig = useRef(config);

  const refreshClock = () => setNow(new Date());
  const replace = (next: Config, at = new Date()): void => {
    currentConfig.current = next;
    revision.current += 1;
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
    importPreview:
      pendingImport === null ? null : { ...pendingImport.preview, legacy: pendingImport.legacy },
    cancelImport: () => setPendingImport(null),
    confirmImport: () => {
      if (pendingImport === null)
        return { status: "error", errors: ["Нет файла для подтверждения"] };
      if (pendingImport.revision !== revision.current) {
        const prepared = prepareImport(currentConfig.current, pendingImport.source);
        if (!prepared.ok) {
          setPendingImport(null);
          return { status: "error", errors: prepared.errors };
        }
        setPendingImport({
          ...pendingImport,
          preview: prepared.preview,
          revision: revision.current,
        });
        return { status: "preview-updated" };
      }
      replace(pendingImport.preview.config);
      setPendingImport(null);
      return { status: "applied" };
    },
    startupErrors: loaded.status === "error" ? loaded.errors : [],
    migrationSource: loaded.status === "legacy" ? "storage" : null,
    confirmMigration: () => {
      if (loaded.status !== "legacy")
        return { status: "error", errors: ["Нет конфигурации для преобразования"] };
      replace(convertLegacyConfig(loaded.legacy));
      return { status: "applied" };
    },
    cancelMigration: () => {
      if (loaded.status === "legacy")
        setLoaded({
          status: "error",
          errors: ["Преобразование сохранённой конфигурации отменено"],
        });
    },
    importJson: (text) => {
      setPendingImport(null);
      const parsed = parseConfigFile(text);
      if (!parsed.ok) return { status: "error", errors: parsed.errors };
      const legacy = "legacy" in parsed;
      const source = "legacy" in parsed ? convertLegacyConfig(parsed.legacy) : parsed.config;
      const prepared = prepareImport(currentConfig.current, source);
      if (!prepared.ok) return { status: "error", errors: prepared.errors };
      setPendingImport({ source, revision: revision.current, preview: prepared.preview, legacy });
      return { status: "confirmation-required" };
    },
  };
};
