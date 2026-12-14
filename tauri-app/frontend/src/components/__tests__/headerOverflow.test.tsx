/// Verrous anti-débordement de la top bar Jeu — régression du bug où les
/// labels cue + clips à venir du score débordaient de la zone de contexte
/// et se peignaient SOUS les boutons PLAY/SETLIST (peints après dans le
/// DOM donc au-dessus). jsdom ne mesure pas le layout : on verrouille le
/// contrat de classes qui rend le débordement impossible :
///   1. le conteneur de contexte clippe (overflow-hidden) — garantie dure
///   2. les enfants variables n'ont PAS flex-shrink-0 — la troncature
///      doit pouvoir s'engager au lieu de déborder
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const performSrc = readFileSync(resolve(__dirname, '../PerformView.tsx'), 'utf8');
const scoreSrc = readFileSync(resolve(__dirname, '../jeu/ScoreProgress.tsx'), 'utf8');

describe('top bar Jeu — contrat anti-débordement', () => {
  it('la zone de contexte clippe horizontalement (overflow-hidden)', () => {
    // Le conteneur flex-1 des contextes cue/score/feedback doit garantir
    // qu'aucun contenu ne déborde visuellement sous les boutons transport.
    const m = performSrc.match(/className="flex items-center gap-3 min-w-0 flex-1[^"]*"/);
    expect(m, 'conteneur de contexte introuvable').toBeTruthy();
    expect(m![0]).toContain('overflow-hidden');
  });

  it('le span cue peut rétrécir (pas de flex-shrink-0 contradictoire)', () => {
    // flex-shrink-0 sur un enfant variable + min-w-0 sur le parent =
    // débordement garanti. Le span cue porte les labels tronçables.
    const cueSpan = performSrc.match(/<span\s+className="text-xs[^"]*"\s+title="Current cue/);
    expect(cueSpan, 'span cue introuvable').toBeTruthy();
    expect(cueSpan![0]).not.toContain('flex-shrink-0');
  });

  it('la racine ScoreProgress peut rétrécir (pas de flex-shrink-0)', () => {
    const root = scoreSrc.match(/className="flex items-center gap-2[^"]*"/);
    expect(root, 'racine ScoreProgress introuvable').toBeTruthy();
    expect(root![0]).not.toContain('flex-shrink-0');
  });
});
