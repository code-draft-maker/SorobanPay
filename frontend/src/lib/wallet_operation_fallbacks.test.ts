/**
 * wallet_operation_fallbacks.test.ts
 *
 * Automated tests for Issue #1789: actionable fallback text for unsupported
 * wallet operations and privacy-safe diagnostic retention.
 */

import {
  UnsupportedWalletOperationError,
  clearWalletDiagnostics,
  getLastWalletDiagnostic,
  getRecentWalletDiagnostics,
  getUnsupportedOperationFallback,
  inferWalletOperation,
  isUnsupportedWalletOperationError,
  isUnsupportedWalletOperationErrorInstance,
  mapUnsupportedWalletOperation,
  sanitizeProviderError,
  type WalletOperation,
} from "@/lib/wallet_operation_fallbacks";
import { classifyFreighterError, FreighterErrorCode } from "@/lib/freighter_errors";
import { mapError } from "@/lib/errors";

describe("wallet_operation_fallbacks (#1789)", () => {
  beforeEach(() => {
    clearWalletDiagnostics();
  });

  describe("operation mapping — successful path", () => {
    const ALL_OPERATIONS: WalletOperation[] = [
      "sign_transaction",
      "sign_auth_entry",
      "sign_message",
      "get_network",
      "switch_network",
      "batch_sign",
      "hardware_sign",
      "watch_asset",
      "unknown_operation",
    ];

    test.each(ALL_OPERATIONS)(
      "maps %s to a clear explanation, supported alternative, and privacy-safe diagnostic",
      (operation) => {
        const rawProviderMsg = `Provider internal error: ${operation} unsupported on v1.2`;
        const fallback = getUnsupportedOperationFallback(
          operation,
          new Error(rawProviderMsg),
          "xBull",
        );

        expect(fallback.operation).toBe(operation);
        expect(fallback.title.length).toBeGreaterThan(0);
        expect(fallback.explanation.length).toBeGreaterThan(0);
        expect(fallback.supportedAlternative.length).toBeGreaterThan(0);
        expect(fallback.docsUrl).toContain("freighter-troubleshooting.md");

        // User-facing copy must NEVER embed the raw provider error
        expect(fallback.explanation).not.toContain(rawProviderMsg);
        expect(fallback.supportedAlternative).not.toContain(rawProviderMsg);

        // Sanitized raw provider error is retained only in diagnostics
        expect(fallback.diagnostics.operation).toBe(operation);
        expect(fallback.diagnostics.providerName).toBe("xBull");
        expect(fallback.diagnostics.sanitizedProviderError).toContain("unsupported on v1.2");
        expect(fallback.diagnostics.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      },
    );

    it("infers specific operations from common provider capability errors", () => {
      expect(inferWalletOperation(new Error("signAuthEntry is not a function"))).toBe(
        "sign_auth_entry",
      );
      expect(inferWalletOperation(new Error("signMessage is not supported"))).toBe(
        "sign_message",
      );
      expect(inferWalletOperation(new Error("switchNetwork not implemented"))).toBe(
        "switch_network",
      );
      expect(inferWalletOperation(new Error("getNetwork not supported"))).toBe(
        "get_network",
      );
      expect(inferWalletOperation(new Error("Batch transaction signing unsupported"))).toBe(
        "batch_sign",
      );
      expect(
        inferWalletOperation(new Error("Ledger hardware wallet requires blind signing")),
      ).toBe("hardware_sign");
      expect(inferWalletOperation(new Error("watchAsset is not supported"))).toBe(
        "watch_asset",
      );
      expect(inferWalletOperation(new Error("Soroban signTransaction not supported"))).toBe(
        "sign_transaction",
      );
      expect(inferWalletOperation(new Error("Method not found"))).toBe(
        "unknown_operation",
      );
    });

    it("detects JSON-RPC -32601 and EIP-1193 4200 unsupported method error objects", () => {
      const jsonRpcErr = { code: -32601, message: "Method not found: signAuthEntry" };
      expect(isUnsupportedWalletOperationError(jsonRpcErr)).toBe(true);

      const mapped = mapUnsupportedWalletOperation(jsonRpcErr, { providerName: "LOBSTR" });
      expect(mapped).not.toBeNull();
      expect(mapped?.operation).toBe("sign_auth_entry");
      expect(mapped?.diagnostics.providerName).toBe("LOBSTR");

      const eipErr = { code: 4200, message: "Unsupported method" };
      expect(isUnsupportedWalletOperationError(eipErr)).toBe(true);
    });
  });

  describe("privacy-safe diagnostic redaction", () => {
    it("strips secrets, credentials, full addresses, and emails from provider diagnostics", () => {
      const secretSeed = "S" + "A".repeat(55);
      const publicKey = "G" + "B".repeat(55);
      const contractId = "C" + "C".repeat(55);
      const hexKey = "a".repeat(64);
      const sensitiveRaw =
        `signTransaction not supported for ${publicKey} on ${contractId}; ` +
        `seed=${secretSeed} private_key=supersecret123 Bearer eyJhbGciOiJIUzI1NiJ9.abc ` +
        `https://alice:topsecret@rpc.example.com?api_key=live_999 ` +
        `contact alice@example.com key=${hexKey}`;

      const fallback = mapUnsupportedWalletOperation(new Error(sensitiveRaw));
      expect(fallback).not.toBeNull();

      const userFacing = `${fallback!.title} ${fallback!.explanation} ${fallback!.supportedAlternative}`;
      const diag = fallback!.diagnostics.sanitizedProviderError;

      // Neither user-facing text nor diagnostics may contain raw secrets or PII
      for (const secret of [
        secretSeed,
        publicKey,
        contractId,
        "supersecret123",
        "eyJhbGciOiJIUzI1NiJ9",
        "topsecret",
        "live_999",
        "alice@example.com",
        hexKey,
      ]) {
        expect(userFacing).not.toContain(secret);
        expect(diag).not.toContain(secret);
      }

      expect(diag).toContain("[SECRET_KEY_REDACTED]");
      expect(diag).toContain("[ADDRESS_REDACTED]");
      expect(diag).toContain("[AUTH_TOKEN_REDACTED]");
      expect(diag).toContain("[CREDENTIAL_REDACTED]");
      expect(diag).toContain("https://***:***@rpc.example.com");
      expect(diag).toContain("api_key=[REDACTED]");
      expect(diag).toContain("[EMAIL_REDACTED]");
      expect(diag).toContain("[HEX_SECRET_REDACTED]");
    });

    it("truncates overly long provider errors and bounds the in-memory diagnostic buffer", () => {
      const longMsg = "Method not supported: " + "x".repeat(600);
      const sanitized = sanitizeProviderError(longMsg, 120);
      expect(sanitized.length).toBe(120);
      expect(sanitized.endsWith("…")).toBe(true);

      for (let i = 0; i < 15; i++) {
        mapUnsupportedWalletOperation(new Error(`Method not supported #${i}`));
      }
      expect(getRecentWalletDiagnostics()).toHaveLength(10);
      expect(getLastWalletDiagnostic()?.sanitizedProviderError).toContain("#14");
    });
  });

  describe("boundary and non-unsupported failure cases", () => {
    it("does not misclassify user rejections, timeouts, or contract errors as unsupported", () => {
      const normalErrors = [
        new Error("User declined to sign the transaction"),
        new Error("User rejected the connection request"),
        new Error("Transaction confirmation timeout after 60 seconds"),
        new Error("Failed to fetch"),
        new Error("error(contract, #7)"),
        null,
        undefined,
        "",
        42,
      ];

      for (const err of normalErrors) {
        expect(isUnsupportedWalletOperationError(err)).toBe(false);
        expect(mapUnsupportedWalletOperation(err)).toBeNull();
      }
      expect(getLastWalletDiagnostic()).toBeNull();
    });

    it("handles UnsupportedWalletOperationError instances cleanly across mappers", () => {
      const fallback = getUnsupportedOperationFallback(
        "batch_sign",
        new Error("Provider error: batch signing not supported (internal_code_99)"),
        "Albedo",
      );
      const typedErr = new UnsupportedWalletOperationError(fallback);

      expect(isUnsupportedWalletOperationErrorInstance(typedErr)).toBe(true);
      expect(typedErr.message).not.toContain("internal_code_99");
      expect(typedErr.message).toContain(fallback.explanation);
      expect(typedErr.message).toContain(fallback.supportedAlternative);

      const mapped = mapError(typedErr);
      expect(mapped.message).toBe(fallback.explanation);
      expect(mapped.action).toBe(fallback.supportedAlternative);
      expect(mapped.message).not.toContain("internal_code_99");

      const classified = classifyFreighterError(typedErr);
      expect(classified.code).toBe(FreighterErrorCode.UNSUPPORTED);
      expect(classified.message).toBe(fallback.explanation);
      expect(classified.recoveryAction).toBe(fallback.supportedAlternative);
      expect(classified.diagnostics?.sanitizedProviderError).toContain("internal_code_99");
    });

    it("handles non-serializable error objects safely without throwing", () => {
      const circular: Record<string, unknown> = {};
      circular.self = circular;
      expect(sanitizeProviderError(circular)).toBe("Unserializable provider error");
      expect(sanitizeProviderError(null)).toBe("Unknown provider error");
      expect(sanitizeProviderError(undefined)).toBe("Unknown provider error");
    });
  });
});
