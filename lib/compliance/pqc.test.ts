/** @jest-environment node */

import type { AwsSnapshot } from "@/lib/aws/types";
import type { GcpSnapshot } from "@/lib/gcp/types";
import { checkAwsLoadBalancerPqcTls, classifyAwsSslPolicy } from "./aws-checks";
import { runAwsPqc } from "./aws-pqc";
import { checkGcpLoadBalancerTls13Pqc, checkGcpStaticSaKeys } from "./checks";
import { runGcpPqc } from "./pqc";

function makeGcpSnapshot(overrides: Partial<GcpSnapshot> = {}): GcpSnapshot {
  return {
    snapshotId: "snap-gcp",
    projects: [],
    serviceAccounts: [],
    storageBuckets: [],
    gkeClusters: [],
    vms: [],
    cloudRunServices: [],
    cloudSqlInstances: [],
    bigqueryDatasets: [],
    pubsubTopics: [],
    secrets: [],
    firewallRules: [],
    loadBalancers: [],
    scanWarnings: [],
    fetchedAt: "2026-12-03T00:00:00Z",
    ...overrides,
  };
}

function makeAwsSnapshot(overrides: Partial<AwsSnapshot> = {}): AwsSnapshot {
  return {
    snapshotId: "snap-aws",
    accounts: ["123456789012"],
    regions: ["us-east-1"],
    iamUsers: [],
    iamRoles: [],
    s3Buckets: [],
    eksClusters: [],
    ec2Instances: [],
    lambdaFunctions: [],
    rdsInstances: [],
    redshiftClusters: [],
    snsTopics: [],
    secrets: [],
    securityGroups: [],
    loadBalancers: [],
    fetchedAt: "2026-12-03T00:00:00Z",
    ...overrides,
  };
}

describe("PQC Readiness compliance checks", () => {
  it("flags GCP HTTPS load balancers below TLS_1_3 and passes TLS_1_3", () => {
    const failing = checkGcpLoadBalancerTls13Pqc(
      makeGcpSnapshot({
        loadBalancers: [
          {
            name: "edge-https",
            projectId: "acme-prod",
            type: "Global HTTP(S)",
            protocol: "HTTPS",
            sslPolicyName: "modern-tls12",
            minTlsVersion: "TLS_1_2",
          },
          {
            name: "tcp-nlb",
            projectId: "acme-prod",
            type: "EXTERNAL",
            protocol: "TCP",
          },
        ],
      })
    );
    expect(failing.status).toBe("fail");
    expect(failing.evidence).toEqual([{ name: "edge-https", projectId: "acme-prod" }]);

    const passing = checkGcpLoadBalancerTls13Pqc(
      makeGcpSnapshot({
        loadBalancers: [
          {
            name: "edge-https",
            projectId: "acme-prod",
            type: "Global HTTP(S)",
            protocol: "HTTPS",
            sslPolicyName: "pqc-tls13",
            minTlsVersion: "TLS_1_3",
          },
        ],
      })
    );
    expect(passing.status).toBe("pass");
  });

  it("warns on GCP service accounts with static USER_MANAGED keys", () => {
    const res = checkGcpStaticSaKeys(
      makeGcpSnapshot({
        serviceAccounts: [
          {
            name: "sa-1",
            projectId: "acme-prod",
            uniqueId: "1",
            email: "ci@acme-prod.iam.gserviceaccount.com",
            displayName: "CI",
            disabled: false,
            roles: [],
            keys: [
              {
                name: "k1",
                keyType: "USER_MANAGED",
                validAfterTime: "2026-11-01T00:00:00Z",
                validBeforeTime: "2027-11-01T00:00:00Z",
              },
            ],
          },
        ],
      })
    );
    expect(res.status).toBe("warning");
    expect(res.evidence).toEqual([{ name: "ci@acme-prod.iam.gserviceaccount.com", projectId: "acme-prod" }]);
  });

  it("classifies AWS ELB SSL policies into pqc, tls13, and legacy tiers", () => {
    expect(classifyAwsSslPolicy("ELBSecurityPolicy-TLS13-1-3-PQ-2025-09")).toBe("pqc");
    expect(classifyAwsSslPolicy("ELBSecurityPolicy-TLS13-1-2-2021-06")).toBe("tls13");
    expect(classifyAwsSslPolicy("ELBSecurityPolicy-2016-08")).toBe("legacy");
    expect(classifyAwsSslPolicy(undefined)).toBe("legacy");
  });

  it("fails legacy AWS ELB policies, warns on non-PQ TLS 1.3 policies, and passes PQ policies", () => {
    const legacy = checkAwsLoadBalancerPqcTls(
      makeAwsSnapshot({
        loadBalancers: [
          {
            name: "legacy-alb",
            accountId: "123456789012",
            region: "us-east-1",
            dnsName: "legacy.elb.amazonaws.com",
            type: "application",
            scheme: "internet-facing",
            state: "active",
            listeners: [{ port: 443, protocol: "HTTPS", sslPolicy: "ELBSecurityPolicy-2016-08" }],
          },
        ],
      })
    );
    expect(legacy.status).toBe("fail");

    const tls13NoPq = checkAwsLoadBalancerPqcTls(
      makeAwsSnapshot({
        loadBalancers: [
          {
            name: "tls13-alb",
            accountId: "123456789012",
            region: "us-east-1",
            dnsName: "tls13.elb.amazonaws.com",
            type: "application",
            scheme: "internet-facing",
            state: "active",
            listeners: [{ port: 443, protocol: "HTTPS", sslPolicy: "ELBSecurityPolicy-TLS13-1-2-2021-06" }],
          },
        ],
      })
    );
    expect(tls13NoPq.status).toBe("warning");

    const pqReady = checkAwsLoadBalancerPqcTls(
      makeAwsSnapshot({
        loadBalancers: [
          {
            name: "pq-alb",
            accountId: "123456789012",
            region: "us-east-1",
            dnsName: "pq.elb.amazonaws.com",
            type: "application",
            scheme: "internet-facing",
            state: "active",
            listeners: [{ port: 443, protocol: "HTTPS", sslPolicy: "ELBSecurityPolicy-TLS13-1-3-PQ-2025-09" }],
          },
        ],
      })
    );
    expect(pqReady.status).toBe("pass");
  });

  it("builds full GCP and AWS NIST PQC Readiness compliance reports", () => {
    const gcpReport = runGcpPqc(makeGcpSnapshot());
    expect(gcpReport.standard).toBe("NIST PQC Readiness");
    expect(gcpReport.totalControls).toBe(5);
    expect(gcpReport.score).toBe(100);

    const awsReport = runAwsPqc(makeAwsSnapshot());
    expect(awsReport.standard).toBe("NIST PQC Readiness (AWS)");
    expect(awsReport.totalControls).toBe(7);
    expect(awsReport.score).toBe(100);
  });
});
