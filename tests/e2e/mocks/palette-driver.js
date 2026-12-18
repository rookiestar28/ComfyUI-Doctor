/**
 * Mock host palette driver (test fixture only).
 *
 * The real ComfyUI host announces its palette through three signals that Doctor reads (inline color scheme on
 * <html>, the `dark-theme` class on <body>, the `--bg-color` variable). The mock host has none of them, so a
 * spec cannot exercise theme detection without this driver. It sets exactly one lane at a time and clears the
 * others, so each detection lane is tested on its own. It ships nowhere: only the test harness imports it.
 */

export const PALETTES = Object.freeze({
  // Inline color scheme on <html>
  'inline-light': { colorScheme: 'light' },
  'inline-dark': { colorScheme: 'dark' },
  // `dark-theme` class on <body>, nothing else
  'body-dark': { bodyDark: true },
  // Luminance of the host background variable, nothing else
  'bg-light': { bgColor: '#f5f5f7' },
  'bg-dark': { bgColor: '#202020' },
  // No signal at all
  none: {},
});

/** Set one palette on `doc` and clear the others; returns the palette name applied. */
export function applyPalette(doc, name) {
  const palette = PALETTES[name];
  if (!palette) throw new Error(`Unknown mock palette: ${name}`);
  const html = doc.documentElement;
  html.style.colorScheme = palette.colorScheme || '';
  if (palette.bgColor) html.style.setProperty('--bg-color', palette.bgColor);
  else html.style.removeProperty('--bg-color');
  doc.body?.classList.toggle('dark-theme', Boolean(palette.bodyDark));
  return name;
}
