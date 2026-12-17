/// État de sync show — module feuille (aucun import store : les slices
/// l'importent sans créer de cycle). L'orchestration vit dans showSync.ts.

/// Identifie cette instance frontend — un client ignore les événements
/// `show-state-changed` portant son propre id (écho de son propre push).
/// crypto.randomUUID n'existe qu'en secure context (HTTPS/localhost) :
/// la webui servie en HTTP LAN a besoin du fallback.
export const SYNC_CLIENT_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

let lastPushed = '';
let lastApplied = '';
let applying = false;

export const markPushed = (json: string) => {
  lastPushed = json;
};
export const markApplied = (json: string) => {
  lastApplied = json;
};
/// Déjà connu (poussé par nous ou reçu d'un pair) → rien à refaire.
export const isDuplicateSyncContent = (json: string) =>
  json === lastPushed || json === lastApplied;

/// Fenêtre "application d'un snapshot distant" — les mutations qu'elle
/// produit ne doivent PAS être repoussées (boucle d'écho). Une marge de
/// settle couvre les effets post-apply asynchrones (rebind movements,
/// normalize, polls) qui écrivent après endApply et repousseraient un
/// contenu drifté → ping-pong entre clients.
export const beginApply = () => {
  applying = true;
};
let lastApplyEnd = 0;
const APPLY_SETTLE_MS = 1500;
export const endApply = () => {
  applying = false;
  lastApplyEnd = Date.now();
};
export const isApplying = () => applying || Date.now() - lastApplyEnd < APPLY_SETTLE_MS;

/// Champs volatils exclus du comparable : métadonnée de save, états de
/// vue React Flow, bindings runtime, états possédés par le backend ou
/// par la vue opérateur. Ils restent dans l'enveloppe (save/load) mais
/// ne doivent pas décider "contenu différent → repush".
const VOLATILE_KEYS = new Set([
  'savedAt',
  'selected',
  'dragging',
  'measured',
  'positionAbsolute',
  'movementId',
  'lastMovementId',
  'manualPositions', // runtime backend — converge via le poll, pas l'enveloppe
  'selectedTrackIds', // sélection opérateur — vue locale
  'editingSlotId', // focus d'éditeur — vue locale par opérateur
]);

/// Les IDs de nodes/edges embeddassent timestamp + index de
/// matérialisation (`Objects-1795368030462-4`) — chaque client régénère
/// le graphe à l'affichage, donc deux graphes sémantiquement identiques
/// ont des IDs textuels différents. On les remplace par un rang canonique
/// dérivé de la signature de contenu du node.
const MATERIALIZATION_TS = /\d{10,}/g;

function canon(value: unknown, idMap: Map<string, string>): unknown {
  if (typeof value === 'string') {
    return idMap.get(value) ?? value.replace(MATERIALIZATION_TS, '#');
  }
  if (Array.isArray(value)) return value.map((v) => canon(v, idMap));
  if (value && typeof value === 'object') {
    const src = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(src).sort()) {
      if (VOLATILE_KEYS.has(k)) continue;
      out[k] = canon(src[k], idMap);
    }
    // L'id d'une edge embedde les ids de ses extrémités — on la dérive du
    // tuple canonique plutôt que de la chaîne générée.
    if (
      typeof src.id === 'string' &&
      typeof src.source === 'string' &&
      typeof src.target === 'string'
    ) {
      out.id = `e(${out.source},${out.target},${out.sourceHandle ?? ''},${out.targetHandle ?? ''})`;
    }
    return out;
  }
  return value;
}

/// Passe 1 : pour chaque tableau `nodes` trouvé dans l'enveloppe, map
/// node.id → `n<rang>` où le rang = position du node trié par signature
/// de contenu. Deux matérialisations du même graphe donnent le même map.
function buildIdMap(value: unknown, map: Map<string, string>): void {
  if (Array.isArray(value)) {
    for (const v of value) buildIdMap(v, map);
    return;
  }
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    if (Array.isArray(o.nodes)) {
      const sigs = (o.nodes as Array<Record<string, unknown>>)
        .filter((n) => typeof n.id === 'string')
        .map((n) => {
          const { id: _id, ...rest } = n;
          return { id: n.id as string, sig: JSON.stringify(canon(rest, new Map())) };
        })
        .sort((a, b) => a.sig.localeCompare(b.sig));
      sigs.forEach((s, i) => map.set(s.id, `n${i}`));
      return; // les nodes eux-mêmes sont déjà traités via sigs
    }
    for (const k of Object.keys(o)) buildIdMap(o[k], map);
  }
}

/// Sérialisation canonique d'une enveloppe : ordre de clés stable, champs
/// volatils exclus, IDs de matérialisation renumérotés par signature.
/// Deux UIs avec le même show produisent le même comparable — sinon la
/// dédup casse et chaque apply repousse une version "driftée" (ping-pong).
export function envelopeComparable(env: unknown): string {
  const idMap = new Map<string, string>();
  buildIdMap(env, idMap);
  let target = env;
  // `macros` top-level = macros global, modulées en runtime par le signal
  // graph (SignalOut → yaw…) — vérité = commandes backend, pas le contenu
  // du show. Les `slot.macros` par-move restent dans le comparable
  // (contenu authoring), d'où l'exclusion au niveau racine seulement.
  if (env && typeof env === 'object' && 'macros' in env) {
    const { macros: _macros, ...rest } = env as Record<string, unknown>;
    target = rest;
  }
  return JSON.stringify(canon(target, idMap));
}

/// S8 — « ce client connaît le score » : le doc ne persiste pas en
/// localStorage, donc un boot part d'un emptyDoc qui n'est PAS une
/// vérité — pousser cette enveloppe empoisonnerait le snapshot de tous
/// les clients (partition détruite par une page bootée trop vite, race
/// constatée au roadtrip acte 8). Le flag bascule dès qu'un document
/// transite par le store — load fichier, apply d'un pull, ou édition
/// locale : à partir de là le client est une source honnête.
let scoreKnown = false;
export const markScoreKnown = () => {
  scoreKnown = true;
};
export const isScoreKnown = () => scoreKnown;

/// Enveloppe à pousser — sans la section score tant que ce client n'en
/// a jamais connue une, et sans les clés différées (tranche B : elles
/// sont stale par construction tant que la déferral n'est pas résorbée).
/// L'omission est sûre des deux côtés : l'apply ignore une clé absente
/// (garde persistenceSlice) et le backend conserve la dernière version
/// connue de toute clé omise (merge set_show_snapshot généralisé à
/// toutes les sections en tranche B — top-level, sans fusion profonde).
export function envelopeForSyncPush<T extends { score?: unknown }>(envelope: T, known: boolean): T {
  const strip = new Set(deferredKeys);
  if (!known) strip.add('score');
  if (strip.size === 0) return envelope;
  const copy = { ...envelope } as Record<string, unknown>;
  let touched = false;
  for (const k of strip) {
    if (k in copy) {
      delete copy[k];
      touched = true;
    }
  }
  return (touched ? copy : envelope) as T;
}

/// Sérialisation canonique d'une valeur quelconque — même pipeline que
/// l'enveloppe complète (clés triées, volatils exclus, ids renumérotés).
/// Sert au diff par section de la sync section-aware (tranche B) :
/// `undefined` sérialise en `undefined` — l'appelant normalise.
export function canonValue(value: unknown): string | undefined {
  const idMap = new Map<string, string>();
  buildIdMap(value, idMap);
  return JSON.stringify(canon(value, idMap));
}

/// Sérialisation canonique de la SEULE section score — même pipeline que
/// l'enveloppe complète (clés triées, volatils exclus). Sert au test de
/// staleness du read-before-write : la comparaison porte sur le contenu,
/// pas sur les références ni l'ordre des clés.
export function canonScore(score: unknown): string {
  return canonValue(score) ?? 'null';
}

/// Read-before-write (bug « stop all écrase le score ») — la section score
/// du snapshot telle que CE client l'a vue la dernière fois (pull appliqué
/// ou push accepté), canonique. `null` = jamais synchronisé. Au push, si la
/// section remote diffère de cette baseline, un pair a écrit depuis — le
/// client est stale : il doit omettre la section plutôt que l'écraser.
let lastSyncedScore: string | null = null;
export const markScoreSynced = (canonJson: string | null) => {
  lastSyncedScore = canonJson;
};
export const getLastSyncedScore = () => lastSyncedScore;

/// Trigger hygiène — une écriture PASSIVE (miroir d'un broadcast live:state,
/// relecture localStorage d'un pair, vérité backend remontée par le poll)
/// n'est pas une édition locale : elle ne doit pas armer le push. Sans ça,
/// le simple fait d'être connecté générait des mutations de « contenu » dans
/// les clients secondaires — le déclencheur silencieux de l'empoisonnement.
/// La mutation passive voyage de toute façon dans la prochaine enveloppe
/// poussée pour une vraie édition — rien n'est perdu.
let passiveDepth = 0;
export const isPassiveWrite = () => passiveDepth > 0;
export function runPassiveWrite<T>(fn: () => T): T {
  passiveDepth += 1;
  try {
    return fn();
  } finally {
    passiveDepth -= 1;
  }
}

/// Déferral de sync section-aware (tranche B) — en cours de jeu, les
/// sections non live-safe modifiées sont différées au retour du silence
/// plutôt que bloquer toute la convergence. Tant qu'une section est
/// différée, la copie locale en est stale PAR CONSTRUCTION : elle est
/// omise des pushes (même sémantique que l'omission score — absence
/// d'opinion, le merge backend conserve l'autoritaire), sinon la
/// tranche créerait son propre vecteur de poison.
/// Module feuille — les clés d'enveloppe couvertes par section sont
/// passées par l'appelant (syncSections connaît la table, pas ici).
let deferredKeys = new Set<string>();
export const markSectionsDeferred = (envelopeKeys: string[]) => {
  for (const k of envelopeKeys) deferredKeys.add(k);
};
export const clearDeferredSections = () => {
  deferredKeys = new Set();
};
export const hasDeferredSections = () => deferredKeys.size > 0;
export const getDeferredKeys = () => new Set(deferredKeys);
