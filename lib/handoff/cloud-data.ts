import { computeAwsFindings } from "@/lib/aws-findings";
import type { AwsSecurityFinding, AwsSnapshot } from "@/lib/aws/types";
import { runAwsIso27001 } from "@/lib/compliance/aws-iso27001";
import { runAwsSoc2 } from "@/lib/compliance/aws-soc2";
import { runIso27001 } from "@/lib/compliance/iso27001";
import { runSoc2 } from "@/lib/compliance/soc2";
import type { ComplianceReport, ControlStatus } from "@/lib/compliance/types";
import { getUserCloudCredentials } from "@/lib/credentials";
import { ensureAwsSnapshotTable, ensureGcpSnapshotTable, sql } from "@/lib/db";
import { computeFindings } from "@/lib/findings";
import { fetchGcpSnapshot } from "@/lib/gcp";
import { computeAttackPaths, type AttackPath } from "@/lib/gcp/attack-paths";
import { getGcpAccessToken, isGcpAdcEnabled, resetGcpScanWarnings, getGcpScanWarnings } from "@/lib/gcp/client";
import { getGcpContainerVulnerabilities, normalizeImageUri } from "@/lib/gcp/container-analysis";
import { resolveGcpContainerScanContext } from "@/lib/gcp/container-scan-auth";
import { getAwsRegions } from "@/lib/aws/client";
import { getAwsContainerVulnerabilities } from "@/lib/aws/ecr-scanning";
import { getGhcrVulnerabilities } from "@/lib/github/ghcr-scanning";
import { getDockerHubVulnerabilities } from "@/lib/dockerhub/dockerhub-scanning";
import {
  getCachedContainerScans,
  mergeCachedTrivyScans,
  NON_IMAGE_ARTIFACT_SCANNER,
  saveCachedContainerScan,
} from "@/lib/container-scan-cache";
import { MAX_SCAN_API_BATCH, type ImageScanResult } from "@/lib/container-scanning";
import {
  extractUnsupportedArtifactType,
  formatTrivyError,
  isTrivyAvailable,
  scanImageWithTrivy,
} from "@/lib/trivy/scanner";
import type { GcpSnapshot, SecurityFinding } from "@/lib/gcp/types";

export type CloudSnapshotResourceType =
  | "summary"
  | "vms"
  | "cloud_run"
  | "cloud_sql"
  | "buckets"
  | "iam"
  | "service_accounts"
  | "firewall"
  | "load_balancers"
  | "secrets"
  | "pubsub"
  | "gke"
  | "bigquery"
  | "all";

async function loadStoredGcpSnapshot(userEmail: string): Promise<{ snapshot: GcpSnapshot | null; fetchedAt: string | null }> {
  await ensureGcpSnapshotTable();
  const res = await sql`
    SELECT snapshot, fetched_at FROM user_snapshots WHERE user_email = ${userEmail} LIMIT 1
  `;
  const row = res.rows[0] as { snapshot?: GcpSnapshot; fetched_at?: unknown } | undefined;
  if (!row?.snapshot) return { snapshot: null, fetchedAt: null };
  const fetchedAt = row.fetched_at ? new Date(String(row.fetched_at)).toISOString() : row.snapshot.fetchedAt ?? null;
  return { snapshot: row.snapshot, fetchedAt };
}

async function loadStoredAwsSnapshot(userEmail: string): Promise<{ snapshot: AwsSnapshot | null; fetchedAt: string | null }> {
  await ensureAwsSnapshotTable();
  const res = await sql`
    SELECT snapshot, fetched_at FROM aws_snapshots WHERE user_email = ${userEmail} LIMIT 1
  `;
  const row = res.rows[0] as { snapshot?: AwsSnapshot; fetched_at?: unknown } | undefined;
  if (!row?.snapshot) return { snapshot: null, fetchedAt: null };
  const fetchedAt = row.fetched_at ? new Date(String(row.fetched_at)).toISOString() : row.snapshot.fetchedAt ?? null;
  return { snapshot: row.snapshot, fetchedAt };
}

function filterGcpSnapshotByProject(snapshot: GcpSnapshot, projectId?: string): GcpSnapshot {
  const target = projectId?.trim();
  if (!target) return snapshot;
  return {
    ...snapshot,
    projects: (snapshot.projects ?? []).filter((p) => p.projectId === target),
    serviceAccounts: (snapshot.serviceAccounts ?? []).filter((sa) => sa.projectId === target),
    storageBuckets: (snapshot.storageBuckets ?? []).filter((b) => b.projectId === target),
    gkeClusters: (snapshot.gkeClusters ?? []).filter((c) => c.projectId === target),
    vms: (snapshot.vms ?? []).filter((v) => v.projectId === target),
    cloudRunServices: (snapshot.cloudRunServices ?? []).filter((s) => s.projectId === target),
    cloudRunJobs: (snapshot.cloudRunJobs ?? []).filter((j) => j.projectId === target),
    cloudSqlInstances: (snapshot.cloudSqlInstances ?? []).filter((db) => db.projectId === target),
    bigqueryDatasets: (snapshot.bigqueryDatasets ?? []).filter((ds) => ds.projectId === target),
    pubsubTopics: (snapshot.pubsubTopics ?? []).filter((t) => t.projectId === target),
    secrets: (snapshot.secrets ?? []).filter((s) => s.projectId === target),
    firewallRules: (snapshot.firewallRules ?? []).filter((f) => f.projectId === target),
    loadBalancers: (snapshot.loadBalancers ?? []).filter((lb) => lb.projectId === target),
    scanWarnings: (snapshot.scanWarnings ?? []).filter((w) => w.projectId === target),
  };
}

export function summarizeGcpForMcp(snapshot: GcpSnapshot, fetchedAt: string | null) {
  return {
    snapshotId: snapshot.snapshotId,
    fetchedAt: fetchedAt ?? snapshot.fetchedAt ?? null,
    projects: (snapshot.projects ?? []).map((p) => p.projectId),
    counts: {
      projects: (snapshot.projects ?? []).length,
      vms: (snapshot.vms ?? []).length,
      cloudRunServices: (snapshot.cloudRunServices ?? []).length,
      cloudRunJobs: (snapshot.cloudRunJobs ?? []).length,
      cloudSqlInstances: (snapshot.cloudSqlInstances ?? []).length,
      storageBuckets: (snapshot.storageBuckets ?? []).length,
      serviceAccounts: (snapshot.serviceAccounts ?? []).length,
      secrets: (snapshot.secrets ?? []).length,
      firewallRules: (snapshot.firewallRules ?? []).length,
      loadBalancers: (snapshot.loadBalancers ?? []).length,
      pubsubTopics: (snapshot.pubsubTopics ?? []).length,
      gkeClusters: (snapshot.gkeClusters ?? []).length,
      bigqueryDatasets: (snapshot.bigqueryDatasets ?? []).length,
      scanWarnings: (snapshot.scanWarnings ?? []).length,
    },
    scanWarnings: snapshot.scanWarnings ?? [],
  };
}

export function summarizeAwsForMcp(snapshot: AwsSnapshot, fetchedAt: string | null) {
  return {
    snapshotId: snapshot.snapshotId,
    fetchedAt: fetchedAt ?? snapshot.fetchedAt ?? null,
    accounts: snapshot.accounts ?? [],
    regions: snapshot.regions ?? [],
    counts: {
      ec2Instances: (snapshot.ec2Instances ?? []).length,
      eksClusters: (snapshot.eksClusters ?? []).length,
      lambdaFunctions: (snapshot.lambdaFunctions ?? []).length,
      rdsInstances: (snapshot.rdsInstances ?? []).length,
      redshiftClusters: (snapshot.redshiftClusters ?? []).length,
      s3Buckets: (snapshot.s3Buckets ?? []).length,
      iamUsers: (snapshot.iamUsers ?? []).length,
      iamRoles: (snapshot.iamRoles ?? []).length,
      secrets: (snapshot.secrets ?? []).length,
      securityGroups: (snapshot.securityGroups ?? []).length,
      loadBalancers: (snapshot.loadBalancers ?? []).length,
      snsTopics: (snapshot.snsTopics ?? []).length,
    },
  };
}

export async function getCloudSnapshotForMcp(
  userEmail: string,
  options: {
    cloud?: "gcp" | "aws" | "all";
    projectId?: string;
    resourceType?: CloudSnapshotResourceType;
  } = {}
) {
  const cloud = options.cloud ?? "gcp";
  const resourceType = options.resourceType ?? "summary";
  const result: Record<string, unknown> = { cloud, resourceType };

  if (cloud === "gcp" || cloud === "all") {
    const { snapshot, fetchedAt } = await loadStoredGcpSnapshot(userEmail);
    if (!snapshot) {
      result.gcp = null;
    } else {
      const filtered = filterGcpSnapshotByProject(snapshot, options.projectId);
      const summary = summarizeGcpForMcp(filtered, fetchedAt);
      if (resourceType === "summary") {
        result.gcp = summary;
      } else if (resourceType === "all") {
        result.gcp = { ...summary, snapshot: filtered };
      } else {
        const sliceMap: Record<Exclude<CloudSnapshotResourceType, "summary" | "all">, Record<string, unknown>> = {
          vms: { vms: filtered.vms ?? [] },
          cloud_run: { cloudRunServices: filtered.cloudRunServices ?? [], cloudRunJobs: filtered.cloudRunJobs ?? [] },
          cloud_sql: { cloudSqlInstances: filtered.cloudSqlInstances ?? [] },
          buckets: { storageBuckets: filtered.storageBuckets ?? [] },
          iam: { projects: filtered.projects ?? [] },
          service_accounts: { serviceAccounts: filtered.serviceAccounts ?? [] },
          firewall: { firewallRules: filtered.firewallRules ?? [] },
          load_balancers: { loadBalancers: filtered.loadBalancers ?? [] },
          secrets: { secrets: filtered.secrets ?? [] },
          pubsub: { pubsubTopics: filtered.pubsubTopics ?? [] },
          gke: { gkeClusters: filtered.gkeClusters ?? [] },
          bigquery: { bigqueryDatasets: filtered.bigqueryDatasets ?? [] },
        };
        result.gcp = { ...summary, ...(sliceMap[resourceType] ?? {}) };
      }
    }
  }

  if (cloud === "aws" || cloud === "all") {
    const { snapshot, fetchedAt } = await loadStoredAwsSnapshot(userEmail);
    if (!snapshot) {
      result.aws = null;
    } else {
      const summary = summarizeAwsForMcp(snapshot, fetchedAt);
      result.aws = resourceType === "all" ? { ...summary, snapshot } : summary;
    }
  }

  return result;
}

export interface NormalizedMcpFinding {
  id: string;
  cloud: "gcp" | "aws";
  severity: string;
  title: string;
  description: string;
  projectOrAccountId: string;
  resourceName: string;
  resourceType: string;
  remediationHint: string;
}

export async function listCloudFindingsForMcp(
  userEmail: string,
  options: {
    cloud?: "gcp" | "aws" | "all";
    projectId?: string;
    severity?: string;
    limit?: number;
  } = {}
) {
  const cloud = options.cloud ?? "all";
  const severity = options.severity?.trim().toLowerCase() || "all";
  const projectId = options.projectId?.trim() || "";
  const limit = typeof options.limit === "number" && Number.isFinite(options.limit)
    ? Math.min(Math.max(Math.trunc(options.limit), 1), 200)
    : 50;

  const items: NormalizedMcpFinding[] = [];
  let gcpFetchedAt: string | null = null;
  let awsFetchedAt: string | null = null;

  if (cloud === "gcp" || cloud === "all") {
    const { snapshot, fetchedAt } = await loadStoredGcpSnapshot(userEmail);
    gcpFetchedAt = fetchedAt;
    if (snapshot) {
      const gcpFindings: SecurityFinding[] = computeFindings(snapshot);
      for (const f of gcpFindings) {
        items.push({
          id: f.id,
          cloud: "gcp",
          severity: f.severity,
          title: f.title,
          description: f.description,
          projectOrAccountId: f.projectId,
          resourceName: f.resourceName,
          resourceType: f.resourceType,
          remediationHint: f.remediationHint ?? "",
        });
      }
    }
  }

  if (cloud === "aws" || cloud === "all") {
    const { snapshot, fetchedAt } = await loadStoredAwsSnapshot(userEmail);
    awsFetchedAt = fetchedAt;
    if (snapshot) {
      const awsFindings: AwsSecurityFinding[] = computeAwsFindings(snapshot);
      for (const f of awsFindings) {
        items.push({
          id: f.id,
          cloud: "aws",
          severity: f.severity,
          title: f.title,
          description: f.description,
          projectOrAccountId: f.accountId,
          resourceName: f.resourceName,
          resourceType: f.resourceType,
          remediationHint: f.remediationHint ?? "",
        });
      }
    }
  }

  const sevSet = severity === "all"
    ? null
    : new Set(severity.split(",").map((s) => s.trim()).filter(Boolean));

  const filtered = items.filter((item) => {
    if (projectId && item.projectOrAccountId !== projectId) return false;
    if (sevSet && !sevSet.has(item.severity.toLowerCase())) return false;
    return true;
  });

  const severityOrder: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
  filtered.sort((a, b) => (severityOrder[a.severity.toLowerCase()] ?? 9) - (severityOrder[b.severity.toLowerCase()] ?? 9));

  const countsBySeverity = filtered.reduce<Record<string, number>>((acc, f) => {
    const key = f.severity.toLowerCase();
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {});

  return {
    gcpFetchedAt,
    awsFetchedAt,
    total: filtered.length,
    countsBySeverity,
    findings: filtered.slice(0, limit),
  };
}

export async function listAttackPathsForMcp(
  userEmail: string,
  options: {
    projectId?: string;
    severity?: string;
    limit?: number;
  } = {}
) {
  const projectId = options.projectId?.trim() || "";
  const severity = options.severity?.trim().toLowerCase() || "all";
  const limit = typeof options.limit === "number" && Number.isFinite(options.limit)
    ? Math.min(Math.max(Math.trunc(options.limit), 1), 100)
    : 25;

  const { snapshot, fetchedAt } = await loadStoredGcpSnapshot(userEmail);
  if (!snapshot) {
    return { fetchedAt: null, total: 0, attackPaths: [] as AttackPath[] };
  }

  const sevSet = severity === "all"
    ? null
    : new Set(severity.split(",").map((s) => s.trim()).filter(Boolean));

  const paths = computeAttackPaths(snapshot).filter((path) => {
    if (projectId && !path.nodes.some((n) => n.projectId === projectId)) return false;
    if (sevSet && !sevSet.has(path.severity.toLowerCase())) return false;
    return true;
  });

  return {
    fetchedAt,
    total: paths.length,
    attackPaths: paths.slice(0, limit),
  };
}

function filterReportControls(report: ComplianceReport, statusFilter?: string) {
  const target = statusFilter?.trim().toLowerCase() || "all";
  if (target === "all") return report;
  const allowed = new Set(target.split(",").map((s) => s.trim()).filter(Boolean) as ControlStatus[]);
  return {
    ...report,
    categories: report.categories
      .map((cat) => ({
        ...cat,
        controls: cat.controls.filter((c) => allowed.has(c.status)),
      }))
      .filter((cat) => cat.controls.length > 0),
  };
}

export async function getComplianceForMcp(
  userEmail: string,
  options: {
    standard?: "soc2" | "iso27001" | "all";
    cloud?: "gcp" | "aws" | "all";
    status?: string;
  } = {}
) {
  const standard = options.standard ?? "all";
  const cloud = options.cloud ?? "gcp";
  const status = options.status ?? "all";

  const reports: Record<string, unknown> = {};

  if (cloud === "gcp" || cloud === "all") {
    const { snapshot, fetchedAt } = await loadStoredGcpSnapshot(userEmail);
    if (!snapshot) {
      reports.gcp = null;
    } else {
      const gcpReports: Record<string, unknown> = { fetchedAt };
      if (standard === "soc2" || standard === "all") {
        gcpReports.soc2 = filterReportControls(runSoc2(snapshot), status);
      }
      if (standard === "iso27001" || standard === "all") {
        gcpReports.iso27001 = filterReportControls(runIso27001(snapshot), status);
      }
      reports.gcp = gcpReports;
    }
  }

  if (cloud === "aws" || cloud === "all") {
    const { snapshot, fetchedAt } = await loadStoredAwsSnapshot(userEmail);
    if (!snapshot) {
      reports.aws = null;
    } else {
      const awsReports: Record<string, unknown> = { fetchedAt };
      if (standard === "soc2" || standard === "all") {
        awsReports.soc2 = filterReportControls(runAwsSoc2(snapshot), status);
      }
      if (standard === "iso27001" || standard === "all") {
        awsReports.iso27001 = filterReportControls(runAwsIso27001(snapshot), status);
      }
      reports.aws = awsReports;
    }
  }

  return reports;
}

export async function triggerGcpScanForMcp(userEmail: string) {
  const gcpCreds = await getUserCloudCredentials(userEmail, "gcp");
  const adcEnabled = isGcpAdcEnabled();
  if (!gcpCreds && !adcEnabled) {
    throw new Error("No GCP credentials configured. Enable GCP_USE_ADC=true or save a service account key.");
  }
  const credentialMode = gcpCreds?.serviceAccountKey ? "service_account" : "adc";
  const snapshot = await fetchGcpSnapshot({
    serviceAccountKey: gcpCreds?.serviceAccountKey as string | undefined,
    useAdc: credentialMode === "adc",
  });

  await ensureGcpSnapshotTable();
  await sql`
    INSERT INTO user_snapshots (user_email, snapshot, fetched_at)
    VALUES (${userEmail}, ${JSON.stringify(snapshot)}, NOW())
    ON CONFLICT (user_email) DO UPDATE
      SET snapshot = EXCLUDED.snapshot,
          fetched_at = EXCLUDED.fetched_at
  `;

  return {
    ok: true,
    credentialMode,
    ...summarizeGcpForMcp(snapshot, snapshot.fetchedAt),
  };
}

function sortContainerScanResults(results: ImageScanResult[]): ImageScanResult[] {
  return [...results].sort((a, b) => {
    if (b.summary.critical !== a.summary.critical) return b.summary.critical - a.summary.critical;
    if (b.summary.high !== a.summary.high) return b.summary.high - a.summary.high;
    if (b.summary.medium !== a.summary.medium) return b.summary.medium - a.summary.medium;
    if (b.summary.low !== a.summary.low) return b.summary.low - a.summary.low;
    return b.vulnerabilities.length - a.vulnerabilities.length;
  });
}

export async function listContainerScansForMcp(
  userEmail: string,
  options: {
    cloud?: "gcp" | "aws" | "ghcr" | "dockerhub" | "all";
    projectId?: string;
    severity?: string;
    includeClean?: boolean;
    limit?: number;
  } = {}
) {
  const cloud = options.cloud ?? "all";
  const projectId = options.projectId?.trim() || "";
  const severity = options.severity?.trim().toLowerCase() || "all";
  const includeClean = options.includeClean ?? false;
  const limit =
    typeof options.limit === "number" && Number.isFinite(options.limit)
      ? Math.min(Math.max(Math.trunc(options.limit), 1), 100)
      : 50;

  resetGcpScanWarnings();

  const wantsGcp = cloud === "gcp" || cloud === "all";
  const wantsAws = cloud === "aws" || cloud === "all";
  const wantsGhcr = cloud === "ghcr" || cloud === "all";
  const wantsDockerHub = cloud === "dockerhub" || cloud === "all";

  const trivyAvailable = wantsGcp ? await isTrivyAvailable() : false;
  const skipContainerAnalysis =
    trivyAvailable && process.env.GCP_ENABLE_CONTAINER_ANALYSIS !== "true";

  const gcpCtx = wantsGcp ? await resolveGcpContainerScanContext({ email: userEmail }) : null;
  const gcpProjects = gcpCtx?.projectIds ?? [];

  const [gcpResults, awsResults, ghcrResults, dockerHubResults] = await Promise.all([
    wantsGcp && gcpCtx?.authMode && gcpProjects.length > 0
      ? Promise.all(
          gcpProjects
            .filter((pid) => !projectId || pid === projectId)
            .map((pid) =>
              skipContainerAnalysis
                ? getGcpContainerVulnerabilities(pid, { skipContainerAnalysis: true })
                : getGcpContainerVulnerabilities(pid)
            )
        ).then((lists) => mergeCachedTrivyScans(lists.flat()))
      : Promise.resolve([] as ImageScanResult[]),
    wantsAws
      ? Promise.all(getAwsRegions().map((r) => getAwsContainerVulnerabilities(r))).then((lists) => lists.flat())
      : Promise.resolve([] as ImageScanResult[]),
    wantsGhcr ? getGhcrVulnerabilities(userEmail) : Promise.resolve([] as ImageScanResult[]),
    wantsDockerHub ? getDockerHubVulnerabilities(userEmail) : Promise.resolve([] as ImageScanResult[]),
  ]);

  const sevSet =
    severity === "all"
      ? null
      : new Set(severity.split(",").map((s) => s.trim()).filter(Boolean));

  const allSorted = sortContainerScanResults([
    ...gcpResults,
    ...awsResults,
    ...ghcrResults,
    ...dockerHubResults,
  ]).filter((img) => {
    if (projectId && img.accountId !== projectId) return false;
    if (sevSet) {
      return img.vulnerabilities.some((v) => sevSet.has(v.severity.toLowerCase()));
    }
    if (!includeClean && img.scanStatus === "clean" && img.vulnerabilities.length === 0) {
      return false;
    }
    return true;
  });

  const totalBySeverity = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const img of allSorted) {
    totalBySeverity.critical += img.summary.critical;
    totalBySeverity.high += img.summary.high;
    totalBySeverity.medium += img.summary.medium;
    totalBySeverity.low += img.summary.low;
  }

  const images = allSorted.slice(0, limit).map((img) => {
    const filteredVulns = sevSet
      ? img.vulnerabilities.filter((v) => sevSet.has(v.severity.toLowerCase()))
      : img.vulnerabilities;
    const cappedVulns = filteredVulns.slice(0, 100);
    return {
      imageRef: img.imageRef,
      imageName: img.imageName,
      cloud: img.cloud,
      accountId: img.accountId,
      scanner: img.scanner ?? null,
      scanStatus: img.scanStatus ?? null,
      scannedAt: img.scannedAt,
      summary: img.summary,
      vulnerabilities: cappedVulns,
      vulnerabilitiesTruncated: filteredVulns.length > cappedVulns.length,
    };
  });

  const warnings = getGcpScanWarnings().filter(
    (w) =>
      !(
        trivyAvailable &&
        w.service === "containeranalysis" &&
        (w.code === "permission_denied" || w.code === "api_not_enabled")
      )
  );

  return {
    totalImages: allSorted.length,
    totalBySeverity,
    trivyAvailable,
    gcpProjects,
    warnings,
    scannedAt: new Date().toISOString(),
    images,
  };
}

export async function triggerContainerScanForMcp(
  userEmail: string,
  options: {
    imageRefs?: string[];
    force?: boolean;
  } = {}
) {
  const available = await isTrivyAvailable();
  if (!available) {
    throw new Error("Trivy binary is not available in this server runtime.");
  }

  const ctx = await resolveGcpContainerScanContext({ email: userEmail });
  if (!ctx.authMode || ctx.projectIds.length === 0) {
    throw new Error("No GCP credentials or projects configured to scan.");
  }

  const gcpLists = await Promise.all(
    ctx.projectIds.map((pid) => getGcpContainerVulnerabilities(pid, { skipContainerAnalysis: true }))
  );
  const allGcpImages = gcpLists.flat();
  const byNormRef = new Map<string, ImageScanResult>();
  for (const img of allGcpImages) {
    byNormRef.set(normalizeImageUri(img.imageRef), img);
  }

  const requestedRefs = (options.imageRefs ?? []).map((r) => r.trim()).filter(Boolean);
  let targets: ImageScanResult[];
  if (requestedRefs.length > 0) {
    targets = [];
    const seen = new Set<string>();
    for (const ref of requestedRefs) {
      const norm = normalizeImageUri(ref);
      if (seen.has(norm)) continue;
      seen.add(norm);
      const match = byNormRef.get(norm);
      if (match) targets.push(match);
    }
  } else {
    targets = allGcpImages.filter((img) => img.scanStatus === "unscanned");
  }

  targets = targets.slice(0, MAX_SCAN_API_BATCH);
  const cachedMap = options.force
    ? new Map()
    : await getCachedContainerScans(targets.map((t) => t.imageRef));

  const accessToken = await getGcpAccessToken();
  const scanned: Array<{
    imageRef: string;
    accountId: string;
    scanStatus: string;
    summary: ImageScanResult["summary"];
  }> = [];
  const skipped: Array<{ imageRef: string; reason: string }> = [];
  const errors: Array<{ imageRef: string; error: string }> = [];

  for (const target of targets) {
    const norm = normalizeImageUri(target.imageRef);
    const cached = cachedMap.get(norm);
    if (cached) {
      if (cached.scanner === NON_IMAGE_ARTIFACT_SCANNER) {
        skipped.push({
          imageRef: target.imageRef,
          reason: "Non-container OCI artifact (cached)",
        });
        continue;
      }
      scanned.push({
        imageRef: target.imageRef,
        accountId: target.accountId,
        scanStatus: cached.vulnerabilities.length > 0 ? "scanned" : "clean",
        summary: cached.summary,
      });
      continue;
    }

    try {
      const trivyOut = await scanImageWithTrivy({
        imageRef: target.imageRef,
        accessToken,
      });
      await saveCachedContainerScan({
        imageRef: norm,
        cloud: "gcp",
        accountId: target.accountId,
        scanner: "trivy",
        vulnerabilities: trivyOut.vulnerabilities,
        summary: trivyOut.summary,
        scannedAt: trivyOut.scannedAt,
      });
      scanned.push({
        imageRef: target.imageRef,
        accountId: target.accountId,
        scanStatus: trivyOut.vulnerabilities.length > 0 ? "scanned" : "clean",
        summary: trivyOut.summary,
      });
    } catch (err) {
      const artifactType =
        typeof extractUnsupportedArtifactType === "function"
          ? extractUnsupportedArtifactType(err)
          : null;
      if (artifactType) {
        await saveCachedContainerScan({
          imageRef: norm,
          cloud: "gcp",
          accountId: target.accountId,
          scanner: NON_IMAGE_ARTIFACT_SCANNER,
          vulnerabilities: [],
          summary: { critical: 0, high: 0, medium: 0, low: 0, negligible: 0 },
          scannedAt: new Date().toISOString(),
        });
        skipped.push({
          imageRef: target.imageRef,
          reason: `Non-container OCI artifact (${artifactType})`,
        });
        continue;
      }

      const msg =
        typeof formatTrivyError === "function"
          ? formatTrivyError(err)
          : err instanceof Error
            ? err.message
            : String(err);
      errors.push({
        imageRef: target.imageRef,
        error: msg || "Trivy scan failed",
      });
    }
  }

  return {
    scannedCount: scanned.length,
    skippedCount: skipped.length,
    errorCount: errors.length,
    scanned,
    skipped,
    errors,
  };
}
