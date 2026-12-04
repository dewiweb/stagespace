//! Overrides opérateur + canaux spatiaux + zones — extrait de mod.rs (Phase 4).
//! track/manual positions, park, object_channels, modulations, zones, graph_effects.

use super::*;

impl MergeRuntime {
    /// Définit les origines déclarées — **clés en track_id** (= osc_id,
    /// espace opérateur : import .hol, /stagespace/trackpos). Le stockage
    /// suit l'identité de l'objet ; les lectures résolvent obj→track_id
    /// via le mapping `osc_ids` courant (`track_pos_for_obj`).
    pub fn set_track_positions(&self, positions: HashMap<u32, [f64; 3]>) {
        *self
            .track_positions
            .write()
            .unwrap_or_else(|e| e.into_inner()) = Arc::new(positions);
    }

    /// Définit l'origine d'UNE track — clé en **track_id** (espace
    /// opérateur) — merge dans la map existante (contrairement à
    /// set_track_positions qui remplace tout : un set unitaire par OSC
    /// ne doit pas effacer les autres origines).
    pub fn set_track_position(&self, track: u32, pos: [f64; 3]) {
        let mut map = (**self
            .track_positions
            .read()
            .unwrap_or_else(|e| e.into_inner()))
        .clone();
        map.insert(track, pos);
        *self
            .track_positions
            .write()
            .unwrap_or_else(|e| e.into_inner()) = Arc::new(map);
    }

    /// Positions d'origine des tracks — **clés en track_id** (espace
    /// opérateur) — pour panic hors-.hol : les origines posées par
    /// /stagespace/trackpos ou l'import .hol sont la vérité, pas un
    /// (0,0,0) en dur.
    pub fn track_positions(&self) -> HashMap<u32, [f64; 3]> {
        (**self
            .track_positions
            .read()
            .unwrap_or_else(|e| e.into_inner()))
        .clone()
    }

    /// Définit une position manuelle pour un objet (pour ManualPosition)
    pub fn set_manual_position(&self, obj_index: usize, pos: [f64; 3]) {
        self.manual_positions
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .insert(obj_index, pos);
        // Une reprise fraîche annule le fade de release éventuel — le
        // fade n'est qu'une transition vers la liberté, la re-saisie
        // reprend la main instantanément (sinon la frame d'après le
        // fade écraserait la position que l'opérateur vient de poser).
        self.release_fades
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&obj_index);
        // Une reprise manuelle fraîche remplace un hold éventuel — le
        // manuel n'est plus « seedé par le park » : unpark ne doit pas
        // effacer une position que l'opérateur a posée en connaissance.
        self.held_objects
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&obj_index);
        self.park_frozen
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&obj_index);
    }

    /// Position manuelle d'un objet (None = pas de reprise manuelle) —
    /// sert au soundcheck pour restaurer la position avant le ping.
    pub fn manual_position(&self, obj_index: usize) -> Option<[f64; 3]> {
        self.manual_positions
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .get(&obj_index)
            .copied()
    }

    /// Toutes les positions manuelles — le frontend synchronise son cache
    /// depuis cette vérité backend (OSC /position, hold, tape, attention…
    /// n'atteignent jamais le store frontend autrement).
    pub fn manual_positions(&self) -> HashMap<usize, [f64; 3]> {
        self.manual_positions
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    /// Efface la position manuelle pour un objet — fade-poursuite si
    /// l'objet est animé (arrêté owner, reboot viewer) : au lieu du snap
    /// vers la position du move, l'objet rejoint le flux par interpolation
    /// vers la cible live réévaluée chaque frame. Le seed ne se pose QUE
    /// si un move couvre l'objet — sur objet idle il n'y a pas de cible
    /// mouvante, le release garde son comportement (revert aux origines).
    pub fn clear_manual_position(&self, obj_index: usize) {
        let released = self
            .manual_positions
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&obj_index);
        if let Some(pos) = released {
            let animated = self
                .active_moves
                .read()
                .unwrap_or_else(|e| e.into_inner())
                .values()
                .any(|st| st.is_active && !st.is_preview && st.track_indices.contains(&obj_index));
            if animated {
                self.release_fades
                    .write()
                    .unwrap_or_else(|e| e.into_inner())
                    .insert(
                        obj_index,
                        ReleaseFade {
                            start: pos,
                            t0: std::time::Instant::now(),
                        },
                    );
            } else {
                self.release_fades
                    .write()
                    .unwrap_or_else(|e| e.into_inner())
                    .remove(&obj_index);
            }
        }
        self.held_objects
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&obj_index);
        // Un clear explicite lève le hold du park mais garde la protection
        // recall (parked_objects) — l'opérateur peut relâcher la position
        // sans perdre l'exclusion du recall.
        self.park_frozen
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&obj_index);
    }

    /// Efface toutes les positions manuelles — sauf celles seedées par le
    /// park : un clear-all/clear-overrides ne libère pas un park (sémantique
    /// console : le park survit à l'arm et aux overrides globaux).
    pub fn clear_all_manual_positions(&self) {
        // Reset global = instantané (panic/clear-overrides exigent
        // l'immédiateté) — les fades de release n'ont pas lieu d'être.
        self.release_fades
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
        let park = self
            .park_frozen
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        let mut manual = self
            .manual_positions
            .write()
            .unwrap_or_else(|e| e.into_inner());
        manual.retain(|obj, _| park.contains(obj));
        drop(manual);
        self.held_objects
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
    }

    /// Définit un canal spatial étendu pour un objet (gain, spread, distance,
    /// presence, yaw, aperture, lfe — envoyé en OSC en plus de la position)
    pub fn set_object_channel(
        &self,
        obj_index: usize,
        channel: crate::osc_sender::SpatialChannel,
        value: f64,
    ) {
        self.object_channels
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .entry(obj_index)
            .or_default()
            .set(channel, value);
    }

    /// Efface un canal spatial pour un objet (None = tous les canaux de l'objet)
    pub fn clear_object_channel(
        &self,
        obj_index: usize,
        channel: Option<crate::osc_sender::SpatialChannel>,
    ) {
        let mut channels = self
            .object_channels
            .write()
            .unwrap_or_else(|e| e.into_inner());
        match channel {
            Some(ch) => {
                if let Some(entry) = channels.get_mut(&obj_index) {
                    entry.clear(ch);
                    if entry.is_empty() {
                        channels.remove(&obj_index);
                    }
                }
            }
            None => {
                channels.remove(&obj_index);
            }
        }
        drop(channels);
        // L'entité détruite emporte sa marque tenue (comme remove_zone).
        let mut held = self
            .held_channels
            .write()
            .unwrap_or_else(|e| e.into_inner());
        match channel {
            Some(ch) => {
                held.remove(&(obj_index, ch));
            }
            None => {
                held.retain(|(o, _)| *o != obj_index);
            }
        }
    }

    /// Marque une paire (objet, canal) comme TENUE — touch = hold, décidé
    /// par la couche IPC opérateur (chantier CONSOLE, décision owner :
    /// épingler un canal est le même geste que sculpter une zone).
    pub fn mark_channel_held(&self, obj_index: usize, channel: crate::osc_sender::SpatialChannel) {
        self.held_channels
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .insert((obj_index, channel));
    }

    /// Clés des paires tenues — dominance au recall + exposition wire.
    pub fn held_channel_keys(&self) -> Vec<(usize, crate::osc_sender::SpatialChannel)> {
        self.held_channels
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .copied()
            .collect()
    }

    /// Une paire est-elle tenue ?
    pub fn is_channel_held(
        &self,
        obj_index: usize,
        channel: crate::osc_sender::SpatialChannel,
    ) -> bool {
        self.held_channels
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .contains(&(obj_index, channel))
    }

    /// Libère une paire tenue — release explicite, seul chemin de sortie
    /// de l'état tenu hors capture/panic (comme zones/modulations).
    pub fn release_channel(
        &self,
        obj_index: usize,
        channel: crate::osc_sender::SpatialChannel,
    ) -> bool {
        self.held_channels
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&(obj_index, channel))
    }

    /// Clear sélectif pour le recall de cue : efface les canaux non tenus
    /// (remplacés par le snapshot) mais préserve les paires tenues — le
    /// programmer domine la playback (même modèle que les zones).
    pub fn clear_object_channels_keep_held(&self) {
        let held: std::collections::HashSet<_> = self
            .held_channels
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        let mut channels = self
            .object_channels
            .write()
            .unwrap_or_else(|e| e.into_inner());
        let keys: Vec<usize> = channels.keys().copied().collect();
        for obj in keys {
            if let Some(entry) = channels.get_mut(&obj) {
                for ch in entry.channels() {
                    if !held.contains(&(obj, ch)) {
                        entry.clear(ch);
                    }
                }
                if entry.is_empty() {
                    channels.remove(&obj);
                }
            }
        }
    }

    /// Efface tous les canaux spatiaux de tous les objets
    /// Parke un objet — HOLD à sa dernière position canonique émise +
    /// protection recall (sémantique Park des consoles : valeur figée,
    /// les cues n'y touchent pas). Le hold passe par manual_positions
    /// tracé dans `park_frozen` pour ne jamais effacer une reprise
    /// opérateur à l'unpark.
    pub fn park_object(&self, obj: usize) {
        self.parked_objects
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .insert(obj);
        let pos = self
            .last_canonical_positions
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .get(&obj)
            .copied()
            .or_else(|| {
                let ids = self.osc_ids.read().unwrap_or_else(|e| e.into_inner());
                let tp = self
                    .track_positions
                    .read()
                    .unwrap_or_else(|e| e.into_inner());
                crate::merge_runtime::state_ops::track_pos_for_obj(&tp, &ids, obj).copied()
            });
        if let Some(p) = pos {
            self.manual_positions
                .write()
                .unwrap_or_else(|e| e.into_inner())
                .insert(obj, p);
            self.park_frozen
                .write()
                .unwrap_or_else(|e| e.into_inner())
                .insert(obj);
        }
    }

    pub fn unpark_object(&self, obj: usize) {
        self.parked_objects
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&obj);
        // Ne retire la position figée QUE si le park l'a écrite — une
        // reprise opérateur posée depuis survit à l'unpark.
        if self
            .park_frozen
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&obj)
        {
            self.manual_positions
                .write()
                .unwrap_or_else(|e| e.into_inner())
                .remove(&obj);
        }
    }

    pub fn parked_objects(&self) -> HashSet<usize> {
        self.parked_objects
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    /// Efface le park de tous les objets (panic / nouveau show) — libère
    /// aussi les holds que le park a seedés (mais pas les reprises
    /// opérateur, qui ne sont pas dans park_frozen).
    pub fn clear_parked(&self) {
        self.parked_objects
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
        let seeded =
            std::mem::take(&mut *self.park_frozen.write().unwrap_or_else(|e| e.into_inner()));
        let mut manual = self
            .manual_positions
            .write()
            .unwrap_or_else(|e| e.into_inner());
        for obj in seeded {
            manual.remove(&obj);
        }
    }

    pub fn clear_all_object_channels(&self) {
        self.object_channels
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .clear();

        self.held_channels
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
    }

    /// Récupère les canaux spatiaux actuels (pour debug/persistance)
    pub fn object_channels(&self) -> HashMap<usize, SpatialChannels> {
        self.object_channels
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    /// Ajoute une règle de modulation cinématique (source → canal spatial).
    /// Retourne l'index de la règle (pour suppression).
    /// Copy-on-write : le merge thread ne voit qu'un snapshot Arc par frame.
    /// Nombre max de règles de modulation cinématique (audit I12) — chaque
    /// règle coûte une mesure par objet par frame ; au-delà le runtime est
    /// mal configuré, pas en train de faire de l'art.
    pub const MAX_MODULATIONS: usize = 64;

    pub fn add_modulation(&self, mut rule: ChannelModulation) -> Result<usize, String> {
        // Migration transparente au funnel — même pattern que les zones :
        // toute modulation entrante sans identité (shows/cues pré-Z1) en
        // reçoit une, un seul point couvre tous les chemins.
        rule.ensure_identity();
        let mut guard = self
            .channel_modulations
            .write()
            .unwrap_or_else(|e| e.into_inner());
        if guard.len() >= Self::MAX_MODULATIONS {
            return Err(format!(
                "channel modulations capped at {} (current: {})",
                Self::MAX_MODULATIONS,
                guard.len()
            ));
        }
        let mut rules = (**guard).clone();
        rules.push(rule);
        let index = rules.len() - 1;
        *guard = Arc::new(rules);
        Ok(index)
    }

    /// Supprime une règle de modulation par identité stable — l'opération
    /// de référence depuis Z1 : l'index se décale à chaque suppression.
    pub fn remove_modulation_by_id(&self, id: &str) -> bool {
        let mut guard = self
            .channel_modulations
            .write()
            .unwrap_or_else(|e| e.into_inner());
        if let Some(pos) = guard.iter().position(|m| m.id == id) {
            let mut rules = (**guard).clone();
            rules.remove(pos);
            *guard = Arc::new(rules);
            true
        } else {
            false
        }
    }

    /// Supprime une règle de modulation par index
    pub fn remove_modulation(&self, index: usize) -> bool {
        let mut guard = self
            .channel_modulations
            .write()
            .unwrap_or_else(|e| e.into_inner());
        if index < guard.len() {
            let mut rules = (**guard).clone();
            rules.remove(index);
            *guard = Arc::new(rules);
            true
        } else {
            false
        }
    }

    /// Efface toutes les règles de modulation
    /// Clear sélectif pour le recall de cue : retire les modulations de
    /// contenu de scène (remplacées par le snapshot) mais préserve les
    /// entités *tenues* — le programmer de l'opérateur domine la playback,
    /// modèle console (chantier CONSOLE).
    pub fn clear_modulations_keep_held(&self) {
        let mut guard = self
            .channel_modulations
            .write()
            .unwrap_or_else(|e| e.into_inner());
        let survivors: Vec<_> = (**guard).iter().filter(|m| m.held).cloned().collect();
        *guard = Arc::new(survivors);
    }

    /// Ids des modulations *tenues* — la dominance au recall (la version
    /// cue de la même entité ne doit pas écraser la version tenue).
    pub fn held_modulation_ids(&self) -> Vec<String> {
        let guard = self
            .channel_modulations
            .read()
            .unwrap_or_else(|e| e.into_inner());
        (**guard)
            .iter()
            .filter(|m| m.held)
            .map(|m| m.id.clone())
            .collect()
    }

    /// Libère une modulation tenue — release explicite, seul chemin de
    /// sortie de l'état tenu hors capture/panic.
    pub fn release_modulation(&self, id: &str) -> bool {
        let mut guard = self
            .channel_modulations
            .write()
            .unwrap_or_else(|e| e.into_inner());
        let mut mods = (**guard).clone();
        let mut found = false;
        for m in mods.iter_mut() {
            if m.id == id && m.held {
                m.held = false;
                found = true;
            }
        }
        if found {
            *guard = Arc::new(mods);
        }
        found
    }

    pub fn clear_modulations(&self) {
        *self
            .channel_modulations
            .write()
            .unwrap_or_else(|e| e.into_inner()) = Arc::new(Vec::new());
    }

    /// Remplace une règle par identité stable — même adressage que
    /// `remove_modulation_by_id` : l'opérateur édite une entité, pas un
    /// rang. Édition en place, les autres règles ne dérivent pas.
    pub fn update_modulation_by_id(&self, id: &str, rule: ChannelModulation) -> bool {
        let mut guard = self
            .channel_modulations
            .write()
            .unwrap_or_else(|e| e.into_inner());
        if let Some(pos) = guard.iter().position(|m| m.id == id) {
            let mut rules = (**guard).clone();
            rules[pos] = rule;
            *guard = Arc::new(rules);
            true
        } else {
            false
        }
    }

    /// Remplace la règle à `index` — édition en place : l'index est
    /// préservé (comme `update_zone`), aucun remove+add, les autres
    /// règles ne dérivent pas. Utilisé par les courbes du score
    /// (`mod:<key>:<field>`) qui patchent un champ de la règle.
    pub fn update_modulation(&self, index: usize, rule: ChannelModulation) -> bool {
        let mut guard = self
            .channel_modulations
            .write()
            .unwrap_or_else(|e| e.into_inner());
        if index < guard.len() {
            let mut rules = (**guard).clone();
            rules[index] = rule;
            *guard = Arc::new(rules);
            true
        } else {
            false
        }
    }

    /// Récupère les règles de modulation actives (pour debug/persistance)
    pub fn modulations(&self) -> Vec<ChannelModulation> {
        let guard = self
            .channel_modulations
            .read()
            .unwrap_or_else(|e| e.into_inner());
        (**guard).clone()
    }

    /// Définit le lissage cinématique [0, 1) — 0 = brut, 0.9 = très lissé
    pub fn set_kinematic_smoothing(&self, smoothing: f64) {
        // NaN ferait paniquer clamp ici et plus bas (défense en profondeur :
        // l'IPC valide déjà, mais CLI/tests passent par ce setter).
        if !smoothing.is_finite() {
            return;
        }
        *self
            .kinematic_smoothing
            .write()
            .unwrap_or_else(|e| e.into_inner()) = smoothing.clamp(0.0, 0.99);
    }

    /// Lissage cinématique courant (pour debug/persistance/tests).
    pub fn kinematic_smoothing(&self) -> f64 {
        *self
            .kinematic_smoothing
            .read()
            .unwrap_or_else(|e| e.into_inner())
    }

    /// Nombre max de zones d'effet (audit I12) — chaque zone évalue une
    /// influence par objet par frame.
    pub const MAX_ZONES: usize = 64;

    /// Ajoute une zone d'effet spatial. Retourne l'index de la zone.
    /// Copy-on-write : snapshot Arc par frame dans le merge thread.
    pub fn add_zone(&self, mut zone: crate::zones::Zone) -> Result<usize, String> {
        // Migration transparente au funnel : toute zone qui entre sans
        // identité (vieux shows/cues pré-Z1) en reçoit une — un seul point
        // couvre recall, restore show, CLI et extraction graphe.
        zone.ensure_identity();
        let mut guard = self.zones.write().unwrap_or_else(|e| e.into_inner());
        if guard.len() >= Self::MAX_ZONES {
            return Err(format!(
                "zones capped at {} (current: {})",
                Self::MAX_ZONES,
                guard.len()
            ));
        }
        let mut zones = (**guard).clone();
        zones.push(zone);
        let index = zones.len() - 1;
        *guard = Arc::new(zones);
        Ok(index)
    }

    /// Supprime une zone par index
    pub fn remove_zone(&self, index: usize) -> bool {
        let mut guard = self.zones.write().unwrap_or_else(|e| e.into_inner());
        if index < guard.len() {
            let mut zones = (**guard).clone();
            zones.remove(index);
            *guard = Arc::new(zones);
            true
        } else {
            false
        }
    }

    /// Supprime une zone par identité stable — l'opération de référence
    /// depuis Z1 : l'index se décale à chaque suppression, l'id jamais.
    pub fn remove_zone_by_id(&self, id: &str) -> bool {
        let mut guard = self.zones.write().unwrap_or_else(|e| e.into_inner());
        if let Some(pos) = guard.iter().position(|z| z.id == id) {
            let mut zones = (**guard).clone();
            zones.remove(pos);
            *guard = Arc::new(zones);
            true
        } else {
            false
        }
    }

    /// Remplace une zone par identité stable — édition en place, la position
    /// dans la liste est préservée (les autres zones ne dérivent pas).
    pub fn update_zone_by_id(&self, id: &str, zone: crate::zones::Zone) -> bool {
        let mut guard = self.zones.write().unwrap_or_else(|e| e.into_inner());
        if let Some(pos) = guard.iter().position(|z| z.id == id) {
            let mut zones = (**guard).clone();
            zones[pos] = zone;
            *guard = Arc::new(zones);
            true
        } else {
            false
        }
    }

    /// Remplace la zone à `index` — édition en place : l'index est préservé
    /// (aucun remove+add, la position dans la liste ne bouge pas et les
    /// autres zones ne dérivent pas). Même pattern copy-on-write que
    /// remove_zone — snapshot Arc par frame dans le merge thread.
    pub fn update_zone(&self, index: usize, zone: crate::zones::Zone) -> bool {
        let mut guard = self.zones.write().unwrap_or_else(|e| e.into_inner());
        if index < guard.len() {
            let mut zones = (**guard).clone();
            zones[index] = zone;
            *guard = Arc::new(zones);
            true
        } else {
            false
        }
    }

    /// Efface toutes les zones
    pub fn clear_zones(&self) {
        *self.zones.write().unwrap_or_else(|e| e.into_inner()) = Arc::new(Vec::new());
    }

    /// Clear sélectif pour le recall de cue : retire les zones de contenu
    /// de scène (qui seront remplacées par le snapshot du cue) mais
    /// préserve les zones *tenues* — le programmer de l'opérateur domine
    /// la playback, modèle console (chantier CONSOLE).
    pub fn clear_zones_keep_held(&self) {
        let mut guard = self.zones.write().unwrap_or_else(|e| e.into_inner());
        let survivors: Vec<_> = (**guard).iter().filter(|z| z.held).cloned().collect();
        *guard = Arc::new(survivors);
    }

    /// Ids des zones *tenues* — la dominance au recall (la version cue de
    /// la même entité ne doit pas écraser la version tenue).
    pub fn held_zone_ids(&self) -> Vec<crate::zones::ZoneId> {
        let guard = self.zones.read().unwrap_or_else(|e| e.into_inner());
        (**guard)
            .iter()
            .filter(|z| z.held)
            .map(|z| z.id.clone())
            .collect()
    }

    /// Libère une zone tenue — release explicite, seul chemin de sortie
    /// de l'état tenu hors capture/panic.
    pub fn release_zone(&self, id: &crate::zones::ZoneId) -> bool {
        let mut guard = self.zones.write().unwrap_or_else(|e| e.into_inner());
        let mut zones = (**guard).clone();
        let mut found = false;
        for z in zones.iter_mut() {
            if z.id == *id && z.held {
                z.held = false;
                found = true;
            }
        }
        if found {
            *guard = Arc::new(zones);
        }
        found
    }

    /// Libère tout le programmer — zones et modulations. Le « Clear »
    /// de la console : relâche toutes les entités tenues sans les détruire.
    pub fn release_all_held(&self) {
        {
            let mut guard = self.zones.write().unwrap_or_else(|e| e.into_inner());
            let mut zones = (**guard).clone();
            for z in zones.iter_mut() {
                z.held = false;
            }
            *guard = Arc::new(zones);
        }
        {
            let mut guard = self
                .channel_modulations
                .write()
                .unwrap_or_else(|e| e.into_inner());
            let mut mods = (**guard).clone();
            for m in mods.iter_mut() {
                m.held = false;
            }
            *guard = Arc::new(mods);
        }
        {
            self.held_channels
                .write()
                .unwrap_or_else(|e| e.into_inner())
                .clear();
        }
    }

    /// Récupère les zones actives (pour debug/persistance)
    pub fn zones(&self) -> Vec<crate::zones::Zone> {
        let guard = self.zones.read().unwrap_or_else(|e| e.into_inner());
        (**guard).clone()
    }

    /// Remplace les effets déclarés dans le graph global (nodes `Zone` /
    /// `Velocity`). Appelé à chaque `update_global_graph` — les effets
    /// suivent le cycle de vie du graph, donc persistent via les slots/cues.
    /// Les effets manuels (add_zone/add_modulation) ne sont pas touchés.
    /// Le node `MoveRef` en tête de chaîne du graph global — la chaîne ne
    /// reçoit que les positions de ce move au lieu du merge complet.
    pub fn set_move_ref(&self, move_ref: Option<String>) {
        *self.move_ref_id.write().unwrap_or_else(|e| e.into_inner()) = move_ref;
    }
}
