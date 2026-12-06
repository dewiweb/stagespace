/// <reference types="vitest/globals" />

// B1.6 — état fading des pads : le fondu doit être visible pendant la
// transition, pas un état binaire playing/stopped. Le cas critique est
// le fade-OUT : movementId est clearé immédiatement (re-play possible)
// alors que le son bouge encore — sans slotFades le pad ment.

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { useGraphStore, resetStore, makeSlot } from './testHelpers';

beforeEach(() => {
  resetStore();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('slotFades — état de transition des pads', () => {
  it('playSlot pose un fade-in qui expire après la durée', async () => {
    const slot = makeSlot({ id: 'slot-1', trackIds: [1], fadeIn: 2 });
    useGraphStore.setState({ moveSlots: [slot], manualOscIds: [1] } as any);

    await useGraphStore.getState().playSlot('slot-1');

    const fade = useGraphStore.getState().slotFades['slot-1'];
    expect(fade, 'un fade-in doit être visible au lancement').toBeTruthy();
    expect(fade.dir).toBe('in');
    expect(fade.until).toBeGreaterThan(Date.now());

    // Expiré → l'entrée disparaît (re-render réactif).
    vi.advanceTimersByTime(2200);
    expect(useGraphStore.getState().slotFades['slot-1']).toBeUndefined();
  });

  it('stopSlotWithFade pose un fade-out malgré le movementId clearé', async () => {
    const slot = makeSlot({ id: 'slot-1', trackIds: [1], movementId: 'mv-1', fadeIn: 0 });
    useGraphStore.setState({ moveSlots: [slot], manualOscIds: [1] } as any);

    await useGraphStore.getState().stopSlotWithFade('slot-1', 3);

    const s = useGraphStore.getState();
    expect(s.moveSlots[0].movementId, 'movementId clearé immédiatement').toBeNull();
    const fade = s.slotFades['slot-1'];
    expect(fade, 'le pad doit montrer le fade-out en cours').toBeTruthy();
    expect(fade.dir).toBe('out');

    vi.advanceTimersByTime(3200);
    expect(useGraphStore.getState().slotFades['slot-1']).toBeUndefined();
  });

  it('re-play pendant un fade-out supersede en fade-in', async () => {
    const slot = makeSlot({ id: 'slot-1', trackIds: [1], movementId: 'mv-1', fadeIn: 1, fadeOut: 5 });
    useGraphStore.setState({ moveSlots: [slot], manualOscIds: [1] } as any);

    await useGraphStore.getState().stopSlotWithFade('slot-1', 5);
    expect(useGraphStore.getState().slotFades['slot-1']?.dir).toBe('out');

    // Re-play immédiat — le nouveau fade-in remplace le fade-out,
    // et le timer du fade-out ne doit PAS purger l'entrée au mauvais moment.
    await useGraphStore.getState().playSlot('slot-1');
    expect(useGraphStore.getState().slotFades['slot-1']?.dir).toBe('in');

    // Après la fin du fade-in (1s), l'entrée purge — même si le vieux
    // timer du fade-out aurait encore couru.
    vi.advanceTimersByTime(1200);
    expect(useGraphStore.getState().slotFades['slot-1']).toBeUndefined();
  });

  it('stop net (sans fade) ne laisse aucun résidu fading', async () => {
    const slot = makeSlot({ id: 'slot-1', trackIds: [1], movementId: 'mv-1', fadeIn: 2 });
    useGraphStore.setState({ moveSlots: [slot], manualOscIds: [1], slotFades: { 'slot-1': { dir: 'in', until: Date.now() + 1500 } } } as any);

    await useGraphStore.getState().stopSlot('slot-1');
    expect(useGraphStore.getState().slotFades['slot-1']).toBeUndefined();
  });
});
