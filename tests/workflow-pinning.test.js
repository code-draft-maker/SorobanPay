const fs = require('fs');
const path = require('path');

const WORKFLOWS_DIR = path.join(__dirname, '..', '.github', 'workflows');
const DEPENDABOT_FILE = path.join(__dirname, '..', '.github', 'dependabot.yml');
const PINNED_ACTION_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*@[0-9a-f]{40}\s+#\s+\S+/;

function validateActionReference(usesValue) {
  if (usesValue.startsWith('./') || usesValue.startsWith('docker://')) {
    return true;
  }
  return PINNED_ACTION_RE.test(usesValue.trim());
}

describe('GitHub Actions SHA pinning', () => {
  test('all third-party actions in .github/workflows/*.yml are pinned to 40-char SHAs with version comments', () => {
    const files = fs.readdirSync(WORKFLOWS_DIR).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));
    expect(files.length).toBeGreaterThan(0);

    const unpinned = [];
    for (const file of files) {
      const content = fs.readFileSync(path.join(WORKFLOWS_DIR, file), 'utf8');
      const lines = content.split('\n');
      lines.forEach((line, idx) => {
        const match = line.match(/^\s*-?\s*uses:\s*(.+)$/);
        if (match && !validateActionReference(match[1])) {
          unpinned.push(`${file}:${idx + 1}: ${match[1].trim()}`);
        }
      });
    }

    expect(unpinned).toEqual([]);
  });

  test('rejects mutable tags, short SHAs, and missing version comments', () => {
    expect(validateActionReference('actions/checkout@v4')).toBe(false);
    expect(validateActionReference('aquasecurity/trivy-action@master')).toBe(false);
    expect(validateActionReference('actions/checkout@11d5960')).toBe(false);
    expect(validateActionReference('actions/checkout@11d5960a326750d5838078e36cf38b85af677262')).toBe(false);
    expect(validateActionReference('actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4')).toBe(true);
    expect(validateActionReference('./.github/actions/local')).toBe(true);
  });

  test('dependabot.yml configures automated github-actions updates', () => {
    const dependabot = fs.readFileSync(DEPENDABOT_FILE, 'utf8');
    expect(dependabot).toMatch(/package-ecosystem:\s*github-actions/);
  });
});
