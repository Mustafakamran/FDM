/** The parts of ECharts FDM uses, and nothing else. Loaded when the first chart shows (ui/EChart). */
import { init, use } from "echarts/core";
import { BarChart, GaugeChart, LineChart } from "echarts/charts";
import { AriaComponent, GridComponent, TooltipComponent } from "echarts/components";
import { SVGRenderer } from "echarts/renderers";

use([BarChart, LineChart, GaugeChart, GridComponent, TooltipComponent, AriaComponent, SVGRenderer]);

export { init };
