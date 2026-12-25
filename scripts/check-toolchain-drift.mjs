#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";

/**
 * Loads the canonical toolchain versions from config/toolchain-versions.json.
 * @param {string} rootDir
 * @returns {{ node: { major: string }, rust: { toolchain: string, targets?: string[] }, stellarCli?: { minVersion: string } }}
 */
export function loadExpectedVersions(rootDir) {
  const configPath = path.join(rootDir, "config", "toolchain-versions.json");
  if (!fs.existsSync(configPath)) {
    throw new Error(`Missing toolchain config at ${configPath}`);
  }
  return JSON.parse(fs.readFileSync(configPath, "utf8"));
}

/**
 * Strips // and /* comments from JSONC so devcontainer.json can be parsed.
 * @param {string} raw
 * @returns {string}
 */
function stripJsonComments(raw) {
  return raw
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

/**
 * Checks .devcontainer/devcontainer.json for Node and Rust version drift.
 * @param {string} rootDir
 * @param {ReturnType<typeof loadExpectedVersions>} expected
 * @returns {string[]}
 */
export function checkDevcontainer(rootDir, expected) {
  const filePath = path.join(rootDir, ".devcontainer", "devcontainer.json");
  if (!fs.existsSync(filePath)) return [];

  const parsed = JSON.parse(stripJsonComments(fs.readFileSync(filePath, "utf8")));
  const features = parsed.features ?? {};
  const drifts = [];

  for (const [key, val] of Object.entries(features)) {
    if (key.includes("features/node") && val?.version !== undefined) {
      if (String(val.version) !== String(expected.node.major)) {
        drifts.push(
          `.devcontainer/devcontainer.json: node version "${val.version}" !== expected "${expected.node.major}"`
        );
      }
    }
    if (key.includes("features/rust") && val?.version !== undefined) {
      if (String(val.version) !== String(expected.rust.toolchain)) {
        drifts.push(
          `.devcontainer/devcontainer.json: rust version "${val.version}" !== expected "${expected.rust.toolchain}"`
        );
      }
    }
  }

  return drifts;
}

/**
 * Checks .github/workflows/*.yml for Node and Rust version drift.
 * @param {string} rootDir
 * @param {ReturnType<typeof loadExpectedVersions>} expected
 * @returns {string[]}
 */
export function checkWorkflows(rootDir, expected) {
  const workflowsDir = path.join(rootDir, ".github", "workflows");
  if (!fs.existsSync(workflowsDir)) return [];

  const drifts = [];
  const files = fs
    .readdirSync(workflowsDir)
    .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"));

  for (const file of files) {
    const content = fs.readFileSync(path.join(workflowsDir, file), "utf8");
    const nodeMatches = content.matchAll(/node-version:\s*["']?([0-9]+)["']?/g);
    for (const match of nodeMatches) {
      if (match[1] !== String(expected.node.major)) {
        drifts.push(
          `.github/workflows/${file}: node-version "${match[1]}" !== expected "${expected.node.major}"`
        );
      }
    }

    const rustMatches = content.matchAll(/toolchain:\s*["']?([a-zA-Z0-9._-]+)["']?/g);
    for (const match of rustMatches) {
      if (match[1] !== String(expected.rust.toolchain)) {
        drifts.push(
          `.github/workflows/${file}: rust toolchain "${match[1]}" !== expected "${expected.rust.toolchain}"`
        );
      }
    }
  }

  return drifts;
}

/**
 * Checks Dockerfiles in the workspace for Node/Rust base image major version drift.
 * @param {string} rootDir
 * @param {ReturnType<typeof loadExpectedVersions>} expected
 * @returns {string[]}
 */
export function checkDockerfiles(rootDir, expected) {
  const candidates = [
    "Dockerfile",
    path.join("backend", "Dockerfile"),
    path.join("frontend", "Dockerfile"),
  ];
  const drifts = [];

  for (const rel of candidates) {
    const full = path.join(rootDir, rel);
    if (!fs.existsSync(full)) continue;
    const content = fs.readFileSync(full, "utf8");

    for (const match of content.matchAll(/^FROM\s+node:([0-9]+)/gm)) {
      if (match[1] !== String(expected.node.major)) {
        drifts.push(`${rel}: FROM node:${match[1]} !== expected node:${expected.node.major}`);
      }
    }
  }

  return drifts;
}

/**
 * Runs all toolchain drift checks against rootDir.
 * @param {string} rootDir
 * @returns {{ ok: boolean, drifts: string[] }}
 */
export function checkToolchainDrift(rootDir = process.cwd()) {
  const expected = loadExpectedVersions(rootDir);
  const drifts = [
    ...checkDevcontainer(rootDir, expected),
    ...checkWorkflows(rootDir, expected),
    ...checkDockerfiles(rootDir, expected),
  ];
  return { ok: drifts.length === 0, drifts };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { ok, drifts } = checkToolchainDrift(process.cwd());
  if (!ok) {
    console.error("Toolchain version drift detected:");
    for (const d of drifts) {
      console.error(`  - ${d}`);
    }
    process.exit(1);
  }
  console.log("Toolchain versions are aligned with config/toolchain-versions.json.");
}
