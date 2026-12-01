import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Soup from "gi://Soup?version=3.0";

Gio._promisify(Soup.Session.prototype, "send_and_read_async", "send_and_read_finish");

import type { IProviderType, ProviderInstance, ProviderMetric, ProviderStatus } from "./base.js";

const API_URL = "https://openrouter.ai/api/v1/key";

interface OpenRouterBudget
{
    scope: string;
    limit_usd: number;
    spend_usd: number;
    remaining_usd: number;
}

interface OpenRouterKeyData
{
    label: string;
    limit: number | null;
    limit_remaining: number | null;
    budgets?: OpenRouterBudget[] | null;
    effective_budget?: OpenRouterBudget | null;
    usage: number;
    usage_daily: number;
    usage_weekly: number;
    usage_monthly: number;
    is_free_tier: boolean;
}

interface OpenRouterKeyResponse
{
    data?: OpenRouterKeyData;
}

type MetricKey = "member_budget" | "key_limit" | "usage_daily" | "usage_monthly" | "usage";

const METRIC_LABELS: Record<MetricKey, string> = {
    member_budget: "Per-user budget",
    key_limit: "Key limit",
    usage_daily: "Daily spend",
    usage_monthly: "Monthly spend",
    usage: "Total spend",
};

const METRIC_KEYS: MetricKey[] = ["member_budget", "key_limit", "usage_daily", "usage_monthly", "usage"];

function _formatCredits(value: number | null | undefined): string
{
    if (value === null || value === undefined)
    {
        return "N/A";
    }
    return `$${value.toFixed(2)}`;
}

function _readLimit(limit: number | null | undefined): number | undefined
{
    return typeof limit === "number" && Number.isFinite(limit) ? limit : undefined;
}

function _isMemberBudget(budget: OpenRouterBudget): boolean
{
    return budget.scope === "member" || budget.scope === "workspace_default_member";
}

function _findMemberBudget(data: OpenRouterKeyData | undefined): OpenRouterBudget | undefined
{
    const effective = data?.effective_budget;
    if (effective && _isMemberBudget(effective))
    {
        return effective;
    }

    return data?.budgets?.filter(_isMemberBudget).reduce<OpenRouterBudget | undefined>(
        (tightest, budget) => !tightest || budget.remaining_usd < tightest.remaining_usd ? budget : tightest,
        undefined,
    );
}

function _usagePercent(spend: number | undefined, limit: number | undefined): number | undefined
{
    return spend !== undefined && limit !== undefined && limit > 0
        ? Number(((spend / limit) * 100).toFixed(2))
        : undefined;
}

export const OpenRouterProviderType: IProviderType = {
    id: "openrouter",
    displayName: "OpenRouter",
    description: "Credit usage across all models",
    iconName: "network-transmit-receive-symbolic",
    iconPath: "icons/openrouter-symbolic.svg",
    metricLabels: METRIC_KEYS.map(k => METRIC_LABELS[k]),
    optionalMetricLabels: [METRIC_LABELS.key_limit],

    async fetchStatus(
        session: InstanceType<typeof Soup.Session>,
        instance: ProviderInstance,
    ): Promise<ProviderStatus>
    {
        const apiKey = instance.apiKey;
        if (!apiKey)
        {
            throw new Error("No OpenRouter API key configured");
        }

        const message = Soup.Message.new("GET", API_URL);
        if (!message)
        {
            throw new Error(`Failed to construct Soup.Message for ${API_URL}`);
        }

        const headers = message.get_request_headers();
        headers.append("Authorization", `Bearer ${apiKey}`);
        headers.append("User-Agent", "gnome-ai-tracker/1.0");

        const bytes = await session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null);

        const status = message.get_status();
        if (status !== Soup.Status.OK)
        {
            throw new Error(`OpenRouter API returned HTTP ${status}`);
        }

        const decoder = new TextDecoder("utf-8");
        const raw = decoder.decode(bytes.get_data() ?? new Uint8Array());
        const response = JSON.parse(raw) as OpenRouterKeyResponse;

        const data = response?.data;
        const memberBudget = _findMemberBudget(data);
        const memberLimit = _readLimit(memberBudget?.limit_usd);
        const memberPercent = _usagePercent(memberBudget?.spend_usd, memberLimit);
        const keyLimit = _readLimit(data?.limit);
        const keyRemaining = data?.limit_remaining ?? undefined;
        const keyPercent = memberBudget ? undefined : _usagePercent(data?.usage_monthly, keyLimit);
        const keyConsumedPercent = !memberBudget && keyLimit !== undefined && keyRemaining !== undefined
            ? _usagePercent(keyLimit - keyRemaining, keyLimit)
            : undefined;
        const panelPercent = memberPercent ?? keyPercent;
        const panelText = panelPercent === undefined
            ? _formatCredits(memberBudget?.spend_usd ?? data?.usage_monthly)
            : `${panelPercent.toFixed(2)}%`;

        const metrics: ProviderMetric[] = [
            {
                label: METRIC_LABELS.member_budget,
                value: _formatCredits(memberBudget?.spend_usd),
                spend: memberBudget?.spend_usd,
                limit: memberLimit,
                percent: memberPercent,
            },
            ...(keyLimit !== undefined ? [{ label: METRIC_LABELS.key_limit, value: _formatCredits(keyLimit) }] : []),
            {
                label: METRIC_LABELS.usage_daily,
                value: _formatCredits(data?.usage_daily),
                spend: data?.usage_daily ?? undefined,
            },
            {
                label: METRIC_LABELS.usage_monthly,
                value: _formatCredits(data?.usage_monthly),
                spend: data?.usage_monthly ?? undefined,
                limit: memberBudget ? undefined : keyLimit,
                percent: keyPercent,
            },
            {
                label: METRIC_LABELS.usage,
                value: _formatCredits(data?.usage),
                spend: data?.usage ?? undefined,
            },
        ];

        const highestPercent = keyConsumedPercent !== undefined && (panelPercent === undefined || keyConsumedPercent > panelPercent)
            ? keyConsumedPercent
            : panelPercent;
        return { panelText, highestPercent, metrics, rawResponse: raw };
    },
};
