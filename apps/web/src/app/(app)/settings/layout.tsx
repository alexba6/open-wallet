import { PageBody } from '@/features/layout/page-body';
import { PageHeader } from '@/features/layout/page-header';
import { SettingsNav } from '@/features/settings/settings-nav';

/**
 * The header, the navigation and the reading frame are set once here: each section only
 * has to line up its cards.
 */
export default function SettingsLayout({ children }: LayoutProps<'/settings'>) {
  return (
    <>
      <PageHeader title="Settings" />
      <SettingsNav />

      <PageBody>
        <div className="grid max-w-3xl gap-6">{children}</div>
      </PageBody>
    </>
  );
}
