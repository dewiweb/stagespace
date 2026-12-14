/// Verrous C5 — le pavé tape dans le buffer (D2 pur : Enter seul
/// exécute) et la table programmer totalise TOUT ce qui est tenu,
/// positions manuelles et park inclus (la lacune FX comblée).
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { CommandPad } from '../command/CommandPad';
import { ProgrammerTable } from '../command/ProgrammerTable';
import { useCommandStore } from '../../store/useCommandStore';
import { resetStore, useGraphStore, getInvokeCalls } from '../../store/__tests__/testHelpers';

beforeEach(() => {
  resetStore();
  useGraphStore.setState({
    manualOscIds: [1, 2, 3],
    objectStates: {},
    emittedPositions: {},
    manipSelection: new Set<number>(),
    zones: [],
    modulations: [],
    heldChannels: [],
  } as never);
  useCommandStore.setState({ buffer: '', echo: null, history: [], historyIndex: -1, dockOpen: true });
});

const padKey = async (label: string) => {
  const el = document.querySelector(`[data-pad-key="${label}"]`);
  if (!el) throw new Error(`pad key '${label}' not found`);
  await act(async () => {
    fireEvent.mouseDown(el);
  });
};

describe('CommandPad — le pavé tape, n\'exécute pas', () => {
  it('les touches construisent la commande dans le buffer partagé', async () => {
    render(<CommandPad />);
    await padKey('trk');
    await padKey('1');
    await padKey('+');
    await padKey('3');
    await padKey('park');
    expect(useCommandStore.getState().buffer).toBe('trk 1+3 park ');
    // D2 pur — rien n'a exécuté tant qu'Enter n'est pas pressé
    expect(getInvokeCalls()).toHaveLength(0);
  });
  it('Enter exécute la commande construite', async () => {
    render(<CommandPad />);
    await padKey('trk');
    await padKey('2');
    await padKey('park');
    await padKey('Enter');
    expect(getInvokeCalls().filter((c) => c.cmd === 'park_object')).toHaveLength(1);
  });
  it('esc vide le buffer', async () => {
    render(<CommandPad />);
    await padKey('trk');
    await padKey('1');
    await padKey('esc');
    expect(useCommandStore.getState().buffer).toBe('');
  });
});

describe('ProgrammerTable — totalise tout ce qui est tenu', () => {
  it('positions manuelles et park inclus — la lacune FX comblée', async () => {
    useGraphStore.setState({
      objectStates: { 0: 'manual', 1: 'park', 2: 'track' },
    } as never);
    render(<ProgrammerTable />);
    expect(screen.getByTestId('programmer-row-pos-0')).toBeInTheDocument();
    expect(screen.getByTestId('programmer-row-park-1')).toBeInTheDocument();
    expect(screen.getByText(/programmer — 2 held/)).toBeInTheDocument();
  });
  it('zones, modulations et canaux tenus listés', async () => {
    useGraphStore.setState({
      zones: [{ id: 'z1', name: 'sphere', held: true }, { id: 'z2', name: 'free', held: false }],
      modulations: [{ id: 'm1', name: 'wobble', held: true }],
      heldChannels: [[0, 'Gain']],
    } as never);
    render(<ProgrammerTable />);
    expect(screen.getByTestId('programmer-row-zone-z1')).toBeInTheDocument();
    expect(screen.queryByTestId('programmer-row-zone-z2')).toBeNull();
    expect(screen.getByTestId('programmer-row-mod-m1')).toBeInTheDocument();
    expect(screen.getByTestId('programmer-row-ch-0-Gain')).toBeInTheDocument();
  });
  it('release position — clear_manual_position sur le bon objet', async () => {
    useGraphStore.setState({ objectStates: { 1: 'manual' } } as never);
    render(<ProgrammerTable />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('release-pos-1'));
    });
    expect(getInvokeCalls().filter((c) => c.cmd === 'clear_manual_position')).toHaveLength(1);
  });
  it('vide — message nominal', async () => {
    render(<ProgrammerTable />);
    expect(screen.getByText(/empty — nothing dominates/)).toBeInTheDocument();
  });
});
