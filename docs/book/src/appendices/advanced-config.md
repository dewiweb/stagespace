# G. Advanced config (backend)

| Command / setting | Role |
|--------------------|------|
| **Venue mapping** (`set_venue_config`) | outgoing transform: `enabled` + `scale [x,y,z]` + `offset [x,y,z]` + `yaw` — canonical space → venue geometry mapping |
| **Distance reality** (`set_distance_reality`) | perceptual effects by distance: exaggeration, gain_atten, air_loss — `None` = disabled |
| **Media sync** (`set_media_sync`) | outbound feed to a light/video desk: cue changes (`{prefix}/cue <num> <name>`) + score transport timecode (`{prefix}/tc <secs> <smpte>`, continuous while playing) |
| **Presets** (`preset_save/load/list/delete`) | saved named configurations — quick settings recall |
| **Renderer discovery** | `Discover renderers` in Settings — scan available OSC outs |
