/// <reference types="vitest/globals" />
import { describe, expect, it, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import ShortcutsModal from '../ShortcutsModal';

/// Régression doctrine UX (roadtrip acte 9) — la surface Score porte
/// toute une couche clavier (M/I/O/L, navigation marqueurs, split,
/// copy/paste clips, nudge) et des gestes (drag bibliothèque, multi-
/// sélection shift+clic, poignées de fade) qu'AUCUN utilisateur ne peut
/// découvrir seul : le panneau `?` ne mentionnait pas le score du tout.

describe('ShortcutsModal — la surface Score est documentée (doctrine)', () => {
  afterEach(cleanup);

  it('une section Score existe avec les verbes clavier essentiels', () => {
    const { getByText, getAllByText } = render(<ShortcutsModal />);
    expect(getByText(/score/i, { selector: 'div' })).toBeTruthy();
    // les verbes invisibles sans guide — chacun doit être présent
    expect(getAllByText(/^M$/).length).toBeGreaterThan(0);
    expect(getAllByText(/^L$/).length).toBeGreaterThan(0);
    expect(getAllByText(/^I$/).length).toBeGreaterThan(0);
    expect(getAllByText(/^S$/).length).toBeGreaterThan(0);
  });

  it('documente les gestes non-clavier critiques — drag bibliothèque et multi-sélection', () => {
    const { getAllByText } = render(<ShortcutsModal />);
    const all = getAllByText(/./).map((e) => e.textContent).join(' ');
    expect(all).toMatch(/drag.*librar|librar.*drag/i);
    expect(all).toMatch(/shift\+click/i);
  });
});
