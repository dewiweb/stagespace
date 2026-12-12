/// <reference types="vitest/globals" />
import { describe, expect, it } from 'vitest';
import { marqueeClipIds } from '../scoreMarquee';
import type { ScoreClipDoc } from '../../../store/useScoreStore';

/// Verrous UX-002 — la sélection au lasso (marquee) : géométrie pure
/// temps × lanes. Règles domaine DAW :
///  - clip span inclus si sa fenêtre [start, end] intersecte la fenêtre x
///  - clip instantané inclus si son startMs tombe DANS la fenêtre x
///  - il faut AUSSI un recouvrement de lane (le rectangle a deux dimensions)
///  - les clips cue/pose couvrant toutes les pistes (eff vide) sont
///    rendus sur TOUTES les lanes objets + le conductor
const clip = (id: string, type: string, startMs: number, extra: Record<string, unknown> = {}) =>
  ({
    id, startMs, ref: { type }, trackIds: [1],
    ...extra,
  }) as unknown as ScoreClipDoc;

const OBJ = ['obj-1', 'obj-2', 'obj-3'];

describe('marqueeClipIds — UX-002', () => {
  it('span intersectant la fenêtre x ET lane couverte → inclus', () => {
    const clips = [clip('a', 'slot', 1000, { durationMs: 2000 })];
    // fenêtre x [1500, 3000] ∩ span [1000, 3000] ≠ ∅, lane obj-1 couverte
    expect(marqueeClipIds(clips, [1500, 3000], new Set(['obj-1']), OBJ)).toEqual(['a']);
  });

  it('span hors fenêtre x → exclu même si lane couverte', () => {
    const clips = [clip('a', 'slot', 5000, { durationMs: 1000 })];
    expect(marqueeClipIds(clips, [1000, 2000], new Set(['obj-1']), OBJ)).toEqual([]);
  });

  it('span dans la fenêtre x mais lane NON couverte → exclu (2 dimensions)', () => {
    const clips = [clip('a', 'slot', 1000, { durationMs: 2000 })];
    // le clip vit sur obj-1, le rectangle ne couvre que obj-2
    expect(marqueeClipIds(clips, [1500, 3000], new Set(['obj-2']), OBJ)).toEqual([]);
  });

  it('clip instantané (positions) : startMs dans la fenêtre → inclus', () => {
    const clips = [clip('p', 'positions', 2000)];
    expect(marqueeClipIds(clips, [1000, 3000], new Set(['obj-1']), OBJ)).toEqual(['p']);
  });

  it('clip instantané hors fenêtre → exclu', () => {
    const clips = [clip('p', 'positions', 500)];
    expect(marqueeClipIds(clips, [1000, 3000], new Set(['obj-1']), OBJ)).toEqual([]);
  });

  it('cue couvrant toutes les pistes (trackIds vide) → visible sur toute lane objet', () => {
    const clips = [clip('c', 'cue', 2000, { trackIds: [] })];
    // obj-3 n'est pas dans les trackIds — elles sont vides = toutes
    expect(marqueeClipIds(clips, [1000, 3000], new Set(['obj-3']), OBJ)).toEqual(['c']);
  });

  it('cue aussi sélectionnable via la lane conductor', () => {
    const clips = [clip('c', 'cue', 2000, { trackIds: [] })];
    expect(marqueeClipIds(clips, [1000, 3000], new Set(['conductor']), OBJ)).toEqual(['c']);
  });

  it('clip modulation → lane modulation uniquement', () => {
    const clips = [clip('m', 'modGraph', 2000, { durationMs: 1000, trackIds: [] })];
    expect(marqueeClipIds(clips, [1000, 3000], new Set(['modulation']), OBJ)).toEqual(['m']);
    expect(marqueeClipIds(clips, [1000, 3000], new Set(['obj-1']), OBJ)).toEqual([]);
  });

  it('fenêtre x inversée (drag droite→gauche) normalisée', () => {
    const clips = [clip('a', 'slot', 1000, { durationMs: 2000 })];
    expect(marqueeClipIds(clips, [3000, 1500], new Set(['obj-1']), OBJ)).toEqual(['a']);
  });

  it('multi-clips : seuls les intersectants sont retournés', () => {
    const clips = [
      clip('a', 'slot', 1000, { durationMs: 2000 }),
      clip('b', 'slot', 5000, { durationMs: 1000 }),
      clip('c', 'positions', 2500),
    ];
    expect(marqueeClipIds(clips, [1500, 3000], new Set(['obj-1']), OBJ)).toEqual(['a', 'c']);
  });

  it('contact par les bords : fin exactement au début de la fenêtre → inclus (touch)', () => {
    const clips = [clip('a', 'slot', 1000, { durationMs: 1000 })]; // span [1000,2000]
    expect(marqueeClipIds(clips, [2000, 3000], new Set(['obj-1']), OBJ)).toEqual(['a']);
  });
});
