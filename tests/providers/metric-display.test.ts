import { expect, test } from "bun:test";
import { formatMetricValue } from "../../providers/metric-display";

const metric = { label: "Usage", value: "N/A" };

test("shows spend, limit, and usage percentage when available", () =>
{
    expect(formatMetricValue({ ...metric, spend: 3.75, limit: 450, percent: 0.83 })).toBe("$3.75/450.00 (0.83%)");
    expect(formatMetricValue({ ...metric, spend: 0, limit: 50, percent: 0 })).toBe("$0.00/50.00 (0.00%)");
});

test("shows only the available usage data", () =>
{
    expect(formatMetricValue({ ...metric, spend: 3.75, limit: 0 })).toBe("$3.75/0.00");
    expect(formatMetricValue({ ...metric, spend: 3.75, percent: 1.2 })).toBe("$3.75 (1.20%)");
    expect(formatMetricValue({ ...metric, spend: 3.75 })).toBe("$3.75");
    expect(formatMetricValue({ ...metric, percent: 1.2 })).toBe("1.20%");
    expect(formatMetricValue({ ...metric, spend: NaN, percent: NaN })).toBe("N/A");
    expect(formatMetricValue({ ...metric, value: "\u221E" })).toBe("\u221E");
});
