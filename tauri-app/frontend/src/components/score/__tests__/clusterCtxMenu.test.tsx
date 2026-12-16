/// <reference types="vitest/globals" />
/// Verrou du menu contextuel des clusters ×N — trou adjacent mesuré à
/// l'audit CRUD : un cluster de ponctuels n'avait AUCUN geste clic
/// droit propre — l'événement fuyait vers la rangée de lane et ouvrait
/// le menu « empty » (Add clip here…) alors que l'opérateur visait un
/// groupe de clips. Le cluster est un groupe : clic droit = sélection
/// des membres + menu clip, devenu collectif de fait (multi-aware).
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { ScoreTimeline, type ScoreMenuTarget } from '../ScoreTimeline';
import { useScoreStore } from '../../../store/useScoreStore';
import { resetStore } from '../../../store/__tests__/testHelpers';

const noop = () => {};

function renderTimeline(onContextMenu: (target: ScoreMenuTarget, x: number, y: number) => void) {
  return render(
    <ScoreTimeline
      grow={1} durationMs={60000} displayCursor={0} playing={false}
      laneH={40} rowH={20} ms2px={(ms) => ms / 100} px2ms={(px) => px * 100} pxPerSec={10}
      onZoomPx={noop} seekScore={noop} onSetLoop={noop as never} markers={[]} onMoveMarker={noop}
      snapMs={0} follow={false}
      lanes={[]} laneLayout={new Map() as never} laneModeOf={() => 'exclusive' as never} laneMutedOf={() => false}
      clips={useScoreStore.getState().clips as never}
      selGlobal={null} selected={null} onSelectLane={noop} onClearSelection={noop} onOpenPicker={noop as never}
      onToggleLaneMute={noop} onSetLaneMode={noop}
      clipOrphan={() => false} effFades={() => null as never} moveEndOf={() => undefined} clipLabel={(c) => c.id}
      onClipPointerDown={noop as never} onClipPointerMove={noop as never} onClipPointerUp={noop as never}
      onContextMenu={onContextMenu}
    />,
  );
}

describe('menu contextuel du cluster ×N — un groupe de clips, pas le vide', () => {
  beforeEach(() => {
    resetStore();
    // Trois ponctuels quasi confondus — le layout cascade deux rangées :
    // c1 rangée 0, c2 rangée 1, c3 n a plus de place et fusionne — un
    // cluster ×2 naît (la paire exacte dépend du layout, les assertions
    // restent agnostiques).
    useScoreStore.setState({
      clips: [
        { id: 'c1', ref: { type: 'stopAll' }, startMs: 1000 },
        { id: 'c2', ref: { type: 'panic' }, startMs: 1010 },
        { id: 'c3', ref: { type: 'stopAll' }, startMs: 1020 },
      ],
      durationMs: 60000,
      selClipIds: [],
    } as never);
  });

  it('le cluster se rend bien (×2 visible) — précondition du test', () => {
    const { container } = renderTimeline(noop);
    expect(container.textContent).toContain('×2');
  });

  it('clic droit sur le cluster : cible CLIP émise (pas empty/lane) — la fausse porte est fermée', () => {
    const spy = vi.fn();
    const { container } = renderTimeline(spy);
    const cluster = [...container.querySelectorAll('div')].find((d) => d.textContent === '×2');
    expect(cluster).toBeDefined();
    fireEvent.contextMenu(cluster!);
    expect(spy).toHaveBeenCalledTimes(1);
    const target = spy.mock.calls[0][0] as ScoreMenuTarget;
    expect(target.kind).toBe('clip');
    // La cible est un membre du cluster — le header du menu portera
    // son label, les verbes collectifs la sélection entière.
    expect(['c1', 'c2', 'c3']).toContain((target as { clipId: string }).clipId);
    // Le clip ciblé est membre de la sélection résultante — le menu
    // devient collectif (multi-aware, trou 2).
    expect(useScoreStore.getState().selClipIds).toContain((target as { clipId: string }).clipId);
  });

  it('clic droit sur le cluster : les membres entrent en multi-sélection — le menu devient collectif', () => {
    const spy = vi.fn();
    const { container } = renderTimeline(spy);
    const cluster = [...container.querySelectorAll('div')].find((d) => d.textContent === '×2');
    fireEvent.contextMenu(cluster!);
    const sel = useScoreStore.getState().selClipIds;
    // Les deux membres du cluster entrent en sélection — quelle que
    // soit la paire exacte choisie par le layout.
    expect(sel.length).toBe(2);
    expect(sel.every((id) => ['c1', 'c2', 'c3'].includes(id))).toBe(true);
  });

  it('clic droit sur un ponctuel isolé : pas de multi — le menu reste mono-clip', () => {
    // Un seul clip → pas de cluster, chip single.
    useScoreStore.setState({
      clips: [{ id: 'c1', ref: { type: 'stopAll' }, startMs: 1000 }],
    } as never);
    const spy = vi.fn();
    const { container } = renderTimeline(spy);
    const chip = [...container.querySelectorAll('div')].find((d) => d.textContent === 'c1' && d.className.includes('cursor-grab'));
    expect(chip).toBeDefined();
    fireEvent.contextMenu(chip!);
    expect(spy).toHaveBeenCalledTimes(1);
    expect((spy.mock.calls[0][0] as ScoreMenuTarget).kind).toBe('clip');
    expect(useScoreStore.getState().selClipIds).toEqual([]);
  });
});
