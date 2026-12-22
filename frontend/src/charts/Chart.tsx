import * as echarts from "echarts/core";
import { BarChart, HeatmapChart, LineChart, ScatterChart } from "echarts/charts";
import { GridComponent, LegendComponent, MarkLineComponent, TooltipComponent, VisualMapComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { useEffect, useRef } from "react";

echarts.use([BarChart, HeatmapChart, LineChart, ScatterChart, GridComponent, TooltipComponent, LegendComponent, MarkLineComponent, VisualMapComponent, CanvasRenderer]);

export type EOption = echarts.EChartsCoreOption;

interface Props {
  option: EOption;
  height?: number;
  onClick?: (p: { name?: string; dataIndex?: number; seriesName?: string; data?: unknown }) => void;
  label?: string;
}

export default function Chart({ option, height = 260, onClick, label }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const inst = useRef<echarts.ECharts | null>(null);
  const click = useRef(onClick);
  click.current = onClick;

  useEffect(() => {
    const c = echarts.init(el.current!, undefined, { renderer: "canvas" });
    inst.current = c;
    c.on("click", (p) => click.current?.(p as never));
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(el.current!);
    return () => { ro.disconnect(); c.dispose(); inst.current = null; };
  }, []);

  useEffect(() => {
    inst.current?.setOption({ animationDuration: 350, textStyle: { fontFamily: "inherit" }, ...option }, true);
  }, [option]);

  return <div ref={el} style={{ height, width: "100%" }} role="img" aria-label={label} />;
}
