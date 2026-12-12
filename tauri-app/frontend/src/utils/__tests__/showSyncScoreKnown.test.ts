/// S8 — omission du score côté push : un client qui n'a jamais connu le
/// score ne l'inclut pas dans son enveloppe (sinon son emptyDoc de boot
/// empoisonne le snapshot pour tous). Dès qu'un document transite par le
/// store (load, pull apply, édition), le client devient « sachant ».
import { describe, it, expect } from 'vitest';
import { envelopeForSyncPush } from '../showSyncState';

describe('envelopeForSyncPush — omission score si client ignorant (S8)', () => {
  const env = { format: 'stagespace-show', slots: [], score: { clips: [], laneStates: {} } };

  it('score inconnu → section omise, le reste intact', () => {
    const out = envelopeForSyncPush(env, false);
    expect('score' in out).toBe(false);
    expect(out.slots).toEqual([]);
    expect(out.format).toBe('stagespace-show');
  });

  it('score connu → enveloppe inchangée (même référence)', () => {
    const out = envelopeForSyncPush(env, true);
    expect(out).toBe(env);
    expect((out as typeof env).score).toEqual({ clips: [], laneStates: {} });
  });

  it('enveloppe déjà sans score → pas de crash', () => {
    const noScore = { format: 'stagespace-show', slots: [] } as never;
    expect('score' in envelopeForSyncPush(noScore, false)).toBe(false);
  });
});
