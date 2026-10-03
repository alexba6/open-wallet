import { Injectable, Logger } from '@nestjs/common';
import { rebuildSnapshots } from '@open-wallet/db';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * Rebuilds the balance cache after any write to the ledger.
 *
 * The typical household of this application holds a few thousand entries — rebuilding
 * its entire history on each mutation costs a few hundred milliseconds, measured on
 * an 18-month dataset (2,345 entries). Within that budget, an incremental
 * recomputation is not worth its complexity until it is truly justified.
 */
@Injectable()
export class SnapshotsService {
  private readonly logger = new Logger(SnapshotsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Must never fail the operation that triggered it: a transaction correctly recorded
   * whose cache lags one recomputation behind is a minor problem — refusing it would
   * not be.
   */
  async rebuild(): Promise<void> {
    try {
      await rebuildSnapshots(this.prisma.system, { tenantId: this.prisma.tenantId });
    } catch (error) {
      this.logger.warn(
        `Snapshot rebuild deferred: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
