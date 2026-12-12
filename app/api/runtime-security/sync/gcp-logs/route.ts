import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { resolveHandoffActor } from "@/lib/handoff/store";
import { isDemoMode } from "@/lib/demo-mode";
import { useMockData } from "@/lib/gcp/client";
import { getDemoRuntimeLogSyncStates, getDemoRuntimeRequestEvents, DEMO_RUNTIME_RULES } from "@/lib/mock/runtime-events";
import { groupRuntimeEventBursts, isProbeExposedOrError } from "@/lib/runtime-security";
import { ensureGcpSnapshotTable, sql } from "@/lib/db";
import { getRuntimeLogSyncStates } from "@/lib/runtime-security-store";
import {
  syncGcpSuspiciousRequests,
  type GcpLogLookback,
} from "@/lib/gcp/runtime-log-ingest";

export const dynamic = "force-dynamic";

const VALID_LOOKBACKS = new Set<GcpLogLookback>(["1h", "24h", "7d", "14d"]);

async function resolveActorWithToken(req: NextRequest): Promise<{
  email: string;
  accessToken?: unknown;
  isDemoUser?: boolean;
} | null> {
  const session = await auth();
  if (session?.user?.email) {
    return {
      email: session.user.email,
      accessToken: session.accessToken,
      isDemoUser: session.isDemoUser,
    };
  }
  const actor = await resolveHandoffActor(req);
  if (actor) {
    return { email: actor.email };
  }
  return null;
}

async function listSnapshotProjects(userEmail: string): Promise<string[]> {
  if (!process.env.POSTGRES_URL && !process.env.DATABASE_URL) return [];
  try {
    await ensureGcpSnapshotTable();
    const res = await sql`
      SELECT snapshot FROM user_snapshots WHERE user_email = ${userEmail} LIMIT 1
    `;
    const snapshot = res.rows[0]?.snapshot as { projects?: Array<{ projectId?: string }> } | undefined;
    return (snapshot?.projects ?? []).map((p) => p.projectId ?? "").filter(Boolean);
  } catch {
    return [];
  }
}

export async function GET(req: NextRequest) {
  const actor = await resolveActorWithToken(req);
  if (!actor) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (actor.isDemoUser || isDemoMode() || useMockData()) {
    return NextResponse.json({
      projects: ["acme-prod", "acme-staging"],
      syncStates: getDemoRuntimeLogSyncStates(),
      isDemo: true,
    });
  }

  const [syncStates, projects] = await Promise.all([
    getRuntimeLogSyncStates(actor.email),
    listSnapshotProjects(actor.email),
  ]);

  return NextResponse.json({ projects, syncStates });
}

export async function POST(req: NextRequest) {
  const actor = await resolveActorWithToken(req);
  if (!actor) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    projectIds?: unknown;
    lookback?: unknown;
    maxEntriesPerProject?: unknown;
  };

  const lookback: GcpLogLookback =
    typeof body.lookback === "string" && VALID_LOOKBACKS.has(body.lookback as GcpLogLookback)
      ? (body.lookback as GcpLogLookback)
      : "24h";

  const projectIds = Array.isArray(body.projectIds)
    ? body.projectIds.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
    : undefined;

  if (actor.isDemoUser || isDemoMode() || useMockData()) {
    const demoEvents = getDemoRuntimeRequestEvents(DEMO_RUNTIME_RULES).filter(
      (e) => e.sourceKind === "cloud_run_log",
    );
    const demoBursts = groupRuntimeEventBursts(demoEvents);
    const criticalProbeHits = demoEvents.filter((e) => isProbeExposedOrError(e)).length;
    return NextResponse.json({
      lookback,
      since: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
      projectsSynced: ["acme-prod", "acme-staging"],
      entriesScanned: demoEvents.length + 18,
      eventsIngested: demoEvents.length,
      burstsDetected: demoBursts.length,
      criticalProbeHits,
      excludedServicesByProject: { "acme-prod": ["billing-api"] },
      projectResults: [
        {
          projectId: "acme-prod",
          status: "ok",
          entriesScanned: 52,
          eventsIngested: demoEvents.filter((e) => e.projectId === "acme-prod").length,
          criticalProbeHits: 0,
          excludedServices: ["billing-api"],
        },
        {
          projectId: "acme-staging",
          status: "ok",
          entriesScanned: 24,
          eventsIngested: demoEvents.filter((e) => e.projectId === "acme-staging").length,
          criticalProbeHits: demoEvents.filter((e) => e.projectId === "acme-staging" && isProbeExposedOrError(e)).length,
          excludedServices: [],
        },
      ],
      isDemo: true,
    });
  }

  try {
    const result = await syncGcpSuspiciousRequests({
      userEmail: actor.email,
      accessToken: actor.accessToken,
      projectIds,
      lookback,
      maxEntriesPerProject:
        typeof body.maxEntriesPerProject === "number" && Number.isFinite(body.maxEntriesPerProject)
          ? body.maxEntriesPerProject
          : undefined,
    });
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to sync GCP Cloud Run logs.";
    const status = message.includes("No GCP credentials") ? 422 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
