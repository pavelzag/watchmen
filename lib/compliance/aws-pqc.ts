import type { AwsSnapshot } from "@/lib/aws/types";
import type { ComplianceReport, ComplianceCategory, ControlResult } from "./types";
import { makeControl } from "./checks";
import {
  checkAwsLoadBalancerPqcTls,
  checkAwsS3Encryption,
  checkAwsRdsEncryption,
  checkAwsRedshiftEncryption,
  checkAwsStaleAccessKeys,
  checkAwsMultipleActiveKeys,
  checkAwsSecretsRotation,
} from "./aws-checks";

function buildKemControls(snapshot: AwsSnapshot): ControlResult[] {
  return [
    makeControl(
      "PQC-KEM.1",
      "ALB/NLB Hybrid PQC TLS 1.3 Policy (ML-KEM)",
      "HTTPS and TLS listeners on Application and Network Load Balancers should use an AWS hybrid post-quantum TLS 1.3 policy (such as ELBSecurityPolicy-TLS13-1-3-PQ-2025-09 or TLS13-1-2-PQ-2025-09) to negotiate X25519MLKEM768 / ML-KEM key exchange.",
      "high",
      "Update ALB/NLB HTTPS and TLS listeners from legacy TLS 1.2 or non-PQ TLS 1.3 policies to ELBSecurityPolicy-TLS13-1-3-PQ-2025-09 (or TLS13-1-2-PQ-2025-09 if older clients require TLS 1.2 fallback).",
      checkAwsLoadBalancerPqcTls(snapshot)
    ),
  ];
}

function buildSymControls(snapshot: AwsSnapshot): ControlResult[] {
  return [
    makeControl(
      "PQC-SYM.1",
      "S3 Quantum-Resistant Symmetric Encryption at Rest",
      "S3 buckets must use AES-256 server-side encryption (SSE-S3 or SSE-KMS). 256-bit symmetric encryption retains ~128-bit security under Grover's algorithm and meets NIST PQC at-rest guidance.",
      "high",
      "Enable default SSE-S3 or SSE-KMS (AES-256) encryption on all S3 buckets.",
      checkAwsS3Encryption(snapshot)
    ),
    makeControl(
      "PQC-SYM.2",
      "RDS Storage Encryption at Rest",
      "RDS instances must have storage encryption enabled (AES-256 via KMS) to protect data at rest against long-term capture.",
      "high",
      "Enable KMS storage encryption on all RDS instances.",
      checkAwsRdsEncryption(snapshot)
    ),
    makeControl(
      "PQC-SYM.3",
      "Redshift Cluster Encryption at Rest",
      "Redshift clusters must have KMS encryption enabled to ensure analytical datasets use quantum-resistant symmetric encryption at rest.",
      "high",
      "Enable cluster encryption with AWS KMS on all Redshift clusters.",
      checkAwsRedshiftEncryption(snapshot)
    ),
  ];
}

function buildIdentityControls(snapshot: AwsSnapshot): ControlResult[] {
  return [
    makeControl(
      "PQC-ID.1",
      "Rotate Stale IAM Access Keys",
      "Long-lived static IAM credentials widen exposure ahead of PQC transitions. Active access keys unused for 90+ days must be rotated or deactivated in favor of short-lived STS/IAM Role credentials.",
      "high",
      "Deactivate or delete static IAM access keys unused for 90+ days and migrate workloads to IAM Roles.",
      checkAwsStaleAccessKeys(snapshot)
    ),
    makeControl(
      "PQC-ID.2",
      "Eliminate Duplicate Active IAM Access Keys",
      "IAM users should hold at most one active access key to maintain strict credential hygiene during cryptographic migration.",
      "medium",
      "Remove duplicate active IAM access keys.",
      checkAwsMultipleActiveKeys(snapshot)
    ),
    makeControl(
      "PQC-ID.3",
      "Secrets Manager Automatic Rotation",
      "Secrets Manager secrets must have automatic rotation enabled so stored API keys, certificates, and asymmetric credentials turn over regularly.",
      "medium",
      "Enable automatic rotation on all Secrets Manager secrets.",
      checkAwsSecretsRotation(snapshot)
    ),
  ];
}

export function runAwsPqc(snapshot: AwsSnapshot): ComplianceReport {
  const categories: ComplianceCategory[] = [
    {
      id: "PQC-KEM",
      name: "Key Establishment & Transit (FIPS 203 / ML-KEM)",
      description: "Controls verifying hybrid ML-KEM TLS 1.3 policies on AWS load balancer listeners.",
      controls: buildKemControls(snapshot),
    },
    {
      id: "PQC-SYM",
      name: "Symmetric Encryption at Rest (AES-256)",
      description: "Controls ensuring data at rest uses 256-bit symmetric encryption, which remains resilient against quantum search.",
      controls: buildSymControls(snapshot),
    },
    {
      id: "PQC-ID",
      name: "Identity & Credential Hygiene",
      description: "Controls minimizing static long-lived credentials and enforcing key/secret rotation.",
      controls: buildIdentityControls(snapshot),
    },
  ];

  const allControls = categories.flatMap((c) => c.controls);
  const totalControls = allControls.length;
  const passingControls = allControls.filter((c) => c.status === "pass").length;
  const failingControls = allControls.filter((c) => c.status === "fail").length;
  const warningControls = allControls.filter((c) => c.status === "warning").length;
  const suppressedControls = allControls.filter((c) => c.status === "suppressed").length;
  const score =
    totalControls === 0
      ? 100
      : Math.round(
          ((passingControls + suppressedControls + warningControls * 0.5) / totalControls) * 100
        );

  return {
    standard: "NIST PQC Readiness (AWS)",
    generatedAt: new Date().toISOString(),
    totalControls,
    passingControls,
    failingControls,
    warningControls,
    suppressedControls,
    score,
    categories,
  };
}
