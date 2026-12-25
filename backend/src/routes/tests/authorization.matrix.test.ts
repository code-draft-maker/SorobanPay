import { createHmac } from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { requireAdmin } from '../../middleware/adminAuth';
import { requireMerchant } from '../../middleware/merchantAuth';
import { requireTenant, type TenantRequest } from '../../middleware/tenantAuth';

function signJwt(payload: Record<string, unknown>, secret: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

function createMockRes() {
  const res: Partial<Response> & { statusCode?: number; body?: unknown; locals: Record<string, unknown> } = {
    locals: {},
    status(code: number) {
      this.statusCode = code;
      return this as Response;
    },
    json(payload: unknown) {
      this.body = payload;
      return this as Response;
    },
  };
  return res as Response & { statusCode?: number; body?: unknown };
}

describe('Backend Authorization Matrix Middlewares', () => {
  const origJwtSecret = process.env.JWT_SECRET;
  const origAdminSecret = process.env.ADMIN_JWT_SECRET;

  beforeEach(() => {
    process.env.JWT_SECRET = 'test-merchant-secret';
    process.env.ADMIN_JWT_SECRET = 'test-admin-secret';
  });

  afterAll(() => {
    process.env.JWT_SECRET = origJwtSecret;
    process.env.ADMIN_JWT_SECRET = origAdminSecret;
  });

  describe('requireAdmin', () => {
    it('allows a valid admin JWT', () => {
      const token = signJwt(
        { sub: 'admin-1', role: 'admin', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300 },
        'test-admin-secret',
      );
      const req = { headers: { authorization: `Bearer ${token}` } } as Request;
      const res = createMockRes();
      const next = jest.fn() as NextFunction;

      requireAdmin(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('rejects missing Authorization header with 401', () => {
      const req = { headers: {} } as Request;
      const res = createMockRes();
      const next = jest.fn() as NextFunction;

      requireAdmin(req, res, next);
      expect(res.statusCode).toBe(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('rejects non-admin role with 403 or 401', () => {
      const token = signJwt(
        { sub: 'user-1', role: 'merchant', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300 },
        'test-admin-secret',
      );
      const req = { headers: { authorization: `Bearer ${token}` } } as Request;
      const res = createMockRes();
      const next = jest.fn() as NextFunction;

      requireAdmin(req, res, next);
      expect([401, 403]).toContain(res.statusCode);
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('requireMerchant', () => {
    it('rejects missing Authorization header with 401', () => {
      const req = { headers: {} } as Request;
      const res = createMockRes();
      const next = jest.fn() as NextFunction;

      requireMerchant(req, res, next);
      expect(res.statusCode).toBe(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 503 when JWT_SECRET is not configured', () => {
      delete process.env.JWT_SECRET;
      const req = { headers: { authorization: 'Bearer invalid.token.here' } } as Request;
      const res = createMockRes();
      const next = jest.fn() as NextFunction;

      requireMerchant(req, res, next);
      expect(res.statusCode).toBe(503);
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('requireTenant', () => {
    it('allows requests with tenantId set', () => {
      const req = { tenantId: 'tenant-123' } as TenantRequest;
      const res = createMockRes();
      const next = jest.fn() as NextFunction;

      requireTenant(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('rejects requests without tenantId with 400', () => {
      const req = {} as TenantRequest;
      const res = createMockRes();
      const next = jest.fn() as NextFunction;

      requireTenant(req, res, next);
      expect(res.statusCode).toBe(400);
      expect(next).not.toHaveBeenCalled();
    });
  });
});
