/// Verrous C4 — la ligne de commande montée en jsdom : complétion
/// visible et navigable, Tab complète, Enter exécute, Esc sans fuite
/// (jamais de panic), historique ↑↓.
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { CommandLine } from '../command/CommandLine';
import { useCommandStore } from '../../store/useCommandStore';
import { resetStore, useGraphStore, getInvokeCalls } from '../../store/__tests__/testHelpers';
import { useCuelistStore } from '../../store/useCuelistStore';
import { usePoseStore } from '../../store/usePoseStore';

beforeEach(() => {
  resetStore();
  useGraphStore.setState({
    manualOscIds: [1, 2, 3],
    objectStates: { 0: 'track' },
    emittedPositions: {},
    manipSelection: new Set<number>(),
    moveSlots: [{ id: 's1', oscIndex: 1, trackIds: [1] }],
  } as never);
  useCuelistStore.setState({ cues: [{ id: 'c1', name: 'Ouverture', cue_number: null }], armedCueId: null, currentCueIndex: 0 } as never);
  usePoseStore.setState({ poses: [] });
  useCommandStore.setState({ buffer: '', echo: null, history: [], historyIndex: -1, dockOpen: false });
});

const input = () => screen.getByTestId('command-input') as HTMLInputElement;

const type = async (text: string) => {
  await act(async () => {
    fireEvent.change(input(), { target: { value: text } });
  });
};

const keydown = async (key: string) => {
  await act(async () => {
    fireEvent.keyDown(input(), { key });
  });
};

describe('CommandLine — complétion', () => {
  it('le popup apparaît avec les candidats en frappe', async () => {
    render(<CommandLine />);
    await type('t');
    expect(screen.getByTestId('completion-popup')).toBeInTheDocument();
    expect(screen.getByText('trk')).toBeInTheDocument();
  });
  it('Tab complète le candidat highlighté', async () => {
    render(<CommandLine />);
    await type('tr');
    await keydown('Tab');
    expect(input().value).toBe('trk ');
  });
  it('les données vivantes complètent — cue par nom', async () => {
    render(<CommandLine />);
    await type('cue ');
    expect(screen.getAllByText('Ouverture').length).toBeGreaterThan(0);
  });
  it('ArrowDown déplace le highlight visible', async () => {
    render(<CommandLine />);
    await type('');
    // buffer vide — frappe 'c' pour ouvrir (cue, clear, capture…)
    await type('c');
    const popup = screen.getByTestId('completion-popup');
    expect(popup).toBeInTheDocument();
    await keydown('ArrowDown');
    const highlighted = popup.querySelector('[data-completion-highlight]');
    expect(highlighted).not.toBeNull();
  });
  it('Esc ferme le popup sans vider le buffer', async () => {
    render(<CommandLine />);
    await type('tr');
    await keydown('Escape');
    expect(screen.queryByTestId('completion-popup')).toBeNull();
    expect(input().value).toBe('tr');
    // second Esc vide
    await keydown('Escape');
    expect(input().value).toBe('');
  });
});

describe('CommandLine — exécution', () => {
  it('Enter exécute et vide le buffer', async () => {
    render(<CommandLine />);
    await type('trk 1 park');
    await keydown('Enter');
    expect(getInvokeCalls().filter((c) => c.cmd === 'park_object')).toHaveLength(1);
    expect(input().value).toBe('');
  });
  it('écho de succès affiché après exécution', async () => {
    render(<CommandLine />);
    await type('trk 1 park');
    await keydown('Enter');
    const echo = await screen.findByTestId('command-echo');
    expect(echo.textContent).toMatch(/parked/);
  });
  it('erreur — écho rouge, buffer conservé', async () => {
    render(<CommandLine />);
    await type('foo bar');
    await keydown('Enter');
    const echo = await screen.findByTestId('command-echo');
    expect(echo.textContent).toMatch(/unknown command/);
    expect(input().value).toBe('foo bar');
  });
  it('Esc dans l\'input ne fuit pas vers la surface', async () => {
    render(<CommandLine />);
    await type('trk 1');
    const leaked: string[] = [];
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented) leaked.push('esc'); });
    await keydown('Escape');
    expect(leaked).toHaveLength(0);
  });
});

describe('CommandLine — historique', () => {
  it('ArrowUp sans popup rappelle la dernière commande', async () => {
    render(<CommandLine />);
    useCommandStore.getState().pushHistory('trk 1 park');
    await keydown('ArrowUp');
    expect(input().value).toBe('trk 1 park');
  });
});
