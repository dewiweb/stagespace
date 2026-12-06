/// End-modes des courbes — store + conversion namespace wire.
import { describe, it, expect, beforeEach } from 'vitest';
import { useScoreStore } from '../useScoreStore';

describe('curve end modes', () => {
  beforeEach(() => {
    useScoreStore.setState({ curveEndModes: {} });
  });

  it('setCurveEndMode — release pose l\'entrée, hold la retire (défaut)', () => {
    useScoreStore.getState().setCurveEndMode('globalfx', 'speed', 'release');
    expect(useScoreStore.getState().curveEndModes).toEqual({ 'globalfx:speed': 'release' });
    // Hold = défaut implicite — pas d'entrée persistante.
    useScoreStore.getState().setCurveEndMode('globalfx', 'speed', 'hold');
    expect(useScoreStore.getState().curveEndModes).toEqual({});
  });

  it('plusieurs lanes coexistent', () => {
    useScoreStore.getState().setCurveEndMode('modulation', '/score/energy', 'release');
    useScoreStore.getState().setCurveEndMode('obj-3', 'pos.x', 'release');
    const modes = useScoreStore.getState().curveEndModes ?? {};
    expect(modes['modulation:/score/energy']).toBe('release');
    expect(modes['obj-3:pos.x']).toBe('release');
  });
});
