#!/usr/bin/env node
/**
 * Non-mutating synthetic checks for the public SorobanPay frontend and API journey.
 * Verifies landing, /health, and /version endpoints, alerts on sustained failures,
 * and ensures credentials/secrets are never written to logs.
 */

import { pathToFileURL } from 'node:url';

const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_RETRY_DELAY_MS = 1000;

export function redactSensitive(value) {
  if (!value) return '';
  return String(value)
    .replace(/([?&](?:token|key|secret|auth|password|api_key)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/(https?:\/\/)([^:@\s]+):([^@\s]+)@/gi, '$1[REDACTED]:[REDACTED]@');
}

export async function checkEndpoint({
  name,
  url,
  expectedStatus = 200,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  headers = {},
  fetchImpl = fetch,
}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = Date.now();

  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    const latencyMs = Date.now() - start;
    const ok = res.status === expectedStatus;
    return {
      name,
      url: redactSensitive(url),
      ok,
      status: res.status,
      latencyMs,
      error: ok ? null : `Unexpected status ${res.status} (expected ${expectedStatus})`,
    };
  } catch (err) {
    return {
      name,
      url: redactSensitive(url),
      ok: false,
      status: 0,
      latencyMs: Date.now() - start,
      error: redactSensitive(err?.message || String(err)),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function sendAlert({ webhookUrl, summary, failures, fetchImpl = fetch }) {
  if (!webhookUrl) return { sent: false, reason: 'no_webhook_configured' };

  const payload = {
    text: summary,
    failures: failures.map((f) => ({
      name: f.name,
      url: redactSensitive(f.url),
      status: f.status,
      error: redactSensitive(f.error),
    })),
    timestamp: new Date().toISOString(),
  };

  const res = await fetchImpl(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  return { sent: res.ok, status: res.status };
}

export async function runSyntheticChecks({
  frontendUrl,
  apiUrl,
  webhookUrl = '',
  apiKey = '',
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = fetch,
  logger = console,
  sleepImpl = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  if (!frontendUrl || !apiUrl) {
    throw new Error('FRONTEND_URL and API_URL are required');
  }

  const baseFrontend = frontendUrl.replace(/\/+$/, '');
  const baseApi = apiUrl.replace(/\/+$/, '');
  const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};

  const targets = [
    { name: 'frontend-landing', url: `${baseFrontend}/` },
    { name: 'api-health', url: `${baseApi}/health` },
    { name: 'api-version', url: `${baseApi}/version` },
  ];

  let lastResults = [];
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    lastResults = await Promise.all(
      targets.map((t) =>
        checkEndpoint({
          name: t.name,
          url: t.url,
          timeoutMs,
          headers,
          fetchImpl,
        })
      )
    );

    const failures = lastResults.filter((r) => !r.ok);
    if (failures.length === 0) {
      logger.log(
        `[synthetic-check] PASS (attempt ${attempt}/${maxAttempts}): ` +
          lastResults.map((r) => `${r.name}=${r.status} (${r.latencyMs}ms)`).join(', ')
      );
      return { ok: true, attempts: attempt, results: lastResults, alerted: false };
    }

    logger.warn(
      `[synthetic-check] Attempt ${attempt}/${maxAttempts} failed: ` +
        failures.map((f) => `${f.name}:${f.error}`).join('; ')
    );

    if (attempt < maxAttempts && retryDelayMs > 0) {
      await sleepImpl(retryDelayMs);
    }
  }

  const failures = lastResults.filter((r) => !r.ok);
  const summary = `SorobanPay synthetic check sustained failure after ${maxAttempts} attempts: ${failures
    .map((f) => `${f.name} (${f.error})`)
    .join(', ')}`;

  let alerted = false;
  if (webhookUrl) {
    try {
      const alertRes = await sendAlert({ webhookUrl, summary, failures, fetchImpl });
      alerted = alertRes.sent;
    } catch (err) {
      logger.error(`[synthetic-check] Alert delivery failed: ${redactSensitive(err?.message || err)}`);
    }
  }

  logger.error(`[synthetic-check] FAIL: ${summary}`);
  return { ok: false, attempts: maxAttempts, results: lastResults, alerted };
}

async function main() {
  const result = await runSyntheticChecks({
    frontendUrl: process.env.FRONTEND_URL,
    apiUrl: process.env.API_URL,
    webhookUrl: process.env.ALERT_WEBHOOK_URL || '',
    apiKey: process.env.SYNTHETIC_API_KEY || '',
    maxAttempts: Number(process.env.SYNTHETIC_MAX_ATTEMPTS || DEFAULT_MAX_ATTEMPTS),
    retryDelayMs: Number(process.env.SYNTHETIC_RETRY_DELAY_MS || DEFAULT_RETRY_DELAY_MS),
    timeoutMs: Number(process.env.SYNTHETIC_TIMEOUT_MS || DEFAULT_TIMEOUT_MS),
  });

  if (!result.ok) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`[synthetic-check] Fatal error: ${redactSensitive(err?.message || err)}`);
    process.exitCode = 1;
  });
}
