#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const REQUIRED_FIELDS = ['id', 'owner', 'rationale', 'scope', 'expiry'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validate a single container scan exception entry.
 * @param {object} entry
 * @param {string} todayISO - YYYY-MM-DD in UTC
 * @returns {string[]} list of validation error messages
 */
function validateEntry(entry, todayISO) {
  const errors = [];
  if (!entry || typeof entry !== 'object') {
    return ['Entry must be a JSON object'];
  }

  for (const field of REQUIRED_FIELDS) {
    if (typeof entry[field] !== 'string' || entry[field].trim() === '') {
      errors.push(`Missing or empty required field: ${field}`);
    }
  }

  if (typeof entry.expiry === 'string' && entry.expiry.trim() !== '') {
    if (!DATE_RE.test(entry.expiry)) {
      errors.push(`Invalid expiry format "${entry.expiry}" (expected YYYY-MM-DD)`);
    } else if (entry.expiry < todayISO) {
      errors.push(`Exception ${entry.id || '<unknown>'} expired on ${entry.expiry} (today: ${todayISO})`);
    }
  }

  return errors;
}

/**
 * Validate all exceptions and return matching IDs for the given scope.
 * @param {object} manifest - parsed JSON manifest
 * @param {object} options
 * @param {string} [options.scope] - target scope (e.g. 'backend', 'frontend')
 * @param {string} [options.todayISO] - override today's date (YYYY-MM-DD)
 * @returns {{ valid: boolean, errors: string[], ignoredIds: string[] }}
 */
function processManifest(manifest, { scope = '*', todayISO } = {}) {
  const today = todayISO || new Date().toISOString().slice(0, 10);
  const errors = [];
  const ignoredIds = [];

  if (!manifest || !Array.isArray(manifest.exceptions)) {
    return { valid: false, errors: ['Manifest must contain an "exceptions" array'], ignoredIds: [] };
  }

  manifest.exceptions.forEach((entry, idx) => {
    const entryErrors = validateEntry(entry, today);
    if (entryErrors.length > 0) {
      errors.push(...entryErrors.map((e) => `exceptions[${idx}]: ${e}`));
    } else if (entry.scope === '*' || entry.scope === scope) {
      ignoredIds.push(entry.id.trim());
    }
  });

  return { valid: errors.length === 0, errors, ignoredIds };
}

function main() {
  const args = process.argv.slice(2);
  let manifestPath = path.resolve(process.cwd(), '.github/container-scan-exceptions.json');
  let scope = '*';
  let outPath = null;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--manifest' && args[i + 1]) manifestPath = path.resolve(args[++i]);
    else if (args[i] === '--scope' && args[i + 1]) scope = args[++i];
    else if (args[i] === '--out' && args[i + 1]) outPath = path.resolve(args[++i]);
  }

  const raw = fs.readFileSync(manifestPath, 'utf8');
  const manifest = JSON.parse(raw);
  const result = processManifest(manifest, { scope });

  if (!result.valid) {
    console.error('Container scan exception validation failed:');
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  if (outPath) {
    fs.writeFileSync(outPath, result.ignoredIds.join('\n') + (result.ignoredIds.length ? '\n' : ''), 'utf8');
  }

  console.log(`Validated ${manifest.exceptions.length} exception(s); ${result.ignoredIds.length} active for scope "${scope}".`);
}

if (require.main === module) {
  main();
}

module.exports = { validateEntry, processManifest };
