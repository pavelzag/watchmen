import { NextRequest, NextResponse } from "next/server";
import {
  bulkDeleteHandoffTasks,
  getHandoffTaskSummary,
  listHandoffTasks,
  pushHandoffTasks,
  resolveHandoffActor,
} from "@/lib/handoff/store";
import {
  buildHandoffTaskDrafts,
  type HandoffBatchMode,
  type HandoffIssueItem,
  type HandoffRemediationMode,
  type HandoffTool,
} from "@/lib/handoff/tasks";

import { isDemoMode } from "@/lib/demo-mode";
import { useMockData } from "@/lib/gcp/client";
import { getDemoHandoffTasks } from "@/lib/mock/demo-suite";

const VALID_TOOLS = new Set<HandoffTool>(["any", "opencode", "claude", "codex"]);
const VALID_BATCH_MODES = new Set<HandoffBatchMode>(["grouped", "combined", "individual"]);
const VALID_REMEDIATION_MODES = new Set<HandoffRemediationMode>(["iac", "shirudo_shield"]);

export async function GET(req: NextRequest) {
  const actor = await resolveHandoffActor(req);
  if (!actor) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (actor.isDemoUser || isDemoMode() || useMockData()) {
    const { searchParams } = new URL(req.url);
    return NextResponse.json(
      getDemoHandoffTasks({
        status: searchParams.get("status") ?? "open,claimed,in_progress",
        severity: searchParams.get("severity") ?? "all",
        tool: searchParams.get("tool") ?? "all",
      }),
    );
  }

  try {
    const { searchParams } = new URL(req.url);
    const status = searchParams.get("status") ?? "open,claimed,in_progress";
    const severity = searchParams.get("severity") ?? "all";
    const tool = searchParams.get("tool") ?? "all";
    const limitParam = Number(searchParams.get("limit") ?? "50");
    const limit = Number.isFinite(limitParam) ? limitParam : 50;

    const [tasks, summary] = await Promise.all([
      listHandoffTasks({
        userEmail: actor.email,
        status,
        severity,
        tool,
        limit,
      }),
      getHandoffTaskSummary({
        userEmail: actor.email,
        status,
        severity,
        tool,
      }),
    ]);

    return NextResponse.json({ tasks, summary });
  } catch (err) {
    console.error("[api/handoff/tasks] GET error:", err);
    return NextResponse.json({ error: "Failed to load CLI handoff tasks." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const actor = await resolveHandoffActor(req);
  if (!actor) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (actor.isDemoUser) {
    return NextResponse.json(
      { error: "Saving tasks to the Watchmen CLI queue is disabled in Demo mode. You can still copy CLI commands or download the task pack locally." },
      { status: 403 }
    );
  }

  try {
    const body = (await req.json().catch(() => ({}))) as {
      issues?: HandoffIssueItem[];
      batchMode?: HandoffBatchMode;
      targetTool?: HandoffTool;
      remediationMode?: HandoffRemediationMode;
    };

    const issues = Array.isArray(body.issues)
      ? body.issues.filter((item): item is HandoffIssueItem => Boolean(item?.id && item?.title && item?.resourceName))
      : [];

    if (issues.length === 0) {
      return NextResponse.json({ error: "At least one valid issue is required." }, { status: 400 });
    }

    const batchMode: HandoffBatchMode =
      body.batchMode && VALID_BATCH_MODES.has(body.batchMode) ? body.batchMode : "grouped";
    const targetTool: HandoffTool =
      body.targetTool && VALID_TOOLS.has(body.targetTool) ? body.targetTool : "any";
    const remediationMode: HandoffRemediationMode =
      body.remediationMode && VALID_REMEDIATION_MODES.has(body.remediationMode) ? body.remediationMode : "iac";

    const drafts = buildHandoffTaskDrafts({ issues, batchMode, targetTool, remediationMode });
    const origin = new URL(req.url).origin;

    const result = await pushHandoffTasks({
      userEmail: actor.email,
      drafts,
      watchmenUrl: origin,
    });

    return NextResponse.json({
      ok: true,
      ...result,
    });
  } catch (err) {
    console.error("[api/handoff/tasks] POST error:", err);
    return NextResponse.json({ error: "Failed to push tasks to CLI queue." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const actor = await resolveHandoffActor(req);
  if (!actor) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (actor.isDemoUser) {
    return NextResponse.json({ error: "Disabled in Demo mode." }, { status: 403 });
  }

  try {
    const { searchParams } = new URL(req.url);
    const status = searchParams.get("status") ?? "open";
    const severity = searchParams.get("severity") ?? "all";
    const deletedCount = await bulkDeleteHandoffTasks({
      userEmail: actor.email,
      status,
      severity,
    });
    return NextResponse.json({ ok: true, deletedCount });
  } catch (err) {
    console.error("[api/handoff/tasks] DELETE error:", err);
    return NextResponse.json({ error: "Failed to clear CLI handoff tasks." }, { status: 500 });
  }
}
