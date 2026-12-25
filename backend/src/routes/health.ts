/**
 * #134 — Health endpoint.
 * GET /health  →  200 { status: "ok", apiVersion: "v1", ... } | 503 { status: "error", ... }
 *
 * Checks:
 *  1. Soroban RPC is reachable (getHealth)
 *  2. The configured contract ID is resolvable (getContractData produces any response)
 *
 * The response always includes `apiVersion` so monitoring systems and clients
 * can confirm which API version they are speaking to.
 */

import { Router, Request, Response } from 'express';
import { rpc, xdr } from '@stellar/stellar-sdk';
import { DEFAULT_VERSION } from '../middleware/versioning';
import { getPool } from '../db/pool';

async function within<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return Promise.race([promise, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs))]);
}

export function buildHealthRouter(rpcUrl: string, contractId: string): Router {
  const router = Router();
  const server = new rpc.Server(rpcUrl);

  router.get('/live', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok', check: 'liveness' });
  });

  router.get('/ready', async (_req: Request, res: Response) => {
    const checks: Record<string, 'ok' | 'error'> = { database: 'error', rpc: 'error', contract: 'error' };
    try { await within(getPool().query('SELECT 1'), 2_000); checks.database = 'ok'; } catch { /* safe status only */ }
    try { await within(server.getHealth(), 2_000); checks.rpc = 'ok'; } catch { /* safe status only */ }
    if (checks.rpc === 'ok') {
      try { await within(server.getContractData(contractId, xdr.ScVal.scvLedgerKeyContractInstance()), 2_000); checks.contract = 'ok'; }
      catch (err) {
        const message = (err as Error).message ?? '';
        if (message.includes('not found') || message.includes('entryNotFound')) checks.contract = 'ok';
      }
    }
    const ready = Object.values(checks).every((value) => value === 'ok');
    res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not_ready', checks });
  });

  /**
   * @openapi
   * /health:
   *   get:
   *     operationId: getHealth
   *     summary: Service health check
   *     description: Verifies Soroban RPC reachability and contract resolvability.
   *     tags: [Health]
   *     responses:
   *       "200":
   *         description: Service is healthy
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 status:
   *                   type: string
   *                   example: ok
   *                 apiVersion:
   *                   type: string
   *                   example: v1
   *                 checks:
   *                   type: object
   *                   properties:
   *                     rpc:
   *                       type: string
   *                       example: ok
   *                     contract:
   *                       type: string
   *                       example: ok
   *       "503":
   *         description: Service is degraded
   *         content:
   *           application/json:
   *             schema:
   *               $ref: "#/components/schemas/Error"
   */
  router.get('/', async (_req: Request, res: Response) => {
    const checks: Record<string, string> = {};
    let healthy = true;

    // 1. RPC reachability
    try {
      await server.getHealth();
      checks.rpc = 'ok';
    } catch (err) {
      checks.rpc = `error: ${(err as Error).message}`;
      healthy = false;
    }

    // 2. Contract resolvability — getContractData throws when the contract
    //    does not exist or the RPC cannot reach it.
    try {
      await server.getContractData(contractId, xdr.ScVal.scvLedgerKeyContractInstance());
      checks.contract = 'ok';
    } catch (err) {
      const msg = (err as Error).message ?? String(err);
      // A "not found" response still means the RPC resolved the address; anything
      // else (network error, invalid ID) is a real failure.
      if (msg.includes('not found') || msg.includes('entryNotFound')) {
        checks.contract = 'ok';
      } else {
        checks.contract = `error: ${msg}`;
        healthy = false;
      }
    }

    const status = healthy ? 'ok' : 'error';
    res.status(healthy ? 200 : 503).json({
      status,
      apiVersion: DEFAULT_VERSION,
      checks,
    });
  });

  return router;
}
