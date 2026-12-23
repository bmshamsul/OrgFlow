import Svg, { Path, Rect } from "react-native-svg";

import { QUIET_ZONE, qrPath } from "../qrPath";
import { t } from "../strings";

/** The server-made QR code on its own white background, so it scans in dark mode too. */
export function QrCode({ qr }: { qr: { size: number; rows: string[] } }) {
  const side = qr.size + QUIET_ZONE * 2;
  return (
    <Svg
      width={220}
      height={220}
      viewBox={`0 0 ${side} ${side}`}
      accessibilityRole="image"
      accessibilityLabel={t("tsQrAlt")}
      testID="two-step-qr"
    >
      <Rect x={0} y={0} width={side} height={side} fill="#ffffff" />
      <Path d={qrPath(qr.rows)} fill="#000000" />
    </Svg>
  );
}
