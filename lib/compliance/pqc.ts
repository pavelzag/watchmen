import type { GcpSnapshot } from "@/lib/gcp/types";
import type { ComplianceReport, ComplianceCategory, ControlResult } from "./types";
import {
  makeControl,
  checkGcpLoadBalancerTls13Pqc,
  checkCloudSQLSSL,
  checkGcpStaticSaKeys,
  checkSAKeyRotation,
  checkGKEWorkloadIdentity,
} from "./checks";

function buildKemControls(snapshot: GcpSnapshot): ControlResult[] {
  return [
    makeControl(
      "PQC-KEM.1",
      "Load Balancer TLS 1.3 & Hybrid PQC Readiness",
      "HTTPS/SSL load balancers must enforce TLS 1.3 (e.g. RESTRICTED/CUSTOM SSL policy with minTlsVersion TLS_1_3) so hybrid post-quantum key exchange (X25519MLKEM768 / FIPS 203) protects traffic against harvest-now, decrypt-later attacks.",
      "high",
      "Attach a GCP SSL policy with minTlsVersion set to TLS_1_3 on all HTTPS/SSL target proxies.",
      checkGcpLoadBalancerTls13Pqc(snapshot)
    ),
    makeControl(
      "PQC-KEM.2",
      "Cloud SQL Data-in-Transit TLS Enforcement",
      "Cloud SQL instances must require SSL/TLS for all client connections so database traffic is encrypted in transit and eligible for TLS 1.3/PQC upgrades.",
      "high",
      "Set Cloud SQL ip_configuration.ssl_mode to ENCRYPTED_ONLY or TRUSTED_CLIENT_CERTIFICATE_REQUIRED and use Cloud SQL Auth Proxy or private VPC connectivity.",
      checkCloudSQLSSL(snapshot)
    ),
  ];
}

function buildIdentityControls(snapshot: GcpSnapshot): ControlResult[] {
  return [
    makeControl(
      "PQC-ID.1",
      "Eliminate Static User-Managed Service Account Keys",
      "User-managed GCP service account keys rely on classical 2048-bit RSA signatures vulnerable to quantum attacks (Shor's algorithm) and long-lived credential theft. Prefer Workload Identity Federation over static keys.",
      "medium",
      "Delete user-managed RSA keys and migrate workloads to Workload Identity / short-lived OIDC federation ahead of ML-DSA (FIPS 204) PKI transitions.",
      checkGcpStaticSaKeys(snapshot)
    ),
    makeControl(
      "PQC-ID.2",
      "Service Account Key Rotation (<= 90 Days)",
      "Where classical user-managed service account keys remain necessary during transition, keys must be rotated within 90 days to minimize cryptographic exposure windows.",
      "high",
      "Rotate user-managed service account keys older than 90 days and schedule automated rotation.",
      checkSAKeyRotation(snapshot)
    ),
    makeControl(
      "PQC-ID.3",
      "GKE Workload Identity Enabled",
      "GKE clusters should use Workload Identity so pods receive short-lived federated tokens instead of mounting static classical service account key files.",
      "high",
      "Enable Workload Identity on all GKE clusters and bind Kubernetes service accounts to IAM service accounts.",
      checkGKEWorkloadIdentity(snapshot)
    ),
  ];
}

export function runGcpPqc(snapshot: GcpSnapshot): ComplianceReport {
  const categories: ComplianceCategory[] = [
    {
      id: "PQC-KEM",
      name: "Key Establishment & Transit (FIPS 203 / ML-KEM)",
      description: "Controls verifying TLS 1.3 and hybrid post-quantum key exchange readiness across edge and database transport.",
      controls: buildKemControls(snapshot),
    },
    {
      id: "PQC-ID",
      name: "Identity, Keys & Signatures (FIPS 204 Transition)",
      description: "Controls reducing reliance on long-lived classical RSA/ECDSA keys ahead of NIST ML-DSA migration.",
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
      : Math.round(((passingControls + suppressedControls + warningControls * 0.5) / totalControls) * 100);

  return {
    standard: "NIST PQC Readiness",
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
