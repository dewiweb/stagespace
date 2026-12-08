# Troubleshooting

| Symptom | Likely cause | Check |
|----------|----------------|----------|
| Object no longer moves on recalls | Forgotten park | **PARKED** chip |
| "I pressed and nothing happened" | Recall in progress or missing slot/cue | `nack` sent back to the controller |
| Console unresponsive | Dead OSC link | **CONSOLE ●** indicator gray = >5 s |
| `TC lost` | No `/stagespace/timecode` for >1 s | TC source + `oscInPort` |

Backend failures surface as **sticky toasts** (bottom-right) — graph
validation, failed show load, panel crash. A rejected OSC command gets a
`/stagespace/nack <reason>` back to the sender.

![Error toasts — backend refusals surface as bottom-right notifications](../screenshots/13-atelier-orbe.png)
| Move playing in silence | Tracks outside OSC list / dry-run | `LIVE` vs `DRY-RUN` + OSC destination in StatusBar |
| Everything frozen, unresponsive | Dead backend | **BACKEND ✕** chip in StatusBar |
| Black conduite window | Main window closed / not broadcasting | "Waiting for main window…" |
| Graph not applied to live | Failed hot-swap | Error pill in StatusBar (persists after the toast) |

## Linux — the window opens but stays blank/white

Symptom: the process runs, the window frame appears, but the webview never
renders anything. On stderr (launch from a terminal) you may see
`could not create device EGL`, `Failed to create GBM buffer`,
`AcceleratedSurfaceDMABuf was unable to construct a complete framebuffer`,
or `Error 71 (Protocol error) dispatching to Wayland display`.

This is **not a stagespace bug** — it is the WebKitGTK DMABUF/GBM-EGL
renderer failing, most often on NVIDIA proprietary drivers and on the
bleeding-edge WebKitGTK builds shipped by rolling-release distributions
(Manjaro, Arch). Upstream references: tauri#9394, WebKitGTK bug tracker.

**Since 1.1.1 the workaround is built in**: stagespace sets
`WEBKIT_DISABLE_DMABUF_RENDERER=1` itself at startup on Linux (before the
webview exists), unless you already set that variable yourself. The cost is
an extra frame copy in compositing — hardware WebGL acceleration is not
affected.

On a well-behaved system you can restore the zero-copy fast path:

```bash
STAGESPACE_WEBKIT_DMABUF=1 stagespace
```

If the window is *still* blank with the workaround active, the remaining
levers are:

```bash
WEBKIT_DISABLE_COMPOSITING_MODE=1 stagespace   # heavier — last resort
__NV_DISABLE_EXPLICIT_SYNC=1 stagespace        # NVIDIA + Wayland crash
```

and, on NVIDIA proprietary drivers, making sure kernel modesetting is on
(`cat /sys/module/nvidia_drm/parameters/modeset` should print `Y`).

### Rolling releases (Arch, Manjaro, EndeavourOS): use the Arch tarball instead

If none of the levers above help **and** the terminal also shows GTK module
load failures (`failed to load module ...`), the problem is the AppImage
itself, not your machine: it bundles a webkit/GTK snapshot from its Ubuntu
build host whose EGL/GBM stack is too old for bleeding-edge graphics stacks.
No environment variable can fix that mismatch.

Since 1.1.1 each release carries `STAGESPACE_x.y.z_x86_64-arch-linux.tar.gz`:
the same binary built on Arch, linked against the **system** webkit2gtk-4.1.
Install the dependencies and run:

```bash
sudo pacman -S webkit2gtk-4.1 gtk3 libayatana-appindicator librsvg alsa-lib
tar xzf STAGESPACE_*_x86_64-arch-linux.tar.gz
cd stagespace-arch-*
chmod +x stagespace && ./stagespace
```

(The `.deb` extracted with `ar x` + `tar xf data.tar.*` works the same way —
both use the system webkit. Prefer the Arch tarball: its linking matches a
rolling-release userspace exactly.)
