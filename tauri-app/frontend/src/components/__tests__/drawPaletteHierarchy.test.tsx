/// <reference types="vitest/globals" />
/// <reference types="@testing-library/jest-dom" />

/// Régression UX-019 (P2) — dans la palette du viewer 3D, les outils du
/// mode draw (freehand/place/edit/primitives) étaient visuellement
/// indiscernables des sélecteurs de MODE du viewer (Select/Assign/Draw) :
/// mêmes boutons carrés w-7 h-7, même remplissage accent pour l'état
/// actif, empilés dans la même colonne. Le mode (structurel — ce que le
/// viewer ENTIER fait) et l'outil (subordonné — verbe dans le studio)
/// doivent porter deux langages visuels distincts : mode actif = plein,
/// outil actif = outline ; les outils vivent dans une boîte en retrait.

import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { ViewerToolPalette } from '../viewer3d/ViewerToolPalette';
import { useGraphStore } from '../../store/useGraphStore';
import { resetStore } from '../../store/__tests__/testHelpers';

beforeEach(() => {
  resetStore();
});

const enterDraw = () => {
  act(() => {
    useGraphStore.getState().setDrawMode(true);
  });
};

describe('UX-019 — hiérarchie visuelle modes / outils draw', () => {
  it('le mode actif est PLEIN accent, l\'outil actif ne l\'est pas — deux langages distincts', () => {
    render(<ViewerToolPalette />);
    enterDraw();
    const draw = screen.getByTitle(/spline studio|make it drawable/i).closest('button')!;
    const freehand = screen.getByTitle(/freehand stroke/i).closest('button')!;
    // Le mode garde le remplissage accent (niveau structurel)
    expect(draw.className).toContain('bg-stagespace-accent');
    expect(draw.className).toContain('text-gray-950');
    // L'outil actif ne doit PAS porter ce remplissage — sinon les deux
    // niveaux se confondent (le trou exact)
    expect(freehand.className).not.toContain('text-gray-950');
    // …et porte la marque outline distinctive (texte accentué)
    expect(freehand.className).toContain('text-stagespace-accent');
  });

  it('les outils draw vivent dans une boîte en retrait distincte de la colonne des modes', () => {
    render(<ViewerToolPalette />);
    enterDraw();
    const freehand = screen.getByTitle(/freehand stroke/i).closest('button')!;
    const toolbox = freehand.closest('[data-draw-toolbox]');
    expect(toolbox).toBeTruthy();
    // Les boutons de mode, eux, sont HORS de la boîte
    const draw = screen.getByTitle(/spline studio|make it drawable/i).closest('button')!;
    expect(draw.closest('[data-draw-toolbox]')).toBeNull();
  });

  it('un outil inactif ne porte pas la marque accentuée', () => {
    render(<ViewerToolPalette />);
    enterDraw();
    // freehand est l'outil par défaut — place est inactif
    const place = screen.getByTitle(/click to append control points/i).closest('button')!;
    expect(place.className).not.toContain('text-stagespace-accent');
  });
});
