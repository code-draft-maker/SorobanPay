'use client';

/**
 * /app — Subscription app page.
 *
 * Moved from root `/` to `/app` as part of the marketing landing page (UX-120).
 * Full subscription form with wallet connect, onboarding, and keyboard shortcuts.
 */

import { useState, useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';
import SubscriptionForm from '@/components/SubscriptionForm';
import ContractFooter from '@/components/ContractFooter';
import OnboardingGuide from '@/components/OnboardingGuide';

const ShortcutsHelpModal = dynamic(() => import('@/components/ShortcutsHelpModal'), {
  ssr: false,
});
import { useWallet } from '@/hooks/useWallet';
import { useKeyboardShortcuts, SECTION_IDS } from '@/hooks/useKeyboardShortcuts';
import BottomNavBar from '@/components/BottomNavBar';

// ─── Live-region for screen-reader announcements ──────────────────────────────
let _announce: ((msg: string) => void) | null = null;

export function announceToScreenReader(msg: string) {
  _announce?.(msg);
}

function LiveRegion() {
  const [message, setMessage] = useState('');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    _announce = (msg: string) => {
      setMessage('');
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setMessage(msg), 50);
    };
    return () => {
      _announce = null;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <div aria-live="polite" aria-atomic="true" className="sr-only" role="status">
      {message}
    </div>
  );
}

// ─── Shortcuts trigger button ─────────────────────────────────────────────────
function ShortcutsTriggerButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Show keyboard shortcuts (press ? to toggle)"
      aria-keyshortcuts="?"
      title="Keyboard shortcuts (?)"
      className="
        fixed bottom-5 right-5 z-40
        flex items-center justify-center
        h-10 w-10 rounded-full
        border border-gray-600 bg-gray-800 text-gray-300
        hover:bg-gray-700 hover:text-white
        focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400
        transition-colors shadow-lg
      "
    >
      <span aria-hidden="true" className="text-base font-bold leading-none select-none">?</span>
    </button>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────
export default function AppPage() {
  const {
    publicKey,
    isConnecting,
    connectError,
    freighterInstalled,
    connect,
    disconnect,
  } = useWallet();

  const [copied, setCopied] = useState(false);
  const { isHelpOpen, openHelp, closeHelp } = useKeyboardShortcuts();

  const shortKey = publicKey
    ? `${publicKey.slice(0, 6)}…${publicKey.slice(-4)}`
    : null;

  async function copyKey() {
    if (!publicKey) return;
    await navigator.clipboard.writeText(publicKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <>
      <LiveRegion />
      <ShortcutsTriggerButton onClick={openHelp} />
      <ShortcutsHelpModal isOpen={isHelpOpen} onClose={closeHelp} />

      <main className="min-h-screen flex flex-col items-center px-4 py-12 pb-24 md:pb-12">
        {/* Onboarding guide */}
        <OnboardingGuide isConnected={!!publicKey} />

        {/* Header */}
        <div className="w-full max-w-lg mb-8 text-center">
          <h1 className="text-4xl font-extrabold tracking-tight mb-2">SorobanPay</h1>
          <p className="text-gray-400 text-sm">Decentralized recurring payments on Stellar</p>
          <p className="text-gray-600 text-xs mt-1">
            Press{' '}
            <kbd className="inline-flex items-center rounded border border-gray-600 bg-gray-800 px-1.5 py-0.5 font-mono text-[11px] text-gray-400 shadow-[inset_0_-1px_0_0_rgba(0,0,0,0.4)]">
              ?
            </kbd>{' '}
            for keyboard shortcuts
          </p>
        </div>

        {/* Wallet section */}
        <div className="w-full max-w-lg mb-6">
          {!publicKey ? (
            <div className="bg-gray-900 rounded-2xl p-6 shadow-lg">
              {!freighterInstalled && (
                <div
                  role="alert"
                  className="mb-4 rounded-lg bg-yellow-900/60 border border-yellow-600 p-3 text-sm text-yellow-200"
                >
                  Freighter wallet is not installed.{' '}
                  <a
                    href="https://www.freighter.app"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-yellow-100"
                  >
                    Install Freighter
                  </a>{' '}
                  to continue.
                </div>
              )}

              {connectError && (
                <div
                  role="alert"
                  className="mb-4 rounded-lg bg-red-900/60 border border-red-600 p-3 text-sm text-red-200"
                >
                  {connectError}
                </div>
              )}

              <button
                onClick={connect}
                disabled={isConnecting}
                aria-keyshortcuts="n"
                title="Connect Freighter Wallet (press N to focus this area)"
                className="w-full rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50
                           disabled:cursor-not-allowed px-4 py-3 text-sm font-semibold
                           transition-colors focus:outline-none focus:ring-2 focus:ring-blue-400"
              >
                {isConnecting ? 'Connecting…' : 'Connect Freighter Wallet'}
              </button>
            </div>
          ) : (
            <div className="bg-gray-900 rounded-2xl p-4 shadow-lg flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <span className="h-2 w-2 rounded-full bg-green-400 flex-shrink-0" aria-hidden="true" />
                <span className="text-sm text-gray-300 flex-shrink-0">Connected:</span>
                <button
                  onClick={copyKey}
                  title={publicKey}
                  aria-label={`Copy full public key: ${publicKey}`}
                  className="font-mono text-white text-sm truncate hover:text-blue-300 transition-colors focus:outline-none focus:ring-1 focus:ring-blue-400 rounded"
                >
                  {shortKey}
                </button>
                <span
                  aria-live="polite"
                  className={`text-xs transition-opacity duration-300 flex-shrink-0 ${copied ? 'text-green-400 opacity-100' : 'opacity-0'}`}
                >
                  Copied!
                </span>
              </div>
              <button
                onClick={disconnect}
                className="text-xs text-gray-400 hover:text-red-400 transition-colors flex-shrink-0
                           focus:outline-none focus:ring-1 focus:ring-red-400 rounded px-2 py-1"
              >
                Disconnect
              </button>
            </div>
          )}
        </div>

        {/* ── Subscription form section ───────────────────────────────────── */}
        <section
          id={SECTION_IDS.subscriptionForm}
          aria-label="New subscription"
          className="w-full max-w-lg"
          tabIndex={-1}
        >
          {publicKey ? (
            <SubscriptionForm />
          ) : (
            <div className="rounded-2xl border border-gray-800 bg-gray-900/40 p-8 text-center space-y-3">
              <p className="text-2xl" aria-hidden="true">🔒</p>
              <p className="text-gray-300 font-semibold text-sm">Connect your wallet to get started</p>
              <p className="text-gray-500 text-xs leading-relaxed">
                Install{' '}
                <a
                  href="https://www.freighter.app"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline text-blue-400 hover:text-blue-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 rounded"
                >
                  Freighter
                </a>{' '}
                and click <strong className="text-gray-300">Connect Freighter Wallet</strong> above.
                Then set{' '}
                <code className="bg-gray-800 px-1 rounded text-yellow-300 text-xs">NEXT_PUBLIC_CONTRACT_ID</code>{' '}
                in{' '}
                <code className="bg-gray-800 px-1 rounded text-gray-300 text-xs">frontend/.env.local</code>{' '}
                if you haven&apos;t deployed yet. See the{' '}
                <a
                  href="https://github.com/Chrisland58/SorobanPay#quick-start-testnet-demo--5-minutes"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline text-blue-400 hover:text-blue-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 rounded"
                >
                  Quick Start guide
                </a>
                .
              </p>
            </div>
          )}
        </section>

        {/* Contract footer — links to explorer */}
        <ContractFooter />

        {/* ── Payment history section ─────────────────────────────────────── */}
        {publicKey && (
          <section
            id={SECTION_IDS.paymentHistory}
            aria-label="Payment history"
            className="w-full max-w-lg mt-6"
            tabIndex={-1}
          >
            <div className="rounded-2xl border border-dashed border-gray-700 bg-gray-900/30 p-6 text-center space-y-3">
              <p className="text-2xl" aria-hidden="true">📋</p>
              <p className="text-gray-300 font-semibold text-sm">Payment History</p>
              <p className="text-gray-500 text-xs leading-relaxed max-w-xs mx-auto">
                Executed payments and subscription activity will appear here once
                on-chain event indexing is available.
              </p>
              <span className="inline-block mt-1 px-3 py-1 rounded-full bg-gray-800 text-gray-600 text-xs font-medium border border-gray-700">
                Coming soon
              </span>
              <p>
                <Link
                  href="/reports"
                  className="inline-flex items-center rounded-lg border border-gray-700 px-3 py-2 text-xs font-semibold text-blue-300 hover:bg-gray-800
                             focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                >
                  Open merchant reports and CSV export
                </Link>
              </p>
            </div>
          </section>
        )}

        {/* ── Dashboard section ───────────────────────────────────────────── */}
        {publicKey && (
          <section
            id={SECTION_IDS.dashboard}
            aria-label="Dashboard"
            className="w-full max-w-lg mt-6 mb-16"
            tabIndex={-1}
          >
            <div className="rounded-2xl border border-dashed border-gray-700 bg-gray-900/20 p-6 text-center space-y-3">
              <p className="text-2xl" aria-hidden="true">📊</p>
              <p className="text-gray-300 font-semibold text-sm">Dashboard</p>
              <p className="text-gray-500 text-xs leading-relaxed max-w-xs mx-auto">
                Overview of your subscription portfolio, payment timelines, and account health metrics.
              </p>
              <span className="inline-block mt-1 px-3 py-1 rounded-full bg-gray-800 text-gray-600 text-xs font-medium border border-gray-700">
                Coming soon
              </span>
            </div>
          </section>
        )}
      </main>
      <BottomNavBar />
    </>
  );
}
