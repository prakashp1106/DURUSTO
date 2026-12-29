/**
 * Generates 100 unique, text-free, architectural editorial SVG illustrations
 * — one distinct file per category:subcategory pair in src/data/categories.ts —
 * written to public/images/subtypes/<categoryId>/<slug>.svg.
 *
 * Run with: npx tsx scripts/generate-subtype-assets.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { SERVICE_CATEGORIES } from '../src/data/categories';

export function slugifySubtype(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

interface Palette {
  wallTop: string;
  wallBot: string;
  floor: string;
  accent: string;
  accentSoft: string;
  ink: string;
  metal: string;
  warm: string;
  tileLine: string;
}

const PALETTES: Record<string, Palette> = {
  plumbing: {
    wallTop: '#edf5f5',
    wallBot: '#dbe9ea',
    floor: '#c7dadb',
    accent: '#0f5c5a',
    accentSoft: '#7cbab7',
    ink: '#133538',
    metal: '#94a7ad',
    warm: '#d48d46',
    tileLine: '#bfd3d4',
  },
  electrical: {
    wallTop: '#faf5ea',
    wallBot: '#efe6d5',
    floor: '#ded3be',
    accent: '#c27b00',
    accentSoft: '#f2ca6e',
    ink: '#2d2618',
    metal: '#858d94',
    warm: '#0f5c5a',
    tileLine: '#dfd5c0',
  },
  'ac-cooling': {
    wallTop: '#eef6fa',
    wallBot: '#dae9f2',
    floor: '#c5dbe7',
    accent: '#1a6a8c',
    accentSoft: '#88c5de',
    ink: '#143040',
    metal: '#99aeb8',
    warm: '#0f5c5a',
    tileLine: '#c3d9e6',
  },
  'home-appliances': {
    wallTop: '#f2f5f3',
    wallBot: '#e2eae5',
    floor: '#cdd9d2',
    accent: '#1f625d',
    accentSoft: '#8bc0b9',
    ink: '#18312f',
    metal: '#8d9ea1',
    warm: '#c9883a',
    tileLine: '#c6d5cd',
  },
  carpentry: {
    wallTop: '#f8f2e9',
    wallBot: '#ece2d3',
    floor: '#d8c7ae',
    accent: '#8a5228',
    accentSoft: '#cfa074',
    ink: '#312014',
    metal: '#7c8287',
    warm: '#0f5c5a',
    tileLine: '#d6c5ad',
  },
  painting: {
    wallTop: '#f4f6f1',
    wallBot: '#e5ebe0',
    floor: '#d0d9c9',
    accent: '#3e735c',
    accentSoft: '#9cc4b1',
    ink: '#1f332a',
    metal: '#9aa39f',
    warm: '#cc8a3e',
    tileLine: '#cbd6c4',
  },
  'cleaning-pest': {
    wallTop: '#f0f7f6',
    wallBot: '#dcece9',
    floor: '#c5dcd8',
    accent: '#186e66',
    accentSoft: '#80c9c2',
    ink: '#12322f',
    metal: '#91a8a6',
    warm: '#d18e2b',
    tileLine: '#bdd7d3',
  },
  civil: {
    wallTop: '#f4f2ee',
    wallBot: '#e5e0d8',
    floor: '#cfc8bc',
    accent: '#59656f',
    accentSoft: '#a7b2ba',
    ink: '#22282d',
    metal: '#88929a',
    warm: '#b96f3a',
    tileLine: '#cbc3b7',
  },
  locksmith: {
    wallTop: '#f3f2ee',
    wallBot: '#e4e1d8',
    floor: '#cfcbc0',
    accent: '#354f52',
    accentSoft: '#84a0a3',
    ink: '#1d2729',
    metal: '#a4abb0',
    warm: '#b9832f',
    tileLine: '#c9c4b8',
  },
  'electronics-tech': {
    wallTop: '#eff3f7',
    wallBot: '#dde5ee',
    floor: '#c7d2df',
    accent: '#1d4f7a',
    accentSoft: '#7faad0',
    ink: '#162738',
    metal: '#8c99a8',
    warm: '#0f766e',
    tileLine: '#c4d0dd',
  },
  'installation-handyman': {
    wallTop: '#f6f3ed',
    wallBot: '#e8e2d7',
    floor: '#d4ccbe',
    accent: '#285c5a',
    accentSoft: '#87b2af',
    ink: '#1f2d2c',
    metal: '#8d9497',
    warm: '#c97d28',
    tileLine: '#cdc5b8',
  },
  vehicle: {
    wallTop: '#f2f4f5',
    wallBot: '#e1e6e9',
    floor: '#cbd3d8',
    accent: '#244b5a',
    accentSoft: '#7da2b0',
    ink: '#192830',
    metal: '#96a2a8',
    warm: '#c85a32',
    tileLine: '#c3ccd1',
  },
  laundry: {
    wallTop: '#f3f6f8',
    wallBot: '#e1eaf0',
    floor: '#cbdae3',
    accent: '#2d6a87',
    accentSoft: '#8abbd1',
    ink: '#172e3a',
    metal: '#9bb0bb',
    warm: '#c99352',
    tileLine: '#c4d4de',
  },
  gardening: {
    wallTop: '#f2f6ef',
    wallBot: '#e0ead9',
    floor: '#cbd8c1',
    accent: '#2e6b3f',
    accentSoft: '#85bd92',
    ink: '#17301e',
    metal: '#88968a',
    warm: '#b96e3f',
    tileLine: '#c1d0b7',
  },
  shifting: {
    wallTop: '#f7f2ea',
    wallBot: '#eae1d2',
    floor: '#d6c8b3',
    accent: '#8c5d2f',
    accentSoft: '#cfa67c',
    ink: '#2d2015',
    metal: '#899096',
    warm: '#0f5c5a',
    tileLine: '#d1c2ab',
  },
  commercial: {
    wallTop: '#f1f4f4',
    wallBot: '#dfe6e7',
    floor: '#c8d3d4',
    accent: '#184e54',
    accentSoft: '#7ba9ad',
    ink: '#13282b',
    metal: '#8e9da0',
    warm: '#c2842e',
    tileLine: '#c2ced0',
  },
};

function drawBackdrop(p: Palette, seed: number): string {
  const tileStep = 40 + (seed % 3) * 8;
  const gridMode = seed % 4;
  let pattern = '';
  if (gridMode === 0) {
    // subtle horizontal wall paneling / tiles
    for (let y = 56; y < 252; y += tileStep) {
      pattern += `<line x1="0" y1="${y}" x2="480" y2="${y}" stroke="${p.tileLine}" stroke-width="1" opacity="0.55"/>`;
    }
  } else if (gridMode === 1) {
    // soft architectural grid
    for (let x = 60; x < 480; x += 60) {
      pattern += `<line x1="${x}" y1="0" x2="${x}" y2="262" stroke="${p.tileLine}" stroke-width="1" opacity="0.38"/>`;
    }
    for (let y = 66; y < 262; y += 66) {
      pattern += `<line x1="0" y1="${y}" x2="480" y2="${y}" stroke="${p.tileLine}" stroke-width="1" opacity="0.38"/>`;
    }
  } else if (gridMode === 2) {
    // calm diagonal sunlight window beam
    pattern = `<polygon points="340,0 480,0 480,262 210,262" fill="#ffffff" opacity="0.28"/>`;
  } else {
    // vertical architectural slats accent on edge
    for (let x = 28; x < 108; x += 16) {
      pattern += `<rect x="${x}" y="0" width="6" height="262" rx="3" fill="${p.tileLine}" opacity="0.38"/>`;
    }
  }

  return `
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${p.wallTop}"/>
      <stop offset="100%" stop-color="${p.wallBot}"/>
    </linearGradient>
    <linearGradient id="accentGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${p.accent}"/>
      <stop offset="100%" stop-color="${p.ink}"/>
    </linearGradient>
    <linearGradient id="softGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.92"/>
      <stop offset="100%" stop-color="${p.wallBot}" stop-opacity="0.96"/>
    </linearGradient>
    <filter id="sh" x="-15%" y="-15%" width="130%" height="140%">
      <feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="${p.ink}" flood-opacity="0.12"/>
    </filter>
  </defs>
  <rect width="480" height="360" fill="url(#bg)"/>
  ${pattern}
  <rect x="0" y="262" width="480" height="98" fill="${p.floor}"/>
  <line x1="0" y1="262" x2="480" y2="262" stroke="${p.tileLine}" stroke-width="1.5"/>
  <ellipse cx="240" cy="284" rx="${118 + (seed % 4) * 12}" ry="16" fill="${p.ink}" opacity="0.09"/>
  <circle cx="${74 + (seed * 37) % 330}" cy="${68 + (seed * 19) % 70}" r="${32 + (seed % 3) * 12}" fill="#ffffff" opacity="0.34"/>
  `;
}

// Reusable crisp primitives
function wrench(cx: number, cy: number, rot: number, color: string): string {
  return `<g transform="translate(${cx},${cy}) rotate(${rot})">
    <rect x="-42" y="-7" width="76" height="14" rx="7" fill="${color}"/>
    <circle cx="38" cy="0" r="16" fill="${color}"/>
    <rect x="33" y="-6" width="22" height="12" rx="2" fill="#edf5f5"/>
    <circle cx="-40" cy="0" r="11" fill="${color}"/>
    <circle cx="-40" cy="0" r="4" fill="#ffffff" opacity="0.65"/>
  </g>`;
}

function screwdriver(cx: number, cy: number, rot: number, handle: string, shaft: string): string {
  return `<g transform="translate(${cx},${cy}) rotate(${rot})">
    <rect x="-48" y="-9" width="38" height="18" rx="9" fill="${handle}"/>
    <rect x="-10" y="-3" width="52" height="6" rx="3" fill="${shaft}"/>
    <polygon points="42,-4 52,-2 52,2 42,4" fill="${shaft}"/>
  </g>`;
}

function droplet(x: number, y: number, s: number, color: string): string {
  return `<path d="M${x} ${y - s} C${x + s * 0.9} ${y + s * 0.1}, ${x + s * 0.8} ${y + s}, ${x} ${y + s} C${x - s * 0.8} ${y + s}, ${x - s * 0.9} ${y + s * 0.1}, ${x} ${y - s} Z" fill="${color}"/>`;
}

function spark(x: number, y: number, s: number, color: string): string {
  return `<polygon points="${x},${y - s} ${x + s * 0.28},${y - s * 0.28} ${x + s},${y} ${x + s * 0.28},${y + s * 0.28} ${x},${y + s} ${x - s * 0.28},${y + s * 0.28} ${x - s},${y} ${x - s * 0.28},${y - s * 0.28}" fill="${color}"/>`;
}

function checkShield(x: number, y: number, s: number, accent: string): string {
  return `<g transform="translate(${x},${y}) scale(${s})">
    <path d="M0 -34 L28 -22 V4 C28 22 14 34 0 40 C-14 34 -28 22 -28 4 V-22 Z" fill="${accent}"/>
    <path d="M-11 2 L-3 10 L13 -8" fill="none" stroke="#ffffff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
  </g>`;
}

function drawSubject(key: string, p: Palette): string {
  switch (key) {
    // ===== PLUMBING (8) =====
    case 'plumbing:water-leakage':
      return `<g filter="url(#sh)">
        <rect x="88" y="96" width="132" height="32" rx="8" fill="${p.metal}"/>
        <rect x="256" y="96" width="136" height="32" rx="8" fill="${p.metal}"/>
        <rect x="210" y="88" width="56" height="48" rx="10" fill="${p.accent}"/>
        <line x1="238" y1="88" x2="238" y2="136" stroke="${p.ink}" stroke-width="3" opacity="0.5"/>
        ${droplet(238, 168, 14, '#2d93ad')}
        ${droplet(238, 212, 10, '#44a9c2')}
        <ellipse cx="238" cy="272" rx="68" ry="11" fill="#44a9c2" opacity="0.55"/>
        <ellipse cx="238" cy="272" rx="40" ry="6" fill="none" stroke="#ffffff" stroke-width="2" opacity="0.7"/>
      </g>`;
    case 'plumbing:tap-and-pipe-repair':
      return `<g filter="url(#sh)">
        <rect x="132" y="218" width="216" height="22" rx="10" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="2"/>
        <rect x="180" y="138" width="28" height="86" rx="6" fill="${p.metal}"/>
        <path d="M194 146 Q194 98 250 98 L272 98 Q296 98 296 122 L296 144" fill="none" stroke="${p.metal}" stroke-width="22" stroke-linecap="round"/>
        <rect x="164" y="114" width="60" height="14" rx="7" fill="${p.accent}"/>
        <circle cx="194" cy="121" r="10" fill="${p.ink}"/>
        ${wrench(286, 206, -24, p.accent)}
      </g>`;
    case 'plumbing:drain-blockage':
      return `<g filter="url(#sh)">
        <rect x="128" y="220" width="224" height="32" rx="8" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="2"/>
        <rect x="172" y="228" width="136" height="16" rx="8" fill="${p.ink}" opacity="0.82"/>
        <g stroke="${p.floor}" stroke-width="4" stroke-linecap="round">
          <line x1="196" y1="228" x2="196" y2="244"/>
          <line x1="218" y1="228" x2="218" y2="244"/>
          <line x1="240" y1="228" x2="240" y2="244"/>
          <line x1="262" y1="228" x2="262" y2="244"/>
          <line x1="284" y1="228" x2="284" y2="244"/>
        </g>
        <rect x="231" y="72" width="18" height="122" rx="9" fill="${p.warm}"/>
        <path d="M196 220 C196 184 284 184 284 220 Z" fill="${p.accent}"/>
        <rect x="190" y="214" width="100" height="12" rx="6" fill="${p.ink}"/>
      </g>`;
    case 'plumbing:bathroom-fittings':
      return `<g filter="url(#sh)">
        <rect x="116" y="76" width="110" height="118" rx="14" fill="#d9eef0" stroke="${p.metal}" stroke-width="6"/>
        <line x1="138" y1="100" x2="180" y2="142" stroke="#ffffff" stroke-width="5" stroke-linecap="round" opacity="0.7"/>
        <path d="M266 200 L372 200 L360 250 L278 250 Z" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="306" y="250" width="26" height="32" fill="${p.metal}"/>
        <path d="M318 198 L318 164 Q318 148 338 148" fill="none" stroke="${p.accent}" stroke-width="10" stroke-linecap="round"/>
        <rect x="128" y="220" width="84" height="12" rx="6" fill="${p.accent}"/>
        <rect x="144" y="198" width="20" height="22" rx="4" fill="${p.warm}"/>
        <rect x="176" y="190" width="22" height="30" rx="5" fill="${p.accentSoft}"/>
      </g>`;
    case 'plumbing:kitchen-fittings':
      return `<g filter="url(#sh)">
        <rect x="92" y="196" width="296" height="18" rx="6" fill="${p.accent}"/>
        <rect x="116" y="214" width="248" height="62" rx="4" fill="url(#softGrad)" stroke="${p.tileLine}" stroke-width="2"/>
        <rect x="146" y="182" width="188" height="22" rx="6" fill="${p.metal}"/>
        <path d="M238 182 L238 112 Q238 84 268 84 L282 84 Q298 84 298 106 L298 122" fill="none" stroke="${p.ink}" stroke-width="12" stroke-linecap="round"/>
        <path d="M298 134 L298 172" stroke="#44a9c2" stroke-width="5" stroke-dasharray="8 7" stroke-linecap="round"/>
        <rect x="120" y="232" width="90" height="28" rx="4" fill="${p.accentSoft}" opacity="0.45"/>
        <rect x="270" y="232" width="70" height="28" rx="4" fill="${p.accentSoft}" opacity="0.45"/>
      </g>`;
    case 'plumbing:flush-and-shower-repair':
      return `<g filter="url(#sh)">
        <path d="M126 106 L220 106 Q240 106 240 124 L240 138" fill="none" stroke="${p.metal}" stroke-width="12" stroke-linecap="round"/>
        <rect x="200" y="136" width="80" height="16" rx="8" fill="${p.accent}"/>
        <g stroke="#399bb5" stroke-width="3.5" stroke-dasharray="6 9" stroke-linecap="round">
          <line x1="214" y1="162" x2="206" y2="238"/>
          <line x1="230" y1="162" x2="226" y2="246"/>
          <line x1="248" y1="162" x2="250" y2="246"/>
          <line x1="266" y1="162" x2="274" y2="238"/>
        </g>
        <rect x="304" y="128" width="66" height="84" rx="10" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="322" y="142" width="30" height="18" rx="6" fill="${p.accent}"/>
        <line x1="337" y1="142" x2="337" y2="160" stroke="#ffffff" stroke-width="2"/>
      </g>`;
    case 'plumbing:water-tank-and-motor-repair':
      return `<g filter="url(#sh)">
        <rect x="116" y="76" width="142" height="164" rx="18" fill="${p.accent}"/>
        <rect x="116" y="114" width="142" height="14" fill="${p.ink}" opacity="0.22"/>
        <rect x="116" y="156" width="142" height="14" fill="${p.ink}" opacity="0.22"/>
        <rect x="116" y="198" width="142" height="14" fill="${p.ink}" opacity="0.22"/>
        <rect x="156" y="62" width="62" height="16" rx="6" fill="${p.ink}"/>
        <path d="M258 214 L302 214" stroke="${p.metal}" stroke-width="14"/>
        <rect x="300" y="182" width="84" height="58" rx="12" fill="${p.ink}"/>
        <circle cx="342" cy="211" r="18" fill="${p.accentSoft}"/>
        <circle cx="342" cy="211" r="7" fill="${p.ink}"/>
        <rect x="308" y="240" width="68" height="14" rx="4" fill="${p.metal}"/>
      </g>`;
    case 'plumbing:pipeline-related-problems':
      return `<g filter="url(#sh)">
        <path d="M84 108 H200 V192 H302 V126 H396" fill="none" stroke="${p.metal}" stroke-width="26" stroke-linejoin="round" stroke-linecap="round"/>
        <path d="M84 108 H200 V192 H302 V126 H396" fill="none" stroke="#ffffff" stroke-width="5" stroke-dasharray="14 26" opacity="0.5"/>
        <rect x="182" y="138" width="36" height="16" rx="4" fill="${p.accent}"/>
        <rect x="284" y="148" width="36" height="16" rx="4" fill="${p.accent}"/>
        <circle cx="200" cy="192" r="22" fill="${p.warm}"/>
        <rect x="193" y="176" width="14" height="32" rx="4" fill="#ffffff" opacity="0.9"/>
        <circle cx="302" cy="126" r="18" fill="${p.accent}"/>
      </g>`;

    // ===== ELECTRICAL (7) =====
    case 'electrical:switch-and-socket-repair':
      return `<g filter="url(#sh)">
        <rect x="128" y="88" width="224" height="156" rx="18" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="156" y="122" width="44" height="86" rx="8" fill="${p.wallBot}" stroke="${p.tileLine}" stroke-width="2"/>
        <rect x="166" y="136" width="24" height="34" rx="4" fill="${p.accent}"/>
        <rect x="218" y="122" width="44" height="86" rx="8" fill="${p.wallBot}" stroke="${p.tileLine}" stroke-width="2"/>
        <rect x="228" y="156" width="24" height="34" rx="4" fill="${p.ink}"/>
        <rect x="282" y="122" width="46" height="86" rx="10" fill="${p.wallBot}" stroke="${p.tileLine}" stroke-width="2"/>
        <circle cx="305" cy="146" r="7" fill="${p.ink}"/>
        <circle cx="294" cy="176" r="5" fill="${p.ink}"/>
        <circle cx="316" cy="176" r="5" fill="${p.ink}"/>
        ${screwdriver(334, 240, -145, p.accent, p.metal)}
      </g>`;
    case 'electrical:wiring-problems':
      return `<g filter="url(#sh)">
        <path d="M90 124 C170 80, 210 218, 290 162 C330 132, 360 126, 396 126" fill="none" stroke="${p.warm}" stroke-width="10" stroke-linecap="round"/>
        <path d="M90 176 C170 232, 240 94, 320 144 C350 162, 370 176, 396 176" fill="none" stroke="${p.accent}" stroke-width="10" stroke-linecap="round"/>
        <path d="M90 222 C180 222, 260 198, 396 222" fill="none" stroke="${p.ink}" stroke-width="8" stroke-linecap="round"/>
        <rect x="214" y="112" width="52" height="104" rx="10" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <circle cx="240" cy="142" r="9" fill="${p.accent}"/>
        <circle cx="240" cy="186" r="9" fill="${p.warm}"/>
      </g>`;
    case 'electrical:short-circuits':
      return `<g filter="url(#sh)">
        <rect x="148" y="96" width="184" height="148" rx="18" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <circle cx="212" cy="170" r="10" fill="${p.ink}"/>
        <circle cx="268" cy="170" r="10" fill="${p.ink}"/>
        <polygon points="248,74 214,158 242,158 228,238 278,142 246,142" fill="${p.accent}" stroke="#ffffff" stroke-width="4" stroke-linejoin="round"/>
        ${spark(146, 108, 16, p.accent)}
        ${spark(336, 118, 14, '#c2410c')}
        ${spark(328, 224, 12, p.accent)}
      </g>`;
    case 'electrical:fan-and-light-installation':
      return `<g filter="url(#sh)">
        <rect x="233" y="42" width="14" height="58" rx="5" fill="${p.metal}"/>
        <polygon points="240,104 102,124 108,140 240,122" fill="${p.ink}"/>
        <polygon points="240,104 378,124 372,140 240,122" fill="${p.ink}"/>
        <circle cx="240" cy="116" r="24" fill="${p.accent}"/>
        <circle cx="240" cy="116" r="9" fill="#ffffff"/>
        <path d="M180 206 C180 174 300 174 300 206 Z" fill="${p.accentSoft}" opacity="0.5"/>
        <circle cx="240" cy="212" r="26" fill="#fff5cf" stroke="${p.accent}" stroke-width="4"/>
        <rect x="228" y="236" width="24" height="14" rx="5" fill="${p.metal}"/>
      </g>`;
    case 'electrical:mcb-and-electrical-panel-issues':
      return `<g filter="url(#sh)">
        <rect x="116" y="76" width="248" height="178" rx="16" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="136" y="102" width="208" height="126" rx="10" fill="${p.ink}" opacity="0.08"/>
        ${[0, 1, 2, 3, 4].map((i) => {
          const x = 152 + i * 38;
          const tripped = i === 2;
          return `<rect x="${x}" y="116" width="28" height="96" rx="5" fill="#ffffff" stroke="${p.metal}" stroke-width="2"/>
            <rect x="${x + 5}" y="${tripped ? 172 : 134}" width="18" height="22" rx="3" fill="${tripped ? '#c2410c' : p.warm}"/>
            <circle cx="${x + 14}" cy="${tripped ? 128 : 196}" r="4" fill="${tripped ? '#c2410c' : p.accent}"/>`;
        }).join('')}
      </g>`;
    case 'electrical:inverter-and-battery-repair':
      return `<g filter="url(#sh)">
        <rect x="120" y="140" width="166" height="114" rx="14" fill="${p.ink}"/>
        <rect x="140" y="124" width="30" height="18" rx="4" fill="${p.accent}"/>
        <rect x="236" y="124" width="30" height="18" rx="4" fill="#c2410c"/>
        <polygon points="208,166 184,202 204,202 196,232 224,192 204,192" fill="${p.accentSoft}"/>
        <rect x="304" y="116" width="76" height="138" rx="12" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="320" y="138" width="44" height="26" rx="5" fill="${p.warm}"/>
        <circle cx="332" cy="188" r="5" fill="#157347"/>
        <circle cx="352" cy="188" r="5" fill="${p.accent}"/>
      </g>`;
    case 'electrical:earthing-problems':
      return `<g filter="url(#sh)">
        <circle cx="240" cy="118" r="48" fill="${p.accentSoft}" opacity="0.35"/>
        <line x1="240" y1="68" x2="240" y2="176" stroke="${p.accent}" stroke-width="10" stroke-linecap="round"/>
        <line x1="176" y1="176" x2="304" y2="176" stroke="${p.ink}" stroke-width="10" stroke-linecap="round"/>
        <line x1="198" y1="202" x2="282" y2="202" stroke="${p.ink}" stroke-width="10" stroke-linecap="round"/>
        <line x1="220" y1="228" x2="260" y2="228" stroke="${p.ink}" stroke-width="10" stroke-linecap="round"/>
        <rect x="226" y="250" width="28" height="32" rx="4" fill="${p.warm}"/>
      </g>`;

    // ===== AC & COOLING (7) =====
    case 'ac-cooling:ac-servicing':
      return `<g filter="url(#sh)">
        <rect x="96" y="88" width="288" height="92" rx="18" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="116" y="150" width="248" height="14" rx="7" fill="${p.ink}" opacity="0.8"/>
        <circle cx="348" cy="118" r="5" fill="${p.accent}"/>
        <path d="M150 184 Q140 218 160 242" fill="none" stroke="${p.accentSoft}" stroke-width="6" stroke-linecap="round"/>
        <path d="M240 184 Q230 222 250 246" fill="none" stroke="${p.accent}" stroke-width="6" stroke-linecap="round"/>
        <path d="M330 184 Q320 218 340 242" fill="none" stroke="${p.accentSoft}" stroke-width="6" stroke-linecap="round"/>
        ${spark(196, 120, 12, p.accent)}
        ${spark(286, 114, 9, p.accentSoft)}
      </g>`;
    case 'ac-cooling:cooling-problems':
      return `<g filter="url(#sh)">
        <rect x="92" y="92" width="198" height="72" rx="14" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="110" y="142" width="162" height="10" rx="5" fill="${p.ink}" opacity="0.7"/>
        <rect x="318" y="80" width="44" height="162" rx="22" fill="#ffffff" stroke="${p.metal}" stroke-width="3"/>
        <circle cx="340" cy="218" r="24" fill="${p.accent}"/>
        <rect x="331" y="138" width="18" height="76" rx="9" fill="${p.accent}"/>
        <g stroke="${p.accent}" stroke-width="4" stroke-linecap="round" opacity="0.8">
          <line x1="168" y1="202" x2="168" y2="246"/><line x1="146" y1="224" x2="190" y2="224"/>
          <line x1="152" y1="208" x2="184" y2="240"/><line x1="184" y1="208" x2="152" y2="240"/>
        </g>
      </g>`;
    case 'ac-cooling:ac-installation':
      return `<g filter="url(#sh)">
        <rect x="108" y="96" width="264" height="86" rx="16" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="118" y="182" width="16" height="44" rx="4" fill="${p.accent}"/>
        <rect x="346" y="182" width="16" height="44" rx="4" fill="${p.accent}"/>
        <rect x="164" y="218" width="152" height="22" rx="6" fill="#2e7d5b"/>
        <rect x="220" y="223" width="40" height="12" rx="6" fill="#e6f5ec"/>
        <circle cx="240" cy="229" r="4" fill="#18603e"/>
      </g>`;
    case 'ac-cooling:water-leakage':
      return `<g filter="url(#sh)">
        <rect x="104" y="84" width="272" height="82" rx="16" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="128" y="142" width="224" height="11" rx="5" fill="${p.ink}" opacity="0.72"/>
        ${droplet(172, 190, 12, '#1a7ca4')}
        ${droplet(234, 218, 13, '#339dc7')}
        ${droplet(302, 196, 10, '#1a7ca4')}
        <path d="M128 248 H352 L342 266 H138 Z" fill="${p.accentSoft}" opacity="0.65"/>
      </g>`;
    case 'ac-cooling:gas-leakage-diagnosis':
      return `<g filter="url(#sh)">
        <circle cx="196" cy="166" r="58" fill="#ffffff" stroke="${p.accent}" stroke-width="10"/>
        <path d="M156 190 A52 52 0 1 1 236 190" fill="none" stroke="${p.accentSoft}" stroke-width="8" stroke-linecap="round"/>
        <line x1="196" y1="166" x2="226" y2="132" stroke="#c2410c" stroke-width="6" stroke-linecap="round"/>
        <circle cx="196" cy="166" r="9" fill="${p.ink}"/>
        <path d="M254 166 H342 V244" fill="none" stroke="${p.metal}" stroke-width="14" stroke-linecap="round"/>
        <rect x="302" y="182" width="80" height="72" rx="14" fill="${p.accent}"/>
        <circle cx="342" cy="176" r="10" fill="${p.ink}"/>
      </g>`;
    case 'ac-cooling:cooler-repair':
      return `<g filter="url(#sh)">
        <rect x="148" y="76" width="184" height="184" rx="18" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <circle cx="240" cy="156" r="54" fill="${p.ink}" opacity="0.1"/>
        <circle cx="240" cy="156" r="46" fill="none" stroke="${p.accent}" stroke-width="6"/>
        <circle cx="240" cy="156" r="14" fill="${p.accent}"/>
        <ellipse cx="240" cy="126" rx="12" ry="22" fill="${p.accentSoft}"/>
        <ellipse cx="240" cy="186" rx="12" ry="22" fill="${p.accentSoft}"/>
        <ellipse cx="210" cy="156" rx="22" ry="12" fill="${p.accentSoft}"/>
        <ellipse cx="270" cy="156" rx="22" ry="12" fill="${p.accentSoft}"/>
        <rect x="172" y="226" width="136" height="16" rx="6" fill="${p.accent}"/>
      </g>`;
    case 'ac-cooling:ventilation-problems':
      return `<g filter="url(#sh)">
        <rect x="128" y="96" width="224" height="148" rx="18" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        ${[0, 1, 2, 3].map((i) => `<rect x="150" y="${120 + i * 26}" width="180" height="14" rx="7" fill="${p.accent}" opacity="${0.35 + i * 0.16}"/>`).join('')}
        <path d="M92 150 H134 M86 184 H126" stroke="${p.accentSoft}" stroke-width="6" stroke-linecap="round"/>
        <path d="M352 146 H392 M360 180 H398" stroke="${p.accent}" stroke-width="6" stroke-linecap="round"/>
      </g>`;

    // ===== HOME APPLIANCES (8) =====
    case 'home-appliances:washing-machine-repair':
      return `<g filter="url(#sh)">
        <rect x="148" y="68" width="184" height="196" rx="18" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="166" y="84" width="60" height="18" rx="6" fill="${p.tileLine}"/>
        <circle cx="296" cy="93" r="10" fill="${p.accent}"/>
        <circle cx="240" cy="182" r="56" fill="${p.ink}"/>
        <circle cx="240" cy="182" r="42" fill="#8fd0da"/>
        <path d="M202 186 Q224 166 242 186 T278 184 A42 42 0 0 1 202 186 Z" fill="${p.accent}"/>
        <rect x="278" y="170" width="16" height="24" rx="6" fill="#ffffff"/>
      </g>`;
    case 'home-appliances:refrigerator-repair':
      return `<g filter="url(#sh)">
        <rect x="162" y="54" width="156" height="212" rx="18" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <line x1="162" y1="130" x2="318" y2="130" stroke="${p.metal}" stroke-width="4"/>
        <rect x="184" y="78" width="10" height="34" rx="5" fill="${p.accent}"/>
        <rect x="184" y="154" width="10" height="58" rx="5" fill="${p.accent}"/>
        <circle cx="288" cy="176" r="18" fill="${p.accentSoft}" opacity="0.45"/>
        <line x1="288" y1="164" x2="288" y2="188" stroke="${p.accent}" stroke-width="3"/>
        <line x1="276" y1="176" x2="300" y2="176" stroke="${p.accent}" stroke-width="3"/>
      </g>`;
    case 'home-appliances:microwave-and-oven-repair':
      return `<g filter="url(#sh)">
        <rect x="108" y="102" width="264" height="148" rx="18" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="130" y="124" width="176" height="104" rx="10" fill="${p.ink}"/>
        <rect x="144" y="138" width="148" height="76" rx="6" fill="${p.warm}" opacity="0.35"/>
        <rect x="178" y="182" width="80" height="14" rx="6" fill="#ffffff" opacity="0.7"/>
        <circle cx="338" cy="140" r="12" fill="${p.accent}"/>
        <circle cx="338" cy="178" r="12" fill="${p.accentSoft}"/>
        <rect x="322" y="206" width="32" height="16" rx="6" fill="${p.accent}"/>
      </g>`;
    case 'home-appliances:dishwasher-repair':
      return `<g filter="url(#sh)">
        <rect x="144" y="76" width="192" height="188" rx="16" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="144" y="76" width="192" height="40" rx="12" fill="${p.accent}"/>
        <rect x="196" y="128" width="88" height="10" rx="5" fill="${p.metal}"/>
        <circle cx="240" cy="192" r="40" fill="#ffffff" stroke="${p.accentSoft}" stroke-width="5"/>
        <circle cx="206" cy="170" r="16" fill="${p.accentSoft}" opacity="0.5"/>
        <circle cx="274" cy="212" r="12" fill="#44a9c2" opacity="0.45"/>
        ${spark(284, 152, 10, p.warm)}
      </g>`;
    case 'home-appliances:ro-and-water-purifier-repair':
      return `<g filter="url(#sh)">
        <rect x="166" y="70" width="148" height="186" rx="20" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="186" y="102" width="108" height="90" rx="12" fill="#cdeef4"/>
        <path d="M186 154 Q212 138 240 154 T294 150 V192 H186 Z" fill="#2d93ad" opacity="0.72"/>
        <rect x="228" y="206" width="24" height="32" rx="6" fill="${p.ink}"/>
        ${droplet(240, 260, 9, '#2d93ad')}
      </g>`;
    case 'home-appliances:geyser-repair':
      return `<g filter="url(#sh)">
        <rect x="158" y="64" width="164" height="176" rx="34" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="158" y="196" width="164" height="44" rx="18" fill="${p.accent}"/>
        <circle cx="240" cy="138" r="24" fill="#fff0db" stroke="${p.warm}" stroke-width="5"/>
        <path d="M240 124 L240 138 L250 144" stroke="${p.warm}" stroke-width="4" fill="none" stroke-linecap="round"/>
        <rect x="196" y="240" width="16" height="34" rx="5" fill="#c2410c"/>
        <rect x="268" y="240" width="16" height="34" rx="5" fill="#2d93ad"/>
      </g>`;
    case 'home-appliances:mixer-and-grinder-repair':
      return `<g filter="url(#sh)">
        <rect x="164" y="176" width="152" height="86" rx="18" fill="${p.accent}"/>
        <circle cx="240" cy="218" r="22" fill="#ffffff"/>
        <circle cx="240" cy="218" r="10" fill="${p.ink}"/>
        <path d="M188 176 L196 92 H284 L292 176 Z" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="182" y="78" width="116" height="16" rx="8" fill="${p.ink}"/>
        <path d="M292 110 H318 V152 H292" fill="none" stroke="${p.ink}" stroke-width="8" stroke-linejoin="round"/>
      </g>`;
    case 'home-appliances:television-repair':
      return `<g filter="url(#sh)">
        <rect x="102" y="84" width="276" height="156" rx="14" fill="${p.ink}"/>
        <rect x="116" y="98" width="248" height="128" rx="8" fill="${p.accentSoft}" opacity="0.32"/>
        <circle cx="240" cy="162" r="32" fill="#ffffff" opacity="0.85"/>
        <polygon points="232,148 258,162 232,176" fill="${p.accent}"/>
        <rect x="228" y="240" width="24" height="22" fill="${p.metal}"/>
        <rect x="186" y="256" width="108" height="10" rx="5" fill="${p.ink}"/>
      </g>`;

    // ===== CARPENTRY (6) =====
    case 'carpentry:door-and-window-repair':
      return `<g filter="url(#sh)">
        <rect x="160" y="64" width="160" height="202" rx="10" fill="${p.accent}"/>
        <rect x="182" y="88" width="116" height="66" rx="6" fill="${p.accentSoft}" opacity="0.45"/>
        <rect x="182" y="170" width="116" height="72" rx="6" fill="${p.accentSoft}" opacity="0.45"/>
        <circle cx="292" cy="164" r="10" fill="#f3d28f"/>
        <rect x="150" y="102" width="14" height="28" rx="3" fill="${p.metal}"/>
        <rect x="150" y="206" width="14" height="28" rx="3" fill="${p.metal}"/>
      </g>`;
    case 'carpentry:furniture-assembly':
      return `<g filter="url(#sh)">
        <rect x="136" y="112" width="208" height="20" rx="6" fill="${p.accent}"/>
        <rect x="154" y="132" width="16" height="118" rx="5" fill="${p.ink}"/>
        <rect x="310" y="132" width="16" height="118" rx="5" fill="${p.ink}"/>
        <rect x="154" y="196" width="172" height="12" rx="4" fill="${p.accentSoft}"/>
        ${screwdriver(268, 92, 32, p.warm, p.metal)}
      </g>`;
    case 'carpentry:bed-table-and-chair-repair':
      return `<g filter="url(#sh)">
        <rect x="116" y="112" width="24" height="148" rx="8" fill="${p.accent}"/>
        <rect x="344" y="156" width="20" height="104" rx="8" fill="${p.accent}"/>
        <rect x="134" y="196" width="218" height="32" rx="8" fill="${p.accentSoft}"/>
        <rect x="140" y="164" width="206" height="36" rx="14" fill="#ffffff" stroke="${p.tileLine}" stroke-width="3"/>
        <rect x="148" y="142" width="64" height="28" rx="12" fill="${p.warm}" opacity="0.5"/>
      </g>`;
    case 'carpentry:wardrobe-and-cupboard-repair':
      return `<g filter="url(#sh)">
        <rect x="134" y="66" width="212" height="198" rx="10" fill="${p.accent}"/>
        <rect x="148" y="80" width="88" height="170" rx="5" fill="${p.accentSoft}"/>
        <rect x="244" y="80" width="88" height="170" rx="5" fill="${p.accentSoft}"/>
        <rect x="220" y="148" width="8" height="34" rx="4" fill="${p.ink}"/>
        <rect x="252" y="148" width="8" height="34" rx="4" fill="${p.ink}"/>
      </g>`;
    case 'carpentry:modular-kitchen-work':
      return `<g filter="url(#sh)">
        <rect x="92" y="72" width="136" height="72" rx="8" fill="${p.accent}"/>
        <rect x="242" y="72" width="146" height="72" rx="8" fill="${p.accentSoft}"/>
        <rect x="92" y="182" width="296" height="16" rx="5" fill="${p.ink}"/>
        <rect x="96" y="198" width="90" height="68" rx="5" fill="${p.accentSoft}"/>
        <rect x="195" y="198" width="90" height="68" rx="5" fill="${p.accent}"/>
        <rect x="294" y="198" width="90" height="68" rx="5" fill="${p.accentSoft}"/>
        <rect x="128" y="212" width="26" height="6" rx="3" fill="${p.ink}"/>
        <rect x="227" y="212" width="26" height="6" rx="3" fill="#ffffff"/>
        <rect x="326" y="212" width="26" height="6" rx="3" fill="${p.ink}"/>
      </g>`;
    case 'carpentry:lock-and-hinge-repair':
      return `<g filter="url(#sh)">
        <rect x="136" y="82" width="80" height="184" rx="8" fill="${p.metal}"/>
        <rect x="264" y="82" width="80" height="184" rx="8" fill="${p.metal}"/>
        <rect x="212" y="102" width="56" height="38" rx="10" fill="${p.accent}"/>
        <rect x="212" y="206" width="56" height="38" rx="10" fill="${p.accent}"/>
        <circle cx="176" cy="122" r="10" fill="${p.ink}"/>
        <circle cx="304" cy="122" r="10" fill="${p.ink}"/>
        <circle cx="176" cy="224" r="10" fill="${p.ink}"/>
        <circle cx="304" cy="224" r="10" fill="${p.ink}"/>
      </g>`;

    // ===== PAINTING (7) =====
    case 'painting:interior-painting':
      return `<g filter="url(#sh)">
        <rect x="116" y="70" width="248" height="170" rx="12" fill="url(#softGrad)" stroke="${p.tileLine}" stroke-width="2"/>
        <rect x="116" y="70" width="130" height="170" rx="10" fill="${p.accentSoft}" opacity="0.72"/>
        <rect x="220" y="96" width="106" height="36" rx="10" fill="${p.accent}"/>
        <path d="M273 132 V176 H232 V248" fill="none" stroke="${p.ink}" stroke-width="8" stroke-linejoin="round" stroke-linecap="round"/>
        <rect x="218" y="220" width="28" height="44" rx="10" fill="${p.warm}"/>
      </g>`;
    case 'painting:exterior-painting':
      return `<g filter="url(#sh)">
        <polygon points="104,132 240,64 376,132" fill="${p.ink}"/>
        <rect x="128" y="132" width="224" height="132" rx="6" fill="url(#softGrad)" stroke="${p.tileLine}" stroke-width="2"/>
        <rect x="128" y="132" width="112" height="132" fill="${p.accentSoft}" opacity="0.58"/>
        <rect x="218" y="182" width="44" height="82" rx="5" fill="${p.accent}"/>
        <rect x="150" y="160" width="42" height="42" rx="5" fill="#d9eef0"/>
        <rect x="288" y="160" width="42" height="42" rx="5" fill="#d9eef0"/>
      </g>`;
    case 'painting:wall-cracks':
      return `<g filter="url(#sh)">
        <rect x="120" y="74" width="240" height="184" rx="14" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="2"/>
        <polyline points="232,78 214,124 252,156 226,204 248,250" fill="none" stroke="${p.ink}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
        <rect x="266" y="128" width="64" height="20" rx="5" fill="${p.warm}"/>
        <polygon points="266,148 330,148 346,192 250,192" fill="${p.accent}"/>
      </g>`;
    case 'painting:waterproofing':
      return `<g filter="url(#sh)">
        <rect x="116" y="96" width="248" height="156" rx="12" fill="#cfe6ee" stroke="${p.accent}" stroke-width="3"/>
        <path d="M116 146 Q178 124 240 146 T364 146 V252 H116 Z" fill="${p.accent}" opacity="0.22"/>
        ${checkShield(240, 174, 1.15, p.accent)}
        ${droplet(150, 96, 12, '#2d93ad')}
        ${droplet(330, 88, 10, '#2d93ad')}
      </g>`;
    case 'painting:dampness-and-seepage':
      return `<g filter="url(#sh)">
        <rect x="120" y="76" width="240" height="184" rx="14" fill="url(#softGrad)" stroke="${p.tileLine}" stroke-width="2"/>
        <path d="M138 258 C138 196 190 176 238 206 C286 168 338 198 342 258 Z" fill="#5e9bad" opacity="0.45"/>
        <path d="M168 258 C178 214 214 212 240 232 C266 206 306 216 314 258 Z" fill="${p.accent}" opacity="0.32"/>
        ${droplet(194, 140, 10, '#2d93ad')}
        ${droplet(278, 128, 12, '#2d93ad')}
      </g>`;
    case 'painting:wallpaper':
      return `<g filter="url(#sh)">
        <rect x="126" y="72" width="110" height="188" rx="8" fill="${p.accentSoft}"/>
        <rect x="244" y="72" width="110" height="188" rx="8" fill="${p.accent}" opacity="0.88"/>
        <circle cx="180" cy="120" r="18" fill="#ffffff" opacity="0.45"/>
        <circle cx="180" cy="192" r="18" fill="#ffffff" opacity="0.45"/>
        <polygon points="299,98 320,122 299,146 278,122" fill="#ffffff" opacity="0.35"/>
        <polygon points="299,172 320,196 299,220 278,196" fill="#ffffff" opacity="0.35"/>
        <rect x="196" y="242" width="160" height="28" rx="14" fill="${p.warm}"/>
      </g>`;
    case 'painting:false-ceiling':
      return `<g filter="url(#sh)">
        <rect x="92" y="78" width="296" height="84" rx="12" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="120" y="96" width="240" height="44" rx="8" fill="${p.accent}"/>
        <rect x="136" y="106" width="208" height="24" rx="6" fill="#fff7d6"/>
        <circle cx="122" cy="190" r="10" fill="#fff1b8" stroke="${p.accent}" stroke-width="3"/>
        <circle cx="240" cy="190" r="10" fill="#fff1b8" stroke="${p.accent}" stroke-width="3"/>
        <circle cx="358" cy="190" r="10" fill="#fff1b8" stroke="${p.accent}" stroke-width="3"/>
      </g>`;

    // ===== CLEANING & PEST (8) =====
    case 'cleaning-pest:deep-home-cleaning':
      return `<g filter="url(#sh)">
        <rect x="164" y="140" width="152" height="106" rx="18" fill="${p.accentSoft}" opacity="0.45"/>
        <rect x="231" y="64" width="18" height="150" rx="9" fill="${p.warm}"/>
        <rect x="180" y="210" width="120" height="22" rx="10" fill="${p.accent}"/>
        <rect x="188" y="232" width="104" height="26" rx="8" fill="${p.ink}" opacity="0.22"/>
        ${spark(144, 114, 18, p.accent)}
        ${spark(332, 128, 14, p.warm)}
        ${spark(308, 184, 10, p.accent)}
      </g>`;
    case 'cleaning-pest:bathroom-and-kitchen-cleaning':
      return `<g filter="url(#sh)">
        <rect x="172" y="138" width="96" height="118" rx="18" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="196" y="100" width="48" height="40" rx="8" fill="${p.accent}"/>
        <rect x="236" y="108" width="46" height="14" rx="7" fill="${p.ink}"/>
        <circle cx="312" cy="108" r="7" fill="${p.accentSoft}"/>
        <circle cx="334" cy="96" r="5" fill="${p.accent}"/>
        <circle cx="334" cy="126" r="5" fill="${p.accentSoft}"/>
        ${spark(140, 112, 15, p.warm)}
      </g>`;
    case 'cleaning-pest:sofa-and-carpet-cleaning':
      return `<g filter="url(#sh)">
        <rect x="116" y="128" width="248" height="84" rx="22" fill="${p.accent}"/>
        <rect x="96" y="170" width="40" height="68" rx="14" fill="${p.ink}"/>
        <rect x="344" y="170" width="40" height="68" rx="14" fill="${p.ink}"/>
        <rect x="136" y="178" width="208" height="54" rx="12" fill="${p.accentSoft}"/>
        <rect x="122" y="236" width="18" height="22" rx="4" fill="${p.warm}"/>
        <rect x="340" y="236" width="18" height="22" rx="4" fill="${p.warm}"/>
        ${spark(332, 100, 15, p.warm)}
        ${spark(152, 98, 11, p.accent)}
      </g>`;
    case 'cleaning-pest:water-tank-cleaning':
      return `<g filter="url(#sh)">
        <rect x="148" y="84" width="184" height="170" rx="20" fill="${p.accent}"/>
        <rect x="164" y="114" width="152" height="122" rx="12" fill="#cdeef4"/>
        <path d="M164 176 Q202 156 240 176 T316 172 V236 H164 Z" fill="#2d93ad" opacity="0.65"/>
        <circle cx="240" cy="144" r="14" fill="#ffffff" opacity="0.7"/>
        ${spark(202, 134, 11, '#ffffff')}
        ${spark(280, 150, 9, p.warm)}
      </g>`;
    case 'cleaning-pest:cockroach-control':
    case 'cleaning-pest:mosquito-control':
    case 'cleaning-pest:termite-control':
    case 'cleaning-pest:rodent-control': {
      const accent2 =
        key.endsWith('cockroach-control') ? '#8a4b2b'
          : key.endsWith('mosquito-control') ? '#265b8c'
            : key.endsWith('termite-control') ? '#94622d'
              : '#4a565d';
      const icon =
        key.endsWith('cockroach-control')
          ? `<ellipse cx="240" cy="182" rx="24" ry="34" fill="${accent2}"/><line x1="202" y1="166" x2="278" y2="198" stroke="#ffffff" stroke-width="4" stroke-linecap="round"/>`
          : key.endsWith('mosquito-control')
            ? `<ellipse cx="240" cy="184" rx="14" ry="26" fill="${accent2}"/><ellipse cx="212" cy="172" rx="22" ry="9" transform="rotate(-24 212 172)" fill="${p.accentSoft}"/><ellipse cx="268" cy="172" rx="22" ry="9" transform="rotate(24 268 172)" fill="${p.accentSoft}"/>`
            : key.endsWith('termite-control')
              ? `<rect x="192" y="136" width="96" height="84" rx="8" fill="${accent2}" opacity="0.85"/><line x1="192" y1="164" x2="288" y2="164" stroke="#ffffff" stroke-width="3"/><line x1="192" y1="192" x2="288" y2="192" stroke="#ffffff" stroke-width="3"/>`
              : `<path d="M196 196 C196 158 264 152 284 190 L284 206 H196 Z" fill="${accent2}"/><circle cx="272" cy="166" r="10" fill="${accent2}"/>`;
      return `<g filter="url(#sh)">
        <circle cx="240" cy="176" r="82" fill="#ffffff" stroke="${p.accent}" stroke-width="8"/>
        ${icon}
        <line x1="184" y1="120" x2="296" y2="232" stroke="#c2410c" stroke-width="10" stroke-linecap="round"/>
      </g>`;
    }

    // ===== CIVIL (8) =====
    case 'civil:tile-installation-and-repair':
      return `<g filter="url(#sh)">
        ${[0, 1].map((r) =>
          [0, 1, 2].map((c) => {
            const x = 128 + c * 78;
            const y = 96 + r * 78;
            const fill = (r + c) % 2 === 0 ? '#ffffff' : p.accentSoft;
            return `<rect x="${x}" y="${y}" width="70" height="70" rx="6" fill="${fill}" stroke="${p.metal}" stroke-width="2"/>`;
          }).join('')
        ).join('')}
        <rect x="242" y="196" width="110" height="22" rx="6" fill="${p.warm}"/>
        <rect x="284" y="196" width="26" height="22" rx="4" fill="#d9f99d"/>
      </g>`;
    case 'civil:flooring':
      return `<g filter="url(#sh)">
        <polygon points="88,248 164,120 316,120 392,248" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <line x1="126" y1="184" x2="354" y2="184" stroke="${p.accent}" stroke-width="3"/>
        <line x1="240" y1="120" x2="240" y2="248" stroke="${p.accent}" stroke-width="3"/>
        <line x1="196" y1="120" x2="150" y2="248" stroke="${p.metal}" stroke-width="2"/>
        <line x1="284" y1="120" x2="330" y2="248" stroke="${p.metal}" stroke-width="2"/>
      </g>`;
    case 'civil:plastering-and-brickwork':
      return `<g filter="url(#sh)">
        ${[0, 1, 2].map((row) =>
          [0, 1, 2].map((col) => {
            const x = 122 + col * 80 + (row % 2 === 1 ? 26 : 0);
            const y = 104 + row * 48;
            return `<rect x="${x}" y="${y}" width="72" height="38" rx="5" fill="${row === 1 && col === 1 ? p.warm : p.accent}" opacity="${0.72 + (col % 2) * 0.16}"/>`;
          }).join('')
        ).join('')}
        <polygon points="310,192 368,214 310,236" fill="${p.metal}"/>
        <rect x="276" y="208" width="38" height="12" rx="6" fill="${p.warm}"/>
      </g>`;
    case 'civil:bathroom-renovation':
      return `<g filter="url(#sh)">
        <rect x="116" y="168" width="248" height="72" rx="28" fill="#ffffff" stroke="${p.metal}" stroke-width="4"/>
        <rect x="132" y="156" width="216" height="22" rx="11" fill="${p.accentSoft}"/>
        <path d="M138 156 V108 Q138 86 164 86 H178" fill="none" stroke="${p.accent}" stroke-width="10" stroke-linecap="round"/>
        <rect x="150" y="240" width="24" height="18" rx="6" fill="${p.ink}"/>
        <rect x="306" y="240" width="24" height="18" rx="6" fill="${p.ink}"/>
      </g>`;
    case 'civil:kitchen-renovation':
      return `<g filter="url(#sh)">
        <rect x="98" y="152" width="284" height="22" rx="6" fill="${p.ink}"/>
        <rect x="114" y="174" width="252" height="82" rx="6" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="114" y="76" width="118" height="58" rx="8" fill="${p.accentSoft}"/>
        <rect x="248" y="76" width="118" height="58" rx="8" fill="${p.warm}" opacity="0.72"/>
        <line x1="240" y1="174" x2="240" y2="256" stroke="${p.metal}" stroke-width="3"/>
      </g>`;
    case 'civil:grouting':
      return `<g filter="url(#sh)">
        <rect x="128" y="92" width="102" height="78" rx="6" fill="#ffffff" stroke="${p.metal}" stroke-width="3"/>
        <rect x="250" y="92" width="102" height="78" rx="6" fill="#ffffff" stroke="${p.metal}" stroke-width="3"/>
        <rect x="128" y="188" width="102" height="74" rx="6" fill="#ffffff" stroke="${p.metal}" stroke-width="3"/>
        <rect x="250" y="188" width="102" height="74" rx="6" fill="#ffffff" stroke="${p.metal}" stroke-width="3"/>
        <rect x="233" y="92" width="14" height="170" rx="4" fill="${p.accent}"/>
        <rect x="128" y="173" width="224" height="14" rx="4" fill="${p.accent}"/>
      </g>`;
    case 'civil:waterproofing':
      return `<g filter="url(#sh)">
        <polygon points="96,174 240,122 384,174 240,226" fill="${p.accent}"/>
        <polygon points="96,204 240,256 384,204 384,174 240,226 96,174" fill="${p.ink}"/>
        ${checkShield(240, 128, 0.85, p.warm)}
      </g>`;
    case 'civil:false-ceiling-work':
      return `<g filter="url(#sh)">
        <polygon points="108,96 372,96 336,156 144,156" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <polygon points="148,112 332,112 312,140 168,140" fill="${p.accent}"/>
        <rect x="172" y="156" width="136" height="10" rx="5" fill="#fff3c4"/>
        <rect x="108" y="218" width="264" height="16" rx="8" fill="${p.metal}" opacity="0.45"/>
      </g>`;

    // ===== LOCKSMITH (6) =====
    case 'locksmith:lock-repair':
      return `<g filter="url(#sh)">
        <path d="M186 146 V108 A54 54 0 0 1 294 108 V146" fill="none" stroke="${p.metal}" stroke-width="24" stroke-linecap="round"/>
        <rect x="158" y="142" width="164" height="114" rx="22" fill="${p.accent}"/>
        <circle cx="240" cy="188" r="18" fill="${p.ink}"/>
        <rect x="232" y="196" width="16" height="32" rx="6" fill="${p.ink}"/>
      </g>`;
    case 'locksmith:key-duplication':
      return `<g filter="url(#sh)">
        <g transform="translate(184,172) rotate(-28)">
          <circle cx="-46" cy="0" r="32" fill="${p.warm}"/>
          <circle cx="-54" cy="0" r="9" fill="${p.wallBot}"/>
          <rect x="-14" y="-9" width="96" height="18" rx="6" fill="${p.warm}"/>
          <rect x="46" y="9" width="12" height="18" rx="3" fill="${p.warm}"/>
          <rect x="64" y="9" width="12" height="12" rx="3" fill="${p.warm}"/>
        </g>
        <g transform="translate(274,178) rotate(22)">
          <circle cx="-46" cy="0" r="32" fill="${p.metal}"/>
          <circle cx="-54" cy="0" r="9" fill="${p.wallBot}"/>
          <rect x="-14" y="-9" width="96" height="18" rx="6" fill="${p.metal}"/>
          <rect x="46" y="9" width="12" height="18" rx="3" fill="${p.metal}"/>
          <rect x="64" y="9" width="12" height="12" rx="3" fill="${p.metal}"/>
        </g>
      </g>`;
    case 'locksmith:smart-lock-installation':
      return `<g filter="url(#sh)">
        <rect x="176" y="68" width="128" height="196" rx="22" fill="${p.ink}"/>
        <rect x="196" y="92" width="88" height="72" rx="10" fill="${p.accent}"/>
        ${[0, 1, 2].map((r) => [0, 1, 2].map((c) => `<circle cx="${218 + c * 22}" cy="${110 + r * 18}" r="4" fill="#ffffff" opacity="0.88"/>`).join('')).join('')}
        <circle cx="240" cy="200" r="22" fill="${p.accentSoft}"/>
        <circle cx="240" cy="200" r="9" fill="#ffffff"/>
      </g>`;
    case 'locksmith:door-alignment':
      return `<g filter="url(#sh)">
        <rect x="138" y="68" width="204" height="198" rx="10" fill="none" stroke="${p.ink}" stroke-width="10"/>
        <rect x="158" y="84" width="164" height="176" rx="6" fill="${p.accentSoft}"/>
        <line x1="158" y1="84" x2="322" y2="260" stroke="${p.accent}" stroke-width="3" stroke-dasharray="10 8"/>
        <rect x="200" y="156" width="80" height="24" rx="6" fill="#2e7d5b"/>
        <circle cx="240" cy="168" r="5" fill="#e6f5ec"/>
      </g>`;
    case 'locksmith:cctv-installation':
      return `<g filter="url(#sh)">
        <rect x="112" y="114" width="32" height="92" rx="6" fill="${p.metal}"/>
        <rect x="142" y="150" width="44" height="18" rx="6" fill="${p.metal}"/>
        <g transform="translate(268,148) rotate(14)">
          <rect x="-86" y="-28" width="152" height="58" rx="14" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
          <circle cx="62" cy="1" r="22" fill="${p.ink}"/>
          <circle cx="62" cy="1" r="10" fill="${p.accent}"/>
        </g>
        <polygon points="348,166 410,126 410,236" fill="${p.accentSoft}" opacity="0.28"/>
      </g>`;
    case 'locksmith:video-doorbell-installation':
      return `<g filter="url(#sh)">
        <rect x="184" y="68" width="112" height="192" rx="26" fill="${p.ink}"/>
        <circle cx="240" cy="126" r="28" fill="${p.accent}"/>
        <circle cx="240" cy="126" r="12" fill="#8fd0da"/>
        <circle cx="240" cy="210" r="24" fill="url(#softGrad)" stroke="${p.accentSoft}" stroke-width="5"/>
        <circle cx="240" cy="210" r="7" fill="${p.accent}"/>
      </g>`;

    // ===== ELECTRONICS & TECH (8) =====
    case 'electronics-tech:laptop-repair':
      return `<g filter="url(#sh)">
        <rect x="132" y="92" width="216" height="132" rx="14" fill="${p.ink}"/>
        <rect x="148" y="106" width="184" height="104" rx="6" fill="${p.accentSoft}" opacity="0.35"/>
        <path d="M98 228 H382 L364 252 H116 Z" fill="${p.metal}"/>
        ${wrench(240, 158, -32, p.accent)}
      </g>`;
    case 'electronics-tech:desktop-repair':
      return `<g filter="url(#sh)">
        <rect x="108" y="90" width="192" height="124" rx="12" fill="${p.ink}"/>
        <rect x="122" y="104" width="164" height="96" rx="6" fill="${p.accentSoft}" opacity="0.4"/>
        <rect x="192" y="214" width="24" height="24" fill="${p.metal}"/>
        <rect x="160" y="238" width="88" height="12" rx="5" fill="${p.ink}"/>
        <rect x="318" y="90" width="68" height="160" rx="10" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <circle cx="352" cy="128" r="10" fill="${p.accent}"/>
        <rect x="332" y="160" width="40" height="8" rx="4" fill="${p.metal}"/>
        <rect x="332" y="178" width="40" height="8" rx="4" fill="${p.metal}"/>
      </g>`;
    case 'electronics-tech:printer-repair':
      return `<g filter="url(#sh)">
        <rect x="166" y="76" width="148" height="58" rx="6" fill="#ffffff" stroke="${p.metal}" stroke-width="3"/>
        <rect x="116" y="128" width="248" height="84" rx="16" fill="${p.accent}"/>
        <circle cx="326" cy="158" r="8" fill="#ffffff"/>
        <rect x="166" y="182" width="148" height="72" rx="6" fill="#ffffff" stroke="${p.metal}" stroke-width="3"/>
        <line x1="186" y1="204" x2="294" y2="204" stroke="${p.accentSoft}" stroke-width="6" stroke-linecap="round"/>
        <line x1="186" y1="224" x2="264" y2="224" stroke="${p.tileLine}" stroke-width="6" stroke-linecap="round"/>
      </g>`;
    case 'electronics-tech:wi-fi-and-router-setup':
      return `<g filter="url(#sh)">
        <rect x="176" y="102" width="10" height="90" rx="5" fill="${p.ink}"/>
        <rect x="294" y="102" width="10" height="90" rx="5" fill="${p.ink}"/>
        <rect x="136" y="188" width="208" height="54" rx="16" fill="${p.accent}"/>
        <circle cx="176" cy="215" r="5" fill="#86efac"/>
        <circle cx="200" cy="215" r="5" fill="#86efac"/>
        <circle cx="224" cy="215" r="5" fill="#ffffff"/>
        <path d="M206 106 A48 48 0 0 1 274 106" fill="none" stroke="${p.accent}" stroke-width="8" stroke-linecap="round"/>
        <path d="M180 82 A84 84 0 0 1 300 82" fill="none" stroke="${p.accentSoft}" stroke-width="8" stroke-linecap="round"/>
      </g>`;
    case 'electronics-tech:software-assistance':
      return `<g filter="url(#sh)">
        <rect x="116" y="88" width="248" height="168" rx="16" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="116" y="88" width="248" height="32" rx="12" fill="${p.ink}"/>
        <circle cx="142" cy="104" r="5" fill="#fb923c"/>
        <circle cx="160" cy="104" r="5" fill="#facc15"/>
        <circle cx="178" cy="104" r="5" fill="#4ade80"/>
        <rect x="148" y="148" width="110" height="14" rx="6" fill="${p.accent}"/>
        <rect x="148" y="176" width="180" height="14" rx="6" fill="${p.accentSoft}"/>
        <rect x="148" y="204" width="136" height="14" rx="6" fill="${p.tileLine}"/>
      </g>`;
    case 'electronics-tech:smart-tv-setup':
      return `<g filter="url(#sh)">
        <rect x="96" y="86" width="288" height="162" rx="16" fill="${p.ink}"/>
        <rect x="114" y="104" width="252" height="126" rx="10" fill="${p.accent}"/>
        <rect x="134" y="128" width="90" height="78" rx="10" fill="#ffffff" opacity="0.9"/>
        <rect x="240" y="128" width="106" height="34" rx="8" fill="${p.accentSoft}"/>
        <rect x="240" y="172" width="106" height="34" rx="8" fill="#ffffff" opacity="0.45"/>
      </g>`;
    case 'electronics-tech:home-theatre-installation':
      return `<g filter="url(#sh)">
        <rect x="150" y="92" width="180" height="104" rx="10" fill="${p.ink}"/>
        <rect x="164" y="106" width="152" height="76" rx="6" fill="${p.accentSoft}" opacity="0.32"/>
        <rect x="90" y="112" width="44" height="132" rx="10" fill="${p.accent}"/>
        <circle cx="112" cy="148" r="14" fill="${p.ink}"/>
        <circle cx="112" cy="204" r="18" fill="${p.ink}"/>
        <rect x="346" y="112" width="44" height="132" rx="10" fill="${p.accent}"/>
        <circle cx="368" cy="148" r="14" fill="${p.ink}"/>
        <circle cx="368" cy="204" r="18" fill="${p.ink}"/>
        <rect x="164" y="216" width="152" height="22" rx="11" fill="${p.ink}"/>
      </g>`;
    case 'electronics-tech:networking-and-cabling':
      return `<g filter="url(#sh)">
        <rect x="116" y="104" width="248" height="64" rx="12" fill="${p.ink}"/>
        ${[0, 1, 2, 3, 4].map((i) => `<rect x="${138 + i * 44}" y="122" width="28" height="28" rx="5" fill="${p.accentSoft}"/><path d="M${152 + i * 44} 168 V${220 + (i % 2) * 20}" stroke="${i % 2 === 0 ? p.accent : p.warm}" stroke-width="6" stroke-linecap="round"/>`).join('')}
      </g>`;

    // ===== INSTALLATION & HANDYMAN (6) =====
    case 'installation-handyman:tv-wall-mounting':
      return `<g filter="url(#sh)">
        <rect x="114" y="88" width="252" height="146" rx="12" fill="${p.ink}"/>
        <rect x="130" y="104" width="220" height="114" rx="6" fill="${p.accentSoft}" opacity="0.28"/>
        <rect x="176" y="242" width="128" height="16" rx="6" fill="${p.warm}"/>
        <circle cx="240" cy="250" r="5" fill="#ffffff"/>
      </g>`;
    case 'installation-handyman:curtain-and-blind-installation':
      return `<g filter="url(#sh)">
        <rect x="92" y="82" width="296" height="14" rx="7" fill="${p.ink}"/>
        <rect x="126" y="100" width="228" height="148" rx="8" fill="#d9eef0" stroke="${p.metal}" stroke-width="4"/>
        <rect x="108" y="96" width="66" height="160" rx="8" fill="${p.accent}"/>
        <rect x="306" y="96" width="66" height="160" rx="8" fill="${p.accent}"/>
      </g>`;
    case 'installation-handyman:furniture-installation':
      return `<g filter="url(#sh)">
        <rect x="134" y="94" width="212" height="18" rx="6" fill="${p.accent}"/>
        <rect x="134" y="160" width="212" height="18" rx="6" fill="${p.accent}"/>
        <rect x="134" y="226" width="212" height="18" rx="6" fill="${p.accent}"/>
        <rect x="150" y="82" width="14" height="184" rx="5" fill="${p.ink}"/>
        <rect x="316" y="82" width="14" height="184" rx="5" fill="${p.ink}"/>
        <rect x="190" y="112" width="26" height="48" rx="4" fill="${p.warm}"/>
        <rect x="260" y="178" width="38" height="48" rx="4" fill="${p.accentSoft}"/>
      </g>`;
    case 'installation-handyman:appliance-installation':
      return `<g filter="url(#sh)">
        <rect x="150" y="84" width="180" height="168" rx="18" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <circle cx="240" cy="168" r="46" fill="${p.accentSoft}" opacity="0.5"/>
        ${checkShield(240, 168, 0.9, p.accent)}
      </g>`;
    case 'installation-handyman:solar-panel-maintenance':
      return `<g filter="url(#sh)">
        <circle cx="354" cy="90" r="30" fill="#f5c04f"/>
        <polygon points="104,224 164,126 324,126 264,224" fill="${p.ink}" stroke="${p.accentSoft}" stroke-width="5"/>
        <line x1="134" y1="175" x2="294" y2="175" stroke="${p.accentSoft}" stroke-width="3"/>
        <line x1="216" y1="126" x2="156" y2="224" stroke="${p.accentSoft}" stroke-width="3"/>
        <line x1="270" y1="126" x2="210" y2="224" stroke="${p.accentSoft}" stroke-width="3"/>
        <rect x="186" y="224" width="16" height="36" fill="${p.metal}"/>
      </g>`;
    case 'installation-handyman:general-household-fixing':
      return `<g filter="url(#sh)">
        <rect x="148" y="138" width="184" height="114" rx="16" fill="${p.warm}"/>
        <rect x="148" y="138" width="184" height="34" rx="12" fill="${p.ink}"/>
        <rect x="200" y="110" width="80" height="28" rx="10" fill="none" stroke="${p.ink}" stroke-width="10"/>
        ${wrench(190, 96, -40, p.metal)}
        ${screwdriver(292, 96, -138, p.accent, p.metal)}
      </g>`;

    // ===== VEHICLE (7) =====
    case 'vehicle:car-repair':
      return `<g filter="url(#sh)">
        <path d="M104 206 L132 146 Q146 122 184 122 H296 Q334 122 348 146 L376 206 V232 H104 Z" fill="${p.accent}"/>
        <rect x="152" y="140" width="176" height="38" rx="10" fill="#d9eef0"/>
        <circle cx="158" cy="232" r="28" fill="${p.ink}"/>
        <circle cx="158" cy="232" r="12" fill="${p.metal}"/>
        <circle cx="322" cy="232" r="28" fill="${p.ink}"/>
        <circle cx="322" cy="232" r="12" fill="${p.metal}"/>
      </g>`;
    case 'vehicle:two-wheeler-repair':
      return `<g filter="url(#sh)">
        <circle cx="150" cy="218" r="34" fill="none" stroke="${p.ink}" stroke-width="14"/>
        <circle cx="330" cy="218" r="34" fill="none" stroke="${p.ink}" stroke-width="14"/>
        <path d="M150 218 L212 162 H286 L330 218" fill="none" stroke="${p.accent}" stroke-width="14" stroke-linejoin="round" stroke-linecap="round"/>
        <path d="M276 118 L314 148" stroke="${p.ink}" stroke-width="10" stroke-linecap="round"/>
        <rect x="192" y="146" width="58" height="16" rx="8" fill="${p.warm}"/>
      </g>`;
    case 'vehicle:battery-assistance':
      return `<g filter="url(#sh)">
        <rect x="136" y="118" width="208" height="132" rx="16" fill="${p.ink}"/>
        <rect x="164" y="96" width="38" height="24" rx="6" fill="#c2410c"/>
        <rect x="278" y="96" width="38" height="24" rx="6" fill="${p.accentSoft}"/>
        <polygon points="246,144 218,186 240,186 232,226 266,178 242,178" fill="#f5c04f"/>
      </g>`;
    case 'vehicle:puncture-repair':
      return `<g filter="url(#sh)">
        <circle cx="240" cy="176" r="76" fill="${p.ink}"/>
        <circle cx="240" cy="176" r="46" fill="${p.metal}"/>
        <circle cx="240" cy="176" r="18" fill="${p.ink}"/>
        ${wrench(330, 126, -34, p.warm)}
      </g>`;
    case 'vehicle:vehicle-inspection':
      return `<g filter="url(#sh)">
        <rect x="150" y="74" width="180" height="196" rx="18" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="196" y="58" width="88" height="30" rx="10" fill="${p.accent}"/>
        ${[0, 1, 2].map((i) => `<circle cx="192" cy="${128 + i * 44}" r="12" fill="${p.accent}"/><rect x="220" y="${120 + i * 44}" width="84" height="16" rx="6" fill="${p.accentSoft}"/>`).join('')}
      </g>`;
    case 'vehicle:car-washing-and-detailing':
      return `<g filter="url(#sh)">
        <path d="M116 208 L142 156 Q154 134 190 134 H290 Q326 134 338 156 L364 208 V232 H116 Z" fill="${p.accent}"/>
        <circle cx="166" cy="232" r="24" fill="${p.ink}"/>
        <circle cx="314" cy="232" r="24" fill="${p.ink}"/>
        <circle cx="174" cy="108" r="14" fill="#ffffff" opacity="0.88"/>
        <circle cx="236" cy="90" r="18" fill="#8fd0da" opacity="0.82"/>
        <circle cx="300" cy="108" r="12" fill="#ffffff" opacity="0.88"/>
        ${spark(346, 102, 14, p.warm)}
      </g>`;
    case 'vehicle:roadside-assistance':
      return `<g filter="url(#sh)">
        <polygon points="240,78 346,248 134,248" fill="${p.warm}" stroke="#ffffff" stroke-width="6" stroke-linejoin="round"/>
        <rect x="231" y="138" width="18" height="58" rx="9" fill="#ffffff"/>
        <circle cx="240" cy="218" r="10" fill="#ffffff"/>
      </g>`;

    // ===== LAUNDRY (3) =====
    case 'laundry:laundry':
      return `<g filter="url(#sh)">
        <rect x="132" y="198" width="216" height="44" rx="16" fill="${p.accent}"/>
        <rect x="148" y="158" width="184" height="42" rx="14" fill="${p.accentSoft}"/>
        <rect x="164" y="118" width="152" height="42" rx="14" fill="#ffffff" stroke="${p.tileLine}" stroke-width="3"/>
      </g>`;
    case 'laundry:ironing':
      return `<g filter="url(#sh)">
        <path d="M128 214 H352 L328 168 H196 Q146 168 128 214 Z" fill="${p.accent}"/>
        <path d="M210 168 V138 H326 L342 168" fill="none" stroke="${p.ink}" stroke-width="12" stroke-linejoin="round"/>
        <rect x="108" y="218" width="264" height="16" rx="8" fill="${p.warm}"/>
        <path d="M196 122 Q204 100 220 112" fill="none" stroke="${p.accentSoft}" stroke-width="6" stroke-linecap="round"/>
      </g>`;
    case 'laundry:dry-cleaning':
      return `<g filter="url(#sh)">
        <path d="M240 82 Q240 62 256 62 Q272 62 272 80 L240 108" fill="none" stroke="${p.ink}" stroke-width="7" stroke-linecap="round"/>
        <path d="M240 106 L160 154 L182 184 L204 170 V252 H276 V170 L298 184 L320 154 Z" fill="url(#softGrad)" stroke="${p.accent}" stroke-width="5" stroke-linejoin="round"/>
        ${spark(332, 112, 14, p.accent)}
      </g>`;

    // ===== GARDENING (2) =====
    case 'gardening:gardening':
      return `<g filter="url(#sh)">
        <polygon points="184,188 296,188 282,258 198,258" fill="${p.warm}"/>
        <rect x="176" y="172" width="128" height="20" rx="6" fill="${p.warm}"/>
        <path d="M240 172 V112" stroke="${p.accent}" stroke-width="8" stroke-linecap="round"/>
        <ellipse cx="206" cy="130" rx="34" ry="18" transform="rotate(-24 206 130)" fill="${p.accent}"/>
        <ellipse cx="274" cy="130" rx="34" ry="18" transform="rotate(24 274 130)" fill="${p.accentSoft}"/>
        <circle cx="240" cy="96" r="22" fill="${p.accent}"/>
      </g>`;
    case 'gardening:landscaping':
      return `<g filter="url(#sh)">
        <rect x="116" y="216" width="248" height="32" rx="14" fill="${p.accent}"/>
        <circle cx="176" cy="156" r="44" fill="${p.accentSoft}"/>
        <rect x="169" y="180" width="14" height="44" fill="${p.warm}"/>
        <circle cx="304" cy="136" r="56" fill="${p.accent}"/>
        <rect x="296" y="170" width="16" height="54" fill="${p.warm}"/>
      </g>`;

    // ===== SHIFTING (3) =====
    case 'shifting:home-shifting':
      return `<g filter="url(#sh)">
        <rect x="112" y="114" width="176" height="114" rx="12" fill="${p.accent}"/>
        <path d="M288 148 H350 L372 186 V228 H288 Z" fill="${p.warm}"/>
        <rect x="304" y="162" width="44" height="26" rx="6" fill="#d9eef0"/>
        <circle cx="164" cy="230" r="24" fill="${p.ink}"/>
        <circle cx="326" cy="230" r="24" fill="${p.ink}"/>
      </g>`;
    case 'shifting:packing-and-moving':
      return `<g filter="url(#sh)">
        <rect x="148" y="150" width="184" height="106" rx="10" fill="${p.accentSoft}" stroke="${p.accent}" stroke-width="4"/>
        <rect x="180" y="78" width="120" height="72" rx="10" fill="${p.accent}"/>
        <rect x="228" y="78" width="24" height="72" fill="#f3e1c3" opacity="0.72"/>
        <rect x="228" y="150" width="24" height="106" fill="#f3e1c3" opacity="0.62"/>
      </g>`;
    case 'shifting:furniture-shifting':
      return `<g filter="url(#sh)">
        <rect x="128" y="138" width="224" height="70" rx="18" fill="${p.accent}"/>
        <rect x="144" y="176" width="192" height="44" rx="10" fill="${p.accentSoft}"/>
        <rect x="108" y="232" width="264" height="16" rx="8" fill="${p.ink}"/>
        <circle cx="150" cy="252" r="14" fill="${p.metal}"/>
        <circle cx="330" cy="252" r="14" fill="${p.metal}"/>
      </g>`;

    // ===== COMMERCIAL (6) =====
    case 'commercial:shop-maintenance':
      return `<g filter="url(#sh)">
        <rect x="122" y="120" width="236" height="136" rx="8" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <path d="M104 120 L126 78 H354 L376 120 Z" fill="${p.accent}"/>
        <rect x="148" y="150" width="106" height="76" rx="6" fill="#d9eef0"/>
        <rect x="278" y="150" width="54" height="106" rx="6" fill="${p.ink}"/>
      </g>`;
    case 'commercial:office-maintenance':
      return `<g filter="url(#sh)">
        <rect x="150" y="64" width="180" height="196" rx="12" fill="${p.accent}"/>
        ${[0, 1, 2, 3].map((r) => [0, 1, 2].map((c) => `<rect x="${174 + c * 48}" y="${86 + r * 38}" width="32" height="24" rx="4" fill="#d9eef0" opacity="0.85"/>`).join('')).join('')}
        <rect x="220" y="234" width="40" height="26" rx="4" fill="${p.ink}"/>
      </g>`;
    case 'commercial:commercial-electrical-repairs':
      return `<g filter="url(#sh)">
        <rect x="140" y="76" width="200" height="184" rx="14" fill="${p.ink}"/>
        <rect x="160" y="96" width="160" height="144" rx="8" fill="url(#softGrad)"/>
        <polygon points="246,114 212,174 238,174 226,222 272,158 242,158" fill="${p.warm}"/>
      </g>`;
    case 'commercial:commercial-plumbing':
      return `<g filter="url(#sh)">
        <rect x="108" y="98" width="264" height="28" rx="10" fill="${p.metal}"/>
        <rect x="108" y="198" width="264" height="28" rx="10" fill="${p.metal}"/>
        <rect x="162" y="126" width="28" height="72" fill="${p.accent}"/>
        <rect x="290" y="126" width="28" height="72" fill="${p.accent}"/>
        <circle cx="240" cy="162" r="24" fill="${p.warm}"/>
        <rect x="234" y="144" width="12" height="36" rx="4" fill="#ffffff"/>
      </g>`;
    case 'commercial:business-equipment-maintenance':
      return `<g filter="url(#sh)">
        <rect x="130" y="102" width="220" height="148" rx="14" fill="url(#softGrad)" stroke="${p.metal}" stroke-width="3"/>
        <rect x="158" y="128" width="164" height="46" rx="8" fill="${p.accent}"/>
        <circle cx="240" cy="208" r="22" fill="${p.ink}"/>
        <circle cx="240" cy="208" r="8" fill="${p.accentSoft}"/>
      </g>`;
    case 'commercial:general-commercial-handyman-services':
      return `<g filter="url(#sh)">
        <rect x="128" y="124" width="224" height="128" rx="16" fill="${p.accent}"/>
        <rect x="196" y="94" width="88" height="30" rx="10" fill="none" stroke="${p.ink}" stroke-width="10"/>
        <rect x="128" y="176" width="224" height="14" fill="${p.ink}" opacity="0.28"/>
        <rect x="226" y="168" width="28" height="30" rx="6" fill="${p.warm}"/>
      </g>`;
    default:
      throw new Error(`Missing bespoke SVG subject for key: ${key}`);
  }
}

export function buildSubtypeSvg(categoryId: string, subcategory: string, seed: number): string {
  const palette = PALETTES[categoryId];
  if (!palette) throw new Error(`Missing palette for category: ${categoryId}`);
  const key = `${categoryId}:${slugifySubtype(subcategory)}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 360" width="480" height="360" role="img" aria-label="${subcategory.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">${drawBackdrop(palette, seed)}${drawSubject(key, palette)}</svg>\n`;
}

function main() {
  const outRoot = path.resolve(process.cwd(), 'public/images/subtypes');
  fs.mkdirSync(outRoot, { recursive: true });
  let count = 0;

  for (const cat of SERVICE_CATEGORIES) {
    const catDir = path.join(outRoot, cat.id);
    fs.mkdirSync(catDir, { recursive: true });
    for (const sub of cat.subcategories) {
      const slug = slugifySubtype(sub);
      const svg = buildSubtypeSvg(cat.id, sub, count);
      fs.writeFileSync(path.join(catDir, `${slug}.svg`), svg, 'utf8');
      count += 1;
    }
  }

  console.log(`Generated ${count} unique bespoke subtype SVG illustrations in public/images/subtypes/`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
