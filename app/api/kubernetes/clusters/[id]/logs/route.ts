import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isDemoMode } from "@/lib/demo-mode";
import { useMockData } from "@/lib/gcp/client";
import { getUserCluster, getClusterLogs } from "@/lib/kubernetes/clusters";
import { getDemoCloudLogs } from "@/lib/mock/runtime-events";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const { searchParams } = new URL(req.url);
  if (session.isDemoUser || isDemoMode() || useMockData()) {
    const demoLogs = getDemoCloudLogs({
      service: searchParams.get("deployment") ?? searchParams.get("app") ?? id,
      container: searchParams.get("container") ?? undefined,
    });
    const entries = demoLogs.map((l) => ({
      timestamp: l.timestamp,
      severity: l.severity,
      message: l.message,
      pod: `${l.resourceName}-pod-1`,
      container: searchParams.get("container") ?? "app",
    }));
    return NextResponse.json({ entries, count: entries.length });
  }
  const cluster = await getUserCluster(session.user.email, id);
  if (!cluster) return NextResponse.json({ error: "Cluster not found." }, { status: 404 });
  try {
    const entries = await getClusterLogs(cluster, {
      namespace: searchParams.get("namespace") ?? undefined,
      pod: searchParams.get("pod") ?? undefined,
      deployment: searchParams.get("deployment") ?? searchParams.get("app") ?? undefined,
      app: searchParams.get("app") ?? undefined,
      container: searchParams.get("container") ?? undefined,
      after: searchParams.get("after") ?? undefined,
      search: searchParams.get("search") ?? undefined,
      limit: Number(searchParams.get("limit") ?? 100),
    });
    return NextResponse.json({ entries, count: entries.length });
  } catch (e: unknown) {
    const err = e as { message?: string };
    return NextResponse.json({ error: err?.message ?? "Failed to fetch logs." }, { status: 422 });
  }
}
