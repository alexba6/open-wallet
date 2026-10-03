import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module.js';
import { AnalyticsModule } from '../analytics/analytics.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { BudgetsModule } from '../budgets/budgets.module.js';
import { LedgerModule } from '../ledger/ledger.module.js';
import { MerchantsModule } from '../merchants/merchants.module.js';
import { OAuthModule } from '../oauth/oauth.module.js';
import { PaymentMethodsModule } from '../payment-methods/payment-methods.module.js';
import { ProductsModule } from '../products/products.module.js';
import { ReconciliationsModule } from '../reconciliations/reconciliations.module.js';
import { SavedViewsModule } from '../saved-views/saved-views.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { TagsModule } from '../tags/tags.module.js';
import { CompositeTools } from './composite-tools.js';
import { McpController } from './mcp.controller.js';
import { McpServerFactory } from './mcp-server.factory.js';
import { ReadTools } from './read-tools.js';
import { ReferentialTools } from './referential-tools.js';
import { McpResources } from './resources.js';
import { WriteTools } from './write-tools.js';

/**
 * MCP server: tools call the existing business services, in the household context
 * established by the OAuth token.
 */
@Module({
  imports: [
    OAuthModule,
    AccountsModule,
    AnalyticsModule,
    AuditModule,
    BudgetsModule,
    LedgerModule,
    MerchantsModule,
    PaymentMethodsModule,
    ProductsModule,
    ReconciliationsModule,
    SavedViewsModule,
    SettingsModule,
    TagsModule,
  ],
  controllers: [McpController],
  providers: [
    McpServerFactory,
    ReadTools,
    WriteTools,
    CompositeTools,
    ReferentialTools,
    McpResources,
  ],
})
export class McpModule {}
