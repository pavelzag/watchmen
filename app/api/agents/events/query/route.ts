import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isDemoMode } from "@/lib/demo-mode";
import { useMockData } from "@/lib/gcp/client";
import { ensureAgentInstallTables, sql } from "@/lib/db";
import { getDemoAgentEvents } from "@/lib/mock/demo-suite";

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const cluster = req.nextUrl.searchParams.get("cluster") ?? "";
  const instance = req.nextUrl.searchParams.get("instance") ?? "";
  const provider = req.nextUrl.searchParams.get("provider") ?? "";
  const after = req.nextUrl.searchParams.get("after") ?? "";
  const limit = Math.min(Number(req.nextUrl.searchParams.get("limit")) || 50, 200);
  const offset = Math.max(Number(req.nextUrl.searchParams.get("offset")) || 0, 0);
  const email = session.user.email;

  if (session.isDemoUser || isDemoMode() || useMockData()) {
    return NextResponse.json({
      events: getDemoAgentEvents({
        cluster: cluster || undefined,
        instance: instance || undefined,
        provider: provider || undefined,
        limit,
      }),
    });
  }

  await ensureAgentInstallTables();

  let events;
  if (instance && after) {
    events = await sql`
      SELECT e.id, e.agent_id, e.provider, e.project_id, e.event, e.received_at, h.instance_name, h.zone, COALESCE(e.cluster_name, h.metadata->>'clusterName') AS cluster_name
      FROM agent_events e
      JOIN agent_hosts h ON h.id = e.agent_id
      WHERE h.instance_name = ${instance}
        AND (${provider} = '' OR h.provider = ${provider})
        AND e.received_at > ${after}::timestamptz
        AND (h.user_email = ${email} OR h.user_email = 'system')
      ORDER BY e.received_at DESC
      LIMIT ${limit} OFFSET ${offset}
    `;
  } else if (instance) {
    events = await sql`
      SELECT e.id, e.agent_id, e.provider, e.project_id, e.event, e.received_at, h.instance_name, h.zone, COALESCE(e.cluster_name, h.metadata->>'clusterName') AS cluster_name
      FROM agent_events e
      JOIN agent_hosts h ON h.id = e.agent_id
      WHERE h.instance_name = ${instance}
        AND (${provider} = '' OR h.provider = ${provider})
        AND (h.user_email = ${email} OR h.user_email = 'system')
      ORDER BY e.received_at DESC
      LIMIT ${limit} OFFSET ${offset}
    `;
  } else if (cluster && after) {
    events = await sql`
      SELECT e.id, e.agent_id, e.provider, e.project_id, e.event, e.received_at, h.instance_name, h.zone, COALESCE(e.cluster_name, h.metadata->>'clusterName') AS cluster_name
      FROM agent_events e
      JOIN agent_hosts h ON h.id = e.agent_id
      WHERE h.provider = 'k8s'
        AND COALESCE(e.cluster_name, h.metadata->>'clusterName') = ${cluster}
        AND e.received_at > ${after}::timestamptz
        AND (h.user_email = ${email} OR h.user_email = 'system')
      ORDER BY e.received_at DESC
      LIMIT ${limit} OFFSET ${offset}
    `;
  } else if (cluster) {
    events = await sql`
      SELECT e.id, e.agent_id, e.provider, e.project_id, e.event, e.received_at, h.instance_name, h.zone, COALESCE(e.cluster_name, h.metadata->>'clusterName') AS cluster_name
      FROM agent_events e
      JOIN agent_hosts h ON h.id = e.agent_id
      WHERE h.provider = 'k8s'
        AND COALESCE(e.cluster_name, h.metadata->>'clusterName') = ${cluster}
        AND (h.user_email = ${email} OR h.user_email = 'system')
      ORDER BY e.received_at DESC
      LIMIT ${limit} OFFSET ${offset}
    `;
  } else if (after) {
    events = await sql`
      SELECT e.id, e.agent_id, e.provider, e.project_id, e.event, e.received_at, h.instance_name, h.zone, COALESCE(e.cluster_name, h.metadata->>'clusterName') AS cluster_name
      FROM agent_events e
      JOIN agent_hosts h ON h.id = e.agent_id
      WHERE (${provider} = '' OR h.provider = ${provider})
        AND e.received_at > ${after}::timestamptz
        AND (h.user_email = ${email} OR h.user_email = 'system')
      ORDER BY e.received_at DESC
      LIMIT ${limit} OFFSET ${offset}
    `;
  } else {
    events = await sql`
      SELECT e.id, e.agent_id, e.provider, e.project_id, e.event, e.received_at, h.instance_name, h.zone, COALESCE(e.cluster_name, h.metadata->>'clusterName') AS cluster_name
      FROM agent_events e
      JOIN agent_hosts h ON h.id = e.agent_id
      WHERE (${provider} = '' OR h.provider = ${provider})
        AND (h.user_email = ${email} OR h.user_email = 'system')
      ORDER BY e.received_at DESC
      LIMIT ${limit} OFFSET ${offset}
    `;
  }

  return NextResponse.json({ events: events.rows });
}
