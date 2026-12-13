/// B1.6 — lecture des états sur le pad : badges source-de-contrôle
/// étendus (M manuel / T tracké — « you are holding this object » de
/// l'étude) et état fading visible pendant la transition.
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { SlotTile } from '../show/SlotTile';

const slot = { id: 'slot-1', name: 'Circle', movementId: null, trackIds: [1, 2, 3] };

const base = {
  slot,
  oscNum: 1,
  density: 'pad' as const,
  isPlaying: false,
  onPlay: vi.fn(),
  onStop: vi.fn(),
};

describe('SlotTile — états B1.6', () => {
  it('badges M/T visibles avec leurs couleurs source', () => {
    const { getByTitle } = render(
      <SlotTile {...base} manualTracks={[2]} psnTracks={[3]} />,
    );
    expect(getByTitle(/Manual — you hold this object: 2/)).toBeTruthy();
    expect(getByTitle(/PSN tracked: 3/)).toBeTruthy();
  });

  it('fade-out visible alors que le pad est arrêté — le son bouge encore', () => {
    const { container, getByText } = render(
      <SlotTile {...base} fadeState={{ dir: 'out', until: Date.now() + 2000 }} />,
    );
    expect(getByText(/fade out/)).toBeTruthy();
    const pad = container.querySelector('[role="button"]')!;
    expect(pad.className).toContain('animate-pulse');
    expect(pad.className).toContain('border-stagespace-warning');
  });

  it('fade-in pulse en live pendant la montée', () => {
    const { container, getByText } = render(
      <SlotTile {...base} isPlaying fadeState={{ dir: 'in', until: Date.now() + 2000 }} />,
    );
    expect(getByText(/fade in/)).toBeTruthy();
    const pad = container.querySelector('[role="button"]')!;
    expect(pad.className).toContain('border-stagespace-live');
  });

  it('fade expiré = état binaire normal, pas de pulse zombie', () => {
    const { container } = render(
      <SlotTile {...base} fadeState={{ dir: 'out', until: Date.now() - 100 }} />,
    );
    const pad = container.querySelector('[role="button"]')!;
    expect(pad.className).not.toContain('animate-pulse');
  });
});

describe('SlotTile — sélection de texte interdite (retour UX-020)', () => {
  // Pendant le drag-reorder des rows setlist (surface Jeu), le geste
  // capturait les titres des rangées survolées — la sélection native du
  // navigateur partait au passage du pointeur. Le pad portait déjà
  // select-none ; la row doit suivre la même règle : c'est un contrôle,
  // pas du texte de document.
  it('density row : la racine porte select-none comme le pad', () => {
    const { container } = render(
      <SlotTile
        slot={{ id: 's1', name: 'Row', movementId: null, trackIds: [1] }}
        oscNum={1}
        density="row"
        isPlaying={false}
        onPlay={() => {}}
        onStop={() => {}}
      />,
    );
    expect(container.firstElementChild!.className).toContain('select-none');
  });
});
