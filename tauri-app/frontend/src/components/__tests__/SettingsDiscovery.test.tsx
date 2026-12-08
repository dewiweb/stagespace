/// <reference types="vitest/globals" />

// F8 — Scan renderer : le bouton doit montrer une vraie progression, et un
// scan qui ne trouve rien SUR LE RÉSEAU doit le dire explicitement (le
// backend liste toujours localhost — « vide » veut dire « rien au-delà »).

import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, screen, waitFor } from '@testing-library/react';
import { SettingsModal } from '../SettingsModal';
import { resetStore, setInvokeResponse } from '../../store/__tests__/testHelpers';

const LOCALHOST_ONLY = [
  { name: 'Localhost (this machine)', host: '127.0.0.1', port: 8000, profile: 'holophonix', source: 'local' },
];
const WITH_NETWORK = [
  { name: 'Holophonix @ 192.168.0.15', host: '192.168.0.15', port: 8000, profile: 'holophonix', source: 'scan' },
  ...LOCALHOST_ONLY,
];

describe('Settings — découverte renderer (F8)', () => {
  beforeEach(() => {
    resetStore();
    // Le modal énumère les devices audio au mount — réponse vide inoffensive.
    setInvokeResponse('list_audio_devices', []);
  });
  afterEach(cleanup);

  it('scan sans renderer réseau — message explicite', async () => {
    setInvokeResponse('discover_osc_targets', LOCALHOST_ONLY);
    render(<SettingsModal onClose={() => {}} />);

    // Avant tout scan : pas de message.
    expect(screen.queryByText(/No network renderer found/)).toBeNull();

    fireEvent.click(screen.getByText('Discover renderers'));
    await waitFor(() => expect(screen.getByText(/No network renderer found/)).toBeTruthy());
  });

  it('scan avec renderer réseau — pas de message vide', async () => {
    setInvokeResponse('discover_osc_targets', WITH_NETWORK);
    render(<SettingsModal onClose={() => {}} />);

    fireEvent.click(screen.getByText('Discover renderers'));
    await waitFor(() => expect(screen.getByText('Holophonix @ 192.168.0.15')).toBeTruthy());
    expect(screen.queryByText(/No network renderer found/)).toBeNull();
  });

  it('le bouton annonce la progression pendant le scan', async () => {
    // Scan qui ne résout jamais — la progression doit rester visible.
    setInvokeResponse('discover_osc_targets', new Promise(() => {}));
    render(<SettingsModal onClose={() => {}} />);

    fireEvent.click(screen.getByText('Discover renderers'));
    await waitFor(() => expect(screen.getByText(/Scanning the network/)).toBeTruthy());
    // Le bouton est désactivé pendant le scan — pas de double-scan.
    expect((screen.getByText(/Scanning the network/) as HTMLButtonElement).disabled).toBe(true);
  });
});
