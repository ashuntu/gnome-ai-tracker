import { describe, test, expect, mock, beforeAll } from "bun:test";
import type { IProviderType } from "../../providers/index";
import type { TestCase } from "./provider-util";
import { runTestCase } from "./provider-util";

mock.module("gi://Gio", () => ({
    default: { _promisify: () => {} },
}));

mock.module("gi://GLib", () => ({
    default: { PRIORITY_DEFAULT: 0 },
}));

let _mockHttpStatus = 200;

mock.module("gi://Soup?version=3.0", () => ({
    default: {
        Message: {
            new: () => ({
                get_request_headers: () => ({ append: () => {} }),
                get_status: () => _mockHttpStatus,
            }),
        },
        Status: { OK: 200 },
        Session: class {},
    },
}));

function mockSession(body: string, httpStatus = 200): any
{
    _mockHttpStatus = httpStatus;
    const enc = new TextEncoder();
    return {
        send_and_read_async: async () => ({ get_data: () => enc.encode(body) }),
    };
}

describe("OpenRouter provider", () =>
{
    let OpenRouterProvider: IProviderType;

    beforeAll(async () =>
    {
        const mod = await import("../../providers/openrouter");
        OpenRouterProvider = mod.OpenRouterProviderType;
    });

    const memberBudget = { scope: "member", limit_usd: 50, spend_usd: 20.25, remaining_usd: 29.75 };
    const defaultMemberBudget = { scope: "workspace_default_member", limit_usd: 100, spend_usd: 20.25, remaining_usd: 79.75 };
    const keyBudget = { scope: "key_limit", limit_usd: 5, spend_usd: 4, remaining_usd: 1 };
    const workspaceKey = { limit: 5, limit_remaining: 1, usage: 15, usage_daily: 2, usage_monthly: 4 };
    const workspaceKeyMetrics = [
        { label: "Daily spend", value: "$2.00", spend: 2 },
        { label: "Monthly spend", value: "$4.00", spend: 4, limit: undefined, percent: undefined },
        { label: "Total spend", value: "$15.00", spend: 15 },
    ];

    const testCases: TestCase[] = [
        {
            name: "uses the effective member budget without a key limit",
            body: {
                data: { ...workspaceKey, limit: null, limit_remaining: null, effective_budget: memberBudget },
            },
            wantPanelText: "40.50%",
            wantMetrics: [
                { label: "Per-user budget", value: "$20.25", spend: 20.25, limit: 50, percent: 40.5 },
                ...workspaceKeyMetrics,
            ],
            wantMenuValues: ["$20.25/50.00 (40.50%)", "$2.00", "$4.00", "$15.00"],
        },
        {
            name: "uses the member budget with least remaining credit even when the effective budget is key-scoped",
            body: {
                data: { ...workspaceKey, budgets: [defaultMemberBudget, keyBudget, memberBudget], effective_budget: keyBudget },
            },
            wantPanelText: "40.50%",
            wantMetrics: [
                { label: "Per-user budget", value: "$20.25", spend: 20.25, limit: 50, percent: 40.5 },
                { label: "Key limit", value: "$5.00" },
                ...workspaceKeyMetrics,
            ],
            wantMenuValues: ["$20.25/50.00 (40.50%)", "$5.00", "$2.00", "$4.00", "$15.00"],
        },
        {
            name: "uses the workspace default per-user budget when there is no individual budget",
            body: { data: { ...workspaceKey, budgets: [keyBudget, defaultMemberBudget] } },
            wantPanelText: "20.25%",
            wantMetrics: [
                { label: "Per-user budget", value: "$20.25", spend: 20.25, limit: 100, percent: 20.25 },
                { label: "Key limit", value: "$5.00" },
                ...workspaceKeyMetrics,
            ],
        },
        {
            name: "falls back to key usage when only key-scoped budgets apply",
            body: { data: { ...workspaceKey, budgets: [keyBudget], effective_budget: keyBudget } },
            wantPanelText: "80.00%",
            wantMetrics: [
                { label: "Per-user budget", value: "N/A", percent: undefined },
                { label: "Key limit", value: "$5.00" },
                workspaceKeyMetrics[0],
                { ...workspaceKeyMetrics[1], limit: 5, percent: 80 },
                workspaceKeyMetrics[2],
            ],
        },
        {
            name: "limit-based with partial usage",
            body: {
                data: {
                    label: "test-key",
                    limit: 100,
                    limit_remaining: 4.50,
                    usage: 100,
                    usage_daily: 5,
                    usage_weekly: 30,
                    usage_monthly: 25.50,
                    is_free_tier: false,
                },
            },
            wantPanelText: "25.50%",
            wantHighestPercent: 95.5,
            wantMetrics: [
                { label: "Per-user budget", value: "N/A" },
                { label: "Key limit", value: "$100.00" },
                { label: "Daily spend", value: "$5.00", spend: 5 },
                { label: "Monthly spend", value: "$25.50", spend: 25.50, limit: 100, percent: 25.5 },
                { label: "Total spend", value: "$100.00", spend: 100 },
            ],
        },
        {
            name: "pay-as-you-go (no limit)",
            body: {
                data: {
                    label: "test-key",
                    limit: null,
                    limit_remaining: null,
                    usage: 150,
                    usage_daily: 10,
                    usage_weekly: 50,
                    usage_monthly: 42.75,
                    is_free_tier: false,
                },
            },
            wantPanelText: "$42.75",
            wantMetrics: [
                { label: "Per-user budget", value: "N/A" },
                { label: "Daily spend", value: "$10.00", spend: 10 },
                { label: "Monthly spend", value: "$42.75", spend: 42.75, limit: undefined, percent: undefined },
                { label: "Total spend", value: "$150.00", spend: 150 },
            ],
        },
        {
            name: "free tier (zero usage)",
            body: {
                data: {
                    label: "test-key",
                    limit: null,
                    limit_remaining: null,
                    usage: 0,
                    usage_daily: 0,
                    usage_weekly: 0,
                    usage_monthly: 0,
                    is_free_tier: true,
                },
            },
            wantPanelText: "$0.00",
            wantMetrics: [
                { label: "Per-user budget", value: "N/A" },
                { label: "Daily spend", value: "$0.00", spend: 0 },
                { label: "Monthly spend", value: "$0.00", spend: 0 },
                { label: "Total spend", value: "$0.00", spend: 0 },
            ],
        },
        {
            name: "missing data",
            body: {},
            wantPanelText: "N/A",
            wantMetrics: [
                { label: "Per-user budget", value: "N/A" },
                { label: "Daily spend", value: "N/A" },
                { label: "Monthly spend", value: "N/A" },
                { label: "Total spend", value: "N/A" },
            ],
        },
        {
            name: "shows a zero key limit even when remaining credits are unavailable",
            body: { data: { ...workspaceKey, limit: 0, limit_remaining: null } },
            wantPanelText: "$4.00",
            wantMenuValues: ["N/A", "$0.00", "$2.00", "$4.00/0.00", "$15.00"],
        },
        {
            name: "rejects on HTTP error",
            body: {},
            httpStatus: 401,
            wantError: true,
        },
        {
            name: "rejects on missing API key",
            body: {},
            apiKey: "",
            wantError: true,
            wantErrorMessage: "No OpenRouter API key configured",
        },
    ];

    test("declares spend rows from shortest to longest period after the budgets", () =>
    {
        expect(OpenRouterProvider.metricLabels).toEqual([
            "Per-user budget", "Key limit", "Daily spend", "Monthly spend", "Total spend",
        ]);
    });

    for (const tc of testCases)
    {
        test(tc.name, () => runTestCase(tc, OpenRouterProvider.fetchStatus.bind(OpenRouterProvider), mockSession, "sk-or-xxx"));
    }
});
