import { Request, Response, NextFunction } from 'express';

const DEFAULT_MAINTENANCE_MESSAGE =
  'The API is currently undergoing scheduled maintenance. Please try again later.';
const DEFAULT_RETRY_AFTER_SECONDS = 300;

/**
 * Paths that remain accessible during maintenance mode:
 * - Health probes (/health, /health/live, /health/ready)
 * - Prometheus metrics (/metrics)
 */
const EXEMPT_PREFIXES = ['/health', '/metrics'];

/**
 * Read-only recovery endpoints that remain accessible (GET/HEAD only)
 * during maintenance mode so operators and clients can inspect state.
 */
const READ_ONLY_RECOVERY_PREFIXES = ['/api/reconcile', '/api/v1/reconcile'];

function isMaintenanceEnabled(): boolean {
  return process.env.MAINTENANCE_MODE?.toLowerCase() === 'true';
}

function getRetryAfterSeconds(): string {
  const raw = process.env.MAINTENANCE_RETRY_AFTER;
  if (!raw) return String(DEFAULT_RETRY_AFTER_SECONDS);
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return String(DEFAULT_RETRY_AFTER_SECONDS);
  }
  return String(Math.floor(parsed));
}

function isExemptRequest(req: Request): boolean {
  const path = req.path;

  if (EXEMPT_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) {
    return true;
  }

  if (
    (req.method === 'GET' || req.method === 'HEAD') &&
    READ_ONLY_RECOVERY_PREFIXES.some(
      (prefix) => path === prefix || path.startsWith(`${prefix}/`),
    )
  ) {
    return true;
  }

  return false;
}

/**
 * Express middleware that enforces operator-controlled maintenance mode
 * when MAINTENANCE_MODE=true. Preserves health probes and read-only recovery
 * endpoints while returning 503 Service Unavailable for other public API routes.
 */
export function maintenanceModeMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (!isMaintenanceEnabled() || isExemptRequest(req)) {
    next();
    return;
  }

  const retryAfter = getRetryAfterSeconds();
  const message = process.env.MAINTENANCE_MESSAGE?.trim() || DEFAULT_MAINTENANCE_MESSAGE;

  res.setHeader('Retry-After', retryAfter);
  res.status(503).json({
    error: 'Service Unavailable',
    code: 'MAINTENANCE_MODE',
    message,
  });
}
