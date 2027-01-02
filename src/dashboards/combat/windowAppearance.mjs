// Only these serialisable fields are part of the existing canvas preference.
// Palette entries are local artwork tokens. Never use a saved string as CSS.
export const FRAME_THEMES = [
  ['gold', 'Gold-Accented Dark Steel', '#e7bd74', '#fff1c4', '#6d4826', '#17212d'],
  ['silver', 'Silver Steel', '#a8bfd5', '#f1faff', '#465a70', '#253443'],
  ['bronze', 'Bronzed Iron', '#d28d4b', '#ffe0a0', '#64331c', '#2e201e'],
  ['obsidian', 'Obsidian Black', '#6e737e', '#b2b7be', '#27282d', '#0e0f13'],
  ['violet', 'Arcane Violet', '#b67af9', '#f6dfff', '#512789', '#251536'],
  ['platinum', 'Royal Platinum', '#dad7ce', '#fffef1', '#80786c', '#252c38'],
  ['stone', 'Ancient Stone', '#b6a17d', '#e9debc', '#5f5240', '#302d28'],
  ['crimson', 'Infernal Crimson', '#f35c50', '#ffd2ae', '#741416', '#311318'],
  ['fae', 'Verdant Fae', '#8fe08d', '#edffdd', '#336843', '#102c23'],
  ['sapphire', 'Oceanic Sapphire', '#55b7f4', '#d9f6ff', '#234983', '#102441']
].map(([id, name, metal, light, shade, steel]) => ({id, name, metal, light, shade, steel}));

export const HIGHLIGHT_STYLES = ['Normal', 'Pastel', 'Chrome'];
export const DEFAULT_COLOUR = '#9B4DFF';
export const SWATCH_LIMIT = 8;

export function parseColour(input) {
  if (typeof input !== 'string') return null;
  const digits = input.trim().replace(/^#/, '').toUpperCase();
  if (!/^(?:[0-9A-F]{3}|[0-9A-F]{6})$/.test(digits)) return null;
  return '#' + (digits.length === 3 ? [...digits].map(c => c+c).join('') : digits);
}

export function normalizeWindowAppearance(value) {
  const swatches = Array.isArray(value?.swatches) ? value.swatches : [];
  return {
    theme: FRAME_THEMES.find(t => t.id === value?.theme)?.id ?? FRAME_THEMES[0].id,
    colour: parseColour(value?.colour) ?? DEFAULT_COLOUR,
    style: HIGHLIGHT_STYLES.includes(value?.style) ? value.style : HIGHLIGHT_STYLES[0],
    intensity: Number.isFinite(value?.intensity) ? Math.max(0, Math.min(100, Math.round(value.intensity))) : 50,
    swatches: [...new Set(swatches.map(parseColour).filter(Boolean))].slice(0, SWATCH_LIMIT)
  };
}

// Retain full precision between pointer events. Rounding HSV to the displayed
// integers on every edit loses colours and drifts when the player reopens it.
export function colourToHsv(hex, priorHue = 0) {
  const [r,g,b] = hex.slice(1).match(/../g).map(pair => parseInt(pair,16)/255);
  const max = Math.max(r,g,b), delta = max - Math.min(r,g,b);
  const sector = max === r ? g-b : max === g ? b-r : r-g;
  const offset = max === r ? 0 : max === g ? 2 : 4;
  return {
    h: delta ? ((sector/delta + offset)*60 + 360)%360 : priorHue,
    s: max ? delta/max : 0,
    v: max
  };
}

export function hsvToColour({h,s,v}) {
  const channel = offset => {
    const k = (offset+h/60)%6;
    const n = v * (1 - s * Math.max(0, Math.min(k, 4-k, 1)));
    return Math.round(255*n).toString(16).padStart(2,'0');
  };
  return ('#'+channel(5)+channel(3)+channel(1)).toUpperCase();
}

export function frameTokens({metal, light, shade, steel}) {
  return {'--aw-metal':metal, '--aw-light':light, '--aw-shade':shade, '--aw-steel':steel};
}

export function appearanceTokens(appearance) {
  const theme = FRAME_THEMES.find(t => t.id === appearance.theme);
  const power = appearance.intensity / 100;
  return {
    ...frameTokens(theme),
    '--aw-colour': appearance.colour,
    '--aw-power': power,
    '--aw-opacity': power === 0 ? 0 : Math.sqrt(power),
    '--aw-blur': (2+power*10)+'px'
  };
}
