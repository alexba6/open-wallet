/**
 * Contract procedures deliberately absent from the MCP server, with the reason. The
 * exhaustiveness test (`coverage.spec.ts`) requires every procedure to be either
 * covered by a tool (`covers`) or listed here: a route added to the contract without a
 * decision on the MCP side fails the suite.
 */
export const NOT_EXPOSED: Readonly<Record<string, string>> = {
  'auth.providers': 'Serves the sign-in screen; irrelevant to an already authenticated client.',
  'auth.login': 'Password sign-in: never through a third-party client.',
  'auth.changePassword': 'The password is changed in the application, not by an assistant.',
  'health.check': 'Technical probe.',
  'households.create':
    'The token is bound to one household: creating another would not help this client.',
  'households.switch':
    'The token is bound to one household; switching requires another authorization.',
  'households.leave': 'Leaving a household is decided in the application.',
  'oauth.getRequest': 'Consent screen: reserved for the user session.',
  'oauth.approve': 'A client cannot consent on its own behalf.',
  'oauth.deny': 'Consent screen: reserved for the user session.',
  'oauth.grants': 'Connected applications: managed in the application.',
  'oauth.revokeGrant': 'Connected applications: managed in the application.',
  'oauth.endpoints': 'Server addresses: the assistant already knows them, it connected there.',
};
