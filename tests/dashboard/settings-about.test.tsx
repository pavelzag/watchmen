import { render, screen, fireEvent } from "@testing-library/react";
import SettingsClient from "@/app/dashboard/settings/SettingsClient";
import { TaskCenterProvider } from "@/components/TaskCenterProvider";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

describe("SettingsClient About tab", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({}),
    })) as unknown as typeof fetch;
  });

  it("displays build number (SHA) and build date in the About tab", async () => {
    render(
      <TaskCenterProvider>
        <SettingsClient
          isDemoUser={false}
          deploymentInfo={{
            version: "0.11.0",
            branch: "master",
            commitSha: "abc1234",
            fullCommitSha: "abc1234def5678901234567890abcdef12345678",
            buildTime: "2026-12-03T12:00:00.000Z",
            deploymentUrl: "watchmen.static.studio",
          }}
        />
      </TaskCenterProvider>
    );

    const aboutTab = screen.getByRole("button", { name: /^about$/i });
    fireEvent.click(aboutTab);

    expect(await screen.findByText("Watchmen Cloud Security Platform")).toBeInTheDocument();
    expect(screen.getByText("v0.11.0")).toBeInTheDocument();
    expect(screen.getByText("abc1234")).toBeInTheDocument();
    expect(screen.getByText("abc1234def5678901234567890abcdef12345678")).toBeInTheDocument();
    expect(screen.getByText("2026-12-03T12:00:00.000Z")).toBeInTheDocument();
    expect(screen.getByText("master")).toBeInTheDocument();
    expect(screen.getByText("watchmen.static.studio")).toBeInTheDocument();
  });
});
