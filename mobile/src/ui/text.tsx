import { Text, type TextProps } from "react-native";

import { typeScale, useTheme, type Palette, type TextVariant } from "../theme";

export type TextTone =
  "text" | "secondary" | "muted" | "primary" | "danger" | "success" | "warning" | "onPrimary";

export function toneColor(theme: Palette, tone: TextTone): string {
  switch (tone) {
    case "secondary":
      return theme.textSecondary;
    case "muted":
      return theme.textMuted;
    case "primary":
      return theme.primary;
    case "danger":
      return theme.danger;
    case "success":
      return theme.success;
    case "warning":
      return theme.warning;
    case "onPrimary":
      return theme.onPrimary;
    default:
      return theme.text;
  }
}

/** Text in one of the Figtree type roles; the system font scale applies. */
export function Txt({
  variant = "body",
  tone = "text",
  style,
  ...props
}: TextProps & { variant?: TextVariant; tone?: TextTone }) {
  const theme = useTheme();
  return (
    <Text
      maxFontSizeMultiplier={1.8}
      {...props}
      style={[typeScale[variant], { color: toneColor(theme, tone) }, style]}
    />
  );
}

export function Title({ children }: { children: React.ReactNode }) {
  return (
    <Txt variant="pageTitle" accessibilityRole="header">
      {children}
    </Txt>
  );
}

export function Body({
  children,
  testID,
  tone = "text",
}: {
  children: React.ReactNode;
  testID?: string;
  tone?: TextTone;
}) {
  return (
    <Txt variant="body" tone={tone} testID={testID}>
      {children}
    </Txt>
  );
}
