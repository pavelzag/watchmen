/**
 * Container image vulnerability scanning types and mock data.
 * Real data is sourced from GCP Container Analysis API and AWS ECR Enhanced Scanning.
 */

export type CveSeverity = "critical" | "high" | "medium" | "low" | "negligible";

export interface VulnerabilityShieldStatus {
  status: "shielded" | "shield_pending" | "tampered";
  upatchId: string;
  shieldKind: "bpf_upatch" | "java_agent";
  activeNodes: number;
  hitCount: number;
  quotePresent: boolean;
}

export interface ContainerVulnerability {
  /** CVE or vulnerability ID */
  cveId: string;
  severity: CveSeverity;
  /** Affected package name */
  packageName: string;
  /** Installed version */
  installedVersion: string;
  /** Fixed version (if available) */
  fixedVersion?: string;
  description: string;
  cvssScore?: number;
  /** Live Shirudo shield coverage (Watchmen v0.10 Phase 2) */
  shieldStatus?: VulnerabilityShieldStatus;
}

export type ImageRegistry = "gcp" | "aws" | "ghcr" | "dockerhub";

export type GcpImageScanStatus = "scanned" | "clean" | "unscanned" | "failed";

export interface ImageScanDuplicate {
  imageRef: string;
  imageName: string;
  cloud: ImageRegistry;
  accountId: string;
}

/**
 * Max images processed per /api/container-scan/scan request (guards the
 * Cloud Run request timeout — Trivy scans images sequentially). Clients that
 * need to scan more must send sequential batches of this size.
 */
export const MAX_SCAN_API_BATCH = 15;

export interface ImageScanResult {
  /** Full image reference, e.g. us-docker.pkg.dev/my-project/repo/image:tag */
  imageRef: string;
  /** Short display name */
  imageName: string;
  cloud: ImageRegistry;
  /** Project ID, AWS account ID, GitHub org, or Docker Hub namespace */
  accountId: string;
  scannedAt: string;
  /** Registry push/build/update timestamp when distinct from vulnerability scan time */
  imageUpdatedAt?: string;
  vulnerabilities: ContainerVulnerability[];
  /** Total counts by severity */
  summary: {
    critical: number;
    high: number;
    medium: number;
    low: number;
    negligible: number;
  };
  /** Optional scan coverage status (used for Artifact Registry images with no CVE occurrences) */
  scanStatus?: GcpImageScanStatus;
  /** Optional diagnostic detail about why scan results are clean/unscanned/failed */
  scanStatusMessage?: string;
  /** Which scanner produced the result (e.g. "gcp", "trivy", "aws", "ghcr", "dockerhub") */
  scanner?: string;
  /** Other environment/tag entries deduplicated into this image */
  duplicates?: ImageScanDuplicate[];
}

// ─── Mock data ────────────────────────────────────────────────────────────────

export function getMockScanResults(): ImageScanResult[] {
  return [
    {
      imageRef: "us-docker.pkg.dev/infra_core/services/api-gateway:prod-1.8.2",
      imageName: "api-gateway:prod-1.8.2",
      cloud: "gcp",
      accountId: "infra_core",
      scannedAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
      vulnerabilities: [
        {
          cveId: "CVE-2024-3094",
          severity: "critical",
          packageName: "xz-utils",
          installedVersion: "5.6.0",
          fixedVersion: "5.6.1",
          description: "Supply chain backdoor in xz/liblzma that could allow remote code execution.",
          cvssScore: 10.0,
        },
        {
          cveId: "CVE-2023-44487",
          severity: "high",
          packageName: "golang.org/x/net",
          installedVersion: "0.10.0",
          fixedVersion: "0.17.0",
          description: "HTTP/2 Rapid Reset vulnerability enabling DDoS attacks.",
          cvssScore: 7.5,
        },
        {
          cveId: "CVE-2023-39325",
          severity: "high",
          packageName: "golang.org/x/net",
          installedVersion: "0.10.0",
          fixedVersion: "0.17.0",
          description: "HTTP/2 rapid stream reset allows excessive server resource consumption.",
          cvssScore: 7.5,
        },
        {
          cveId: "CVE-2024-21626",
          severity: "high",
          packageName: "runc",
          installedVersion: "1.1.9",
          fixedVersion: "1.1.12",
          description: "Container escape vulnerability in runc via file descriptor leak.",
          cvssScore: 8.6,
        },
        {
          cveId: "CVE-2023-47038",
          severity: "medium",
          packageName: "perl",
          installedVersion: "5.36.0",
          fixedVersion: "5.36.3",
          description: "Write past buffer end via crafted regular expression.",
          cvssScore: 5.5,
        },
        {
          cveId: "CVE-2023-5678",
          severity: "medium",
          packageName: "openssl",
          installedVersion: "3.0.10",
          fixedVersion: "3.0.12",
          description: "Denial of service via excessive time spent in DH key generation.",
          cvssScore: 5.3,
        },
      ],
      summary: { critical: 1, high: 3, medium: 2, low: 0, negligible: 0 },
    },
    {
      imageRef: "us-docker.pkg.dev/ml_platform/inference/ml-inference:v2.1.0",
      imageName: "ml-inference:v2.1.0",
      cloud: "gcp",
      accountId: "ml_platform",
      scannedAt: new Date(Date.now() - 4 * 3600_000).toISOString(),
      vulnerabilities: [
        {
          cveId: "CVE-2023-6246",
          severity: "high",
          packageName: "glibc",
          installedVersion: "2.35",
          fixedVersion: "2.35-3",
          description: "Heap-based buffer overflow in __vsyslog_internal allows local privilege escalation.",
          cvssScore: 8.4,
        },
        {
          cveId: "CVE-2022-48174",
          severity: "critical",
          packageName: "busybox",
          installedVersion: "1.35.0",
          fixedVersion: "1.36.1",
          description: "Stack overflow vulnerability in ash shell leading to arbitrary code execution.",
          cvssScore: 9.8,
        },
        {
          cveId: "CVE-2023-45853",
          severity: "medium",
          packageName: "zlib",
          installedVersion: "1.2.13",
          fixedVersion: "1.3",
          description: "Integer overflow may cause out-of-bounds write in MiniZip.",
          cvssScore: 5.3,
        },
      ],
      summary: { critical: 1, high: 1, medium: 1, low: 0, negligible: 0 },
    },
    {
      imageRef: "111111111111.dkr.ecr.us-east-1.amazonaws.com/prod-api-authorizer:latest",
      imageName: "prod-api-authorizer:latest",
      cloud: "aws",
      accountId: "111111111111",
      scannedAt: new Date(Date.now() - 1 * 3600_000).toISOString(),
      vulnerabilities: [
        {
          cveId: "CVE-2024-24790",
          severity: "critical",
          packageName: "stdlib",
          installedVersion: "go1.21.0",
          fixedVersion: "go1.21.11",
          description: "Inconsistent IPv6 address parsing may bypass access controls.",
          cvssScore: 9.8,
        },
        {
          cveId: "CVE-2023-29406",
          severity: "medium",
          packageName: "net/http",
          installedVersion: "go1.21.0",
          fixedVersion: "go1.21.1",
          description: "HTTP/1.1 request smuggling via invalid Transfer-Encoding headers.",
          cvssScore: 6.5,
        },
        {
          cveId: "CVE-2023-44487",
          severity: "high",
          packageName: "golang.org/x/net",
          installedVersion: "0.13.0",
          fixedVersion: "0.17.0",
          description: "HTTP/2 Rapid Reset Attack enables DDoS at scale.",
          cvssScore: 7.5,
        },
      ],
      summary: { critical: 1, high: 1, medium: 1, low: 0, negligible: 0 },
    },
    {
      imageRef: "222222222222.dkr.ecr.eu-west-1.amazonaws.com/staging-data-sync:v0.9.1",
      imageName: "staging-data-sync:v0.9.1",
      cloud: "aws",
      accountId: "222222222222",
      scannedAt: new Date(Date.now() - 6 * 3600_000).toISOString(),
      vulnerabilities: [
        {
          cveId: "CVE-2023-32731",
          severity: "high",
          packageName: "grpc",
          installedVersion: "1.56.0",
          fixedVersion: "1.56.2",
          description: "Reachable assertion can cause server crash via specially crafted gRPC requests.",
          cvssScore: 7.5,
        },
        {
          cveId: "CVE-2023-4016",
          severity: "low",
          packageName: "procps",
          installedVersion: "3.3.17",
          fixedVersion: "4.0.3",
          description: "Buffer overflow in ps command when reading process status file.",
          cvssScore: 3.3,
        },
      ],
      summary: { critical: 0, high: 1, medium: 0, low: 1, negligible: 0 },
    },
    {
      imageRef: "ghcr.io/acme-corp/payments-ledger:v3.4.1",
      imageName: "payments-ledger:v3.4.1",
      cloud: "ghcr",
      accountId: "acme-corp",
      scannedAt: new Date(Date.now() - 45 * 60_000).toISOString(),
      vulnerabilities: [
        {
          cveId: "CVE-2024-6387",
          severity: "critical",
          packageName: "openssh-server",
          installedVersion: "9.2p1",
          fixedVersion: "9.8p1",
          description: "regreSSHion: signal handler race condition in OpenSSH sshd allowing unauthenticated RCE as root.",
          cvssScore: 9.8,
        },
        {
          cveId: "CVE-2024-34156",
          severity: "high",
          packageName: "stdlib",
          installedVersion: "go1.22.4",
          fixedVersion: "go1.22.7",
          description: "Stack exhaustion in encoding/gob decoder on deeply nested messages.",
          cvssScore: 7.5,
        },
        {
          cveId: "CVE-2024-45490",
          severity: "high",
          packageName: "expat",
          installedVersion: "2.5.0",
          fixedVersion: "2.6.3",
          description: "Negative length handling vulnerability in XML_ParseBuffer.",
          cvssScore: 8.1,
        },
        {
          cveId: "CVE-2024-2511",
          severity: "medium",
          packageName: "openssl",
          installedVersion: "3.1.4",
          fixedVersion: "3.1.6",
          description: "Unbounded memory growth with TLSv1.3 session handling.",
          cvssScore: 5.3,
        },
      ],
      summary: { critical: 1, high: 2, medium: 1, low: 0, negligible: 0 },
    },
    {
      imageRef: "docker.io/acme/nginx-edge-proxy:1.25.3",
      imageName: "nginx-edge-proxy:1.25.3",
      cloud: "dockerhub",
      accountId: "acme",
      scannedAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
      vulnerabilities: [
        {
          cveId: "CVE-2023-44487",
          severity: "high",
          packageName: "nginx",
          installedVersion: "1.25.2",
          fixedVersion: "1.25.3",
          description: "HTTP/2 Rapid Reset stream cancellation DoS vulnerability.",
          cvssScore: 7.5,
        },
        {
          cveId: "CVE-2024-7264",
          severity: "medium",
          packageName: "libcurl",
          installedVersion: "8.5.0",
          fixedVersion: "8.9.1",
          description: "ASN.1 date parser overread on crafted TLS peer certificates.",
          cvssScore: 6.5,
        },
        {
          cveId: "CVE-2024-2961",
          severity: "high",
          packageName: "glibc",
          installedVersion: "2.36",
          fixedVersion: "2.36-9+deb12u7",
          description: "Out-of-bounds write in iconv ISO-2022-CN-EXT character set conversion.",
          cvssScore: 8.8,
        },
      ],
      summary: { critical: 0, high: 2, medium: 1, low: 0, negligible: 0 },
    },
    {
      imageRef: "europe-west3-docker.pkg.dev/infra_core/services/auth-service:2.9.0",
      imageName: "auth-service:2.9.0",
      cloud: "gcp",
      accountId: "infra_core",
      scannedAt: new Date(Date.now() - 90 * 60_000).toISOString(),
      vulnerabilities: [
        {
          cveId: "CVE-2024-6387",
          severity: "critical",
          packageName: "openssh-server",
          installedVersion: "9.3p1",
          fixedVersion: "9.8p1",
          description: "Unauthenticated remote code execution via SIGALRM race in sshd.",
          cvssScore: 9.8,
        },
        {
          cveId: "CVE-2024-21626",
          severity: "high",
          packageName: "runc",
          installedVersion: "1.1.10",
          fixedVersion: "1.1.12",
          description: "Container breakout via leaked /proc/self/fd file descriptor.",
          cvssScore: 8.6,
        },
        {
          cveId: "CVE-2024-37890",
          severity: "medium",
          packageName: "ws",
          installedVersion: "8.14.2",
          fixedVersion: "8.17.1",
          description: "DoS crash when handling HTTP requests with excessive headers.",
          cvssScore: 5.9,
        },
      ],
      summary: { critical: 1, high: 1, medium: 1, low: 0, negligible: 0 },
    },
    {
      imageRef: "222222222222.dkr.ecr.eu-west-1.amazonaws.com/data-pipeline-spark:3.5.1",
      imageName: "data-pipeline-spark:3.5.1",
      cloud: "aws",
      accountId: "222222222222",
      scannedAt: new Date(Date.now() - 5 * 3600_000).toISOString(),
      vulnerabilities: [
        {
          cveId: "CVE-2022-22965",
          severity: "critical",
          packageName: "spring-beans",
          installedVersion: "5.3.17",
          fixedVersion: "5.3.18",
          description: "Spring4Shell remote code execution via class loader data binding.",
          cvssScore: 9.8,
        },
        {
          cveId: "CVE-2024-29025",
          severity: "medium",
          packageName: "io.netty:netty-codec-http",
          installedVersion: "4.1.100",
          fixedVersion: "4.1.108",
          description: "Memory exhaustion in HttpPostRequestDecoder via large form field counts.",
          cvssScore: 5.3,
        },
      ],
      summary: { critical: 1, high: 0, medium: 1, low: 0, negligible: 0 },
    },
    {
      imageRef: "us-docker.pkg.dev/frontend_prod/web/customer-portal:4.12.0",
      imageName: "customer-portal:4.12.0",
      cloud: "gcp",
      accountId: "frontend_prod",
      scannedAt: new Date(Date.now() - 25 * 60_000).toISOString(),
      vulnerabilities: [
        {
          cveId: "CVE-2024-4068",
          severity: "medium",
          packageName: "braces",
          installedVersion: "3.0.2",
          fixedVersion: "3.0.3",
          description: "Uncontrolled resource consumption via unbalanced brace expansion.",
          cvssScore: 5.3,
        },
        {
          cveId: "CVE-2024-39338",
          severity: "low",
          packageName: "axios",
          installedVersion: "1.6.8",
          fixedVersion: "1.7.4",
          description: "Server-side request forgery edge case with relative URL path resolution.",
          cvssScore: 3.7,
        },
      ],
      summary: { critical: 0, high: 0, medium: 1, low: 1, negligible: 0 },
    },
    {
      imageRef: "ghcr.io/acme-corp/pdf-renderer:1.4.2",
      imageName: "pdf-renderer:1.4.2",
      cloud: "ghcr",
      accountId: "acme-corp",
      scannedAt: new Date(Date.now() - 6 * 3600_000).toISOString(),
      vulnerabilities: [
        {
          cveId: "CVE-2024-29510",
          severity: "high",
          packageName: "ghostscript",
          installedVersion: "10.02.1",
          fixedVersion: "10.03.1",
          description: "Format string vulnerability allowing SAFER sandbox escape in PostScript rendering.",
          cvssScore: 8.6,
        },
        {
          cveId: "CVE-2023-52425",
          severity: "medium",
          packageName: "libexpat",
          installedVersion: "2.5.0",
          fixedVersion: "2.6.0",
          description: "Denial of service via parsing large tokens in XML documents.",
          cvssScore: 5.9,
        },
      ],
      summary: { critical: 0, high: 1, medium: 1, low: 0, negligible: 0 },
    },
    {
      imageRef: "us-docker.pkg.dev/infra_core/services/health-watchdog:1.0.8",
      imageName: "health-watchdog:1.0.8",
      cloud: "gcp",
      accountId: "infra_core",
      scannedAt: new Date(Date.now() - 15 * 60_000).toISOString(),
      vulnerabilities: [],
      summary: { critical: 0, high: 0, medium: 0, low: 0, negligible: 0 },
    },
  ];
}

/**
 * Normalizes an image reference to an application-level repository key
 * (stripping digest/tag from the final segment) so multiple versions of the
 * same app in a registry/project group together.
 */
export function getApplicationKey(result: Pick<ImageScanResult, "imageRef" | "imageName" | "cloud" | "accountId">): string {
  const ref = (result.imageRef || result.imageName || "").trim().replace(/^https?:\/\//i, "");
  const parts = ref.split("/").filter(Boolean);
  if (parts.length > 0) {
    const last = parts[parts.length - 1];
    const appSegment = last.split("@")[0].split(":")[0] || last;
    const repoPath = [...parts.slice(0, -1), appSegment].join("/").toLowerCase();
    return `${result.cloud}::${result.accountId}::${repoPath}`;
  }
  const fallbackName = (result.imageName || "").split("@")[0].split(":")[0].toLowerCase();
  return `${result.cloud}::${result.accountId}::${fallbackName}`;
}

function getImageTimestampMs(result: Pick<ImageScanResult, "imageUpdatedAt" | "scannedAt">): number {
  const primary = Date.parse(result.imageUpdatedAt ?? "");
  if (Number.isFinite(primary)) return primary;
  const fallback = Date.parse(result.scannedAt ?? "");
  return Number.isFinite(fallback) ? fallback : 0;
}

function compareApplicationVersions(a: ImageScanResult, b: ImageScanResult): number {
  const tsDiff = getImageTimestampMs(b) - getImageTimestampMs(a);
  if (tsDiff !== 0) return tsDiff;

  const aLatest = a.imageName.endsWith(":latest") || a.imageRef.endsWith(":latest") ? 1 : 0;
  const bLatest = b.imageName.endsWith(":latest") || b.imageRef.endsWith(":latest") ? 1 : 0;
  if (bLatest !== aLatest) return bLatest - aLatest;

  const aScanned = a.scanStatus && a.scanStatus !== "unscanned" ? 1 : 0;
  const bScanned = b.scanStatus && b.scanStatus !== "unscanned" ? 1 : 0;
  return bScanned - aScanned;
}

export function getApplicationShortName(
  result: Pick<ImageScanResult, "imageRef" | "imageName">
): string {
  const ref = (result.imageRef || result.imageName || "").trim().replace(/^https?:\/\//i, "");
  const parts = ref.split("/").filter(Boolean);
  const last = parts[parts.length - 1] ?? result.imageName ?? "";
  return last.split("@")[0].split(":")[0] || last || result.imageName;
}

function extractImageDigest(imageRef: string): string | null {
  const match = imageRef.match(/@(sha256:[a-f0-9]+)/i);
  return match ? match[1].toLowerCase() : null;
}

function buildEnvironmentDedupKey(result: ImageScanResult): string {
  const appName = getApplicationShortName(result).toLowerCase();
  const digest = extractImageDigest(result.imageRef);
  if (digest) {
    return `${result.cloud}::${appName}::digest::${digest}`;
  }
  if (result.scanStatus !== "unscanned") {
    const vulnSig = result.vulnerabilities
      .map((v) => `${v.cveId}:${v.packageName}:${v.installedVersion}:${v.fixedVersion ?? ""}`)
      .sort()
      .join("|");
    return `${result.cloud}::${appName}::vulns::${result.scanStatus ?? "scanned"}::${vulnSig}`;
  }
  return `${getApplicationKey(result)}::${result.imageRef}`;
}

function compareDedupRepresentative(a: ImageScanResult, b: ImageScanResult): number {
  const aProd = /(^|[-_])prod($|[-_])/i.test(a.accountId) ? 1 : 0;
  const bProd = /(^|[-_])prod($|[-_])/i.test(b.accountId) ? 1 : 0;
  if (bProd !== aProd) return bProd - aProd;
  return compareApplicationVersions(a, b);
}

/**
 * Deduplicate identical container images across environments (e.g. prod and dev)
 * by matching registry digest or identical app + vulnerability signature.
 */
export function deduplicateImagesAcrossEnvironments(results: ImageScanResult[]): ImageScanResult[] {
  const groups = new Map<string, ImageScanResult[]>();
  for (const item of results) {
    const key = buildEnvironmentDedupKey(item);
    const list = groups.get(key);
    if (list) {
      list.push(item);
    } else {
      groups.set(key, [item]);
    }
  }

  return Array.from(groups.values()).map((group) => {
    if (group.length === 1) return group[0];
    const sorted = [...group].sort(compareDedupRepresentative);
    const primary = sorted[0];
    const duplicates: ImageScanDuplicate[] = sorted.map((item) => ({
      imageRef: item.imageRef,
      imageName: item.imageName,
      cloud: item.cloud,
      accountId: item.accountId,
    }));
    return {
      ...primary,
      duplicates,
    };
  });
}

export function filterLatestPerApplication(results: ImageScanResult[]): ImageScanResult[] {
  const latestByApp = new Map<string, ImageScanResult>();
  for (const item of results) {
    const key = getApplicationKey(item);
    const current = latestByApp.get(key);
    if (!current || compareApplicationVersions(current, item) > 0) {
      latestByApp.set(key, item);
    }
  }
  return Array.from(latestByApp.values());
}
