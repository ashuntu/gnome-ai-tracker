import type { ProviderMetric } from "./base.js";

export function formatMetricValue(metric: ProviderMetric): string
{
    const percent = metric.percent !== undefined && Number.isFinite(metric.percent)
        ? `${metric.percent.toFixed(2)}%`
        : undefined;
    if (metric.spend === undefined || !Number.isFinite(metric.spend))
    {
        return percent ?? metric.value;
    }

    const spend = `$${metric.spend.toFixed(2)}`;
    const amount = metric.limit !== undefined && Number.isFinite(metric.limit)
        ? `${spend}/${metric.limit.toFixed(2)}`
        : spend;
    return percent === undefined ? amount : `${amount} (${percent})`;
}
