import type { RemediationTarget } from "@/lib/github/remediation-targets";

export interface TaskProgressEvent {
  stage: string;
  message: string;
  completed?: number;
  total?: number;
  percent?: number;
  metadata?: Record<string, unknown>;
}

export type BackgroundTaskStatus = "queued" | "running" | "completed" | "failed";

export type BackgroundTaskKind =
  | "gcp_scan"
  | "aws_scan"
  | "attack_paths"
  | "verify_fix";

export const SUPPORTED_TASK_KINDS: readonly BackgroundTaskKind[] = [
  "gcp_scan",
  "aws_scan",
  "attack_paths",
  "verify_fix",
] as const;

export function isSupportedTaskKind(kind: unknown): kind is BackgroundTaskKind {
  return typeof kind === "string" && (SUPPORTED_TASK_KINDS as readonly string[]).includes(kind);
}

export interface TaskResultMap {
  gcp_scan: {
    ok: boolean;
    fetchedAt?: string;
    snapshot?: object;
    snapshotSummary?: Record<string, number | string>;
    credentialsRequired?: boolean;
    error?: string;
  };
  aws_scan: {
    ok: boolean;
    fetchedAt?: string;
    snapshot?: object;
    snapshotSummary?: Record<string, number | string>;
    credentialsRequired?: boolean;
    error?: string;
  };
  attack_paths: {
    ok: boolean;
    fetchedAt?: string;
    paths?: object[];
    error?: string;
  };
  verify_fix: {
    ok: boolean;
    sourceTaskId?: string;
    sourceTaskKind?: string;
    repoFullName?: string;
    defaultBranch?: string;
    targets: RemediationTarget[];
    fetchedAt?: string;
    snapshotFreshness: {
      gcp?: string | null;
      aws?: string | null;
    };
    resolvedTargets: RemediationTarget[];
    remainingTargets: RemediationTarget[];
    complianceControls: Array<{
      cloud: "gcp" | "aws";
      standard: string;
      category: string;
      id: string;
      title: string;
      status: string;
    }>;
    summary: string;
    report: string;
  };
}

export interface TaskParamsMap {
  gcp_scan: {
    demoCredentials?: { gcp?: { serviceAccountKey?: string } };
  };
  aws_scan: {
    demoCredentials?: { aws?: { accessKeyId?: string; secretAccessKey?: string; region?: string } };
  };
  attack_paths: Record<string, never>;
  verify_fix: {
    sourceTaskId?: string;
    sourceTaskKind?: string;
    repoFullName?: string;
    defaultBranch?: string;
    targets: RemediationTarget[];
  };
}

export interface BackgroundTask<K extends BackgroundTaskKind = BackgroundTaskKind> {
  id: string;
  kind: K;
  title: string;
  status: BackgroundTaskStatus;
  createdAt: string;
  updatedAt: string;
  lastProgressAt?: string;
  progress: TaskProgressEvent[];
  percent: number;
  error?: string | null;
  result?: TaskResultMap[K];
  params: TaskParamsMap[K];
}

export type AnyBackgroundTask = {
  [K in BackgroundTaskKind]: BackgroundTask<K>;
}[BackgroundTaskKind];

export interface StreamProgressEnvelope {
  type: "progress";
  progress: TaskProgressEvent;
}

export interface StreamErrorEnvelope {
  type: "error";
  error: string;
  scanId?: string;
  credentialsRequired?: boolean;
}
