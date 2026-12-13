/// <reference types="vitest/globals" />
/// <reference types="@testing-library/jest-dom" />

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { doSetTrackPosition } from '../liveActionsSpatial';
import { resetStore, getInvokeCalls, clearInvokeCalls, setInvokeResponse } from '../../store/__tests__/testHelpers';

/// Acte 20 — « Set origin here » (menu contextuel viewer) et
/// /stagespace/trackpos (OSC) convergent sur doSetTrackPosition. La pose
/// virtuelle origins est reconstruite live côté backend, mais le STORE
/// frontend ne se rafraîchissait pas : dans l'atelier (tab poses + canvas
/// visibles simultanément), la row restait stale jusqu'au remontage —
/// mesuré live : row « 4/5 tracks » alors que le backend en avait 6.

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  resetStore();
  clearInvokeCalls();
  setInvokeResponse('set_track_position', null);
  setInvokeResponse('pose_list', []);
});

describe('doSetTrackPosition — rafraîchissement de la pose origins', () => {
  it('déclenche un re-query pose_list après la mutation trackpos', async () => {
    doSetTrackPosition(3, 1, 2, 3);
    // laisser la chaîne de promesses se résoudre
    await new Promise((r) => setTimeout(r, 50));
    const calls = getInvokeCalls();
    expect(calls.some((c) => c.cmd === 'set_track_position')).toBe(true);
    expect(calls.some((c) => c.cmd === 'pose_list')).toBe(true);
  });

  it('le refresh pose_list arrive APRÈS set_track_position (ordre causal)', async () => {
    doSetTrackPosition(3, 1, 2, 3);
    await new Promise((r) => setTimeout(r, 50));
    const calls = getInvokeCalls();
    const setIdx = calls.findIndex((c) => c.cmd === 'set_track_position');
    const listIdx = calls.findIndex((c) => c.cmd === 'pose_list');
    expect(setIdx).toBeGreaterThanOrEqual(0);
    expect(listIdx).toBeGreaterThan(setIdx);
  });
});
