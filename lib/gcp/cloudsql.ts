import { google } from "googleapis";
import { initGoogleAuth, useMockData, logFetchWarning, withProjectRetry } from "./client";
import { isCloudSqlSslEnforced } from "@/lib/compliance/checks";
import type { CloudSqlInstance } from "./types";

async function getMockCloudSqlInstances(): Promise<CloudSqlInstance[]> {
  const data = await import("@/fixtures/cloud-sql.json");
  return data.default as CloudSqlInstance[];
}

async function getRealCloudSqlInstances(projectIds: string[]): Promise<CloudSqlInstance[]> {
  initGoogleAuth();
  const sql = google.sqladmin("v1beta4");

  const results = await Promise.allSettled(
    projectIds.map(async (projectId) => {
      const res = await withProjectRetry("cloudsql", projectId, () => sql.instances.list({ project: projectId }));
      return (res.data.items ?? []).map((inst): CloudSqlInstance => ({
        name: inst.name ?? "",
        projectId,
        region: inst.region ?? "",
        databaseVersion: inst.databaseVersion ?? "",
        tier: inst.settings?.tier ?? "",
        state: inst.state ?? "UNKNOWN",
        publicIp: inst.ipAddresses?.find((ip) => ip.type === "PRIMARY")?.ipAddress ?? undefined,
        backupEnabled: inst.settings?.backupConfiguration?.enabled ?? false,
        requireSsl: isCloudSqlSslEnforced(inst.settings?.ipConfiguration),
        sslMode: inst.settings?.ipConfiguration?.sslMode ?? undefined,
      }));
    })
  );

  return results
    .filter((r, i): r is PromiseFulfilledResult<CloudSqlInstance[]> => {
      if (r.status === "rejected") logFetchWarning("cloudsql", projectIds[i], r.reason);
      return r.status === "fulfilled";
    })
    .flatMap((r) => r.value);
}

export async function getCloudSqlInstances(
  projectIds: string[],
  forceMock?: boolean
): Promise<CloudSqlInstance[]> {
  if (useMockData(forceMock)) return getMockCloudSqlInstances();
  return getRealCloudSqlInstances(projectIds);
}
