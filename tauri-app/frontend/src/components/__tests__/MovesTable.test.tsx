/// <reference types="vitest/globals" />
/// <reference types="@testing-library/jest-dom" />

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import MovesTable from '../panels/MovesTable';
import { useGraphStore } from '../../store/useGraphStore';
import { useMoveEditorStore } from '../../store/useMoveEditorStore';
import { resetStore, makeSlot, getInvokeCalls, clearInvokeCalls } from '../../store/__tests__/testHelpers';

let errSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  // Ces tests exercent des chemins d'erreur — console.error intercepté
  // pour garder la sortie vitest propre.
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
afterEach(() => {
  errSpy.mockRestore();
});
  resetStore();
  // Reset animation store
  useMoveEditorStore.setState({
    animations: [],
    current: null,
    activeMovementIds: [],
    showExpert: false,
  } as any);
  clearInvokeCalls();
});

describe('MovesTable — rendering', () => {
  it('renders empty state with "+ Move" button', () => {
    render(<MovesTable />);
    expect(screen.getByText('+ Move')).toBeInTheDocument();
    expect(screen.getByText(/No move configured/i)).toBeInTheDocument();
  });

  it('renders header with "Moves" title', () => {
    render(<MovesTable />);
    expect(screen.getByText('Moves')).toBeInTheDocument();
  });

  it('shows "GO All" and "Stop All" buttons when slots exist', () => {
    const slot = makeSlot({ id: 'slot-1', name: 'Circle 1' });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    expect(screen.getByText('▶ GO All')).toBeInTheDocument();
    expect(screen.getByText('■ Stop All')).toBeInTheDocument();
  });

  it('hides "GO All" and "Stop All" when no slots', () => {
    render(<MovesTable />);
    expect(screen.queryByText('▶ GO All')).not.toBeInTheDocument();
    expect(screen.queryByText('■ Stop All')).not.toBeInTheDocument();
  });
});

describe('MovesTable — add move', () => {
  it('clicking "+ Move" creates a new slot', () => {
    render(<MovesTable />);
    fireEvent.click(screen.getByText('+ Move'));
    const slots = (useGraphStore.getState() as any).moveSlots;
    expect(slots).toHaveLength(1);
    expect(slots[0].name).toBe('Move 1');
  });

  it('clicking "+ Create the first move" in empty state creates a slot', () => {
    render(<MovesTable />);
    fireEvent.click(screen.getByText('+ Create the first move'));
    const slots = (useGraphStore.getState() as any).moveSlots;
    expect(slots).toHaveLength(1);
  });
});

describe('MovesTable — slot display', () => {
  it('displays slot name and template', () => {
    const slot = makeSlot({ id: 'slot-1', name: 'My Circle', templateId: 'circle' });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    expect(screen.getByText('My Circle')).toBeInTheDocument();
  });

  it('displays track count and range in the chip (UX-020)', () => {
    const slot = makeSlot({ id: 'slot-1', trackIds: [1, 2, 3, 4, 5] });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    // Chip ligne-2 : compteur + plage condensée — avant, deux cellules
    // superposées (« 5tr » / « 1-5 ») mangeaient la hauteur de ligne.
    expect(screen.getByText(/5tr/)).toBeInTheDocument();
    expect(screen.getByText(/1-5/)).toBeInTheDocument();
  });

  it('shows playing count in header when slot is active', () => {
    const slot = makeSlot({ id: 'slot-1', movementId: 'mv-1' });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    expect(screen.getByText('1 live')).toBeInTheDocument();
  });

  it('shows stopped count when slot is not playing', () => {
    const slot = makeSlot({ id: 'slot-1', movementId: null });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    expect(screen.getByText('1 ready')).toBeInTheDocument();
  });
});

describe('MovesTable — play/stop', () => {
  it('clicking ▶ play button calls playSlot', async () => {
    const slot = makeSlot({ id: 'slot-1', movementId: null });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    const playBtn = screen.getByTitle(/Launch live/i);
    fireEvent.click(playBtn);
    await waitFor(
      () => expect(getInvokeCalls().some((c) => c.cmd === 'activate_move')).toBe(true),
      { timeout: 5000 },
    );
  });

  it('clicking ■ stop button calls deactivate_move when playing', async () => {
    const slot = makeSlot({ id: 'slot-1', movementId: 'mv-1' });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    const stopBtn = screen.getByTitle(/Immediate stop/i);
    fireEvent.click(stopBtn);
    await waitFor(
      () => expect(getInvokeCalls().some((c) => c.cmd === 'deactivate_move')).toBe(true),
      { timeout: 5000 },
    );
  });

  it('clicking ■ Stop All calls deactivate_move for all active slots', async () => {
    const slot1 = makeSlot({ id: 'slot-1', movementId: 'mv-1' });
    const slot2 = makeSlot({ id: 'slot-2', movementId: 'mv-2', name: 'Move 2' });
    useGraphStore.setState({ moveSlots: [slot1, slot2] } as any);
    render(<MovesTable />);
    fireEvent.click(screen.getByText('■ Stop All'));
    await waitFor(
      () => expect(getInvokeCalls().filter((c) => c.cmd === 'deactivate_move').length).toBeGreaterThanOrEqual(2),
      { timeout: 5000 },
    );
  });
});

describe('MovesTable — setlist', () => {
  it('clicking ★ adds slot to setlist', () => {
    const slot = makeSlot({ id: 'slot-1' });
    useGraphStore.setState({ moveSlots: [slot], setlistOrder: [] } as any);
    render(<MovesTable />);
    const starBtn = screen.getByTitle(/Add to the show setlist/i);
    fireEvent.click(starBtn);
    expect((useGraphStore.getState() as any).setlistOrder).toContain('slot-1');
  });

  it('shows setlist bar when slots are in setlist', () => {
    const slot = makeSlot({ id: 'slot-1', name: 'Opening' });
    useGraphStore.setState({ moveSlots: [slot], setlistOrder: ['slot-1'] } as any);
    render(<MovesTable />);
    expect(screen.getByText('Setlist')).toBeInTheDocument();
    expect(screen.getByText('GO ▶')).toBeInTheDocument();
  });

  it('clicking GO ▶ calls goToNextMove', async () => {
    const slot = makeSlot({ id: 'slot-1', name: 'Opening' });
    useGraphStore.setState({
      moveSlots: [slot],
      setlistOrder: ['slot-1'],
      currentSetlistIndex: -1,
    } as any);
    render(<MovesTable />);
    fireEvent.click(screen.getByText('GO ▶'));
    await new Promise((r) => setTimeout(r, 200));
    // After GO, playSlot should have been called
    const calls = getInvokeCalls();
    expect(calls.some((c) => c.cmd === 'activate_move')).toBe(true);
  });
});

describe('MovesTable — preview toggle', () => {
  it('preview toggle lives in the ⋯ overflow menu (UX-020)', () => {
    const slot = makeSlot({ id: 'slot-1', isPreview: false });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    // Plus de bouton preview inline dans la ligne — le verbe est rangé
    // dans le menu overflow (la ligne ne garde que les verbes primaires).
    expect(screen.queryByTitle(/Live mode \(OSC out\)/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByTitle(/More actions/i));
    fireEvent.click(screen.getByText(/Switch to Preview/i));
    const slots = (useGraphStore.getState() as any).moveSlots;
    expect(slots[0].isPreview).toBe(true);
  });
});

describe('MovesTable — slot selection', () => {
  it('clicking a slot row selects it for editing', () => {
    const slot = makeSlot({ id: 'slot-1', name: 'Test Move' });
    useGraphStore.setState({ moveSlots: [slot], editingSlotId: null } as any);
    render(<MovesTable />);
    // Click on the slot name
    fireEvent.click(screen.getByText('Test Move'));
    expect((useGraphStore.getState() as any).editingSlotId).toBe('slot-1');
  });
});

describe('MovesTable — remove slot', () => {
  it('Delete… in the ⋯ menu opens a confirmation — delete only after confirm', () => {
    const slot = makeSlot({ id: 'slot-1', name: 'To Remove' });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    fireEvent.click(screen.getByTitle(/More actions/i));
    fireEvent.click(screen.getByText(/Delete…/i));
    // Le slot n'est pas supprimé tant que le modal n'est pas confirmé
    expect((useGraphStore.getState() as any).moveSlots).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect((useGraphStore.getState() as any).moveSlots).toHaveLength(0);
  });

  it('cancelling the confirmation keeps the slot', () => {
    const slot = makeSlot({ id: 'slot-1', name: 'To Remove' });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    fireEvent.click(screen.getByTitle(/More actions/i));
    fireEvent.click(screen.getByText(/Delete…/i));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect((useGraphStore.getState() as any).moveSlots).toHaveLength(1);
  });
});

describe('MovesTable — UX-020 hiérarchie des contrôles', () => {
  /// La ligne ne garde inline que les verbes primaires (transport, édition
  /// graphe, overflow). Les verbes secondaires — duplicate, delete, preview,
  /// transform — vivaient en inline (10+ contrôles/ligne, ~500px de table) et
  /// sont rangés dans le menu ⋯ ou délégués à l'inspecteur (même données).
  it('keeps primary verbs inline: play, edit-graph, overflow', () => {
    const slot = makeSlot({ id: 'slot-1', movementId: null });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    expect(screen.getByTitle(/Launch live/i)).toBeInTheDocument();
    expect(screen.getByTitle(/Edit the graph in the node editor/i)).toBeInTheDocument();
    expect(screen.getByTitle(/More actions/i)).toBeInTheDocument();
  });

  it('no inline duplicate/delete/transform/preview buttons in the row', () => {
    const slot = makeSlot({ id: 'slot-1', movementId: null });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    expect(screen.queryByTitle(/Duplicate — clone graph/i)).not.toBeInTheDocument();
    expect(screen.queryByTitle(/Delete this slot/i)).not.toBeInTheDocument();
    expect(screen.queryByTitle(/Transform \(speed, scale/i)).not.toBeInTheDocument();
    expect(screen.queryByTitle(/Preview mode \(no OSC out\)/i)).not.toBeInTheDocument();
  });

  it('⋯ menu exposes the secondary verbs', () => {
    const slot = makeSlot({ id: 'slot-1', movementId: null });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    fireEvent.click(screen.getByTitle(/More actions/i));
    expect(screen.getByText('Duplicate')).toBeInTheDocument();
    expect(screen.getByText(/Switch to Preview/i)).toBeInTheDocument();
    expect(screen.getByText(/Delete…/i)).toBeInTheDocument();
  });

  it('⋯ menu duplicate clones the slot', () => {
    const slot = makeSlot({ id: 'slot-1', name: 'Original' });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    fireEvent.click(screen.getByTitle(/More actions/i));
    fireEvent.click(screen.getByText('Duplicate'));
    expect((useGraphStore.getState() as any).moveSlots).toHaveLength(2);
  });

  it('hot-swap verb appears in the ⋯ menu only when playing', () => {
    const slot = makeSlot({ id: 'slot-1', movementId: 'mv-1' });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    fireEvent.click(screen.getByTitle(/More actions/i));
    expect(screen.getByText(/Apply edited graph/i)).toBeInTheDocument();
  });

  it('no hot-swap verb when stopped', () => {
    const slot = makeSlot({ id: 'slot-1', movementId: null });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    fireEvent.click(screen.getByTitle(/More actions/i));
    expect(screen.queryByText(/Apply edited graph/i)).not.toBeInTheDocument();
  });

  it('right-click context menu shares the same verbs (MEN pattern)', () => {
    const slot = makeSlot({ id: 'slot-1', name: 'Ctx Move' });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    const { container } = render(<MovesTable />);
    const row = screen.getByText('Ctx Move').closest('[data-slot-row]')!;
    fireEvent.contextMenu(row);
    expect(screen.getByText('Duplicate')).toBeInTheDocument();
    expect(screen.getByText(/Delete…/i)).toBeInTheDocument();
    expect(container).toBeTruthy();
  });
});

describe('MovesTable — UX-020 contrôle setlist unifié', () => {
  /// Un seul contrôle par ligne pour la setlist : ★ (hors setlist → ajout)
  /// ou badge de position cliquable (menu : up/down/top/end/remove).
  /// Fini le cluster ▲ n ▼ × — 4 contrôles pour une préoccupation qui
  /// ne concerne que les lignes membres.
  it('in-setlist slot shows a position badge, no ▲▼× cluster', () => {
    const slot = makeSlot({ id: 'slot-1', name: 'Member' });
    useGraphStore.setState({ moveSlots: [slot], setlistOrder: ['slot-1'] } as any);
    render(<MovesTable />);
    expect(screen.queryByTitle(/Move up in setlist/i)).not.toBeInTheDocument();
    expect(screen.queryByTitle(/Move down in setlist/i)).not.toBeInTheDocument();
    expect(screen.queryByTitle(/Remove from setlist/i)).not.toBeInTheDocument();
    expect(screen.getByTitle(/Setlist position 1/i)).toBeInTheDocument();
  });

  it('position badge click opens the position menu', () => {
    const slot = makeSlot({ id: 'slot-1', name: 'Member' });
    const other = makeSlot({ id: 'slot-2', name: 'Other' });
    useGraphStore.setState({
      moveSlots: [slot, other],
      setlistOrder: ['slot-2', 'slot-1'],
    } as any);
    render(<MovesTable />);
    const badge = screen.getByTitle(/Setlist position 2/i);
    fireEvent.click(badge);
    expect(screen.getByText(/Move up/i)).toBeInTheDocument();
    expect(screen.getByText(/Move down/i)).toBeInTheDocument();
    expect(screen.getByText(/Move to top/i)).toBeInTheDocument();
    expect(screen.getByText(/Move to end/i)).toBeInTheDocument();
    expect(screen.getByText(/Remove from setlist/i)).toBeInTheDocument();
  });

  it('Move to top reorders the setlist in one gesture', () => {
    const slot = makeSlot({ id: 'slot-1', name: 'Member' });
    const other = makeSlot({ id: 'slot-2', name: 'Other' });
    const third = makeSlot({ id: 'slot-3', name: 'Third' });
    useGraphStore.setState({
      moveSlots: [slot, other, third],
      setlistOrder: ['slot-2', 'slot-3', 'slot-1'],
    } as any);
    render(<MovesTable />);
    fireEvent.click(screen.getByTitle(/Setlist position 3/i));
    fireEvent.click(screen.getByText(/Move to top/i));
    expect((useGraphStore.getState() as any).setlistOrder[0]).toBe('slot-1');
  });

  it('Remove from setlist via the position menu', () => {
    const slot = makeSlot({ id: 'slot-1', name: 'Member' });
    useGraphStore.setState({ moveSlots: [slot], setlistOrder: ['slot-1'] } as any);
    render(<MovesTable />);
    fireEvent.click(screen.getByTitle(/Setlist position 1/i));
    fireEvent.click(screen.getByText(/Remove from setlist/i));
    expect((useGraphStore.getState() as any).setlistOrder).toHaveLength(0);
  });
});

describe('MovesTable — UX-020 chips de configuration', () => {
  /// Ligne 2 : chips d'affichage compactes (template, tracks) — le clic
  /// ouvre le picker concerné, l'édition détaillée vit à l'inspecteur.
  it('template chip opens the preset browser', () => {
    const slot = makeSlot({ id: 'slot-1', templateId: 'circle' });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    fireEvent.click(screen.getByTitle(/Browse the trajectory library/i));
    // PresetBrowser monté — même surface que le chemin inspecteur
    expect(screen.getByLabelText('Trajectory library')).toBeInTheDocument();
  });

  it('tracks chip opens the track picker modal', () => {
    const slot = makeSlot({ id: 'slot-1', trackIds: [1, 2, 3] });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    fireEvent.click(screen.getByTitle(/Choose tracks/i));
    expect(screen.getByText(/Move tracks/i)).toBeInTheDocument();
  });

  it('no more transform modal — transform lives in the inspector', () => {
    const slot = makeSlot({ id: 'slot-1' });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    // Le modal transform est supprimé : aucun chemin ne doit mener à
    // « Transform — <name> » depuis la ligne.
    expect(screen.queryByText(/^Transform — /)).not.toBeInTheDocument();
  });
});

describe('MovesTable — UX-022 cibles d\'action ≥ 24px', () => {
  /// Mesuré acte 17 : les verbes inline des rows (★, ▶, ✎, ⋯) avaient des
  /// boîtes de 18-25 × 10-15px — sous tout minimum (WCAG 24px, Jeu 44px).
  /// Le glyphe reste compact (densité UX-020) mais la boîte de hit grandit :
  /// min-w/h-6 = 24px, compensés visuellement par marge négative verticale.
  it('play/edit/overflow buttons carry a 24px minimum hitbox', () => {
    const slot = makeSlot({ id: 'slot-1', movementId: null });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    for (const title of [/Launch live/i, /Edit the graph/i, /More actions/i]) {
      const btn = screen.getByTitle(title);
      expect(btn.className).toContain('min-h-6');
      expect(btn.className).toContain('min-w-6');
    }
  });

  it('setlist star/badge carries the same hitbox', () => {
    const slot = makeSlot({ id: 'slot-1', movementId: null });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    render(<MovesTable />);
    const star = screen.getByTitle(/Add to the show setlist/i);
    expect(star.className).toContain('min-h-6');
    expect(star.className).toContain('min-w-6');
  });
});
