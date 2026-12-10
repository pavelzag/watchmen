"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  isSupportedTaskKind,
  type AnyBackgroundTask,
  type BackgroundTask,
  type BackgroundTaskKind,
  type StreamErrorEnvelope,
  type StreamProgressEnvelope,
  type TaskParamsMap,
  type TaskProgressEvent,
  type TaskResultMap,
} from "@/lib/tasks/types";

const TASK_STORAGE_KEY = "watchmen.task-center.v1";

type StreamResultEnvelope<K extends BackgroundTaskKind> = {
  type: "result";
} & TaskResultMap[K];

type StreamHeartbeatEnvelope = {
  type: "heartbeat";
  progress?: TaskProgressEvent;
};

interface TaskCenterContextValue {
  tasks: AnyBackgroundTask[];
  startGcpScan: (params?: TaskParamsMap["gcp_scan"]) => string;
  startAwsScan: (params?: TaskParamsMap["aws_scan"]) => string;
  startAttackPathAnalysis: () => string;
  startVerifyFix: (params: TaskParamsMap["verify_fix"]) => string;
  retryTask: (taskId: string) => string | null;
  dismissTask: (taskId: string) => void;
  clearFinishedTasks: () => void;
  clearAllTasks: () => void;
}

const TaskCenterContext = createContext<TaskCenterContextValue | null>(null);

const MAX_PROGRESS_ENTRIES = 12;
const MAX_FINISHED_TASKS = 50;
const MAX_TOTAL_TASKS = 75;
const STALE_CHECK_INTERVAL_MS = 30 * 1000;
const TASK_STALE_TIMEOUT_MS: Record<BackgroundTaskKind, number> = {
  gcp_scan: 3 * 60 * 1000,
  aws_scan: 3 * 60 * 1000,
  attack_paths: 15 * 60 * 1000,
  verify_fix: 10 * 60 * 1000,
};

function taskTitle(kind: BackgroundTaskKind): string {
  if (kind === "gcp_scan") return "GCP Cloud Scan";
  if (kind === "aws_scan") return "AWS Cloud Scan";
  if (kind === "attack_paths") return "Attack Path Analysis";
  return "Verify Fix";
}

function newTask<K extends BackgroundTaskKind>(kind: K, params: TaskParamsMap[K]): BackgroundTask<K> {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    kind,
    title: taskTitle(kind),
    status: "queued",
    createdAt: now,
    updatedAt: now,
    lastProgressAt: now,
    progress: [],
    percent: 0,
    params,
  };
}

function isActiveTask(task: AnyBackgroundTask): boolean {
  return task.status === "running" || task.status === "queued";
}

function markStaleTask(task: AnyBackgroundTask): AnyBackgroundTask {
  if (!isActiveTask(task)) return task;
  const updatedAt = new Date(task.updatedAt).getTime();
  const lastProgressAt = new Date(task.lastProgressAt ?? task.updatedAt).getTime();
  const freshnessTime = Number.isFinite(lastProgressAt) ? lastProgressAt : updatedAt;
  const staleAfterMs = TASK_STALE_TIMEOUT_MS[task.kind];
  if (!Number.isFinite(freshnessTime) || Date.now() - freshnessTime < staleAfterMs) return task;

  console.info("[task-center] mark-stale", {
    taskId: task.id,
    kind: task.kind,
    status: task.status,
    updatedAt: task.updatedAt,
    lastProgressAt: task.lastProgressAt,
    staleAfterMs,
  });

  return {
    ...task,
    status: "failed",
    updatedAt: new Date().toISOString(),
    error: task.error ?? `Task stopped reporting progress for ${Math.round(staleAfterMs / 60000)} minutes and was marked failed. Retry is available.`,
  } as AnyBackgroundTask;
}

function normalizeTask(task: AnyBackgroundTask): AnyBackgroundTask {
  const normalizedTask = {
    ...task,
    lastProgressAt: task.lastProgressAt ?? task.updatedAt,
  } as AnyBackgroundTask;

  if (normalizedTask.kind === "verify_fix" && normalizedTask.result) {
    return markStaleTask({
      ...normalizedTask,
      result: {
        ...normalizedTask.result,
        resolvedTargets: normalizedTask.result.resolvedTargets ?? [],
        remainingTargets: normalizedTask.result.remainingTargets ?? [],
        complianceControls: normalizedTask.result.complianceControls ?? [],
        snapshotFreshness: normalizedTask.result.snapshotFreshness ?? {},
      },
    } as AnyBackgroundTask);
  }

  return markStaleTask(normalizedTask);
}

function pruneTasks(tasks: AnyBackgroundTask[]): AnyBackgroundTask[] {
  const sorted = [...tasks].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
  const active = sorted.filter(isActiveTask);
  const finished = sorted.filter((task) => task.status === "completed" || task.status === "failed");
  return [...active, ...finished.slice(0, MAX_FINISHED_TASKS)].slice(0, MAX_TOTAL_TASKS);
}

async function consumeNdjson<K extends BackgroundTaskKind>(
  response: Response,
  onEvent: (event: StreamProgressEnvelope | StreamErrorEnvelope | StreamResultEnvelope<K> | StreamHeartbeatEnvelope) => void
) {
  if (!response.body) {
    throw new Error("Streaming is not available.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      onEvent(JSON.parse(trimmed) as StreamProgressEnvelope | StreamErrorEnvelope | StreamResultEnvelope<K> | StreamHeartbeatEnvelope);
    }
  }
}

export function TaskCenterProvider({ children }: { children: React.ReactNode }) {
  const [tasks, setTasks] = useState<AnyBackgroundTask[]>([]);
  const hasHydratedRef = useRef(false);
  const previousTasksRef = useRef<AnyBackgroundTask[]>([]);
  const persistTimerRef = useRef<number | null>(null);
  const pendingPersistTasksRef = useRef<Map<string, AnyBackgroundTask>>(new Map());

  const mergeTasks = useCallback((localTasks: AnyBackgroundTask[], remoteTasks: AnyBackgroundTask[]) => {
    const merged = new Map<string, AnyBackgroundTask>();
    for (const rawTask of [...localTasks, ...remoteTasks]) {
      if (!rawTask || !isSupportedTaskKind(rawTask.kind)) continue;
      const task = normalizeTask(rawTask);
      const existing = merged.get(task.id);
      if (!existing || new Date(task.updatedAt).getTime() >= new Date(existing.updatedAt).getTime()) {
        merged.set(task.id, task);
      }
    }
    return pruneTasks([...merged.values()]);
  }, []);

  const updateTask = useCallback((taskId: string, updater: (task: AnyBackgroundTask) => AnyBackgroundTask) => {
    setTasks((current) =>
      current.map((task) => (task.id === taskId ? updater(task) : task))
    );
  }, []);

  const cancelPendingPersist = useCallback(() => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    pendingPersistTasksRef.current.clear();
  }, []);

  const schedulePersist = useCallback(() => {
    if (persistTimerRef.current !== null) return;
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      const tasksToPersist = [...pendingPersistTasksRef.current.values()];
      pendingPersistTasksRef.current.clear();
      if (!hasHydratedRef.current || tasksToPersist.length === 0) return;
      console.info("[task-center] persist-flush", {
        taskCount: tasksToPersist.length,
        tasks: tasksToPersist.map((task) => ({
          taskId: task.id,
          kind: task.kind,
          status: task.status,
          updatedAt: task.updatedAt,
          createdAt: task.createdAt,
          lastProgressAt: task.lastProgressAt,
          percent: task.percent,
        })),
      });
      void fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tasks: tasksToPersist }),
      }).catch(() => {});
    }, 1200);
  }, []);

  const enqueueTask = useCallback(<K extends BackgroundTaskKind>(
    kind: K,
    params: TaskParamsMap[K],
    runner: (
      taskId: string,
      pushProgress: (event: TaskProgressEvent) => void,
      succeed: (result: TaskResultMap[K]) => void,
      fail: (error: string) => void
    ) => Promise<void>,
    options?: { dedupe?: boolean }
  ): string => {
    if (options?.dedupe) {
      const existing = tasks.find((task) => task.kind === kind && task.status === "running");
      if (existing) return existing.id;
    }

    const task = newTask(kind, params);
    setTasks((current) => pruneTasks([task as AnyBackgroundTask, ...current]));

    const pushProgress = (event: TaskProgressEvent) => {
      const now = new Date().toISOString();
      updateTask(task.id, (currentTask) => ({
        ...currentTask,
        status: "running",
        updatedAt: now,
        lastProgressAt: now,
        percent: event.percent ?? currentTask.percent,
        progress: [...currentTask.progress.slice(-(MAX_PROGRESS_ENTRIES - 1)), event],
      } as AnyBackgroundTask));
    };

    const succeed = (result: TaskResultMap[K]) => {
      updateTask(task.id, (currentTask) => ({
        ...currentTask,
        status: "completed",
        updatedAt: new Date().toISOString(),
        lastProgressAt: currentTask.lastProgressAt ?? currentTask.updatedAt,
        percent: 100,
        result,
      } as AnyBackgroundTask));
    };

    const fail = (error: string) => {
      updateTask(task.id, (currentTask) => ({
        ...currentTask,
        status: "failed",
        updatedAt: new Date().toISOString(),
        lastProgressAt: currentTask.lastProgressAt ?? currentTask.updatedAt,
        error,
      } as AnyBackgroundTask));
    };

    void runner(task.id, pushProgress, succeed, fail);
    return task.id;
  }, [tasks, updateTask]);

  const startGcpScan = useCallback((params: TaskParamsMap["gcp_scan"] = {}) => {
    return enqueueTask("gcp_scan", params, async (_taskId, pushProgress, succeed, fail) => {
      try {
        const response = await fetch("/api/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...params, stream: true }),
        });

        if (!response.ok && !response.body) {
          const data = await response.json().catch(() => ({})) as { error?: string };
          throw new Error(data.error ?? "Failed to start GCP scan");
        }

        await consumeNdjson<"gcp_scan">(response, (event) => {
          if (event.type === "heartbeat") {
            if (event.progress) pushProgress(event.progress);
          } else if (event.type === "progress") pushProgress(event.progress);
          else if (event.type === "error") fail(event.scanId ? `[api/scan:${event.scanId}] ${event.error}` : event.error);
          else {
            const { type: _type, ...result } = event;
            succeed(result);
          }
        });
      } catch (error) {
        fail(error instanceof Error ? error.message : "Failed to start GCP scan");
      }
    }, { dedupe: true });
  }, [enqueueTask]);

  const startAwsScan = useCallback((params: TaskParamsMap["aws_scan"] = {}) => {
    return enqueueTask("aws_scan", params, async (_taskId, pushProgress, succeed, fail) => {
      try {
        const response = await fetch("/api/aws/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...params, stream: true }),
        });

        if (!response.ok && !response.body) {
          const data = await response.json().catch(() => ({})) as { error?: string };
          throw new Error(data.error ?? "Failed to start AWS scan");
        }

        await consumeNdjson<"aws_scan">(response, (event) => {
          if (event.type === "heartbeat") {
            if (event.progress) pushProgress(event.progress);
          } else if (event.type === "progress") pushProgress(event.progress);
          else if (event.type === "error") fail(event.scanId ? `[api/aws/scan:${event.scanId}] ${event.error}` : event.error);
          else {
            const { type: _type, ...result } = event;
            succeed(result);
          }
        });
      } catch (error) {
        fail(error instanceof Error ? error.message : "Failed to start AWS scan");
      }
    }, { dedupe: true });
  }, [enqueueTask]);

  const startAttackPathAnalysis = useCallback(() => {
    return enqueueTask("attack_paths", {}, async (_taskId, pushProgress, succeed, fail) => {
      try {
        const response = await fetch("/api/attack-paths?stream=true");
        if (!response.ok && !response.body) {
          const data = await response.json().catch(() => ({})) as { error?: string };
          throw new Error(data.error ?? "Failed to analyze attack paths");
        }

        await consumeNdjson<"attack_paths">(response, (event) => {
          if (event.type === "heartbeat") {
            if (event.progress) pushProgress(event.progress);
          } else if (event.type === "progress") pushProgress(event.progress);
          else if (event.type === "error") fail(event.error);
          else {
            const { type: _type, ...result } = event;
            succeed(result);
          }
        });
      } catch (error) {
        fail(error instanceof Error ? error.message : "Failed to analyze attack paths");
      }
    }, { dedupe: true });
  }, [enqueueTask]);

  const startVerifyFix = useCallback((params: TaskParamsMap["verify_fix"]) => {
    return enqueueTask("verify_fix", params, async (_taskId, pushProgress, succeed, fail) => {
      try {
        pushProgress({
          stage: "start",
          message: "Verifying the latest snapshots against the remediation targets",
          percent: 10,
        });
        const response = await fetch("/api/agent/verify-fix", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...params, stream: true }),
        });

        const data = await response.json().catch(() => ({})) as {
          error?: string;
          report?: string;
          verification?: TaskResultMap["verify_fix"];
        };

        if (!response.ok) {
          throw new Error(data.error ?? "Failed to verify fix");
        }

        if (!data.verification) {
          throw new Error(data.error ?? "Failed to verify fix");
        }

        pushProgress({
          stage: "complete",
          message: data.verification.remainingTargets.length === 0
            ? "Remediation appears resolved"
            : "Some targets still need attention",
          percent: 100,
          metadata: {
            resolvedTargets: data.verification.resolvedTargets.length,
            remainingTargets: data.verification.remainingTargets.length,
          },
        });

        succeed({
          ...data.verification,
          report: data.report ?? data.verification.report,
          sourceTaskId: params.sourceTaskId,
          sourceTaskKind: params.sourceTaskKind,
          repoFullName: params.repoFullName,
          defaultBranch: params.defaultBranch,
          targets: params.targets,
        });
      } catch (error) {
        fail(error instanceof Error ? error.message : "Failed to verify fix");
      }
    });
  }, [enqueueTask]);

  const retryTask = useCallback((taskId: string): string | null => {
    const task = tasks.find((item) => item.id === taskId);
    if (!task || isActiveTask(task)) return null;

    if (task.kind === "gcp_scan") return startGcpScan(task.params);
    if (task.kind === "aws_scan") return startAwsScan(task.params);
    if (task.kind === "attack_paths") return startAttackPathAnalysis();
    if (task.kind === "verify_fix") return startVerifyFix(task.params);

    return null;
  }, [
    tasks,
    startGcpScan,
    startAwsScan,
    startAttackPathAnalysis,
    startVerifyFix,
  ]);

  const dismissTask = useCallback((taskId: string) => {
    cancelPendingPersist();
    setTasks((current) => current.filter((task) => task.id !== taskId));
    console.info("[task-center] dismiss", { taskId });
    void fetch("/api/tasks", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: [taskId] }),
    }).catch(() => {});
  }, [cancelPendingPersist]);

  const clearFinishedTasks = useCallback(() => {
    cancelPendingPersist();
    setTasks((current) => current.filter(isActiveTask));
    console.info("[task-center] clear-finished");
    void fetch("/api/tasks", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clearFinished: true }),
    }).catch(() => {});
  }, [cancelPendingPersist]);

  const clearAllTasks = useCallback(() => {
    cancelPendingPersist();
    setTasks([]);
    console.info("[task-center] clear-all");
    try {
      window.localStorage.removeItem(TASK_STORAGE_KEY);
    } catch {
      // Ignore storage failures.
    }
    void fetch("/api/tasks", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clearAll: true }),
    }).catch(() => {});
  }, [cancelPendingPersist]);

  useEffect(() => {
    let cancelled = false;
    try {
      const stored = window.localStorage.getItem(TASK_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored) as AnyBackgroundTask[];
        if (!cancelled && Array.isArray(parsed)) {
          setTasks(pruneTasks(parsed.filter((task) => task && isSupportedTaskKind(task.kind)).map(normalizeTask)));
        }
      }
    } catch {
      // Ignore corrupted local task cache.
    }

    void fetch("/api/tasks")
      .then((response) => response.json())
      .then((data: { tasks?: AnyBackgroundTask[] }) => {
        if (cancelled) return;
        if (!Array.isArray(data.tasks)) {
          hasHydratedRef.current = true;
          return;
        }
        setTasks((current) => mergeTasks(current, data.tasks ?? []));
        hasHydratedRef.current = true;
      })
      .catch(() => {
        hasHydratedRef.current = true;
      });

    return () => {
      cancelled = true;
    };
  }, [mergeTasks]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setTasks((current) => {
        const normalized = current.map(normalizeTask);
        const changed = normalized.some((task, index) => task !== current[index]);
        return changed ? pruneTasks(normalized) : current;
      });
    }, STALE_CHECK_INTERVAL_MS);

    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(TASK_STORAGE_KEY, JSON.stringify(pruneTasks(tasks)));
    } catch {
      // Ignore storage failures.
    }

    if (!hasHydratedRef.current) return;
    if (previousTasksRef.current.length === 0) {
      previousTasksRef.current = tasks;
      return;
    }

    const previousTasks = previousTasksRef.current;
    const previousById = new Map(previousTasks.map((task) => [task.id, task]));

    const changedTasks = tasks.filter((task) => {
      const previous = previousById.get(task.id);
      if (!previous) return true;
      return previous.updatedAt !== task.updatedAt ||
        previous.lastProgressAt !== task.lastProgressAt ||
        previous.status !== task.status;
    });
    previousTasksRef.current = tasks;

    if (changedTasks.length === 0) {
      return;
    }

    console.info("[task-center] changed-tasks", {
      taskCount: changedTasks.length,
      tasks: changedTasks.map((task) => ({
        taskId: task.id,
        kind: task.kind,
        status: task.status,
        updatedAt: task.updatedAt,
        createdAt: task.createdAt,
        lastProgressAt: task.lastProgressAt,
        percent: task.percent,
      })),
    });

    for (const task of changedTasks) {
      pendingPersistTasksRef.current.set(task.id, task);
    }
    schedulePersist();
  }, [tasks, schedulePersist]);

  useEffect(() => {
    return () => {
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
      }
    };
  }, []);

  const value = useMemo<TaskCenterContextValue>(() => ({
    tasks,
    startGcpScan,
    startAwsScan,
    startAttackPathAnalysis,
    startVerifyFix,
    retryTask,
    dismissTask,
    clearFinishedTasks,
    clearAllTasks,
  }), [
    tasks,
    startGcpScan,
    startAwsScan,
    startAttackPathAnalysis,
    startVerifyFix,
    retryTask,
    dismissTask,
    clearFinishedTasks,
    clearAllTasks,
  ]);

  return (
    <TaskCenterContext.Provider value={value}>
      {children}
    </TaskCenterContext.Provider>
  );
}

export function useTaskCenter() {
  const context = useContext(TaskCenterContext);
  if (!context) {
    throw new Error("useTaskCenter must be used within TaskCenterProvider");
  }
  return context;
}
