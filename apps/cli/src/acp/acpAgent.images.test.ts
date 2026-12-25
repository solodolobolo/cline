import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	createCliCore: vi.fn(),
	subscribeToAgentEvents: vi.fn(() => () => {}),
	resolveSystemPrompt: vi.fn(async () => "system prompt"),
}));

vi.mock("../session/session", () => ({ createCliCore: mocks.createCliCore }));
vi.mock("../runtime/session-events", () => ({
	subscribeToAgentEvents: mocks.subscribeToAgentEvents,
}));
vi.mock("../runtime/prompt", () => ({
	resolveSystemPrompt: mocks.resolveSystemPrompt,
}));
vi.mock("@cline/core", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@cline/core")>();
	return {
		...actual,
		Llms: {
			getModelsForProvider: vi.fn(async () => ({
				"m-1": { name: "Model One" },
			})),
			getProvider: vi.fn(async () => ({
				name: "Cline",
				defaultModelId: "m-1",
			})),
		},
	};
});
vi.mock("./organizations", async (importOriginal) => {
	const actual = await importOriginal<typeof import("./organizations")>();
	return {
		...actual,
		fetchClineOrganizations: vi.fn(async () => undefined),
	};
});

function makeManager(sessionId = "core-session") {
	return {
		start: vi.fn(
			async (_input: {
				config: { mode: string };
				initialMessages?: unknown[];
			}) => ({ sessionId }),
		),
		send: vi.fn(async (_input: Record<string, unknown>) => ({
			finishReason: "completed",
		})),
		readMessages: vi.fn(async (_sessionId: string) => [
			{ role: "user", content: "earlier turn" },
		]),
		abort: vi.fn(async (_sessionId: string) => {}),
		stop: vi.fn(async (_sessionId: string) => {}),
		dispose: vi.fn(async (_reason?: string) => {}),
		updateSessionModel: vi.fn(
			async (_sessionId: string, _modelId: string) => {},
		),
	};
}

function makeConn() {
	return {
		sessionUpdate: vi.fn(async () => {}),
		requestPermission: vi.fn(async () => ({
			outcome: { outcome: "cancelled" },
		})),
	};
}

async function openAgent() {
	const manager = makeManager("core-1");
	mocks.createCliCore.mockImplementation(async () => manager);
	const { AcpAgent } = await import("./acpAgent");
	const agent = new AcpAgent(makeConn() as never);
	const { sessionId } = await agent.newSession({
		cwd: "/tmp",
		mcpServers: [],
	} as never);
	return { agent, manager, sessionId };
}

describe("AcpAgent image prompts", () => {
	const originalApiKey = process.env.CLINE_API_KEY;
	const originalProvider = process.env.CLINE_PROVIDER;

	beforeEach(() => {
		mocks.createCliCore.mockReset();
		mocks.subscribeToAgentEvents.mockClear();
		mocks.resolveSystemPrompt.mockClear();
		process.env.CLINE_API_KEY = "test-key";
		delete process.env.CLINE_PROVIDER;
	});

	afterEach(() => {
		if (originalApiKey === undefined) delete process.env.CLINE_API_KEY;
		else process.env.CLINE_API_KEY = originalApiKey;
		if (originalProvider === undefined) delete process.env.CLINE_PROVIDER;
		else process.env.CLINE_PROVIDER = originalProvider;
		vi.resetModules();
	});

	it("forwards image blocks to the session as userImages data URLs", async () => {
		const { agent, manager, sessionId } = await openAgent();

		await agent.prompt({
			sessionId,
			prompt: [
				{ type: "text", text: "what is in these pictures?" },
				{ type: "image", data: "QUJD", mimeType: "image/png" },
				{ type: "image", data: "REVG", mimeType: "image/jpeg" },
			],
		} as never);

		expect(manager.send).toHaveBeenCalledWith({
			sessionId: "core-1",
			prompt: "what is in these pictures?",
			userImages: ["data:image/png;base64,QUJD", "data:image/jpeg;base64,REVG"],
		});
	});

	it("allows an image-only prompt with no text", async () => {
		const { agent, manager, sessionId } = await openAgent();

		await agent.prompt({
			sessionId,
			prompt: [{ type: "image", data: "QUJD", mimeType: "image/png" }],
		} as never);

		expect(manager.send).toHaveBeenCalledWith({
			sessionId: "core-1",
			prompt: "",
			userImages: ["data:image/png;base64,QUJD"],
		});
	});

	it("leaves text-only prompts unchanged and ignores other block types", async () => {
		const { agent, manager, sessionId } = await openAgent();

		await agent.prompt({
			sessionId,
			prompt: [
				{ type: "text", text: "hello" },
				{ type: "resource_link", uri: "file:///tmp/a.txt", name: "a.txt" },
			],
		} as never);

		expect(manager.send).toHaveBeenCalledWith({
			sessionId: "core-1",
			prompt: "hello",
		});
	});

	it("returns end_turn when there is no text and no usable image", async () => {
		const { agent, sessionId } = await openAgent();

		const result = await agent.prompt({
			sessionId,
			prompt: [{ type: "image", data: "", mimeType: "image/png" }],
		} as never);

		expect(result).toEqual({ stopReason: "end_turn" });
		expect(mocks.createCliCore).not.toHaveBeenCalled();
	});
});
