import { qrPath, QUIET_ZONE } from "../qr";
import { t } from "../strings";

/** The server-made QR code as one SVG path. It keeps its own white background so it scans in
 * dark mode too; the colours are attributes, not inline style (the page CSP forbids style). */
export function QrCode({ qr }: { qr: { size: number; rows: string[] } }) {
  const side = qr.size + QUIET_ZONE * 2;
  return (
    <svg
      className="qr-code"
      role="img"
      aria-label={t("tsQrAlt")}
      width={220}
      height={220}
      viewBox={`0 0 ${side} ${side}`}
      shapeRendering="crispEdges"
      data-testid="two-step-qr"
    >
      <rect width={side} height={side} fill="#ffffff" />
      <path d={qrPath(qr.rows)} fill="#000000" />
    </svg>
  );
}
