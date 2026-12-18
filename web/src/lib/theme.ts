export const DEFAULT_THEME_COLOR = '#F26BAA'; // rgb(242, 107, 170)
const STORAGE_KEY = '101taskmgr_user_theme_color';

export interface ThemePreset {
  name: string;
  hex: string;
}

export const THEME_PRESETS: readonly ThemePreset[] = [
  { name: '默认樱花粉', hex: '#F26BAA' },
  { name: '经典云橙', hex: '#F38020' },
  { name: '晴空蓝', hex: '#2563EB' },
  { name: '翡翠绿', hex: '#10B981' },
  { name: '紫罗兰', hex: '#7C3AED' },
  { name: '曜石黑', hex: '#18181B' },
] as const;

export function normalizeHexColor(raw: string): string | null {
  const cleaned = raw.trim();
  const withHash = cleaned.startsWith('#') ? cleaned : `#${cleaned}`;
  if (!/^#[0-9a-fA-F]{6}$/.test(withHash)) return null;
  return withHash.toUpperCase();
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  ratioB: number,
): [number, number, number] {
  const ratioA = 1 - ratioB;
  return [
    a[0] * ratioA + b[0] * ratioB,
    a[1] * ratioA + b[1] * ratioB,
    a[2] * ratioA + b[2] * ratioB,
  ];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const lin = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
}

/**
 * Applies a hex theme color and all derived shades onto :root CSS variables.
 */
export function applyThemeColor(rawHex: string): void {
  const hex = normalizeHexColor(rawHex) ?? DEFAULT_THEME_COLOR;
  const rgb = hexToRgb(hex);
  const white: [number, number, number] = [255, 255, 255];
  const black: [number, number, number] = [0, 0, 0];

  const lum = relativeLuminance(rgb);
  // If color is very dark (e.g. near-black), lighten slightly on hover; otherwise darken 12%
  const hoverRgb = lum < 0.06 ? mixRgb(rgb, white, 0.16) : mixRgb(rgb, black, 0.12);
  const softRgb = mixRgb(rgb, white, 0.91);
  const borderRgb = mixRgb(rgb, white, 0.68);
  const strongRgb = lum < 0.12 ? rgb : mixRgb(rgb, black, 0.28);
  const onBrand = lum > 0.56 ? '#111827' : '#FFFFFF';

  const root = document.documentElement.style;
  root.setProperty('--brand-base', hex);
  root.setProperty('--brand-hover', rgbToHex(...hoverRgb));
  root.setProperty('--brand-soft', rgbToHex(...softRgb));
  root.setProperty('--brand-border', rgbToHex(...borderRgb));
  root.setProperty('--brand-strong', rgbToHex(...strongRgb));
  root.setProperty('--brand-on', onBrand);
}

export function getStoredUserThemeColor(): string | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? normalizeHexColor(raw) : null;
  } catch {
    return null;
  }
}

export function setStoredUserThemeColor(hex: string | null): void {
  try {
    if (!hex) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      const normalized = normalizeHexColor(hex);
      if (normalized) {
        window.localStorage.setItem(STORAGE_KEY, normalized);
      }
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}
