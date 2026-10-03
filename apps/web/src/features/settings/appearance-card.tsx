'use client';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@open-wallet/ui/components/card';
import { Skeleton } from '@open-wallet/ui/components/skeleton';
import { useTheme } from '@open-wallet/ui/components/theme-provider';
import { ToggleGroup, ToggleGroupItem } from '@open-wallet/ui/components/toggle-group';
import { Monitor, Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';

const THEMES = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
] as const;

/**
 * Theme choice.
 *
 * The setting lives in the browser, not in the household: two people of the same
 * household need not agree on it. It can therefore only be read after hydration — the
 * server does not know what `localStorage` contains, and showing "Light" before knowing
 * would make the active button jump.
 */
export function AppearanceCard() {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Theme</CardTitle>
        <CardDescription>
          “System” follows the light/dark setting of your device. The{' '}
          <kbd className="rounded border border-border px-1 font-mono text-xs">D</kbd> key switches
          between light and dark from any screen.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {mounted ? (
          <ToggleGroup
            variant="outline"
            spacing={0}
            aria-label="Theme"
            value={[theme ?? 'system']}
            onValueChange={(next) => {
              const [chosen] = next;
              if (chosen) {
                setTheme(chosen);
              }
            }}
          >
            {THEMES.map((option) => {
              const Icon = option.icon;

              return (
                <ToggleGroupItem key={option.value} value={option.value}>
                  <Icon data-icon="inline-start" />
                  {option.label}
                </ToggleGroupItem>
              );
            })}
          </ToggleGroup>
        ) : (
          <Skeleton className="h-8 w-64" />
        )}
      </CardContent>
    </Card>
  );
}
