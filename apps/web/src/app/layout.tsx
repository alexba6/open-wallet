import '@open-wallet/ui/globals.css';
import { cn } from '@open-wallet/ui/lib/utils';
import type { Metadata } from 'next';
import { Geist, JetBrains_Mono } from 'next/font/google';
import { Providers } from './providers';

// The variable names are not free: `globals.css` declares `--font-sans` and
// `--font-mono` in `@theme`, and Tailwind refers to them from the `theme` layer. This
// unlayered class is what gives them their value — naming it otherwise leaves the
// reference spinning in a void.
const fontSans = Geist({
  variable: '--font-sans',
  subsets: ['latin'],
});

const jetbrainsMono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono' });

export const metadata: Metadata = {
  title: 'open-wallet',
  description: 'Personal wealth tracking',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={cn(
        'h-full',
        'antialiased',
        fontSans.variable,
        'font-mono',
        jetbrainsMono.variable,
      )}
    >
      {/* `h-full`, not `min-h-full`: without this bound, `body` grows with the content
          and the whole page scrolls — sidebar included. Scrolling must stay internal to
          `<main>`.

          `suppressHydrationWarning`: browser extensions graft their own attributes onto
          `<body>` before React hydrates (`cz-shortcut-listen` for ColorZilla, among
          others), and the mismatch surfaces as a hydration warning that no code here can
          fix. It only applies to this element, never to its descendants: a real mismatch
          in the application will still show. */}
      <body suppressHydrationWarning className="flex h-full flex-col overflow-hidden">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
