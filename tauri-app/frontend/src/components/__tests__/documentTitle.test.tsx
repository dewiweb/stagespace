/// <reference types="vitest/globals" />
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { render, cleanup, screen, act } from '@testing-library/react';
import { DocumentTitle } from '../DocumentTitle';
import { useSessionStore } from '../../store/useSessionStore';
import { resetStore, clearInvokeCalls } from '../../store/__tests__/testHelpers';

/// Régression UX-018 (P2) — la GUI ne disait jamais sur quel show on
/// travaille : `currentShowPath` existait dans le session store mais
/// n'était affiché nulle part. Convention desktop universelle : le nom
/// du document vit dans la barre de titre, avec marqueur dirty —
/// cohérent avec le « Save • » du menu File (mécanisme unique).

describe('UX-018 — titre du document courant dans la barre de titre', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
  });
  afterEach(cleanup);

  it('show chargé : le basename est affiché, pas le chemin complet', () => {
    useSessionStore.setState({ currentShowPath: 'C:/Users/op/shows/epilogue.hfg', dirty: false });
    render(<DocumentTitle />);
    expect(screen.getByText('epilogue.hfg')).toBeTruthy();
    // Le chemin complet ne doit pas être rendu en texte visible
    expect(screen.queryByText(/Users\/op\/shows/)).toBeNull();
  });

  it('chemins Windows backslash : le basename est correctement extrait', () => {
    useSessionStore.setState({ currentShowPath: 'C:\\Users\\op\\shows\\demo.hfg', dirty: false });
    render(<DocumentTitle />);
    expect(screen.getByText('demo.hfg')).toBeTruthy();
  });

  it('sans fichier associé : « untitled » honnête', () => {
    useSessionStore.setState({ currentShowPath: null, dirty: false });
    render(<DocumentTitle />);
    expect(screen.getByText(/untitled/i)).toBeTruthy();
  });

  it('dirty : le marqueur • est visible ; clean : absent', () => {
    useSessionStore.setState({ currentShowPath: '/shows/epilogue.hfg', dirty: true });
    const { rerender } = render(<DocumentTitle />);
    expect(screen.getByText('•')).toBeTruthy();
    act(() => useSessionStore.setState({ dirty: false }));
    rerender(<DocumentTitle />);
    expect(screen.queryByText('•')).toBeNull();
  });

  it('le chemin complet est disponible en tooltip', () => {
    useSessionStore.setState({ currentShowPath: 'C:/shows/epilogue.hfg', dirty: false });
    render(<DocumentTitle />);
    const el = screen.getByText('epilogue.hfg').closest('[title]');
    expect(el?.getAttribute('title')).toContain('C:/shows/epilogue.hfg');
  });

  it('l\'onglet navigateur porte le document — seul titre OS du remote UI', () => {
    useSessionStore.setState({ currentShowPath: '/shows/epilogue.hfg', dirty: true });
    render(<DocumentTitle />);
    expect(document.title).toBe('• epilogue.hfg — STAGESPACE');
    act(() => useSessionStore.setState({ dirty: false }));
    expect(document.title).toBe('epilogue.hfg — STAGESPACE');
  });
});
