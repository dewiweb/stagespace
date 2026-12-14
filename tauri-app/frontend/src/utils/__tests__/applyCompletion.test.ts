import { describe, it, expect } from 'vitest';
import { applyCompletion } from '../commandCompletion';

describe('applyCompletion — insertion au curseur', () => {
  it('remplace le token partiel et ajoute l\'espace', () => {
    expect(applyCompletion('tr', 2, 'trk')).toEqual({ text: 'trk ', cursor: 4 });
  });
  it('milieu de ligne', () => {
    const r = applyCompletion('trk 1 pa', 8, 'park');
    expect(r.text).toBe('trk 1 park ');
  });
  it('nom quoté remplace proprement', () => {
    const r = applyCompletion('pose face', 9, '"face au public"');
    expect(r.text).toBe('pose "face au public" ');
  });
  it('buffer vide', () => {
    expect(applyCompletion('', 0, 'go').text).toBe('go ');
  });
  it('conserve la suite après le curseur', () => {
    const r = applyCompletion('tr park', 2, 'trk');
    expect(r.text).toBe('trk park');
  });
});
