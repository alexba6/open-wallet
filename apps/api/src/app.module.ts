import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ORPCModule } from '@orpc/nest';
import type { Request } from 'express';
import { AccountsModule } from './modules/accounts/accounts.module.js';
import { AnalyticsModule } from './modules/analytics/analytics.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { BudgetsModule } from './modules/budgets/budgets.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { HouseholdsModule } from './modules/households/households.module.js';
import { LedgerModule } from './modules/ledger/ledger.module.js';
import { McpModule } from './modules/mcp/mcp.module.js';
import { MerchantsModule } from './modules/merchants/merchants.module.js';
import { OAuthModule } from './modules/oauth/oauth.module.js';
import { PaymentMethodsModule } from './modules/payment-methods/payment-methods.module.js';
import { ProductsModule } from './modules/products/products.module.js';
import { ReconciliationsModule } from './modules/reconciliations/reconciliations.module.js';
import { SavedViewsModule } from './modules/saved-views/saved-views.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { TagsModule } from './modules/tags/tags.module.js';
import { EnvModule } from './shared/config/env.module.js';
import { ContextModule } from './shared/context/context.module.js';
import { LoggingModule } from './shared/logging/logging.module.js';
import { ORPCExceptionFilter } from './shared/orpc/orpc-exception.filter.js';
import { PrismaModule } from './shared/prisma/prisma.module.js';
import { RedisModule } from './shared/redis/redis.module.js';
import { SnapshotsModule } from './shared/snapshots/snapshots.module.js';

// The oRPC context carries the Express request; the application context (tenantId,
// userId, requestId) lives in ContextModule's AsyncLocalStorage.
declare module '@orpc/nest' {
  interface ORPCGlobalContext {
    request: Request;
  }
}

@Module({
  imports: [
    EnvModule,
    LoggingModule,
    ContextModule,
    PrismaModule,
    RedisModule,
    SnapshotsModule,
    ORPCModule.forRoot({ context: { request: undefined as unknown as Request } }),
    AuthModule,
    HouseholdsModule,
    AccountsModule,
    AuditModule,
    BudgetsModule,
    LedgerModule,
    OAuthModule,
    McpModule,
    MerchantsModule,
    PaymentMethodsModule,
    TagsModule,
    ProductsModule,
    ReconciliationsModule,
    AnalyticsModule,
    SavedViewsModule,
    SettingsModule,
    HealthModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: ORPCExceptionFilter }],
})
export class AppModule {}
