import { Controller, Get, INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import {
  InMemoryStore,
  RedisThrottlerGuard,
  RedisThrottlerModule,
  SkipThrottle,
  Throttle,
} from './index';

@Controller('t')
class TestController {
  @Get('default')
  normal() {
    return { ok: true };
  }

  @Get('tight')
  @Throttle({ default: { limit: 1 } })
  tight() {
    return { ok: true };
  }

  @Get('free')
  @SkipThrottle()
  free() {
    return { ok: true };
  }
}

describe('RedisThrottlerModule (end to end)', () => {
  let app: INestApplication;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        RedisThrottlerModule.forRoot({
          windows: [{ ttl: 60_000, limit: 2 }],
          store: new InMemoryStore(),
        }),
      ],
      controllers: [TestController],
      providers: [{ provide: APP_GUARD, useClass: RedisThrottlerGuard }],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('serves within the limit, then answers 429 with Retry-After', async () => {
    const http = app.getHttpServer();
    await request(http).get('/t/default').expect(200);
    await request(http).get('/t/default').expect(200);
    const limited = await request(http).get('/t/default').expect(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(limited.body.message).toBe('Too Many Requests');
  });

  it('applies a per-route @Throttle override', async () => {
    const http = app.getHttpServer();
    await request(http).get('/t/tight').expect(200);
    await request(http).get('/t/tight').expect(429);
  });

  it('leaves @SkipThrottle routes unlimited', async () => {
    const http = app.getHttpServer();
    for (let i = 0; i < 5; i += 1) {
      await request(http).get('/t/free').expect(200);
    }
  });

  it('budgets routes independently', async () => {
    const http = app.getHttpServer();
    await request(http).get('/t/tight').expect(200);
    await request(http).get('/t/default').expect(200);
  });
});
