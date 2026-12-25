import express from 'express';
import request from 'supertest';
import { maintenanceModeMiddleware } from '../src/middleware/maintenanceMode';

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use(maintenanceModeMiddleware);

  app.get('/health', (_req, res) => res.status(200).json({ status: 'ok' }));
  app.get('/health/live', (_req, res) => res.status(200).json({ status: 'live' }));
  app.get('/health/ready', (_req, res) => res.status(200).json({ status: 'ready' }));
  app.get('/metrics', (_req, res) => res.status(200).send('up 1'));
  app.get('/api/reconcile', (_req, res) => res.status(200).json({ status: 'ok' }));
  app.get('/api/v1/reconcile', (_req, res) => res.status(200).json({ status: 'ok' }));
  app.post('/api/v1/reconcile', (_req, res) => res.status(200).json({ repaired: 0 }));
  app.get('/api/v1/subscriptions', (_req, res) => res.status(200).json({ items: [] }));

  return app;
}

describe('maintenanceModeMiddleware', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.MAINTENANCE_MODE;
    delete process.env.MAINTENANCE_MESSAGE;
    delete process.env.MAINTENANCE_RETRY_AFTER;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('allows public API requests when MAINTENANCE_MODE is unset or false', async () => {
    const app = createTestApp();

    const resUnset = await request(app).get('/api/v1/subscriptions');
    expect(resUnset.status).toBe(200);

    process.env.MAINTENANCE_MODE = 'false';
    const resFalse = await request(app).get('/api/v1/subscriptions');
    expect(resFalse.status).toBe(200);
  });

  it('returns 503 with documented body and Retry-After header when MAINTENANCE_MODE=true', async () => {
    process.env.MAINTENANCE_MODE = 'true';
    const app = createTestApp();

    const res = await request(app).get('/api/v1/subscriptions');
    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('300');
    expect(res.body).toEqual({
      error: 'Service Unavailable',
      code: 'MAINTENANCE_MODE',
      message: 'The API is currently undergoing scheduled maintenance. Please try again later.',
    });
  });

  it('preserves health probes and metrics during maintenance mode', async () => {
    process.env.MAINTENANCE_MODE = 'true';
    const app = createTestApp();

    expect((await request(app).get('/health')).status).toBe(200);
    expect((await request(app).get('/health/live')).status).toBe(200);
    expect((await request(app).get('/health/ready')).status).toBe(200);
    expect((await request(app).get('/metrics')).status).toBe(200);
  });

  it('preserves read-only recovery endpoints but blocks mutating recovery requests', async () => {
    process.env.MAINTENANCE_MODE = 'true';
    const app = createTestApp();

    expect((await request(app).get('/api/reconcile')).status).toBe(200);
    expect((await request(app).get('/api/v1/reconcile')).status).toBe(200);
    expect((await request(app).post('/api/v1/reconcile')).status).toBe(503);
  });

  it('supports custom MAINTENANCE_MESSAGE and MAINTENANCE_RETRY_AFTER with safe fallback', async () => {
    process.env.MAINTENANCE_MODE = 'true';
    process.env.MAINTENANCE_MESSAGE = 'Planned database migration in progress.';
    process.env.MAINTENANCE_RETRY_AFTER = '120';
    const app = createTestApp();

    const res = await request(app).get('/api/v1/subscriptions');
    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('120');
    expect(res.body.message).toBe('Planned database migration in progress.');

    process.env.MAINTENANCE_RETRY_AFTER = 'invalid';
    const resFallback = await request(app).get('/api/v1/subscriptions');
    expect(resFallback.status).toBe(503);
    expect(resFallback.headers['retry-after']).toBe('300');
  });
});
