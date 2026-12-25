'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { NETWORK_NAME } from '@/constants/network';

export interface WorkflowPageHeaderProps {
  title: string;
  subtitle: string;
  backHref?: string;
  backLabel?: string;
  primaryAction?: ReactNode;
  showNetworkBadge?: boolean;
  maxWidthClass?: string;
}

/**
 * Standardized page header for SorobanPay workflow pages (subscribe, history, merchant).
 * Ensures consistent heading hierarchy, back navigation, network indicator, and
 * primary-action placement across desktop and mobile viewports.
 */
export function WorkflowPageHeader({
  title,
  subtitle,
  backHref = '/',
  backLabel = 'Home',
  primaryAction,
  showNetworkBadge = true,
  maxWidthClass = 'max-w-4xl',
}: WorkflowPageHeaderProps) {
  return (
    <div className={`w-full ${maxWidthClass} mb-8`}>
      <Link
        href={backHref}
        className="inline-flex items-center gap-1.5 text-xs text-gray-500 hover:text-gray-300 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 rounded"
        aria-label={`Back to ${backLabel.toLowerCase()} page`}
      >
        <span aria-hidden="true">←</span> {backLabel}
      </Link>

      <div className="mt-4 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
            {title}
          </h1>
          <p className="text-gray-400 text-sm mt-1">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3 sm:justify-end shrink-0">
          {primaryAction}
          {showNetworkBadge && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
                NETWORK_NAME === 'Mainnet'
                  ? 'border-green-600/40 bg-green-900/20 text-green-300'
                  : 'border-blue-600/40 bg-blue-900/20 text-blue-300'
              }`}
              aria-label={`Network: ${NETWORK_NAME}`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  NETWORK_NAME === 'Mainnet' ? 'bg-green-400' : 'bg-blue-400'
                }`}
                aria-hidden="true"
              />
              {NETWORK_NAME}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
