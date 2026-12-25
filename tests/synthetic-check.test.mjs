import test from 'node:test';
import assert from 'node:assert/strict';
import { runSyntheticChecks, redactSensitive } from '../scripts/synthetic-check.mjs';

test('runSyntheticChecks passes when landing, health, and version return 200', async () => {
  const logs = [];
  const logger = {
    log: (m) => logs.push(m),
    warn: (m) => logs.push(m),
    error: (m) => logs.push(m),
  };

  const fetchImpl = async () => ({ status: 200, ok: true });

  const result = await runSyntheticChecks({
    frontendUrl: 'https://app.sorobanpay.example',
    apiUrl: 'https://api.sorobanpay.example',
    maxAttempts: 3,
    retryDelayMs: 0,
    fetchImpl,
    logger,
    sleepImpl: async () => {},
  });

  assert.equal(result.ok, true);
  assert.equal(result.attempts, 1);
  assert.equal(result.alerted, false);
  assert.equal(result.results.length, 3);
  assert.ok(logs.some((l) => l.includes('PASS')));
});

test('runSyntheticChecks recovers on transient failure without alerting', async () => {
  let callCount = 0;
  const fetchImpl = async (url) => {
    callCount += 1;
    // Fail /health on the first attempt (first 3 calls), succeed on second attempt
    if (callCount <= 3 && url.endsWith('/health')) {
      return { status: 503, ok: false };
    }
    return { status: 200, ok: true };
  };

  const logger = { log: () => {}, warn: () => {}, error: () => {} };

  const result = await runSyntheticChecks({
    frontendUrl: 'https://app.sorobanpay.example',
    apiUrl: 'https://api.sorobanpay.example',
    webhookUrl: 'https://hooks.example.com/alert',
    maxAttempts: 3,
    retryDelayMs: 0,
    fetchImpl,
    logger,
    sleepImpl: async () => {},
  });

  assert.equal(result.ok, true);
  assert.equal(result.attempts, 2);
  assert.equal(result.alerted, false);
});

test('runSyntheticChecks alerts on sustained failure and redacts credentials from logs', async () => {
  const logs = [];
  const logger = {
    log: (m) => logs.push(m),
    warn: (m) => logs.push(m),
    error: (m) => logs.push(m),
  };

  let alertSent = false;
  const fetchImpl = async (url) => {
    if (url.startsWith('https://hooks.example.com')) {
      alertSent = true;
      return { status: 200, ok: true };
    }
    if (url.includes('/version')) {
      return { status: 500, ok: false };
    }
    return { status: 200, ok: true };
  };

  const secretKey = 'super-secret-synthetic-key';
  const result = await runSyntheticChecks({
    frontendUrl: 'https://app.sorobanpay.example',
    apiUrl: 'https://api.sorobanpay.example?token=leaked-token',
    webhookUrl: 'https://hooks.example.com/alert',
    apiKey: secretKey,
    maxAttempts: 2,
    retryDelayMs: 0,
    fetchImpl,
    logger,
    sleepImpl: async () => {},
  });

  assert.equal(result.ok, false);
  assert.equal(result.attempts, 2);
  assert.equal(result.alerted, true);
  assert.equal(alertSent, true);

  const combinedLogs = logs.join('\n');
  assert.equal(combinedLogs.includes(secretKey), false);
  assert.equal(combinedLogs.includes('leaked-token'), false);
  assert.ok(combinedLogs.includes('[REDACTED]'));
});

test('redactSensitive masks query tokens and basic auth credentials', () => {
  const redacted = redactSensitive('https://user:pass@example.com/health?api_key=abc123');
  assert.equal(redacted, 'https://[REDACTED]:[REDACTED]@example.com/health?api_key=[REDACTED]');
});
