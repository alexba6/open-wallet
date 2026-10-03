import { Module } from '@nestjs/common';
import { PriceObservationsService } from './price-observations.service.js';
import { ProductsController, ReceiptItemsController } from './products.controller.js';
import { ProductsService } from './products.service.js';
import { ReceiptItemsService } from './receipt-items.service.js';

/**
 * Product catalogue, expense items and price history.
 *
 * Exports the history synchronization: the ledger is what knows when a transaction
 * changes date or status, or disappears.
 */
@Module({
  controllers: [ProductsController, ReceiptItemsController],
  providers: [ProductsService, ReceiptItemsService, PriceObservationsService],
  exports: [PriceObservationsService, ProductsService, ReceiptItemsService],
})
export class ProductsModule {}
