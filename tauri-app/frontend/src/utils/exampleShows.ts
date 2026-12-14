/// Catalogue des shows exemples livrés (`examples/` à la racine du repo,
/// bundlés à la compilation). Le modal de bienvenue propose le choix parmi
/// eux — avant, seul full-feature-show était chargeable et les cinq shows
/// scénarisés étaient inaccessibles depuis l'app installée.
///
/// Les compteurs slots/cues/tracks sont vérifiés contre le contenu réel
/// des fichiers par store/__tests__/exampleShowsValidation.test.ts — une
/// édition de show qui change ses compteurs casse le test, pas l'affichage.
///
/// Chargement lazy : import.meta.glob éclate chaque show en chunk séparé,
/// seul le show choisi est fetché (les six ensemble pèsent ~520 KB).

import type { ShowFileEnvelope } from '../store/slices/persistenceSlice';

export interface ExampleShowDef {
  /// Nom du fichier dans examples/ — clé du glob.
  file: string;
  /// Titre affiché — le nom de production des running sheets quand il existe.
  title: string;
  /// Une ligne de contexte honnête, tirée des running sheets du manuel.
  blurb: string;
  slots: number;
  cues: number;
  tracks: number;
}

// Ordonnés du plus abordable au plus exigeant — le feature tour reste en
// tête : c'est la démo canonique, seule option historique du modal.
export const EXAMPLE_SHOWS: ExampleShowDef[] = [
  {
    file: 'full-feature-show.hfg',
    title: 'Feature tour',
    blurb: 'Every engine, continuous semantics, spatial FX, poses and a 90 s looped score — the guided tour',
    slots: 38,
    cues: 7,
    tracks: 8,
  },
  {
    file: 'sillage-theatre.hfg',
    title: 'SILLAGE — dance theatre',
    blurb: "60' piece — two performers tracked on stage",
    slots: 5,
    cues: 5,
    tracks: 18,
  },
  {
    file: 'orbe-acousmatique.hfg',
    title: 'ORBE — acousmatic',
    blurb: "20' fixed-work diffusion in a speaker dome",
    slots: 8,
    cues: 6,
    tracks: 24,
  },
  {
    file: 'traverse-multimedia.hfg',
    title: 'TRAVERSE — multimedia',
    blurb: "75' immersive performance — 360° speaker sphere",
    slots: 9,
    cues: 6,
    tracks: 36,
  },
  {
    file: 'grid-dj-spatial.hfg',
    title: 'GRID — DJ set',
    blurb: "90' spatialized club set — live electronic",
    slots: 10,
    cues: 4,
    tracks: 16,
  },
  {
    file: 'conduite-epilogue.hfg',
    title: 'EPILOGUE — full conduite',
    blurb: 'Complete timecoded theatre show — the operator reference',
    slots: 14,
    cues: 19,
    tracks: 24,
  },
];

// Pattern relatif au repo root — vite fs.allow couvre '../..'. Les clés
// générées reprennent le préfixe du pattern tel quel.
const modules = import.meta.glob('../../../../examples/*.hfg', {
  query: '?raw',
  import: 'default',
});

/// Parse l'enveloppe show — throw si le fichier est inconnu ou invalide.
/// Cast de frontière documenté : la validation structurelle réelle est
/// faite dans loadShowEnvelope (validateShowFile + migration), pas ici.
export async function readExampleShow(file: string): Promise<ShowFileEnvelope> {
  const loader = modules[`../../../../examples/${file}`];
  if (!loader) throw new Error(`unknown example show: ${file}`);
  const raw = (await loader()) as string;
  return JSON.parse(raw) as ShowFileEnvelope;
}
