import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');
const ENV_FILES = ['.env.example', 'backend/.env.example', 'frontend/.env.example'];
const MATRIX_PATH = path.join(ROOT, 'docs/environment-variables.md');

export function parseEnvKeys(content) {
  const keys = new Set();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    if (/^[A-Z0-9_]+$/.test(key)) {
      keys.add(key);
    }
  }
  return keys;
}

export function parseMatrixRows(markdown) {
  const rows = new Map();
  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('| `')) continue;
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
    if (cells.length !== 6) continue;
    const variable = cells[0].replaceAll('`', '');
    rows.set(variable, {
      variable,
      owningService: cells[1],
      visibility: cells[2],
      requiredStatus: cells[3],
      safeExample: cells[4].replaceAll('`', ''),
      lifecycle: cells[5],
    });
  }
  return rows;
}

test('environment variable matrix covers all example env files with safe examples', () => {
  const matrixMarkdown = fs.readFileSync(MATRIX_PATH, 'utf8');
  const rows = parseMatrixRows(matrixMarkdown);

  for (const relPath of ENV_FILES) {
    const content = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
    const keys = parseEnvKeys(content);
    for (const key of keys) {
      assert.ok(rows.has(key), `Missing ${key} from ${relPath} in docs/environment-variables.md`);
      const row = rows.get(key);
      assert.ok(row.owningService.length > 0, `${key} must specify owning service`);
      assert.ok(['Public', 'Secret'].includes(row.visibility), `${key} visibility must be Public or Secret`);
      assert.ok(row.requiredStatus.length > 0, `${key} must specify required/optional status`);
      assert.ok(row.safeExample.length > 0, `${key} must specify a safe example`);
      assert.ok(row.lifecycle.length > 0, `${key} must specify rotation/restart effect`);
      assert.ok(!/sk_live_|ghp_|AKIA[0-9A-Z]{16}/.test(row.safeExample), `${key} example must not contain real credentials`);
    }
  }
});

test('parseEnvKeys ignores comments, blank lines, and malformed entries', () => {
  const keys = parseEnvKeys('\n# COMMENT=1\nINVALID_LINE\n=missing_key\nPORT=3001\n');
  assert.deepEqual([...keys], ['PORT']);
});

test('parseMatrixRows rejects rows with missing columns', () => {
  const rows = parseMatrixRows('| `PORT` | Backend | Public |');
  assert.equal(rows.size, 0);
});
