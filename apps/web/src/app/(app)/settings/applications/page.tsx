import { ConnectedAppsCard } from '@/features/settings/connected-apps-card';
import { McpEndpointCard } from '@/features/settings/mcp-endpoint-card';

export default function SettingsApplicationsPage() {
  return (
    <>
      <McpEndpointCard />
      <ConnectedAppsCard />
    </>
  );
}
