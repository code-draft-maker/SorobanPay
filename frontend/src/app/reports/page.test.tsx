import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ReportsPage from '@/app/reports/page';

const mockWallet = { publicKey: `G${'A'.repeat(55)}` };
const mockSignTx = jest.fn();

jest.mock('next/link', () => {
  const Link = ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
    [key: string]: unknown;
  }) => <a href={href} {...props}>{children}</a>;
  Link.displayName = 'Link';
  return Link;
});

jest.mock('@/hooks/useWallet', () => ({ useWallet: () => mockWallet }));
jest.mock('@/constants/network', () => ({
  NETWORK_NAME: 'Testnet',
  NETWORK_PASSPHRASE: 'Test SDF Network ; September 2015',
}));
jest.mock('@/lib/wallet_manager', () => ({ signTx: mockSignTx }));

function response(
  payload: unknown,
  options: { status?: number; blob?: string } = {},
): Response {
  const status = options.status ?? 200;
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    blob: jest.fn(async () => new Blob([options.blob ?? ''])),
  } as Response;
}

function reportRow(amountHuman = '9007199254740993.0000001') {
  return {
    date: '2026-02-10T12:00:00.000Z',
    subscriber: `G${'B'.repeat(55)}`,
    token: `C${'C'.repeat(55)}`,
    amountHuman,
    amountRaw: '900719925474099300000001',
    txHash: 'transaction-hash',
    status: 'failed',
  };
}

function reportParams(url: string): URLSearchParams {
  return new URL(url).searchParams;
}

describe('ReportsPage CSV export', () => {
  const mockFetch = jest.fn();

  beforeEach(() => {
    mockWallet.publicKey = `G${'A'.repeat(55)}`;
    mockSignTx.mockReset().mockResolvedValue('signed-challenge-xdr');
    mockFetch.mockReset();
    global.fetch = mockFetch;
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: jest.fn(() => 'blob:report'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: jest.fn(),
    });
    Object.defineProperty(window, 'showSaveFilePicker', {
      configurable: true,
      value: undefined,
    });
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  async function authorize() {
    fireEvent.click(screen.getByRole('button', { name: /authorize reports with freighter/i }));
    await waitFor(() => expect(mockSignTx).toHaveBeenCalled());
  }

  it('exports the active date and status filters and preserves exact decimal strings', async () => {
    mockFetch
      .mockResolvedValueOnce(response({
        transaction: 'unsigned-challenge-xdr',
        network_passphrase: 'Test SDF Network ; September 2015',
      }))
      .mockResolvedValueOnce(response({ token: 'in-memory-merchant-token' }))
      .mockResolvedValueOnce(response([reportRow()]));
    render(<ReportsPage />);

    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-02-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-02-28' } });
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'failed' } });

    await authorize();
    expect(await screen.findByText('9007199254740993.0000001')).toBeInTheDocument();

    const reportRequest = mockFetch.mock.calls.find(([url]) => String(url).includes('/api/v1/reports?'));
    expect(reportRequest).toBeDefined();
    const reportQuery = reportParams(String(reportRequest?.[0]));
    expect(reportQuery.get('merchant')).toBe(mockWallet.publicKey);
    expect(reportQuery.get('from')).toBe('2026-02-01');
    expect(reportQuery.get('to')).toBe('2026-02-28');
    expect(reportQuery.get('status')).toBe('failed');
    expect(reportRequest?.[1].headers.Authorization).toBe('Bearer in-memory-merchant-token');

    mockFetch.mockResolvedValueOnce(response(null, { blob: 'Date,Amount\\r\\n' }));
    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());

    const exportRequest = mockFetch.mock.calls[3];
    const exportQuery = reportParams(String(exportRequest[0]));
    expect(exportQuery.get('merchant')).toBe(mockWallet.publicKey);
    expect(exportQuery.get('from')).toBe('2026-02-01');
    expect(exportQuery.get('to')).toBe('2026-02-28');
    expect(exportQuery.get('status')).toBe('failed');
    expect(exportQuery.get('format')).toBe('csv');
    expect(exportQuery.get('limit')).toBe('100000');
    expect(exportRequest[1].headers.Authorization).toBe('Bearer in-memory-merchant-token');
    expect(URL.createObjectURL).toHaveBeenCalled();
  });

  it('keeps export available for an empty filtered result', async () => {
    mockFetch
      .mockResolvedValueOnce(response({
        transaction: 'unsigned-challenge-xdr',
        network_passphrase: 'Test SDF Network ; September 2015',
      }))
      .mockResolvedValueOnce(response({ token: 'in-memory-merchant-token' }))
      .mockResolvedValueOnce(response([]))
      .mockResolvedValueOnce(response(null, { blob: 'Date,Amount\\r\\n' }));
    render(<ReportsPage />);

    await authorize();
    expect(await screen.findByText(/no payments found for the selected filters/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));

    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());
    expect(reportParams(String(mockFetch.mock.calls[3][0])).get('format')).toBe('csv');
  });

  it('writes large CSV responses a chunk at a time when stream saving is available', async () => {
    const write = jest.fn().mockResolvedValue(undefined);
    const close = jest.fn().mockResolvedValue(undefined);
    const savePicker = jest.fn().mockResolvedValue({
      createWritable: async () => ({ write, close }),
    });
    Object.defineProperty(window, 'showSaveFilePicker', {
      configurable: true,
      value: savePicker,
    });

    const csvResponse = response(null);
    const read = jest.fn()
      .mockResolvedValueOnce({ done: false, value: new TextEncoder().encode('Date,Amount\\r\\n') })
      .mockResolvedValueOnce({ done: true, value: undefined });
    Object.defineProperty(csvResponse, 'body', {
      configurable: true,
      value: { getReader: () => ({ read, cancel: jest.fn() }) },
    });
    mockFetch
      .mockResolvedValueOnce(response({
        transaction: 'unsigned-challenge-xdr',
        network_passphrase: 'Test SDF Network ; September 2015',
      }))
      .mockResolvedValueOnce(response({ token: 'in-memory-merchant-token' }))
      .mockResolvedValueOnce(response([]))
      .mockResolvedValueOnce(csvResponse);
    render(<ReportsPage />);

    await authorize();
    await screen.findByText(/no payments found for the selected filters/i);
    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));

    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(savePicker).toHaveBeenCalledWith({
      suggestedName: 'sorobanpay-payments.csv',
    });
    expect(write).toHaveBeenCalledWith(new TextEncoder().encode('Date,Amount\\r\\n'));
    expect(csvResponse.blob).not.toHaveBeenCalled();
  });

  it('surfaces authorization failures without issuing report or export requests', async () => {
    mockFetch.mockResolvedValueOnce(response({}, { status: 503 }));
    render(<ReportsPage />);

    fireEvent.click(screen.getByRole('button', { name: /authorize reports with freighter/i }));

    expect(await screen.findByText(/http 503/i)).toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /authorize reports with freighter/i })).toBeEnabled();
  });
});
