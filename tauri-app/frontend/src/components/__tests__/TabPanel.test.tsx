import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import TabPanel from '../TabPanel';

const TABS = [
  { id: 'a', label: 'Moves 14', content: <div>content-a</div> },
  { id: 'b', label: 'Cues 19', content: <div>content-b</div> },
  { id: 'c', label: 'Poses', content: <div>content-c</div> },
];

describe('TabPanel — UX-021 langage de navigation unifié', () => {
  /// Acte 17 : les strips Atelier (12px mixed-case, ARIA complet) et Jeu
  /// (15px UPPERCASE gras, simples boutons) parlaient deux langages. Le
  /// langage unifié aligne le chrome sur les en-têtes de section de toute
  /// l'app : uppercase bold tracking-wider, compteurs dans les labels,
  /// marqueur actif unique (texte blanc + barre accent + tinte de fond).
  it('labels carry the uppercase bold chrome language', () => {
    render(<TabPanel tabs={TABS} defaultTab="a" />);
    const tab = screen.getByRole('tab', { name: /moves 14/i });
    expect(tab.className).toContain('uppercase');
    expect(tab.className).toContain('font-bold');
    expect(tab.className).toContain('tracking-wider');
  });

  it('active tab = white text + accent background tint + accent bar', () => {
    render(<TabPanel tabs={TABS} defaultTab="a" />);
    const active = screen.getByRole('tab', { name: /moves 14/i });
    expect(active.className).toContain('text-white');
    expect(active.className).toMatch(/bg-stagespace-accent\/10|bg-stagespace-accent\/15/);
    expect(active.querySelector('.bg-stagespace-accent')).not.toBeNull();
    const inactive = screen.getByRole('tab', { name: /cues 19/i });
    expect(inactive.className).not.toContain('text-white');
  });

  it('counts pass through labels in both surfaces style', () => {
    render(<TabPanel tabs={TABS} defaultTab="a" />);
    expect(screen.getByRole('tab', { name: 'Moves 14' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Cues 19' })).toBeInTheDocument();
  });

  it('keeps full ARIA semantics and arrow-key navigation', () => {
    render(<TabPanel tabs={TABS} defaultTab="a" />);
    expect(screen.getByRole('tablist')).toBeInTheDocument();
    const tabA = screen.getByRole('tab', { name: /moves/i });
    expect(tabA).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(screen.getByRole('tablist'), { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: /cues/i })).toHaveAttribute('aria-selected', 'true');
  });
});
