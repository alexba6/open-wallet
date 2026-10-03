import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import type { ServerEnv } from '@open-wallet/config';
import { LoggerModule } from 'nestjs-pino';
import { SERVER_ENV } from '../config/env.module.js';

/**
 * Structured JSON logging.
 *
 * Three requirements are met here: a `requestId` correlated end to end, redaction of
 * sensitive headers, and a readable format in development without polluting production.
 */
@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [SERVER_ENV],
      useFactory: (env: ServerEnv) => ({
        pinoHttp: {
          level: env.LOG_LEVEL,
          genReqId: (req, res) => {
            const existing = req.headers['x-request-id'];
            const id = typeof existing === 'string' ? existing : randomUUID();
            res.setHeader('x-request-id', id);
            return id;
          },
          // No cookies, tokens or connection strings in the logs.
          redact: {
            paths: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
            remove: true,
          },
          customProps: () => ({ service: 'api' }),
          // The health probe is called every few seconds by Docker: logging it would
          // drown everything else.
          autoLogging: {
            ignore: (req) => req.url === '/api/health',
          },
          transport:
            env.NODE_ENV === 'development'
              ? { target: 'pino-pretty', options: { singleLine: true, translateTime: 'HH:MM:ss' } }
              : undefined,
        },
      }),
    }),
  ],
})
export class LoggingModule {}
