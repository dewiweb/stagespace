/// Parser de la console à commandes (design note COMMAND §3) — pur,
/// sans accès aux stores : il valide la syntaxe et l'arithmétie des
/// verbes, jamais l'existence des cibles (le patch, les cues et les
/// poses sont du vivant — validation à la dispatch).
///
/// Grammaire : [entité cible] verbe [args] — cible absente = sélection
/// courante ; `trk <range>` sans verbe = geste de sélection pure ;
/// `cue <n>` sans verbe = arm (la sélection console des cues).

export type EntityKind = 'trk' | 'cue' | 'pose' | 'slot' | 'zone' | 'mod';

export interface ParsedCommand {
  entity?: EntityKind;
  /// number[] = range d'ids (trk/slot/cue numériques) ; string = nom
  /// (cue/pose entre guillemets ou mot nu).
  target?: number[] | string;
  verb?: string;
  args: (number | string)[];
  /// trk range nu → sélection ; cue cible nue → arm.
  selectOnly: boolean;
}

export type ParseResult =
  | { ok: true; command: ParsedCommand }
  | { ok: false; error: string };

interface ArgSpec { min: number; max: number }

/// Tables de verbes — une entrée = arité min/max. L'arithmétie est
/// validée au parse ; la sémantique (existence des cibles) à la dispatch.
export const TRK_VERBS: Record<string, ArgSpec> = {
  pos: { min: 3, max: 3 },
  park: { min: 0, max: 0 },
  unpark: { min: 0, max: 0 },
  release: { min: 0, max: 0 },
  origin: { min: 0, max: 0 },
  throw: { min: 3, max: 3 },
  attention: { min: 0, max: 0 },
};

const CUE_TARGET_VERBS: Record<string, ArgSpec> = {
  arm: { min: 0, max: 0 },
  recall: { min: 0, max: 1 }, // fade optionnel
};

const CUE_BARE_VERBS: Record<string, ArgSpec> = {
  go: { min: 0, max: 0 },
  next: { min: 0, max: 0 },
  prev: { min: 0, max: 0 },
};

const POSE_TARGET_VERBS: Record<string, ArgSpec> = {
  snap: { min: 0, max: 0 },
  goto: { min: 0, max: 1 }, // durée optionnelle
  morph: { min: 1, max: 1 },
  // Maintenance d'entité — même esprit que le `update` nu des cues :
  // capturer l'état courant dans l'entité nommée.
  update: { min: 0, max: 0 },
  duplicate: { min: 0, max: 0 },
  delete: { min: 0, max: 0 },
};

const SLOT_VERBS: Record<string, ArgSpec> = {
  play: { min: 0, max: 0 },
  stop: { min: 0, max: 0 },
  solo: { min: 0, max: 0 },
};

/// zone/mod partagent la même arithmétique — entités tenues adressables
/// par nom (ou index 1-based, doctrine cue) : release/delete.
export const HELD_ENTITY_VERBS: Record<string, ArgSpec> = {
  release: { min: 0, max: 0 },
  delete: { min: 0, max: 0 },
};

export const GLOBAL_VERBS: Record<string, ArgSpec> = {
  go: { min: 0, max: 0 },
  clear: { min: 0, max: 1 }, // `clear clear` = portée maximale (idiome du verbe doublé)
  disarm: { min: 0, max: 0 },
  attention: { min: 0, max: 0 }, // nu = off déterministe ; le focus exige `trk N attention`
  stop: { min: 0, max: 0 },
  panic: { min: 0, max: 0 },
  unsolo: { min: 0, max: 0 },
  update: { min: 0, max: 0 },
  front: { min: 0, max: 0 },
  store: { min: 0, max: 1 },
  explode: { min: 0, max: 1 },
  converge: { min: 0, max: 1 },
  orbit: { min: 0, max: 1 },
  spatial: { min: 1, max: 1 },
  macro: { min: 2, max: 2 },
  soundcheck: { min: 0, max: 1 },
};

interface Token { text: string; quoted: boolean }

/// Tokenize en respectant les guillemets doubles — un nom à espaces
/// est un seul token ("Duo + halo"). Erreur sur guillemet non fermé.
function tokenize(input: string): Token[] | string {
  const tokens: Token[] = [];
  let cur = '';
  let quoted = false;
  let inQuote = false;
  let started = false;
  for (const ch of input) {
    if (inQuote) {
      if (ch === '"') { inQuote = false; } else { cur += ch; }
      continue;
    }
    if (ch === '"') { inQuote = true; started = true; quoted = true; continue; }
    if (/\s/.test(ch)) {
      if (started || cur) { tokens.push({ text: cur, quoted }); cur = ''; quoted = false; started = false; }
      continue;
    }
    cur += ch;
    started = true;
  }
  if (inQuote) return 'unterminated quote';
  if (started || cur) tokens.push({ text: cur, quoted });
  return tokens;
}

/// Parse une range `1+3-5` — '+' ajoute, '-'/'thru' expand depuis le
/// dernier nombre ajouté. Les connecteurs peuvent être embarqués dans
/// le token (1+3) ou des tokens séparés (1 + 3). Les ids sont des
/// entiers positifs — jamais de négatifs en position de range.
function parseRangeTokens(tokens: Token[], start: number): { ids: number[]; next: number } | null {
  // Préjointure — les tokens consécutifs de soupe numérique (chiffres,
  // +/-, thru) forment UNE chaîne de range, que les connecteurs soient
  // embarqués (`1+3`) ou espacés (`1 + 3`, `1 thru 3`). Positions de
  // range uniquement : les ids sont positifs, jamais d'ambiguïté avec
  // les coordonnées négatives des args.
  let j = start;
  let joined = '';
  while (j < tokens.length && !tokens[j].quoted && /^(thru|[+\-\d]+)$/i.test(tokens[j].text)) {
    joined += tokens[j].text.replace(/thru/gi, '-');
    j++;
  }
  if (!joined) return null;
  const parts = joined.match(/\d+|[+-]/g);
  if (!parts || parts.join('') !== joined) return null;
  const ids: number[] = [];
  let pendingOp: '+' | '-' | null = null;
  let expectNum = true;
  for (const p of parts) {
    if (p === '+' || p === '-') {
      if (expectNum) return null; // commence par un connecteur ou double connecteur
      pendingOp = p as '+' | '-';
      expectNum = true;
      continue;
    }
    const n = parseInt(p, 10);
    if (!Number.isInteger(n) || n < 1) return null;
    if (pendingOp === '-' && ids.length > 0) {
      const from = ids[ids.length - 1];
      for (let k = Math.min(from, n); k <= Math.max(from, n); k++) if (!ids.includes(k)) ids.push(k);
    } else if (!ids.includes(n)) {
      ids.push(n);
    }
    pendingOp = null;
    expectNum = false;
  }
  if (expectNum) return null; // range ouverte (`1+`)
  return { ids, next: j };
}

const err = (error: string): ParseResult => ({ ok: false, error });

function parseArgs(tokens: Token[], start: number, spec: ArgSpec): { args: (number | string)[] } | { error: string } {
  const rest = tokens.slice(start);
  if (rest.length < spec.min) return { error: `missing arguments — ${spec.min} expected` };
  if (rest.length > spec.max) return { error: `too many arguments — ${spec.max} max` };
  const args: (number | string)[] = rest.map((t) => {
    const n = Number(t.text);
    return !t.quoted && t.text !== '' && !Number.isNaN(n) ? n : t.text;
  });
  return { args };
}

export function parseCommand(input: string): ParseResult {
  const tokens = tokenize(input.trim());
  if (typeof tokens === 'string') return err(tokens);
  if (tokens.length === 0) return err('empty command');
  const cmd: ParsedCommand = { args: [], selectOnly: false };
  const head = tokens[0].text.toLowerCase();

  // ── Entités ─────────────────────────────────────────────
  if (head === 'trk') {
    cmd.entity = 'trk';
    const range = parseRangeTokens(tokens, 1);
    if (!range) return err('trk expects a target — e.g. trk 1+3-5');
    cmd.target = range.ids.sort((a, b) => a - b);
    if (range.next >= tokens.length) { cmd.selectOnly = true; return { ok: true, command: cmd }; }
    const v = tokens[range.next].text.toLowerCase();
    const spec = TRK_VERBS[v];
    if (!spec) return err(`unknown trk verb '${tokens[range.next].text}' — pos/park/unpark/release/origin/throw/attention`);
    const args = parseArgs(tokens, range.next + 1, spec);
    if ('error' in args) return err(`trk ${v}: ${args.error}`);
    cmd.verb = v;
    cmd.args = args.args;
    return { ok: true, command: cmd };
  }

  if (head === 'cue') {
    cmd.entity = 'cue';
    if (tokens.length < 2) return err('cue expects a target or verb — cue 4 arm · cue go');
    const t1 = tokens[1];
    const bare = CUE_BARE_VERBS[t1.text.toLowerCase()];
    if (bare && !t1.quoted) {
      const args = parseArgs(tokens, 2, bare);
      if ('error' in args) return err(`cue ${t1.text}: ${args.error}`);
      cmd.verb = t1.text.toLowerCase();
      cmd.args = args.args;
      return { ok: true, command: cmd };
    }
    // Cible : range numérique ou nom (guillemets ou mot nu)
    if (t1.quoted || Number.isNaN(Number(t1.text)) || t1.text === '') {
      cmd.target = t1.text;
      if (tokens.length < 3) return err(`cue '${t1.text}' — verb missing (arm/recall)`);
    } else {
      const range = parseRangeTokens(tokens, 1);
      if (!range) return err('cue target malformed');
      cmd.target = range.ids;
      if (range.next >= tokens.length) { cmd.selectOnly = true; return { ok: true, command: cmd }; }
      if (tokens[range.next].text.toLowerCase() === 'go') {
        return err('go takes no target — use recall for a specific cue (cue 4 recall)');
      }
      const v = tokens[range.next].text.toLowerCase();
      const spec = CUE_TARGET_VERBS[v];
      if (!spec) return err(`unknown cue verb '${tokens[range.next].text}' — arm/recall/go/next/prev`);
      const args = parseArgs(tokens, range.next + 1, spec);
      if ('error' in args) return err(`cue ${v}: ${args.error}`);
      cmd.verb = v;
      cmd.args = args.args;
      return { ok: true, command: cmd };
    }
    // Cible nommée — la suite est le verbe
    const v = tokens[2].text.toLowerCase();
    const spec = CUE_TARGET_VERBS[v];
    if (!spec) return err(`unknown cue verb '${tokens[2].text}' — arm/recall`);
    const args = parseArgs(tokens, 3, spec);
    if ('error' in args) return err(`cue ${v}: ${args.error}`);
    cmd.verb = v;
    cmd.args = args.args;
    return { ok: true, command: cmd };
  }

  if (head === 'pose') {
    cmd.entity = 'pose';
    if (tokens.length < 2) return err('pose expects a name or capture — pose mesh snap');
    const t1 = tokens[1].text.toLowerCase();
    if (t1 === 'capture' && !tokens[1].quoted) {
      // capture [nom] — le nom est un argument, pas une cible
      const rest = tokens.slice(2);
      if (rest.length > 1) return err('pose capture: one name max — quote multi-word names');
      cmd.verb = 'capture';
      cmd.args = rest.length ? [rest[0].text] : [];
      return { ok: true, command: cmd };
    }
    cmd.target = tokens[1].text;
    if (tokens.length < 3) return err(`pose '${tokens[1].text}' — verb missing (snap/goto/morph/update/duplicate/delete)`);
    const v = tokens[2].text.toLowerCase();
    const spec = POSE_TARGET_VERBS[v];
    if (!spec) return err(`unknown pose verb '${tokens[2].text}' — snap/goto/morph/update/duplicate/delete`);
    const args = parseArgs(tokens, 3, spec);
    if ('error' in args) return err(`pose ${v}: ${args.error}`);
    cmd.verb = v;
    cmd.args = args.args;
    return { ok: true, command: cmd };
  }

  if (head === 'slot') {
    cmd.entity = 'slot';
    const range = parseRangeTokens(tokens, 1);
    if (!range) return err('slot expects a number — slot 3 play');
    cmd.target = range.ids;
    if (range.next >= tokens.length) return err('slot verb missing — play/stop/solo');
    const v = tokens[range.next].text.toLowerCase();
    const spec = SLOT_VERBS[v];
    if (!spec) return err(`unknown slot verb '${tokens[range.next].text}' — play/stop/solo`);
    const args = parseArgs(tokens, range.next + 1, spec);
    if ('error' in args) return err(`slot ${v}: ${args.error}`);
    cmd.verb = v;
    cmd.args = args.args;
    return { ok: true, command: cmd };
  }

  if (head === 'zone' || head === 'mod') {
    cmd.entity = head;
    const kind = head;
    if (tokens.length < 2) return err(`${kind} expects a target — ${kind} sphere release · ${kind} 2 delete`);
    const t1 = tokens[1];
    let verbAt: number;
    if (t1.quoted || Number.isNaN(Number(t1.text)) || t1.text === '') {
      cmd.target = t1.text;
      verbAt = 2;
    } else {
      const range = parseRangeTokens(tokens, 1);
      if (!range) return err(`${kind} target malformed`);
      cmd.target = range.ids;
      verbAt = range.next;
    }
    if (verbAt >= tokens.length) {
      return err(`${kind} target — verb missing (release/delete) ; la sélection pure est réservée à trk/cue`);
    }
    const v = tokens[verbAt].text.toLowerCase();
    const spec = HELD_ENTITY_VERBS[v];
    if (!spec) return err(`unknown ${kind} verb '${tokens[verbAt].text}' — release/delete`);
    const args = parseArgs(tokens, verbAt + 1, spec);
    if ('error' in args) return err(`${kind} ${v}: ${args.error}`);
    cmd.verb = v;
    cmd.args = args.args;
    return { ok: true, command: cmd };
  }

  // ── Verbes globaux d'abord — `attention` existe dans les deux tables
  // (trk = focus ciblé, global = off) ; la forme nue est le off
  // déterministe, indépendant de la sélection (H3).
  if (GLOBAL_VERBS[head]) {
    const spec = GLOBAL_VERBS[head];
    const args = parseArgs(tokens, 1, spec);
    if ('error' in args) return err(`${head}: ${args.error}`);
    if (head === 'clear' && args.args.length && args.args[0] !== 'clear') {
      return err(`clear '${args.args[0]}' — seul 'clear clear' (verbe doublé) a un sens`);
    }
    cmd.verb = head;
    cmd.args = args.args;
    return { ok: true, command: cmd };
  }

  // ── Verbes trk nus (cible = sélection courante) ─────────
  if (TRK_VERBS[head]) {
    const spec = TRK_VERBS[head];
    const args = parseArgs(tokens, 1, spec);
    if ('error' in args) return err(`${head}: ${args.error}`);
    cmd.verb = head;
    cmd.args = args.args;
    return { ok: true, command: cmd };
  }

  return err(`unknown command '${tokens[0].text}' — trk/cue/pose/slot or a verb (go, store, clear…)`);
}
