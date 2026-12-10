/// <reference types="vitest/globals" />
/// <reference types="@testing-library/jest-dom" />

/// Étude UX roadtrip 2026-12 — « disabled is a dead end, make it a door ».
/// Le crayon sans node dessinable ne doit plus être un cul-de-sac muet :
/// il propose de créer/appliquer le preset spline, puis enchaîne.

import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ViewerToolPalette } from '../viewer3d/ViewerToolPalette';
import { useGraphStore } from '../../store/useGraphStore';
import { resetStore, setupEditingSlot, makeSimpleGraph } from '../../store/__tests__/testHelpers';

beforeEach(() => {
  resetStore();
});

const pencil = () => screen.getByTitle(/draw/i);

describe('ViewerToolPalette — la porte draw', () => {
  it('slot édité sans node dessinable → clic crayon propose, ne rentre pas en draw mode', () => {
    setupEditingSlot('slot-1', makeSimpleGraph(3));
    render(<ViewerToolPalette />);
    fireEvent.click(pencil());
    // La modale-porte est ouverte (son action de confirmation est visible)
    expect(screen.getByRole('button', { name: /make drawable|create/i })).toBeInTheDocument();
    expect(useGraphStore.getState().drawMode).toBe(false);
  });

  it('confirmation → preset spline appliqué au slot édité + draw mode enchaîné', async () => {
    setupEditingSlot('slot-1', makeSimpleGraph(3));
    render(<ViewerToolPalette />);
    fireEvent.click(pencil());
    fireEvent.click(screen.getByRole('button', { name: /make drawable|create/i }));
    await waitFor(() => {
      const slot = useGraphStore.getState().moveSlots.find((s) => s.id === 'slot-1');
      expect(slot?.templateId).toBe('spline-evaluate');
    });
    // L'enchaînement est la porte : on aboutit EN draw mode, pas à côté
    await waitFor(() => expect(useGraphStore.getState().drawMode).toBe(true), { timeout: 2000 });
  });

  it('aucun slot édité → confirmation crée un slot dessinable + draw mode', async () => {
    render(<ViewerToolPalette />);
    fireEvent.click(pencil());
    fireEvent.click(screen.getByRole('button', { name: /make drawable|create/i }));
    await waitFor(() => {
      const slots = useGraphStore.getState().moveSlots;
      expect(slots.some((s) => s.templateId === 'spline-evaluate')).toBe(true);
    });
    await waitFor(() => expect(useGraphStore.getState().drawMode).toBe(true), { timeout: 2000 });
  });

  it('node dessinable présent → entrée directe, pas de modale', () => {
    const graph = makeSimpleGraph(3);
    graph.nodes.push({
      id: 'ds1',
      type: 'custom',
      position: { x: 0, y: 0 },
      data: { type: 'DrawSpline', label: 'DrawSpline', params: { points: '[]' } },
    } as any);
    setupEditingSlot('slot-1', graph);
    render(<ViewerToolPalette />);
    fireEvent.click(pencil());
    expect(useGraphStore.getState().drawMode).toBe(true);
    expect(screen.queryByText(/make drawable/i)).not.toBeInTheDocument();
  });
});
