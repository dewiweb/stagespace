/// <reference types="vitest/globals" />
/// <reference types="@testing-library/jest-dom" />

import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AudioModList } from '../AudioModControls';
import { useGraphStore } from '../../store/useGraphStore';
import { useMoveEditorStore } from '../../store/useMoveEditorStore';
import { resetStore, getInvokeCalls, setInvokeResponse } from '../../store/__tests__/testHelpers';

const bassMod = {
  source: 'amplitude_bass' as const,
  target: 'radius_scale' as const,
  amount: 0.5,
  base_value: 0,
  smoothing: 0.3,
};

const withMod = () => {
  useMoveEditorStore.setState({
    current: { ...useMoveEditorStore.getState().current, audio_mods: [bassMod] },
  });
};

beforeEach(() => {
  resetStore();
  useMoveEditorStore.setState({
    current: { ...useMoveEditorStore.getState().current, audio_mods: [] },
  });
  setInvokeResponse('start_audio_capture', null);
});

describe('AudioModList — le silence audio ne doit plus être silencieux', () => {
  it('mods présents + capture inactive → avertissement visible avec action Start inline', () => {
    withMod();
    useGraphStore.setState({ audioListening: false });
    render(<AudioModList />);
    // Le prérequis invisible est le finding — il doit être signifié là où le mod est créé
    expect(screen.getByText(/audio input inactive/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /start/i })).toBeInTheDocument();
  });

  it('le Start inline démarre la capture (start_audio_capture invoqué)', async () => {
    withMod();
    useGraphStore.setState({ audioListening: false });
    render(<AudioModList />);
    fireEvent.click(screen.getByRole('button', { name: /start/i }));
    await waitFor(() => {
      expect(getInvokeCalls().filter((c) => c.cmd === 'start_audio_capture')).toHaveLength(1);
    });
  });

  it('capture active → pas d\'avertissement', () => {
    withMod();
    useGraphStore.setState({ audioListening: true });
    render(<AudioModList />);
    expect(screen.queryByText(/audio input inactive/i)).not.toBeInTheDocument();
  });

  it('la valeur live de la source est affichée sur la rangée du mod', () => {
    withMod();
    useGraphStore.setState({
      audioListening: true,
      audioState: {
        bpm: null,
        amplitude: { rms: 0.2, bass: 0.42, mid: 0.1, high: 0.05 },
        spectrum: null,
      },
    });
    render(<AudioModList />);
    // Le debug devient trivial : on voit la chaîne vivre (« Bass 42 % »)
    expect(screen.getByText(/42\s*%/)).toBeInTheDocument();
  });

  it('le slider de lissage est libellé en anglais (reliquat F4)', () => {
    withMod();
    render(<AudioModList />);
    expect(screen.queryByText(/Lissage/)).not.toBeInTheDocument();
    expect(screen.getByText(/Smoothing/)).toBeInTheDocument();
  });
});
