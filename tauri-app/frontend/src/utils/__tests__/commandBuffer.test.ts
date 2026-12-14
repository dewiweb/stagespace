import { describe, it, expect, beforeEach } from 'vitest';
import { useCommandStore } from '../../store/useCommandStore';
import { resetStore, useGraphStore, getInvokeCalls } from '../../store/__tests__/testHelpers';

/// Verrous C4 — le buffer partagé de la console (design COMMAND §4) :
/// le pavé TAPPE dans la ligne (D2 pur — Enter seul exécute), l'input
/// clavier et le pavé sont deux entrées interchangeables vers le même
/// buffer. Jonction : les mots-clés s'espacent, chiffres et
/// connecteurs s'accolent — `trk` `1` `+` `3` produit `trk 1+3`.

beforeEach(() => {
  resetStore();
  useGraphStore.setState({
    manualOscIds: [1, 2, 3],
    objectStates: { 0: 'track', 1: 'track', 2: 'track' },
    emittedPositions: {},
    manipSelection: new Set<number>(),
  } as never);
  useCommandStore.setState({ buffer: '', echo: null, history: [], historyIndex: -1 });
});

const key = (k: string) => useCommandStore.getState().keyPress(k);
const buffer = () => useCommandStore.getState().buffer;

describe('commandStore — jonction du pavé', () => {
  it('entité puis chiffres — mot espacé, chiffres accolés', () => {
    key('trk'); key('1'); key('2');
    expect(buffer()).toBe('trk 12');
  });
  it('connecteurs accolés — trk 1+3 sans espaces parasites', () => {
    key('trk'); key('1'); key('+'); key('3');
    expect(buffer()).toBe('trk 1+3');
  });
  it('verbe après range — espacé', () => {
    key('trk'); key('1'); key('park');
    expect(buffer()).toBe('trk 1 park ');
  });
  it('entité en tête de buffer vide', () => {
    key('cue');
    expect(buffer()).toBe('cue ');
  });
  it('deux mots ne se fusionnent pas', () => {
    key('trk'); key('park');
    expect(buffer()).toBe('trk park ');
  });
});

describe('commandStore — exécution et historique', () => {
  it('exécute parse + dispatch et pousse en historique', async () => {
    useCommandStore.setState({ buffer: 'trk 1+2 park' });
    await useCommandStore.getState().execute();
    expect(getInvokeCalls().filter((c) => c.cmd === 'park_object')).toHaveLength(2);
    expect(useCommandStore.getState().history).toContain('trk 1+2 park');
    expect(useCommandStore.getState().buffer).toBe('');
  });
  it('écho de succès visible', async () => {
    useCommandStore.setState({ buffer: 'trk 1 park' });
    await useCommandStore.getState().execute();
    expect(useCommandStore.getState().echo?.ok).toBe(true);
    expect(useCommandStore.getState().echo?.text).toMatch(/parked/);
  });
  it('erreur de syntaxe — écho erreur, pas d\'exécution, pas d\'historique', async () => {
    useCommandStore.setState({ buffer: 'foo bar' });
    await useCommandStore.getState().execute();
    expect(useCommandStore.getState().echo?.ok).toBe(false);
    expect(getInvokeCalls()).toHaveLength(0);
    expect(useCommandStore.getState().history).toHaveLength(0);
  });
  it('commande vide ne fait rien', async () => {
    useCommandStore.setState({ buffer: '   ' });
    await useCommandStore.getState().execute();
    expect(useCommandStore.getState().echo).toBeNull();
  });
  it('commande en erreur reste dans le buffer pour correction', async () => {
    useCommandStore.setState({ buffer: 'trk' });
    await useCommandStore.getState().execute();
    expect(useCommandStore.getState().buffer).toBe('trk');
  });
});

describe('commandStore — navigation historique', () => {
  it('historyUp remonte les commandes', async () => {
    useCommandStore.getState().pushHistory('clear');
    useCommandStore.getState().pushHistory('trk 1 park');
    expect(useCommandStore.getState().historyUp()).toBe('trk 1 park');
    expect(useCommandStore.getState().historyUp()).toBe('clear');
    expect(useCommandStore.getState().historyUp()).toBe('clear'); // borné
  });
  it('historyDown redescend vers le buffer vide', async () => {
    useCommandStore.getState().pushHistory('clear');
    useCommandStore.getState().historyUp();
    expect(useCommandStore.getState().historyDown()).toBe('');
  });
});

describe('consoleVisible — la visibilité est un choix utilisateur (pré-main)', () => {
  it('visible par défaut — la presence enseigne l’existence', () => {
    expect(useCommandStore.getState().consoleVisible).toBe(true);
  });
  it('setConsoleVisible persiste — le choix survit au rechargement', () => {
    useCommandStore.getState().setConsoleVisible(false);
    expect(useCommandStore.getState().consoleVisible).toBe(false);
    expect(localStorage.getItem('stagespace.commandConsole')).toBe('0');
    useCommandStore.getState().setConsoleVisible(true);
    expect(localStorage.getItem('stagespace.commandConsole')).toBe('1');
  });
  it('summonConsole — invocation clavier : visible + focus demandé', () => {
    useCommandStore.getState().setConsoleVisible(false);
    const seq = useCommandStore.getState().focusSeq;
    useCommandStore.getState().summonConsole();
    expect(useCommandStore.getState().consoleVisible).toBe(true);
    expect(useCommandStore.getState().focusSeq).toBe(seq + 1);
  });
});

describe('runCommand — porte machine (passthrough OSC, A2)', () => {
  it('machine : exécute et écho visible, mais JAMAIS dans l’historique opérateur', async () => {
    useCommandStore.setState({ buffer: '', echo: null, history: [], historyIndex: -1 });
    useGraphStore.setState({ manualOscIds: [1, 2], objectStates: {} } as never);
    await useCommandStore.getState().runCommand('trk 1 park', { machine: true });
    expect(useCommandStore.getState().echo?.text).toMatch(/parked/);
    expect(useCommandStore.getState().history).toEqual([]);
  });
  it('machine : ne touche pas le buffer en cours de frappe opérateur', async () => {
    useCommandStore.setState({ buffer: 'trk 2 po', history: [] });
    useGraphStore.setState({ manualOscIds: [1, 2], objectStates: {} } as never);
    await useCommandStore.getState().runCommand('trk 1 park', { machine: true });
    expect(useCommandStore.getState().buffer).toBe('trk 2 po');
  });
  it('opérateur (execute) : succès en historique, buffer vidé — comportement inchangé', async () => {
    useCommandStore.setState({ buffer: 'trk 1 park', echo: null, history: [], historyIndex: -1 });
    useGraphStore.setState({ manualOscIds: [1, 2], objectStates: {} } as never);
    await useCommandStore.getState().execute();
    expect(useCommandStore.getState().history).toEqual(['trk 1 park']);
    expect(useCommandStore.getState().buffer).toBe('');
  });
});
