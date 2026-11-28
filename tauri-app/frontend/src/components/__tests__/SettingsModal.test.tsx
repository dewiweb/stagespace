/// <reference types="vitest/globals" />
/// <reference types="@testing-library/jest-dom" />

import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SettingsModal } from '../SettingsModal';
import { useGraphStore, resetStore, setInvokeResponse } from '../../store/__tests__/testHelpers';

beforeEach(() => {
  resetStore();
  setInvokeResponse('list_audio_devices', []);
});

describe('SettingsModal — Track IDs', () => {
  it('accepts range syntax documented for virtual track ids', async () => {
    render(<SettingsModal onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    const input = await screen.findByPlaceholderText('1-8, 12, 14-16');

    fireEvent.change(input, { target: { value: '1-8' } });

    expect(useGraphStore.getState().manualOscIds).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(screen.queryByText(/Ignored — invalid entries/)).not.toBeInTheDocument();
  });

  it('keeps the previous valid ids and shows invalid tokens', async () => {
    render(<SettingsModal onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    const input = await screen.findByPlaceholderText('1-8, 12, 14-16');

    fireEvent.change(input, { target: { value: '1-8' } });
    fireEvent.change(input, { target: { value: '1-8, abc' } });

    expect(useGraphStore.getState().manualOscIds).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(screen.getByText(/invalid entries: abc/)).toBeInTheDocument();
  });
});
