/// <reference types="vitest/globals" />
/// MEN-07 (C17) — menu contextuel des pads Jeu. Le pad est l'entité live
/// par excellence : ses verbes doivent être découvrables au clic-droit.
/// Le menu est un composant pur (PadContextMenu) — PerformView ne fait
/// que l'instancier, même séparation que ConduiteView.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup, screen } from '@testing-library/react';
import { PadContextMenu } from '../perform/PadContextMenu';
import { SlotTile } from '../show/SlotTile';

const slot = { id: 'slot-1', name: 'Tempete', movementId: null, trackIds: [1, 2, 3] };

const handlers = () => ({
  onPlay: vi.fn(),
  onStop: vi.fn(),
  onInspect: vi.fn(),
  onToggleSetlist: vi.fn(),
  onDuplicate: vi.fn(),
  onClose: vi.fn(),
});

afterEach(cleanup);

describe('MEN-07 — menu contextuel pad Jeu (C17)', () => {
  it('pad arrêté : le verbe est Play, pas Stop — verbe dynamique honnête', () => {
    const h = handlers();
    render(<PadContextMenu x={10} y={10} slotName="Tempete" oscNum={3} isPlaying={false} inSetlist={false} {...h} />);
    expect(screen.queryByText('Play')).toBeTruthy();
    expect(screen.queryByText('Stop')).toBeNull();
  });

  it('pad live : le verbe est Stop', () => {
    const h = handlers();
    render(<PadContextMenu x={10} y={10} slotName="Tempete" oscNum={3} isPlaying inSetlist={false} {...h} />);
    expect(screen.queryByText('Stop')).toBeTruthy();
    expect(screen.queryByText('Play')).toBeNull();
    fireEvent.click(screen.getByText('Stop'));
    expect(h.onStop).toHaveBeenCalled();
  });

  it('setlist membership dynamique — Add hors setlist, Remove dedans', () => {
    const h = handlers();
    const { unmount } = render(<PadContextMenu x={10} y={10} slotName="A" oscNum={1} isPlaying={false} inSetlist={false} {...h} />);
    expect(screen.queryByText('Add to setlist')).toBeTruthy();
    expect(screen.queryByText('Remove from setlist')).toBeNull();
    unmount();
    render(<PadContextMenu x={10} y={10} slotName="A" oscNum={1} isPlaying={false} inSetlist {...h} />);
    expect(screen.queryByText('Remove from setlist')).toBeTruthy();
    expect(screen.queryByText('Add to setlist')).toBeNull();
  });

  it('les verbes sûrs sont présents, Delete absent — doctrine surface live', () => {
    const h = handlers();
    render(<PadContextMenu x={10} y={10} slotName="Tempete" oscNum={3} isPlaying={false} inSetlist={false} {...h} />);
    expect(screen.queryByText('Inspect')).toBeTruthy();
    expect(screen.queryByText('Duplicate')).toBeTruthy();
    // Doctrine PerformView : « suppression volontairement absente — tout
    // ce qui peut casser le show ». La destruction reste à l'Atelier.
    expect(screen.queryByText(/Delete/)).toBeNull();
  });

  it('chaque verbe appelle son handler — pas de cross-wiring', () => {
    const h = handlers();
    render(<PadContextMenu x={10} y={10} slotName="Tempete" oscNum={3} isPlaying={false} inSetlist {...h} />);
    fireEvent.click(screen.getByText('Inspect'));
    expect(h.onInspect).toHaveBeenCalledTimes(1);
    expect(h.onPlay).not.toHaveBeenCalled();
    expect(h.onDuplicate).not.toHaveBeenCalled();
  });

  it('le header nomme le pad ciblé — numéro OSC stable inclus', () => {
    const h = handlers();
    render(<PadContextMenu x={10} y={10} slotName="Tempete" oscNum={3} isPlaying={false} inSetlist={false} {...h} />);
    expect(screen.queryByText(/Tempete/)).toBeTruthy();
    expect(screen.queryByText(/#3/)).toBeTruthy();
  });

  it('SlotTile transmet le clic-droit à onContextMenu — sans tirer le pad', () => {
    const onContextMenu = vi.fn();
    const onPlay = vi.fn();
    const onStop = vi.fn();
    const { container } = render(
      <SlotTile slot={slot} oscNum={1} density="pad" isPlaying={false} onPlay={onPlay} onStop={onStop} onContextMenu={onContextMenu} />,
    );
    fireEvent.contextMenu(container.querySelector('[role="button"]')!);
    expect(onContextMenu).toHaveBeenCalledTimes(1);
    // Le clic-droit ne joue ni n'arrête — pas d'effet de bord parasite
    expect(onPlay).not.toHaveBeenCalled();
    expect(onStop).not.toHaveBeenCalled();
  });
});
