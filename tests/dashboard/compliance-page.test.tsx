import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import CompliancePage from "@/app/dashboard/compliance/page";
import { TaskCenterProvider } from "@/components/TaskCenterProvider";

function renderPage() {
  return render(
    <TaskCenterProvider>
      <CompliancePage />
    </TaskCenterProvider>
  );
}

describe("CompliancePage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith("/api/compliance/history")) {
        return { ok: true, json: async () => [] } as Response;
      }
      if (url.startsWith("/api/compliance")) {
        return {
          ok: true,
          json: async () => ({
            standard: "SOC 2 Type II",
            generatedAt: "2026-11-24T10:00:00.000Z",
            totalControls: 1,
            passingControls: 0,
            failingControls: 1,
            warningControls: 0,
            suppressedControls: 0,
            score: 0,
            categories: [
              {
                id: "gcp:CC6",
                name: "Logical and Physical Access Controls",
                description: "Access controls",
                controls: [
                  {
                    id: "gcp:CC6.1.a",
                    title: "No Public Storage Buckets",
                    description: "Buckets must not grant public IAM access.",
                    status: "fail",
                    impact: "critical",
                    evidence: [{ name: "public-assets", projectId: "acme-prod" }],
                    remediationHint: "Remove allUsers from bucket IAM bindings.",
                  },
                ],
              },
            ],
          }),
        } as Response;
      }
      if (url.startsWith("/api/tasks")) {
        return { ok: true, json: async () => ({ tasks: [] }) } as Response;
      }
      return { ok: true, json: async () => ({}) } as Response;
    }) as unknown as typeof fetch;
  });

  it("renders controls without Send to CLI or Create PR buttons", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("No Public Storage Buckets")).toBeInTheDocument();
    });

    expect(screen.queryByRole("button", { name: /send to cli/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /create pr/i })).not.toBeInTheDocument();
  });

  it("supports switching to the NIST PQC Readiness standard tab", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("No Public Storage Buckets")).toBeInTheDocument();
    });

    const pqcTab = screen.getByRole("button", { name: /pqc/i });
    fireEvent.click(pqcTab);

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith("/api/compliance?standard=pqc");
    });
  });
});
