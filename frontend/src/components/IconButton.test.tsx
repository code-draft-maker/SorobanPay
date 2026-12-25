import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { IconButton } from './IconButton';

const DummyIcon = () => (
  <svg viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4">
    <path d="M10 2a8 8 0 100 16 8 8 0 000-16z" />
  </svg>
);

describe('IconButton', () => {
  it('renders with button role, contextual accessible name, and visible focus classes', () => {
    const onClick = jest.fn();
    render(
      <IconButton
        aria-label="Inspect transaction 0x1234"
        icon={<DummyIcon />}
        onClick={onClick}
      />
    );

    const button = screen.getByRole('button', { name: 'Inspect transaction 0x1234' });
    expect(button).toBeInTheDocument();
    expect(button).toHaveAttribute('type', 'button');
    expect(button.className).toContain('focus-visible:ring-2');
    expect(button.className).toContain('focus-visible:ring-blue-400');

    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('does not fire onClick when disabled', () => {
    const onClick = jest.fn();
    render(
      <IconButton
        aria-label="Delete subscription"
        icon={<DummyIcon />}
        disabled
        onClick={onClick}
      />
    );

    const button = screen.getByRole('button', { name: 'Delete subscription' });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('omits empty/whitespace-only aria-label instead of exposing a blank name', () => {
    render(<IconButton aria-label="   " icon={<DummyIcon />} />);
    const button = screen.getByRole('button');
    expect(button).not.toHaveAttribute('aria-label');
  });
});
