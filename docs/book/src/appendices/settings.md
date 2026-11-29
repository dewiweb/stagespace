# I. Settings reference

The Settings modal (*Edit → Preferences…*, or click the OSC destination
in the StatusBar) is organized in tabs:

![Settings — Réseau tab: OSC output/input, remote UI](../screenshots/24-settings.png)

| Tab | Contents |
|-----|----------|
| **Réseau** | **OSC output** — renderer host:port + profile (Holophonix · IEM MultiEncoder · IRCAM Spat · ADM-OSC · Generic Cartesian XYZ · Generic Polar AED) + *Discover renderers* · **OSC input** — command receive port (`oscInPort`, default 8001) · **Media sync out** — sends `{prefix}/cue <num> <name>` to a light/video desk on every cue change · **Remote UI** — serve the UI to remote browsers over HTTP (no authentication — trusted networks only) |
| **Tracking** | **PSN / RTTrP** — enable, multicast group + port, tracker→track map (`1:7, 2:8`), axis permutation (`x,-y,z`) |
| **Salle** | **Venue adaptation** — scale/offset/yaw applied to the OSC payload only (trajectories stay canonical) · **Distance reality** — perceptual distance effects strength |
| **Show** | **Merge** — default strategy: override · crossfade · blend · priority · **Track IDs** — virtual IDs when no `.hol` is loaded (comma-separated, e.g. `1,2,3,…`) · **Visualiseurs** — Focus dim, Fantômes (resting origins + pose ghosts), top/side orientation (+Y or −Y up — see [Coordinates & viewers](../manual/coordinates-viewers.md)) |
| **Audio** | input device for audio-reactive trajectories (BPM, amplitude, spectrum) |
