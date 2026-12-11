import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import ContainerScanPage from "@/app/dashboard/container-scan/page";
import { TaskCenterProvider } from "@/components/TaskCenterProvider";

function renderPage() {
  return render(
    <TaskCenterProvider>
      <ContainerScanPage />
    </TaskCenterProvider>
  );
}

function mockFetchByRoute(handlers: {
  containerScan: () => any;
  containerScanPost?: () => any;
}) {
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url === "/api/container-scan") {
      return { ok: true, json: async () => handlers.containerScan() } as Response;
    }
    if (url === "/api/container-scan/scan" && handlers.containerScanPost) {
      return { ok: true, json: async () => handlers.containerScanPost!() } as Response;
    }
    if (url.startsWith("/api/tasks")) {
      return { ok: true, json: async () => ({ tasks: [] }) } as Response;
    }
    return { ok: true, json: async () => ({}) } as Response;
  }) as unknown as typeof fetch;
}

describe("ContainerScanPage", () => {
  const writeTextMock = jest.fn(async () => {});

  beforeEach(() => {
    jest.clearAllMocks();
    Object.assign(navigator, {
      clipboard: { writeText: writeTextMock },
    });
  });

  it("renders GCP scan diagnostics with copy buttons when Trivy is unavailable", async () => {
    mockFetchByRoute({
      containerScan: () => ({
        results: [],
        gcpProjects: ["acme-prod"],
        gcpAuthConfigured: true,
        trivyAvailable: false,
        scannedAt: "2026-11-23T15:30:00.000Z",
        warnings: [
          {
            service: "containeranalysis",
            projectId: "acme-prod",
            code: "api_not_enabled",
            retryable: false,
            message: "containeranalysis skipped for acme-prod: API not enabled.",
            detail:
              "Error: Container Analysis API has not been used in project 159171566143 before or it is disabled.",
            requiredApi: "containeranalysis.googleapis.com",
            enableApiCommand:
              "gcloud services enable containeranalysis.googleapis.com --project=acme-prod",
          },
        ],
      }),
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/GCP Container Scan Diagnostics/i)).toBeInTheDocument();
    });

    const copyAllBtn = screen.getByRole("button", { name: /copy all/i });
    fireEvent.click(copyAllBtn);

    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledTimes(1);
    });
    const copiedAll = (writeTextMock.mock.calls[0] as unknown[])[0] as string;
    expect(copiedAll).toContain("gcloud services enable containeranalysis.googleapis.com --project=159171566143");
    expect(copiedAll).toContain("gcloud services enable containeranalysis.googleapis.com --project=acme-prod");
  });

  it("hides optional Container Analysis warnings completely when Trivy is available", async () => {
    mockFetchByRoute({
      containerScan: () => ({
        results: [],
        warnings: [
          {
            service: "containeranalysis",
            projectId: "acme-dev",
            code: "permission_denied",
            retryable: false,
            message: "containeranalysis skipped for acme-dev: permission denied",
          },
        ],
        gcpProjects: ["acme-dev"],
        gcpAuthConfigured: true,
        trivyAvailable: true,
        scannedAt: "2026-11-23T15:30:00.000Z",
      }),
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/No container images found in Artifact Registry/i)).toBeInTheDocument();
    });

    expect(screen.queryByText(/GCP Container Scan Diagnostics/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/containeranalysis skipped/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/GCP Container Analysis is not enabled/i)).not.toBeInTheDocument();
  });

  it("filters by name/CVE/date/severity, paginates results, and omits Send to CLI and Create PR buttons", async () => {
    const now = Date.now();
    const images = Array.from({ length: 12 }, (_, idx) => ({
      imageRef: `europe-west3-docker.pkg.dev/acme-prod/cms/svc-${idx + 1}@sha256:${idx + 1}`,
      imageName: `svc-${idx + 1}:v1.0.${idx}`,
      cloud: "gcp" as const,
      accountId: "acme-prod",
      scannedAt: new Date(now - idx * 86400_000).toISOString(),
      scanner: "trivy",
      scanStatus: "scanned" as const,
      vulnerabilities:
        idx === 0
          ? [
              {
                cveId: "CVE-2026-9999",
                severity: "critical" as const,
                packageName: "openssl",
                installedVersion: "3.0.0",
                fixedVersion: "3.0.2",
                description: "Critical OpenSSL bug",
              },
            ]
          : [
              {
                cveId: `CVE-2026-000${idx}`,
                severity: "low" as const,
                packageName: "busybox",
                installedVersion: "1.35.0",
                description: "Low severity issue",
              },
            ],
      summary:
        idx === 0
          ? { critical: 1, high: 0, medium: 0, low: 0, negligible: 0 }
          : { critical: 0, high: 0, medium: 0, low: 1, negligible: 0 },
    }));

    mockFetchByRoute({
      containerScan: () => ({
        results: images,
        warnings: [],
        gcpProjects: ["acme-prod"],
        gcpAuthConfigured: true,
        trivyAvailable: true,
        scannedAt: new Date(now).toISOString(),
      }),
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("svc-1:v1.0.0")).toBeInTheDocument();
    });

    // Pagination: 10 per page out of 12
    expect(screen.getByText("Showing 1–10 of 12")).toBeInTheDocument();
    expect(screen.queryByText("svc-11:v1.0.10")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /next/i }));
    expect(screen.getByText("Showing 11–12 of 12")).toBeInTheDocument();
    expect(screen.getByText("svc-11:v1.0.10")).toBeInTheDocument();

    // Search by CVE / package name resets to page 1 and filters cleanly
    const searchInput = screen.getByLabelText(/filter container scans/i);
    fireEvent.change(searchInput, { target: { value: "CVE-2026-9999" } });
    expect(screen.getByText("Showing 1–1 of 1")).toBeInTheDocument();
    expect(screen.getByText("svc-1:v1.0.0")).toBeInTheDocument();

    expect(screen.queryByRole("button", { name: /send to cli/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /create pr/i })).not.toBeInTheDocument();
  });

  it("triggers on-demand Trivy scanning for unscanned Artifact Registry images", async () => {
    mockFetchByRoute({
      containerScan: () => ({
        results: [
          {
            imageRef: "europe-west3-docker.pkg.dev/acme-dev/cms/app@sha256:aaa",
            imageName: "app:dev",
            cloud: "gcp",
            accountId: "acme-dev",
            scannedAt: "2026-11-23T15:00:00.000Z",
            vulnerabilities: [],
            summary: { critical: 0, high: 0, medium: 0, low: 0, negligible: 0 },
            scanStatus: "unscanned",
          },
        ],
        warnings: [],
        gcpProjects: ["acme-dev"],
        gcpAuthConfigured: true,
        trivyAvailable: true,
        scannedAt: "2026-11-23T15:30:00.000Z",
      }),
      containerScanPost: () => ({
        scanned: [
          {
            imageRef: "europe-west3-docker.pkg.dev/acme-dev/cms/app@sha256:aaa",
            imageName: "app:dev",
            cloud: "gcp",
            accountId: "acme-dev",
            scannedAt: "2026-11-23T15:35:00.000Z",
            scanner: "trivy",
            scanStatus: "scanned",
            vulnerabilities: [
              {
                cveId: "CVE-2026-9001",
                severity: "critical",
                packageName: "openssl",
                installedVersion: "3.0.0",
                fixedVersion: "3.0.2",
                description: "Critical OpenSSL flaw",
              },
            ],
            summary: { critical: 1, high: 0, medium: 0, low: 0, negligible: 0 },
          },
        ],
        errors: [],
      }),
    });

    renderPage();

    const scanAllBtn = await screen.findByRole("button", { name: /scan unscanned \(1\)/i });
    fireEvent.click(scanAllBtn);

    await waitFor(() => {
      expect(screen.getByText("TRIVY")).toBeInTheDocument();
      expect(screen.getByText("1 CRITICAL")).toBeInTheDocument();
    });

    expect(global.fetch).toHaveBeenCalledWith(
      "/api/container-scan/scan",
      expect.objectContaining({ method: "POST" })
    );
  });

  it("uses custom TerminalSelect dropdowns and filters to the latest image per application", async () => {
    mockFetchByRoute({
      containerScan: () => ({
        results: [
          {
            // Older app image pushed 10 days ago, but Trivy-scanned 1 minute ago
            imageRef: "europe-west3-docker.pkg.dev/acme-prod/cms/web@sha256:old1",
            imageName: "web:v1.0.0",
            cloud: "gcp",
            accountId: "acme-prod",
            imageUpdatedAt: "2026-11-14T10:00:00.000Z",
            scannedAt: "2026-11-24T10:00:00.000Z",
            scanner: "trivy",
            scanStatus: "scanned",
            vulnerabilities: [
              {
                cveId: "CVE-2026-1111",
                severity: "critical",
                packageName: "openssl",
                installedVersion: "3.0.0",
                description: "Old version vuln",
              },
            ],
            summary: { critical: 1, high: 0, medium: 0, low: 0, negligible: 0 },
          },
          {
            // Newer version of the same app pushed yesterday
            imageRef: "europe-west3-docker.pkg.dev/acme-prod/cms/web@sha256:new2",
            imageName: "web:v2.0.0",
            cloud: "gcp",
            accountId: "acme-prod",
            imageUpdatedAt: "2026-11-23T10:00:00.000Z",
            scannedAt: "2026-11-23T10:00:00.000Z",
            scanStatus: "clean",
            vulnerabilities: [],
            summary: { critical: 0, high: 0, medium: 0, low: 0, negligible: 0 },
          },
          {
            // Different project (dev) for same app name
            imageRef: "europe-west3-docker.pkg.dev/acme-dev/cms/web@sha256:dev1",
            imageName: "web:dev-latest",
            cloud: "gcp",
            accountId: "acme-dev",
            imageUpdatedAt: "2026-11-22T10:00:00.000Z",
            scannedAt: "2026-11-22T10:00:00.000Z",
            scanStatus: "unscanned",
            vulnerabilities: [],
            summary: { critical: 0, high: 0, medium: 0, low: 0, negligible: 0 },
          },
        ],
        warnings: [],
        gcpProjects: ["acme-prod", "acme-dev"],
        gcpAuthConfigured: true,
        trivyAvailable: true,
        scannedAt: "2026-11-24T10:00:00.000Z",
      }),
    });

    const { container } = renderPage();

    await waitFor(() => {
      expect(screen.getByText("web:v1.0.0")).toBeInTheDocument();
    });

    // No generic native <select> elements
    expect(container.querySelectorAll("select")).toHaveLength(0);

    // Toggle "Latest per app (2)"
    fireEvent.click(screen.getByRole("button", { name: /latest per app \(2\)/i }));
    expect(screen.queryByText("web:v1.0.0")).not.toBeInTheDocument();
    expect(screen.getByText("web:v2.0.0")).toBeInTheDocument();
    expect(screen.getByText("web:dev-latest")).toBeInTheDocument();

    // Custom TerminalSelect dropdown works (e.g. Status: Clean)
    fireEvent.click(screen.getByRole("button", { name: "Filter by scan status" }));
    fireEvent.click(screen.getByRole("option", { name: "Clean (0 CVEs)" }));
    expect(screen.getByText("web:v2.0.0")).toBeInTheDocument();
    expect(screen.queryByText("web:dev-latest")).not.toBeInTheDocument();
  });

  it("provides an APP dropdown with all available image apps and filters cleanly", async () => {
    mockFetchByRoute({
      containerScan: () => ({
        results: [
          {
            imageRef: "europe-west3-docker.pkg.dev/acme-prod/cms/api-gateway@sha256:1",
            imageName: "api-gateway:1.0.0",
            cloud: "gcp",
            accountId: "acme-prod",
            scannedAt: "2026-11-24T10:00:00.000Z",
            scanner: "trivy",
            scanStatus: "scanned",
            vulnerabilities: [
              {
                cveId: "CVE-2026-1001",
                severity: "critical",
                packageName: "openssl",
                installedVersion: "3.0.0",
                description: "Crit vuln",
              },
            ],
            summary: { critical: 1, high: 0, medium: 0, low: 0, negligible: 0 },
          },
          {
            imageRef: "europe-west3-docker.pkg.dev/acme-prod/cms/worker@sha256:2",
            imageName: "worker:2.0.0",
            cloud: "gcp",
            accountId: "acme-prod",
            scannedAt: "2026-11-24T10:00:00.000Z",
            scanner: "trivy",
            scanStatus: "scanned",
            vulnerabilities: [
              {
                cveId: "CVE-2026-2002",
                severity: "high",
                packageName: "zlib",
                installedVersion: "1.2.0",
                description: "High vuln",
              },
            ],
            summary: { critical: 0, high: 1, medium: 0, low: 0, negligible: 0 },
          },
          {
            imageRef: "europe-west3-docker.pkg.dev/acme-dev/cms/worker@sha256:3",
            imageName: "worker:dev",
            cloud: "gcp",
            accountId: "acme-dev",
            scannedAt: "2026-11-24T10:00:00.000Z",
            scanner: "trivy",
            scanStatus: "clean",
            vulnerabilities: [],
            summary: { critical: 0, high: 0, medium: 0, low: 0, negligible: 0 },
          },
        ],
        warnings: [],
        gcpProjects: ["acme-prod", "acme-dev"],
        gcpAuthConfigured: true,
        trivyAvailable: true,
        scannedAt: "2026-11-24T10:00:00.000Z",
      }),
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("api-gateway:1.0.0")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Filter by image app" }));
    expect(screen.getByRole("option", { name: "All apps (3)" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "api-gateway (1)" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "worker (acme-prod) (1)" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "worker (acme-dev) (1)" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("option", { name: "worker (acme-prod) (1)" }));
    expect(screen.getByText("worker:2.0.0")).toBeInTheDocument();
    expect(screen.queryByText("api-gateway:1.0.0")).not.toBeInTheDocument();
    expect(screen.queryByText("worker:dev")).not.toBeInTheDocument();
    // Severity count pills scope to the selected app
    expect(screen.getByRole("button", { name: /^High \(1\)/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Critical \(0\)/i })).toBeInTheDocument();
  });

  it("allows multi-selecting Critical, High, and Medium severities without extra preset buttons", async () => {
    mockFetchByRoute({
      containerScan: () => ({
        results: [
          {
            imageRef: "europe-west3-docker.pkg.dev/acme-prod/cms/crit-img@sha256:1",
            imageName: "crit-img:1.0",
            cloud: "gcp",
            accountId: "acme-prod",
            scannedAt: "2026-11-24T10:00:00.000Z",
            scanner: "trivy",
            scanStatus: "scanned",
            vulnerabilities: [
              {
                cveId: "CVE-2026-1001",
                severity: "critical",
                packageName: "openssl",
                installedVersion: "3.0.0",
                description: "Crit vuln",
              },
              {
                cveId: "CVE-2026-1002",
                severity: "low",
                packageName: "curl",
                installedVersion: "8.0.0",
                description: "Low vuln inside crit-img",
              },
            ],
            summary: { critical: 1, high: 0, medium: 0, low: 1, negligible: 0 },
          },
          {
            imageRef: "europe-west3-docker.pkg.dev/acme-prod/cms/med-img@sha256:2",
            imageName: "med-img:1.0",
            cloud: "gcp",
            accountId: "acme-prod",
            scannedAt: "2026-11-24T10:00:00.000Z",
            scanner: "trivy",
            scanStatus: "scanned",
            vulnerabilities: [
              {
                cveId: "CVE-2026-2002",
                severity: "medium",
                packageName: "zlib",
                installedVersion: "1.2.0",
                description: "Med vuln",
              },
            ],
            summary: { critical: 0, high: 0, medium: 1, low: 0, negligible: 0 },
          },
          {
            imageRef: "europe-west3-docker.pkg.dev/acme-prod/cms/low-img@sha256:3",
            imageName: "low-img:1.0",
            cloud: "gcp",
            accountId: "acme-prod",
            scannedAt: "2026-11-24T10:00:00.000Z",
            scanner: "trivy",
            scanStatus: "scanned",
            vulnerabilities: [
              {
                cveId: "CVE-2026-3003",
                severity: "low",
                packageName: "busybox",
                installedVersion: "1.35.0",
                description: "Low vuln",
              },
            ],
            summary: { critical: 0, high: 0, medium: 0, low: 1, negligible: 0 },
          },
        ],
        warnings: [],
        gcpProjects: ["acme-prod"],
        gcpAuthConfigured: true,
        trivyAvailable: true,
        scannedAt: "2026-11-24T10:00:00.000Z",
      }),
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("crit-img:1.0")).toBeInTheDocument();
    });

    expect(screen.queryByText(/Crit \+ High \+ Med/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Crit \+ Med/i)).not.toBeInTheDocument();

    // Select Critical + Medium
    fireEvent.click(screen.getByRole("button", { name: /^Critical \(1\)/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Medium \(1\)/i }));

    expect(screen.getByText("crit-img:1.0")).toBeInTheDocument();
    expect(screen.getByText("med-img:1.0")).toBeInTheDocument();
    expect(screen.queryByText("low-img:1.0")).not.toBeInTheDocument();
    expect(screen.getByText(/2 images · 2 matching CVEs/i)).toBeInTheDocument();
    // Unselected Low badge and Low CVE inside crit-img are hidden
    expect(screen.queryByText("1 LOW")).not.toBeInTheDocument();
    expect(screen.queryByText("CVE-2026-1002")).not.toBeInTheDocument();

    // Reset via All
    fireEvent.click(screen.getByRole("button", { name: /^All \(4\)/i }));
    expect(screen.getByText("low-img:1.0")).toBeInTheDocument();
  });

  it("renders copyable scan errors and an email link to zagalsky@gmail.com", async () => {
    mockFetchByRoute({
      containerScan: () => ({
        results: [
          {
            imageRef: "europe-west3-docker.pkg.dev/theinsite-dev/cms-dev-ops/back-office@sha256:bdd",
            imageName: "back-office@sha256:bdd",
            cloud: "gcp",
            accountId: "theinsite-dev",
            scannedAt: "2026-12-10T05:56:27.000Z",
            vulnerabilities: [],
            summary: { critical: 0, high: 0, medium: 0, low: 0, negligible: 0 },
            scanStatus: "unscanned",
          },
          {
            imageRef: "europe-west3-docker.pkg.dev/theinsite-prod/cms-prod-ops/back-office@sha256:1bd",
            imageName: "back-office@sha256:1bd",
            cloud: "gcp",
            accountId: "theinsite-prod",
            scannedAt: "2026-12-10T05:56:30.000Z",
            vulnerabilities: [],
            summary: { critical: 0, high: 0, medium: 0, low: 0, negligible: 0 },
            scanStatus: "unscanned",
          },
        ],
        warnings: [],
        gcpProjects: ["theinsite-dev", "theinsite-prod"],
        gcpAuthConfigured: true,
        trivyAvailable: true,
        scannedAt: "2026-12-11T04:16:00.000Z",
      }),
      containerScanPost: () => ({
        scanned: [],
        errors: [
          {
            imageRef: "europe-west3-docker.pkg.dev/theinsite-dev/cms-dev-ops/back-office@sha256:bdd",
            error: "FATAL scan error: unsupported media type",
          },
          {
            imageRef: "europe-west3-docker.pkg.dev/theinsite-prod/cms-prod-ops/back-office@sha256:1bd",
            error: "Trivy scan timed out after 120s",
          },
        ],
      }),
    });

    renderPage();

    const scanAllBtn = await screen.findByRole("button", { name: /scan unscanned \(2\)/i });
    fireEvent.click(scanAllBtn);

    await waitFor(() => {
      expect(screen.getByText(/Container Scan Errors \(2\)/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/FATAL scan error: unsupported media type/i)).toBeInTheDocument();
    expect(screen.getByText(/Trivy scan timed out after 120s/i)).toBeInTheDocument();

    const copyAllBtn = screen.getByRole("button", { name: /copy all/i });
    fireEvent.click(copyAllBtn);

    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledTimes(1);
    });
    const copiedReport = (writeTextMock.mock.calls[0] as unknown[])[0] as string;
    expect(copiedReport).toContain("Watchmen Container Scan Error Report");
    expect(copiedReport).toContain("back-office@sha256:bdd: FATAL scan error: unsupported media type");
    expect(copiedReport).toContain("back-office@sha256:1bd: Trivy scan timed out after 120s");

    const mailLink = screen.getByRole("link", { name: /send to zagalsky@gmail\.com/i });
    const href = mailLink.getAttribute("href") ?? "";
    expect(href).toMatch(/^mailto:zagalsky@gmail\.com\?/);
    expect(decodeURIComponent(href)).toContain("Container scan error (2 failed)");
    expect(decodeURIComponent(href)).toContain("back-office@sha256:bdd");

    fireEvent.click(screen.getByRole("button", { name: /dismiss scan errors/i }));
    expect(screen.queryByText(/Container Scan Errors/i)).not.toBeInTheDocument();
  });

  it("removes skipped non-container OCI artifacts cleanly without showing an error banner", async () => {
    mockFetchByRoute({
      containerScan: () => ({
        results: [
          {
            imageRef: "europe-west3-docker.pkg.dev/theinsite-dev/cms-dev-ops/back-office@sha256:bdd",
            imageName: "back-office@sha256:bdd",
            cloud: "gcp",
            accountId: "theinsite-dev",
            scannedAt: "2026-12-10T05:56:27.000Z",
            vulnerabilities: [],
            summary: { critical: 0, high: 0, medium: 0, low: 0, negligible: 0 },
            scanStatus: "unscanned",
          },
        ],
        warnings: [],
        gcpProjects: ["theinsite-dev"],
        gcpAuthConfigured: true,
        trivyAvailable: true,
        scannedAt: "2026-12-11T04:16:00.000Z",
      }),
      containerScanPost: () => ({
        scanned: [],
        skipped: [
          {
            imageRef: "europe-west3-docker.pkg.dev/theinsite-dev/cms-dev-ops/back-office@sha256:bdd",
            reason: "Non-container OCI artifact (application/vnd.in-toto.provenance+dsse)",
          },
        ],
        errors: [],
      }),
    });

    renderPage();

    const scanAllBtn = await screen.findByRole("button", { name: /scan unscanned \(1\)/i });
    fireEvent.click(scanAllBtn);

    await waitFor(() => {
      expect(screen.queryByText(/back-office@sha256:bdd/i)).not.toBeInTheDocument();
    });
    expect(screen.queryByText(/Container Scan Error/i)).not.toBeInTheDocument();
  });
});
