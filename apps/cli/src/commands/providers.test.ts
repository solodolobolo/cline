import { describe, expect, it, vi } from "vitest";

vi.mock("../utils/provider-catalog", () => ({
	listLocalProviders: vi.fn(async () => ({
		providers: [
			{ id: "ollama", name: "Ollama", auth: { apiKeyOptional: true }, defaultModelId: "m", models: 0, capabilities: [] },
			{ id: "openrouter", name: "OpenRouter", auth: {}, defaultModelId: "x", models: 1, capabilities: [] },
			{ id: "cline", name: "Cline Usage-Billing", auth: {}, defaultModelId: "", models: 1, capabilities: ["oauth"] },
		],
		} as never)),
}));
vi.mock("@cline/core", async (importOriginal) => ({
	...(await importOriginal<typeof import("@cline/core")>()),
	ensureCustomProvidersLoaded: vi.fn(async () => {}),
}));

import { runProvidersCommand, toProviderCatalogOptions } from "./providers";

describe("cline providers", () => {
	it("lists the catalog with per-provider config fields and oauth flags", async () => {
		const lines: string[] = [];
		const code = await runProvidersCommand({
			providerSettingsManager: {} as never,
			outputMode: "json",
			io: { writeln: (t?: string) => lines.push(t ?? ""), writeErr: () => {} },
		});
		expect(code).toBe(0);
		const { providers } = JSON.parse(lines.join("\n")) as {
			providers: Array<{ id: string; oauth: boolean; apiKeyOptional: boolean; configFields: { authMethod: string; fields: Record<string, { defaultValue?: string; note?: string }> } }>;
		};
		expect(providers.map((p) => p.id)).toEqual(["ollama", "openrouter", "cline"]);
		const ollama = providers.find((p) => p.id === "ollama");
		expect(ollama?.apiKeyOptional).toBe(true);
		expect(ollama?.configFields.fields.baseUrl?.defaultValue).toBe("http://localhost:11434");
		expect(ollama?.configFields.fields.apiKey?.note).toMatch(/Keep empty/);
		expect(providers.find((p) => p.id === "cline")?.oauth).toBe(true);
	});

	it("maps a provider with only an api key field", () => {
		const out = toProviderCatalogOptions([
			{ id: "openrouter", name: "OpenRouter", auth: {}, models: 1, capabilities: [] },
		] as never);
		expect(out[0].oauth).toBe(false);
		expect(Object.keys(out[0].configFields.fields)).toEqual(["apiKey"]);
	});
});
