#!/usr/bin/env node
/// Capture les screenshots de la doc via le dev-bridge + puppeteer.
/// Usage: node scripts/capture-screenshots.mjs [filtre-regex]
/// Prérequis: dev-bridge lancé sur localhost:4173 — le script est auto-
/// suffisant : il charge examples/full-feature-show.hfg et capture 3 poses.
/// Sortie: docs/book/src/screenshots/*.png en 1200×800.
import { createRequire } from 'node:module';
import dgram from 'node:dgram';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(new URL('../tauri-app/frontend/package.json', import.meta.url));
const puppeteer = require('puppeteer');

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Copie enrichie du show exemple : la cue « Bass Drop » (celle que la
// capture conduite arme) reçoit des manual_positions pour que le radar
// d'audition soit visible sur 15-conduite-armed — l'original intact.
const SRC_SHOW = path.join(REPO_ROOT, 'examples', 'full-feature-show.hfg');
const CAPTURE_SHOW = path.join(REPO_ROOT, '.scratch', 'full-feature-capture.hfg');
fs.mkdirSync(path.dirname(CAPTURE_SHOW), { recursive: true });
{
  const env = JSON.parse(fs.readFileSync(SRC_SHOW, 'utf8'));
  const bass = (env.cues ?? []).find((c) => c.name === 'Bass Drop');
  if (bass && Object.keys(bass.manual_positions ?? {}).length === 0) {
    bass.manual_positions = { '0': [-3.5, -2, 0.5], '1': [2.5, 1, 1], '2': [4, 3.5, 0], '3': [-1, 4.5, 1.5] };
  }
  fs.writeFileSync(CAPTURE_SHOW, JSON.stringify(env));
}
const SHOW_PATH = CAPTURE_SHOW.replace(/\\/g, '/');
const BRIDGE = 'http://localhost:4173';
// fileURLToPath — `.pathname` produirait `/C:/...` (chemin cassé sous Windows).
const OUT = fileURLToPath(new URL('../docs/book/src/screenshots/', import.meta.url)) + '/';
const W = 1200, H = 800;
const filter = process.argv[2] ? new RegExp(process.argv[2]) : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const want = (name) => !filter || filter.test(name);
const wantAny = (...names) => names.some(want);

// ─── OSC minimal (show/load + positions pour les poses) ───
const oscStr = (s) => {
  const b = Buffer.concat([Buffer.from(s, 'utf8'), Buffer.from([0])]);
  return Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
};
const oscSend = (buf) => {
  const s = dgram.createSocket('udp4');
  s.send(buf, 8001, '127.0.0.1', () => s.close());
};
const oscShowLoad = (path) =>
  oscSend(Buffer.concat([oscStr('/stagespace/show/load'), oscStr(',s'), oscStr(path)]));
const oscPos = (obj, x, y, z) => {
  const m = Buffer.concat([oscStr('/stagespace/position'), oscStr(',ifff')]);
  const tail = Buffer.alloc(16);
  tail.writeInt32BE(obj, 0);
  tail.writeFloatBE(x, 4); tail.writeFloatBE(y, 8); tail.writeFloatBE(z, 12);
  oscSend(Buffer.concat([m, tail]));
};
const oscClearAll = () => oscSend(Buffer.concat([oscStr('/stagespace/position/clearall'), oscStr(',')]));

async function main() {
  // Chrome : CHROME_BIN explicite prioritaire ; sinon le cache puppeteer
  // standard (toutes plateformes) — le chemin linux hardcodé historique
  // n'est conservé que s'il existe réellement.
  const legacyLinuxChrome = '/home/dewi/.cache/puppeteer/chrome/linux-131.0.6778.204/chrome-linux64/chrome';
  const executablePath =
    process.env.CHROME_BIN ||
    (fs.existsSync(legacyLinuxChrome) ? legacyLinuxChrome : undefined);
  const browser = await puppeteer.launch({
    headless: true,
    executablePath,
    args: ['--no-sandbox', '--force-device-scale-factor=1'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
  await page.evaluateOnNewDocument(() => {
    try { localStorage.setItem('stagespace-welcomed', '1'); } catch {}
  });

  const go = async (url) => {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await sleep(3500);
  };
  const shot = async (name) => {
    // Les toasts traînants (ex. PANIC partiel du bridge headless sans
    // spatializer) polluent les captures — dismissal click-to-dismiss,
    // geste réel utilisateur, puis petite pause de sortie d'animation.
    await page.evaluate(() => {
      document.querySelectorAll('[role="alert"] [class*="cursor-pointer"]').forEach((t) => t.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    });
    await sleep(350);
    await page.screenshot({ path: `${OUT}${name}.png` });
    console.log('✓', name);
  };
  const invoke = (cmd, args = {}) =>
    page.evaluate(async (c, a) => {
      const r = await fetch('/invoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cmd: c, args: a }),
      });
      return r.json();
    }, cmd, args);
  const clickAt = async (re, minX = 0, tag = 'button') => {
    const ok = await page.evaluate((src, mx, tg) => {
      const rx = new RegExp(src, 'i');
      const els = [...document.querySelectorAll(tg)].filter((x) => {
        const r = x.getBoundingClientRect();
        return rx.test(x.textContent.trim()) && r.x >= mx && r.width > 0;
      });
      if (els[0]) { els[0].click(); return true; }
      return false;
    }, re.source, minX, tag);
    if (!ok) console.error('  ✗ clickAt not found:', re.source, 'minX', minX);
    await sleep(400);
    return ok;
  };
  const nav = async (surface) => clickAt(new RegExp('^' + surface + '$'), 0);

  // ═══ PROLOGUE — état déterministe ═══
  await go(BRIDGE);
  console.log('— chargement du show exemple…');
  oscShowLoad(SHOW_PATH);
  // attendre que les slots apparaissent (enveloppe appliquée)
  for (let i = 0; i < 20; i++) {
    await sleep(700);
    const n = await page.evaluate(() => document.body.innerText.match(/SETLIST ▶\s*\d+\/(\d+)/)?.[1] || '0');
    if (parseInt(n) >= 10) break;
  }
  console.log('— capture de 3 poses…');
  oscClearAll();
  await sleep(200);
  const formations = [
    ['frontline', [[0,-6,3,1],[1,-2,4,1],[2,2,4,1],[3,6,3,1]]],
    ['arc scene', [[0,-5,2,1],[1,-3,5,1.5],[2,3,5,1.5],[3,5,2,1],[4,0,6,2]]],
    ['immersif', [[0,4,0,1],[1,2,3.46,1],[2,-2,3.46,1],[3,-4,0,1],[4,-2,-3.46,1],[5,2,-3.46,1]]],
  ];
  for (const [name, pts] of formations) {
    for (const [o, x, y, z] of pts) { oscPos(o, x, y, z); await sleep(40); }
    await sleep(250);
    await invoke('pose_capture', { name });
    oscClearAll();
    await sleep(200);
  }
  console.log('poses:', JSON.stringify(await invoke('pose_list')).slice(0, 120));

  await nav('Jeu');
  await sleep(600);

  // ════ JEU — IDLE ════
  if (want('12-jeu')) await shot('12-jeu');
  if (want('19-pose-pads')) {
    await clickAt(/^poses$/i, 320);
    await shot('19-pose-pads');
    await clickAt(/^pads$/i, 320);
  }
  if (want('20-poses-left-tab')) {
    await clickAt(/^poses \d/i, 0);
    await shot('20-poses-left-tab');
    await clickAt(/^cues/i, 0);
  }
  if (want('21-pose-capture')) {
    await clickAt(/^poses$/i, 320);
    await sleep(300);
    if (await clickAt(/^\+ capture/i, 0)) {
      await sleep(500);
      await shot('21-pose-capture');
      await clickAt(/^cancel/i, 0);
    }
    await clickAt(/^pads$/i, 320);
  }

  // ════ JEU — LIVE ════
  if (wantAny('14-jeu', '16-gesture', '17-attention', '18-dryrun')) {
    // vrai clic souris CDP (isTrusted) en haut du corps du premier pad —
    // la strip de nom en bas = sélection, le corps = transport.
    const padBox = await page.evaluate(() => {
      const pads = document.querySelectorAll('[class*="grid"] > div');
      for (const p of pads) {
        const r = p.getBoundingClientRect();
        if (r.width > 100 && r.height > 80 && r.top > 200 && r.top < 700 && r.left < 900) {
          return { x: r.x + r.width / 2, y: r.y + 18 };
        }
      }
      return null;
    });
    if (padBox) {
      await page.mouse.click(padBox.x, padBox.y);
    } else console.error('  ✗ aucun pad trouvé');
    await sleep(1500);
  }
  if (want('14-jeu-live-radar')) await shot('14-jeu-live-radar');
  if (want('16-gesture-explode')) {
    await clickAt(/explode/i, 0);
    await sleep(1300);
    await shot('16-gesture-explode');
    await sleep(2500);
  }
  if (want('17-attention')) {
    await clickAt(/attn/i, 0);
    await sleep(600);
    await shot('17-attention');
    await clickAt(/attn/i, 0);
    await sleep(400);
  }
  if (want('18-dryrun')) {
    await clickAt(/^live$/i, 0);
    await sleep(500);
    await shot('18-dryrun');
    await clickAt(/^console|^dry/i, 0);
    await sleep(400);
  }
  // stop le move avant la suite
  await invoke('deactivate_all_moves', {}).catch(() => {});

  // ════ CONDUITE ════
  if (wantAny('11-conduite', '15-conduite')) {
    await nav('Conduite');
    await sleep(900);
  }
  if (want('11-conduite')) await shot('11-conduite');
  if (want('15-conduite-armed')) {
    // clic sur une ligne de cue = déplace le marqueur arm (console model)
    await page.evaluate(() => {
      const rows = [...document.querySelectorAll('div')].filter((d) => {
        const r = d.getBoundingClientRect();
        return r.x < 330 && r.y > 150 && r.y < 500 && r.height > 20 && r.height < 60 && /\d/.test(d.textContent) && d.textContent.length < 60;
      });
      if (rows[1]) rows[1].click();
      return rows.length;
    });
    await sleep(500);
    await shot('15-conduite-armed');
  }

  // ════ ATELIER ════
  if (wantAny('02-atelier', '12-atelier', '03-edit', '05-node', '11-spatial')) {
    await nav('Atelier');
    await sleep(1000);
  }
  if (want('02-atelier-example')) await shot('02-atelier-example');
  if (want('11-spatial-fx')) {
    await clickAt(/^fx$/i, 0);
    await sleep(500);
    await shot('11-spatial-fx');
    await clickAt(/^moves$/i, 0);
    await sleep(400);
  }

  // ════ ATELIER — édition d'un move (node editor) ════
  if (wantAny('05-node-editor', '03-edit')) {
    // clic sur la row du premier move = selectSlotForEditing
    await page.evaluate(() => {
      const cells = [...document.querySelectorAll('td, div')].filter((d) =>
        /Orbit Ensemble/.test(d.textContent) && d.textContent.trim().length < 30,
      );
      const row = cells[0]?.closest('tr') || cells[0];
      row?.click?.();
      return !!row;
    });
    // fallback : le nom du move est cliquable dans la table
    await clickAt(/Orbit Ensemble/i, 0, 'td').catch(() => {});
    await sleep(1200);
    // 03-edit = l'édition en mode standard (params + canvas)
    if (want('03-edit')) await shot('03-edit');
    // 05-node-editor = le graphe nodal — visible en mode Expert
    await clickAt(/^expert$/i, 0);
    await sleep(1200);
    if (want('05-node-editor')) await shot('05-node-editor');
  }

  // ════ ATELIER — LIVE ════
  if (want('12-atelier-live')) {
    // retour jeu, play, puis atelier — le move continue
    await clickAt(/^simple$/i, 0).catch(() => {});
    await nav('Jeu');
    await sleep(500);
    const padBox2 = await page.evaluate(() => {
      const pads = document.querySelectorAll('[class*="grid"] > div');
      for (const p of pads) {
        const r = p.getBoundingClientRect();
        if (r.width > 100 && r.height > 80 && r.top > 200 && r.top < 700 && r.left < 900) {
          return { x: r.x + r.width / 2, y: r.y + 18 };
        }
      }
      return null;
    });
    if (padBox2) await page.mouse.click(padBox2.x, padBox2.y);
    await sleep(1200);
    await nav('Atelier');
    await sleep(1000);
    await shot('12-atelier-live');
    await invoke('deactivate_all_moves', {}).catch(() => {});
  }

  // ════ MODALES / TOASTS ════
  if (want('09-confirm-delete')) {
    // Delete de cue — bouton title="Delete" présent en atelier (le jeu
    // est readonly). Ouvre la modale de confirmation, annulée après.
    await nav('Atelier');
    await sleep(800);
    await clickAt(/^cues$/i, 0);
    await sleep(600);
    const delBox = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('button[title="Delete"]')];
      if (!btns[0]) return null;
      const r = btns[0].getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    if (delBox) {
      await page.mouse.click(delBox.x, delBox.y);
      await sleep(700);
      await shot('09-confirm-delete');
      await clickAt(/cancel|annuler/i, 0);
    } else console.error('  ✗ delete cue introuvable');
  }
  if (want('13-atelier-orbe')) {
    // Toast d'erreur authentique : move joué sans renderer OSC à
    // l'écoute → "OSC destination unreachable". Pad click éprouvé,
    // capture sur place — le toast persiste quelques secondes.
    await nav('Jeu');
    await sleep(500);
    await clickAt(/^pads$/i, 0).catch(() => {});
    await sleep(400);
    const padBox4 = await page.evaluate(() => {
      const pads = document.querySelectorAll('[class*="grid"] > div');
      for (const p of pads) {
        const r = p.getBoundingClientRect();
        if (r.width > 100 && r.height > 80 && r.top > 200 && r.top < 700 && r.left < 900) {
          return { x: r.x + r.width / 2, y: r.y + 18 };
        }
      }
      return null;
    });
    if (padBox4) await page.mouse.click(padBox4.x, padBox4.y);
    await sleep(3000);
    await shot('13-atelier-orbe');
    await invoke('deactivate_all_moves', {}).catch(() => {});
  }
  if (want('10-conduite-detached')) {
    await nav('Conduite');
    await sleep(800);
    const p2 = await browser.newPage();
    await p2.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
    await p2.evaluateOnNewDocument(() => {
      try { localStorage.setItem('stagespace-welcomed', '1'); } catch {}
    });
    await p2.goto(BRIDGE + '/?view=conduite', { waitUntil: 'domcontentloaded', timeout: 20000 });
    await sleep(6000);
    await p2.screenshot({ path: `${OUT}10-conduite-detached.png` });
    console.log('✓ 10-conduite-detached');
    await p2.close();
  }

  if (want('01-welcome')) {
    const ctx = await browser.createBrowserContext();
    const pw = await ctx.newPage();
    await pw.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
    // contexte isolé — localStorage vierge, la modale welcome s'ouvre
    await pw.goto(BRIDGE, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await sleep(4000);
    await pw.screenshot({ path: `${OUT}01-welcome.png` });
    console.log('✓ 01-welcome');
    await pw.close();
    await ctx.close();
  }

  if (want('22-score')) {
    // Seed d'une vraie partition via l'enveloppe — le Score vide serait
    // une capture trompeuse : le mode vaut par ses clips liés, courbes,
    // lanes globales, markers, boucle. Références les entités réelles du
    // show exemple (slot-*/cue-* de full-feature-show.hfg).
    const snapRes = await invoke('get_show_snapshot', {}).catch(() => null);
    const snap = snapRes?.ok;
    if (snap) {
      snap.score = {
        durationMs: 58_000,
        laneStates: { 'obj-7': { mode: 'stacked' }, 'obj-8': { mode: 'stacked' } },
        clips: [
          // Moves — copies liées multi-lanes, tuiles repeat, fades.
          { id: 'sc-orbit', ref: { type: 'slot', slotId: 'slot-orbit' }, startMs: 2_000, durationMs: 12_000, repeatEveryMs: 4_000, fadeInMs: 800, fadeOutMs: 1_500,
            curves: { speed: [{ t: 0, v: 1 }, { t: 4_000, v: 1.8 }, { t: 9_000, v: 0.6 }, { t: 12_000, v: 1 }], scale: [{ t: 0, v: 1 }, { t: 6_000, v: 1.4 }, { t: 12_000, v: 0.9 }] } },
          { id: 'sc-spiral', ref: { type: 'slot', slotId: 'slot-spiral' }, startMs: 10_000, durationMs: 10_000, repeatEveryMs: 5_000 },
          { id: 'sc-pursuit', ref: { type: 'slot', slotId: 'slot-pursuit' }, startMs: 18_000, durationMs: 12_000 },
          // Chevauche Pursuit sur T7/T8 (stacked → sous-lignes).
          { id: 'sc-spline', ref: { type: 'slot', slotId: 'slot-spline' }, startMs: 26_000, durationMs: 14_000 },
          { id: 'sc-bass', ref: { type: 'slot', slotId: 'slot-bass' }, startMs: 32_000, durationMs: 16_000, repeatEveryMs: 8_000, fadeInMs: 400, fadeOutMs: 2_000 },
          // Conductor — barrières d'état + événements gestuels.
          { id: 'sc-cue1', ref: { type: 'cue', cueId: 'cue-ouverture' }, startMs: 2_000 },
          { id: 'sc-gest', ref: { type: 'gesture', name: 'explode', strength: 4 }, startMs: 16_000 },
          { id: 'sc-cue2', ref: { type: 'cue', cueId: 'cue-ensemble' }, startMs: 24_000 },
          { id: 'sc-throw', ref: { type: 'throw', vel: [0, 4, 0] }, startMs: 36_000, trackIds: [5, 6] },
          { id: 'sc-attn', ref: { type: 'attention' }, startMs: 40_000, trackIds: [2] },
          { id: 'sc-attnrel', ref: { type: 'attention' }, startMs: 44_000 },
          { id: 'sc-stop', ref: { type: 'stopAll' }, startMs: 56_000 },
          // Lane OSC — orchestration externe (lumière, vidéo).
          { id: 'sc-osc1', ref: { type: 'osc', addr: '/light/scene/2', args: '1.0' }, startMs: 24_000 },
          { id: 'sc-osc2', ref: { type: 'osc', addr: '/video/blackout', args: '' }, startMs: 56_000 },
        ],
        globalFxCurves: {
          radius_scale: [{ t: 0, v: 1 }, { t: 28_000, v: 1.5 }, { t: 56_000, v: 1 }],
          yaw: [{ t: 0, v: 0 }, { t: 56_000, v: 90 }],
        },
        modulationCurves: {
          '/score/energy': [{ t: 0, v: 0 }, { t: 20_000, v: 1 }, { t: 40_000, v: 0.3 }, { t: 56_000, v: 0 }],
        },
        objectCurves: {
          'obj-1': { depth: [{ t: 0, v: 1 }, { t: 28_000, v: 0.3 }, { t: 56_000, v: 1 }] },
        },
        spatialFxCurves: {},
        markers: [
          { id: 'mk-intro', ms: 0, name: 'Intro' },
          { id: 'mk-montee', ms: 16_000, name: 'Montée' },
          { id: 'mk-climax', ms: 26_000, name: 'Climax' },
          { id: 'mk-retombee', ms: 40_000, name: 'Retombée' },
          { id: 'mk-final', ms: 56_000, name: 'Final' },
        ],
        loopStartMs: 16_000,
        loopEndMs: 48_000,
      };
      await invoke('set_show_snapshot', { clientId: 'capture-docs', envelope: snap }).catch((e) => console.error('  ✗ score seed:', e));
      await sleep(600);
    }
    await go(BRIDGE);
    await nav('Score');
    await sleep(1500);
    // Zoom out ×4 (60→16 px/s) — la partition entière tient dans le cadre.
    for (let i = 0; i < 4; i++) await clickAt(/^−$/, 0);
    // Lanes resserrées au minimum — T1→T8 toutes visibles dans le viewport.
    await page.evaluate(() => {
      const input = document.querySelector('input[type="range"].w-16');
      if (!input) return;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, '24');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await sleep(600);
    await shot('22-score');
  }

  if (want('23-modulation')) {
    const snapRes = await invoke('get_show_snapshot', {}).catch(() => null);
    const snap = snapRes?.ok;
    if (snap) {
      snap.signalGraph = {
        nodes: [
          { id: 'doc-lfo', type: 'custom', position: { x: 80, y: 180 }, data: { label: 'SignalLfo', type: 'SignalLfo', params: { waveform: 'sine', frequency: 0.2, amplitude: 1, center: 0, phase: 0 } } },
          { id: 'doc-map', type: 'custom', position: { x: 330, y: 180 }, data: { label: 'SignalMap', type: 'SignalMap', params: { in_min: -1, in_max: 1, out_min: -8, out_max: 8, clamp: true } } },
          { id: 'doc-out', type: 'custom', position: { x: 580, y: 180 }, data: { label: 'SignalOut', type: 'SignalOut', params: { target: 'yaw', amount: 0.6 } } },
        ],
        edges: [
          { id: 'doc-e1', source: 'doc-lfo', target: 'doc-map', sourceHandle: 'out', targetHandle: 'signal' },
          { id: 'doc-e2', source: 'doc-map', target: 'doc-out', sourceHandle: 'out', targetHandle: 'signal' },
        ],
      };
      await invoke('set_show_snapshot', { clientId: 'capture-docs', envelope: snap }).catch(() => {});
    }
    await go(BRIDGE);
    await nav('Atelier');
    await sleep(800);
    await clickAt(/^expert$/i, 0);
    await sleep(1000);
    await clickAt(/^modulation$/i, 0);
    await sleep(500);
    await clickAt(/^global$/i, 0);
    for (let i = 0; i < 20; i++) {
      await sleep(300);
      if (await page.evaluate(() => document.body.innerText.includes('SignalLfo'))) break;
    }
    await sleep(500);
    await page.evaluate(() => {
      document.querySelectorAll('.animate-fadein').forEach((el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    });
    await sleep(300);
    await shot('23-modulation');
  }

  // ════ SETTINGS — modale par tabs (annexe I) ════
  if (want('24-settings')) {
    await nav('Atelier');
    await sleep(800);
    const ok = await page.evaluate(() => {
      const btn = [...document.querySelectorAll('button')].find((b) =>
        (b.title || '').includes('click: Settings'),
      );
      if (btn) { btn.click(); return true; }
      return false;
    });
    if (!ok) console.error('  ✗ settings button not found');
    await sleep(900);
    await shot('24-settings');
    await page.keyboard.press('Escape');
    await sleep(400);
  }

  // ════ OSC IN — drawer live, mappings du show exemple ════
  if (want('25-osc-in')) {
    await nav('Jeu');
    await sleep(700);
    if (await clickAt(/osc in/i, 0)) {
      await sleep(800);
      await shot('25-osc-in');
      await clickAt(/osc in/i, 0);
      await sleep(300);
    } else console.error('  ✗ OSC IN scope button not found');
  }

  // ════ DRAW MODE — spline dessinée en cours (annexe B) ════
  if (want('26-draw-mode')) {
    await nav('Atelier');
    await sleep(1000);
    // sélectionner le slot spline dans la moves table (DrawSpline présent
    // → bouton Draw actif) — cibler le TD précisément : un div du même nom
    // ailleurs dans la page avalerait le clic sans sélectionner.
    await page.evaluate(() => {
      const td = [...document.querySelectorAll('td')].find((d) =>
        (d.textContent || '').trim() === 'Spline Travel',
      );
      const tr = td?.closest('tr');
      tr?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      td?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    await sleep(1800);
    const drawOk = await page.evaluate(() => {
      const btn = [...document.querySelectorAll('button')].find((b) =>
        (b.title || '').startsWith('Draw —'),
      );
      if (btn && !btn.disabled) { btn.click(); return true; }
      return false;
    });
    if (!drawOk) console.error('  ✗ draw button not found/disabled');
    await sleep(900);
    // stroke freehand sur la zone canvas centrale — la spline fantôme
    // reste visible tant que le draw mode est actif.
    const cx = 620, cy = 420;
    await page.mouse.move(cx - 200, cy + 80);
    await page.mouse.down();
    const pts = 26;
    for (let i = 0; i <= pts; i++) {
      const t = i / pts;
      const x = cx - 200 + t * 420;
      const y = cy + 80 - Math.sin(t * Math.PI * 1.6) * 160 - t * 60;
      await page.mouse.move(x, y);
      await sleep(24);
    }
    await page.mouse.up();
    await sleep(700);
    await shot('26-draw-mode');
    await page.keyboard.press('Escape');
    await sleep(400);
  }

  // ════ INSPECTOR — sélection de tracks par patterns ════
  if (want('27-inspector-tracks')) {
    await nav('Atelier');
    await sleep(1000);
    // move en édition (Orbit — 8 tracks) : la section Tracks de
    // l'Inspector montre la barre de patterns au-dessus de la grille.
    await page.evaluate(() => {
      const cells = [...document.querySelectorAll('td, div')].filter((d) =>
        /Orbit Ensemble/.test(d.textContent) && d.textContent.trim().length < 30,
      );
      const row = cells[0]?.closest('tr') || cells[0];
      row?.click?.();
      return !!row;
    });
    await sleep(1200);
    // scroll la section Tracks en vue puis appliquer '1 of 2' — la
    // sélection alternée rend l'effet du pattern visible dans la grille.
    await page.evaluate(() => {
      const btns = [...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === '1 of 2');
      const b = btns[0];
      if (b) {
        b.scrollIntoView({ block: 'center' });
        b.click();
      }
      return btns.length;
    });
    await sleep(700);
    await shot('27-inspector-tracks');
  }

  await browser.close();
  console.log('done');
}
main().catch((e) => { console.error(e); process.exit(1); });
