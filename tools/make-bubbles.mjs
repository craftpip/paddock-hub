// Our own three bubbles, written out to own/bubbles. Their shapes are worked out here; the files are what counts.
import { mkdirSync, writeFileSync } from 'node:fs';
const S = (side, above, below) => ({ side, above, below }), T = (by, times, wave, phase) => ({ by, times, ...(wave ? { wave } : {}), ...(phase ? { phase } : {}) });
// What is seen from one side only comes and goes late, so that two drawings never show through each other: 2 cos(lean * 180°), cut off at 0 and 1.
const FLAT = T('lean', 2, 2, 0.25), TIPPED = T('lean', -2, 2, 0.25), ABOVE = S(1, 1, 0), BELOW = S(1, 0, 1);
const rise = [T('level', -0.45), T('lean', -0.35)], bob = [T('time', 0.025, 4)];
const out = {
  water: { bubble: 1, back: 'raise', layers: [
    { shape: 'water', at: [0, 0.3], waves: [{ high: 0.07, long: 1.7, speed: -0.3 }, { high: 0.03, long: 0.9, speed: 0.5 }], fill: 'accent', alpha: 0.45, move: { y: rise } },
    { shape: 'water', at: [0, 0.36], waves: [{ high: 0.06, long: 2.1, speed: 0.35 }, { high: 0.03, long: 0.8, speed: -0.6 }], fill: 'accent', move: { y: rise } },
    { shape: 'circle', at: [0, 0], r: 0.78, fill: '#ffffff', alpha: 0, seen: ABOVE, move: { scale: [T('level', 0.18)], alpha: [T('lean', -0.56, 2, 0.25)] } },
    { shape: 'circle', at: [-0.3, 0.1], r: 0.1, fill: 'accent', alpha: 1, seen: ABOVE, move: { alpha: [TIPPED], x: [T('time', 0.12, 9)], y: [T('time', 0.1, 7, 0.25)] } },
    { shape: 'circle', at: [0.3, -0.2], r: 0.07, fill: 'accent', alpha: 1, seen: ABOVE, move: { alpha: [TIPPED], x: [T('time', 0.1, 8, 0.5)], y: [T('time', 0.12, 11)] } },
    ...[[-0.34, 0.5, 0.06, 0], [0.1, 0.62, 0.045, 0.4], [0.38, 0.45, 0.07, 0.7]].map(([x, y, r, p]) => ({ shape: 'circle', at: [x, y], r, line: '#ffffff', width: 0.025, alpha: 0.6, seen: S(0.6, 0, 1), move: { y: [T('travel', 0.12, 5, p), T('level', -0.15)] } })),
    { shape: 'circle', at: [0, 0.1], r: 0.24, line: '#ffffff', width: 0.05, alpha: 0, in: ['works'], move: { scale: [T('time', 0.35, 1.6)], alpha: [T('time', 0.35, 1.6, 0.25), T('time', 0.35, 1.6, 0.25)] } },
    { shape: 'path', points: [[-0.72, -0.28], [-0.6, -0.5], [-0.42, -0.66]], open: true, smooth: true, line: '#ffffff', width: 0.07, alpha: 0.55 },
  ] },
  'paper-boat': (() => {
    const up = [T('tilt', -90), T('time', 4, 3.7)], lift = [T('level', -0.32), ...bob], side2 = [T('tilt', 0.14)];
    return { bubble: 1, back: 'bar', layers: [
      { shape: 'circle', at: [0.42, -0.5], r: 0.15, fill: 'warn', alpha: 0.9, seen: S(1, 0, 0.3), move: { y: [T('time', 0.02, 6)], scale: [T('level', 0.25)] } },
      { shape: 'water', at: [0, 0.24], waves: [{ high: 0.05, long: 1.5, speed: -0.25 }], fill: 'accent', alpha: 0.5, move: { y: [T('level', -0.32), T('lean', -1.4)] } },
      // from the side: the folded boat as one sheet with two shades, each part as wide as the other, so that both turn round the same middle
      { shape: 'path', points: [[-0.56, -0.06], [-0.2, -0.06], [0, -0.52], [0.2, -0.06], [0.56, -0.06], [0.34, 0.28], [-0.34, 0.28]], fill: '#f4efe6', line: '#c9bfae', width: 0.02, alpha: 0, move: { alpha: [FLAT], turn: up, x: side2, y: lift } },
      { shape: 'path', points: [[-0.56, -0.06], [0, 0.06], [0.56, -0.06], [0.34, 0.28], [0, 0.28], [0, -0.52], [0, 0.28], [-0.34, 0.28]], fill: '#ddd3c2', alpha: 0, move: { alpha: [FLAT], turn: up, x: side2, y: lift } },
      // from above: one looks into it
      { shape: 'path', points: [[-0.6, 0], [0, -0.27], [0.6, 0], [0, 0.27]], fill: '#f4efe6', line: '#c9bfae', width: 0.02, seen: ABOVE, move: { alpha: [TIPPED], turn: [T('time', 14, 11)], scale: [T('level', 0.22)] } },
      { shape: 'path', points: [[-0.34, 0], [0, -0.15], [0.34, 0], [0, 0.15]], fill: '#ddd3c2', seen: ABOVE, move: { alpha: [TIPPED], turn: [T('time', 14, 11)], scale: [T('level', 0.22)] } },
      { shape: 'path', points: [[-0.34, 0], [0.34, 0]], open: true, line: '#b9ad99', width: 0.025, seen: ABOVE, move: { alpha: [TIPPED], turn: [T('time', 14, 11)], scale: [T('level', 0.22)] } },
      // from below: its keel, through the water
      { shape: 'path', points: [[-0.46, 0], [0, -0.17], [0.46, 0], [0, 0.17]], fill: '#f4efe6', line: '#8f8674', width: 0.03, seen: BELOW, move: { alpha: [TIPPED], turn: [T('time', 14, 11)], scale: [T('level', 0.22)] } },
      { shape: 'path', points: [[-0.46, 0], [0.46, 0]], open: true, line: '#8f8674', width: 0.04, seen: BELOW, move: { alpha: [TIPPED], turn: [T('time', 14, 11)], scale: [T('level', 0.22)] } },
      { shape: 'water', at: [0, 0.3], waves: [{ high: 0.05, long: 1.9, speed: 0.35 }, { high: 0.025, long: 0.8, speed: -0.5 }], fill: 'accent', alpha: 0, move: { alpha: [FLAT], y: [T('level', -0.32)] } },
      ...[[-0.55, 0.7], [0, 0.78], [0.55, 0.7]].map(([x, y], i) => ({ shape: 'circle', at: [x, y], r: 0.07, fill: '#ffffff', alpha: 0.1, in: ['works'], move: { alpha: [T('time', 0.5, 1.5, [0, 0.33, 0.66][i]), T('time', 0.3, 1.5, [0, 0.33, 0.66][i])] } })),
    ] };
  })(),
  sunrise: (() => {
    const ray = (i) => { const a = (i * Math.PI) / 4, c = Math.cos(a), s = Math.sin(a); return [[c * 0.42, s * 0.42], [c * 0.58, s * 0.58]]; };
    const sun = { x: [T('tilt', 0.3)], y: [T('level', -0.5), T('lean', -0.25)] };
    return { bubble: 1, back: 'side', layers: [
      { shape: 'circle', at: [0, 0.22], r: 0.62, fill: 'warn', alpha: 0.14, move: { ...sun, scale: [T('level', 0.5)] } },
      ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ shape: 'path', points: ray(i).map(([x, y]) => [+x.toFixed(3), +(y + 0.22).toFixed(3)]), open: true, line: 'warn', width: 0.06, alpha: 0.35, in: ['hears', 'speaks', 'works'], move: { ...sun, alpha: [T('level', 0.6), T('travel', 0.25, 2, i / 8)] } })),
      { shape: 'circle', at: [0, 0.22], r: 0.32, fill: 'warn', move: { ...sun, scale: [T('level', 0.15)] } },
      { shape: 'circle', at: [0, 0.22], r: 0.18, line: 'side', width: 0.05, alpha: 0, in: ['works'], move: { ...sun, scale: [T('time', 0.4, 1.8)], alpha: [T('time', 0.8, 1.8, 0.25)] } },
      { shape: 'path', points: [[-1.5, 2], [-1.5, 0.42], [-0.7, 0.3], [-0.2, 0.5], [0.4, 0.22], [1.5, 0.5], [1.5, 2]], smooth: true, fill: 'good', alpha: 0.55, move: { x: [T('tilt', 0.18)], y: [T('lean', 0.35)] } },
      { shape: 'path', points: [[-1.5, 2], [-1.5, 0.6], [-0.5, 0.62], [0.2, 0.42], [0.8, 0.7], [1.5, 0.55], [1.5, 2]], smooth: true, fill: 'good', move: { x: [T('tilt', 0.08)], y: [T('lean', 0.5)] } },
    ] };
  })(),
};
mkdirSync('own/bubbles', { recursive: true }); for (const [k, v] of Object.entries(out)) writeFileSync(`own/bubbles/${k}.json`, `${JSON.stringify(v)}\n`);
