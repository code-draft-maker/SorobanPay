const fs = require('fs');
const path = require('path');

const WORKFLOW_PATH = path.resolve(__dirname, '../../.github/workflows/release-sbom.yml');

describe('Release Image SBOM workflow', () => {
  let content;

  beforeAll(() => {
    content = fs.readFileSync(WORKFLOW_PATH, 'utf8');
  });

  test('covers both backend and frontend images in matrix', () => {
    expect(content).toContain('service: backend');
    expect(content).toContain('dockerfile: ./backend/Dockerfile');
    expect(content).toContain('service: frontend');
    expect(content).toContain('dockerfile: ./frontend/Dockerfile');
  });

  test('resolves and verifies immutable image digest', () => {
    expect(content).toContain('steps.build.outputs.digest');
    expect(content).toContain('Failed to resolve immutable image digest');
    expect(content).toContain('sbom-${{ matrix.service }}.digest.txt');
  });

  test('generates SPDX JSON SBOM and fails clearly on empty output or attachment failure', () => {
    expect(content).toContain('anchore/sbom-action@v0');
    expect(content).toContain('format: spdx-json');
    expect(content).toContain('if [ ! -s "sbom-${{ matrix.service }}.spdx.json" ]');
    expect(content).toContain('if-no-files-found: error');
    expect(content).toContain('gh release upload');
    expect(content).toContain('Failed to attach SBOM');
  });
});
