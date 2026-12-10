/// <reference types="vitest/globals" />
/// C1 — consolidation : les shows exemples hand-authored sont des artefacts
/// vivants. Une migration de schéma peut les casser silencieusement (rien ne
/// les chargeait nulle part) — ce test les fait passer par le VRAI chemin de
/// chargement (validateShowFile + validateSections + migration Z2 + replay)
/// et vérifie la cohérence profonde : types de nodes connus, edges intègres,
/// sections présentes.
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useGraphStore, resetStore, setInvokeResponse } from './testHelpers';
// L'union générée est la source de vérité — on la matérialise en Set via
// un import type-only impossible à énumérer, donc on dérive la liste du
// PARAM_SCHEMA + nodes structurels connus.
import { PARAM_SCHEMA } from '../../components/nodeParamSchema';

// vitest tourne avec cwd = racine frontend — examples/ est deux étages au-dessus.
const EXAMPLES_DIR = join(process.cwd(), '..', '..', 'examples') + '/';
const SHOWS = [
  'conduite-epilogue.hfg',
  'full-feature-show.hfg',
  'grid-dj-spatial.hfg',
  'orbe-acousmatique.hfg',
  'sillage-theatre.hfg',
  'traverse-multimedia.hfg',
];

// Types structurels sans params — absents du PARAM_SCHEMA par design.
const STRUCTURAL_TYPES = new Set(['Output', 'Objects', 'Duration', 'Group', 'Frame']);
const knownTypes = new Set<string>([...Object.keys(PARAM_SCHEMA), ...STRUCTURAL_TYPES]);

function readShow(name: string): unknown {
  return JSON.parse(readFileSync(EXAMPLES_DIR + name, 'utf8'));
}

beforeEach(() => {
  resetStore();
  setInvokeResponse('osc_list_mappings', []);
});

describe('shows exemples — validation au chargement (C1)', () => {
  for (const show of SHOWS) {
    it(`${show} — charge par le vrai chemin et peuple le store`, async () => {
      const envelope = readShow(show) as Record<string, unknown>;
      const expectedSlots = (envelope.slots as unknown[]).length;
      const expectedCues = (envelope.cues as unknown[]).length;
      await useGraphStore.getState().loadShowEnvelope(envelope as never);
      // Post-load non vacu : le store reflète le document — slots,
      // cues, graphe. Un load qui avale silencieusement les sections
      // serait un faux vert.
      const st = useGraphStore.getState() as { moveSlots: unknown[]; nodes: unknown[] };
      expect(st.moveSlots.length).toBe(expectedSlots);
      expect(st.nodes.length).toBeGreaterThan(0);
      const { useCuelistStore } = await import('../useCuelistStore');
      expect(useCuelistStore.getState().cues.length).toBe(expectedCues);
    });

    it(`${show} — types de nodes tous connus du schéma actuel`, () => {
      const envelope = readShow(show) as {
        nodes?: Array<{ data?: { type?: string }; type?: string }>;
        globalGraph?: { nodes?: Array<{ data?: { type?: string } }> };
        slots?: Array<{ signalGraph?: { nodes?: Array<{ data?: { type?: string } }> } | null }>;
      };
      const unknown = new Set<string>();
      const check = (n: { data?: { type?: string } } | undefined) => {
        const t = n?.data?.type;
        if (t && !knownTypes.has(t)) unknown.add(t);
      };
      envelope.nodes?.forEach(check);
      envelope.globalGraph?.nodes?.forEach(check);
      for (const slot of envelope.slots ?? []) {
        const g = slot.signalGraph as { nodes?: Array<{ data?: { type?: string } }> } | null | undefined;
        g?.nodes?.forEach(check);
      }
      expect([...unknown]).toEqual([]);
    });

    it(`${show} — edges référencent des nodes existants`, () => {
      const envelope = readShow(show) as {
        nodes?: Array<{ id: string }>;
        edges?: Array<{ source: string; target: string }>;
      };
      const ids = new Set((envelope.nodes ?? []).map((n) => n.id));
      const broken = (envelope.edges ?? []).filter((e) => !ids.has(e.source) || !ids.has(e.target));
      expect(broken).toEqual([]);
    });
  }

  it('les shows v2 portent les sections essentielles', () => {
    for (const show of SHOWS) {
      const envelope = readShow(show) as Record<string, unknown>;
      expect(envelope.format).toBe('stagespace-show');
      expect(envelope.version).toBe(2);
      // slots + cues sont le cœur d'un show jouable — leur absence serait
      // un show vide déguisé.
      expect(Array.isArray(envelope.slots)).toBe(true);
      expect(Array.isArray(envelope.cues)).toBe(true);
    }
  });

  // U1 — discipline des shows de référence : chaque move snapshoté est
  // estampillé du slot qui le produit (rebind exact au recall — sinon les
  // pads deviennent orphelins à chaque cue). Un move intentionnellement
  // buské dans un futur show exigera d'assouplir ce test en connaissance
  // de cause.
  it('chaque move snapshoté porte un slot_id résolvable vers un slot du show', () => {
    for (const show of SHOWS) {
      const envelope = readShow(show) as {
        slots?: Array<{ id: string }>;
        cues?: Array<{ moves?: Array<{ id: string; slot_id?: string }> }>;
      };
      const slotIds = new Set((envelope.slots ?? []).map((s) => s.id));
      for (const cue of envelope.cues ?? []) {
        for (const m of cue.moves ?? []) {
          expect(m.slot_id, `${show} move ${m.id} slot_id`).toBeTruthy();
          expect(slotIds.has(m.slot_id!), `${show} move ${m.id} → slot ${m.slot_id}`).toBe(true);
        }
      }
    }
  });

  // Anti-pourriture du catalogue du welcome modal — les compteurs affichés
  // dans le picker (utils/exampleShows.ts) doivent refléter le contenu
  // réel des fichiers, sinon le menteur c'est l'UI.
  it('le catalogue du welcome modal reflète le contenu réel des shows', async () => {
    const { EXAMPLE_SHOWS } = await import('../../utils/exampleShows');
    // Couverture exhaustive dans les deux sens : chaque fichier livré est
    // dans le picker, chaque entrée du picker pointe un fichier livré.
    expect(EXAMPLE_SHOWS.map((s) => s.file).sort()).toEqual([...SHOWS].sort());
    for (const def of EXAMPLE_SHOWS) {
      const envelope = readShow(def.file) as {
        slots?: unknown[];
        cues?: unknown[];
        tracks?: { manualOscIds?: unknown[] } | unknown[];
      };
      expect(envelope.slots?.length, `${def.file} slots`).toBe(def.slots);
      expect(envelope.cues?.length, `${def.file} cues`).toBe(def.cues);
      // Tracks : un show livré DOIT embarquer sa venue en schéma v2
      // (tracks.manualOscIds) — le fallback sur les trackIds des slots
      // masquerait exactement la régression U2 (conduite-epilogue shipait
      // `tracks: []` vide, injouable tel quel). La forme liste est tolérée
      // au chargement pour les vieux fichiers utilisateurs, pas ici.
      expect(
        !Array.isArray(envelope.tracks) && envelope.tracks != null,
        `${def.file} tracks object-form`,
      ).toBe(true);
      const manualCount = (envelope.tracks as { manualOscIds?: unknown[] })
        ?.manualOscIds?.length ?? 0;
      expect(manualCount, `${def.file} tracks`).toBe(def.tracks);
    }
  });
});
