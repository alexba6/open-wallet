import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@open-wallet/db';
import { z } from 'zod';
import { PrismaService } from '../../shared/prisma/prisma.service.js';
import { CimdFetcher } from './cimd.fetcher.js';
import { randomToken } from './crypto.js';
import { DCR_CLIENT_PREFIX } from './oauth.constants.js';
import { OAuthProtocolError } from './oauth.errors.js';
import { isAcceptableRedirectUri } from './redirect-uri.js';

/** A CIMD document is re-read at most once a day. */
const CIMD_CACHE_MS = 24 * 60 * 60 * 1000;

const MAX_REDIRECT_URIS = 10;

export type OAuthClient = Prisma.OAuthClientModel;

const HttpsUrl = z
  .string()
  .max(2000)
  .refine((value) => {
    try {
      return new URL(value).protocol === 'https:';
    } catch {
      return false;
    }
  }, 'HTTPS URL expected');

/**
 * What a client declares, through dynamic registration or in its CIMD document. Unknown
 * fields are ignored, not refused: clients send others (`software_id`, `scope`…) that
 * do not concern us.
 */
const ClientMetadata = z.object({
  client_name: z.string().trim().min(1).max(100).optional(),
  client_uri: HttpsUrl.optional(),
  logo_uri: HttpsUrl.optional(),
  redirect_uris: z.array(z.string()).min(1).max(MAX_REDIRECT_URIS),
  token_endpoint_auth_method: z.string().optional(),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
});

type ClientMetadata = z.infer<typeof ClientMetadata>;

/**
 * Validates a client's metadata, common to both entry paths.
 *
 * Only public clients are accepted: no secret is issued or checked, PKCE plays that
 * role. This is what Claude and Claude Code do.
 */
function validateMetadata(raw: unknown): ClientMetadata {
  const parsed = ClientMetadata.safeParse(raw);
  if (!parsed.success) {
    throw new OAuthProtocolError(
      'invalid_client_metadata',
      `Invalid metadata: ${parsed.error.issues.map((issue) => issue.path.join('.') || issue.message).join(', ')}.`,
    );
  }

  const metadata = parsed.data;

  const badRedirect = metadata.redirect_uris.find((uri) => !isAcceptableRedirectUri(uri));
  if (badRedirect) {
    throw new OAuthProtocolError(
      'invalid_redirect_uri',
      `Redirect address refused: ${badRedirect}. HTTPS, or http://localhost on the loopback.`,
    );
  }

  if (
    metadata.token_endpoint_auth_method !== undefined &&
    metadata.token_endpoint_auth_method !== 'none'
  ) {
    throw new OAuthProtocolError(
      'invalid_client_metadata',
      'Only public clients are accepted (token_endpoint_auth_method = none).',
    );
  }

  // A client may declare grant types this server does not know: claude.ai for example
  // announces `urn:ietf:params:oauth:grant-type:jwt-bearer`, for enterprise-managed
  // authentication. They are ignored, without refusing the client: `/token` will answer
  // `unsupported_grant_type` if it uses them. Only the grant type this server needs
  // matters, the authorization code.
  if (metadata.grant_types && !metadata.grant_types.includes('authorization_code')) {
    throw new OAuthProtocolError(
      'invalid_client_metadata',
      'grant_types must include authorization_code.',
    );
  }

  if (metadata.response_types && !metadata.response_types.includes('code')) {
    throw new OAuthProtocolError('invalid_client_metadata', 'response_types must include code.');
  }

  return metadata;
}

/** A CIMD `client_id`: an HTTPS URL with a path, without fragment or credentials. */
function asCimdUrl(clientId: string): URL | null {
  try {
    const url = new URL(clientId);
    const valid =
      url.protocol === 'https:' &&
      url.pathname !== '/' &&
      !url.hash &&
      !url.username &&
      !url.password;
    return valid ? url : null;
  } catch {
    return null;
  }
}

export interface RegisteredClient {
  client_id: string;
  client_id_issued_at: number;
  client_name: string;
  redirect_uris: string[];
  grant_types: string[];
  response_types: string[];
  token_endpoint_auth_method: 'none';
}

@Injectable()
export class OAuthClientsService {
  private readonly logger = new Logger(OAuthClientsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cimd: CimdFetcher,
  ) {}

  /** Dynamic registration (RFC 7591). */
  async register(raw: unknown): Promise<RegisteredClient> {
    const metadata = validateMetadata(raw);

    const client = await this.prisma.system.oAuthClient.create({
      data: {
        clientId: randomToken(DCR_CLIENT_PREFIX),
        kind: 'DCR',
        name: metadata.client_name ?? 'MCP client',
        clientUri: metadata.client_uri ?? null,
        logoUri: metadata.logo_uri ?? null,
        redirectUris: metadata.redirect_uris,
      },
    });

    return {
      client_id: client.clientId,
      client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
      client_name: client.name,
      redirect_uris: client.redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  }

  /**
   * Finds the client of an authorization request.
   *
   * A URL `client_id` is a CIMD client: its document is read (or re-read if older than
   * a day) and cached in the database. If the re-read fails while a version exists,
   * that one is kept rather than cutting off a known client over a temporary outage of
   * its hosting.
   */
  async resolveForAuthorization(clientId: string): Promise<OAuthClient> {
    const existing = await this.prisma.system.oAuthClient.findUnique({ where: { clientId } });
    const cimdUrl = asCimdUrl(clientId);

    if (!cimdUrl) {
      if (existing?.kind !== 'DCR') {
        throw new OAuthProtocolError('invalid_client', 'Unknown client.');
      }
      return existing;
    }

    const fresh =
      existing?.metadataFetchedAt &&
      Date.now() - existing.metadataFetchedAt.getTime() < CIMD_CACHE_MS;
    if (existing && fresh) {
      return existing;
    }

    let metadata: ClientMetadata;
    try {
      const document = await this.cimd.fetch(cimdUrl);
      if ((document as { client_id?: unknown })?.client_id !== clientId) {
        throw new OAuthProtocolError(
          'invalid_client',
          'The client document does not carry its own identifier.',
        );
      }
      metadata = validateMetadata(document);
    } catch (error) {
      if (existing) {
        this.logger.warn(
          `CIMD document of ${clientId} unreadable, cached version kept: ${String(error)}`,
        );
        return existing;
      }
      if (error instanceof OAuthProtocolError) {
        throw error;
      }
      throw new OAuthProtocolError(
        'invalid_client',
        `Client document unreadable: ${String(error)}`,
      );
    }

    const data = {
      name: metadata.client_name ?? cimdUrl.hostname,
      clientUri: metadata.client_uri ?? null,
      logoUri: metadata.logo_uri ?? null,
      redirectUris: metadata.redirect_uris,
      metadataFetchedAt: new Date(),
    };

    return this.prisma.system.oAuthClient.upsert({
      where: { clientId },
      create: { clientId, kind: 'CIMD', ...data },
      update: data,
    });
  }

  /** Client presented to `/token`: it must have been seen at `/authorize`. */
  async findByClientId(clientId: string): Promise<OAuthClient | null> {
    return this.prisma.system.oAuthClient.findUnique({ where: { clientId } });
  }
}
