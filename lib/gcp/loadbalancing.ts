import { google } from "googleapis";
import { initGoogleAuth, useMockData, logFetchWarning, withProjectRetry } from "./client";
import type { GcpLoadBalancer } from "./types";

async function getMockLoadBalancers(): Promise<GcpLoadBalancer[]> {
    return [
        {
            name: "k8s-ingress-watchmen",
            projectId: "watchmen-demo",
            ipAddress: "34.120.45.67",
            type: "EXTERNAL_HTTP_LB",
            description: "GKE Ingress for watchmen-frontend",
            protocol: "HTTPS",
            sslPolicyName: "watchmen-modern-tls12",
            minTlsVersion: "TLS_1_2",
            sslProfile: "MODERN"
        },
        {
            name: "k8s-service-processor",
            projectId: "watchmen-demo",
            ipAddress: "35.244.11.22",
            type: "EXTERNAL_NETWORK_LB",
            description: "GKE LoadBalancer Service for watchmen-processor",
            protocol: "TCP"
        }
    ];
}

function inferProtocolFromTarget(target?: string | null): string | undefined {
    if (!target) return undefined;
    if (target.includes("/targetHttpsProxies/")) return "HTTPS";
    if (target.includes("/targetHttpProxies/")) return "HTTP";
    if (target.includes("/targetSslProxies/")) return "SSL";
    if (target.includes("/targetTcpProxies/")) return "TCP";
    if (target.includes("/targetGrpcProxies/")) return "GRPC";
    return undefined;
}

async function getRealLoadBalancers(projectIds: string[]): Promise<GcpLoadBalancer[]> {
    initGoogleAuth();
    const compute = google.compute("v1");

    const results = await Promise.allSettled(
        projectIds.map(async (projectId) => {
            const lbs: GcpLoadBalancer[] = [];

            // Best-effort SSL policy + HTTPS proxy lookup for TLS/PQC posture
            const sslPolicyBySelfLink = new Map<string, { name: string; minTlsVersion?: string; profile?: string }>();
            const sslPolicyByProxyLink = new Map<string, string | null>();

            try {
                const [policiesRes, httpsProxiesRes, sslProxiesRes] = await Promise.allSettled([
                    compute.sslPolicies.list({ project: projectId }),
                    compute.targetHttpsProxies.list({ project: projectId }),
                    compute.targetSslProxies.list({ project: projectId }),
                ]);

                if (policiesRes.status === "fulfilled") {
                    for (const p of policiesRes.value.data.items ?? []) {
                        if (p.selfLink) {
                            sslPolicyBySelfLink.set(p.selfLink, {
                                name: p.name ?? "",
                                minTlsVersion: p.minTlsVersion ?? undefined,
                                profile: p.profile ?? undefined,
                            });
                        }
                    }
                }
                if (httpsProxiesRes.status === "fulfilled") {
                    for (const proxy of httpsProxiesRes.value.data.items ?? []) {
                        if (proxy.selfLink) sslPolicyByProxyLink.set(proxy.selfLink, proxy.sslPolicy ?? null);
                    }
                }
                if (sslProxiesRes.status === "fulfilled") {
                    for (const proxy of sslProxiesRes.value.data.items ?? []) {
                        if (proxy.selfLink) sslPolicyByProxyLink.set(proxy.selfLink, proxy.sslPolicy ?? null);
                    }
                }
            } catch {
                // Non-fatal: continue with forwarding rule listing
            }

            const resolveTlsFields = (target?: string | null) => {
                const protocol = inferProtocolFromTarget(target);
                if (!target || !sslPolicyByProxyLink.has(target)) {
                    return { protocol };
                }
                const policyLink = sslPolicyByProxyLink.get(target);
                if (!policyLink) {
                    // GCP default when no SSL policy is attached: TLS 1.0 / COMPATIBLE
                    return {
                        protocol,
                        sslPolicyName: "default",
                        minTlsVersion: "TLS_1_0",
                        sslProfile: "COMPATIBLE",
                    };
                }
                const policy = sslPolicyBySelfLink.get(policyLink);
                return {
                    protocol,
                    sslPolicyName: policy?.name ?? policyLink.split("/").pop(),
                    minTlsVersion: policy?.minTlsVersion,
                    sslProfile: policy?.profile,
                };
            };

            // 1. Global Forwarding Rules
            try {
                const globalRes = await withProjectRetry("loadbalancing", projectId, () =>
                    compute.globalForwardingRules.list({ project: projectId })
                );
                for (const rule of globalRes.data.items ?? []) {
                    lbs.push({
                        name: rule.name ?? "",
                        projectId,
                        ipAddress: rule.IPAddress ?? undefined,
                        type: "Global HTTP(S)",
                        description: rule.description ?? undefined,
                        ...resolveTlsFields(rule.target),
                    });
                }
            } catch (err) {
                logFetchWarning("loadbalancing", projectId, err);
            }

            // 2. Regional Forwarding Rules (Aggregated)
            try {
                const regionalRes = await withProjectRetry("loadbalancing", projectId, () =>
                    compute.forwardingRules.aggregatedList({ project: projectId })
                );
                const regionalRules: Array<{
                    name: string;
                    region: string;
                    ipAddress?: string;
                    type: string;
                    description?: string;
                    target?: string | null;
                }> = [];
                const tlsRegions = new Set<string>();

                for (const [regionKey, regionData] of Object.entries(regionalRes.data.items ?? {})) {
                    const region = regionKey.replace("regions/", "");
                    for (const rule of regionData.forwardingRules ?? []) {
                        if (rule.target && (rule.target.includes("/targetHttpsProxies/") || rule.target.includes("/targetSslProxies/"))) {
                            tlsRegions.add(region);
                        }
                        regionalRules.push({
                            name: rule.name ?? "",
                            region,
                            ipAddress: rule.IPAddress ?? undefined,
                            type: rule.loadBalancingScheme ?? "Regional",
                            description: rule.description ?? undefined,
                            target: rule.target,
                        });
                    }
                }

                if (tlsRegions.size > 0) {
                    await Promise.allSettled(
                        [...tlsRegions].map(async (region) => {
                            const [regPolicies, regHttpsProxies] = await Promise.allSettled([
                                compute.regionSslPolicies.list({ project: projectId, region }),
                                compute.regionTargetHttpsProxies.list({ project: projectId, region }),
                            ]);
                            if (regPolicies.status === "fulfilled") {
                                for (const p of regPolicies.value.data.items ?? []) {
                                    if (p.selfLink) {
                                        sslPolicyBySelfLink.set(p.selfLink, {
                                            name: p.name ?? "",
                                            minTlsVersion: p.minTlsVersion ?? undefined,
                                            profile: p.profile ?? undefined,
                                        });
                                    }
                                }
                            }
                            if (regHttpsProxies.status === "fulfilled") {
                                for (const proxy of regHttpsProxies.value.data.items ?? []) {
                                    if (proxy.selfLink) sslPolicyByProxyLink.set(proxy.selfLink, proxy.sslPolicy ?? null);
                                }
                            }
                        })
                    );
                }

                for (const rule of regionalRules) {
                    lbs.push({
                        name: rule.name,
                        projectId,
                        region: rule.region,
                        ipAddress: rule.ipAddress,
                        type: rule.type,
                        description: rule.description,
                        ...resolveTlsFields(rule.target),
                    });
                }
            } catch (err) {
                logFetchWarning("loadbalancing", projectId, err);
            }

            return lbs;
        })
    );

    return results
        .filter((r, i): r is PromiseFulfilledResult<GcpLoadBalancer[]> => {
            if (r.status === "rejected") logFetchWarning("loadbalancing", projectIds[i], r.reason);
            return r.status === "fulfilled";
        })
        .flatMap((r) => r.value);
}

export async function getLoadBalancers(
    projectIds: string[],
    forceMock?: boolean
): Promise<GcpLoadBalancer[]> {
    if (useMockData(forceMock)) return getMockLoadBalancers();
    return getRealLoadBalancers(projectIds);
}
