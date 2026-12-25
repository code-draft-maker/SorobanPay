'use client';

import React from 'react';

export interface IconButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  /** Contextual accessible name for screen readers (required for icon-only controls). */
  'aria-label': string;
  /** Icon element rendered inside the button (marked aria-hidden). */
  icon: React.ReactNode;
  /** Visual size variant. */
  size?: 'sm' | 'md';
}

const SIZE_CLASSES: Record<'sm' | 'md', string> = {
  sm: 'p-1.5',
  md: 'p-2',
};

/**
 * Accessible icon-only button for compact tables and toolbars.
 * Enforces a contextual `aria-label` and a visible `focus-visible` ring.
 */
export function IconButton({
  'aria-label': ariaLabel,
  icon,
  size = 'sm',
  type = 'button',
  className = '',
  disabled = false,
  ...rest
}: IconButtonProps) {
  const safeLabel = ariaLabel.trim();

  return (
    <button
      type={type}
      aria-label={safeLabel || undefined}
      title={rest.title ?? (safeLabel || undefined)}
      disabled={disabled}
      className={[
        'inline-flex items-center justify-center rounded-md text-gray-400 transition-colors',
        'hover:bg-gray-800 hover:text-white',
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-900',
        'disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-gray-400',
        SIZE_CLASSES[size],
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      <span aria-hidden="true" className="inline-flex items-center justify-center">
        {icon}
      </span>
    </button>
  );
}

export default IconButton;
