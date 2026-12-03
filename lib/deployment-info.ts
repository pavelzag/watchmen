function shortSha(value: string | undefined): string {
  const sha = (value ?? "").trim();
  return sha ? sha.slice(0, 7) : "local";
}

function clean(value: string | undefined): string {
  return (value ?? "").trim() || "unknown";
}

function rawCommitSha(): string {
  return (
    process.env.NEXT_PUBLIC_GIT_SHA ||
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.GITHUB_SHA ||
    process.env.COMMIT_SHA ||
    ""
  ).trim();
}

export interface DeploymentInfo {
  version: string;
  branch: string;
  commitSha: string;
  fullCommitSha: string | null;
  buildTime: string | null;
  deploymentUrl: string;
}

/**
 * Exact source commit of this running build.
 * - Vercel sets VERCEL_GIT_COMMIT_SHA automatically.
 * - Cloud Build bakes NEXT_PUBLIC_GIT_SHA via the Dockerfile GIT_SHA build arg.
 * - next.config.ts falls back to `git rev-parse HEAD` during production builds.
 */
export function getBuildSha(): string | null {
  const sha = rawCommitSha();
  return sha ? sha.slice(0, 7) : null;
}

export function getFullBuildSha(): string | null {
  const sha = rawCommitSha();
  return sha || null;
}

export function getBuildTime(): string | null {
  const buildTime = (process.env.NEXT_PUBLIC_BUILD_TIME || process.env.BUILD_TIME || "").trim();
  return buildTime || null;
}

export function getAppVersion(): string {
  return (process.env.NEXT_PUBLIC_APP_VERSION || "").trim() || "0.11.0";
}

export function getDeploymentInfo(): DeploymentInfo {
  const fullSha = rawCommitSha();
  return {
    version: getAppVersion(),
    branch: clean(process.env.VERCEL_GIT_COMMIT_REF || process.env.GITHUB_REF_NAME),
    commitSha: shortSha(fullSha),
    fullCommitSha: fullSha || null,
    buildTime: getBuildTime(),
    deploymentUrl: clean(
      process.env.VERCEL_BRANCH_URL ||
      process.env.VERCEL_PROJECT_PRODUCTION_URL ||
      process.env.VERCEL_URL
    ),
  };
}
