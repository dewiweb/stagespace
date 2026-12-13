/// <reference types="vitest/globals" />
/// <reference types="@testing-library/jest-dom" />

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PosesPanel } from '../conduite/PosesPanel';
import { resetStore, getInvokeCalls, clearInvokeCalls, setInvokeResponse } from '../../store/__tests__/testHelpers';
import { usePoseStore } from '../../store/usePoseStore';

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  resetStore();
  clearInvokeCalls();
  // pose_list/pose_capture répondent — sinon le store reçoit undefined.
  setInvokeResponse('pose_list', []);
  setInvokeResponse('pose_capture', { name: 'x', positions: {} });
  usePoseStore.setState({ poses: [], selectedPoseName: null });
});

const typeNameAndCapture = async (name: string) => {
  fireEvent.change(screen.getByPlaceholderText('pose name…'), { target: { value: name } });
  fireEvent.click(screen.getByText('● cap'));
  await waitFor(() => {
    expect(getInvokeCalls().some((c) => c.cmd === 'pose_capture')).toBe(true);
  });
  return getInvokeCalls().find((c) => c.cmd === 'pose_capture')!;
};

describe('PosesPanel — capture distribution', () => {
  it('sans sélection explicite, capture TOUTES les tracks (trackIds null)', async () => {
    render(<PosesPanel />);
    const call = await typeNameAndCapture('full');
    // null → le backend capture toutes les positions connues.
    expect(call.args!.trackIds).toBeNull();
    expect(call.args!.name).toBe('full');
  });

  it('le bouton distribution affiche "all" par défaut', () => {
    render(<PosesPanel />);
    expect(screen.getByTitle(/Capture covers ALL tracks/)).toHaveTextContent('all');
  });

  it('le picker s\'ouvre avec toutes les tracks cochées — désélection restreint la capture', async () => {
    render(<PosesPanel />);
    // manualOscIds du helper = 1..9 → 9 tracks dans la grid.
    fireEvent.click(screen.getByTitle(/Capture covers ALL tracks/));
    // Modale ouverte : décocher la track 2 (cellules labellées #N).
    const cell2 = await screen.findByTitle('#2 (#2)');
    fireEvent.click(cell2);
    fireEvent.click(screen.getByText('Confirm'));
    // Le bouton reflète la restriction : 8/9.
    expect(screen.getByText('8/9')).toBeInTheDocument();
    const call = await typeNameAndCapture('subset');
    expect(call.args!.trackIds).toHaveLength(8);
    expect(call.args!.trackIds).not.toContain(2);
    expect(call.args!.trackIds).toContain(1);
  });

  it('toutes les tracks re-cochées → retour à la capture complète (null canonique)', async () => {
    render(<PosesPanel />);
    fireEvent.click(screen.getByTitle(/Capture covers ALL tracks/));
    const cell2 = await screen.findByTitle('#2 (#2)');
    fireEvent.click(cell2); // off
    fireEvent.click(cell2); // on again → toutes cochées
    fireEvent.click(screen.getByText('Confirm'));
    // État canonicalisé : le bouton revient à "all".
    expect(screen.getByTitle(/Capture covers ALL tracks/)).toHaveTextContent('all');
    const call = await typeNameAndCapture('backtoall');
    expect(call.args!.trackIds).toBeNull();
  });

  it('Confirmer désactivé quand aucune track cochée', async () => {
    render(<PosesPanel />);
    fireEvent.click(screen.getByTitle(/Capture covers ALL tracks/));
    // Tout décocher (9 clics)
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
      fireEvent.click(await screen.findByTitle(`#${n} (#${n})`));
    }
    expect(screen.getByText('Confirm')).toBeDisabled();
  });
});

describe('PosesPanel — UX-023 en-tête responsive', () => {
  /// Acte 17 : dans la colonne Jeu (320px), l'en-tête se cassait sur 3
  /// lignes avec « goto » collé à « POSITION » — le titre se brisait en
  /// interne. Le titre devient insécable et les contrôles forment un bloc
  /// qui passe proprement à la ligne (wrap), jamais au milieu du titre.
  it('le titre est insécable et le conteneur wrappe proprement', () => {
    render(<PosesPanel />);
    const title = screen.getByText(/Poses — position presets/i);
    expect(title.className).toContain('whitespace-nowrap');
    expect(title.parentElement!.className).toContain('flex-wrap');
  });
});

describe('PosesPanel — UX-025 hiérarchie deux-niveaux des rows', () => {
  /// Mesuré acte 18 : le nom d'une pose n'avait que 105px (37% de la row)
  /// contre 123px de boutons inline — « Ouverture cercle » tronquait en
  /// « Ouverture cer… ». Même maladie que les rows moves pré-UX-020, même
  /// doctrine : ligne 1 = identité + verbes de tir primaires (goto/snap) ;
  /// ligne 2 = métadonnée tracks + verbes secondaires (morph A, delete ×).
  const POSES: import('../../types/generated/Pose').Pose[] = [
    { name: 'Ouverture cercle large', positions: { 1: [0, 0, 0], 2: [1, 0, 1] } },
  ];

  it('line 1 carries the name with primary fire verbs goto/snap', () => {
    usePoseStore.setState({ poses: POSES });
    render(<PosesPanel />);
    const name = screen.getByText(/Ouverture cercle large/);
    const line1 = name.closest('[data-pose-line1]');
    expect(line1).not.toBeNull();
    const goto = screen.getByTitle(/Goto — ramp objects/i);
    const snap = screen.getByTitle(/Snap — instant recall/i);
    expect(line1!.contains(goto)).toBe(true);
    expect(line1!.contains(snap)).toBe(true);
  });

  it('line 2 carries tracks count and secondary verbs morph/delete', () => {
    usePoseStore.setState({ poses: POSES });
    render(<PosesPanel />);
    const tracks = screen.getByText(/tracks/);
    const line2 = tracks.closest('[data-pose-line2]');
    expect(line2).not.toBeNull();
    const morph = screen.getByTitle(/morph source A/i);
    const del = screen.getByTitle(/Delete pose/i);
    expect(line2!.contains(morph)).toBe(true);
    expect(line2!.contains(del)).toBe(true);
  });

  it('the name is no longer squeezed — it spans line 1 as flex-1', () => {
    usePoseStore.setState({ poses: POSES });
    render(<PosesPanel />);
    const name = screen.getByText(/Ouverture cercle large/);
    const nameZone = name.closest('.flex-1');
    expect(nameZone).not.toBeNull();
    // la zone nom est dans la ligne 1, pas en compétition avec 4 boutons
    const line1 = name.closest('[data-pose-line1]');
    expect(line1!.querySelectorAll('button').length).toBeLessThanOrEqual(2);
  });
});
