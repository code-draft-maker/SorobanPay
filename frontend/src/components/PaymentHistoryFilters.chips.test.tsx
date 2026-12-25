import { fireEvent, render, screen } from '@testing-library/react';
import { PaymentHistoryFilters } from './PaymentHistoryFilters';

describe('active payment history filter chips', () => {
  it('removes an individual filter without clearing the rest', () => {
    const onFilterChange = jest.fn();
    render(<PaymentHistoryFilters
      filters={{ dateFrom: '2026-01-01', dateTo: '', eventTypes: [], merchantSearch: '', amountMin: '', amountMax: '', tokenFilter: '' }}
      onFilterChange={onFilterChange}
      onToggleEventType={jest.fn()}
      onClear={jest.fn()}
      hasActiveFilters
      totalCount={4}
      filteredCount={2}
    />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter From 2026-01-01' }));
    expect(onFilterChange).toHaveBeenCalledWith('dateFrom', '');
  });
});
