/** @jest-environment node */

const mockExecFile = jest.fn();

jest.mock("node:child_process", () => ({
  execFile: (...args: any[]) => mockExecFile(...args),
}));

import {
  extractUnsupportedArtifactType,
  formatTrivyError,
  isTrivyAvailable,
  isValidImageRef,
  parseTrivyReport,
  resetTrivyAvailabilityCache,
  scanImageWithTrivy,
} from "@/lib/trivy/scanner";

describe("Trivy scanner", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetTrivyAvailabilityCache();
  });

  it("validates container image references strictly", () => {
    expect(
      isValidImageRef("europe-west3-docker.pkg.dev/acme-prod/cms/app@sha256:abc123")
    ).toBe(true);
    expect(isValidImageRef("--help")).toBe(false);
    expect(isValidImageRef("repo/img; rm -rf /")).toBe(false);
    expect(isValidImageRef("")).toBe(false);
  });

  it("parses and deduplicates Trivy JSON vulnerability reports", () => {
    const report = JSON.stringify({
      Results: [
        {
          Target: "app (alpine 3.20)",
          Vulnerabilities: [
            {
              VulnerabilityID: "CVE-2025-1000",
              PkgName: "openssl",
              InstalledVersion: "3.3.0-r0",
              FixedVersion: "3.3.1-r0",
              Severity: "CRITICAL",
              Title: "OpenSSL buffer overflow\nMore details",
              CVSS: { nvd: { V3Score: 9.8 } },
            },
            {
              VulnerabilityID: "CVE-2025-1000",
              PkgName: "openssl",
              InstalledVersion: "3.3.0-r0",
              FixedVersion: "3.3.1-r0",
              Severity: "CRITICAL",
              Title: "Duplicate entry",
            },
            {
              VulnerabilityID: "CVE-2025-2000",
              PkgName: "curl",
              InstalledVersion: "8.0.0",
              Severity: "HIGH",
              Description: "Curl issue",
              CVSS: { redhat: { V2Score: 7.5 } },
            },
          ],
        },
      ],
    });

    const parsed = parseTrivyReport(report);
    expect(parsed.summary).toEqual({
      critical: 1,
      high: 1,
      medium: 0,
      low: 0,
      negligible: 0,
    });
    expect(parsed.vulnerabilities).toEqual([
      {
        cveId: "CVE-2025-1000",
        severity: "critical",
        packageName: "openssl",
        installedVersion: "3.3.0-r0",
        fixedVersion: "3.3.1-r0",
        description: "OpenSSL buffer overflow",
        cvssScore: 9.8,
      },
      {
        cveId: "CVE-2025-2000",
        severity: "high",
        packageName: "curl",
        installedVersion: "8.0.0",
        fixedVersion: undefined,
        description: "Curl issue",
        cvssScore: 7.5,
      },
    ]);
  });

  it("checks trivy binary availability cleanly and caches positive detection", async () => {
    mockExecFile.mockImplementation((_bin, _args, _opts, cb) => cb(null, { stdout: "Version: 0.76.2", stderr: "" }));
    expect(await isTrivyAvailable()).toBe(true);
    expect(await isTrivyAvailable()).toBe(true);
    expect(mockExecFile).toHaveBeenCalledTimes(1);

    resetTrivyAvailabilityCache();
    mockExecFile.mockImplementation((_bin, _args, _opts, cb) => cb(new Error("ENOENT")));
    expect(await isTrivyAvailable()).toBe(false);
  });

  it("passes oauth2accesstoken via env vars and scans imageRef safely", async () => {
    mockExecFile.mockImplementation((bin, args, opts, cb) => {
      expect(bin).toBe("trivy");
      expect(args).toContain("--image-src");
      expect(args).toContain("remote");
      expect(args).toContain("--cache-backend");
      expect(args).toContain("memory");
      expect(args).toContain("--scanners");
      expect(args).toContain("vuln");
      expect(args[args.length - 1]).toBe("europe-west3-docker.pkg.dev/acme-dev/cms/web@sha256:aaa");
      expect(opts.env.TRIVY_USERNAME).toBe("oauth2accesstoken");
      expect(opts.env.TRIVY_PASSWORD).toBe("gcp-access-token");
      cb(null, { stdout: JSON.stringify({ Results: [] }), stderr: "" });
    });

    const out = await scanImageWithTrivy({
      imageRef: "https://europe-west3-docker.pkg.dev/acme-dev/cms/web@sha256:aaa",
      accessToken: "gcp-access-token",
    });

    expect(out.vulnerabilities).toEqual([]);
    expect(out.summary).toEqual({ critical: 0, high: 0, medium: 0, low: 0, negligible: 0 });
  });

  it("extracts actual stderr reason instead of generic Command failed prefix", async () => {
    const execErr = Object.assign(
      new Error("Command failed: trivy image --format json europe-west3-docker.pkg.dev/acme/ops/app@sha256:123"),
      {
        stderr:
          "2026-12-11T04:00:00Z\tFATAL\tfatal error\timage scan error: scan error: unable to inspect the image: manifest unknown\n",
      }
    );

    expect(formatTrivyError(execErr)).toContain("manifest unknown");
    expect(formatTrivyError(execErr)).not.toContain("Command failed:");

    mockExecFile.mockImplementation((_bin, _args, _opts, cb) => cb(execErr));
    await expect(
      scanImageWithTrivy({
        imageRef: "europe-west3-docker.pkg.dev/acme/ops/app@sha256:123",
      })
    ).rejects.toThrow(/manifest unknown/);
  });

  it("formats timed out Trivy executions clearly", () => {
    const timeoutErr = Object.assign(
      new Error("Command failed: trivy image --timeout 120s repo/app@sha256:456"),
      { killed: true, signal: "SIGTERM", stderr: "" }
    );
    expect(formatTrivyError(timeoutErr)).toBe("Trivy scan timed out after 120s");
  });

  it("prioritizes remote error over local daemon socket errors without clipping", () => {
    const multiSourceErr = Object.assign(
      new Error("Command failed: trivy image ..."),
      {
        stderr: [
          '2026-12-11T04:49:16Z\tFATAL\tFatal error\trun error: image scan error: unable to find the specified image "europe-west3-docker.pkg.dev/theinsite-dev/cms-dev-ops/back-office@sha256:' +
            "a".repeat(64) +
            '" in ["docker" "containerd" "podman" "remote"]: 4 errors occurred:',
          "\t* docker error: unable to inspect the image: Cannot connect to the Docker daemon",
          "\t* containerd error: containerd socket not found",
          "\t* podman error: no podman socket found",
          "\t* remote error: GET https://europe-west3-docker.pkg.dev/v2/theinsite-dev/cms-dev-ops/back-office/manifests/sha256:aaa: MANIFEST_UNKNOWN",
        ].join("\n"),
      }
    );

    const formatted = formatTrivyError(multiSourceErr);
    expect(formatted).toContain("remote error:");
    expect(formatted).toContain("MANIFEST_UNKNOWN");
    expect(formatted).not.toContain("docker error:");
  });

  it("extracts unsupported artifact type from in-toto provenance Trivy errors", () => {
    const provenanceErr = new Error(
      '* remote error: unsupported artifact type "application/vnd.in-toto.provenance+dsse" for image "europe-west3-docker.pkg.dev/theinsite-dev/cms-dev-ops/back-office@sha256:bdd"'
    );
    expect(extractUnsupportedArtifactType(provenanceErr)).toBe(
      "application/vnd.in-toto.provenance+dsse"
    );
    expect(extractUnsupportedArtifactType(new Error("manifest unknown"))).toBeNull();
  });

  it("serializes concurrent scanImageWithTrivy calls to avoid overlapping Trivy executions", async () => {
    let active = 0;
    let maxActive = 0;

    mockExecFile.mockImplementation((_bin, _args, _opts, cb) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      setTimeout(() => {
        active -= 1;
        cb(null, { stdout: JSON.stringify({ Results: [] }), stderr: "" });
      }, 15);
    });

    await Promise.all([
      scanImageWithTrivy({ imageRef: "europe-west3-docker.pkg.dev/acme/cms/a@sha256:111" }),
      scanImageWithTrivy({ imageRef: "europe-west3-docker.pkg.dev/acme/cms/b@sha256:222" }),
    ]);

    expect(maxActive).toBe(1);
    expect(mockExecFile).toHaveBeenCalledTimes(2);
  });
});
