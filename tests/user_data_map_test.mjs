import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const mapPath = path.join(repoRoot, 'docs', 'user-data-map.md');
const policyPath = path.join(repoRoot, 'docs', 'data-retention-and-deletion-policy.md');

function validateUserDataMap(content) {
  const requiredHeadings = ['Data Inventory and Storage Map', 'Support & Privacy Response Rules'];
  const requiredStates = ['On-chain', 'Indexed off-chain', 'Cached', 'Logged'];
  const requiredTerms = ['Retention Control', 'User-Facing Limitation', './data-retention-and-deletion-policy.md'];

  for (const heading of requiredHeadings) {
    if (!content.includes(heading)) {
      return { ok: false, reason: `Missing heading: ${heading}` };
    }
  }
  for (const state of requiredStates) {
    if (!content.includes(state)) {
      return { ok: false, reason: `Missing lifecycle state: ${state}` };
    }
  }
  for (const term of requiredTerms) {
    if (!content.includes(term)) {
      return { ok: false, reason: `Missing required reference: ${term}` };
    }
  }
  return { ok: true };
}

test('user-data map documents inventory, controls, limitations, and retention policy link', () => {
  assert.equal(fs.existsSync(mapPath), true, 'docs/user-data-map.md should exist');
  const content = fs.readFileSync(mapPath, 'utf8');
  const result = validateUserDataMap(content);
  assert.deepEqual(result, { ok: true });
});

test('retention policy links to user-data map', () => {
  const policyContent = fs.readFileSync(policyPath, 'utf8');
  assert.equal(
    policyContent.includes('./user-data-map.md'),
    true,
    'docs/data-retention-and-deletion-policy.md should link to ./user-data-map.md'
  );
});

test('validator rejects incomplete user-data map missing retention policy link or lifecycle states', () => {
  const missingLink = validateUserDataMap('Data Inventory and Storage Map\nSupport & Privacy Response Rules\nOn-chain\nIndexed off-chain\nCached\nLogged\nRetention Control\nUser-Facing Limitation');
  assert.equal(missingLink.ok, false);
  assert.match(missingLink.reason, /data-retention-and-deletion-policy\.md/);

  const missingState = validateUserDataMap('Data Inventory and Storage Map\nSupport & Privacy Response Rules\nOn-chain\nRetention Control\nUser-Facing Limitation\n./data-retention-and-deletion-policy.md');
  assert.equal(missingState.ok, false);
  assert.match(missingState.reason, /Indexed off-chain/);
});
