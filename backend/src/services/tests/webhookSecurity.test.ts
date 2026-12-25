import { decryptWebhookSecret, encryptWebhookSecret, validateWebhookDestination } from '../webhookSecurity';

describe('webhook secret encryption and destination policy', () => {
  const current = Buffer.alloc(32, 1).toString('base64');
  const previous = Buffer.alloc(32, 2).toString('base64');
  const oldKey = process.env.WEBHOOK_ENCRYPTION_KEY;
  const oldPrevious = process.env.WEBHOOK_ENCRYPTION_KEY_PREVIOUS;
  afterEach(() => {
    if (oldKey === undefined) delete process.env.WEBHOOK_ENCRYPTION_KEY;
    else process.env.WEBHOOK_ENCRYPTION_KEY = oldKey;
    if (oldPrevious === undefined) delete process.env.WEBHOOK_ENCRYPTION_KEY_PREVIOUS;
    else process.env.WEBHOOK_ENCRYPTION_KEY_PREVIOUS = oldPrevious;
  });

  it('stores randomized ciphertext and supports previous-key rotation', () => {
    process.env.WEBHOOK_ENCRYPTION_KEY = current;
    delete process.env.WEBHOOK_ENCRYPTION_KEY_PREVIOUS;
    const stored = encryptWebhookSecret('merchant-signing-secret');
    expect(stored).not.toContain('merchant-signing-secret');
    expect(decryptWebhookSecret(stored)).toBe('merchant-signing-secret');

    process.env.WEBHOOK_ENCRYPTION_KEY = previous;
    process.env.WEBHOOK_ENCRYPTION_KEY_PREVIOUS = current;
    expect(decryptWebhookSecret(stored)).toBe('merchant-signing-secret');
  });

  it('rejects unsupported and local destination classes', async () => {
    await expect(validateWebhookDestination('file:///etc/passwd')).resolves.toBe(false);
    await expect(validateWebhookDestination('http://127.0.0.1/hook')).resolves.toBe(false);
    await expect(validateWebhookDestination('http://localhost/hook')).resolves.toBe(false);
  });
});
