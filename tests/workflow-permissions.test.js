'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { checkWorkflowContent } = require('../scripts/check-workflow-permissions');

test('passes when workflow has explicit read-only permissions', () => {
  const yaml = `
name: CI
on: [push]
jobs:
  build:
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@v4
`;
  const errors = checkWorkflowContent(yaml, 'ci.yml');
  assert.deepEqual(errors, []);
});

test('fails when workflow is missing permissions declaration', () => {
  const yaml = `
name: CI
on: [push]
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
`;
  const errors = checkWorkflowContent(yaml, 'missing.yml');
  assert.equal(errors.length, 1);
  assert.match(errors[0], /missing explicit 'permissions:'/);
});

test('fails when workflow uses broad write-all permissions', () => {
  const yaml = `
name: Deploy
on: [push]
permissions: write-all
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
`;
  const errors = checkWorkflowContent(yaml, 'broad.yml');
  assert.equal(errors.length, 1);
  assert.match(errors[0], /write-all/);
});
