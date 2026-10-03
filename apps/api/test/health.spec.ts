import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { HealthReport } from '@open-wallet/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';

/**
 * Contract test on the health probe.
 *
 * It requires reachable infrastructure (`pnpm infra:up`): that is precisely its point.
 * A /health that answers 200 without having talked to PostgreSQL proves nothing, and it
 * is the kind of probe that lets an outage go unnoticed.
 */
describe('GET /api/health', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    app.setGlobalPrefix('api');
    await app.init();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  it('answers 200 with a body that matches the contract', async () => {
    const response = await request(app.getHttpServer()).get('/api/health').expect(200);

    // The response is validated against the shared schema, not against a shape copied
    // by hand: if the contract changes, this test sees it.
    const report = HealthReport.parse(response.body);

    expect(report.status).toBe('ok');
    expect(report.checks.database.status).toBe('up');
    expect(report.checks.redis.status).toBe('up');
  });
});
