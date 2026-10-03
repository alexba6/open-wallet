/**
 * OAuth protocol error, as described by RFC 6749.
 *
 * It does not go through oRPC: `/token`, `/register` and `/revoke` answer `{ error,
 * error_description }`, the shape every OAuth client expects. Codes are those of the
 * standard, without home-made variants: Claude, for example, only gives up a refresh
 * cleanly on an `invalid_grant`.
 */
export class OAuthProtocolError extends Error {
  constructor(
    readonly error:
      | 'invalid_request'
      | 'invalid_client'
      | 'invalid_grant'
      | 'unauthorized_client'
      | 'unsupported_grant_type'
      | 'invalid_scope'
      | 'invalid_target'
      | 'invalid_redirect_uri'
      | 'invalid_client_metadata',
    readonly description: string,
    readonly status = error === 'invalid_client' ? 401 : 400,
  ) {
    super(description);
    this.name = 'OAuthProtocolError';
  }

  toJSON(): { error: string; error_description: string } {
    return { error: this.error, error_description: this.description };
  }
}
