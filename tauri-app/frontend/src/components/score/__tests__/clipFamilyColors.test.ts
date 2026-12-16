/// Ratchet anti-dérive de la charte couleurs du score (H4-light —
/// le lint eslint n'existant pas, ce test est l'enforcement) :
///
///   1. chaque type de CLIP_COLORS porte le TOKEN de sa famille
///      déclarée dans CLIP_TYPE_FAMILY — bg et border, jamais une
///      palette brute ni un token d'une autre famille
///   2. les trois maps restent synchronisées clé-à-clé
///   3. le contrat de format « bg-* border-* text-* » tient (les
///      rendus splittent sur l'espace — cf. ScoreClipBlock)
///   4. CLIP_HOVER utilise le token de la famille, opacité uniforme
///
/// Si ce test rougit, c'est qu'une couleur a été éditée hors de la
/// charte — ou que la charte change, auquel cas on édite le mapping
/// ICI en même temps que les tokens, jamais l'un sans l'autre.
import { describe, it, expect } from 'vitest';
import { CLIP_COLORS, CLIP_HOVER, CLIP_TYPE_FAMILY, FAMILY_CHIP } from '../scoreUtils';
import type { ClipFamily } from '../../../utils/uiColors';

/// Famille → token tailwind qui la porte (mirroring tailwind.config.js
/// — la seconde source de vérité de ce test, éditée avec lui).
const FAMILY_TOKEN: Record<ClipFamily, string> = {
  conduite: 'conduite',
  danger: 'danger',
  placement: 'target',
  objectControl: 'objectControl',
  graphs: 'modulation',
  system: 'osc',
  slot: 'slot',
};

describe('clip family colors — charte tokenisée', () => {
  it('chaque type colore bg+border avec le token de SA famille', () => {
    for (const [type, family] of Object.entries(CLIP_TYPE_FAMILY)) {
      const token = FAMILY_TOKEN[family];
      const parts = (CLIP_COLORS[type] ?? '').split(' ');
      expect(parts[0], `${type}.bg`).toMatch(new RegExp(`^bg-stagespace-${token}/\\d+$`));
      expect(parts[1], `${type}.border`).toBe(`border-stagespace-${token}`);
    }
  });

  it('aucune classe palette brute ne survit dans les maps', () => {
    const raw = /(amber|red|blue|green|purple|cyan|teal|orange|violet|indigo|sky|emerald|rose|pink|fuchsia|lime|yellow)-\d/;
    for (const [type, cls] of Object.entries(CLIP_COLORS)) {
      expect(cls, `CLIP_COLORS.${type}`).not.toMatch(raw);
    }
    for (const [type, cls] of Object.entries(CLIP_HOVER)) {
      expect(cls, `CLIP_HOVER.${type}`).not.toMatch(raw);
    }
  });

  it('CLIP_COLORS, CLIP_HOVER et CLIP_TYPE_FAMILY couvrent exactement les mêmes types', () => {
    const a = Object.keys(CLIP_COLORS).sort();
    const b = Object.keys(CLIP_HOVER).sort();
    const c = Object.keys(CLIP_TYPE_FAMILY).sort();
    expect(a).toEqual(c);
    expect(b).toEqual(c);
  });

  it('contrat de format : bg border text en trois premiers tokens', () => {
    for (const [type, cls] of Object.entries(CLIP_COLORS)) {
      const parts = cls.split(' ');
      expect(parts.length, `${type} — au moins 3 classes`).toBeGreaterThanOrEqual(3);
      expect(parts[0], `${type}[0]`).toMatch(/^bg-/);
      expect(parts[1], `${type}[1]`).toMatch(/^border-/);
      expect(parts[2], `${type}[2]`).toMatch(/^text-/);
    }
  });

  it('CLIP_HOVER porte le token de la famille en opacité uniforme /40', () => {
    for (const [type, family] of Object.entries(CLIP_TYPE_FAMILY)) {
      const token = FAMILY_TOKEN[family];
      expect(CLIP_HOVER[type], type).toBe(`hover:bg-stagespace-${token}/40`);
    }
  });

  it('chaque famille est représentée par au moins un type', () => {
    const used = new Set(Object.values(CLIP_TYPE_FAMILY));
    for (const fam of Object.keys(FAMILY_TOKEN)) {
      expect(used.has(fam as ClipFamily), `famille ${fam} orpheline`).toBe(true);
    }
  });

  it('FAMILY_CHIP couvre chaque famille avec son propre token', () => {
    for (const [fam, token] of Object.entries(FAMILY_TOKEN)) {
      const chip = FAMILY_CHIP[fam as ClipFamily];
      expect(chip, fam).toBeDefined();
      expect(chip, `${fam}.bg`).toContain(`bg-stagespace-${token}/`);
      expect(chip, `${fam}.border`).toContain(`border-stagespace-${token}`);
    }
  });
});
