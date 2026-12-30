// `cline providers [--json]` — list the providers the CLI can configure with
// the per-provider config fields (the same catalog + getProviderConfigFields
// data the auth TUI builds its picker/form from).
import {
	ensureCustomProvidersLoaded,
	getProviderConfigFields,
	type ProviderSettingsManager,
} from "@cline/core";
import { isOAuthProvider } from "../utils/provider-auth";
import { listLocalProviders } from "../utils/provider-catalog";
import type { CliOutputMode } from "../utils/types";

export interface ProviderCatalogOption {
	id: string;
	name: string;
	/** OAuth sign-in (cline / cline-pass / openai-codex) rather than a key. */
	oauth: boolean;
	/** The provider accepts a missing API key (local servers, self-hosted). */
	apiKeyOptional: boolean;
	defaultModelId?: string;
	configFields: {
		authMethod: "api-key" | "oauth" | "local";
		description?: string;
		fields: Record<
			string,
			{
				label?: string;
				placeholder?: string;
				note?: string;
				optional?: boolean;
				defaultValue?: string;
			}
		>;
	};
}

export function toProviderCatalogOptions(
	providers: Awaited<ReturnType<typeof listLocalProviders>>["providers"],
): ProviderCatalogOption[] {
	return providers.map((p) => {
		const config = getProviderConfigFields(p.id);
		return {
			id: p.id,
			name: p.name,
			oauth: isOAuthProvider(p.id),
			apiKeyOptional: p.auth?.apiKeyOptional === true,
			...(p.defaultModelId ? { defaultModelId: p.defaultModelId } : {}),
			configFields: {
				authMethod: config.authMethod,
				...(config.description ? { description: config.description } : {}),
				fields: config.fields,
			},
		};
	});
}

export async function runProvidersCommand(input: {
	providerSettingsManager: ProviderSettingsManager;
	outputMode: CliOutputMode;
	io: { writeln: (text?: string) => void; writeErr: (text: string) => void };
}): Promise<number> {
	try {
		await ensureCustomProvidersLoaded(input.providerSettingsManager);
		const catalog = await listLocalProviders(input.providerSettingsManager);
		const providers = toProviderCatalogOptions(catalog.providers);
		if (input.outputMode === "json") {
			input.io.writeln(JSON.stringify({ providers }, null, 2));
		} else {
			for (const p of providers) {
				input.io.writeln(`${p.id}\t${p.name}${p.oauth ? "\tsign-in" : ""}`);
			}
		}
		return 0;
	} catch (err) {
		input.io.writeErr(err instanceof Error ? err.message : String(err));
		return 1;
	}
}
