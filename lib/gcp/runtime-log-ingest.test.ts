import {
  classifySuspiciousRequest,
  DEFAULT_RUNTIME_SECURITY_RULES,
  groupRuntimeEventBursts,
  isProbeExposedOrError,
  type RuntimeRequestEvent,
} from "@/lib/runtime-security";
import {
  isCandidateSuspiciousCloudRunLog,
  isGcpAlbProxyIp,
  normalizeCloudRunLogEntry,
  parseExcludedCloudRunServices,
  type CountryHintEntry,
  type RawCloudRunLogEntry,
} from "./runtime-log-ingest";

describe("GCP Cloud Run suspicious request ingestion & classification", () => {
  it("identifies GCP Regional ALB proxy IPv6 addresses", () => {
    expect(isGcpAlbProxyIp("fda3:e722:ac3:cc00:2ab:349d:224c:c200")).toBe(true);
    expect(isGcpAlbProxyIp("fc00::1")).toBe(true);
    expect(isGcpAlbProxyIp("34.159.48.143")).toBe(false);
    expect(isGcpAlbProxyIp("2001:ee0:4b49:8950::1")).toBe(false);
  });

  it("ignores health checks, Cloud Scheduler ticks, analytics beacons, and benign browser favicons", () => {
    const uptimeCheck: RawCloudRunLogEntry = {
      insertId: "u1",
      timestamp: "2026-12-12T13:45:01Z",
      httpRequest: {
        requestMethod: "GET",
        requestUrl: "https://portal.acme.example/",
        status: 401,
        remoteIp: "fda3:e722:ac3:cc00:1c1:caaf:23e9:ceab",
        userAgent: "GoogleStackdriverMonitoring-UptimeChecks(https://cloud.google.com/monitoring)",
      },
    };
    const analyticsBeacon: RawCloudRunLogEntry = {
      insertId: "a1",
      timestamp: "2026-12-12T12:21:47Z",
      httpRequest: {
        requestMethod: "POST",
        requestUrl: "https://app.acme.example/_e",
        status: 204,
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/148.0.0.0 Safari/537.36",
      },
    };
    const vercelLeftover: RawCloudRunLogEntry = {
      insertId: "v1",
      timestamp: "2026-12-12T13:34:55Z",
      httpRequest: {
        requestMethod: "GET",
        requestUrl: "https://portal.acme.example/_vercel/insights/script.js",
        status: 404,
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/158.0.0.0 Safari/537.36",
      },
    };

    expect(isCandidateSuspiciousCloudRunLog(uptimeCheck)).toBe(false);
    expect(isCandidateSuspiciousCloudRunLog(analyticsBeacon)).toBe(false);
    expect(isCandidateSuspiciousCloudRunLog(vercelLeftover)).toBe(false);
  });

  it("classifies real-world secret, actuator, CMS, API recon, scanner UA, direct IP, and contact scraper probes", () => {
    expect(
      classifySuspiciousRequest({
        method: "GET",
        host: "app.acme.example",
        path: "/2022/.env",
        statusCode: 404,
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      }),
    ).toMatchObject({
      primaryCategory: "sensitive_file_probe",
      severity: "high",
      escalatedToCritical: false,
    });

    expect(
      classifySuspiciousRequest({
        method: "GET",
        host: "app.acme.example",
        path: "/db_backup.sql.gz",
        statusCode: 404,
      }).primaryCategory,
    ).toBe("sensitive_file_probe");

    expect(
      classifySuspiciousRequest({
        method: "GET",
        host: "app.acme.example",
        path: "/actuator/heapdump",
        statusCode: 404,
      }).primaryCategory,
    ).toBe("spring_actuator_probe");

    expect(
      classifySuspiciousRequest({
        method: "GET",
        host: "portal.acme.example",
        path: "/wp-json/gravitysmtp/v1/tests/mock-data",
        statusCode: 404,
      }).primaryCategory,
    ).toBe("cms_exploit_probe");

    expect(
      classifySuspiciousRequest({
        method: "GET",
        host: "35.246.183.203",
        path: "/Bin/ScreenConnect.ClientSetup.msi?e=Access&y=Guest",
        statusCode: 404,
      }).primaryCategory,
    ).toBe("cms_exploit_probe");

    expect(
      classifySuspiciousRequest({
        method: "GET",
        host: "portal.acme.example",
        path: "/v0/management/config",
        statusCode: 404,
        userAgent: "python-requests/2.34.2",
      }).primaryCategory,
    ).toBe("api_recon_probe");

    expect(
      classifySuspiciousRequest({
        method: "GET",
        host: "34.107.78.251",
        path: "/",
        statusCode: 404,
        userAgent: "masscan-fp/1.0",
      }).primaryCategory,
    ).toBe("scanner_user_agent");

    expect(
      classifySuspiciousRequest({
        method: "GET",
        host: "app.acme.example",
        path: "/contact-us",
        statusCode: 404,
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/120.0.0.0 Safari/537.36",
      }).primaryCategory,
    ).toBe("contact_scraper");
  });

  it("escalates severity to critical when a security probe returns 200 or 500", () => {
    const exposed = classifySuspiciousRequest({
      method: "GET",
      host: "app.acme.example",
      path: "/.env",
      statusCode: 200,
    });
    expect(exposed.severity).toBe("critical");
    expect(exposed.escalatedToCritical).toBe(true);

    const serverErr = classifySuspiciousRequest({
      method: "GET",
      host: "app.acme.example",
      path: "/actuator/env",
      statusCode: 500,
    });
    expect(serverErr.severity).toBe("critical");
    expect(serverErr.escalatedToCritical).toBe(true);
  });

  it("normalizes Cloud Run log entry with deterministic ID, ALB proxy flag, and correlated country geo", () => {
    const entry: RawCloudRunLogEntry = {
      insertId: "abc-123",
      timestamp: "2026-12-11T09:14:25.400Z",
      resource: {
        type: "cloud_run_revision",
        labels: { service_name: "edge-gateway", revision_name: "edge-gateway-00012" },
      },
      httpRequest: {
        requestMethod: "GET",
        requestUrl: "https://app.acme.example/actuator/env",
        status: 404,
        remoteIp: "fda3:e722:ac3:cc00:2ab:349d:224c:c200",
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      },
    };
    const hints: CountryHintEntry[] = [
      {
        tsMs: Date.parse("2026-12-11T09:14:25.410Z"),
        service: "edge-gateway",
        path: "/actuator/env",
        country: "BE",
      },
    ];

    const normalized = normalizeCloudRunLogEntry(entry, "acme-prod", DEFAULT_RUNTIME_SECURITY_RULES, hints);
    expect(normalized).not.toBeNull();
    expect(normalized!.id).toBe("gcp-cr-acme-prod-abc-123");
    expect(normalized!.projectId).toBe("acme-prod");
    expect(normalized!.host).toBe("app.acme.example");
    expect(normalized!.path).toBe("/actuator/env");
    expect(normalized!.destinationService).toBe("edge-gateway");
    expect(normalized!.isProxiedIp).toBe(true);
    expect(normalized!.sourceGeo?.country).toBe("BE");
    expect(normalized!.sourceGeo?.lat).toBeCloseTo(50.85, 1);
    expect(normalized!.attackCategory).toBe("spring_actuator_probe");
    expect(normalized!.decision).toBe("flagged");
    expect(isProbeExposedOrError(normalized!)).toBe(false);
  });

  it("collapses rapid Belgian .env probes into a single burst while separating distinct targets", () => {
    const baseTs = Date.parse("2026-12-11T09:14:32.000Z");
    const events: RuntimeRequestEvent[] = [];
    for (let i = 0; i < 50; i++) {
      events.push({
        id: `gcp-cr-acme-prod-env-${i}`,
        ts: new Date(baseTs + i * 100).toISOString(),
        sourceIp: "fda3:e722:ac3:cc00:2ab:349d:224c:c200",
        isProxiedIp: true,
        sourceGeo: { lat: 50.85, lon: 4.35, country: "BE", region: "Belgium" },
        method: "GET",
        host: "app.acme.example",
        path: `/path-${i}/.env`,
        projectId: "acme-prod",
        destinationService: "edge-gateway",
        statusCode: 404,
        attackCategory: "sensitive_file_probe",
        decision: "flagged",
        matchedRuleIds: ["builtin:sensitive_file_probe"],
        highestSeverity: "high",
      });
    }
    events.push({
      id: "gcp-cr-acme-staging-wp-1",
      ts: "2026-12-12T11:05:01.000Z",
      sourceIp: "fda3:e722:ac3:cc00:1c1:caaf:82d2:1276",
      isProxiedIp: true,
      method: "GET",
      host: "portal.acme.example",
      path: "/wp-json/gravitysmtp/v1/tests/mock-data",
      projectId: "acme-staging",
      destinationService: "portal-gateway",
      statusCode: 404,
      attackCategory: "cms_exploit_probe",
      decision: "flagged",
      matchedRuleIds: ["builtin:cms_exploit_probe"],
      highestSeverity: "high",
    });

    const bursts = groupRuntimeEventBursts(events);
    expect(bursts).toHaveLength(2);
    expect(bursts[0].host).toBe("portal.acme.example");
    expect(bursts[0].count).toBe(1);
    expect(bursts[1].host).toBe("app.acme.example");
    expect(bursts[1].count).toBe(50);
    expect(bursts[1].country).toBe("BE");
    expect(bursts[1].statusCounts).toEqual({ "404": 50 });
    expect(bursts[1].exposedOrErrorCount).toBe(0);
    expect(bursts[1].samplePaths).toHaveLength(6);
  });

  it("extracts Cloud Run services with request log exclusions", () => {
    const excluded = parseExcludedCloudRunServices([
      {
        name: "billing-api-requests",
        filter: 'resource.type="cloud_run_revision" AND resource.labels.service_name="billing-api" AND log_id("run.googleapis.com/requests")',
        disabled: false,
      },
      {
        name: "disabled-exclusion",
        filter: 'resource.labels.service_name="edge-gateway" AND log_id("run.googleapis.com/requests")',
        disabled: true,
      },
    ]);
    expect(excluded).toEqual(["billing-api"]);
  });
});
