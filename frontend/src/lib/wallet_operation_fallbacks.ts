/**
 * wallet_operation_fallbacks.ts
 *
 * Actionable fallback mapping for unsupported wallet provider operations
 * (Issue #1789).
 *
 * Wallet providers (Freighter, LOBSTR, xBull, Albedo, WalletConnect, hardware
 * signers) do not implement identical capability surfaces. When a provider
 * reports an unsupported operation, this module maps it to:
 *  - A clear, user-facing explanation (never leaking raw provider internals)
 *  - A safe, supported alternative the user can follow next
 *  - A privacy-safe diagnostic record that retains the sanitized provider error
 *    only for troubleshooting / ClientDiagnosticsCard
 */

// ─── Types ────────────────────────────────────────────────────────────────────

export type WalletOperation =
  | "sign_transaction"
  | "sign_auth_entry"
  | "sign_message"
  | "get_network"
  | "switch_network"
  | "batch_sign"
  | "hardware_sign"
  | "watch_asset"
  | "unknown_operation";

export interface PrivacySafeWalletDiagnostic {
  /** Normalized wallet operation that failed as unsupported. */
  operation: WalletOperation;
  /** Provider label (never includes account keys or personal identifiers). */
  providerName: string;
  /** Raw provider error message after redacting secrets, credentials, and PII. */
  sanitizedProviderError: string;
  /** ISO-8601 timestamp when the failure was captured. */
  timestamp: string;
}

export interface UnsupportedWalletOperationFallback {
  /** Normalized wallet operation identifier. */
  operation: WalletOperation;
  /** Concise heading for inline banners, error cards, and toasts. */
  title: string;
  /** Plain-language explanation (never embeds the raw provider error string). */
  explanation: string;
  /** Concrete, supported next step the user can safely take. */
  supportedAlternative: string;
  /** Troubleshooting documentation link. */
  docsUrl: string;
  /** Privacy-safe diagnostic payload containing the sanitized provider error. */
  diagnostics: PrivacySafeWalletDiagnostic;
}

export interface MapUnsupportedOperationOptions {
  /** Explicit operation being attempted when the error occurred. */
  operation?: WalletOperation;
  /** Display name of the active wallet provider (defaults to "Connected wallet"). */
  providerName?: string;
  /** Whether to record the sanitized diagnostic in memory. Defaults to true. */
  recordDiagnostic?: boolean;
}

// ─── Typed Error Class ────────────────────────────────────────────────────────

/**
 * Error thrown when a wallet provider does not support a requested operation.
 * Its `message` exposes only the user-safe explanation and supported alternative;
 * the sanitized raw provider error is retained strictly under `fallback.diagnostics`.
 */
export class UnsupportedWalletOperationError extends Error {
  readonly operation: WalletOperation;
  readonly fallback: UnsupportedWalletOperationFallback;

  constructor(fallback: UnsupportedWalletOperationFallback) {
    super(`${fallback.explanation} ${fallback.supportedAlternative}`);
    this.name = "UnsupportedWalletOperationError";
    this.operation = fallback.operation;
    this.fallback = fallback;
    Object.setPrototypeOf(this, UnsupportedWalletOperationError.prototype);
  }
}

export function isUnsupportedWalletOperationErrorInstance(
  err: unknown,
): err is UnsupportedWalletOperationError {
  return err instanceof UnsupportedWalletOperationError;
}

// ─── Fallback Catalog ─────────────────────────────────────────────────────────

const TROUBLESHOOTING_DOCS_URL =
  "https://github.com/Chrisland58/SorobanPay/blob/main/docs/freighter-troubleshooting.md#unsupported-wallet-operations";

interface OperationFallbackTemplate {
  title: string;
  explanation: string;
  supportedAlternative: string;
  docsUrl: string;
}

const OPERATION_FALLBACK_MAP: Record<WalletOperation, OperationFallbackTemplate> = {
  sign_transaction: {
    title: "Wallet cannot sign Soroban transactions",
    explanation:
      "Your connected wallet provider does not support signing this Soroban smart-contract transaction.",
    supportedAlternative:
      "Update your wallet extension to the latest version or switch to Freighter to review and sign this transaction.",
    docsUrl: TROUBLESHOOTING_DOCS_URL,
  },
  sign_auth_entry: {
    title: "Authorization-entry signing not supported",
    explanation:
      "Your connected wallet provider does not support standalone Soroban authorization-entry signing.",
    supportedAlternative:
      "Use an up-to-date Freighter extension or sign the complete transaction envelope instead.",
    docsUrl: TROUBLESHOOTING_DOCS_URL,
  },
  sign_message: {
    title: "Message signing not supported",
    explanation:
      "Your connected wallet provider does not support off-chain message signing.",
    supportedAlternative:
      "Verify your session using a standard wallet connection or switch to Freighter.",
    docsUrl: TROUBLESHOOTING_DOCS_URL,
  },
  get_network: {
    title: "Automatic network detection not supported",
    explanation:
      "Your connected wallet provider does not expose its active Stellar network automatically.",
    supportedAlternative:
      "Open your wallet settings and verify that it matches the network shown in the SorobanPay header before signing.",
    docsUrl: TROUBLESHOOTING_DOCS_URL,
  },
  switch_network: {
    title: "Automatic network switching not supported",
    explanation:
      "Your connected wallet provider does not allow web applications to switch Stellar networks programmatically.",
    supportedAlternative:
      "Open your wallet extension, switch manually to the required Stellar network (Testnet or Mainnet), and retry.",
    docsUrl: TROUBLESHOOTING_DOCS_URL,
  },
  batch_sign: {
    title: "Batch transaction signing not supported",
    explanation:
      "Your connected wallet provider does not support signing multiple transactions in a single batch.",
    supportedAlternative:
      "Collect due payments individually one subscriber at a time, or switch to Freighter for atomic batch execution.",
    docsUrl: TROUBLESHOOTING_DOCS_URL,
  },
  hardware_sign: {
    title: "Hardware wallet operation not supported",
    explanation:
      "Your hardware wallet cannot sign this Soroban smart-contract transaction with its current firmware or settings.",
    supportedAlternative:
      "Update the Stellar app on your hardware device and enable smart-contract signing, or use a Freighter software account.",
    docsUrl: TROUBLESHOOTING_DOCS_URL,
  },
  watch_asset: {
    title: "Automatic token addition not supported",
    explanation:
      "Your connected wallet provider does not support adding SEP-41 token contracts from web apps.",
    supportedAlternative:
      "Copy the token contract address from SorobanPay and add the asset manually in your wallet.",
    docsUrl: TROUBLESHOOTING_DOCS_URL,
  },
  unknown_operation: {
    title: "Unsupported wallet operation",
    explanation:
      "Your connected wallet provider does not support the requested wallet operation.",
    supportedAlternative:
      "Update your wallet extension to the latest version or switch to Freighter to continue safely.",
    docsUrl: TROUBLESHOOTING_DOCS_URL,
  },
};

// ─── Privacy-Safe Diagnostics Buffer (in-memory only) ─────────────────────────

const MAX_RETAINED_DIAGNOSTICS = 10;
const recentDiagnostics: PrivacySafeWalletDiagnostic[] = [];

/**
 * Record a privacy-safe wallet diagnostic in memory (never written to storage).
 */
export function recordWalletDiagnostic(
  diagnostic: PrivacySafeWalletDiagnostic,
): void {
  recentDiagnostics.push(diagnostic);
  if (recentDiagnostics.length > MAX_RETAINED_DIAGNOSTICS) {
    recentDiagnostics.shift();
  }
}

/** Return the most recent privacy-safe unsupported-operation diagnostic, if any. */
export function getLastWalletDiagnostic(): PrivacySafeWalletDiagnostic | null {
  if (recentDiagnostics.length === 0) return null;
  return recentDiagnostics[recentDiagnostics.length - 1];
}

/** Return a shallow copy of recent privacy-safe diagnostics. */
export function getRecentWalletDiagnostics(): PrivacySafeWalletDiagnostic[] {
  return [...recentDiagnostics];
}

/** Clear in-memory wallet diagnostics (useful on disconnect or between tests). */
export function clearWalletDiagnostics(): void {
  recentDiagnostics.length = 0;
}

// ─── Error Extraction & Privacy-Safe Sanitization ─────────────────────────────

function extractProviderErrorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message || error.name;
  }
  if (typeof error === "string") {
    return error;
  }
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    const parts: string[] = [];
    if (typeof record.code === "number" || typeof record.code === "string") {
      parts.push(`code=${String(record.code)}`);
    }
    if (typeof record.message === "string" && record.message.trim()) {
      parts.push(record.message.trim());
    } else if (typeof record.error === "string" && record.error.trim()) {
      parts.push(record.error.trim());
    }
    if (parts.length > 0) {
      return parts.join(": ");
    }
    try {
      return JSON.stringify(error);
    } catch {
      return "Unserializable provider error";
    }
  }
  if (error === null || error === undefined) {
    return "Unknown provider error";
  }
  return String(error);
}

function extractProviderErrorCode(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const code = (error as Record<string, unknown>).code;
  if (typeof code === "number" && Number.isFinite(code)) {
    return code;
  }
  if (typeof code === "string" && /^-?\d+$/.test(code.trim())) {
    return Number.parseInt(code.trim(), 10);
  }
  return null;
}

/**
 * Sanitize a raw wallet provider error so it can be retained in privacy-safe
 * diagnostics without leaking secret seeds, private keys, bearer/API tokens,
 * URL credentials, full Stellar addresses, or email addresses.
 */
export function sanitizeProviderError(error: unknown, maxLength = 300): string {
  const raw = extractProviderErrorText(error).trim();
  if (!raw) return "Unknown provider error";

  const sanitized = raw
    // 1. Stellar secret seed keys (S...)
    .replace(/\bS[A-Z2-7]{55}\b/g, "[SECRET_KEY_REDACTED]")
    // 2. Stellar public/contract addresses (G... / C...)
    .replace(/\b[GC][A-Z2-7]{55}\b/g, "[ADDRESS_REDACTED]")
    // 3. Basic auth credentials in URLs
    .replace(/(https?:\/\/)([^:/\s@]+):([^@/\s]+)@/gi, "$1***:***@")
    // 4. Sensitive query params
    .replace(
      /([?&](?:api[-_]?key|key|token|secret|access[-_]?token|password)=)([^&"'\s]+)/gi,
      "$1[REDACTED]",
    )
    // 5. Bearer / Basic Authorization tokens
    .replace(
      /(authorization:\s*)(?:basic|bearer)\s+[A-Za-z0-9_\-.~+/]+=*/gi,
      "$1[AUTH_TOKEN_REDACTED]",
    )
    .replace(/\bBearer\s+[A-Za-z0-9_\-.~+/]+=*/gi, "[AUTH_TOKEN_REDACTED]")
    // 6. Key-value secret or mnemonic assignments (redact key name too for diagnostics safety)
    .replace(
      /\b(?:private[_-]?key|secret[_-]?key|seed[_-]?phrase|mnemonic)\s*[:=]\s*[^\s,;]+/gi,
      "[CREDENTIAL_REDACTED]",
    )
    .replace(
      /\b(?:private[_-]?key|secret[_-]?key|privateKey|secretKey)\b/gi,
      "[CREDENTIAL_REDACTED]",
    )
    // 7. 64-char hex secret / private key values
    .replace(/\b[0-9a-f]{64}\b/gi, "[HEX_SECRET_REDACTED]")
    // 8. Email addresses (PII)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[EMAIL_REDACTED]")
    // 9. Collapse whitespace/newlines into single spaces
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (sanitized.length <= maxLength) {
    return sanitized;
  }

  return `${sanitized.slice(0, Math.max(1, maxLength - 1))}…`;
}

// ─── Detection & Operation Classification ─────────────────────────────────────

const UNSUPPORTED_PROVIDER_CODES = new Set<number>([-32601, 4200]);

const UNSUPPORTED_PATTERNS: RegExp[] = [
  /\bunsupported\b/i,
  /\bnot supported\b/i,
  /\bdoes not support\b/i,
  /\bdoesn't support\b/i,
  /\bnot implemented\b/i,
  /\bmethod not found\b/i,
  /\bcapability (is )?(not available|unavailable)\b/i,
  /\boperation (is )?not (allowed|available|supported)\b/i,
  /\b(signTransaction|signAuthEntry|signMessage|signBlob|getNetwork|switchNetwork|addNetwork|watchAsset)\s+is not a function\b/i,
  /\bblind signing\b/i,
  /\bhardware wallet.*(soroban|smart contract)/i,
  /\bsoroban.*not supported\b/i,
];

/**
 * Returns true if the given wallet/provider error indicates an unsupported
 * capability or method rather than a normal rejection or transient RPC fault.
 */
export function isUnsupportedWalletOperationError(error: unknown): boolean {
  if (error instanceof UnsupportedWalletOperationError) {
    return true;
  }

  const code = extractProviderErrorCode(error);
  if (code !== null && UNSUPPORTED_PROVIDER_CODES.has(code)) {
    return true;
  }

  const text = extractProviderErrorText(error);
  if (!text) return false;

  return UNSUPPORTED_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * Infer the most specific WalletOperation from a provider error message.
 */
export function inferWalletOperation(error: unknown): WalletOperation {
  if (error instanceof UnsupportedWalletOperationError) {
    return error.operation;
  }

  const text = extractProviderErrorText(error).toLowerCase();

  if (
    text.includes("signauthentry") ||
    text.includes("auth entry") ||
    text.includes("authorization entry")
  ) {
    return "sign_auth_entry";
  }
  if (
    text.includes("signmessage") ||
    text.includes("signblob") ||
    text.includes("message signing")
  ) {
    return "sign_message";
  }
  if (
    text.includes("switchnetwork") ||
    text.includes("addnetwork") ||
    text.includes("switch network") ||
    text.includes("network switch")
  ) {
    return "switch_network";
  }
  if (
    text.includes("getnetwork") ||
    text.includes("network details") ||
    text.includes("network detection")
  ) {
    return "get_network";
  }
  if (
    text.includes("batch") ||
    text.includes("multiple transactions") ||
    text.includes("multi-sign")
  ) {
    return "batch_sign";
  }
  if (
    text.includes("hardware") ||
    text.includes("ledger") ||
    text.includes("trezor") ||
    text.includes("blind signing")
  ) {
    return "hardware_sign";
  }
  if (
    text.includes("watchasset") ||
    text.includes("watch_asset") ||
    text.includes("addasset") ||
    text.includes("add token")
  ) {
    return "watch_asset";
  }
  if (
    text.includes("signtransaction") ||
    text.includes("sign_transaction") ||
    text.includes("soroban") ||
    text.includes("smart contract") ||
    text.includes("invokehostfunction")
  ) {
    return "sign_transaction";
  }

  return "unknown_operation";
}

/**
 * Build an actionable fallback for a known unsupported wallet operation,
 * retaining the raw provider error strictly inside privacy-safe diagnostics.
 */
export function getUnsupportedOperationFallback(
  operation: WalletOperation,
  rawError: unknown,
  providerName = "Connected wallet",
): UnsupportedWalletOperationFallback {
  const template =
    OPERATION_FALLBACK_MAP[operation] ?? OPERATION_FALLBACK_MAP.unknown_operation;

  const cleanProvider = providerName.trim() || "Connected wallet";

  return {
    operation,
    title: template.title,
    explanation: template.explanation,
    supportedAlternative: template.supportedAlternative,
    docsUrl: template.docsUrl,
    diagnostics: {
      operation,
      providerName: cleanProvider,
      sanitizedProviderError: sanitizeProviderError(rawError),
      timestamp: new Date().toISOString(),
    },
  };
}

/**
 * Detect and map an unsupported wallet provider error to an actionable fallback.
 * Returns `null` for non-unsupported errors (such as user rejections or RPC timeouts).
 */
export function mapUnsupportedWalletOperation(
  error: unknown,
  options: MapUnsupportedOperationOptions = {},
): UnsupportedWalletOperationFallback | null {
  const shouldRecord = options.recordDiagnostic !== false;

  if (error instanceof UnsupportedWalletOperationError) {
    if (shouldRecord) {
      recordWalletDiagnostic(error.fallback.diagnostics);
    }
    return error.fallback;
  }

  if (!isUnsupportedWalletOperationError(error)) {
    return null;
  }

  const operation = options.operation ?? inferWalletOperation(error);
  const fallback = getUnsupportedOperationFallback(
    operation,
    error,
    options.providerName,
  );

  if (shouldRecord) {
    recordWalletDiagnostic(fallback.diagnostics);
  }

  return fallback;
}
