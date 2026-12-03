import { auth } from "@/lib/auth";
import { getDeploymentInfo } from "@/lib/deployment-info";
import SettingsClient from "./SettingsClient";

export default async function SettingsPage() {
  const session = await auth();
  const deploymentInfo = getDeploymentInfo();
  return <SettingsClient isDemoUser={!!session?.isDemoUser} deploymentInfo={deploymentInfo} />;
}
