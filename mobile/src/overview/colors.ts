/** Chart colours of DESIGN.md (blue, sky, navy, green, orange, teal), light and dark, ordered so
 * the first two series (blue, orange) are easy to tell apart for colour-blind readers. */
import { useTheme } from "../theme";

export type ChartColors = { series: string[]; on: string[] };

const LIGHT: ChartColors = {
  series: ["#0A6CF5", "#FB6E07", "#14A89B", "#0F2A63", "#3DA81A", "#0193F6"],
  on: ["#FFFFFF", "#0F1B33", "#0F1B33", "#FFFFFF", "#0F1B33", "#0F1B33"],
};
const DARK: ChartColors = {
  series: ["#4D94FF", "#FF9A4D", "#3FD0C2", "#8FA8E0", "#5FCB47", "#38AEFC"],
  on: ["#0A1120", "#0A1120", "#0A1120", "#0A1120", "#0A1120", "#0A1120"],
};

export function useChartColors(): ChartColors {
  return useTheme().dark ? DARK : LIGHT;
}
