import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

function publicIpv4(address: string): boolean {
  const p = address.split('.').map(Number);
  if (p.length !== 4 || p.some((x) => x < 0 || x > 255)) return false;
  const [a, b] = p;
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) ||
    (a === 192 && b === 0) || (a === 192 && b === 0 && p[2] === 2) ||
    (a === 198 && (b === 18 || b === 19 || b === 51)) || (a === 203 && b === 0 && p[2] === 113));
}

function publicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return publicIpv4(address);
  if (version !== 6) return false;
  const value = address.toLowerCase();
  if (value === '::' || value === '::1' || value.startsWith('fc') || value.startsWith('fd') ||
      value.startsWith('fe8') || value.startsWith('fe9') || value.startsWith('fea') ||
      value.startsWith('feb') || value.startsWith('ff') || value.startsWith('2001:db8')) return false;
  const mapped = value.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  return !mapped || publicIpv4(mapped[1]);
}

/** Resolve on every use and reject local, private, and special-use destinations. */
export async function validateWebhookDestination(raw: string): Promise<boolean> {
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  if (url.username || url.password) return false;
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') || hostname.endsWith('.internal')) return false;
  if (isIP(hostname)) return publicAddress(hostname);
  try {
    const addresses = await lookup(hostname, { all: true, verbatim: true });
    return addresses.length > 0 && addresses.every((item) => publicAddress(item.address));
  } catch { return false; }
}

function encryptionKey(): Buffer {
  const encoded = process.env.WEBHOOK_ENCRYPTION_KEY;
  if (!encoded) throw new Error('WEBHOOK_ENCRYPTION_KEY is required');
  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32) throw new Error('WEBHOOK_ENCRYPTION_KEY must be a base64 encoded 32-byte key');
  return key;
}

function decryptionKeys(): Buffer[] {
  return [process.env.WEBHOOK_ENCRYPTION_KEY, process.env.WEBHOOK_ENCRYPTION_KEY_PREVIOUS]
    .filter((value): value is string => Boolean(value))
    .map((value) => {
      const key = Buffer.from(value, 'base64');
      if (key.length !== 32) throw new Error('Webhook encryption keys must be base64 encoded 32-byte values');
      return key;
    });
}

export function encryptWebhookSecret(secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return `enc:v1:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${ciphertext.toString('base64')}`;
}

export function decryptWebhookSecret(value: string): string {
  if (!value.startsWith('enc:v1:')) throw new Error('Webhook secret is not encrypted');
  const [, , iv64, tag64, data64] = value.split(':');
  for (const key of decryptionKeys()) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv64, 'base64'));
      decipher.setAuthTag(Buffer.from(tag64, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(data64, 'base64')), decipher.final()]).toString('utf8');
    } catch { /* try the previous configured key */ }
  }
  throw new Error('Webhook secret cannot be decrypted with configured keys');
}
