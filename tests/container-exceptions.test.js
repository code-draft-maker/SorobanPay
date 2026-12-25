'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateEntry, processManifest } = require('../scripts/validate-container-exceptions');

test('accepts valid non-expired exception matching scope', () => {
  const manifest = {
    exceptions: [
      {
        id: 'CVE-2026-0001',
        owner: '@devops',
        rationale: 'Upstream base image patch pending',
        scope: 'backend',
        expiry: '2027-01-15',
      },
    ],
  };

  const res = processManifest(manifest, { scope: 'backend', todayISO: '2026-12-18' });
  assert.equal(res.valid, true);
  assert.deepEqual(res.errors, []);
  assert.deepEqual(res.ignoredIds, ['CVE-2026-0001']);
});

test('excludes exceptions outside the target scope', () => {
  const manifest = {
    exceptions: [
      {
        id: 'CVE-2026-0002',
        owner: '@devops',
        rationale: 'Only affects frontend build image',
        scope: 'frontend',
        expiry: '2027-01-15',
      },
    ],
  };

  const res = processManifest(manifest, { scope: 'backend', todayISO: '2026-12-18' });
  assert.equal(res.valid, true);
  assert.deepEqual(res.ignoredIds, []);
});

test('rejects expired exception entries', () => {
  const manifest = {
    exceptions: [
      {
        id: 'CVE-2025-9999',
        owner: '@security',
        rationale: 'Temporary waiver',
        scope: '*',
        expiry: '2026-12-01',
      },
    ],
  };

  const res = processManifest(manifest, { scope: 'backend', todayISO: '2026-12-18' });
  assert.equal(res.valid, false);
  assert.match(res.errors[0], /expired on 2026-12-01/);
});

test('rejects entries missing required metadata fields', () => {
  const errors = validateEntry(
    { id: 'CVE-2026-1234', owner: '', rationale: 'test', scope: 'backend', expiry: '2027-01-01' },
    '2026-12-18'
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0], /owner/);
});
