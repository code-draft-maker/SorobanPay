import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { WorkflowPageHeader } from './WorkflowPageHeader';

describe('WorkflowPageHeader', () => {
  it('renders title, subtitle, default back link, and network badge', () => {
    render(
      <WorkflowPageHeader
        title="Payment History"
        subtitle="Live subscription events from your SorobanPay account"
      />
    );

    expect(
      screen.getByRole('heading', { level: 1, name: 'Payment History' })
    ).toBeInTheDocument();
    expect(
      screen.getByText('Live subscription events from your SorobanPay account')
    ).toBeInTheDocument();

    const backLink = screen.getByRole('link', { name: 'Back to home page' });
    expect(backLink).toHaveAttribute('href', '/');
    expect(screen.getByLabelText(/Network:/)).toBeInTheDocument();
  });

  it('renders custom back link and primaryAction when provided', () => {
    render(
      <WorkflowPageHeader
        title="Merchant Portal"
        subtitle="Manage schedules"
        backHref="/dashboard"
        backLabel="Dashboard"
        primaryAction={<button type="button">Collect All</button>}
        showNetworkBadge={false}
      />
    );

    const backLink = screen.getByRole('link', { name: 'Back to dashboard page' });
    expect(backLink).toHaveAttribute('href', '/dashboard');
    expect(screen.getByRole('button', { name: 'Collect All' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Network:/)).not.toBeInTheDocument();
  });
});
