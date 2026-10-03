import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@open-wallet/contracts';

/**
 * The passwords most tried in stuffing attacks, in normalized form.
 *
 * A list of thirty entries is not a rampart — it is a guard rail. The real rampart is
 * the minimum length and the limit on attempts; this only rules out what would fall on
 * the very first tries.
 */
const FORBIDDEN = new Set([
  'motdepasse',
  'motdepasse1',
  'password',
  'password1',
  'password123',
  'passw0rd',
  'azertyuiop',
  'qwertyuiop',
  '123456789012',
  '1234567890123',
  'administrateur',
  'openwallet',
  'openwallet1',
  'bonjour1234',
  'changemeplease',
  'letmeinplease',
  'iloveyou1234',
  'welcome12345',
]);

export class WeakPasswordError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WeakPasswordError';
  }
}

/**
 * Refuses what breaks within seconds, without imposing composition rules.
 *
 * Requiring "an uppercase letter, a digit, a symbol" moves the problem rather than
 * solving it: it produces predictable variants of the same word and encourages writing
 * them down somewhere. So three things that really matter are checked — the length,
 * absence from attack lists, and the password not being the identifier itself.
 */
export function assertAcceptablePassword(plaintext: string, email: string): void {
  if (plaintext.length < PASSWORD_MIN_LENGTH) {
    throw new WeakPasswordError(
      `The password must be at least ${PASSWORD_MIN_LENGTH} characters long.`,
    );
  }

  if (plaintext.length > PASSWORD_MAX_LENGTH) {
    throw new WeakPasswordError(`The password cannot exceed ${PASSWORD_MAX_LENGTH} characters.`);
  }

  const normalized = plaintext.toLowerCase().replace(/[^a-z0-9]/g, '');

  if (FORBIDDEN.has(normalized)) {
    throw new WeakPasswordError(
      'This password is among the most commonly tried — choose another one.',
    );
  }

  // A single repeated letter or digit would pass the minimum length without adding
  // anything.
  if (new Set(plaintext).size < 5) {
    throw new WeakPasswordError('This password is too repetitive.');
  }

  const localPart = email.split('@')[0]?.toLowerCase() ?? '';
  if (localPart.length >= 4 && normalized.includes(localPart.replace(/[^a-z0-9]/g, ''))) {
    throw new WeakPasswordError('The password must not contain your email name.');
  }
}
