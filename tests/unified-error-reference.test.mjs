import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const docPath = path.join(root, 'docs', 'unified-error-reference.md');

test('unified error reference documents all three layers and required columns', () => {
  assert.ok(fs.existsSync(docPath), 'docs/unified-error-reference.md should exist');
  const content = fs.readFileSync(docPath, 'utf8');

  for (const section of [
    'Frontend & Wallet Errors',
    'Backend API Errors',
    'Soroban Contract Errors',
  ]) {
    assert.ok(content.includes(section), `Missing section: ${section}`);
  }

  for (const column of [
    'Source Layer',
    'User-Safe Explanation',
    'Diagnostic Info (Safe)',
    'Recommended Recovery',
  ]) {
    assert.ok(content.includes(column), `Missing column: ${column}`);
  }
});

test('unified error reference does not contain secrets or PII', () => {
  const content = fs.readFileSync(docPath, 'utf8');
  const forbiddenPatterns = [/sk_live_/i, /Bearer\s+[A-Za-z0-9._-]+/, /-----BEGIN .* PRIVATE KEY-----/];
  for (const pattern of forbiddenPatterns) {
    assert.equal(pattern.test(content), false, `Forbidden pattern matched: ${pattern}`);
  }
});
