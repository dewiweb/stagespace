/// A-TRAJ — le métier de la bibliothèque : filtre recherche/catégorie,
/// couverture des tags, projection sparkline.
import { describe, it, expect } from 'vitest';
import { filterPresets } from '../panels/PresetBrowser';
import { SHAPE_PRESETS } from '../../utils/shapePresets';

describe('filterPresets — recherche dans la bibliothèque', () => {
  it('sans filtre, tout le catalogue', () => {
    expect(filterPresets(SHAPE_PRESETS, '', null).length).toBe(SHAPE_PRESETS.length);
  });

  it('recherche par nom', () => {
    const r = filterPresets(SHAPE_PRESETS, 'helix', null);
    expect(r.length).toBe(1);
    expect(r[0].id).toBe('helix');
  });

  it('recherche par qualité de mouvement (tag) — le métier, pas la structure', () => {
    const r = filterPresets(SHAPE_PRESETS, 'chasing', null);
    expect(r.length).toBeGreaterThanOrEqual(3);
    expect(r.every((p) => p.tags.includes('chasing'))).toBe(true);
  });

  it('recherche insensible à la casse sur la description', () => {
    const r = filterPresets(SHAPE_PRESETS, 'Lemniscate', null);
    expect(r.some((p) => p.id === 'figure8')).toBe(true);
  });

  it('filtre catégorie + recherche combinés', () => {
    const r = filterPresets(SHAPE_PRESETS, 'rotating', 'physics');
    expect(r.every((p) => p.category === 'physics')).toBe(true);
    expect(r.length).toBeGreaterThan(0);
  });

  it('catégorie seule', () => {
    const r = filterPresets(SHAPE_PRESETS, '', 'smalley');
    expect(r.length).toBe(8);
    expect(r.every((p) => p.category === 'smalley')).toBe(true);
  });
  it('recherche « draw » — le preset principal spline doit répondre (porte draw)', () => {
    // Étude UX roadtrip 2026-12 : « draw » est LE mot que tape l'utilisateur
    // qui veut dessiner. Les variantes avancées (trim/offset) passaient par
    // « drawn », mais le preset d'entrée — le simple — en était absent.
    const r = filterPresets(SHAPE_PRESETS, 'draw', null);
    expect(r.some((p) => p.id === 'spline-evaluate')).toBe(true);
  });

});

describe('couverture tags — chaque preset porte le métier', () => {
  it('tous les presets ont au moins 2 tags du vocabulaire contrôlé', () => {
    const VOCAB = new Set([
      'rotating', 'linear', 'vertical', 'swaying', 'organic', 'chaotic', 'calm',
      'energetic', 'symmetric', 'cascading', 'expanding', 'converging', 'bouncing',
      'chasing', 'rhythmic', 'geometric', 'clustered',
    ]);
    for (const p of SHAPE_PRESETS) {
      expect(p.tags.length, `${p.id} doit porter ≥2 tags`).toBeGreaterThanOrEqual(2);
      for (const t of p.tags) {
        expect(VOCAB.has(t), `${p.id} — tag hors vocabulaire : ${t}`).toBe(true);
      }
    }
  });
});
