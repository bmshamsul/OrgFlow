/** Design tokens from DESIGN.md: light and dark palettes, Figtree type roles, 4 dp spacing and radii. */
import { useColorScheme, type TextStyle } from "react-native";

export type Palette = {
  dark: boolean;
  navy: string;
  canvas: string;
  surface: string;
  surfaceMuted: string;
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  primary: string;
  primaryPressed: string;
  primarySubtle: string;
  onPrimary: string;
  success: string;
  successSubtle: string;
  warning: string;
  warningSubtle: string;
  danger: string;
  dangerSubtle: string;
  /** Snackbar (inverse surface). */
  inverseSurface: string;
  inverseText: string;
  ripple: string;
  avatars: Record<AvatarTint, { bg: string; fg: string }>;
};

export type AvatarTint = "blue" | "sky" | "navy" | "green" | "orange" | "teal";
export const AVATAR_TINTS: AvatarTint[] = ["blue", "sky", "navy", "green", "orange", "teal"];

export const light: Palette = {
  dark: false,
  navy: "#0F2A63",
  canvas: "#F5F7FB",
  surface: "#FFFFFF",
  surfaceMuted: "#F0F3F8",
  border: "#E2E7EF",
  borderStrong: "#CDD5E1",
  text: "#0F1B33",
  textSecondary: "#4B5873",
  textMuted: "#647089",
  primary: "#0A6CF5",
  primaryPressed: "#074AAA",
  primarySubtle: "#EAF2FE",
  onPrimary: "#FFFFFF",
  success: "#237A10",
  successSubtle: "#E9F6E4",
  warning: "#A14B00",
  warningSubtle: "#FFF1E5",
  danger: "#C0261B",
  dangerSubtle: "#FDECEA",
  inverseSurface: "#1B2740",
  inverseText: "#F2F5FB",
  ripple: "rgba(10,108,245,0.12)",
  avatars: {
    blue: { bg: "#E3EEFE", fg: "#0A55C4" },
    sky: { bg: "#E0F3FE", fg: "#036C9E" },
    navy: { bg: "#E4E9F4", fg: "#0F2A63" },
    green: { bg: "#E6F5E0", fg: "#2A7414" },
    orange: { bg: "#FFEEDF", fg: "#A24600" },
    teal: { bg: "#DDF3F1", fg: "#0C6B63" },
  },
};

export const dark: Palette = {
  dark: true,
  navy: "#0F2A63",
  canvas: "#0A1120",
  surface: "#111B2E",
  surfaceMuted: "#0E1727",
  border: "#1F2B42",
  borderStrong: "#2C3A55",
  text: "#E7ECF5",
  textSecondary: "#AEB8CB",
  textMuted: "#8B97AD",
  primary: "#4D94FF",
  primaryPressed: "#3A82F0",
  primarySubtle: "#13284A",
  onPrimary: "#06122A",
  success: "#5FCB47",
  successSubtle: "#13301A",
  warning: "#FF9A4D",
  warningSubtle: "#3A2312",
  danger: "#FF6B5E",
  dangerSubtle: "#3D1716",
  inverseSurface: "#E7ECF5",
  inverseText: "#0F1B33",
  ripple: "rgba(77,148,255,0.2)",
  avatars: {
    blue: { bg: "rgba(77,148,255,0.22)", fg: "#9CC4FF" },
    sky: { bg: "rgba(1,147,246,0.22)", fg: "#7DD0FF" },
    navy: { bg: "rgba(110,140,220,0.22)", fg: "#B4C3EE" },
    green: { bg: "rgba(95,203,71,0.22)", fg: "#9BE389" },
    orange: { bg: "rgba(255,154,77,0.22)", fg: "#FFBA85" },
    teal: { bg: "rgba(60,203,190,0.22)", fg: "#7BE0D6" },
  },
};

/** Figtree weights as loaded by ``useFonts`` (custom fonts are chosen by family, not fontWeight). */
export const fonts = {
  regular: "Figtree_400Regular",
  medium: "Figtree_500Medium",
  semibold: "Figtree_600SemiBold",
  bold: "Figtree_700Bold",
} as const;

export type TextVariant =
  | "display"
  | "pageTitle"
  | "sectionTitle"
  | "cardTitle"
  | "body"
  | "secondary"
  | "label"
  | "caption";

/** Android type roles (DESIGN.md Typography), in sp. */
export const typeScale: Record<TextVariant, TextStyle> = {
  display: { fontFamily: fonts.bold, fontSize: 28, lineHeight: 34 },
  pageTitle: { fontFamily: fonts.bold, fontSize: 24, lineHeight: 30, letterSpacing: -0.24 },
  sectionTitle: { fontFamily: fonts.semibold, fontSize: 18, lineHeight: 24 },
  cardTitle: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 22 },
  body: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 22 },
  secondary: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  label: { fontFamily: fonts.semibold, fontSize: 14, lineHeight: 20 },
  caption: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 16 },
};

export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  x3: 32,
  x4: 40,
  x5: 48,
  x6: 64,
} as const;
/** DESIGN.md revision 2: small, classic corners (controls 6, cards 8, sheets and dialogs 12). */
export const radius = { control: 6, card: 8, dialog: 12, round: 999 } as const;
export const touch = 48;

/** The active palette; follows the system light/dark setting. */
export function useTheme(): Palette {
  return useColorScheme() === "dark" ? dark : light;
}

/** A stable tint for a person, from a hash of their id. */
export function tintFor(id: string): AvatarTint {
  let hash = 5381;
  for (let i = 0; i < id.length; i += 1) hash = ((hash << 5) + hash + id.charCodeAt(i)) | 0;
  return AVATAR_TINTS[Math.abs(hash) % AVATAR_TINTS.length] as AvatarTint;
}

/** First and last initial of a name ("Ana Maria Silva" gives "AS"). */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0] as string;
  const last = parts.length > 1 ? (parts[parts.length - 1] as string) : "";
  return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();
}
