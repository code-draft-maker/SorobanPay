import fs from 'fs';
import path from 'path';

describe('Optional PaymentScheduler documentation and safeguards', () => {
  const archPath = path.resolve(__dirname, '../../docs/architecture.md');
  const indexPath = path.resolve(__dirname, '../src/index.ts');

  it('documents the enabling key, permitted transactions, user-authorized actions, and disable/verify steps', () => {
    const content = fs.readFileSync(archPath, 'utf8');

    expect(content).toContain('Optional PaymentScheduler Responsibilities & Safeguards');
    expect(content).toContain('OPERATOR_SECRET');
    expect(content).toContain('execute_payment');
    expect(content).toContain('subscribe');
    expect(content).toContain('cancel_subscription');
    expect(content).toContain('Freighter');
    expect(content).toContain('[scheduler] OPERATOR_SECRET not set — payment scheduler disabled.');
  });

  it('ensures backend startup disables scheduler when OPERATOR_SECRET is unset without logging secrets', () => {
    const indexContent = fs.readFileSync(indexPath, 'utf8');

    expect(indexContent).toContain('process.env.OPERATOR_SECRET');
    expect(indexContent).toContain('[scheduler] OPERATOR_SECRET not set — payment scheduler disabled.');
    expect(indexContent).not.toMatch(/console\.(log|info|warn|error)\([^)]*operatorSecret/);
  });
});
