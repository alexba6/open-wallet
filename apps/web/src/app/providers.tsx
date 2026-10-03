'use client';

import { Toaster } from '@open-wallet/ui/components/sonner';
import { ThemeProvider } from '@open-wallet/ui/components/theme-provider';
import { TooltipProvider } from '@open-wallet/ui/components/tooltip';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NuqsAdapter } from 'nuqs/adapters/next/app';
import { useState } from 'react';

export function Providers({ children }: { children: React.ReactNode }) {
  // One instance per mount: sharing a QueryClient between two server requests would
  // leak one user's data to another.
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  return (
    // Without this provider, the `dark` variant is never set on `<html>` and Toaster's
    // `useTheme()` reads an empty context.
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        {/* A single provider for the whole application: it gives tooltips their shared
            delay — notably those of the sidebar once collapsed to icons. */}
        <TooltipProvider>
          {/* nuqs keeps the filter state in sync with the URL: a filtered view can thus
              be shared and reloaded as is. */}
          <NuqsAdapter>{children}</NuqsAdapter>
        </TooltipProvider>
        <Toaster position="bottom-right" />
      </QueryClientProvider>
    </ThemeProvider>
  );
}
