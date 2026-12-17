/// <reference types="vitest/globals" />
import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  clipInstancesAdoptManuals, clipInstancesOfSlot, manualSpawnAdoptsClipInstances, resetAdoptionTracking, scoreDrivenSlotIds,
} from '../scoreClipAdoption';
import type { MovementInfo } from '../../types/generated/MovementInfo';

// Adoption — « un même slot ne pilote jamais deux fois le même objet ».
// Une instance clip (sc-<clip>) qui apparaît supplante l'instance manuelle
// vivante du même slot (le write-through ramasse la performance en vol) ;
// réciproquement, un tir manuel supplante les instances clip (la console
// est l'override — la boucle reprendra au passage suivant).
const mv = (id: string): MovementInfo =>
  ({ id, name: id, osc_ids: [1], is_preview: false, is_playing: true, track_count: 1 });
const slot = (id: string, movementId: string | null) =>
  ({ id, name: id, movementId }) as never;
const slotClip = (id: string, slotId: string) =>
  ({ id, startMs: 0, ref: { type: 'slot' as const, slotId } }) as never;

describe('adoption — les instances clip supplantent le manuel du même slot', () => {
  beforeEach(() => resetAdoptionTracking());

  it('une instance clip adoptant un slot avec instance manuelle vivante la fade out', () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    clipInstancesAdoptManuals({
      movements: [mv('mv-100'), mv('sc-clip1')],
      clips: [slotClip('clip1', 's1')],
      moveSlots: [slot('s1', 'mv-100')],
      stopMovementWithFade: stop,
    });
    expect(stop).toHaveBeenCalledWith('mv-100', expect.any(Number));
  });

  it('rien à adopter si le slot n\'a pas d\'instance manuelle', () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    clipInstancesAdoptManuals({
      movements: [mv('sc-clip1')],
      clips: [slotClip('clip1', 's1')],
      moveSlots: [slot('s1', null)],
      stopMovementWithFade: stop,
    });
    expect(stop).not.toHaveBeenCalled();
  });

  it('les clips non-slot (panic, cues) n\'adoptent rien', () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    clipInstancesAdoptManuals({
      movements: [mv('sc-clip2')],
      clips: [{ id: 'clip2', startMs: 0, ref: { type: 'panic' } } as never],
      moveSlots: [slot('s1', 'mv-100')],
      stopMovementWithFade: stop,
    });
    expect(stop).not.toHaveBeenCalled();
  });

  it('le suffixe de cycle est résolu — sc-<clip>-0 adopte comme sc-<clip>', () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    clipInstancesAdoptManuals({
      movements: [mv('sc-clip1-2')],
      clips: [slotClip('clip1', 's1')],
      moveSlots: [slot('s1', 'mv-100')],
      stopMovementWithFade: stop,
    });
    expect(stop).toHaveBeenCalledWith('mv-100', expect.any(Number));
  });

  it('le namespace des curseurs additionnels sc~ adopte aussi', () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    clipInstancesAdoptManuals({
      movements: [mv('sc~clip1')],
      clips: [slotClip('clip1', 's1')],
      moveSlots: [slot('s1', 'mv-100')],
      stopMovementWithFade: stop,
    });
    expect(stop).toHaveBeenCalled();
  });

  it('pas de double tir — une adoption engagée ne se répète pas au poll suivant', () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    const args = {
      movements: [mv('mv-100'), mv('sc-clip1')],
      clips: [slotClip('clip1', 's1')],
      moveSlots: [slot('s1', 'mv-100')],
      stopMovementWithFade: stop,
    };
    clipInstancesAdoptManuals(args);
    clipInstancesAdoptManuals(args);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('un move manuel d\'un AUTRE slot n\'est pas adopté', () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    clipInstancesAdoptManuals({
      movements: [mv('mv-100'), mv('mv-200'), mv('sc-clip1')],
      clips: [slotClip('clip1', 's1')],
      moveSlots: [slot('s1', 'mv-100'), slot('s2', 'mv-200')],
      stopMovementWithFade: stop,
    });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledWith('mv-100', expect.any(Number));
  });

  it("une instance clip EN FADE-OUT n'adopte pas — une voix mourante n'a pas d'autorité", () => {
    // Le tir manuel reverse-adopte l'instance clip (fade 0.4s) — mais elle
    // reste dans list_active_moves jusqu'à la fin du fade. Si le poll de
    // réconciliation tombe dans la fenêtre (activation rapide), la voix
    // mourante tuerait le tir manuel à la naissance — l'override console
    // serait mort-né. Régression structurelle mesurée en acte 14.
    const stop = vi.fn().mockResolvedValue(undefined);
    clipInstancesAdoptManuals({
      movements: [mv('mv-100'), mv('sc-clip1')],
      clips: [slotClip('clip1', 's1')],
      moveSlots: [slot('s1', 'mv-100')],
      stopMovementWithFade: stop,
      fadingMoveIds: new Set(['sc-clip1']),
    });
    expect(stop).not.toHaveBeenCalled();
  });

  it('une instance clip fraîche adopte même si une autre voix du slot fade', () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    clipInstancesAdoptManuals({
      movements: [mv('mv-100'), mv('sc-clip1'), mv('sc-clip2')],
      clips: [slotClip('clip1', 's1'), slotClip('clip2', 's1')],
      moveSlots: [slot('s1', 'mv-100')],
      stopMovementWithFade: stop,
      fadingMoveIds: new Set(['sc-clip1']),
    });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledWith('mv-100', expect.any(Number));
  });

});

describe('adoption réciproque — le tir manuel supplante les instances clip', () => {
  it('clipInstancesOfSlot résout les moves clip du slot, cycle compris', () => {
    const movements = [mv('sc-clip1'), mv('sc-clip1-1'), mv('sc-clip2'), mv('mv-100')];
    const clips = [slotClip('clip1', 's1'), slotClip('clip2', 's2')];
    const found = clipInstancesOfSlot('s1', movements, clips);
    expect(found.sort()).toEqual(['sc-clip1', 'sc-clip1-1']);
  });

  it('le tir manuel MARQUE les instances clip supplantées comme fading', () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    const markFading = vi.fn();
    manualSpawnAdoptsClipInstances({
      slotId: 's1',
      movements: [mv('sc-clip1'), mv('sc-clip2'), mv('mv-999')],
      clips: [slotClip('clip1', 's1'), slotClip('clip2', 's1')],
      stopMovementWithFade: stop,
      markFading,
    });
    expect(stop).toHaveBeenCalledTimes(2);
    expect(markFading).toHaveBeenCalledWith('sc-clip1', expect.any(Number));
    expect(markFading).toHaveBeenCalledWith('sc-clip2', expect.any(Number));
  });

});

describe('scoreDrivenSlotIds — quels slots le score joue en ce moment', () => {
  it('une instance clip résout son slot via le document', () => {
    const out = scoreDrivenSlotIds([mv('sc-clip1')], [slotClip('clip1', 's1')]);
    expect([...out]).toEqual(['s1']);
  });

  it('les moves manuels (mv-) ne sont pas du jeu de score', () => {
    const out = scoreDrivenSlotIds([mv('mv-100')], [slotClip('clip1', 's1')]);
    expect(out.size).toBe(0);
  });

  it('le suffixe de cycle résout comme celui du clip nu — sc-<clip>-2', () => {
    const out = scoreDrivenSlotIds([mv('sc-clip1-2')], [slotClip('clip1', 's1')]);
    expect([...out]).toEqual(['s1']);
  });

  it('la variante sc~ (write-through) résout pareil', () => {
    const out = scoreDrivenSlotIds([mv('sc~clip1')], [slotClip('clip1', 's1')]);
    expect([...out]).toEqual(['s1']);
  });

  it('plusieurs clips peuvent jouer le même slot — un seul id en sortie', () => {
    const out = scoreDrivenSlotIds(
      [mv('sc-clip1'), mv('sc-clip2')],
      [slotClip('clip1', 's1'), slotClip('clip2', 's1')],
    );
    expect(out.size).toBe(1);
    expect(out.has('s1')).toBe(true);
  });

  it('les clips non-slot ne produisent rien', () => {
    const out = scoreDrivenSlotIds(
      [mv('sc-clip9')],
      [{ id: 'clip9', startMs: 0, ref: { type: 'panic' } } as never],
    );
    expect(out.size).toBe(0);
  });

  it('une instance clip orpheline (clip absent du document) ne produit rien', () => {
    const out = scoreDrivenSlotIds([mv('sc-inconnu')], [slotClip('clip1', 's1')]);
    expect(out.size).toBe(0);
  });

  it('vide sans movements', () => {
    expect(scoreDrivenSlotIds([], [slotClip('clip1', 's1')]).size).toBe(0);
  });
});
