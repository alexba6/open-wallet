import { SystemStatus } from '@/features/health/system-status';
import { HouseholdCard, LeaveHouseholdCard, MembersCard } from '@/features/settings/household-card';
import { requireSession } from '@/lib/server-session';

/**
 * The session is already resolved by the layout, but it does not come down here: asking
 * for it again costs a local call and avoids passing the user through three components
 * that have no use for it.
 */
export default async function SettingsGeneralPage() {
  const user = await requireSession();

  return (
    <>
      <HouseholdCard user={user} />
      <MembersCard user={user} />
      <LeaveHouseholdCard user={user} />
      <SystemStatus />
    </>
  );
}
