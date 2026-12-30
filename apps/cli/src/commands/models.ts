// `cline models --provider <id> [--json]` — the model list of a saved
// provider, resolved the same way the auth TUI's model picker does it:
// refresh the provider's model source, then resolveProviderConfig's known
// models, falling back to getLocalProviderModels.
import {
	getLocalProviderModels,
	type ProviderSettingsManager,
	refreshProviderModelsFromSource,
	resolveProviderConfig,
} from "@cline/core";
import { isChatProviderModel } from "../utils/chat-models";
import type { CliOutputMode } from "../utils/types";

export interface ProviderModelOption {
	id: string;
	name: string;
	supportsReasoning: boolean;
}

export async function loadProviderModels(
	providerSettingsManager: ProviderSettingsManager,
	providerId: string,
): Promise<ProviderModelOption[]> {
	const id = providerId.trim();
	await refreshProviderModelsFromSource(providerSettingsManager, id).catch(
		() => {},
	);
	const providerConfig = providerSettingsManager.getProviderConfig(id, {
		includeKnownModels: false,
	});
	const resolved = await resolveProviderConfig(
		id,
		{
			loadLatestOnInit: true,
			loadPrivateOnAuth: true,
			failOnError: false,
		},
		providerConfig,
	);
	if (resolved?.knownModels) {
		const known = Object.entries(resolved.knownModels)
			.filter(([, info]) =>
				isChatProviderModel({
					operation: info.operation,
					inputModalities: info.modalities?.input,
					outputModalities: info.modalities?.output,
				}),
			)
			.map(([modelId, info]) => ({
				id: modelId,
				name: info.name || modelId,
				supportsReasoning: info.capabilities?.includes("reasoning") ?? false,
			}))
			.sort((a, b) => a.name.localeCompare(b.name));
		if (known.length > 0) return known;
	}
	const { models } = await getLocalProviderModels(id, providerConfig);
	return models
		.filter(isChatProviderModel)
		.map((m) => ({
			id: m.id,
			name: m.name || m.id,
			supportsReasoning: m.supportsReasoning === true,
		}))
		.sort((a, b) => a.name.localeCompare(b.name));
}

export async function runModelsCommand(input: {
	providerSettingsManager: ProviderSettingsManager;
	providerId: string;
	outputMode: CliOutputMode;
	io: { writeln: (text?: string) => void; writeErr: (text: string) => void };
}): Promise<number> {
	const providerId = input.providerId.trim();
	if (!providerId) {
		input.io.writeErr("--provider <id> is required");
		return 1;
	}
	try {
		const models = await loadProviderModels(
			input.providerSettingsManager,
			providerId,
		);
		if (input.outputMode === "json") {
			input.io.writeln(JSON.stringify({ providerId, models }, null, 2));
		} else {
			for (const m of models) input.io.writeln(`${m.id}\t${m.name}`);
		}
		return 0;
	} catch (err) {
		input.io.writeErr(err instanceof Error ? err.message : String(err));
		return 1;
	}
}
