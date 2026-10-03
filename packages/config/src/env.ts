import { z } from 'zod';

/**
 * Server environment schema (apps/api, jobs, scripts).
 *
 * Rule: no variable is read through `process.env` anywhere else in the code. It is
 * declared here, validated once at startup, and the result is injected. A missing
 * variable must fail the boot, not produce an `undefined` that surfaces three screens
 * later.
 */
export const serverEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  /** Public origin of the application, used for OIDC redirects. */
  APP_URL: z.url().default('http://localhost:3000'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TZ: z.string().default('Europe/Paris'),

  DATABASE_URL: z.string().startsWith('postgresql://'),
  REDIS_URL: z.string().startsWith('redis://'),

  /**
   * Object storage — optional as long as no feature uses it (documents). Requiring it
   * until then forced people to set dummy values.
   */
  S3_ENDPOINT: z.url().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  S3_BUCKET: z.string().min(1).default('open-wallet-documents'),
  /**
   * MinIO and most self-hosted S3 refuse the virtual-hosted style without a dedicated
   * DNS.
   */
  S3_FORCE_PATH_STYLE: z.stringbool().default(true),

  /**
   * Local authentication (email + password).
   *
   * Enabled by default: it is the only method that works without an external
   * dependency, hence the only one to rely on to open a new instance. Turning it off
   * only makes sense once SSO is in place.
   */
  AUTH_PASSWORD_ENABLED: z.stringbool().default(true),

  /** OIDC — optional: the provider (Authentik, Keycloak…) is external. */
  OIDC_ISSUER: z.url().optional(),
  OIDC_CLIENT_ID: z.string().optional(),
  OIDC_CLIENT_SECRET: z.string().optional(),
  /** Label of the SSO button on the sign-in screen. */
  OIDC_LABEL: z.string().default('Authentik'),

  SESSION_COOKIE_NAME: z.string().default('sid'),
  SESSION_TTL_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(60 * 60 * 24 * 30),
  /** Signing key of the session cookie — 32 bytes minimum. */
  SESSION_SECRET: z.string().min(32).optional(),

  /**
   * Public address of the MCP server, reachable from the Internet by Claude's servers
   * (`https://open-wallet-mcp.example.com`). Optional: without it, only the internal
   * address `APP_URL` acts as the OAuth issuer, which is enough for a local client such
   * as Claude Code.
   */
  OAUTH_PUBLIC_URL: z.url().optional(),

  /** OCR — planned, not used yet. */
  MISTRAL_API_KEY: z.string().optional(),
});

/**
 * Consistency between related variables.
 *
 * An active sign-in method without a cookie signing key would give an unsigned session:
 * better to refuse to start than to find out in production.
 */
export const serverEnvSchemaChecked = serverEnvSchema.superRefine((env, ctx) => {
  const oidcFields = [env.OIDC_ISSUER, env.OIDC_CLIENT_ID, env.OIDC_CLIENT_SECRET];
  const oidcEnabled = oidcFields.every(Boolean);

  if ((oidcEnabled || env.AUTH_PASSWORD_ENABLED) && !env.SESSION_SECRET) {
    ctx.addIssue({
      code: 'custom',
      path: ['SESSION_SECRET'],
      message:
        'required as soon as a sign-in method is active — generate it with `openssl rand -base64 48`',
    });
  }

  if (oidcFields.some(Boolean) && !oidcEnabled) {
    ctx.addIssue({
      code: 'custom',
      path: ['OIDC_ISSUER'],
      message: 'OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET go together',
    });
  }

  const s3Fields = [env.S3_ENDPOINT, env.S3_ACCESS_KEY_ID, env.S3_SECRET_ACCESS_KEY];
  if (s3Fields.some(Boolean) && !s3Fields.every(Boolean)) {
    ctx.addIssue({
      code: 'custom',
      path: ['S3_ENDPOINT'],
      message: 'S3_ENDPOINT, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY go together',
    });
  }

  // An instance without any sign-in method starts, serves /api/health, and lets nobody
  // in. Better to say so at startup.
  if (!oidcEnabled && !env.AUTH_PASSWORD_ENABLED) {
    ctx.addIssue({
      code: 'custom',
      path: ['AUTH_PASSWORD_ENABLED'],
      message:
        'no active sign-in method: enable the password, or configure OIDC_ISSUER / OIDC_CLIENT_ID / OIDC_CLIENT_SECRET',
    });
  }
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

/**
 * Validates `process.env` and returns a typed object. On failure, throws with the
 * exhaustive list of faulty variables — every one of them, not just the first.
 *
 * A variable present but empty (`OIDC_ISSUER=` in a .env) is treated as missing. That
 * is what a line left blank means, and without this normalization it would fail on
 * "invalid URL" instead of letting `optional()` do its job — or worse, would overwrite
 * a default value.
 */
export function parseServerEnv(source: NodeJS.ProcessEnv = process.env): ServerEnv {
  const filled = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined && value.trim() !== ''),
  );

  const result = serverEnvSchemaChecked.safeParse(filled);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment:\n${details}`);
  }

  return result.data;
}
