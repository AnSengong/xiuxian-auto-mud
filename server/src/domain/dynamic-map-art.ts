/**
 * 阶段六·二期：动态地界「水墨意境卷轴」纯域渲染引擎 + AI 水墨生图提示词构造（零 IO）。
 *
 * 特点：
 * 1. 无外部生图 API 时，根据 branchId + theme + palette + poemLine 确定性生成高雅中国水墨宽幅 SVG 画卷，
 *    同时支持 `paper`（宣纸昼读）与 `ink`（墨玉夜读）双主题；
 * 2. 配置真实 AI 生图服务后，提供无文字水印、无现代元素的青绿/淡墨山水提示词，生成失败自动无感回落本 SVG。
 */
import { hashSeed, pickSeeded } from './store.ts';
import type {
  DynamicLocationRecord,
  DynamicMapBranchRecord,
  DynamicMapTheme
} from './dynamic-map-registry.ts';

export const DYNAMIC_INK_PALETTES = [
  'mist_jade',
  'autumn_ink',
  'twilight_indigo',
  'crimson_dusk',
  'moon_silver',
  'amber_earth'
] as const;

export type DynamicInkPalette = (typeof DYNAMIC_INK_PALETTES)[number];

export function isDynamicInkPalette(v: unknown): v is DynamicInkPalette {
  return typeof v === 'string' && (DYNAMIC_INK_PALETTES as readonly string[]).includes(v);
}

const THEME_PALETTES: Readonly<Record<DynamicMapTheme, readonly DynamicInkPalette[]>> = Object.freeze({
  ruins: ['autumn_ink', 'amber_earth', 'moon_silver'],
  herb_hollow: ['mist_jade', 'moon_silver'],
  cave: ['twilight_indigo', 'mist_jade', 'moon_silver'],
  water_cove: ['twilight_indigo', 'moon_silver', 'mist_jade'],
  shrine: ['crimson_dusk', 'autumn_ink', 'amber_earth'],
  mine_vein: ['amber_earth', 'crimson_dusk', 'twilight_indigo']
});

const THEME_RULE_POEMS: Readonly<Record<DynamicMapTheme, readonly string[]>> = Object.freeze({
  ruins: [
    '断碑苔合古风沉，半壁残阵锁寒云',
    '荒阶寂寂无人迹，旧修石室余灵音',
    '苍崖遗殿没荒烟，一缕清风拂旧年'
  ],
  herb_hollow: [
    '幽藤深处冷露生，百草暗香绕石庭',
    '山坳雾锁旧药径，青苔微润灵泉清',
    '翠微深涧藏芝草，风过竹林散药烟'
  ],
  cave: [
    '石缝斜开一径幽，岩泉滴翠响空丘',
    '寒崖裂壁隐灵窟，松影垂苔岁月深',
    '暗罅生风惊落叶，青岩深处见微光'
  ],
  water_cove: [
    '枯苇寒雾隐孤洲，半截朽舟泊暗流',
    '黑礁水静浮清霭，波底微光映旧踪',
    '烟波深锁暗湾处，夜色沉沉水不惊'
  ],
  shrine: [
    '荒祠古柏掩残墙，冷炉无烟草木长',
    '山门久废钟声绝，石案云纹映斜阳',
    '枯林深处旧神阶，风扫寒叶入破廊'
  ],
  mine_vein: [
    '残脉深藏乱石间，旧凿寒痕映微澜',
    '塌崖裂隙地气涌，铁壁尘封灵砂寒',
    '废坑幽巷生凉意，一脉灵辉透苍岩'
  ]
});

export function pickRuleInkArtMeta(seed: number, theme: DynamicMapTheme): {
  palette: DynamicInkPalette;
  poem: string;
} {
  return {
    palette: pickSeeded(THEME_PALETTES[theme], seed, 'ink_palette'),
    poem: pickSeeded(THEME_RULE_POEMS[theme], seed, 'ink_poem')
  };
}

interface PaletteColors {
  skyTop: string;
  skyBottom: string;
  sunOrMoon: string;
  farHill: string;
  midHill: string;
  nearHill: string;
  mist: string;
  accent: string;
  inkLine: string;
  sealBg: string;
  sealFg: string;
  text: string;
}

function colorsFor(palette: DynamicInkPalette, themeMode: 'paper' | 'ink'): PaletteColors {
  if (themeMode === 'ink') {
    const darkMap: Record<DynamicInkPalette, PaletteColors> = {
      mist_jade: {
        skyTop: '#16201f', skyBottom: '#243531', sunOrMoon: '#c9dfd5',
        farHill: '#243834', midHill: '#1d2d29', nearHill: '#121c19',
        mist: '#6fb39f', accent: '#62b89e', inkLine: '#9cd6c4',
        sealBg: '#8f3026', sealFg: '#f8ece6', text: '#dcebe4'
      },
      autumn_ink: {
        skyTop: '#1e1b17', skyBottom: '#312a21', sunOrMoon: '#e6cfa8',
        farHill: '#383026', midHill: '#29221b', nearHill: '#17130f',
        mist: '#b59a72', accent: '#c99453', inkLine: '#dfc296',
        sealBg: '#993326', sealFg: '#faf0e6', text: '#ede2d0'
      },
      twilight_indigo: {
        skyTop: '#141923', skyBottom: '#222d3f', sunOrMoon: '#d4dff2',
        farHill: '#243146', midHill: '#1a2333', nearHill: '#10151f',
        mist: '#7391b8', accent: '#6f9fd4', inkLine: '#a8c6e8',
        sealBg: '#8c3128', sealFg: '#f6ebe6', text: '#dce5f2'
      },
      crimson_dusk: {
        skyTop: '#211819', skyBottom: '#382524', sunOrMoon: '#e8b498',
        farHill: '#3d2828', midHill: '#2c1d1d', nearHill: '#181010',
        mist: '#b57b6d', accent: '#cc7a62', inkLine: '#e8b3a2',
        sealBg: '#a33529', sealFg: '#fdf0ea', text: '#f0dfd9'
      },
      moon_silver: {
        skyTop: '#171a1f', skyBottom: '#272c34', sunOrMoon: '#eef2f7',
        farHill: '#2f3540', midHill: '#21262e', nearHill: '#13161c',
        mist: '#9aa5b5', accent: '#a8b7cc', inkLine: '#d1dce8',
        sealBg: '#913229', sealFg: '#f9f0eb', text: '#e5ebf2'
      },
      amber_earth: {
        skyTop: '#1d1915', skyBottom: '#30271e', sunOrMoon: '#e6c993',
        farHill: '#3b3024', midHill: '#292118', nearHill: '#17120d',
        mist: '#b89463', accent: '#d1a35c', inkLine: '#e6c792',
        sealBg: '#963427', sealFg: '#faf0e6', text: '#efe3d0'
      }
    };
    return darkMap[palette];
  }
  const paperMap: Record<DynamicInkPalette, PaletteColors> = {
    mist_jade: {
      skyTop: '#f3f1e8', skyBottom: '#e1ebe4', sunOrMoon: '#fffaf0',
      farHill: '#8ca89f', midHill: '#577a71', nearHill: '#2c4640',
      mist: '#f6f5ee', accent: '#2f7a65', inkLine: '#233b35',
      sealBg: '#a63429', sealFg: '#fcf6ef', text: '#24352f'
    },
    autumn_ink: {
      skyTop: '#f5f0e4', skyBottom: '#e8dcc7', sunOrMoon: '#fff7e6',
      farHill: '#a89c86', midHill: '#766954', nearHill: '#3d3428',
      mist: '#f7f2e8', accent: '#9e6a32', inkLine: '#362d22',
      sealBg: '#a83326', sealFg: '#fdf6ee', text: '#2f271d'
    },
    twilight_indigo: {
      skyTop: '#eef1f5', skyBottom: '#d8e0eb', sunOrMoon: '#ffffff',
      farHill: '#889ab0', midHill: '#546880', nearHill: '#2b3847',
      mist: '#f2f5f8', accent: '#355f8a', inkLine: '#222d3a',
      sealBg: '#a33227', sealFg: '#fcf5ef', text: '#222d3a'
    },
    crimson_dusk: {
      skyTop: '#f6eee8', skyBottom: '#ebd7cc', sunOrMoon: '#fff4ea',
      farHill: '#ab8f86', midHill: '#7a5c55', nearHill: '#402c28',
      mist: '#f8f0ea', accent: '#a84f3d', inkLine: '#382521',
      sealBg: '#a83024', sealFg: '#fef6f0', text: '#35221e'
    },
    moon_silver: {
      skyTop: '#f2f3f2', skyBottom: '#dfe3e6', sunOrMoon: '#ffffff',
      farHill: '#9ba3ab', midHill: '#677078', nearHill: '#333940',
      mist: '#f5f6f7', accent: '#4d5d6e', inkLine: '#272c32',
      sealBg: '#a33227', sealFg: '#fcf5ef', text: '#262b30'
    },
    amber_earth: {
      skyTop: '#f5efe2', skyBottom: '#e7d7bd', sunOrMoon: '#fff8e8',
      farHill: '#ad9777', midHill: '#7d6749', nearHill: '#423523',
      mist: '#f6f0e4', accent: '#9c6e2c', inkLine: '#382c1d',
      sealBg: '#a63326', sealFg: '#fdf6ee', text: '#302619'
    }
  };
  return paperMap[palette];
}

function escXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderMotifSvg(theme: DynamicMapTheme, c: PaletteColors, seed: number): string {
  const shiftX = ((seed >>> 0) % 44) - 22;
  if (theme === 'ruins') {
    // 残碑断柱与半塌石门
    return `<g transform="translate(${shiftX},0)" opacity="0.9">
      <path d="M295 162 L302 98 L314 102 L310 162 Z" fill="${c.nearHill}" />
      <path d="M350 164 L356 88 L372 95 L368 164 Z" fill="${c.nearHill}" />
      <path d="M292 104 Q332 92 378 100 L374 108 Q332 101 296 111 Z" fill="${c.midHill}" />
      <path d="M326 164 L329 124 L340 120 L343 164 Z" fill="${c.midHill}" />
      <circle cx="335" cy="134" r="2.2" fill="${c.accent}" opacity="0.85" />
    </g>`;
  }
  if (theme === 'herb_hollow') {
    // 翠竹药谷与山涧幽亭
    return `<g transform="translate(${shiftX},0)" opacity="0.9">
      <path d="M250 176 Q254 128 248 82" stroke="${c.nearHill}" stroke-width="3" fill="none" />
      <path d="M266 178 Q272 132 269 90" stroke="${c.midHill}" stroke-width="2.4" fill="none" />
      <path d="M248 106 Q234 100 226 108 M251 118 Q266 112 276 120 M270 102 Q284 96 293 104" stroke="${c.accent}" stroke-width="1.8" fill="none" stroke-linecap="round" />
      <path d="M352 158 L352 132 M396 158 L396 132 M340 132 Q374 114 408 132 Z" fill="${c.nearHill}" stroke="${c.nearHill}" stroke-width="2" />
      <circle cx="318" cy="156" r="14" fill="${c.accent}" opacity="0.22" />
    </g>`;
  }
  if (theme === 'cave') {
    // 绝壁裂隙与幽深岩洞
    return `<g transform="translate(${shiftX},0)" opacity="0.92">
      <path d="M245 186 L282 78 L342 64 L415 92 L442 186 Z" fill="${c.midHill}" />
      <path d="M308 186 Q314 122 346 114 Q378 122 382 186 Z" fill="${c.nearHill}" />
      <path d="M326 186 Q332 138 347 132 Q362 138 365 186 Z" fill="${c.skyTop}" opacity="0.45" />
      <circle cx="347" cy="152" r="5" fill="${c.accent}" opacity="0.5" />
    </g>`;
  }
  if (theme === 'water_cove') {
    // 暗湾孤舟与水波倒影
    return `<g transform="translate(${shiftX},0)" opacity="0.9">
      <ellipse cx="345" cy="166" rx="145" ry="12" fill="${c.accent}" opacity="0.16" />
      <path d="M302 158 Q346 172 396 156 L384 166 Q345 174 312 166 Z" fill="${c.nearHill}" />
      <path d="M346 158 L346 118 L374 150 Z" fill="${c.midHill}" opacity="0.82" />
      <path d="M240 176 Q290 172 340 176 T440 176" stroke="${c.inkLine}" stroke-width="1.2" opacity="0.35" fill="none" />
      <path d="M268 184 Q320 180 372 184" stroke="${c.inkLine}" stroke-width="1" opacity="0.25" fill="none" />
    </g>`;
  }
  if (theme === 'shrine') {
    // 荒废山祠飞檐与古松
    return `<g transform="translate(${shiftX},0)" opacity="0.92">
      <path d="M294 124 Q346 102 398 124 L388 128 L304 128 Z" fill="${c.nearHill}" />
      <path d="M306 112 Q346 94 386 112 L378 116 L314 116 Z" fill="${c.midHill}" />
      <rect x="316" y="128" width="60" height="36" fill="${c.nearHill}" />
      <rect x="339" y="140" width="14" height="24" fill="${c.accent}" opacity="0.4" />
      <path d="M258 170 L264 114 M264 128 Q242 122 232 130 M264 120 Q284 114 294 122" stroke="${c.nearHill}" stroke-width="2.6" fill="none" stroke-linecap="round" />
    </g>`;
  }
  // mine_vein: 裂岩残脉与微光灵晶
  return `<g transform="translate(${shiftX},0)" opacity="0.92">
    <path d="M254 184 L296 96 L338 118 L378 82 L428 184 Z" fill="${c.midHill}" />
    <path d="M322 184 L344 130 L362 184 Z" fill="${c.nearHill}" />
    <polygon points="348,148 356,126 364,148 356,158" fill="${c.accent}" opacity="0.72" />
    <polygon points="330,158 336,142 342,158 336,166" fill="${c.accent}" opacity="0.52" />
  </g>`;
}

/** 确定性渲染一幅 720×196 中国水墨山水意境 SVG 卷轴（适配 paper/ink 双主题，含题跋与朱红篆印）。 */
export function renderDynamicInkSvg(
  branch: DynamicMapBranchRecord,
  nodes: readonly DynamicLocationRecord[],
  themeMode: 'paper' | 'ink' = 'paper'
): string {
  const seed = hashSeed(branch.createdTick ^ 0x4f1b, branch.branchId);
  const palette: DynamicInkPalette = isDynamicInkPalette(branch.artPalette) ? branch.artPalette : 'mist_jade';
  const c = colorsFor(palette, themeMode);
  const sunX = 110 + ((seed >>> 0) % 150);
  const sunY = 48 + ((seed >>> 8) % 26);
  const h1 = 96 + ((seed >>> 4) % 24);
  const h2 = 76 + ((seed >>> 12) % 28);
  const h3 = 104 + ((seed >>> 16) % 20);

  const deepName = nodes[nodes.length - 1]?.name ?? branch.title;
  const sealRaw = (branch.title || deepName).replace(/[^\u4e00-\u9fff]/g, '').slice(0, 4) || '秘境';
  const sealTop = sealRaw.slice(0, 2);
  const sealBot = sealRaw.slice(2, 4);
  const poem = branch.artPoem || pickRuleInkArtMeta(seed, branch.theme).poem;
  const motif = renderMotifSvg(branch.theme, c, seed);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 196" width="720" height="196" role="img" aria-label="${escXml(branch.title)}水墨意境图">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${c.skyTop}" />
      <stop offset="100%" stop-color="${c.skyBottom}" />
    </linearGradient>
    <linearGradient id="mistGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${c.mist}" stop-opacity="0" />
      <stop offset="55%" stop-color="${c.mist}" stop-opacity="0.58" />
      <stop offset="100%" stop-color="${c.mist}" stop-opacity="0.12" />
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${c.sunOrMoon}" stop-opacity="0.92" />
      <stop offset="55%" stop-color="${c.sunOrMoon}" stop-opacity="0.28" />
      <stop offset="100%" stop-color="${c.sunOrMoon}" stop-opacity="0" />
    </radialGradient>
  </defs>
  <rect width="720" height="196" fill="url(#sky)" />
  <circle cx="${sunX}" cy="${sunY}" r="36" fill="url(#glow)" />
  <circle cx="${sunX}" cy="${sunY}" r="14" fill="${c.sunOrMoon}" opacity="0.88" />
  <path d="M0 196 L0 ${h1} Q95 ${h1 - 44} 196 ${h2 + 16} T410 ${h2} T615 ${h3 - 18} L720 ${h3} L720 196 Z" fill="${c.farHill}" opacity="0.42" />
  <path d="M0 196 L0 ${h1 + 26} Q130 ${h2 + 24} 252 ${h3 + 12} T518 ${h2 + 34} L720 ${h3 + 16} L720 196 Z" fill="${c.midHill}" opacity="0.58" />
  ${motif}
  <rect x="0" y="122" width="720" height="64" fill="url(#mistGrad)" />
  <path d="M0 196 L0 166 Q128 148 256 174 T520 166 Q635 152 720 172 L720 196 Z" fill="${c.nearHill}" opacity="0.84" />
  <g opacity="0.42" stroke="${c.inkLine}" stroke-width="1.2" fill="none">
    <path d="M180 46 Q188 40 196 46 Q204 40 212 46" />
    <path d="M214 58 Q220 54 226 58 Q232 54 238 58" />
  </g>
  <g transform="translate(556, 22)">
    <text x="112" y="18" text-anchor="end" font-family="KaiTi, STKaiti, FangSong, serif" font-size="18" font-weight="700" fill="${c.text}" letter-spacing="3">${escXml(branch.title)}</text>
    <text x="112" y="38" text-anchor="end" font-family="KaiTi, STKaiti, FangSong, serif" font-size="12" fill="${c.text}" opacity="0.82" letter-spacing="1.5">${escXml(poem)}</text>
    <text x="112" y="56" text-anchor="end" font-family="serif" font-size="10.5" fill="${c.text}" opacity="0.62">首辟 · ${escXml(branch.discovererName)}</text>
    <g transform="translate(120, 4)">
      <rect x="0" y="0" width="24" height="${sealBot ? 44 : 26}" rx="3" fill="${c.sealBg}" opacity="0.92" />
      <rect x="2" y="2" width="20" height="${sealBot ? 40 : 22}" rx="2" fill="none" stroke="${c.sealFg}" stroke-width="0.9" opacity="0.7" />
      <text x="12" y="16" text-anchor="middle" font-family="KaiTi, STKaiti, serif" font-size="10.5" font-weight="700" fill="${c.sealFg}">${escXml(sealTop)}</text>
      ${sealBot ? `<text x="12" y="34" text-anchor="middle" font-family="KaiTi, STKaiti, serif" font-size="10.5" font-weight="700" fill="${c.sealFg}">${escXml(sealBot)}</text>` : ''}
    </g>
  </g>
</svg>`;
}

/** 构造可供真实文生图模型（OpenAI / Gemini）使用的传统中国水墨青绿山水宽幅横卷提示词。 */
export function buildInkPaintingPrompt(
  branch: DynamicMapBranchRecord,
  nodes: readonly DynamicLocationRecord[]
): string {
  const deep = nodes[nodes.length - 1];
  const themeHint: Record<DynamicMapTheme, string> = {
    ruins: 'ancient weathered Taoist stone ruins and broken carved pillars hidden in mountain mist',
    herb_hollow: 'secluded misty bamboo herb valley with moss-covered stone steps and wild medicinal plants',
    cave: 'dramatic mountain cliff fissure opening into a quiet misty cavern with glowing moss',
    water_cove: 'misty dark river cove with reeds, black reefs, and a weathered old wooden boat',
    shrine: 'abandoned ancient mountain shrine with curved eaves nestled among gnarled pine trees',
    mine_vein: 'collapsed ancient mountain spirit-ore ravine with rocky cliffs and subtle glowing mineral seams'
  };
  return [
    'Traditional Chinese xianxia ink-wash landscape scroll painting (水墨青绿山水横卷), wide panoramic 16:5 composition,',
    themeHint[branch.theme] + '.',
    `Atmosphere inspired by: ${branch.title} — ${deep?.desc ?? branch.lore}.`,
    'Delicate xuan paper texture, layered ink mist, negative space, muted mineral jade and ink-black tones, serene atmospheric lighting.',
    'Strictly NO text, NO calligraphy letters, NO watermarks, NO UI elements, NO modern buildings or characters.'
  ].join(' ');
}
