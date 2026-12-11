import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CollectionConfirmPrompt from '@/components/orders/CollectionConfirmPrompt';

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), update: vi.fn(), select: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  functions: { invoke: mocks.invoke },
  from: () => ({ update: mocks.update }),
} }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const onConfirmed = vi.fn();
function mount(date = '2020-01-01') {
  return render(<CollectionConfirmPrompt orderId="12345678-1234-4234-8234-123456789012" scheduledDate={date} scheduledTimeSlot="Morning (6 AM - 8 AM)" partnerName="Raju Das" onConfirmed={onConfirmed} />);
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.update.mockReturnValue({ eq: () => ({ select: mocks.select }) });
  mocks.select.mockResolvedValue({ data: [{ status: 'sample_collected' }], error: null });
  mocks.invoke.mockResolvedValue({ data: { success: true, partner_synced: true }, error: null });
});
afterEach(cleanup);
// Missed visits can be reported from 30 minutes after the slot ends: the clock is 10:30 AM
// India time on 1 Jan 2020, after these bookings' 6–8 AM slot and its grace.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2020-01-01T05:00:00Z'));
});
afterEach(() => { vi.useRealTimers(); });

describe('No-show escalation', () => {
  it('No reveals options without submitting or changing an order', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: /^No$/ }));
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^Yes$/ })).not.toBeInTheDocument();
    // The call goes through BloodLyn: a button, never the partner's number.
    expect(screen.getByRole('button', { name: 'Call Raju Das' })).toBeEnabled();
    expect(screen.queryByRole('link', { name: 'Call Raju Das' })).not.toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain('tel:');
  });
  it('keeps No disabled before the collection slot ends', () => {
    mount('2099-01-01');
    expect(screen.getByRole('button', { name: /^No$/ })).toBeDisabled();
  });
  it('reports "No one came on time" with the optional note, submits once and confirms cancellation', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: /^No$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Report the lab' }));
    expect(screen.getByText('No one came on time')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit report' })).toBeEnabled();
    fireEvent.change(screen.getByLabelText(/Anything to add/), { target: { value: 'The collector did not arrive.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit report' }));
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledWith('cancelled'));
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(mocks.invoke).toHaveBeenCalledWith('report-no-show', { body: { orderId: '12345678-1234-4234-8234-123456789012', comment: 'No one came on time: The collector did not arrive.' } });
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it('can report with the reason alone', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: /^No$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Report the lab' }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit report' }));
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith('report-no-show', { body: { orderId: '12345678-1234-4234-8234-123456789012', comment: 'No one came on time' } }));
  });
  it('waits 30 minutes after the slot: the collector may be a little late', () => {
    vi.setSystemTime(new Date('2020-01-01T02:45:00Z')); // 8:15 AM, the 6–8 AM slot ended 15 minutes ago
    mount();
    expect(screen.getByRole('button', { name: /^No$/ })).toBeDisabled();
    expect(screen.getByText(/may be running a little late.*report it from 8:30 AM/)).toBeInTheDocument();
    vi.setSystemTime(new Date('2020-01-01T03:00:00Z')); // 8:30 AM
    cleanup();
    mount();
    expect(screen.getByRole('button', { name: /^No$/ })).toBeEnabled();
  });
  it('has no last moment: a week later it can still be reported', () => {
    vi.setSystemTime(new Date('2020-01-08T05:00:00Z'));
    mount();
    expect(screen.getByRole('button', { name: /^No$/ })).toBeEnabled();
  });
  it('with no sample collector assigned, offers only "No one came?" after the slot', () => {
    render(<CollectionConfirmPrompt orderId="12345678-1234-4234-8234-123456789012" scheduledDate="2020-01-01" scheduledTimeSlot="Morning (6 AM - 8 AM)" partnerName={null} onConfirmed={onConfirmed} />);
    expect(screen.getByText("The lab hasn't assigned a sample collector yet")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Yes$/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'No one came?' }));
    expect(screen.getByRole('button', { name: 'Report the lab' })).toBeInTheDocument();
  });
  it('retains comment and order when reporting fails', async () => {
    mocks.invoke.mockResolvedValue({ data: { error: 'Please try again' }, error: new Error('offline') });
    mount();
    fireEvent.click(screen.getByRole('button', { name: /^No$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Report the lab' }));
    fireEvent.change(screen.getByLabelText(/Anything to add/), { target: { value: 'The collector did not arrive.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit report' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Please try again');
    expect(onConfirmed).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/Anything to add/)).toHaveValue('The collector did not arrive.');
  });
  it('Yes confirms through the server and never asks for a PIN', async () => {
    mocks.invoke.mockResolvedValue({ data: { success: true, status: 'sample_collected' }, error: null });
    mount();
    fireEvent.click(screen.getByRole('button', { name: /^Yes$/ }));
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledWith('sample_collected'));
    expect(mocks.invoke).toHaveBeenCalledWith('confirm-collection', { body: { orderId: '12345678-1234-4234-8234-123456789012', action: 'collected' } });
    expect(mocks.update).not.toHaveBeenCalled();
    expect(screen.queryByText(/PIN/)).not.toBeInTheDocument();
  });
});
describe('Collection code', () => {
  it('shows the code instead of Yes when the booking has one', async () => {
    const codeTable = { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { code: '4821', used_at: null } }) }) }) };
    const supa = (await import('@/integrations/supabase/client')).supabase as unknown as { from: (t: string) => unknown };
    const before = supa.from;
    supa.from = (t: string) => (t === 'collection_codes' ? codeTable : { update: mocks.update });
    try {
      mount('2099-01-01');
      expect(await screen.findByRole('img', { name: 'Collection code 4 8 2 1' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Yes$/ })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: "Sample collector didn't come?" })).toBeDisabled();
    } finally {
      supa.from = before;
    }
  });

  it("after the slot, 'Sample collector didn't come?' explains what to do, one step under another, and Back returns to the code", async () => {
    const codeTable = { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { code: '4821', used_at: null } }) }) }) };
    const supa = (await import('@/integrations/supabase/client')).supabase as unknown as { from: (t: string) => unknown };
    const before = supa.from;
    supa.from = (t: string) => (t === 'collection_codes' ? codeTable : { update: mocks.update });
    try {
      mount();
      fireEvent.click(await screen.findByRole('button', { name: "Sample collector didn't come?" }));
      const panel = screen.getByRole('group', { name: "Sample collector didn't come?" });
      expect(panel).toHaveTextContent('Call Raju Das first, they may be on the way.');
      expect(screen.getByRole('button', { name: 'Call Raju Das' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Report the lab' })).toBeEnabled();
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      expect(screen.getByRole('img', { name: 'Collection code 4 8 2 1' })).toBeInTheDocument();
    } finally {
      supa.from = before;
    }
  });
});
