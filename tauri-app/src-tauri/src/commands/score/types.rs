//! Types wire du séquenceur — `ScoreClip`/`ScoreClipPayload` (résolus
//! frontend), `ScoreTimeline` (état AppState) et `ScoreTimelineState`
//! (snapshot UI). La lecture ne dépend plus de la webview.
use super::curves::CurveTarget;
use crate::commands::merge_commands::move_management::ActivateMoveRequest;
use crate::commands::playback::SetMacroRequest;
use serde::{Deserialize, Serialize};
use stagespace_engines::Cue;
use std::collections::HashMap;
use std::time::Instant;

// ─── S2 — ScoreTimeline : clips multi-pistes exécutés par le backend ───
// Contrairement à la tape (score-fire → dispatch frontend), le timeline
// EXÉCUTE : spawn_move / recall_cue_inner / deactivate directement sur
// Shared — les moves survivent à la mort de la webview, vraie runtime
// truth (docs/score-sequencer.md §S2).

/// Payload résolu d'un clip — le frontend résout les références au
/// `score_timeline_load` (slot → ActivateMoveRequest construit par le
/// même builder que playSlot ; cue → snapshot Cue tel que stocké).
/// La lecture ne dépend alors plus de la webview.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", content = "data")]
pub enum ScoreClipPayload {
    /// Move : spawn à `start` ; `duration_ms` → désactivation auto en
    /// fin de clip (fade = le fade_out du slot).
    Slot {
        request: Box<ActivateMoveRequest>,
        /// Macros spatiales du slot — appliquées au merge au lancement,
        /// comme un play manuel (set_global_macro).
        macros: Option<SetMacroRequest>,
    },
    /// Marqueur cue — recall_cue_inner au timestamp (le flag anti-recall
    /// concurrent est géré par recall_cue_inner lui-même).
    Cue(Box<Cue>),
    /// Tout couper — deactivate_all honor_end_mode (= doStop).
    StopAll,
    /// Panic — deactivate_all sans honorer les fins déclarées (= Esc).
    Panic,
    /// Positions manuelles — `{obj_index → pos}` appliqué au merge,
    /// même chemin que `/stagespace/position` (clip `positions`, issu
    /// du flatten de `cue.manual_positions`). Instantané, persisté
    /// jusqu'à override — sémantique identique à la cue.
    Positions { positions: Vec<(usize, [f64; 3])> },
    /// Pose — rappel d'un preset de positions nommé (design :
    /// docs/position-presets-design.md §6.7). Résolution au fire dans
    /// le scheduler — les poses vivent backend, pas de roundtrip :
    /// la pose est référencée par nom, son contenu courant est lu au
    /// tir (édition de pose = live reference). `mode` :
    /// - `snap` : écritures manuelles instantanées (même chemin que
    ///   `pose_snap` — conversion track→obj au mapping courant)
    /// - `goto` : rampe animée vers la pose (`pose_goto` — oneshot +
    ///   hold + capture-then-clear)
    /// - `morph` : rampe `from_pose` → `name` (`pose_morph` —
    ///   distribution définie par la cible, départ live hors source)
    /// - `duration` = secondes de rampe (goto/morph), `easing` =
    ///   linear/ease_in/ease_out/smooth. Le clip respecte la fenêtre
    ///   timeline comme tout clip move : fin prématurée = la cible
    ///   n'est pas atteinte (cohérent avec les moves).
    Pose {
        name: String,
        mode: String,
        from_pose: Option<String>,
        duration: Option<f64>,
        easing: Option<String>,
    },
    /// Graph de modulation global — compile + hot-swap de la SignalFn
    /// (même chemin que `update_signal_graph`, scope global ; clip
    /// `modGraph`, issu du flatten de `cue.signal_graph`).
    SignalGraph {
        graph: stagespace_engines::GraphJson,
    },
    /// Graph global post-process — build → extract_graph_effects →
    /// compile → swap_post_process_fn + set_graph_effects (+ stratégie
    /// du node Merge en tête de chaîne) : même chemin que `recall_cue`
    /// étape 1 / `update_global_graph`. Restaure la moitié DÉCLARATIVE
    /// des zones/modulations (nodes Zone/Velocity) — disjointe des
    /// tables manuelles `cue.zones`/`cue.channel_modulations` (clip
    /// `postGraph`, issu du flatten de `cue.global_graph`).
    PostGraph {
        graph: stagespace_engines::GraphJson,
    },
    /// Table de règles cinématiques MANUELLES — clear + install (même
    /// chemin que `recall_cue` : `clear_modulations` + `add_modulation`
    /// par règle). La moitié déclarative (nodes Velocity du graphe)
    /// revient via PostGraph — disjoint. Clip `chanMods`, issu du
    /// flatten de `cue.channel_modulations`.
    ChanMods {
        modulations: Vec<stagespace_engines::ChannelModulation>,
    },
    /// Table de zones MANUELLES — clear + install (même chemin que
    /// `recall_cue` : `clear_zones` + `add_zone` par zone). Les zones
    /// sont des contraintes déclaratives évaluées par frame (influence
    /// SDF) — le clip installe la définition, le merge garde l'éval.
    /// Clip `zones`, issu du flatten de `cue.zones`.
    Zones {
        zones: Vec<stagespace_engines::Zone>,
    },
    /// Geste balistique GLOBAL — `gesture(name, strength)` sur tous
    /// les objets émis (même chemin que `/stagespace/gesture` :
    /// explode/converge/orbit/front, vélocité initiale amortie).
    Gesture { name: String, strength: f64 },
    /// Park — `park_object` par objet (fige + exempte des recalls).
    /// Objets en obj_index ; liste vide = no-op (logué).
    Park { objects: Vec<usize> },
    /// Unpark — `unpark_object` par objet ; liste vide = `clear_parked`
    /// (relâche tout — l'événement "release" de fin de section).
    Unpark { objects: Vec<usize> },
    /// Throw — `throw_object(obj, vel)` par objet couvert (grab &
    /// throw balistique, même chemin que `/stagespace/throw`).
    Throw { objects: Vec<usize>, vel: [f64; 3] },
    /// Relâche des positions manuelles — `clear_manual_position` par
    /// objet ; liste vide = `clear_all_manual_positions` (retour au
    /// live pour toutes les reprises opérateur).
    ManualClear { objects: Vec<usize> },
    /// Attention — `attention_focus(obj)` (stase : tout fige sauf
    /// l'objet couvert) ou `attention_release()` quand `obj` est None.
    Attention { obj: Option<usize> },
    /// OSC-out — message OSC arbitraire émis au tir du clip (la lane
    /// `osc` du score : le séquenceur orchestre le show entier —
    /// lumières, vidéo, consoles externes). `target` = "host:port"
    /// explicite ; `None` = la destination OSC du show (le renderer).
    /// Honor `osc_armed` : en dry-run, rien ne part. Les adresses
    /// `/stagespace/*` pointées vers notre propre port d'entrée sont
    /// refusées (boucle show-control).
    OscOut {
        target: Option<String>,
        addr: String,
        args: Vec<OscArg>,
    },
    /// Action live dispatchée au FRONTEND — les verbes de l'opérateur
    /// qui n'ont pas de chemin backend direct : `soundcheck` (arg
    /// start/stop/next/prev), `solo` (arg = oscIndex du slot),
    /// `unsolo`, `view` (arg = atelier/conduite/jeu/score), `cueArm`
    /// (arg = cue_number), `cueGo`. Le score « appuie sur le bouton »
    /// de l'opérateur — le scheduler émet `score-live-action`, l'UI
    /// dispatche vers les mêmes do* que le show-control OSC.
    LiveAction { name: String, arg: Option<String> },
}

/// Argument OSC d'un clip OscOut — untagged : `42` → int, `1.5` →
/// float, `"texte"` → string, `true/false` → bool (le frontend parse
/// le mini-langage `args` du clip).
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum OscArg {
    Int(i64),
    Float(f64),
    Str(String),
    Bool(bool),
}

/// Typage OSC d'une sous-piste d'automation — choisi par lane,
/// détermine le formatage du f64 samplé vers le type wire. `float` =
/// continu canonique (f32) ; `int` = arrondi à l'émission en i32
/// (grandMA/Resolume exigent des int stricts) ; `bool` = seuil à 0.5
/// (sensé avec l'interpolation step). String/blob/timetag ne sont pas
/// automatisables par nature — pas de continu — ils restent du
/// domaine des événements ponctuels.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OscCurveType {
    #[default]
    Float,
    Int,
    Bool,
}

/// Sous-piste d'automation OSC — une adresse keyframée en temps
/// absolu de partition, évaluée au tick du scheduler comme les autres
/// scopes de courbes. La clé dans `osc_curves` est l'adresse seule —
/// mono-arg — au format extensible `/addr#idx` : le jour du multi-arg
/// l'assemblage par index se branche sans migration de données.
#[derive(Debug, Clone, Deserialize)]
pub struct OscAutoLane {
    /// Cible explicite `host:port` — absent/vide = destination OSC du
    /// show (même résolution que les clips ponctuels).
    #[serde(default)]
    pub target: Option<String>,
    #[serde(default)]
    pub value_type: OscCurveType,
    pub keyframes: Vec<ScoreKeyframe>,
}

/// Interpolation d'un segment de courbe — définie sur le keyframe
/// comme dans les DAW : le segment [ce point → suivant) utilise son
/// `interp`. `linear` par défaut (rétrocompatible — les vieux docs
/// sans le champ lisent `linear`). `step` maintient `a.v` jusqu'au
/// keyframe suivant ; `smooth` = smoothstep `f²(3−2f)` (ease in/out
/// sans overshoot). Bezier = extension future (handles par segment).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ScoreInterp {
    #[default]
    Linear,
    Step,
    Smooth,
    /// Cubique de Bézier — les poignées `tin`/`tout` des keyframes
    /// pilotent la tangente. Segment évalué en résolvant x(u)=t.
    Bezier,
}

/// Un keyframe de courbe — `t` en ms. Relatif au début du clip pour
/// les courbes clip-scoped, absolu (début de partition) pour les
/// courbes master. `v` = valeur ABSOLUE du paramètre.
#[derive(Debug, Clone, Deserialize)]
pub struct ScoreKeyframe {
    pub t: u64,
    pub v: f64,
    #[serde(default)]
    pub interp: ScoreInterp,
    /// Poignée entrante `[dt_ms, dv]` — offset relatif au point (dt ≤ 0,
    /// vers la gauche). Utilisée avec la `tout` du keyframe précédent
    /// quand le segment est en interp bezier.
    #[serde(default)]
    pub tin: Option<[f64; 2]>,
    /// Poignée sortante `[dt_ms, dv]` — offset relatif (dt ≥ 0).
    #[serde(default)]
    pub tout: Option<[f64; 2]>,
}

/// Un clip posé sur la timeline — `track` = la lane d'appartenance :
/// le backend applique "un move score à la fois par lane" (un nouveau
/// clip Slot qui démarre coupe le précédent — dernier gagne, comme
/// une console qui reprend la main sur le même canal).
/// Une lane du clip — `obj-<trackId>` pour slot/cue (les pistes sont
/// les objets : un clip multi-objets s'enregistre dans TOUTES ses
/// lanes), `master` pour les markers. `stacked` = mode de la lane :
/// un nouveau clip ne coupe pas les moves actifs qui s'y trouvent.
#[derive(Debug, Clone, Deserialize)]
pub struct ScoreLane {
    pub id: String,
    #[serde(default)]
    pub stacked: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ScoreClip {
    pub id: String,
    /// Lanes occupées — sémantique last-wins exclusive vs stacked par
    /// lane (un move multi-objets est coupé si n'importe laquelle de
    /// ses lanes exclusive reçoit un nouveau clip).
    #[serde(default)]
    pub lanes: Vec<ScoreLane>,
    pub start_ms: u64,
    #[serde(default)]
    pub duration_ms: Option<u64>,
    /// Re-déclenchement périodique — "clip loop" DAW : le clip tire à
    /// `start + k·repeat_every` jusqu'à la fin de sa fenêtre
    /// (`duration_ms`). Distinct du loop_mode du move (trajectoire
    /// interne) : ici chaque itération est un nouveau spawn/pulse —
    /// re-articulation rythmique, pas mouvement continu.
    /// Requiert `duration_ms` (la fenêtre borne les copies).
    #[serde(default)]
    pub repeat_every_ms: Option<u64>,
    /// Fades clip-local (ms) — override des fades de l'animation du
    /// slot. `None` = héritage. fade_out joue en tail : l'EndMove tire
    /// à la fin de la fenêtre et le move s'éteint pendant son fade.
    #[serde(default)]
    pub fade_in_ms: Option<u64>,
    #[serde(default)]
    pub fade_out_ms: Option<u64>,
    /// Courbes clip-scoped (S3 — docs/score-sequencer.md §S3) :
    /// `param` → keyframes (ms relatif au début du clip, valeur
    /// absolue). Évaluées à chaque tick de l'horloge (≤50 ms) et
    /// écrites sur les macros PER-MOVE du worker spawné
    /// (`runtime.macros()` — `MacroScope::PerMove`, lues à chaque
    /// frame) : la valeur seedée du slot reste la base tant que la
    /// courbe ne couvre pas le param. Interpolation linéaire, clamp
    /// aux bornes. Params : speed, scale, yaw/pitch/roll,
    /// offset_x/y/z (= shift_*), radius_scale, height_offset.
    #[serde(default)]
    pub curves: HashMap<String, Vec<ScoreKeyframe>>,
    pub payload: ScoreClipPayload,
}

/// Move score vivant — miroir dans `ScoreTimeline` de l'état autrefois
/// local au thread scheduler. Persiste entre générations : c'est lui
/// qui permet au hot-swap (`score_timeline_update`) de survivre les
/// clips inchangés, et à `stop`/`seek` de distinguer les moves score
/// des moves opérateur.
#[derive(Clone)]
pub struct ActiveMove {
    /// Clip qui a spawné le move (`clip.id`) — la clé du diff hot-swap.
    pub clip_id: String,
    /// Lanes couvertes (cut exclusif + drain au wrap).
    pub lanes: Vec<String>,
    /// fade_out résolu au spawn (clip override ou héritage slot).
    pub fade: f64,
    /// Cible de courbes clip-scoped (macros per-move etc.).
    pub curve: Option<CurveTarget>,
}

/// End-mode d'une courbe de lane absolue — ce qui se passe après le
/// dernier keyframe. `Hold` (défaut, rétrocompatible) : la valeur finale
/// est réécrite à chaque tick, pour toujours — la courbe pilote le
/// paramètre à vie et écrase toute reprise de main opérateur à 50ms.
/// `Release` : passé le dernier keyframe la courbe se tait — le
/// paramètre est RELÂCHÉ, l'opérateur (ou une autre couche) reprend la
/// main sans lutte. La dernière valeur écrite persiste jusqu'à ce qu'on
/// la réécrive — release n'est pas un snap retour (un snap est un saut,
/// l'ennemi en live). Analogie console : release/peg-out.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CurveEnd {
    #[default]
    Hold,
    Release,
}

/// Un curseur de lecture de la partition (S4 poly-temporel — option B,
/// curseurs multiples sur partition partagée). Un curseur EST le
/// triplet horloge varispeed canonique — la mécanique du rebase deux
/// étages est exactement la brique : ré-ancrage atomique à position
/// exacte, jamais de saut.
///
/// `started_at = None` = curseur arrêté. `loop_region` est par curseur
/// — un curseur à 2× qui atteint la fin de boucle reboucle de lui-même,
/// indépendamment des autres (la boucle est une propriété de la
/// LECTURE, pas de la partition).
pub struct ScoreCursor {
    /// Identifiant stable — `"master"` pour le curseur principal
    /// (cursors[0], invariant non-empty). Sert au namespacing des ids
    /// de moves : `sc-<cursor>-<clip>-<iter>`.
    pub id: String,
    /// Base de position — même sémantique qu'avant la migration.
    pub seek_ms: u64,
    pub started_at: Option<Instant>,
    /// Taux varispeed — 1.0 temps réel, slew du chase (maître) ou
    /// vitesse propre du curseur (canon 2×, déphasage 1.01×).
    pub clock_rate: f64,
    /// Boucle de lecture propre au curseur.
    pub loop_region: Option<(u64, u64)>,
    /// Génération propre — bumpée au seek du curseur : son thread meurt
    /// sans emporter les autres (le seek maître reste global via
    /// `ScoreTimeline::generation`).
    pub generation: u64,
    /// Compteur de cycles de boucle — incrémenté à chaque hard-wrap,
    /// jamais remis à zéro (runtime pur, non persisté). Les ids de
    /// moves des passes ≥1 sont suffixés `-c<cycle>` : le re-fire au
    /// début de la boucle ne collisionne jamais avec l'instance du
    /// cycle précédent encore en fade-out (la désactivation du cut
    /// est asynchrone — sans suffixe le spawn était refusé et la
    /// boucle jouait silencieuse dès le second cycle, S5-e). Vivant
    /// dans l'état curseur (pas dans le thread) pour survivre aux
    /// respawns — hot-swap et seeks gardent des ids cohérents,
    /// l'inheritance reste exacte.
    pub cycle: u64,
}

impl ScoreCursor {
    pub fn master() -> Self {
        Self {
            id: "master".to_string(),
            seek_ms: 0,
            started_at: None,
            clock_rate: 1.0,
            loop_region: None,
            generation: 0,
            cycle: 0,
        }
    }
}

/// État de la timeline dans AppState — partition de clips + curseurs
/// de lecture. La partition est UNIQUE (option B) : tous les curseurs
/// lisent le même matériel — éditer la partition modifie toutes les
/// lectures, c'est le sens du canon temporel.
pub struct ScoreTimeline {
    pub clips: Vec<ScoreClip>,
    pub duration_ms: u64,
    /// Curseurs de lecture — invariant : non-vide, `cursors[0]` est le
    /// maître (`id == "master"`). Le maître est le seul évaluateur des
    /// courbes absolues et le seul chasé par le TC (doctrine du design
    /// S4) ; les curseurs additionnels ne tirent que les clips.
    pub cursors: Vec<ScoreCursor>,
    /// Rolling mode (recorder) — tant que vrai, le transport ne meurt
    /// PAS en fin de contenu : le curseur déroule dans le vide, il est
    /// l'horloge visible de la prise. Retombé, la mort naturelle reprend.
    /// Jamais sérialisé — état de session, pas de la partition.
    pub rolling: bool,
    /// Courbes GLOBALFX (S3) — évaluées en temps partition absolu et
    /// écrites sur les macros GLOBALES du merge
    /// (`MergeRuntime::macros()` — `MacroScope::Global`, mêmes chemins
    /// que `/stagespace/macro`). Hold à l'arrêt (dernière valeur
    /// conservée — sémantique console, l'opérateur reprend la main à
    /// tout moment).
    pub global_fx_curves: HashMap<String, Vec<ScoreKeyframe>>,
    /// Courbes MODULATION (S3) — temps absolu, écrites dans la map des
    /// valeurs OSC (`last_by_address`) : le score devient une source
    /// nommée lue par les nodes `SignalOsc` des graphs de modulation
    /// (globale et per-move — même espace d'adresses que l'OSC réel).
    pub modulation_curves: HashMap<String, Vec<ScoreKeyframe>>,
    /// Courbes des lanes OBJET (S3) — temps absolu, `obj_index → param
    /// → keyframes` : `depth` → `set_track_depth`, les autres noms sont
    /// les canaux `SpatialChannel` (gain/spread/distance/presence/yaw/
    /// aperture/lfe) → `set_object_channel`. Vrais paramètres runtime
    /// du merge (jamais dérivés d'un graphe) — matérialisés au flatten
    /// depuis `cue.per_track_depths`/`cue.object_channels`.
    pub object_curves: HashMap<usize, HashMap<String, Vec<ScoreKeyframe>>>,
    /// Courbes de la lane SPATIALFX — temps absolu : `ksmooth` (lissage
    /// cinématique), `zone:<i>:<field>` (patch en place de la zone i —
    /// falloff/strength/enabled), `mod:<src>><ch>[@<obj>][#n]:<field>`
    /// (patch en place de la nième règle matchant la clé — scale/
    /// offset/min/max). Les courbes n'automatisent jamais l'influence
    /// d'une zone (calculée live par le merge) — elles réécrivent la
    /// DÉFINITION de la contrainte.
    pub spatial_fx_curves: HashMap<String, Vec<ScoreKeyframe>>,
    /// Automations de la lane OSC — temps absolu, `adresse → lane`.
    /// Évaluées au tick (~20 Hz) par le maître seul (doctrine S4) et
    /// émises en OSC delta-filtré : un packet ne part que si la valeur
    /// wire a changé (epsilon pour les floats — les plateaux de courbe
    /// ne coûtent rien) ou si le heartbeat ~1 s est dû (un récepteur
    /// redémarré retrouve l'état tenu). End-mode clé `osc:<adresse>`.
    pub osc_curves: HashMap<String, OscAutoLane>,
    /// End-modes des courbes de lanes absolues — clé `<lane>:<param>`
    /// (lane = `globalfx`/`modulation`/`spatialfx`/`obj-<obj_index>`).
    /// Absent = Hold (rétrocompatible). Ne concerne PAS les courbes de
    /// clips — un clip mort n'évalue plus rien, la question n'existe pas.
    pub curve_end_modes: HashMap<String, CurveEnd>,
    /// Moves score actifs : `move_id → ActiveMove` (miroir publié par
    /// le scheduler après chaque événement). Sert au hot-swap
    /// (`score_timeline_update` préserve les moves des clips inchangés),
    /// au `stop`/`seek` (kill ciblé des moves score) et au seeding du
    /// thread respawné.
    pub active: HashMap<String, ActiveMove>,
    /// Génération — stop/load l'incrémente, les sleeps armés s'abortent.
    pub generation: u64,
}

impl ScoreTimeline {
    /// Le curseur maître — lecture. Invariant non-vide maintenu à toute
    /// construction (Default) et interdiction de vider (les commandes
    /// de suppression de curseur protègent l'index 0).
    pub(crate) fn master(&self) -> &ScoreCursor {
        &self.cursors[0]
    }
    pub(crate) fn master_mut(&mut self) -> &mut ScoreCursor {
        &mut self.cursors[0]
    }
}

impl Default for ScoreTimeline {
    fn default() -> Self {
        Self {
            clips: Vec::new(),
            duration_ms: 0,
            cursors: vec![ScoreCursor::master()],
            rolling: false,
            global_fx_curves: HashMap::new(),
            modulation_curves: HashMap::new(),
            object_curves: HashMap::new(),
            spatial_fx_curves: HashMap::new(),
            osc_curves: HashMap::new(),
            curve_end_modes: HashMap::new(),
            active: HashMap::new(),
            generation: 0,
        }
    }
}

/// Position courante d'un curseur en temps partition — LA dérivation
/// canonique, partagée par le report (`timeline_state`) ET le scheduler.
/// `seek_ms + elapsed × clock_rate` : exacte en continu grâce au
/// ré-ancrage atomique (`score_timeline_set_rate` / `score_cursor_rate`).
pub(crate) fn cursor_pos_ms(c: &ScoreCursor) -> u64 {
    let elapsed = c
        .started_at
        .map(|t0| t0.elapsed().as_secs_f64() * 1000.0)
        .unwrap_or(0.0);
    c.seek_ms + (elapsed * c.clock_rate).round() as u64
}

/// Position du curseur maître — raccourci pour les chemins 1-curseur
/// (wire, chase, transport UI : tous ne parlent que du maître).
pub(crate) fn cursor_now_ms(tl: &ScoreTimeline) -> u64 {
    cursor_pos_ms(tl.master())
}

/// Gèle un curseur à sa position exacte (stop/pause du transport) —
/// rebase `seek_ms` AVANT de couper `started_at` : `cursor_pos_ms` ne
/// vaut `seek_ms + elapsed×rate` que tant que l'horloge vit ; gelé sans
/// rebase, le curseur rapporté retombait au DERNIER LOCATE (le point de
/// play) — la pause reculait au lieu de tenir la position. Le compteur
/// de cycle avance : un replay rapide dans la fenêtre de fade ne re-tire
/// pas les ids des instances encore mourantes.
pub(crate) fn freeze_cursor(c: &mut ScoreCursor, duration_ms: u64) {
    c.seek_ms = cursor_pos_ms(c).min(duration_ms);
    c.started_at = None;
    c.cycle += 1;
}

/// Préfixe des ids de moves spawnés par le scheduler score
/// (`sc-<clip_id>` — préfixe posé côté frontend dans `scoreResolve`).
/// Sert au balayage des résidus au play et aux filtres "moves score".
pub(crate) const SCORE_MOVE_PREFIX: &str = "sc-";

/// Snapshot wire d'un curseur — le frontend anime chaque playhead en
/// intégrant localement `cursor_ms × clock_rate` (même mécanique que le
/// curseur maître : ancre poussée aux transitions, intégration locale).
#[derive(Serialize, Clone)]
pub struct ScoreCursorWire {
    pub id: String,
    pub cursor_ms: u64,
    pub clock_rate: f64,
    pub loop_start_ms: Option<u64>,
    pub loop_end_ms: Option<u64>,
}

#[derive(Serialize)]
pub struct ScoreTimelineState {
    pub playing: bool,
    pub cursor_ms: u64,
    pub duration_ms: u64,
    pub len: usize,
    /// Rolling recorder — exposé pour la cohérence multi-fenêtres
    /// (conduite détachée, remote bridge) : un front reconnecté sait
    /// que le transport roule en mode magnétophone.
    pub rolling: bool,
    pub loop_start_ms: Option<u64>,
    pub loop_end_ms: Option<u64>,
    /// Tous les curseurs, maître en tête — playheads superposés (PT3).
    pub cursors: Vec<ScoreCursorWire>,
}

pub(crate) fn timeline_state(tl: &ScoreTimeline) -> ScoreTimelineState {
    ScoreTimelineState {
        playing: tl.master().started_at.is_some(),
        cursor_ms: cursor_now_ms(tl),
        duration_ms: tl.duration_ms,
        len: tl.clips.len(),
        rolling: tl.rolling,
        loop_start_ms: tl.master().loop_region.map(|r| r.0),
        loop_end_ms: tl.master().loop_region.map(|r| r.1),
        cursors: tl
            .cursors
            .iter()
            .map(|c| ScoreCursorWire {
                id: c.id.clone(),
                cursor_ms: cursor_pos_ms(c),
                clock_rate: c.clock_rate,
                loop_start_ms: c.loop_region.map(|r| r.0),
                loop_end_ms: c.loop_region.map(|r| r.1),
            })
            .collect(),
    }
}

/// La timeline a du contenu jouable : au moins un clip ou une courbe
/// non vide (une prise qui n'est qu'une trajectoire enregistrée n'a
/// aucun clip — elle doit pourtant jouer).
pub(crate) fn timeline_has_content(tl: &ScoreTimeline) -> bool {
    let curves = |m: &HashMap<String, Vec<ScoreKeyframe>>| m.values().any(|k| !k.is_empty());
    if !tl.clips.is_empty() {
        return true;
    }
    curves(&tl.global_fx_curves)
        || curves(&tl.modulation_curves)
        || curves(&tl.spatial_fx_curves)
        || tl.osc_curves.values().any(|l| !l.keyframes.is_empty())
        || tl
            .object_curves
            .values()
            .any(|m| m.values().any(|k| !k.is_empty()))
}
