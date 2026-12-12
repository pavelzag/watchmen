import type { ImageScanResult, VulnerabilityShieldStatus } from "@/lib/container-scanning";
import { decodeCondBits, type ShirudoDecodedCondition } from "@/lib/shirudo/otlp";

export interface ShirudoNodeRecord {
  nodeKey: string;
  hostName: string;
  akName: string | null;
  quotePresent: boolean;
  quoteVerified?: boolean;
  tpmResetCount?: number | null;
  tpmClock?: string | null;
  historyContradiction?: boolean;
  quoteVerificationError?: string | null;
  verdict: string;
  cond: number;
  conditions: ShirudoDecodedCondition[];
  flags: number;
  tamperTotal: number;
  integrityTotal: number;
  kernelRelease: string;
  imageId: string | null;
  imageVersion: string | null;
  imageRoot: string | null;
  treeId: string | null;
  lastSeq: number | null;
  loadedCount: number;
  setSha256: string | null;
  loadedUpatches: string[];
  lastSeenAt: string;
}

export interface ShirudoUpatchFixRecord {
  upatchId: string;
  advisoryId: string;
  treeId: string;
  shieldKind: "bpf_upatch" | "java_agent";
  source: string;
  updatedAt: string;
}

export interface ShirudoShieldHitRecord {
  id: number;
  nodeKey: string;
  hostName: string;
  upatchId: string;
  mapName: string;
  advisoryId: string | null;
  hitCount: number;
  observedAt: string;
}

export interface ShirudoOverview {
  nodes: ShirudoNodeRecord[];
  fixes: ShirudoUpatchFixRecord[];
  recentHits: ShirudoShieldHitRecord[];
  summary: {
    totalNodes: number;
    healthyNodes: number;
    tamperedNodes: number;
    quotedNodes: number;
    verifiedNodes?: number;
    contradictionNodes?: number;
    shieldedAdvisories: number;
    totalBlockedHits: number;
  };
}

export function buildAdvisoryShieldMap(overview: ShirudoOverview): Map<string, VulnerabilityShieldStatus> {
  const hitsByUpatch = new Map<string, number>();
  const hitsByAdvisory = new Map<string, number>();
  for (const hit of overview.recentHits) {
    hitsByUpatch.set(hit.upatchId, (hitsByUpatch.get(hit.upatchId) ?? 0) + hit.hitCount);
    if (hit.advisoryId) {
      const key = hit.advisoryId.toUpperCase();
      hitsByAdvisory.set(key, (hitsByAdvisory.get(key) ?? 0) + hit.hitCount);
    }
  }

  const healthyNodes = overview.nodes.filter((n) => n.verdict === "ok" || n.verdict === "degraded");
  const tamperedNodes = overview.nodes.filter((n) => n.verdict === "tampered" || n.verdict === "lsm-off");
  const hasQuotedHealthyNode = healthyNodes.some((n) => n.quotePresent);

  const map = new Map<string, VulnerabilityShieldStatus>();

  for (const fix of overview.fixes) {
    const advisoryKey = fix.advisoryId.trim().toUpperCase();
    if (!advisoryKey) continue;

    // Nodes explicitly reporting this upatch, or healthy nodes with loadedCount > 0 when upatch list isn't itemized.
    const matchingHealthy = healthyNodes.filter(
      (n) => n.loadedUpatches.includes(fix.upatchId) || (n.loadedUpatches.length === 0 && n.loadedCount > 0)
    );
    const matchingTampered = tamperedNodes.filter(
      (n) => n.loadedUpatches.includes(fix.upatchId) || (n.loadedUpatches.length === 0 && n.loadedCount > 0)
    );

    const status: VulnerabilityShieldStatus["status"] =
      matchingHealthy.length > 0
        ? "shielded"
        : matchingTampered.length > 0
          ? "tampered"
          : "shield_pending";

    const hitCount = Math.max(
      hitsByAdvisory.get(advisoryKey) ?? 0,
      hitsByUpatch.get(fix.upatchId) ?? 0
    );

    const existing = map.get(advisoryKey);
    if (
      !existing ||
      (existing.status !== "shielded" && status === "shielded") ||
      matchingHealthy.length > existing.activeNodes
    ) {
      map.set(advisoryKey, {
        status,
        upatchId: fix.upatchId,
        shieldKind: fix.shieldKind,
        activeNodes: matchingHealthy.length,
        hitCount,
        quotePresent: matchingHealthy.some((n) => n.quotePresent) || hasQuotedHealthyNode,
      });
    }
  }

  return map;
}

export function enrichContainerResultsWithShields(
  results: ImageScanResult[],
  overview: ShirudoOverview
): ImageScanResult[] {
  if (overview.fixes.length === 0) return results;
  const shieldMap = buildAdvisoryShieldMap(overview);
  if (shieldMap.size === 0) return results;

  return results.map((result) => ({
    ...result,
    vulnerabilities: result.vulnerabilities.map((vuln) => {
      const shieldStatus = shieldMap.get(vuln.cveId.trim().toUpperCase());
      return shieldStatus ? { ...vuln, shieldStatus } : vuln;
    }),
  }));
}

export function getMockShirudoOverview(): ShirudoOverview {
  const now = Date.now();
  const nodes: ShirudoNodeRecord[] = [
    {
      nodeKey: "000b9f4e71a2c8d3e4f50112233445566778899aabbccddeeff00112233445566778",
      hostName: "prod-api-shield-01",
      akName: "000b9f4e71a2c8d3e4f50112233445566778899aabbccddeeff00112233445566778",
      quotePresent: true,
      quoteVerified: true,
      tpmResetCount: 4,
      tpmClock: "184200",
      historyContradiction: false,
      quoteVerificationError: null,
      verdict: "ok",
      cond: 5461,
      conditions: decodeCondBits(5461),
      flags: 0,
      tamperTotal: 0,
      integrityTotal: 0,
      kernelRelease: "7.4.0-bpf-next+shirudo",
      imageId: "watchmen-hardened-os",
      imageVersion: "2026.11.24",
      imageRoot: "6d5ed552f448a1c07e3b9d24f5a86c1e0b7d93f2c4e5a6b7180c9d2e3f4a5b6c",
      treeId: "fleet-prod",
      lastSeq: 12,
      loadedCount: 2,
      setSha256: "5f0c2e8b7a1d4c3f9e6b2a0d8c7f1e3b5a9d4c2e6f8b0a1d3c5e7f9b2d4a6c8e",
      loadedUpatches: ["xz-lzma-guard", "http2-rst-limit"],
      lastSeenAt: new Date(now - 25_000).toISOString(),
    },
    {
      nodeKey: "000b3c8d11e2f4a5b6c7d8e9f0112233445566778899aabbccddeeff001122334455",
      hostName: "prod-worker-shield-02",
      akName: "000b3c8d11e2f4a5b6c7d8e9f0112233445566778899aabbccddeeff001122334455",
      quotePresent: true,
      quoteVerified: true,
      tpmResetCount: 2,
      tpmClock: "91400",
      historyContradiction: false,
      quoteVerificationError: null,
      verdict: "ok",
      cond: 5461,
      conditions: decodeCondBits(5461),
      flags: 0,
      tamperTotal: 0,
      integrityTotal: 0,
      kernelRelease: "7.4.0-bpf-next+shirudo",
      imageId: "watchmen-hardened-os",
      imageVersion: "2026.11.24",
      imageRoot: "6d5ed552f448a1c07e3b9d24f5a86c1e0b7d93f2c4e5a6b7180c9d2e3f4a5b6c",
      treeId: "fleet-prod",
      lastSeq: 12,
      loadedCount: 2,
      setSha256: "5f0c2e8b7a1d4c3f9e6b2a0d8c7f1e3b5a9d4c2e6f8b0a1d3c5e7f9b2d4a6c8e",
      loadedUpatches: ["xz-lzma-guard", "http2-rst-limit"],
      lastSeenAt: new Date(now - 42_000).toISOString(),
    },
    {
      nodeKey: "000b77aa99c1d2e3f405162738495a6b7c8d9e0f11223344556677889900aabbccdd",
      hostName: "prod-edge-eu-03",
      akName: "000b77aa99c1d2e3f405162738495a6b7c8d9e0f11223344556677889900aabbccdd",
      quotePresent: true,
      quoteVerified: true,
      tpmResetCount: 1,
      tpmClock: "412890",
      historyContradiction: false,
      quoteVerificationError: null,
      verdict: "ok",
      cond: 5461,
      conditions: decodeCondBits(5461),
      flags: 0,
      tamperTotal: 0,
      integrityTotal: 0,
      kernelRelease: "7.4.0-bpf-next+shirudo",
      imageId: "watchmen-hardened-os",
      imageVersion: "2026.12.01",
      imageRoot: "6d5ed552f448a1c07e3b9d24f5a86c1e0b7d93f2c4e5a6b7180c9d2e3f4a5b6c",
      treeId: "fleet-prod-eu",
      lastSeq: 18,
      loadedCount: 2,
      setSha256: "9a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef",
      loadedUpatches: ["http2-rst-limit", "openssh-regresshion-guard"],
      lastSeenAt: new Date(now - 18_000).toISOString(),
    },
    {
      nodeKey: "000b44ee55ff66778899aabbccddeeff00112233445566778899aabbccddeeff1122",
      hostName: "staging-gpu-04",
      akName: "000b44ee55ff66778899aabbccddeeff00112233445566778899aabbccddeeff1122",
      quotePresent: true,
      quoteVerified: true,
      tpmResetCount: 3,
      tpmClock: "72840",
      historyContradiction: false,
      quoteVerificationError: null,
      verdict: "degraded",
      cond: 5445,
      conditions: decodeCondBits(5445),
      flags: 1,
      tamperTotal: 0,
      integrityTotal: 0,
      kernelRelease: "7.4.0-bpf-next+shirudo",
      imageId: "watchmen-hardened-os",
      imageVersion: "2026.11.24",
      imageRoot: "6d5ed552f448a1c07e3b9d24f5a86c1e0b7d93f2c4e5a6b7180c9d2e3f4a5b6c",
      treeId: "fleet-staging",
      lastSeq: 9,
      loadedCount: 1,
      setSha256: "7c8d9e0f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5",
      loadedUpatches: ["runc-fd-guard"],
      lastSeenAt: new Date(now - 85_000).toISOString(),
    },
    {
      nodeKey: "000bdeadbeef112233445566778899aabbccddeeff00112233445566778899aabbcc",
      hostName: "legacy-bastion-05",
      akName: "000bdeadbeef112233445566778899aabbccddeeff00112233445566778899aabbcc",
      quotePresent: true,
      quoteVerified: false,
      tpmResetCount: 1,
      tpmClock: "12004",
      historyContradiction: true,
      quoteVerificationError: "TPM resetCount regressed (expected >= 5, observed 1) — possible VM snapshot rollback.",
      verdict: "tampered",
      cond: 1280,
      conditions: decodeCondBits(1280),
      flags: 4,
      tamperTotal: 3,
      integrityTotal: 1,
      kernelRelease: "6.8.0-generic",
      imageId: "ubuntu-legacy-bastion",
      imageVersion: "2025.09.10",
      imageRoot: null,
      treeId: "fleet-legacy",
      lastSeq: 4,
      loadedCount: 1,
      setSha256: null,
      loadedUpatches: ["java-spring-guard"],
      lastSeenAt: new Date(now - 190_000).toISOString(),
    },
  ];

  const fixes: ShirudoUpatchFixRecord[] = [
    {
      upatchId: "xz-lzma-guard",
      advisoryId: "CVE-2024-3094",
      treeId: "fleet-prod",
      shieldKind: "bpf_upatch",
      source: "tree",
      updatedAt: new Date(now - 3600_000).toISOString(),
    },
    {
      upatchId: "http2-rst-limit",
      advisoryId: "CVE-2023-44487",
      treeId: "fleet-prod",
      shieldKind: "bpf_upatch",
      source: "tree",
      updatedAt: new Date(now - 7200_000).toISOString(),
    },
    {
      upatchId: "openssh-regresshion-guard",
      advisoryId: "CVE-2024-6387",
      treeId: "fleet-prod-eu",
      shieldKind: "bpf_upatch",
      source: "cli",
      updatedAt: new Date(now - 5400_000).toISOString(),
    },
    {
      upatchId: "runc-fd-guard",
      advisoryId: "CVE-2024-21626",
      treeId: "fleet-staging",
      shieldKind: "bpf_upatch",
      source: "tree",
      updatedAt: new Date(now - 10800_000).toISOString(),
    },
    {
      upatchId: "java-spring-guard",
      advisoryId: "CVE-2022-22965",
      treeId: "fleet-legacy",
      shieldKind: "java_agent",
      source: "manual",
      updatedAt: new Date(now - 14400_000).toISOString(),
    },
  ];

  const recentHits: ShirudoShieldHitRecord[] = [
    {
      id: 1,
      nodeKey: nodes[0].nodeKey,
      hostName: "prod-api-shield-01",
      upatchId: "http2-rst-limit",
      mapName: "rst_blocked",
      advisoryId: "CVE-2023-44487",
      hitCount: 14,
      observedAt: new Date(now - 120_000).toISOString(),
    },
    {
      id: 2,
      nodeKey: nodes[1].nodeKey,
      hostName: "prod-worker-shield-02",
      upatchId: "xz-lzma-guard",
      mapName: "sshd_hook_guard",
      advisoryId: "CVE-2024-3094",
      hitCount: 2,
      observedAt: new Date(now - 300_000).toISOString(),
    },
    {
      id: 3,
      nodeKey: nodes[2].nodeKey,
      hostName: "prod-edge-eu-03",
      upatchId: "openssh-regresshion-guard",
      mapName: "sshd_sigalrm_blocked",
      advisoryId: "CVE-2024-6387",
      hitCount: 19,
      observedAt: new Date(now - 95_000).toISOString(),
    },
    {
      id: 4,
      nodeKey: nodes[2].nodeKey,
      hostName: "prod-edge-eu-03",
      upatchId: "http2-rst-limit",
      mapName: "rst_blocked",
      advisoryId: "CVE-2023-44487",
      hitCount: 28,
      observedAt: new Date(now - 410_000).toISOString(),
    },
    {
      id: 5,
      nodeKey: nodes[3].nodeKey,
      hostName: "staging-gpu-04",
      upatchId: "runc-fd-guard",
      mapName: "proc_fd_denied",
      advisoryId: "CVE-2024-21626",
      hitCount: 7,
      observedAt: new Date(now - 640_000).toISOString(),
    },
  ];

  return {
    nodes,
    fixes,
    recentHits,
    summary: {
      totalNodes: nodes.length,
      healthyNodes: nodes.filter((n) => n.verdict === "ok" || n.verdict === "degraded").length,
      tamperedNodes: nodes.filter((n) => n.verdict === "tampered" || n.verdict === "lsm-off").length,
      quotedNodes: nodes.filter((n) => n.quotePresent).length,
      verifiedNodes: nodes.filter((n) => n.quoteVerified).length,
      contradictionNodes: nodes.filter((n) => n.historyContradiction).length,
      shieldedAdvisories: 4,
      totalBlockedHits: recentHits.reduce((sum, h) => sum + h.hitCount, 0),
    },
  };
}
