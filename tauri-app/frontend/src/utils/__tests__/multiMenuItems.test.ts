/// Menu contextuel multi-sélection — le marquee (shift-drag viewer 3D)
/// remplit manipSelection, mais le clic-droit ignorait la sélection et
/// ouvrait le menu mono-objet. Verrous du menu groupé :
///   capture pose auto-nommée (renommable ensuite), origins batch,
///   park/unpark groupé, release groupé — conversion obj→track_id
///   obligatoire (doctrine namespace).
import { describe, it, expect, beforeEach } from 'vitest';
import { resetStore, useGraphStore, getInvokeCalls } from '../../store/__tests__/testHelpers';
import { buildMultiMenuItems } from '../multiMenuItems';
import { usePoseStore } from '../../store/usePoseStore';

function labels(items: ReturnType<typeof buildMultiMenuItems>) {
  return items.filter((i) => 'label' in i).map((i) => ('label' in i ? i.label : ''));
}

function item(items: ReturnType<typeof buildMultiMenuItems>, prefix: string) {
  return items.find((i) => 'label' in i && i.label?.startsWith(prefix));
}

beforeEach(() => {
  resetStore();
  usePoseStore.setState({ poses: [] });
  useGraphStore.setState({
    manualOscIds: [1, 2, 3, 4, 5],
    objectStates: { 0: 'track', 1: 'track', 2: 'track' },
    emittedPositions: { 0: [1, 2, 3], 1: [4, 5, 6], 2: [7, 8, 9] },
  } as never);
});

describe('multi-selection context menu — structure', () => {
  it('propose capture pose, origins, park et release pour N membres', () => {
    const items = buildMultiMenuItems([0, 1, 2]);
    const ls = labels(items);
    expect(ls.some((l) => l?.includes('Capture pose'))).toBe(true);
    expect(ls.some((l) => l?.includes('origin'))).toBe(true);
    expect(ls.some((l) => l?.includes('Park'))).toBe(true);
    expect(ls.some((l) => l?.includes('Release'))).toBe(true);
    // les compteurs rendent la portée visible avant le clic
    expect(ls.filter((l) => l?.includes('3')).length).toBeGreaterThanOrEqual(3);
  });

  it('aucun verbe mono-objet (Copy/Paste position, Attention) ne fuite dans le menu groupé', () => {
    const ls = labels(buildMultiMenuItems([0, 1, 2]));
    expect(ls.some((l) => l?.includes('Attention'))).toBe(false);
    expect(ls.some((l) => l?.startsWith('Copy position'))).toBe(false);
    expect(ls.some((l) => l?.startsWith('Paste position'))).toBe(false);
  });
});

describe('Capture pose — auto-nommée, partielle, renommable ensuite', () => {
  it('capture sous le premier nom capture-N libre avec les track_ids convertis', async () => {
    const items = buildMultiMenuItems([0, 1, 2]);
    const cap = item(items, 'Capture pose');
    expect(cap && 'onClick' in cap).toBe(true);
    if (!cap || !('onClick' in cap)) return;
    cap.onClick();
    await new Promise((r) => setTimeout(r, 0));
    const calls = getInvokeCalls().filter((c) => c.cmd === 'pose_capture');
    expect(calls.length).toBe(1);
    expect(calls[0].args?.name).toBe('capture-1');
    // obj 0,1,2 → track_ids 1,2,3 (manualOscIds) — JAMAIS obj_index brut
    expect(calls[0].args?.trackIds).toEqual([1, 2, 3]);
  });

  it('saute les noms capture-N déjà pris', async () => {
    usePoseStore.setState({
      poses: [
        { name: 'capture-1', positions: {}, created_at: 0 },
        { name: 'capture-2', positions: {}, created_at: 0 },
      ] as never,
    });
    const cap = item(buildMultiMenuItems([0, 1]), 'Capture pose');
    if (!cap || !('onClick' in cap)) throw new Error('missing capture item');
    cap.onClick();
    await new Promise((r) => setTimeout(r, 0));
    const calls = getInvokeCalls().filter((c) => c.cmd === 'pose_capture');
    expect(calls[0].args?.name).toBe('capture-3');
  });
});

describe('Set origins here — batch trackpos', () => {
  it('émet un set_track_position par membre avec sa position live convertie en track_id', () => {
    const origins = item(buildMultiMenuItems([0, 1, 2]), 'Set origins');
    if (!origins || !('onClick' in origins)) throw new Error('missing origins item');
    origins.onClick();
    const calls = getInvokeCalls().filter((c) => c.cmd === 'set_track_position');
    expect(calls.length).toBe(3);
    expect(calls[0].args).toEqual({ track: 1, position: [1, 2, 3] });
    expect(calls[1].args).toEqual({ track: 2, position: [4, 5, 6] });
    expect(calls[2].args).toEqual({ track: 3, position: [7, 8, 9] });
  });

  it('skippe les membres sans position émise — les autres sont appliqués', () => {
    useGraphStore.setState({ emittedPositions: { 0: [1, 2, 3] } } as never);
    const origins = item(buildMultiMenuItems([0, 1, 2]), 'Set origins');
    if (!origins || !('onClick' in origins)) throw new Error('missing');
    origins.onClick();
    const calls = getInvokeCalls().filter((c) => c.cmd === 'set_track_position');
    expect(calls.length).toBe(1);
    expect(calls[0].args?.track).toBe(1);
  });

  it('disabled avec titre explicite quand AUCUN membre n a de position', () => {
    useGraphStore.setState({ emittedPositions: {} } as never);
    const origins = item(buildMultiMenuItems([0, 1, 2]), 'Set origins');
    expect(origins && 'disabled' in origins && origins.disabled).toBe(true);
    expect(origins && 'title' in origins && origins.title).toBeTruthy();
  });
});

describe('Park / Release groupés', () => {
  it('Park envoie park_object pour chaque membre non parké', () => {
    useGraphStore.setState({ objectStates: { 0: 'park', 1: 'track', 2: 'track' } } as never);
    const park = item(buildMultiMenuItems([0, 1, 2]), 'Park');
    if (!park || !('onClick' in park)) throw new Error('missing');
    park.onClick();
    const calls = getInvokeCalls().filter((c) => c.cmd === 'park_object');
    expect(calls.map((c) => c.args?.obj).sort()).toEqual([1, 2]);
  });

  it('tous parkés → le verbe inverse Unpark apparait', () => {
    useGraphStore.setState({ objectStates: { 0: 'park', 1: 'park', 2: 'park' } } as never);
    const ls = labels(buildMultiMenuItems([0, 1, 2]));
    expect(ls.some((l) => l?.startsWith('Unpark'))).toBe(true);
  });

  it('Release libère les positions manuelles des membres overridden', () => {
    useGraphStore.setState({ objectStates: { 0: 'manual', 1: 'track', 2: 'hold' } } as never);
    const rel = item(buildMultiMenuItems([0, 1, 2]), 'Release');
    if (!rel || !('onClick' in rel)) throw new Error('missing');
    rel.onClick();
    const calls = getInvokeCalls().filter((c) => c.cmd === 'clear_manual_position');
    expect(calls.map((c) => c.args?.objectIndex).sort()).toEqual([0, 2]);
  });

  it('Release disabled quand aucun membre n est overridden', () => {
    const rel = item(buildMultiMenuItems([0, 1, 2]), 'Release');
    expect(rel && 'disabled' in rel && rel.disabled).toBe(true);
  });
});

describe('menuScopeFor — arbitrage clic-droit', () => {
  it('membre d une sélection ≥ 2 → multi ; sinon single', async () => {
    const { menuScopeFor } = await import('../multiMenuItems');
    const sel = new Set([1, 2, 3]);
    expect(menuScopeFor(2, sel)).toBe('multi');
    expect(menuScopeFor(4, sel)).toBe('single');
    expect(menuScopeFor(2, new Set([2]))).toBe('single');
    expect(menuScopeFor(2, new Set())).toBe('single');
  });
});
