'use client';

import { Button } from '@open-wallet/ui/components/button';
import { Database, Home, Palette, Plug, ScrollText, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

/**
 * The sections, in the order people look for them: what describes the household, then
 * what belongs only to oneself, then what is only consulted when in doubt.
 */
const SECTIONS = [
  { href: '/settings', label: 'General', icon: Home },
  { href: '/settings/appearance', label: 'Appearance', icon: Palette },
  { href: '/settings/security', label: 'Security', icon: ShieldCheck },
  { href: '/settings/applications', label: 'Applications', icon: Plug },
  { href: '/settings/data', label: 'Data', icon: Database },
  { href: '/settings/audit-log', label: 'Audit log', icon: ScrollText },
] as const;

/**
 * Settings navigation.
 *
 * One section per route rather than a stack of cards: the audit log and the password
 * are not consulted at the same time nor for the same reason, and each section becomes
 * addressable — a link to "Security" lands on security.
 */
export function SettingsNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Settings sections"
      // `overflow-x-auto`: on a phone the six tabs do not fit side by side, they scroll
      // rather than wrap.
      className="flex shrink-0 items-center gap-1 overflow-x-auto border-border border-b px-4 py-2 sm:px-6"
    >
      {SECTIONS.map((section) => {
        const active =
          section.href === '/settings'
            ? pathname === '/settings'
            : pathname.startsWith(section.href);
        const Icon = section.icon;

        return (
          <Button
            key={section.href}
            variant={active ? 'secondary' : 'ghost'}
            size="sm"
            className="shrink-0"
            render={<Link href={section.href} />}
            nativeButton={false}
            aria-current={active ? 'page' : undefined}
          >
            <Icon data-icon="inline-start" />
            {section.label}
          </Button>
        );
      })}
    </nav>
  );
}
