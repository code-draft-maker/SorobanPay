import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkToolchainDrift } from "../scripts/check-toolchain-drift.mjs";

function makeTempWorkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "toolchain-drift-test-"));
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

test("passes when devcontainer, workflows, and Dockerfiles match config/toolchain-versions.json", () => {
  const dir = makeTempWorkspace();
  try {
    writeJson(path.join(dir, "config", "toolchain-versions.json"), {
      node: { major: "20" },
      rust: { toolchain: "stable", targets: ["wasm32-unknown-unknown"] },
    });
    writeJson(path.join(dir, ".devcontainer", "devcontainer.json"), {
      features: {
        "ghcr.io/devcontainers/features/node:1": { version: "20" },
        "ghcr.io/devcontainers/features/rust:1": { version: "stable" },
      },
    });
    fs.mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".github", "workflows", "ci.yml"),
      "node-version: '20'\ntoolchain: stable\n"
    );
    fs.writeFileSync(path.join(dir, "Dockerfile"), "FROM node:20-alpine\n");

    const result = checkToolchainDrift(dir);
    assert.equal(result.ok, true);
    assert.deepEqual(result.drifts, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("detects Node and Rust version drift across devcontainer, workflows, and Dockerfile", () => {
  const dir = makeTempWorkspace();
  try {
    writeJson(path.join(dir, "config", "toolchain-versions.json"), {
      node: { major: "20" },
      rust: { toolchain: "stable" },
    });
    writeJson(path.join(dir, ".devcontainer", "devcontainer.json"), {
      features: {
        "ghcr.io/devcontainers/features/node:1": { version: "18" },
      },
    });
    fs.mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".github", "workflows", "ci.yml"),
      "toolchain: nightly\n"
    );
    fs.writeFileSync(path.join(dir, "Dockerfile"), "FROM node:18-alpine\n");

    const result = checkToolchainDrift(dir);
    assert.equal(result.ok, false);
    assert.equal(result.drifts.length, 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("throws when config/toolchain-versions.json is missing", () => {
  const dir = makeTempWorkspace();
  try {
    assert.throws(() => checkToolchainDrift(dir), /Missing toolchain config/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
