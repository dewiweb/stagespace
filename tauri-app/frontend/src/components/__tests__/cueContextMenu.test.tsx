/// <reference types="vitest/globals" />
/// MEN-07 (C18) — menu contextuel des cue rows en surface Conduite.
/// La station de conduite est la surface live par excellence : chaque
/// verbe du modèle console doit être découvrable au clic-droit, et les
/// verbes destructeurs passent par confirmation (doctrine CuelistPanel).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, screen } from '@testing-library/react';
import { ConduiteView } from '../conduite/ConduiteView';
import type { ConduiteViewState, ConduiteHandlers } from '../conduite/types';

const cues: ConduiteViewState['cues'] = [
  { id: 'c1', label: '1 Pre-show', meta: '', fade: 8, current: true, next: false },
  { id: 'c2', label: '2 Houselights', meta: '', fade: 5, current: false, next: true },
  { id: 'c3', label: '3 Ouverture', meta: '', fade: 10, current: false, next: false },
];

const st: ConduiteViewState = {
  cues,
  pending: null,
  isRecalling: false,
  playingCount: 0,
  playingNames: [],
  orphanCount: 0,
  tcChaseEnabled: false,
  tcActive: false,
  tcStr: '',
  showLog: [],
  armed: true,
  parked: [],
  consoleAge: null,
  nextSetlistName: null,
  soloRestoreCount: 0,
  armedCueId: null,
  audition: null,
};

const handlers = (): ConduiteHandlers => ({
  onGo: vi.fn(),
  onPanic: vi.fn(),
  onArmToggle: vi.fn(),
  onRecallCue: vi.fn(),
  onArmCue: vi.fn(),
  onTcChaseToggle: vi.fn(),
  onGoSetlist: vi.fn(),
  onUnpark: vi.fn(),
  onUnsolo: vi.fn(),
  onSetCueFade: vi.fn(),
  onMoveCue: vi.fn(),
  onDuplicateCue: vi.fn(),
  onDeleteCue: vi.fn(),
});

beforeEach(() => {});
afterEach(cleanup);

describe('MEN-07 — menu contextuel cue en Conduite (C18)', () => {
  it('clic-droit sur une cue row ouvre un menu avec les verbes console', () => {
    const h = handlers();
    render(<ConduiteView st={st} {...h} />);
    const row = document.querySelector('[data-cue-row="c2"]')!;
    fireEvent.contextMenu(row);
    // Verbes du modèle console — découverte, pas seulement gestes cachés
    expect(screen.queryByText('Arm')).toBeTruthy();
    expect(screen.queryByText('Recall now')).toBeTruthy();
    expect(screen.queryByText('Duplicate')).toBeTruthy();
    expect(screen.queryByText(/Delete/)).toBeTruthy();
  });

  it('Arm arme la cue ciblée — pas la courante ni la suivante', () => {
    const h = handlers();
    render(<ConduiteView st={st} {...h} />);
    fireEvent.contextMenu(document.querySelector('[data-cue-row="c3"]')!);
    fireEvent.click(screen.getByText('Arm'));
    expect(h.onArmCue).toHaveBeenCalledWith('c3');
    // Le menu se referme après l'action
    expect(screen.queryByText('Recall now')).toBeNull();
  });

  it('Disarm remplace Arm sur la cue déjà armée — verbe dynamique honnête', () => {
    const h = handlers();
    render(<ConduiteView st={{ ...st, armedCueId: 'c2' }} {...h} />);
    fireEvent.contextMenu(document.querySelector('[data-cue-row="c2"]')!);
    expect(screen.queryByText('Arm')).toBeNull();
    fireEvent.click(screen.getByText('Disarm'));
    expect(h.onArmCue).toHaveBeenCalledWith(null);
  });

  it('Recall now rappelle la cue ciblée — même effet que le double-clic', () => {
    const h = handlers();
    render(<ConduiteView st={st} {...h} />);
    fireEvent.contextMenu(document.querySelector('[data-cue-row="c1"]')!);
    fireEvent.click(screen.getByText('Recall now'));
    expect(h.onRecallCue).toHaveBeenCalledWith('c1');
  });

  it('Duplicate duplique la cue ciblée', () => {
    const h = handlers();
    render(<ConduiteView st={st} {...h} />);
    fireEvent.contextMenu(document.querySelector('[data-cue-row="c2"]')!);
    fireEvent.click(screen.getByText('Duplicate'));
    expect(h.onDuplicateCue).toHaveBeenCalledWith('c2');
  });

  it('Delete demande confirmation avant de détruire — jamais direct', () => {
    const h = handlers();
    render(<ConduiteView st={st} {...h} />);
    fireEvent.contextMenu(document.querySelector('[data-cue-row="c2"]')!);
    fireEvent.click(screen.getByText(/Delete/));
    // Pas d'appel direct — une confirmation s'affiche d'abord
    expect(h.onDeleteCue).not.toHaveBeenCalled();
    // La confirmation s'affiche (doctrine périmètre clair) — la row
    // porte aussi le label : on vise la formulation propre à la modale.
    expect(screen.queryByText(/the cue cannot be recovered/)).toBeTruthy();
    // …et confirmer exécute la destruction sur la cible exacte
    fireEvent.click(screen.getByText('Delete', { selector: 'button' }));
    expect(h.onDeleteCue).toHaveBeenCalledWith('c2');
  });

  it('le clic-droit n\'arme PAS la cue — pas d\'effet de bord parasite', () => {
    const h = handlers();
    render(<ConduiteView st={st} {...h} />);
    fireEvent.contextMenu(document.querySelector('[data-cue-row="c3"]')!);
    expect(h.onArmCue).not.toHaveBeenCalled();
    expect(h.onRecallCue).not.toHaveBeenCalled();
  });
});
