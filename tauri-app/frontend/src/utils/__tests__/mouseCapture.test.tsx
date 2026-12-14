/// <reference types="vitest/globals" />
import { describe, expect, it, beforeEach } from 'vitest';
import { doRehearsal, doSlot, doToggleSelectedSlot } from '../liveActions';
import { doSlotById, doSlotStopById } from '../liveActionsSlots';
import { rehearsalState } from '../liveActionsShared';
import { useScoreStore } from '../../store/useScoreStore';
import { useCuelistStore } from '../../store/useCuelistStore';
import { useGraphStore, clearInvokeCalls, resetStore } from '../../store/__tests__/testHelpers';

// Capture souris — le busking aux pads/transport/Space emprunte la même
// couche action que l'OSC : doSlotById/doSlotStopById portent rec(), les
// gardes et le log. Verrous du trou historique où seul `/stagespace/slot
// <n>` écrivait dans la prise (la souris était sourde au recorder).
const slot = (id: string, oscIndex = 1) =>
  ({
    id, name: id, oscIndex, templateId: 'circle',
    graphJson: null, signalGraph: null, trackIds: [1],
    movementId: null, isPreview: false, fadeOut: 1,
  }) as never;

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('mouse capture — les gestes souris écrivent dans la prise', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    rehearsalState.recording = false;
    rehearsalState.entries = [];
    rehearsalState.anchorMs = null;
    useScoreStore.getState().clearScore();
    useGraphStore.setState({ moveSlots: [slot('s1', 1), slot('s2', 2)], manualOscIds: [1, 2] } as never);
  });

  it('doSlotById pendant l\'enregistrement écrit une entrée doSlot typée', () => {
    doRehearsal('record');
    doSlotById('s1', 'pad');
    const entries = rehearsalState.entries;
    expect(entries).toHaveLength(1);
    expect(entries[0].name).toBe('doSlot');
    expect(entries[0].ref?.slotId).toBe('s1');
  });

  it('doSlotStopById appaire le stop — le clip matérialisé est borné', async () => {
    doRehearsal('record');
    doSlotById('s1', 'pad');
    await settle(20);
    doSlotStopById('s1', 'pad');
    doRehearsal('stop');
    await settle(50);
    const clips = useScoreStore.getState().clips;
    expect(clips).toHaveLength(1);
    expect(clips[0].ref).toEqual({ type: 'slot', slotId: 's1' });
    // Apparié → durée = gap réel play/stop, pas la fermeture de fin de prise.
    expect(clips[0].durationMs).toBeGreaterThanOrEqual(15);
  });

  it('doSlot (chemin OSC) n\'écrit qu\'UNE entrée après délégation — pas de double capture', () => {
    doRehearsal('record');
    doSlot(1);
    const names = rehearsalState.entries.filter((e) => e.name === 'doSlot');
    expect(names).toHaveLength(1);
  });

  it('doToggleSelectedSlot (Space/menu) écrit play puis stop', () => {
    useGraphStore.setState({ editingSlotId: 's1' } as never);
    doRehearsal('record');
    doToggleSelectedSlot('keyboard');
    expect(rehearsalState.entries.map((e) => e.name)).toEqual(['doSlot']);
    // Le slot tourne maintenant → le toggle inverse écrit le stop.
    useGraphStore.setState((s) => ({
      moveSlots: s.moveSlots.map((sl) => sl.id === 's1' ? { ...sl, movementId: 'mv-1' } : sl),
    }) as never);
    doToggleSelectedSlot('keyboard');
    expect(rehearsalState.entries.map((e) => e.name)).toEqual(['doSlot', 'doSlotStop']);
  });

  it('hors enregistrement, rien n\'est capté (le gate rec est intact)', () => {
    doSlotById('s1', 'pad');
    doSlotStopById('s1', 'pad');
    expect(rehearsalState.entries).toHaveLength(0);
  });

  it('slot inconnu — pas d\'entrée, pas de crash', () => {
    doRehearsal('record');
    doSlotById('nope', 'pad');
    expect(rehearsalState.entries).toHaveLength(0);
  });

  it('pendant un recall, le tir pad est rejeté — même garde que l\'OSC', () => {
    useCuelistStore.setState({ isRecalling: true } as never);
    doRehearsal('record');
    doSlotById('s1', 'pad');
    expect(rehearsalState.entries).toHaveLength(0);
    useCuelistStore.setState({ isRecalling: false } as never);
  });

  it('verrou structurel — les surfaces ne contournent plus la couche action', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    for (const rel of [
      '../../components/PerformView.tsx',
      '../../components/panels/MovesTable.tsx',
      '../../components/Inspector.tsx',
    ]) {
      const src = readFileSync(resolve(__dirname, rel), 'utf8');
      // Les gestes opérateur passent par doSlotById/doSlotStopById —
      // jamais par le store nu (non instrumenté, sans gardes).
      expect(src, `${rel} appelle encore playSlot directement`).not.toMatch(/(?<![\w.])playSlot\(/);
      expect(src, `${rel} appelle encore stopSlotWithFade directement`).not.toMatch(/(?<![\w.])stopSlotWithFade\(/);
    }
  });
});
