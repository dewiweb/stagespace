/// Titres de sections de la colonne paramètres — la bibliothèque
/// colore ses headers de la teinte de FAMILLE de son contenu
/// (moves = slot violet, cues = conduite amber, poses = target teal),
/// extension de la charte à la zone haute. Le header sans classe
/// explicite reste gris — la couleur est un choix, pas un défaut.
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { ScoreParamsPanel } from '../ScoreParamsPanel';

const base = {
  frac: 0.3,
  onSelectParam: () => {},
};

describe('ScoreParamsPanel — titres de sections colorés par famille', () => {
  it('un header sans headerClass reste gris neutre', () => {
    const { container } = render(
      <ScoreParamsPanel {...base} groups={[{ header: 'automation', rows: [] }]} />,
    );
    const h = Array.from(container.querySelectorAll('div.uppercase')).find((d) => d.textContent === 'automation');
    expect(h?.className).toContain('text-gray-600');
  });

  it('headerClass remplace le gris par la teinte de famille', () => {
    const { container } = render(
      <ScoreParamsPanel
        {...base}
        groups={[
          { header: 'library — moves', headerClass: 'text-stagespace-slot', rows: [] },
          { header: 'library — cues', headerClass: 'text-stagespace-conduite', rows: [] },
          { header: 'library — poses', headerClass: 'text-stagespace-target', rows: [] },
        ]}
      />,
    );
    const find = (t: string) =>
      Array.from(container.querySelectorAll('div.uppercase')).find((d) => d.textContent === t);
    expect(find('library — moves')?.className).toContain('text-stagespace-slot');
    expect(find('library — moves')?.className).not.toContain('text-gray-600');
    expect(find('library — cues')?.className).toContain('text-stagespace-conduite');
    expect(find('library — poses')?.className).toContain('text-stagespace-target');
  });
});
