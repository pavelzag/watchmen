import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isDemoMode } from "@/lib/demo-mode";
import { useMockData } from "@/lib/gcp/client";
import { getDemoRuntimeLogSyncStates } from "@/lib/mock/runtime-events";
import { groupRuntimeEventBursts, isProbeExposedOrError } from "@/lib/runtime-security";
import { getRuntimeLogSyncStates, listRuntimeRequestEvents } from "@/lib/runtime-security-store";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const limit = Math.min(Number(req.nextUrl.searchParams.get("limit")) || 1000, 2000);
  const demo = Boolean(session.isDemoUser || isDemoMode() || useMockData() || session.user.email === "demo@watchmen.dev");
  const [events, syncStates] = await Promise.all([
    listRuntimeRequestEvents(session.user.email, limit),
    demo
      ? Promise.resolve(getDemoRuntimeLogSyncStates())
      : getRuntimeLogSyncStates(session.user.email).catch(() => []),
  ]);

  const byAttackCategory: Record<string, number> = {};
  const hostCounts = new Map<string, number>();
  let exposedOrErrorCount = 0;

  for (const event of events) {
    if (event.attackCategory) {
      byAttackCategory[event.attackCategory] = (byAttackCategory[event.attackCategory] ?? 0) + 1;
    }
    const target = event.host ?? event.destinationService;
    if (target) {
      hostCounts.set(target, (hostCounts.get(target) ?? 0) + 1);
    }
    if (isProbeExposedOrError(event)) {
      exposedOrErrorCount += 1;
    }
  }

  const topTargetedHosts = [...hostCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([host, count]) => ({ host, count }));
  const bursts = groupRuntimeEventBursts(events);

  return NextResponse.json({
    events,
    syncStates,
    summary: {
      total: events.length,
      flagged: events.filter((event) => event.decision === "flagged").length,
      wouldBlock: events.filter((event) => event.decision === "would_block").length,
      blocked: events.filter((event) => event.decision === "blocked").length,
      exposedOrErrorCount,
      burstCount: bursts.length,
      byAttackCategory,
      topTargetedHosts,
    },
  });
}
