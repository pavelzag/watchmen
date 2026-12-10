import { ensureBackgroundTasksTable, sql } from "@/lib/db";
import { isSupportedTaskKind, type AnyBackgroundTask, type BackgroundTask, type BackgroundTaskKind, type TaskParamsMap } from "@/lib/tasks/types";

function taskTitle(kind: BackgroundTaskKind): string {
  if (kind === "gcp_scan") return "GCP Cloud Scan";
  if (kind === "aws_scan") return "AWS Cloud Scan";
  if (kind === "attack_paths") return "Attack Path Analysis";
  return "Verify Fix";
}

export function createBackgroundTask<K extends BackgroundTaskKind>(
  kind: K,
  params: TaskParamsMap[K],
  overrides: Partial<Pick<BackgroundTask<K>, "status" | "error" | "result" | "progress" | "percent">> & {
    id?: string;
    title?: string;
    createdAt?: string;
    updatedAt?: string;
    lastProgressAt?: string;
  } = {}
): BackgroundTask<K> {
  const now = new Date().toISOString();
  const createdAt = overrides.createdAt ?? now;
  const updatedAt = overrides.updatedAt ?? createdAt;
  const lastProgressAt = overrides.lastProgressAt ?? updatedAt;
  return {
    id: overrides.id ?? crypto.randomUUID(),
    kind,
    title: overrides.title ?? taskTitle(kind),
    status: overrides.status ?? "queued",
    createdAt,
    updatedAt,
    lastProgressAt,
    progress: overrides.progress ?? [],
    percent: overrides.percent ?? 0,
    error: overrides.error ?? null,
    result: overrides.result,
    params,
  };
}

export function normalizeBackgroundTask(task: AnyBackgroundTask): AnyBackgroundTask {
  const normalized = {
    ...task,
    lastProgressAt: task.lastProgressAt ?? task.updatedAt,
  } as AnyBackgroundTask;

  if (normalized.kind === "verify_fix" && normalized.result) {
    return {
      ...normalized,
      result: {
        ...normalized.result,
        resolvedTargets: normalized.result.resolvedTargets ?? [],
        remainingTargets: normalized.result.remainingTargets ?? [],
        complianceControls: normalized.result.complianceControls ?? [],
        snapshotFreshness: normalized.result.snapshotFreshness ?? {},
      },
    } as AnyBackgroundTask;
  }

  return normalized;
}

export async function upsertBackgroundTask(userEmail: string, task: AnyBackgroundTask): Promise<void> {
  await ensureBackgroundTasksTable();
  await sql`
    INSERT INTO user_background_tasks (user_email, task_id, task_kind, task_status, task_data, dismissed, updated_at, created_at)
    VALUES (
      ${userEmail},
      ${task.id},
      ${task.kind},
      ${task.status},
      ${JSON.stringify(task)},
      FALSE,
      ${task.updatedAt},
      ${task.createdAt}
    )
    ON CONFLICT (user_email, task_id) DO UPDATE
      SET task_kind = EXCLUDED.task_kind,
          task_status = EXCLUDED.task_status,
          task_data = EXCLUDED.task_data,
          dismissed = FALSE,
          updated_at = EXCLUDED.updated_at
      WHERE NOT (
        user_background_tasks.task_status IN ('completed', 'failed')
        AND EXCLUDED.task_status NOT IN ('completed', 'failed')
      )
  `;
}

export async function getBackgroundTask(userEmail: string, taskId: string): Promise<AnyBackgroundTask | null> {
  await ensureBackgroundTasksTable();
  const result = await sql`
    SELECT task_data
    FROM user_background_tasks
    WHERE user_email = ${userEmail}
      AND task_id = ${taskId}
      AND dismissed = FALSE
    LIMIT 1
  `;
  if (result.rows.length === 0) return null;
  const raw = result.rows[0].task_data as AnyBackgroundTask;
  if (!raw || !isSupportedTaskKind(raw.kind)) return null;
  return normalizeBackgroundTask(raw);
}
