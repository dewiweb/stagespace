import { describe, it, expect } from 'vitest';
import { translateDelta, rotateDelta, scaleRatio, MacroSnapshot } from '../gizmoMapping';

const base: MacroSnapshot = {
  shiftX: 1, shiftY: 2, shiftZ: 0.5,
  yaw: 10, pitch: 20, roll: 5, scale: 1.2,
};

describe('gizmoMapping — translateDelta', () => {
  it('delta nul = valeurs inchangées', () => {
    expect(translateDelta(base, 0, 0, 0)).toEqual({ shiftX: 1, shiftY: 2, shiftZ: 0.5 });
  });

  it('mapping coords three→backend : x commun, three.z→shiftY (depth), three.y→shiftZ (up)', () => {
    const r = translateDelta(base, 1, 2, 3);
    expect(r.shiftX).toBeCloseTo(2);   // 1 + dx(1)
    expect(r.shiftY).toBeCloseTo(5);   // 2 + dz(3) — depth
    expect(r.shiftZ).toBeCloseTo(2.5); // 0.5 + dy(2) — up
  });

  it('deltas négatifs', () => {
    const r = translateDelta(base, -1, -0.5, -2);
    expect(r.shiftX).toBeCloseTo(0);
    expect(r.shiftY).toBeCloseTo(0);
    expect(r.shiftZ).toBeCloseTo(0);
  });
});

describe('gizmoMapping — rotateDelta', () => {
  it('euler.y → yaw en degrés', () => {
    const r = rotateDelta(base, 0, Math.PI / 2, 0); // 90°
    expect(r.yaw).toBeCloseTo(100); // 10 + 90
    expect(r.pitch).toBeCloseTo(20);
    expect(r.roll).toBeCloseTo(5);
  });

  it('euler.x → pitch, euler.z → roll', () => {
    const r = rotateDelta(base, Math.PI / 4, 0, -Math.PI / 4); // ±45°
    expect(r.pitch).toBeCloseTo(65); // 20 + 45
    expect(r.roll).toBeCloseTo(-40); // 5 - 45
    expect(r.yaw).toBeCloseTo(10);
  });

  it('clamp à ±180', () => {
    const r = rotateDelta(base, 0, Math.PI, 0); // +180 sur yaw 10
    expect(r.yaw).toBe(180);
  });
});

describe('gizmoMapping — scaleRatio', () => {
  it('ratio 1 = inchangé, ratio 2 = double', () => {
    expect(scaleRatio(base, 1)).toBeCloseTo(1.2);
    expect(scaleRatio(base, 2)).toBeCloseTo(2.4);
  });

  it('clampé à [0.1, 5]', () => {
    expect(scaleRatio(base, 100)).toBe(5);
    expect(scaleRatio(base, 0.001)).toBe(0.1);
  });
});
