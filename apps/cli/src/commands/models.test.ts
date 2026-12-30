import { describe, expect, it, vi } from "vitest";

const core = vi.hoisted(() => ({
	refreshProviderModelsFromSource: vi.fn(async () => ({ providerId: "p", refreshed: true })),
	resolveProviderConfig: vi.fn(async () => undefined as unknown),
	getLocalProviderModels: vi.fn(async () => ({
		providerId: "p",
		models: [
			{ id: "m-b", name: "Model B", supportsReasoning: true },
			{ id: "m-a", name: "Model A" },
		],
	})),
}));
vi.mock("@cline/core", async (importOriginal) => ({
	...(await importOriginal<typeof import("@cline/core")>()),
	...core,
}));

import { runModelsCommand } from "./models";

const manager = {
	getProviderConfig: () => ({}),
} as never;

describe("cline models", () => {
	it("lists the provider's models sorted by name (getLocalProviderModels fallback)", async () => {
		core.resolveProviderConfig.mockResolvedValue(undefined);
		const lines: string[] = [];
		const code = await runModelsCommand({
			providerSettingsManager: manager,
			providerId: "openrouter",
			outputMode: "json",
			io: { writeln: (t?: string) => lines.push(t ?? ""), writeErr: () => {} },
		});
		expect(code).toBe(0);
		const out = JSON.parse(lines.join("\n")) as { providerId: string; models: Array<{ id: string; supportsReasoning: boolean }> };
		expect(out.providerId).toBe("openrouter");
		expect(out.models.map((m) => m.id)).toEqual(["m-a", "m-b"]);
		expect(out.models[1].supportsReasoning).toBe(true);
		expect(core.refreshProviderModelsFromSource).toHaveBeenCalled();
	});

	it("prefers the resolved known models when present", async () => {
		core.resolveProviderConfig.mockResolvedValue({
			knownModels: { "km-1": { name: "Known", capabilities: ["reasoning"] } },
		});
		const lines: string[] = [];
		const code = await runModelsCommand({
			providerSettingsManager: manager,
			providerId: "openrouter",
			outputMode: "json",
			io: { writeln: (t?: string) => lines.push(t ?? ""), writeErr: () => {} },
		});
		expect(code).toBe(0);
		const out = JSON.parse(lines.join("\n")) as { models: Array<{ id: string; supportsReasoning: boolean }> };
		expect(out.models).toEqual([{ id: "km-1", name: "Known", supportsReasoning: true }]);
	});

	it("requires --provider", async () => {
		const errs: string[] = [];
		const code = await runModelsCommand({
			providerSettingsManager: manager,
			providerId: "  ",
			outputMode: "json",
			io: { writeln: () => {}, writeErr: (t: string) => errs.push(t) },
		});
		expect(code).toBe(1);
		expect(errs.join("\n")).toContain("--provider");
	});
});
