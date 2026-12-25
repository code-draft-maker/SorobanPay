'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

test('setup-node-ci composite action defines required inputs, caching, and timing', () => {
  const actionPath = path.join(ROOT, '.github/actions/setup-node-ci/action.yml');
  const content = fs.readFileSync(actionPath, 'utf8');

  assert.match(content, /using:\s*composite/);
  assert.match(content, /working-directory:/);
  assert.match(content, /cache-dependency-path:/);
  assert.match(content, /cache:\s*npm/);
  assert.match(content, /install-duration-ms:/);
  assert.match(content, /npm ci/);
});

test('backend-ci and frontend-ci use setup-node-ci with isolated lockfile paths', () => {
  const backend = fs.readFileSync(path.join(ROOT, '.github/workflows/backend-ci.yml'), 'utf8');
  const frontend = fs.readFileSync(path.join(ROOT, '.github/workflows/frontend-ci.yml'), 'utf8');

  assert.match(backend, /uses:\s*\.\/\.github\/actions\/setup-node-ci/);
  assert.match(backend, /cache-dependency-path:\s*backend\/package-lock\.json/);
  assert.doesNotMatch(backend, /run:\s*npm ci/);

  assert.match(frontend, /uses:\s*\.\/\.github\/actions\/setup-node-ci/);
  assert.match(frontend, /cache-dependency-path:\s*frontend\/package-lock\.json/);
  assert.doesNotMatch(frontend, /run:\s*npm ci/);
});
