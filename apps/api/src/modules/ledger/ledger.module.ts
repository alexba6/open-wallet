import { Module } from '@nestjs/common';
import { ProductsModule } from '../products/products.module.js';
import { LedgerService } from './application/ledger.service.js';
import { ACCOUNT_LOOKUP } from './application/ports.js';
import { PrismaAccountLookup } from './infrastructure/prisma-account-lookup.js';
import { TransactionRepository } from './infrastructure/transaction.repository.js';
import { TransactionsController } from './interface/transactions.controller.js';

/**
 * Hexagonal module: the use case only knows the `ACCOUNT_LOOKUP` port, whose Prisma
 * implementation is wired here and nowhere else.
 */
@Module({
  imports: [ProductsModule],
  controllers: [TransactionsController],
  providers: [
    LedgerService,
    TransactionRepository,
    { provide: ACCOUNT_LOOKUP, useClass: PrismaAccountLookup },
  ],
  exports: [LedgerService],
})
export class LedgerModule {}
