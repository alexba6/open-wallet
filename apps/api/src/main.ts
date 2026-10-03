import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { ServerEnv } from '@open-wallet/config';
import cookieParser from 'cookie-parser';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { SERVER_ENV } from './shared/config/env.module.js';
import { applyGlobalPrefix } from './shared/http/global-prefix.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // oRPC reads the request body itself: Express's body-parser would consume it first.
    bodyParser: false,
    bufferLogs: true,
  });

  app.useLogger(app.get(Logger));

  const env = app.get<ServerEnv>(SERVER_ENV);

  // The session cookie is signed: a forged identifier is discarded before Redis is even
  // queried.
  app.use(cookieParser(env.SESSION_SECRET));

  // The ingress routes /api/* to Nest without rewriting: the prefix stays here, which
  // keeps a single source of truth for URLs. Only the OAuth discovery documents
  // (/.well-known/…) escape it.
  applyGlobalPrefix(app);

  // A single hop in front of Nest — the reverse proxy in production, Next's rewrite in
  // development. Without this setting, `request.ip` is the proxy's address, the same
  // for everyone: rate limiting sign-in attempts by IP would no longer count anything.
  // The number matters: saying "trust everything" would let a client forge
  // `x-forwarded-for` and get a fresh address on every attempt.
  app.set('trust proxy', 1);

  // Closes Prisma and Redis connections cleanly on SIGTERM.
  app.enableShutdownHooks();

  await app.listen(env.PORT, '0.0.0.0');

  app.get(Logger).log(`API listening on http://localhost:${env.PORT}/api`);
}

void bootstrap();
