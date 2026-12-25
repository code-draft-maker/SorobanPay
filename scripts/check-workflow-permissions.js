#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Checks a single workflow YAML string for least-privilege permissions.
 * Returns an array of error strings (empty if valid).
 */
function checkWorkflowContent(content, filename) {
  const errors = [];

  if (!/^\s*permissions\s*:/m.test(content)) {
    errors.push(`${filename}: missing explicit 'permissions:' declaration`);
  }

  if (/^\s*permissions\s*:\s*write-all\b/m.test(content)) {
    errors.push(`${filename}: broad 'permissions: write-all' is forbidden`);
  }

  return errors;
}

/**
 * Scans all workflow files in the given directory and returns all violations.
 */
function checkWorkflowsDir(workflowsDir) {
  if (!fs.existsSync(workflowsDir)) {
    return [`Workflows directory not found: ${workflowsDir}`];
  }

  const files = fs
    .readdirSync(workflowsDir)
    .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
    .sort();

  const allErrors = [];
  for (const file of files) {
    const fullPath = path.join(workflowsDir, file);
    const content = fs.readFileSync(fullPath, 'utf8');
    allErrors.push(...checkWorkflowContent(content, file));
  }
  return allErrors;
}

if (require.main === module) {
  const workflowsDir =
    process.argv[2] || path.join(process.cwd(), '.github', 'workflows');
  const errors = checkWorkflowsDir(workflowsDir);
  if (errors.length > 0) {
    console.error('Workflow permissions check failed:');
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log(`All workflows in ${workflowsDir} have explicit least-privilege permissions.`);
}

module.exports = { checkWorkflowContent, checkWorkflowsDir };
