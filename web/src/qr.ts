/** Path data for a QR matrix sent by the server (rows of "0" and "1"), with a four-module quiet
 * zone. One horizontal run per segment keeps the path short. */
export const QUIET_ZONE = 4;

export function qrPath(rows: readonly string[]): string {
  const parts: string[] = [];
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x += 1) {
      if (row[x] !== "1") continue;
      let end = x;
      while (end + 1 < row.length && row[end + 1] === "1") end += 1;
      const length = end - x + 1;
      parts.push(`M${x + QUIET_ZONE} ${y + QUIET_ZONE}h${length}v1h-${length}z`);
      x = end;
    }
  });
  return parts.join("");
}
