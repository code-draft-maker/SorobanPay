import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const cookbook = fs.readFileSync(path.join(root, 'docs/api-cookbook.md'), 'utf8');
const retrySemantics = fs.readFileSync(path.join(root, 'docs/retry-semantics.md'), 'utf8');

// 1. Documentation coverage checks
assert.match(cookbook, /## Idempotent Retry Patterns for API Mutations/);
assert.match(cookbook, /Idempotency-Key/);
assert.match(cookbook, /idempotency_conflict/);
assert.match(cookbook, /409/);
assert.match(cookbook, /24 hours/);
assert.match(cookbook, /Never retry a non-idempotent request blindly/i);
assert.match(retrySemantics, /api-cookbook\.md#idempotent-retry-patterns-for-api-mutations/);

// 2. Reference retry decision logic (mirrors language-neutral example)
function shouldRetryMutation({ method, status, hasIdempotencyKey }) {
  if (status >= 200 && status < 300) return false;
  if ([400, 401, 403, 404, 409, 422].includes(status)) return false;

  const isNaturallyIdempotent = ['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE'].includes(method);
  if (!isNaturallyIdempotent && !hasIdempotencyKey) return false;

  return status === 429 || status >= 500 || status === 0;
}

// Successful / safe retry paths
assert.equal(shouldRetryMutation({ method: 'POST', status: 201, hasIdempotencyKey: true }), false);
assert.equal(shouldRetryMutation({ method: 'DELETE', status: 503, hasIdempotencyKey: false }), true);
assert.equal(shouldRetryMutation({ method: 'POST', status: 503, hasIdempotencyKey: true }), true);
assert.equal(shouldRetryMutation({ method: 'POST', status: 429, hasIdempotencyKey: true }), true);

// Boundary / failure cases
assert.equal(shouldRetryMutation({ method: 'POST', status: 503, hasIdempotencyKey: false }), false);
assert.equal(shouldRetryMutation({ method: 'POST', status: 0, hasIdempotencyKey: false }), false);
assert.equal(shouldRetryMutation({ method: 'POST', status: 409, hasIdempotencyKey: true }), false);
assert.equal(shouldRetryMutation({ method: 'POST', status: 422, hasIdempotencyKey: true }), false);
assert.equal(shouldRetryMutation({ method: 'DELETE', status: 400, hasIdempotencyKey: false }), false);

console.log('idempotency_retry_docs_test: all assertions passed');
