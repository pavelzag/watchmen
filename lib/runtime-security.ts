import type { LiveTraceIngressEvent } from "@/lib/live-trace-bus";

export type RuntimeSecurityAction = "flag" | "would_block" | "alert" | "block";
export type RuntimeSecurityRuleMode = "detect" | "enforce";
export type RuntimeSecurityDecisionAction = "allow" | "flagged" | "would_block" | "blocked";
export type RuntimeSecuritySeverity = "low" | "medium" | "high" | "critical";
export type SourceIpClass = "public" | "private" | "loopback" | "link_local" | "unknown";
export type RuntimeRequestSourceKind = "cloud_run_log" | "alb_log" | "proxy" | "agent" | "trace" | "demo";

export type KnownAttackVectorId =
  | "admin_path_probe"
  | "path_traversal"
  | "sql_injection_probe"
  | "rce_probe"
  | "sensitive_file_probe"
  | "destructive_method"
  | "spring_actuator_probe"
  | "cms_exploit_probe"
  | "api_recon_probe"
  | "scanner_user_agent"
  | "contact_scraper"
  | "direct_ip_probe";

export const KNOWN_ATTACK_VECTORS: Record<
  KnownAttackVectorId,
  { label: string; description: string; indicators: string[]; defaultSeverity: RuntimeSecuritySeverity }
> = {
  admin_path_probe: {
    label: "Admin Path Probe",
    description: "Matches probes targeting administrative panels (/admin, /wp-admin, /phpmyadmin).",
    indicators: ["/admin", "/wp-admin", "/phpmyadmin", "/sitecore/login"],
    defaultSeverity: "high",
  },
  path_traversal: {
    label: "Path Traversal",
    description: "Matches directory traversal sequences (../, %2e%2e) in path or body.",
    indicators: ["../", "%2e%2e", "..\\"],
    defaultSeverity: "high",
  },
  sql_injection_probe: {
    label: "SQL Injection Probe",
    description: "Matches common SQL injection markers in path or body.",
    indicators: ["union select", "' or 1=1", "1=1--", "drop table"],
    defaultSeverity: "high",
  },
  rce_probe: {
    label: "RCE / Command Probe",
    description: "Matches common remote command execution / JNDI markers.",
    indicators: ["/cgi-bin", "${jndi:", ";wget", ";curl"],
    defaultSeverity: "critical",
  },
  sensitive_file_probe: {
    label: "Sensitive File Probe",
    description: "Matches requests probing /.env, credentials, backups, SQL dumps, Terraform state, or /.git/.",
    indicators: [
      "/.env",
      ".env.",
      "/etc/passwd",
      "/config.json",
      "/.git/",
      "/.git-credentials",
      "/.aws/",
      "/.docker/config.json",
      "terraform.tfstate",
      "terraform.tfvars",
      "-credentials.json",
      "_credentials",
      "aws-credentials",
      "gcp-credentials",
      "google-credentials",
      "firebase-credentials",
      "client_secret.json",
      "application_default_credentials.json",
      "claude_desktop_config.json",
      "wp-config",
      "wp-konfig",
      "secrets.json",
      "credentials.json",
      "credentials.yml",
      "credentials.yaml",
      "backup.zip",
      "backup.tar.gz",
      "site.zip",
      "www.zip",
      ".sql",
      ".sqlite",
      "database-config.json",
      "shadow-bot.php",
    ],
    defaultSeverity: "high",
  },
  spring_actuator_probe: {
    label: "Spring Actuator Probe",
    description: "Matches Spring Boot Actuator endpoints (/actuator/env, /actuator/heapdump, /actuator/configprops).",
    indicators: ["/actuator/env", "/actuator/configprops", "/actuator/heapdump", "/actuator/"],
    defaultSeverity: "high",
  },
  cms_exploit_probe: {
    label: "CMS / VPN Exploit Probe",
    description: "Matches WordPress plugin exploits, ScreenConnect, Citrix/Pulse/Forti VPN, and PHP setup probes.",
    indicators: [
      "/wp-login.php",
      "/wp-json/gravitysmtp",
      "/wp-json/batch",
      "rest_route=/gravitysmtp",
      "rest_route=/batch",
      "/wp-settings.php",
      "/bin/screenconnect",
      "/dana-na/",
      "/vpn/index.html",
      "/logon/logonpoint",
      "/sslvpn_logon",
      "/por/login_",
      "/weblogin.cgi",
      "/setup-config.php",
      "/phpinfo",
    ],
    defaultSeverity: "high",
  },
  api_recon_probe: {
    label: "API / Config Recon",
    description: "Matches automated reconnaissance of management APIs, config files, and dev endpoints.",
    indicators: [
      "/api/config",
      "/api/v1/config",
      "/api/v1/version",
      "/v0/management/config",
      "/v8/management/config",
      "/management.html",
      "/console/api/setup",
      "/openapi.json",
      "/firebase-config.js",
      "/__/firebase/init.js",
      "/@vite/client",
      "/.vite/manifest.json",
      "/artifactory/api/system/ping",
      "/service/rest/v1/status",
    ],
    defaultSeverity: "medium",
  },
  destructive_method: {
    label: "Destructive HTTP Method",
    description: "Matches DELETE, PUT, or PATCH requests.",
    indicators: ["DELETE", "PUT", "PATCH"],
    defaultSeverity: "high",
  },
  scanner_user_agent: {
    label: "Scanner User-Agent",
    description: "Matches automated security scanners, HTTP probe libraries, or truncated bot User-Agents.",
    indicators: [
      "masscan",
      "zgrab",
      "nmap",
      "nuclei",
      "sqlmap",
      "nikto",
      "gobuster",
      "ffuf",
      "wpscan",
      "research-scan",
      "research-scanner",
      "cortex-xpanse",
      "python-requests",
      "aiohttp/",
      "infrawatch",
    ],
    defaultSeverity: "medium",
  },
  direct_ip_probe: {
    label: "Direct IP Probe",
    description: "Matches internet-wide scans targeting a raw load balancer IP instead of a configured hostname.",
    indicators: ["raw-ipv4-host", ".bc.googleusercontent.com"],
    defaultSeverity: "low",
  },
  contact_scraper: {
    label: "Contact / Lead Scraper",
    description: "Matches enrichment bots probing standard /contact, /about, /imprint, or /legal pages.",
    indicators: [
      "/contact",
      "/contact-us",
      "/contacts",
      "/contacto",
      "/kontakt",
      "/about",
      "/about-us",
      "/team",
      "/support",
      "/help",
      "/imprint",
      "/impressum",
      "/legal",
    ],
    defaultSeverity: "low",
  },
};

export const HIGH_SIGNAL_PROBE_VECTORS = new Set<KnownAttackVectorId>([
  "rce_probe",
  "sql_injection_probe",
  "path_traversal",
  "spring_actuator_probe",
  "sensitive_file_probe",
  "cms_exploit_probe",
  "admin_path_probe",
  "api_recon_probe",
]);

const VECTOR_PRIORITY: KnownAttackVectorId[] = [
  "rce_probe",
  "sql_injection_probe",
  "path_traversal",
  "spring_actuator_probe",
  "sensitive_file_probe",
  "cms_exploit_probe",
  "admin_path_probe",
  "api_recon_probe",
  "destructive_method",
  "scanner_user_agent",
  "direct_ip_probe",
  "contact_scraper",
];

const CONTACT_SCRAPER_PATHS = new Set([
  "/contact",
  "/contact-us",
  "/contacts",
  "/contacto",
  "/kontakt",
  "/about",
  "/about-us",
  "/team",
  "/support",
  "/help",
  "/imprint",
  "/impressum",
  "/legal",
  "/press",
  "/company",
  "/privacy-policy",
  "/terms-of-service",
  "/affiliates",
  "/affiliate",
  "/affiliate-program",
  "/partners",
  "/partner",
  "/referral",
  "/referrals",
  "/pricing",
  "/plans",
  "/pricing-plans",
  "/subscriptions",
]);

export type RuntimeSecurityRuleCondition =
  | { kind: "method"; value: string }
  | { kind: "path_prefix"; value: string }
  | { kind: "path_regex"; value: string }
  | { kind: "content_type"; value: string }
  | { kind: "body_contains"; value: string }
  | { kind: "source_ip_class"; value: "public" | "private" }
  | { kind: "status_code"; value: string }
  | { kind: "known_attack_vector"; value: KnownAttackVectorId };

export interface RuntimeSecurityRule {
  id: string;
  name: string;
  enabled: boolean;
  action: RuntimeSecurityAction;
  mode?: RuntimeSecurityRuleMode;
  condition: RuntimeSecurityRuleCondition;
  severity: RuntimeSecuritySeverity;
  description?: string;
  matchCount?: number;
  lastMatchedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface RuntimeRequestEvent {
  id: string;
  ts: string;
  sourceIp?: string;
  sourcePort?: number;
  sourceIpClass?: SourceIpClass;
  sourceGeo?: {
    lat: number;
    lon: number;
    region?: string;
    city?: string;
    country?: string;
  };
  method?: string;
  path?: string;
  host?: string;
  projectId?: string;
  userAgent?: string;
  sourceKind?: RuntimeRequestSourceKind;
  sourceEventId?: string;
  attackCategory?: KnownAttackVectorId;
  isProxiedIp?: boolean;
  contentType?: string;
  bodySize?: number;
  bodySample?: string;
  statusCode?: number;
  destinationService?: string;
  destinationNamespace?: string;
  destinationPod?: string;
  destinationWorkload?: string;
  decision: RuntimeSecurityDecisionAction;
  matchedRuleIds: string[];
  reasons?: string[];
  highestSeverity?: RuntimeSecuritySeverity;
}

export interface RuntimeEventBurst {
  id: string;
  firstTs: string;
  lastTs: string;
  durationMs: number;
  count: number;
  projectId?: string;
  service?: string;
  host?: string;
  sourceIp?: string;
  isProxiedIp?: boolean;
  country?: string;
  userAgent?: string;
  attackCategory?: KnownAttackVectorId;
  decision: RuntimeSecurityDecisionAction;
  highestSeverity?: RuntimeSecuritySeverity;
  statusCounts: Record<string, number>;
  exposedOrErrorCount: number;
  samplePaths: string[];
  events: RuntimeRequestEvent[];
}

export interface RuntimeSecurityDecision {
  requestId: string;
  action: RuntimeSecurityDecisionAction;
  matchedRuleIds: string[];
  reasons: string[];
  highestSeverity?: RuntimeSecuritySeverity;
}

const SEVERITY_RANK: Record<RuntimeSecuritySeverity, number> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

export const DEFAULT_RUNTIME_SECURITY_RULES: RuntimeSecurityRule[] = [
  {
    id: "default-method-delete",
    name: "Flag DELETE requests",
    enabled: true,
    action: "flag",
    condition: { kind: "method", value: "DELETE" },
    severity: "high",
    description: "Detects destructive HTTP methods observed in live traffic.",
  },
  {
    id: "default-path-admin",
    name: "Would-block admin paths",
    enabled: true,
    action: "would_block",
    condition: { kind: "path_prefix", value: "/admin" },
    severity: "critical",
    description: "Marks sensitive admin endpoints as enforcement candidates.",
  },
  {
    id: "default-content-audio-wav",
    name: "Flag audio uploads",
    enabled: true,
    action: "flag",
    condition: { kind: "content_type", value: "audio/wav" },
    severity: "medium",
    description: "Detects audio payloads for the runtime security demo path.",
  },
  {
    id: "default-body-red",
    name: "Flag demo body marker",
    enabled: false,
    action: "flag",
    condition: { kind: "body_contains", value: "red" },
    severity: "medium",
    description: "Demo-only payload sample rule. Keep raw body capture bounded.",
  },
  {
    id: "default-public-source",
    name: "Flag public source traffic",
    enabled: true,
    action: "flag",
    condition: { kind: "source_ip_class", value: "public" },
    severity: "medium",
    description: "Detects traffic whose observed source IP is publicly routable.",
  },
];

export function classifySourceIp(ip: string | undefined): SourceIpClass {
  if (!ip) return "unknown";

  const cleaned = ip.trim().replace(/^\[|\]$/g, "");
  if (!cleaned) return "unknown";

  if (cleaned === "::1") return "loopback";
  if (/^(fc|fd)[0-9a-f]{2}:/i.test(cleaned)) return "private";
  if (/^fe80:/i.test(cleaned)) return "link_local";

  const parts = cleaned.split(".");
  if (parts.length !== 4) return "unknown";

  const octets = parts.map((part) => Number(part));
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
    return "unknown";
  }

  const [a, b] = octets;
  if (a === 10) return "private";
  if (a === 172 && b >= 16 && b <= 31) return "private";
  if (a === 192 && b === 168) return "private";
  if (a === 127) return "loopback";
  if (a === 169 && b === 254) return "link_local";
  if (a === 100 && b >= 64 && b <= 127) return "private";

  return "public";
}

export function evaluateRuntimeRules(
  event: RuntimeRequestEvent,
  rules: RuntimeSecurityRule[],
): RuntimeSecurityDecision {
  const matchedRules = rules.filter((rule) => rule.enabled && ruleMatchesEvent(rule, event));
  const isBlockingRule = (rule: RuntimeSecurityRule) =>
    rule.action === "block" || rule.action === "would_block";
  const hasBlocked = matchedRules.some((rule) => isBlockingRule(rule) && rule.mode === "enforce");
  const hasWouldBlock = matchedRules.some((rule) => isBlockingRule(rule));

  const highestSeverity = matchedRules.reduce<RuntimeSecuritySeverity | undefined>((highest, rule) => {
    if (!highest || SEVERITY_RANK[rule.severity] > SEVERITY_RANK[highest]) {
      return rule.severity;
    }
    return highest;
  }, undefined);

  return {
    requestId: event.id,
    action:
      matchedRules.length === 0
        ? "allow"
        : hasBlocked
          ? "blocked"
          : hasWouldBlock
            ? "would_block"
            : "flagged",
    matchedRuleIds: matchedRules.map((rule) => rule.id),
    reasons: matchedRules.map((rule) => reasonForMatch(rule, event)),
    highestSeverity,
  };
}

export function applyRuntimeDecision(
  event: Omit<RuntimeRequestEvent, "decision" | "matchedRuleIds"> & Partial<Pick<RuntimeRequestEvent, "decision" | "matchedRuleIds">>,
  rules: RuntimeSecurityRule[],
): RuntimeRequestEvent {
  const sourceIpClass = event.sourceIpClass ?? classifySourceIp(event.sourceIp);
  const baseEvent: RuntimeRequestEvent = {
    ...event,
    sourceIpClass,
    decision: event.decision ?? "allow",
    matchedRuleIds: event.matchedRuleIds ?? [],
  };
  const decision = evaluateRuntimeRules(baseEvent, rules);

  return {
    ...baseEvent,
    decision: decision.action,
    matchedRuleIds: decision.matchedRuleIds,
    reasons: decision.reasons,
    highestSeverity: decision.highestSeverity,
  };
}

export function normalizeLiveTraceEvent(
  event: LiveTraceIngressEvent,
  rules: RuntimeSecurityRule[],
): RuntimeRequestEvent {
  return applyRuntimeDecision({
    id: event.id,
    ts: event.timestamp,
    sourceIp: event.remoteIp,
    method: normalizeMethod(event.method),
    path: event.path,
    statusCode: event.status,
    destinationService: event.resourceName,
    destinationWorkload: event.container,
  }, rules);
}

export function normalizeAgentEventRow(
  row: {
    id: number | string;
    event: Record<string, unknown>;
    received_at: string | Date;
    cluster_name?: string | null;
  },
  rules: RuntimeSecurityRule[],
): RuntimeRequestEvent {
  const event = row.event ?? {};
  // Prefer the kernel-observed L4 tuple (eBPF tcp_sendmsg/recvmsg kprobes)
  // over spoofable L7 headers; headers remain as fallback for HTTP-only
  // agents predating the tuple probes.
  const sourceIp = stringValue(event.sourceIp)
    ?? stringValue(event.remoteIp)
    ?? stringValue(event.clientIp)
    ?? stringValue(event["x-forwarded-for"])?.split(",")[0]?.trim()
    ?? eventHeaderValue(event, "X-Watchmen-Source-IP")
    ?? eventHeaderValue(event, "X-Forwarded-For")
    ?? eventHeaderValue(event, "X-Real-IP");
  const destIp = stringValue(event.destIp) ?? stringValue(event.destinationIp);
  const destPort = numberValue(event.destPort) ?? numberValue(event.destinationPort);

  return applyRuntimeDecision({
    id: `agent-${row.id}`,
    ts: row.received_at instanceof Date ? row.received_at.toISOString() : String(row.received_at),
    sourceIp,
    sourcePort: numberValue(event.sourcePort),
    sourceGeo: geoValue(event),
    method: normalizeMethod(stringValue(event.method)),
    path: stringValue(event.path),
    contentType: stringValue(event.contentType) ?? stringValue(event.content_type),
    bodySize: numberValue(event.bodySize) ?? numberValue(event.body_size),
    bodySample: stringValue(event.bodySample) ?? stringValue(event.body_sample),
    statusCode: numberValue(event.status),
    destinationService: stringValue(event.service)
      ?? stringValue(event.destinationService)
      ?? (destIp ? destPort !== undefined ? `${destIp}:${destPort}` : destIp : undefined)
      ?? row.cluster_name
      ?? undefined,
    destinationNamespace: stringValue(event.namespace) ?? stringValue(event.destinationNamespace),
    destinationPod: stringValue(event.pod) ?? stringValue(event.destinationPod),
    destinationWorkload: stringValue(event.workload)
      ?? stringValue(event.destinationWorkload)
      ?? stringValue(event.containerId)
      ?? stringValue(event.hostname),
  }, rules);
}

function ruleMatchesEvent(rule: RuntimeSecurityRule, event: RuntimeRequestEvent): boolean {
  const condition = rule.condition;
  switch (condition.kind) {
    case "method":
      return normalizeMethod(event.method) === condition.value.trim().toUpperCase();
    case "path_prefix":
      return Boolean(event.path?.startsWith(condition.value));
    case "path_regex": {
      if (!event.path) return false;
      try {
        return new RegExp(condition.value, "i").test(event.path);
      } catch {
        return false;
      }
    }
    case "content_type":
      return normalizeContentType(event.contentType) === normalizeContentType(condition.value);
    case "body_contains":
      return Boolean(event.bodySample?.toLowerCase().includes(condition.value.toLowerCase()));
    case "source_ip_class": {
      const sourceClass = event.sourceIpClass ?? classifySourceIp(event.sourceIp);
      if (condition.value === "private") {
        return sourceClass === "private" || sourceClass === "loopback" || sourceClass === "link_local";
      }
      return sourceClass === "public";
    }
    case "status_code": {
      if (event.statusCode === undefined) return false;
      const codeStr = String(event.statusCode);
      const targets = condition.value.split(",").map((v) => v.trim().toLowerCase()).filter(Boolean);
      return targets.some((t) => {
        if (/^[1-5]xx$/.test(t)) return codeStr.startsWith(t[0]);
        return codeStr === t;
      });
    }
    case "known_attack_vector": {
      return matchesAttackVector(condition.value, event);
    }
  }
}

export function isTruncatedBotUserAgent(ua: string | undefined): boolean {
  if (!ua) return false;
  const trimmed = ua.trim();
  // Classic scanner fingerprint: truncated Chrome desktop UA missing Chrome/ and Safari/
  return /AppleWebKit\/537\.36$/i.test(trimmed) && !/Chrome\/|Safari\//i.test(trimmed);
}

export function isRawIpHost(host: string | undefined): boolean {
  if (!host) return false;
  const cleaned = host.trim().toLowerCase().replace(/:\d+$/, "");
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(cleaned)) return true;
  if (cleaned.endsWith(".bc.googleusercontent.com")) return true;
  return false;
}

export function matchesAttackVector(
  vectorId: KnownAttackVectorId,
  event: Pick<RuntimeRequestEvent, "method" | "path" | "bodySample" | "userAgent" | "host">,
): boolean {
  const vector = KNOWN_ATTACK_VECTORS[vectorId];
  if (!vector) return false;

  if (vectorId === "destructive_method") {
    const method = normalizeMethod(event.method);
    return Boolean(method && vector.indicators.includes(method));
  }

  if (vectorId === "direct_ip_probe") {
    return isRawIpHost(event.host);
  }

  if (vectorId === "scanner_user_agent") {
    const uaLower = (event.userAgent ?? "").toLowerCase();
    if (!uaLower) return false;
    if (isTruncatedBotUserAgent(event.userAgent)) return true;
    return vector.indicators.some((ind) => uaLower.includes(ind.toLowerCase()));
  }

  const rawPath = event.path ?? "";
  const pathLower = rawPath.toLowerCase();
  const pathOnly = pathLower.split("?")[0].replace(/\/+$/, "") || "/";

  if (vectorId === "contact_scraper") {
    return CONTACT_SCRAPER_PATHS.has(pathOnly);
  }

  const bodyLower = (event.bodySample ?? "").toLowerCase();
  if (
    vectorId === "admin_path_probe"
    || vectorId === "sensitive_file_probe"
    || vectorId === "spring_actuator_probe"
    || vectorId === "cms_exploit_probe"
    || vectorId === "api_recon_probe"
  ) {
    return vector.indicators.some((ind) => pathLower.includes(ind.toLowerCase()));
  }

  return vector.indicators.some(
    (ind) => pathLower.includes(ind.toLowerCase()) || bodyLower.includes(ind.toLowerCase()),
  );
}

export function isProbeExposedOrError(
  event: Pick<RuntimeRequestEvent, "attackCategory" | "statusCode" | "matchedRuleIds" | "decision">,
): boolean {
  if (event.statusCode === undefined) return false;
  const isSuccessOrServerError =
    (event.statusCode >= 200 && event.statusCode < 300) || event.statusCode >= 500;
  if (!isSuccessOrServerError) return false;
  return Boolean(event.attackCategory && HIGH_SIGNAL_PROBE_VECTORS.has(event.attackCategory));
}

export function classifySuspiciousRequest(
  event: Pick<RuntimeRequestEvent, "method" | "path" | "bodySample" | "userAgent" | "host" | "statusCode">,
): {
  primaryCategory?: KnownAttackVectorId;
  matchedVectors: KnownAttackVectorId[];
  severity?: RuntimeSecuritySeverity;
  escalatedToCritical: boolean;
  reasons: string[];
} {
  const matchedVectors = VECTOR_PRIORITY.filter((vectorId) => matchesAttackVector(vectorId, event));
  const primaryCategory = matchedVectors[0];
  if (!primaryCategory) {
    return { matchedVectors: [], escalatedToCritical: false, reasons: [] };
  }

  let severity = matchedVectors.reduce<RuntimeSecuritySeverity | undefined>((highest, vectorId) => {
    const candidate = KNOWN_ATTACK_VECTORS[vectorId].defaultSeverity;
    if (!highest || SEVERITY_RANK[candidate] > SEVERITY_RANK[highest]) return candidate;
    return highest;
  }, undefined);

  const reasons = matchedVectors.map(
    (vectorId) => `${KNOWN_ATTACK_VECTORS[vectorId].label}: matched ${event.path ?? event.host ?? event.userAgent ?? "request"}`,
  );

  let escalatedToCritical = false;
  if (
    event.statusCode !== undefined
    && ((event.statusCode >= 200 && event.statusCode < 300) || event.statusCode >= 500)
    && matchedVectors.some((v) => HIGH_SIGNAL_PROBE_VECTORS.has(v))
  ) {
    severity = "critical";
    escalatedToCritical = true;
    reasons.unshift(`Critical: security probe returned HTTP ${event.statusCode} (possible exposure or server error)`);
  }

  return { primaryCategory, matchedVectors, severity, escalatedToCritical, reasons };
}

function decisionPriority(decision: RuntimeSecurityDecisionAction): number {
  switch (decision) {
    case "blocked": return 4;
    case "would_block": return 3;
    case "flagged": return 2;
    case "allow": return 1;
  }
}

export function groupRuntimeEventBursts(
  events: RuntimeRequestEvent[],
  windowMs = 5 * 60 * 1000,
): RuntimeEventBurst[] {
  const sorted = [...events].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  const bursts: RuntimeEventBurst[] = [];
  const activeByKey = new Map<string, RuntimeEventBurst>();

  for (const event of sorted) {
    const tsMs = Date.parse(event.ts);
    const sourceKey = event.sourceIp
      ? (event.isProxiedIp ? `${event.sourceIp}|${event.sourceGeo?.country ?? ""}` : event.sourceIp)
      : `ua:${(event.userAgent ?? "unknown").slice(0, 48)}`;
    const targetKey = event.host ?? event.destinationService ?? "unknown";
    const categoryKey = event.attackCategory ?? event.decision;
    const groupKey = `${sourceKey}::${targetKey}::${categoryKey}`;

    const existing = activeByKey.get(groupKey);
    const existingLastMs = existing ? Date.parse(existing.lastTs) : NaN;

    if (
      existing
      && !Number.isNaN(tsMs)
      && !Number.isNaN(existingLastMs)
      && tsMs - existingLastMs <= windowMs
    ) {
      existing.lastTs = event.ts;
      existing.durationMs = Math.max(0, tsMs - Date.parse(existing.firstTs));
      existing.count += 1;
      existing.events.push(event);
      if (event.statusCode !== undefined) {
        const key = String(event.statusCode);
        existing.statusCounts[key] = (existing.statusCounts[key] ?? 0) + 1;
      }
      if (isProbeExposedOrError(event)) {
        existing.exposedOrErrorCount += 1;
      }
      if (event.path && existing.samplePaths.length < 6 && !existing.samplePaths.includes(event.path)) {
        existing.samplePaths.push(event.path);
      }
      if (decisionPriority(event.decision) > decisionPriority(existing.decision)) {
        existing.decision = event.decision;
      }
      if (
        event.highestSeverity
        && (!existing.highestSeverity || SEVERITY_RANK[event.highestSeverity] > SEVERITY_RANK[existing.highestSeverity])
      ) {
        existing.highestSeverity = event.highestSeverity;
      }
      if (!existing.country && event.sourceGeo?.country) {
        existing.country = event.sourceGeo.country;
      }
    } else {
      const statusCounts: Record<string, number> = {};
      if (event.statusCode !== undefined) {
        statusCounts[String(event.statusCode)] = 1;
      }
      const burst: RuntimeEventBurst = {
        id: `burst-${event.id}`,
        firstTs: event.ts,
        lastTs: event.ts,
        durationMs: 0,
        count: 1,
        projectId: event.projectId,
        service: event.destinationService,
        host: event.host,
        sourceIp: event.sourceIp,
        isProxiedIp: event.isProxiedIp,
        country: event.sourceGeo?.country,
        userAgent: event.userAgent,
        attackCategory: event.attackCategory,
        decision: event.decision,
        highestSeverity: event.highestSeverity,
        statusCounts,
        exposedOrErrorCount: isProbeExposedOrError(event) ? 1 : 0,
        samplePaths: event.path ? [event.path] : [],
        events: [event],
      };
      bursts.push(burst);
      activeByKey.set(groupKey, burst);
    }
  }

  return bursts.sort((a, b) => Date.parse(b.lastTs) - Date.parse(a.lastTs));
}

function reasonForMatch(rule: RuntimeSecurityRule, event: RuntimeRequestEvent): string {
  const condition = rule.condition;
  switch (condition.kind) {
    case "method":
      return `${rule.name}: method ${event.method ?? "unknown"} matched ${condition.value}`;
    case "path_prefix":
      return `${rule.name}: path ${event.path ?? "unknown"} matched prefix ${condition.value}`;
    case "path_regex":
      return `${rule.name}: path ${event.path ?? "unknown"} matched pattern ${condition.value}`;
    case "content_type":
      return `${rule.name}: content-type ${event.contentType ?? "unknown"} matched ${condition.value}`;
    case "body_contains":
      return `${rule.name}: body sample contained configured marker`;
    case "source_ip_class":
      return `${rule.name}: source IP ${event.sourceIp ?? "unknown"} classified as ${event.sourceIpClass ?? classifySourceIp(event.sourceIp)}`;
    case "status_code":
      return `${rule.name}: status code ${event.statusCode ?? "unknown"} matched ${condition.value}`;
    case "known_attack_vector":
      return `${rule.name}: matched attack vector ${KNOWN_ATTACK_VECTORS[condition.value]?.label ?? condition.value}`;
  }
}

function normalizeMethod(method: string | undefined): string | undefined {
  return method?.trim().toUpperCase() || undefined;
}

function normalizeContentType(contentType: string | undefined): string | undefined {
  return contentType?.split(";")[0]?.trim().toLowerCase() || undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function headerValue(raw: string | undefined, name: string): string | undefined {
  if (!raw) return undefined;
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = raw.match(new RegExp(`^${escapedName}\\s*:\\s*(.+)$`, "im"));
  return match?.[1]?.split(",")[0]?.trim() || undefined;
}

function recordValue(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function parseJsonRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "string" || !value.trim().startsWith("{")) return undefined;
  try {
    return recordValue(JSON.parse(value));
  } catch {
    return undefined;
  }
}

function valueByCaseInsensitiveKey(record: Record<string, unknown> | undefined, key: string): unknown {
  if (!record) return undefined;
  const direct = record[key];
  if (direct !== undefined) return direct;
  const lowerKey = key.toLowerCase();
  const entry = Object.entries(record).find(([name]) => name.toLowerCase() === lowerKey);
  return entry?.[1];
}

function firstHeaderPart(value: string | undefined): string | undefined {
  return value?.split(",")[0]?.trim() || undefined;
}

function eventHeaderValue(event: Record<string, unknown>, headerName: string): string | undefined {
  const direct = firstHeaderPart(stringValue(valueByCaseInsensitiveKey(event, headerName)));
  if (direct) return direct;

  const headers = recordValue(event.headers) ?? recordValue(event.requestHeaders);
  const header = firstHeaderPart(stringValue(valueByCaseInsensitiveKey(headers, headerName)));
  if (header) return header;

  const dataRecord = parseJsonRecord(event.data);
  const dataDirect = firstHeaderPart(stringValue(valueByCaseInsensitiveKey(dataRecord, headerName)));
  if (dataDirect) return dataDirect;

  const dataHeaders = recordValue(dataRecord?.headers) ?? recordValue(dataRecord?.requestHeaders);
  const dataHeader = firstHeaderPart(stringValue(valueByCaseInsensitiveKey(dataHeaders, headerName)));
  if (dataHeader) return dataHeader;

  return headerValue(stringValue(event.data), headerName);
}

function numberValue(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  return undefined;
}

function coordinateValue(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

function geoValue(event: Record<string, unknown>): RuntimeRequestEvent["sourceGeo"] | undefined {
  const nested = typeof event.sourceGeo === "object" && event.sourceGeo !== null
    ? event.sourceGeo as Record<string, unknown>
    : typeof event.geo === "object" && event.geo !== null
      ? event.geo as Record<string, unknown>
      : undefined;
  const lat = coordinateValue(nested?.lat)
    ?? coordinateValue(nested?.latitude)
    ?? coordinateValue(event.sourceLat)
    ?? coordinateValue(event.sourceLatitude)
    ?? coordinateValue(event.lat)
    ?? coordinateValue(event.latitude)
    ?? coordinateValue(eventHeaderValue(event, "X-Watchmen-Source-Lat"));
  const lon = coordinateValue(nested?.lon)
    ?? coordinateValue(nested?.lng)
    ?? coordinateValue(nested?.longitude)
    ?? coordinateValue(event.sourceLon)
    ?? coordinateValue(event.sourceLng)
    ?? coordinateValue(event.sourceLongitude)
    ?? coordinateValue(event.lon)
    ?? coordinateValue(event.lng)
    ?? coordinateValue(event.longitude)
    ?? coordinateValue(eventHeaderValue(event, "X-Watchmen-Source-Lon"))
    ?? coordinateValue(eventHeaderValue(event, "X-Watchmen-Source-Lng"));

  if (lat === undefined || lon === undefined || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return undefined;
  }

  return {
    lat,
    lon,
    region: stringValue(nested?.region) ?? stringValue(event.sourceRegion) ?? stringValue(event.region) ?? eventHeaderValue(event, "X-Watchmen-Source-Region"),
    city: stringValue(nested?.city) ?? stringValue(event.sourceCity) ?? stringValue(event.city) ?? eventHeaderValue(event, "X-Watchmen-Source-City"),
    country: stringValue(nested?.country) ?? stringValue(event.sourceCountry) ?? stringValue(event.country) ?? eventHeaderValue(event, "X-Watchmen-Source-Country"),
  };
}
