import type { NextConfig } from 'next';

const API_ORIGIN = process.env.API_ORIGIN ?? 'http://localhost:3001';

/**
 * Hosts allowed to talk to the development server.
 *
 * Since Next 15.3, `next dev` answers 403 to any request to `/_next/*` carrying an
 * `Origin` header that is neither `localhost` nor listed here — the guard lives in
 * `server/lib/router-utils/block-cross-site-dev.js`. Opening the application through
 * the machine's LAN address (http://192.168.x.y:3000) therefore cuts the HMR
 * connection, whose failure ends up reloading the page in a loop: the sign-in screen
 * resets before the form is sent.
 *
 * Patterns are compared segment by segment, dots included, and `*` covers only one
 * segment: `192.168.*.*` does designate a whole private network. A leading `**` covers
 * any number of segments — which is what Tailscale needs, its MagicDNS names having the
 * form `machine.tailnet.ts.net`. Its addresses live in the CGNAT block 100.64.0.0/10,
 * that is, a second byte from 64 to 127: since `*` can only express a whole segment,
 * `100.*.*.*` would cover all of 100.0.0.0/8 and widen the list far beyond Tailscale;
 * the 64 patterns matching exactly this block are therefore enumerated. The setting
 * only exists in development — production serves the application behind a reverse
 * proxy, with no development `/_next` resources to protect.
 */
const TAILSCALE_CGNAT_ORIGINS = Array.from({ length: 64 }, (_, i) => `100.${64 + i}.*.*`);

const DEV_ORIGINS = process.env.WEB_DEV_ORIGINS?.split(',')
  .map((origin) => origin.trim())
  .filter(Boolean) ?? [
  '192.168.*.*',
  '10.*.*.*',
  '172.16.*.*',
  '*.local',
  '**.ts.net',
  ...TAILSCALE_CGNAT_ORIGINS,
];

const nextConfig: NextConfig = {
  // The UI package is shipped as source: Next compiles it.
  transpilePackages: ['@open-wallet/ui'],

  // Minimal runtime for the Docker image (see apps/web/Dockerfile).
  output: 'standalone',

  allowedDevOrigins: DEV_ORIGINS,

  async headers() {
    return [
      {
        // The consent screen is never displayed in a frame: a third-party site could
        // otherwise frame it, hide it, and have "Allow" clicked without the user's
        // knowledge (clickjacking).
        source: '/oauth/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
    ];
  },

  async rewrites() {
    return [
      // In production, the reverse proxy serves / to Next and /api/* to Nest on the
      // same origin. This rewrite reproduces exactly that in development, so that the
      // session cookie behaves the same way here and there.
      {
        source: '/api/:path*',
        destination: `${API_ORIGIN}/api/:path*`,
      },
      // OAuth discovery documents, served by the API at the root of the domain.
      {
        source: '/.well-known/:path(oauth-.*)',
        destination: `${API_ORIGIN}/.well-known/:path`,
      },
    ];
  },
};

export default nextConfig;
