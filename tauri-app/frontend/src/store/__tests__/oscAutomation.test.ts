/// <reference types="vitest/globals" />
import { describe, expect, it, beforeEach } from 'vitest';
import { useScoreStore, OSC_LANE } from '../useScoreStore';
import { resetStore, clearInvokeCalls, getInvokeCalls } from './testHelpers';

// Sous-pistes d'automation OSC — cycle de vie (création/typage/cible/
// suppression) et intégration au système de courbes de lane : édition
// keyframes via setLaneCurve en préservant les métadonnées, undo
// granulaire des courbes, undo document des métadonnées.

describe('osc automation — cycle de vie des sous-pistes', () => {
  beforeEach(() => {
    resetStore();
    useScoreStore.getState().clearScore();
  });

  it('addOscAutomation crée une sous-piste typée, sans keyframes', () => {
    useScoreStore.getState().addOscAutomation('/light/dimmer', 'float');
    const lane = useScoreStore.getState().oscCurves?.['/light/dimmer'];
    expect(lane).toBeDefined();
    expect(lane?.valueType).toBe('float');
    expect(lane?.keyframes).toEqual([]);
    expect(lane?.target).toBeUndefined();
  });

  it('addOscAutomation avec cible explicite', () => {
    useScoreStore.getState().addOscAutomation('/video/speed', 'int', '192.168.1.50:8000');
    const lane = useScoreStore.getState().oscCurves?.['/video/speed'];
    expect(lane?.valueType).toBe('int');
    expect(lane?.target).toBe('192.168.1.50:8000');
  });

  it('addOscAutomation refuse les adresses invalides et ne duplique pas', () => {
    useScoreStore.getState().addOscAutomation('no-slash', 'float');
    expect(useScoreStore.getState().oscCurves?.['no-slash']).toBeUndefined();
    useScoreStore.getState().addOscAutomation('/a', 'int');
    useScoreStore.getState().addOscAutomation('/a', 'bool');
    expect(useScoreStore.getState().oscCurves?.['/a']?.valueType).toBe('int');
    expect(Object.keys(useScoreStore.getState().oscCurves ?? {})).toHaveLength(1);
  });

  it('setOscAutomationType / setOscAutomationTarget mutent les métadonnées', () => {
    useScoreStore.getState().addOscAutomation('/light/dimmer', 'float');
    useScoreStore.getState().setOscAutomationType('/light/dimmer', 'int');
    expect(useScoreStore.getState().oscCurves?.['/light/dimmer']?.valueType).toBe('int');
    useScoreStore.getState().setOscAutomationTarget('/light/dimmer', '10.0.0.2:9000');
    expect(useScoreStore.getState().oscCurves?.['/light/dimmer']?.target).toBe('10.0.0.2:9000');
    useScoreStore.getState().setOscAutomationTarget('/light/dimmer', undefined);
    expect(useScoreStore.getState().oscCurves?.['/light/dimmer']?.target).toBeUndefined();
  });

  it('removeOscAutomation supprime la sous-piste', () => {
    useScoreStore.getState().addOscAutomation('/light/dimmer', 'float');
    useScoreStore.getState().removeOscAutomation('/light/dimmer');
    expect(useScoreStore.getState().oscCurves?.['/light/dimmer']).toBeUndefined();
  });

  it('setLaneCurve sur la lane OSC écrit les keyframes en préservant les métadonnées', () => {
    useScoreStore.getState().addOscAutomation('/light/dimmer', 'int', 'host:1');
    useScoreStore.getState().setLaneCurve(OSC_LANE, '/light/dimmer', [
      { t: 0, v: 0 },
      { t: 2000, v: 100 },
    ]);
    const lane = useScoreStore.getState().oscCurves?.['/light/dimmer'];
    expect(lane?.keyframes).toHaveLength(2);
    expect(lane?.valueType).toBe('int');
    expect(lane?.target).toBe('host:1');
  });

  it('setLaneCurve(undefined) supprime la sous-piste entière — la courbe EST la sous-piste', () => {
    useScoreStore.getState().addOscAutomation('/light/dimmer', 'float');
    useScoreStore.getState().setLaneCurve(OSC_LANE, '/light/dimmer', [{ t: 0, v: 1 }]);
    useScoreStore.getState().setLaneCurve(OSC_LANE, '/light/dimmer', undefined);
    expect(useScoreStore.getState().oscCurves?.['/light/dimmer']).toBeUndefined();
  });

  it('curveUndo restaure les keyframes automation supprimées', () => {
    useScoreStore.getState().addOscAutomation('/light/dimmer', 'float');
    useScoreStore.getState().setLaneCurve(OSC_LANE, '/light/dimmer', [
      { t: 0, v: 0 },
      { t: 1000, v: 1 },
    ]);
    // Suppression — puis undo granulaire de la courbe.
    useScoreStore.getState().setLaneCurve(OSC_LANE, '/light/dimmer', undefined);
    expect(useScoreStore.getState().oscCurves?.['/light/dimmer']).toBeUndefined();
    useScoreStore.getState().curveUndo({ kind: 'lane', laneId: OSC_LANE, paramId: '/light/dimmer' });
    const lane = useScoreStore.getState().oscCurves?.['/light/dimmer'];
    expect(lane?.keyframes).toHaveLength(2);
  });

  it('setOscAutomationRange borne la plage d\'édition — défauts par type sinon', () => {
    useScoreStore.getState().addOscAutomation('/light/dimmer', 'float');
    expect(useScoreStore.getState().oscCurves?.['/light/dimmer']?.min).toBeUndefined();
    useScoreStore.getState().setOscAutomationRange('/light/dimmer', -60, 12);
    const lane = useScoreStore.getState().oscCurves?.['/light/dimmer'];
    expect(lane?.min).toBe(-60);
    expect(lane?.max).toBe(12);
    // La plage survit à l'édition de courbe (métadonnées préservées).
    useScoreStore.getState().setLaneCurve(OSC_LANE, '/light/dimmer', [{ t: 0, v: -30 }]);
    expect(useScoreStore.getState().oscCurves?.['/light/dimmer']?.min).toBe(-60);
  });

  it('wire score_timeline_load — value_type snake_case, keyframes, cible', async () => {
    // Verrou de la convention wire : les objets imbriqués passent en
    // snake_case (serde ignore les clés inconnues — un camelCase ici
    // retombait silencieusement au typage float, bug déterré en live).
    clearInvokeCalls();
    useScoreStore.getState().addOscAutomation('/test/int', 'int', '127.0.0.1:9999');
    useScoreStore.getState().setLaneCurve(OSC_LANE, '/test/int', [{ t: 0, v: 0 }, { t: 8000, v: 100 }]);
    useScoreStore.getState().addClip({ type: 'panic' }, 1000);
    await useScoreStore.getState().playScore();
    const load = getInvokeCalls().find((c) => c.cmd === 'score_timeline_load');
    expect(load).toBeDefined();
    const wire = (load?.args as { oscCurves?: Record<string, { value_type?: string; valueType?: string; target?: string; keyframes?: unknown[] }> })?.oscCurves?.['/test/int'];
    expect(wire).toBeDefined();
    expect(wire?.value_type).toBe('int');
    expect(wire?.valueType).toBeUndefined();
    expect(wire?.target).toBe('127.0.0.1:9999');
    expect(wire?.keyframes).toHaveLength(2);
    useScoreStore.getState().stopScore();
  });

  it('lane OSC mutée → automations silencieuses au wire', async () => {
    useScoreStore.getState().addOscAutomation('/test/ramp', 'float');
    useScoreStore.getState().setLaneCurve(OSC_LANE, '/test/ramp', [{ t: 0, v: 0 }, { t: 1000, v: 1 }]);
    useScoreStore.getState().addClip({ type: 'panic' }, 1000);
    useScoreStore.getState().toggleLaneMute(OSC_LANE);
    clearInvokeCalls();
    await useScoreStore.getState().playScore();
    const load = getInvokeCalls().find((c) => c.cmd === 'score_timeline_load');
    const wire = (load?.args as { oscCurves?: Record<string, unknown> })?.oscCurves;
    expect(Object.keys(wire ?? {})).toHaveLength(0);
    useScoreStore.getState().stopScore();
  });

  it('la création de sous-piste est couverte par le undo document', () => {
    useScoreStore.getState().addOscAutomation('/light/dimmer', 'float');
    expect(useScoreStore.getState().oscCurves?.['/light/dimmer']).toBeDefined();
    useScoreStore.getState().undoScore();
    expect(useScoreStore.getState().oscCurves?.['/light/dimmer']).toBeUndefined();
    useScoreStore.getState().redoScore();
    expect(useScoreStore.getState().oscCurves?.['/light/dimmer']).toBeDefined();
  });
});
