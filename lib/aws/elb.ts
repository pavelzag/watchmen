import {
    ElasticLoadBalancingV2Client,
    DescribeLoadBalancersCommand,
    DescribeListenersCommand,
} from "@aws-sdk/client-elastic-load-balancing-v2";
import { useMockAwsData, getAwsRegions, logAwsWarning, getAwsClientOptions, type AwsCredentials } from "./client";
import type { AwsLoadBalancer, AwsLoadBalancerListener } from "./types";

async function getMockLoadBalancers(): Promise<AwsLoadBalancer[]> {
    return [
        {
            name: "eks-watchmen-alb",
            arn: "arn:aws:elasticloadbalancing:us-east-1:123456789012:loadbalancer/app/eks-watchmen-alb/1234567890abcdef",
            accountId: "123456789012",
            region: "us-east-1",
            dnsName: "eks-watchmen-alb-123456789.us-east-1.elb.amazonaws.com",
            type: "application",
            scheme: "internet-facing",
            state: "active",
            listeners: [
                { port: 443, protocol: "HTTPS", sslPolicy: "ELBSecurityPolicy-TLS13-1-2-2021-06" },
            ],
        },
        {
            name: "eks-processor-nlb",
            arn: "arn:aws:elasticloadbalancing:us-west-2:123456789012:loadbalancer/net/eks-processor-nlb/abcdef1234567890",
            accountId: "123456789012",
            region: "us-west-2",
            dnsName: "eks-processor-nlb-987654321.us-west-2.elb.amazonaws.com",
            type: "network",
            scheme: "internet-facing",
            state: "active",
            listeners: [
                { port: 443, protocol: "TLS", sslPolicy: "ELBSecurityPolicy-TLS13-1-3-PQ-2025-09" },
            ],
        }
    ];
}

async function getRealLoadBalancers(creds?: AwsCredentials): Promise<AwsLoadBalancer[]> {
    const regions = getAwsRegions();
    console.info("[aws/elb] scanning regions", { regions });
    const results = await Promise.allSettled(
        regions.map(async (region) => {
            const client = new ElasticLoadBalancingV2Client(getAwsClientOptions(region, creds));
            const lbs: AwsLoadBalancer[] = [];
            let marker: string | undefined;

            do {
                const res = await client.send(new DescribeLoadBalancersCommand({ Marker: marker }));
                const items = res.LoadBalancers ?? [];

                for (const lb of items) {
                    const arn = lb.LoadBalancerArn;
                    let listeners: AwsLoadBalancerListener[] | undefined;
                    if (arn) {
                        try {
                            const lRes = await client.send(new DescribeListenersCommand({ LoadBalancerArn: arn }));
                            listeners = (lRes.Listeners ?? []).map((l) => ({
                                port: l.Port ?? 0,
                                protocol: l.Protocol ?? "",
                                sslPolicy: l.SslPolicy ?? undefined,
                            }));
                        } catch {
                            // Non-fatal if DescribeListeners is not permitted
                        }
                    }

                    const accountFromArn = arn?.split(":")[4];
                    lbs.push({
                        name: lb.LoadBalancerName ?? "",
                        arn,
                        accountId: accountFromArn || lb.CanonicalHostedZoneId?.split(":")[0] || "unknown",
                        region,
                        dnsName: lb.DNSName ?? "",
                        type: lb.Type ?? "application",
                        scheme: lb.Scheme === "internal" ? "internal" : "internet-facing",
                        state: lb.State?.Code ?? "active",
                        listeners,
                    });
                }
                marker = res.NextMarker;
            } while (marker);

            console.info("[aws/elb] region complete", {
                region,
                loadBalancers: lbs.length,
                internetFacing: lbs.filter((lb) => lb.scheme === "internet-facing").length,
                withDnsName: lbs.filter((lb) => Boolean(lb.dnsName)).length,
                traceable: lbs.filter((lb) => lb.dnsName && lb.scheme === "internet-facing" && lb.state !== "failed").length,
                samples: lbs.slice(0, 3).map((lb) => ({
                    name: lb.name,
                    type: lb.type,
                    scheme: lb.scheme,
                    state: lb.state,
                    hasDnsName: Boolean(lb.dnsName),
                })),
            });
            return lbs;
        })
    );

    const loaded = results
        .filter((r, i): r is PromiseFulfilledResult<AwsLoadBalancer[]> => {
            if (r.status === "rejected") logAwsWarning("elb", regions[i], r.reason);
            return r.status === "fulfilled";
        })
        .flatMap((r) => r.value);
    console.info("[aws/elb] scan complete", {
        regions: regions.length,
        loadBalancers: loaded.length,
        traceable: loaded.filter((lb) => lb.dnsName && lb.scheme === "internet-facing" && lb.state !== "failed").length,
    });
    return loaded;
}

export async function getLoadBalancers(creds?: AwsCredentials, forceMock?: boolean): Promise<AwsLoadBalancer[]> {
    if (useMockAwsData(forceMock)) return getMockLoadBalancers();
    return getRealLoadBalancers(creds);
}
