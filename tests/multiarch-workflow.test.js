const fs = require('fs');
const path = require('path');

describe('Backend Multi-Architecture Workflow', () => {
  const workflowPath = path.resolve(
    __dirname,
    '../.github/workflows/backend-multiarch.yml'
  );
  let workflowContent;

  beforeAll(() => {
    workflowContent = fs.readFileSync(workflowPath, 'utf8');
  });

  test('targets both linux/amd64 and linux/arm64 architectures', () => {
    expect(workflowContent).toContain('linux/amd64');
    expect(workflowContent).toContain('linux/arm64');
    expect(workflowContent).toContain('platforms: linux/amd64,linux/arm64');
  });

  test('verifies container startup and backend health check before publishing', () => {
    expect(workflowContent).toContain('verify-arch:');
    expect(workflowContent).toContain('http://127.0.0.1:3001/health');
    expect(workflowContent).toContain('needs: verify-arch');
  });

  test('publishes only on non-PR events and inspects the published manifest', () => {
    expect(workflowContent).toContain("if: github.event_name != 'pull_request'");
    expect(workflowContent).toContain('docker buildx imagetools inspect');
  });

  test('fails gracefully when health check does not pass within retry window', () => {
    expect(workflowContent).toContain('Health check failed for');
    expect(workflowContent).toContain('exit 1');
  });
});
