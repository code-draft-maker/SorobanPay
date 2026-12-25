import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateArchitectureDiagrams } from '../scripts/validate-architecture-diagrams.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DOC_PATH = path.resolve(__dirname, '../docs/architecture-diagrams.md');

test('validateArchitectureDiagrams passes for docs/architecture-diagrams.md', () => {
  const content = fs.readFileSync(DOC_PATH, 'utf8');
  const result = validateArchitectureDiagrams(content);
  assert.equal(result.ok, true, `Unexpected errors: ${result.errors.join(', ')}`);
  assert.deepEqual(result.errors, []);
});

test('validateArchitectureDiagrams fails when authoritative section or read/write paths are missing', () => {
  const invalidDoc = [
    '# Architecture Workflow Diagrams',
    '```mermaid',
    'graph TB',
    '  FE["Frontend"] --> RPC["Soroban RPC"]',
    '```',
  ].join('\n');

  const result = validateArchitectureDiagrams(invalidDoc);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('Authoritative Source & Review Steps')));
  assert.ok(result.errors.some((e) => e.includes('read: and write: paths')));
  assert.ok(result.errors.some((e) => e.includes('PostgreSQL')));
});
