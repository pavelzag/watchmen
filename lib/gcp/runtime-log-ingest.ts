import crypto from "node:crypto";
import { google } from "googleapis";
import {
  applyRuntimeDecision,
  classifySourceIp,
  classifySuspiciousRequest,
  groupRuntimeEventBursts,
  isProbeExposedOrError,
  type KnownAttackVectorId,
  type RuntimeRequestEvent,
  type RuntimeSecurityRule,
  type RuntimeSecuritySeverity,
} from "@/lib/runtime-security";
import {
  getRuntimeSecurityRulesForEvaluation,
  saveRuntimeRequestEventsBatch,
  upsertRuntimeLogSyncState,
} from "@/lib/runtime-security-store";
import { resolveGcpContainerScanContext } from "@/lib/gcp/container-scan-auth";
import { ensureGcpSnapshotTable, sql } from "@/lib/db";

export type GcpLogLookback = "1h" | "24h" | "7d" | "14d";

const LOOKBACK_MS: Record<GcpLogLookback, number> = {
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "14d": 14 * 24 * 60 * 60 * 1000,
};

const SEVERITY_RANK: Record<RuntimeSecuritySeverity, number> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

const COUNTRY_CENTROIDS: Record<string, { lat: number; lon: number; name: string }> = {
  AE: { lat: 24.4539, lon: 54.3773, name: "United Arab Emirates" },
  AR: { lat: -34.6037, lon: -58.3816, name: "Argentina" },
  AT: { lat: 48.2082, lon: 16.3738, name: "Austria" },
  AU: { lat: -33.8688, lon: 151.2093, name: "Australia" },
  BE: { lat: 50.8503, lon: 4.3517, name: "Belgium" },
  BG: { lat: 42.6977, lon: 23.3219, name: "Bulgaria" },
  BR: { lat: -23.5505, lon: -46.6333, name: "Brazil" },
  CA: { lat: 43.6532, lon: -79.3832, name: "Canada" },
  CH: { lat: 47.3769, lon: 8.5417, name: "Switzerland" },
  CN: { lat: 39.9042, lon: 116.4074, name: "China" },
  CO: { lat: 4.711, lon: -74.0721, name: "Colombia" },
  CZ: { lat: 50.0755, lon: 14.4378, name: "Czechia" },
  DE: { lat: 50.1109, lon: 8.6821, name: "Germany" },
  DK: { lat: 55.6761, lon: 12.5683, name: "Denmark" },
  DZ: { lat: 36.7538, lon: 3.0588, name: "Algeria" },
  EG: { lat: 30.0444, lon: 31.2357, name: "Egypt" },
  ES: { lat: 40.4168, lon: -3.7038, name: "Spain" },
  FI: { lat: 60.1699, lon: 24.9384, name: "Finland" },
  FR: { lat: 48.8566, lon: 2.3522, name: "France" },
  GB: { lat: 51.5074, lon: -0.1278, name: "United Kingdom" },
  HK: { lat: 22.3193, lon: 114.1694, name: "Hong Kong" },
  ID: { lat: -6.2088, lon: 106.8456, name: "Indonesia" },
  IE: { lat: 53.3498, lon: -6.2603, name: "Ireland" },
  IL: { lat: 32.0853, lon: 34.7818, name: "Israel" },
  IN: { lat: 19.076, lon: 72.8777, name: "India" },
  IT: { lat: 41.9028, lon: 12.4964, name: "Italy" },
  JP: { lat: 35.6762, lon: 139.6503, name: "Japan" },
  KR: { lat: 37.5665, lon: 126.978, name: "South Korea" },
  LT: { lat: 54.6872, lon: 25.2797, name: "Lithuania" },
  MA: { lat: 33.5731, lon: -7.5898, name: "Morocco" },
  MD: { lat: 47.0105, lon: 28.8638, name: "Moldova" },
  MX: { lat: 19.4326, lon: -99.1332, name: "Mexico" },
  NG: { lat: 6.5244, lon: 3.3792, name: "Nigeria" },
  NL: { lat: 52.3676, lon: 4.9041, name: "Netherlands" },
  NO: { lat: 59.9139, lon: 10.7522, name: "Norway" },
  NZ: { lat: -36.8485, lon: 174.7633, name: "New Zealand" },
  PE: { lat: -12.0464, lon: -77.0428, name: "Peru" },
  PL: { lat: 52.2297, lon: 21.0122, name: "Poland" },
  PT: { lat: 38.7223, lon: -9.1393, name: "Portugal" },
  RO: { lat: 44.4268, lon: 26.1025, name: "Romania" },
  RU: { lat: 55.7558, lon: 37.6173, name: "Russia" },
  SE: { lat: 59.3293, lon: 18.0686, name: "Sweden" },
  SG: { lat: 1.3521, lon: 103.8198, name: "Singapore" },
  TH: { lat: 13.7563, lon: 100.5018, name: "Thailand" },
  TR: { lat: 41.0082, lon: 28.9784, name: "Turkey" },
  UA: { lat: 50.4501, lon: 30.5234, name: "Ukraine" },
  US: { lat: 37.7749, lon: -122.4194, name: "United States" },
  VN: { lat: 10.8231, lon: 106.6297, name: "Vietnam" },
  ZA: { lat: -26.2041, lon: 28.0473, name: "South Africa" },
};

export interface RawCloudRunLogEntry {
  insertId?: string | null;
  timestamp?: string | null;
  receiveTimestamp?: string | null;
  resource?: {
    type?: string | null;
    labels?: Record<string, string | null | undefined> | null;
  } | null;
  httpRequest?: {
    requestMethod?: string | null;
    requestUrl?: string | null;
    status?: number | string | null;
    remoteIp?: string | null;
    userAgent?: string | null;
    referer?: string | null;
    latency?: string | null;
  } | null;
}

export interface CountryHintEntry {
  tsMs: number;
  service: string;
  path: string;
  country: string;
}

export function isGcpAlbProxyIp(ip: string | undefined): boolean {
  if (!ip) return false;
  const cleaned = ip.trim().toLowerCase().replace(/^\[|\]$/g, "");
  // GCP Regional External ALB -> Cloud Run serverless NEG forwards over ULA IPv6 (e.g. fda3:e722:...)
  return /^(fc|fd)[0-9a-f]{2}:/i.test(cleaned);
}

export function parseRequestUrl(rawUrl: string | undefined): { host?: string; path: string } {
  if (!rawUrl || !rawUrl.trim()) return { path: "/" };
  const trimmed = rawUrl.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return {
        host: parsed.hostname || undefined,
        path: `${parsed.pathname || "/"}${parsed.search || ""}`,
      };
    } catch {
      return { path: trimmed };
    }
  }
  return { path: trimmed.startsWith("/") ? trimmed : `/${trimmed}` };
}

export function countryCodeToGeo(countryCode: string | undefined): RuntimeRequestEvent["sourceGeo"] | undefined {
  if (!countryCode) return undefined;
  const code = countryCode.trim().toUpperCase();
  const entry = COUNTRY_CENTROIDS[code];
  if (!entry) return undefined;
  return {
    lat: entry.lat,
    lon: entry.lon,
    country: code,
    region: entry.name,
  };
}

export function isIgnoredCloudRunRequest(entry: RawCloudRunLogEntry): boolean {
  const hr = entry.httpRequest;
  if (!hr) return true;

  const ua = (hr.userAgent ?? "").trim();
  const uaLower = ua.toLowerCase();
  const method = (hr.requestMethod ?? "").trim().toUpperCase();
  const status = hr.status !== undefined && hr.status !== null ? Number(hr.status) : undefined;
  const { path } = parseRequestUrl(hr.requestUrl ?? undefined);
  const pathOnly = path.split("?")[0].toLowerCase();

  if (uaLower.includes("googlestackdrivermonitoring-uptimechecks")) return true;
  if (uaLower.includes("google-cloud-scheduler") && pathOnly === "/tick") return true;
  if (uaLower.startsWith("opencode/") && pathOnly.startsWith("/mcp")) return true;
  if (uaLower.startsWith("github-hookshot/") && status !== undefined && status < 400) return true;
  if (pathOnly === "/healthz" || pathOnly === "/health") return true;
  if (method === "OPTIONS" && status === 204) return true;
  if (method === "POST" && pathOnly === "/_e" && status === 204) return true;
  if (pathOnly === "/__deploy-smoke-missing__") return true;

  return false;
}

const BENIGN_BROWSER_404_PATHS = new Set([
  "/favicon.ico",
  "/apple-touch-icon.png",
  "/apple-touch-icon-precomposed.png",
  "/_vercel/insights/script.js",
  "/_vercel/speed-insights/script.js",
]);

export function isCandidateSuspiciousCloudRunLog(entry: RawCloudRunLogEntry): boolean {
  if (isIgnoredCloudRunRequest(entry)) return false;

  const hr = entry.httpRequest;
  if (!hr) return false;

  const method = (hr.requestMethod ?? "GET").trim().toUpperCase();
  const status = hr.status !== undefined && hr.status !== null && Number.isFinite(Number(hr.status))
    ? Number(hr.status)
    : undefined;
  const ua = hr.userAgent ?? undefined;
  const { host, path } = parseRequestUrl(hr.requestUrl ?? undefined);
  const pathOnly = path.split("?")[0].toLowerCase();

  const classification = classifySuspiciousRequest({
    method,
    path,
    userAgent: ua,
    host,
    statusCode: status,
  });

  if (classification.matchedVectors.length > 0) {
    return true;
  }

  if (status !== undefined && status >= 400) {
    if (BENIGN_BROWSER_404_PATHS.has(pathOnly)) {
      return false;
    }
    return true;
  }

  if (method === "PUT" || method === "DELETE" || method === "PATCH") {
    return true;
  }

  return false;
}

function findCorrelatedCountry(
  hints: CountryHintEntry[] | undefined,
  service: string | undefined,
  path: string,
  tsMs: number,
): string | undefined {
  if (!hints || hints.length === 0 || Number.isNaN(tsMs)) return undefined;
  const pathOnly = path.split("?")[0];
  let best: { country: string; delta: number } | null = null;
  for (const hint of hints) {
    if (service && hint.service && hint.service !== service) continue;
    if (hint.path !== pathOnly && hint.path !== path) continue;
    const delta = Math.abs(hint.tsMs - tsMs);
    if (delta <= 3_000 && (!best || delta < best.delta)) {
      best = { country: hint.country, delta };
    }
  }
  return best?.country;
}

export function normalizeCloudRunLogEntry(
  entry: RawCloudRunLogEntry,
  projectId: string,
  rules: RuntimeSecurityRule[],
  countryHints?: CountryHintEntry[],
): RuntimeRequestEvent | null {
  if (!isCandidateSuspiciousCloudRunLog(entry)) return null;

  const hr = entry.httpRequest!;
  const ts = entry.timestamp ?? entry.receiveTimestamp ?? new Date().toISOString();
  const tsMs = Date.parse(ts);
  const method = (hr.requestMethod ?? "GET").trim().toUpperCase();
  const statusCode = hr.status !== undefined && hr.status !== null && Number.isFinite(Number(hr.status))
    ? Number(hr.status)
    : undefined;
  const { host, path } = parseRequestUrl(hr.requestUrl ?? undefined);
  const sourceIp = hr.remoteIp?.trim() || undefined;
  const isProxiedIp = isGcpAlbProxyIp(sourceIp);
  const sourceIpClass = classifySourceIp(sourceIp);
  const userAgent = hr.userAgent?.trim() || undefined;
  const serviceName = entry.resource?.labels?.service_name?.trim() || undefined;
  const revisionName = entry.resource?.labels?.revision_name?.trim() || undefined;

  const correlatedCountry = findCorrelatedCountry(countryHints, serviceName, path, tsMs);
  const sourceGeo = countryCodeToGeo(correlatedCountry);

  const rawInsertId = entry.insertId?.trim();
  const deterministicSuffix = rawInsertId
    ? rawInsertId.replace(/[^a-zA-Z0-9._-]/g, "_")
    : crypto
      .createHash("sha256")
      .update(`${projectId}|${serviceName ?? ""}|${ts}|${method}|${path}|${sourceIp ?? ""}|${statusCode ?? ""}`)
      .digest("hex")
      .slice(0, 20);
  const id = `gcp-cr-${projectId}-${deterministicSuffix}`;

  const evaluated = applyRuntimeDecision(
    {
      id,
      ts,
      sourceIp,
      sourceIpClass,
      sourceGeo,
      isProxiedIp,
      method,
      path,
      host,
      projectId,
      userAgent,
      sourceKind: "cloud_run_log",
      sourceEventId: rawInsertId || undefined,
      statusCode,
      destinationService: serviceName,
      destinationNamespace: projectId,
      destinationWorkload: revisionName,
    },
    rules,
  );

  const classification = classifySuspiciousRequest({
    method,
    path,
    userAgent,
    host,
    statusCode,
  });

  const attackCategory: KnownAttackVectorId | undefined = classification.primaryCategory;
  const reasons = [...new Set([...(evaluated.reasons ?? []), ...classification.reasons])];

  let highestSeverity = evaluated.highestSeverity;
  if (
    classification.severity
    && (!highestSeverity || SEVERITY_RANK[classification.severity] > SEVERITY_RANK[highestSeverity])
  ) {
    highestSeverity = classification.severity;
  }

  let decision = evaluated.decision;
  if (decision === "allow" && (classification.matchedVectors.length > 0 || (statusCode !== undefined && statusCode >= 400))) {
    decision = classification.escalatedToCritical ? "would_block" : "flagged";
  }

  const matchedRuleIds = [...evaluated.matchedRuleIds];
  if (matchedRuleIds.length === 0 && attackCategory) {
    matchedRuleIds.push(`builtin:${attackCategory}`);
  }

  if (reasons.length === 0 && statusCode !== undefined && statusCode >= 400) {
    reasons.push(`HTTP ${statusCode} on ${host ?? serviceName ?? "service"}${path}`);
    if (!highestSeverity) {
      highestSeverity = statusCode >= 500 ? "high" : "low";
    }
  }

  return {
    ...evaluated,
    attackCategory,
    decision,
    matchedRuleIds,
    reasons,
    highestSeverity,
  };
}

export function parseExcludedCloudRunServices(
  exclusions: Array<{ name?: string | null; filter?: string | null; disabled?: boolean | null }>,
): string[] {
  const excluded = new Set<string>();
  for (const exc of exclusions) {
    if (exc.disabled) continue;
    const filter = exc.filter ?? "";
    if (!filter.includes("run.googleapis.com/requests")) continue;
    const match = filter.match(/resource\.labels\.service_name\s*=\s*"([^"]+)"/);
    if (match?.[1]) {
      excluded.add(match[1]);
    }
  }
  return [...excluded].sort();
}

async function getSnapshotProjectIdsForSync(userEmail: string): Promise<string[]> {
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

export interface GcpRuntimeLogSyncProjectResult {
  projectId: string;
  status: "ok" | "error";
  entriesScanned: number;
  eventsIngested: number;
  criticalProbeHits: number;
  excludedServices: string[];
  error?: string;
}

export interface GcpRuntimeLogSyncResult {
  lookback: GcpLogLookback;
  since: string;
  projectsSynced: string[];
  entriesScanned: number;
  eventsIngested: number;
  burstsDetected: number;
  criticalProbeHits: number;
  excludedServicesByProject: Record<string, string[]>;
  projectResults: GcpRuntimeLogSyncProjectResult[];
}

export async function syncGcpSuspiciousRequests(options: {
  userEmail: string;
  accessToken?: unknown;
  projectIds?: string[];
  lookback?: GcpLogLookback;
  maxEntriesPerProject?: number;
}): Promise<GcpRuntimeLogSyncResult> {
  const lookback: GcpLogLookback =
    options.lookback && options.lookback in LOOKBACK_MS ? options.lookback : "24h";
  const since = new Date(Date.now() - LOOKBACK_MS[lookback]).toISOString();
  const maxEntriesPerProject = Math.min(Math.max(options.maxEntriesPerProject ?? 1200, 50), 2500);

  const authCtx = await resolveGcpContainerScanContext({
    email: options.userEmail,
    accessToken: options.accessToken,
  });

  if (!authCtx.authMode) {
    throw new Error("No GCP credentials configured for Cloud Logging sync.");
  }

  const snapshotProjects = await getSnapshotProjectIdsForSync(options.userEmail);
  const discoveredProjects = [...new Set([...snapshotProjects, ...authCtx.projectIds])];
  const targetProjects =
    options.projectIds && options.projectIds.length > 0
      ? options.projectIds.filter((p) => typeof p === "string" && p.trim().length > 0)
      : discoveredProjects;

  if (targetProjects.length === 0) {
    return {
      lookback,
      since,
      projectsSynced: [],
      entriesScanned: 0,
      eventsIngested: 0,
      burstsDetected: 0,
      criticalProbeHits: 0,
      excludedServicesByProject: {},
      projectResults: [],
    };
  }

  const rules = await getRuntimeSecurityRulesForEvaluation(options.userEmail);
  const logging = google.logging("v2");

  const allNormalizedEvents: RuntimeRequestEvent[] = [];
  const excludedServicesByProject: Record<string, string[]> = {};
  const projectResults: GcpRuntimeLogSyncProjectResult[] = [];

  await Promise.all(
    targetProjects.map(async (projectId) => {
      try {
        // 1. Check logging exclusions (best effort) so we can surface services with excluded request logs.
        let excludedServices: string[] = [];
        try {
          const excRes = await logging.projects.exclusions.list({
            parent: `projects/${projectId}`,
          });
          excludedServices = parseExcludedCloudRunServices(excRes.data.exclusions ?? []);
        } catch {
          // Caller may have logging.viewer without config read permissions; ignore gracefully.
        }
        if (excludedServices.length > 0) {
          excludedServicesByProject[projectId] = excludedServices;
        }

        // 2. Fetch SITE_PAGE_VIEW hints (optional country correlation for ALB-proxied site-gateway logs).
        const countryHints: CountryHintEntry[] = [];
        try {
          const geoRes = await logging.entries.list({
            requestBody: {
              resourceNames: [`projects/${projectId}`],
              filter: [
                `resource.type="cloud_run_revision"`,
                `jsonPayload.event="SITE_PAGE_VIEW"`,
                `jsonPayload.status>=400`,
                `timestamp>="${since}"`,
              ].join(" AND "),
              orderBy: "timestamp desc",
              pageSize: 500,
            },
          });
          for (const e of geoRes.data.entries ?? []) {
            const payload = e.jsonPayload as Record<string, unknown> | undefined;
            const country = typeof payload?.country === "string" ? payload.country : undefined;
            const path = typeof payload?.path === "string" ? payload.path : undefined;
            const tsMs = Date.parse(e.timestamp ?? e.receiveTimestamp ?? "");
            const service = (e.resource?.labels as Record<string, string> | undefined)?.service_name ?? "";
            if (country && path && !Number.isNaN(tsMs)) {
              countryHints.push({ tsMs, service, path, country });
            }
          }
        } catch {
          // Optional enrichment; never block sync.
        }

        // 3. Fetch Cloud Run request logs (paginated, filtered to candidate suspicious traffic).
        const requestFilter = [
          `resource.type="cloud_run_revision"`,
          `log_id("run.googleapis.com/requests")`,
          `timestamp>="${since}"`,
          `(httpRequest.status>=400 OR httpRequest.requestMethod!="GET")`,
          `NOT httpRequest.userAgent:"GoogleStackdriverMonitoring-UptimeChecks"`,
          `NOT httpRequest.userAgent:"Google-Cloud-Scheduler"`,
          `NOT httpRequest.userAgent:"GitHub-Hookshot"`,
          `NOT httpRequest.userAgent:"opencode/"`,
          `NOT (httpRequest.requestMethod="POST" AND httpRequest.status=204)`,
        ].join(" AND ");

        const rawEntries: RawCloudRunLogEntry[] = [];
        let pageToken: string | undefined;
        while (rawEntries.length < maxEntriesPerProject) {
          const pageSize = Math.min(500, maxEntriesPerProject - rawEntries.length);
          const res = await logging.entries.list({
            requestBody: {
              resourceNames: [`projects/${projectId}`],
              filter: requestFilter,
              orderBy: "timestamp desc",
              pageSize,
              pageToken,
            },
          });
          const batch = (res.data.entries ?? []) as RawCloudRunLogEntry[];
          rawEntries.push(...batch);
          pageToken = res.data.nextPageToken ?? undefined;
          if (!pageToken || batch.length === 0) break;
        }

        const normalized: RuntimeRequestEvent[] = [];
        for (const entry of rawEntries) {
          const ev = normalizeCloudRunLogEntry(entry, projectId, rules, countryHints);
          if (ev) normalized.push(ev);
        }

        await saveRuntimeRequestEventsBatch(options.userEmail, normalized);

        const newestTs = normalized.length > 0 ? normalized[0].ts : null;
        const criticalHits = normalized.filter((e) => isProbeExposedOrError(e)).length;

        await upsertRuntimeLogSyncState(options.userEmail, {
          projectId,
          lastEntryTs: newestTs,
          eventsIngested: normalized.length,
          status: "ok",
          error: null,
          excludedServices,
        });

        allNormalizedEvents.push(...normalized);
        projectResults.push({
          projectId,
          status: "ok",
          entriesScanned: rawEntries.length,
          eventsIngested: normalized.length,
          criticalProbeHits: criticalHits,
          excludedServices,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await upsertRuntimeLogSyncState(options.userEmail, {
          projectId,
          eventsIngested: 0,
          status: "error",
          error: message,
        }).catch(() => undefined);

        projectResults.push({
          projectId,
          status: "error",
          entriesScanned: 0,
          eventsIngested: 0,
          criticalProbeHits: 0,
          excludedServices: [],
          error: message,
        });
      }
    }),
  );

  const bursts = groupRuntimeEventBursts(allNormalizedEvents);
  const criticalProbeHits = allNormalizedEvents.filter((e) => isProbeExposedOrError(e)).length;

  return {
    lookback,
    since,
    projectsSynced: projectResults.filter((r) => r.status === "ok").map((r) => r.projectId),
    entriesScanned: projectResults.reduce((sum, r) => sum + r.entriesScanned, 0),
    eventsIngested: allNormalizedEvents.length,
    burstsDetected: bursts.length,
    criticalProbeHits,
    excludedServicesByProject,
    projectResults,
  };
}
