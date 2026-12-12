/** @jest-environment node */

const mockInstancesList = jest.fn();

jest.mock("googleapis", () => ({
  google: {
    sqladmin: jest.fn(() => ({
      instances: { list: mockInstancesList },
    })),
  },
}));

jest.mock("./client", () => ({
  initGoogleAuth: jest.fn(),
  useMockData: jest.fn(() => false),
  logFetchWarning: jest.fn(),
  withProjectRetry: jest.fn((_svc: string, _proj: string, fn: () => Promise<unknown>) => fn()),
}));

import type { CloudSqlInstance, GcpSnapshot } from "./types";
import { getCloudSqlInstances } from "./cloudsql";
import { checkCloudSQLSSL, isCloudSqlSslEnforced } from "@/lib/compliance/checks";

function makeInstance(overrides: Partial<CloudSqlInstance> = {}): CloudSqlInstance {
  return {
    name: "prod-postgres",
    projectId: "acme-prod",
    region: "europe-west3",
    databaseVersion: "POSTGRES_16",
    tier: "db-custom-2-8192",
    state: "RUNNABLE",
    backupEnabled: true,
    requireSsl: false,
    ...overrides,
  };
}

function makeSnapshot(cloudSqlInstances: CloudSqlInstance[]): GcpSnapshot {
  return {
    snapshotId: "snap-sql-ssl",
    projects: [],
    serviceAccounts: [],
    storageBuckets: [],
    gkeClusters: [],
    vms: [],
    cloudRunServices: [],
    cloudSqlInstances,
    bigqueryDatasets: [],
    pubsubTopics: [],
    secrets: [],
    firewallRules: [],
    loadBalancers: [],
    scanWarnings: [],
    fetchedAt: "2026-12-12T00:00:00Z",
  };
}

describe("Cloud SQL SSL enforcement detection", () => {
  it("treats ENCRYPTED_ONLY as enforced even when legacy requireSsl is false", () => {
    expect(isCloudSqlSslEnforced({ sslMode: "ENCRYPTED_ONLY", requireSsl: false })).toBe(true);
    expect(isCloudSqlSslEnforced({ sslMode: "encrypted_only", requireSsl: null })).toBe(true);
  });

  it("treats TRUSTED_CLIENT_CERTIFICATE_REQUIRED as enforced", () => {
    expect(
      isCloudSqlSslEnforced({ sslMode: "TRUSTED_CLIENT_CERTIFICATE_REQUIRED", requireSsl: true })
    ).toBe(true);
    expect(
      isCloudSqlSslEnforced({ sslMode: "TRUSTED_CLIENT_CERTIFICATE_REQUIRED", requireSsl: false })
    ).toBe(true);
  });

  it("gives sslMode precedence over legacy requireSsl when explicitly ALLOW_UNENCRYPTED_AND_ENCRYPTED", () => {
    expect(
      isCloudSqlSslEnforced({ sslMode: "ALLOW_UNENCRYPTED_AND_ENCRYPTED", requireSsl: false })
    ).toBe(false);
    expect(
      isCloudSqlSslEnforced({ sslMode: "ALLOW_UNENCRYPTED_AND_ENCRYPTED", requireSsl: true })
    ).toBe(false);
  });

  it("falls back to legacy requireSsl when sslMode is absent or SSL_MODE_UNSPECIFIED", () => {
    expect(isCloudSqlSslEnforced({ sslMode: "SSL_MODE_UNSPECIFIED", requireSsl: true })).toBe(true);
    expect(isCloudSqlSslEnforced({ sslMode: "SSL_MODE_UNSPECIFIED", requireSsl: false })).toBe(false);
    expect(isCloudSqlSslEnforced({ requireSsl: true })).toBe(true);
    expect(isCloudSqlSslEnforced({ requireSsl: false })).toBe(false);
    expect(isCloudSqlSslEnforced(undefined)).toBe(false);
  });

  it("passes checkCloudSQLSSL for ENCRYPTED_ONLY instances and flags only unencrypted ones", () => {
    const passing = checkCloudSQLSSL(
      makeSnapshot([
        makeInstance({ name: "cms-dev-postgres", sslMode: "ENCRYPTED_ONLY", requireSsl: false }),
        makeInstance({ name: "cms-prod-postgres", sslMode: "TRUSTED_CLIENT_CERTIFICATE_REQUIRED", requireSsl: true }),
        makeInstance({ name: "legacy-ssl-postgres", requireSsl: true }),
      ])
    );
    expect(passing).toEqual({ status: "pass", evidence: [] });

    const failing = checkCloudSQLSSL(
      makeSnapshot([
        makeInstance({ name: "cms-prod-postgres", sslMode: "ENCRYPTED_ONLY", requireSsl: false }),
        makeInstance({ name: "open-postgres", sslMode: "ALLOW_UNENCRYPTED_AND_ENCRYPTED", requireSsl: false }),
        makeInstance({ name: "legacy-open-postgres", requireSsl: false }),
      ])
    );
    expect(failing).toEqual({
      status: "fail",
      evidence: [
        { name: "open-postgres", projectId: "acme-prod" },
        { name: "legacy-open-postgres", projectId: "acme-prod" },
      ],
    });
  });

  it("maps sslMode=ENCRYPTED_ONLY with requireSsl=false from Cloud SQL Admin API to requireSsl=true", async () => {
    mockInstancesList.mockResolvedValueOnce({
      data: {
        items: [
          {
            name: "cms-prod-postgres",
            region: "europe-west3",
            databaseVersion: "POSTGRES_16",
            state: "RUNNABLE",
            settings: {
              tier: "db-custom-2-8192",
              backupConfiguration: { enabled: true },
              ipConfiguration: {
                sslMode: "ENCRYPTED_ONLY",
                requireSsl: false,
              },
            },
          },
          {
            name: "unencrypted-postgres",
            region: "europe-west3",
            databaseVersion: "POSTGRES_16",
            state: "RUNNABLE",
            settings: {
              tier: "db-f1-micro",
              backupConfiguration: { enabled: true },
              ipConfiguration: {
                sslMode: "ALLOW_UNENCRYPTED_AND_ENCRYPTED",
                requireSsl: false,
              },
            },
          },
        ],
      },
    });

    const instances = await getCloudSqlInstances(["theinsite-prod"]);
    expect(instances).toEqual([
      expect.objectContaining({
        name: "cms-prod-postgres",
        projectId: "theinsite-prod",
        requireSsl: true,
        sslMode: "ENCRYPTED_ONLY",
      }),
      expect.objectContaining({
        name: "unencrypted-postgres",
        projectId: "theinsite-prod",
        requireSsl: false,
        sslMode: "ALLOW_UNENCRYPTED_AND_ENCRYPTED",
      }),
    ]);
  });
});
