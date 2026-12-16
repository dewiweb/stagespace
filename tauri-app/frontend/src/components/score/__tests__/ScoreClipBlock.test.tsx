/// <reference types="vitest/globals" />
/// Verrou du langage visuel ponctuel/durée — un événement sans durée
/// ne doit JAMAIS rendre un bloc solide à bord droit franc (il se
/// lirait comme une fenêtre temporelle). Distinction introduite après
/// retour utilisateur : trait vertical coloré + corps transparent à
/// bord fin pour les instants, bloc plein réservé aux durées réelles.
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { ScoreClipBlock } from '../ScoreClipBlock';
import type { ScoreClipDoc } from '../../../store/useScoreStore';

const noop = () => {};
const ms2px = (ms: number) => ms / 10;

function clipOf(durationMs: number | undefined): ScoreClipDoc {
  return {
    id: 'c1',
    startMs: 1000,
    ...(durationMs !== undefined ? { durationMs } : {}),
    ref: { type: 'panic' },
  } as ScoreClipDoc;
}

function renderClip(durationMs: number | undefined) {
  const { container } = render(
    <ScoreClipBlock
      clip={clipOf(durationMs)}
      label="PANIC"
      orphan={false}
      selected={false}
      top={0}
      h={20}
      ms2px={ms2px}
      fades={null}
      onPointerDown={noop as never}
      onPointerMove={noop as never}
      onPointerUp={noop as never}
    />,
  );
  // Le corps du clip = le div cursor-grab.
  return container.querySelector('.cursor-grab') as HTMLElement;
}

describe('ScoreClipBlock — langage visuel ponctuel vs durée', () => {
  it('événement ponctuel (sans durationMs) → corps transparent, bord neutre, trait vertical de type découplé', () => {
    const el = renderClip(undefined);
    expect(el.className).toContain('bg-transparent');
    // Bord fin neutre — non sélectionné : gris clair.
    expect(el.className).toContain('border-gray-400/70');
    // Pas de fond plein de type — jamais l'illusion d'une fenêtre.
    expect(el.className).not.toContain('bg-stagespace-danger');
    // Le trait vertical franc existe dans un div découplé, teinté type.
    const ligne = el.querySelector('[class*="border-l-"]') as HTMLElement;
    expect(ligne).not.toBeNull();
    expect(ligne.className).toContain('border-l-[3px]');
    expect(ligne.className).toContain('border-stagespace-danger');
  });

  it('clip à durée → bloc solide de type, pas de trait de ponctuel', () => {
    const el = renderClip(5000);
    expect(el.className).toContain('bg-stagespace-danger/40');
    expect(el.className).not.toContain('bg-transparent');
    expect(el.querySelector('[class*="border-l-"]')).toBeNull();
  });
});
