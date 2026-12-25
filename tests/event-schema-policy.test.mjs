import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const POLICY_PATH = path.join(ROOT, "docs", "event-schema-policy.md");
const SCHEMA_PATH = path.join(ROOT, "docs", "event-schema.md");

function validateSchemaChange({ breaking, hasVersionedTopic, deprecationDays }) {
  if (!breaking) {
    return { allowed: true };
  }
  if (!hasVersionedTopic) {
    return { allowed: false, reason: "Breaking changes require a new versioned topic" };
  }
  if (typeof deprecationDays !== "number" || deprecationDays < 30) {
    return { allowed: false, reason: "Breaking changes require at least a 30-day deprecation window" };
  }
  return { allowed: true };
}

test("event-schema-policy.md exists and documents all required sections", () => {
  const policy = fs.readFileSync(POLICY_PATH, "utf8");
  for (const heading of [
    "Compatibility Rules",
    "Version Signaling",
    "Deprecation Windows",
    "Review Checklist",
  ]) {
    assert.ok(policy.includes(heading), `Missing section: ${heading}`);
  }
  assert.ok(policy.includes("event-schema.md"), "Policy must link to event-schema.md");
});

test("event-schema.md links to event-schema-policy.md", () => {
  const schema = fs.readFileSync(SCHEMA_PATH, "utf8");
  assert.ok(
    schema.includes("event-schema-policy.md"),
    "event-schema.md must link to event-schema-policy.md"
  );
});

test("schema evolution validator accepts non-breaking and properly deprecated breaking changes", () => {
  assert.deepEqual(validateSchemaChange({ breaking: false }), { allowed: true });
  assert.deepEqual(
    validateSchemaChange({ breaking: true, hasVersionedTopic: true, deprecationDays: 30 }),
    { allowed: true }
  );
});

test("schema evolution validator rejects breaking changes without versioned topic or 30-day window", () => {
  const noTopic = validateSchemaChange({
    breaking: true,
    hasVersionedTopic: false,
    deprecationDays: 30,
  });
  assert.equal(noTopic.allowed, false);

  const shortWindow = validateSchemaChange({
    breaking: true,
    hasVersionedTopic: true,
    deprecationDays: 14,
  });
  assert.equal(shortWindow.allowed, false);
});
