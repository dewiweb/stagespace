/// Verrous de la migration recorder — REC score vers le transport Score,
/// tape vers le menu Show, état d'enregistrement enfin visible.
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { doRehearsal, doSlot } from '../liveActions';
import { rehearsalState } from '../liveActionsShared';
import { useScoreStore } from '../../store/useScoreStore';
import { useRecorderStore } from '../../store/useRecorderStore';
import { resetStore, clearInvokeCalls, useGraphStore } from '../../store/__tests__/testHelpers';

const slot = (id: string, oscIndex = 1) =>
  ({
    id, name: id, oscIndex, templateId: 'circle',
    graphJson: null, signalGraph: null, trackIds: [1],
    movementId: null, isPreview: false,
  }) as never;

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('recorder store — état rec observable', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    rehearsalState.recording = false;
    rehearsalState.entries = [];
    rehearsalState.anchorMs = null;
    useRecorderStore.setState({ scoreRecording: false, scoreSince: null, tapeRecording: false });
    useScoreStore.getState().clearScore();
    useGraphStore.setState({ moveSlots: [slot('s1', 1)], manualOscIds: [1, 2] } as never);
  });

  it('record expose scoreRecording=true + horodatage', () => {
    doRehearsal('record');
    const s = useRecorderStore.getState();
    expect(s.scoreRecording).toBe(true);
    expect(typeof s.scoreSince).toBe('number');
  });

  it('stop clôt la visibilité (scoreRecording=false)', async () => {
    doRehearsal('record');
    doSlot(1);
    doRehearsal('stop');
    await settle(30);
    expect(useRecorderStore.getState().scoreRecording).toBe(false);
  });

  it('stop hors enregistrement ne touche pas le flag (il est déjà faux)', () => {
    doRehearsal('stop');
    expect(useRecorderStore.getState().scoreRecording).toBe(false);
  });
});

describe('ScoreTransport — le REC vit dans le transport', () => {
  it('le bouton rec est présent et dispatch onToggleRec', async () => {
    const { ScoreTransport } = await import('../../components/score/ScoreTransport');
    const onToggleRec = vi.fn();
    render(
      <ScoreTransport
        playing={false} playPending={false} displayCursor={0} durationMs={90000}
        laneH={40}
        onPlayStop={() => {}} onSetDurationMs={() => {}} onSetLoop={() => {}}
        onLaneH={() => {}} onCaptureCue={() => {}}
        onValidate={() => {}} tcChase={false} onTcChase={() => {}}
        snapMs={50} onSnapMs={() => {}} follow={false} onFollow={() => {}}
        onSeek={() => {}} onStop={() => {}} onPrevEvent={() => {}} onNextEvent={() => {}}
        scoreCursors={[]} onAddCursor={() => {}}
        onRemoveCursor={() => {}} onCursorRate={() => {}}
        recording={false} onToggleRec={onToggleRec}
      />
    );
    const rec = screen.getByTitle(/record|rec/i);
    fireEvent.click(rec);
    expect(onToggleRec).toHaveBeenCalledTimes(1);
  });

  it('en enregistrement le bouton annonce l\'état (aria-pressed + elapsed)', async () => {
    const { ScoreTransport } = await import('../../components/score/ScoreTransport');
    render(
      <ScoreTransport
        playing={false} playPending={false} displayCursor={0} durationMs={90000}
        laneH={40}
        onPlayStop={() => {}} onSetDurationMs={() => {}} onSetLoop={() => {}}
        onLaneH={() => {}} onCaptureCue={() => {}}
        onValidate={() => {}} tcChase={false} onTcChase={() => {}}
        snapMs={50} onSnapMs={() => {}} follow={false} onFollow={() => {}}
        onSeek={() => {}} onStop={() => {}} onPrevEvent={() => {}} onNextEvent={() => {}}
        scoreCursors={[]} onAddCursor={() => {}}
        onRemoveCursor={() => {}} onCursorRate={() => {}}
        recording={true} onToggleRec={() => {}}
      />
    );
    const rec = screen.getByRole('button', { pressed: true });
    expect(rec.textContent).toContain('⏹');
  });
});

describe('RecIndicator — visible là où le busking se joue', () => {
  it('TOUJOURS rendu (toggle persistant, doctrine 2026-12) — dimmé au repos, pulsant en prise', async () => {
    // Doctrine migrée : l'indicateur passif conditionnel est devenu un
    // contrôle toggle persistant — on ne peut pas frapper ce qu'on ne
    // voit pas. Le comportement de toggle est verrouillé dans
    // jeuRecButton.test.tsx.
    const { RecIndicator } = await import('../../components/jeu/RecIndicator');
    useRecorderStore.setState({ scoreRecording: false, tapeRecording: false });
    const { rerender, container } = render(<RecIndicator />);
    expect(container.textContent).toContain('⏺');
    useRecorderStore.setState({ scoreRecording: true, scoreSince: Date.now() });
    rerender(<RecIndicator />);
    expect(container.textContent).toContain('⏹');
  });
});

describe('Menu Show — le tape y a migré', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
  });

  it('l\'entrée Position tape est un sous-menu des surfaces', async () => {
    const { MenuBar } = await import('../../components/MenuBar');
    const { cleanup } = await import('@testing-library/react');
    const surfaces: Array<'atelier' | 'conduite' | 'jeu' | 'score'> = ['atelier', 'conduite', 'jeu', 'score'];
    const { useMoveEditorStore } = await import('../../store/useMoveEditorStore');
    for (const surface of surfaces) {
      useMoveEditorStore.setState({ surface } as never);
      const { getByText, unmount } = render(<MenuBar />);
      fireEvent.click(getByText('Show'));
      expect(getByText(/^Position tape/)).toBeTruthy();
      unmount();
    }
    cleanup();
  });

  it('le panneau « Rec » de la sidebar n\'existe plus (migré)', async () => {
    // Verrou structurel — le fichier du panneau ne doit plus exister :
    // les deux recorders ont chacun leur vrai domicile (transport Score,
    // menu Show). Si quelqu'un le recrée, la duplication revient.
    const { readFileSync, existsSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    expect(existsSync(resolve(__dirname, '../../components/panels/ScorePanel.tsx'))).toBe(false);
    const appSrc = readFileSync(resolve(__dirname, '../../App.tsx'), 'utf8');
    expect(appSrc).not.toContain('ScorePanel');
  });
});
