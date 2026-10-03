import { Injectable, Logger } from '@nestjs/common';
import { Algorithm, hash, verify } from '@node-rs/argon2';

/**
 * argon2id parameters, aligned with the OWASP recommendation (19 MiB, 2 passes,
 * parallelism 1) — the first of the "equivalent" sets it offers, the one costing the
 * least memory per check.
 *
 * They are written *into* the digest produced (`$argon2id$v=19$m=…,t=…,p=…$`), so
 * raising them one day invalidates no existing password: verification reads the
 * parameters back from the row, and `needsRehash` flags those to recompute on the next
 * successful pass.
 */
const ARGON2_OPTIONS = {
  algorithm: Algorithm.Argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

/** Recognizes `$argon2id$v=19$m=19456,t=2,p=1$…` and extracts its costs. */
const PARAMETERS = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$/;

@Injectable()
export class PasswordService {
  private readonly logger = new Logger(PasswordService.name);

  /**
   * Comparison digest for a non-existent account.
   *
   * Answering "unknown" without hashing would make the response measurably faster, and
   * the gap would be enough to enumerate registered addresses. The same computation is
   * therefore paid in both cases. It is produced once, on the first unsuccessful
   * attempt.
   */
  private decoyHash?: Promise<string>;

  async hash(plaintext: string): Promise<string> {
    return hash(plaintext, ARGON2_OPTIONS);
  }

  /**
   * Checks a password against a digest, or against a decoy when the account does not
   * exist / has no password (`storedHash` null).
   */
  async verify(storedHash: string | null, plaintext: string): Promise<boolean> {
    if (!storedHash) {
      await this.burnEquivalentTime(plaintext);
      return false;
    }

    try {
      return await verify(storedHash, plaintext);
    } catch (error) {
      // Unreadable digest: corrupted row, or written by another tool. It is a refusal,
      // not a failure — but it deserves a trace.
      this.logger.warn(
        `Invalid password digest in the database: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return false;
    }
  }

  /** Was the digest produced with weaker parameters than today's? */
  needsRehash(storedHash: string): boolean {
    const match = PARAMETERS.exec(storedHash);
    if (!match) {
      return true;
    }

    const [, memory, time, parallelism] = match;
    return (
      Number(memory) < ARGON2_OPTIONS.memoryCost ||
      Number(time) < ARGON2_OPTIONS.timeCost ||
      Number(parallelism) !== ARGON2_OPTIONS.parallelism
    );
  }

  private async burnEquivalentTime(plaintext: string): Promise<void> {
    this.decoyHash ??= hash('decoy-password', ARGON2_OPTIONS);
    await verify(await this.decoyHash, plaintext).catch(() => false);
  }
}
