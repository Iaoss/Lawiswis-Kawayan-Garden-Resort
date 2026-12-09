import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import CorporateWalkInForm from './CorporateWalkInForm';
import { staffApi } from '../lib/staffApi';

jest.mock('../lib/staffApi', () => ({ staffApi: jest.fn() }));

const props = {
  colors: {
    CARD: '#fff', CARD2: '#f5f5f5', BORDER: '#ddd', TEXT: '#111',
    MUTED: '#666', ACCENT: '#9a6', ACCENT_TEXT: '#111',
  },
  inp: {},
  label: {},
  today: '2099-01-01',
  maxDate: '2099-12-31',
  onCreated: jest.fn(),
};

beforeEach(() => {
  staffApi.mockReset();
  props.onCreated.mockReset();
});

test('allows a walk-in group booking without a company or group name', async () => {
  staffApi.mockResolvedValue({ reservationId: 'booking-1', totalAmount: 30000, packageName: 'Bamboo Core' });
  const { container } = render(<CorporateWalkInForm {...props} />);
  const inputs = container.querySelectorAll('input');
  fireEvent.change(inputs[2], { target: { value: 'Sarah' } });
  fireEvent.change(inputs[3], { target: { value: 'Cruz' } });
  fireEvent.change(inputs[5], { target: { value: 'sarah@example.com' } });
  // The second dropdown: the first is the package.
  fireEvent.change(container.querySelectorAll('select')[1], { target: { value: 'Email' } });
  fireEvent.change(inputs[6], { target: { value: '2099-01-10' } });
  fireEvent.change(inputs[7], { target: { value: '2099-01-11' } });

  expect(screen.getByText('Company / group (optional)')).toBeInTheDocument();
  fireEvent.submit(container.querySelector('form'));

  await waitFor(() => expect(staffApi).toHaveBeenCalled());
  expect(staffApi).toHaveBeenCalledWith('staff-billing', expect.objectContaining({
    action: 'create-corporate-walk-in',
    booking: expect.objectContaining({ companyName: '' }),
  }));
  expect(props.onCreated).toHaveBeenCalled();
});
