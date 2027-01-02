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
		updateSessionModel: vi.fn(async (_sessionId: string, _modelId: string) => {}),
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

describe("AcpAgent mode changes", () => {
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

	it("rebuilds an already-started session with the new mode on the next prompt", async () => {
		const managers: ReturnType<typeof makeManager>[] = [];
		mocks.createCliCore.mockImplementation(async () => {
			const manager = makeManager(`core-${managers.length + 1}`);
			managers.push(manager);
			return manager;
		});

		const { AcpAgent } = await import("./acpAgent");
		const conn = makeConn();
		const agent = new AcpAgent(conn as never);

		const { sessionId } = await agent.newSession({
			cwd: "/tmp",
			mcpServers: [],
		} as never);

		// First turn starts the core session manager in the default act mode.
		await agent.prompt({
			sessionId,
			prompt: [{ type: "text", text: "hello" }],
		} as never);
		expect(managers).toHaveLength(1);
		expect(managers[0].start.mock.calls[0]?.[0].config.mode).toBe("act");

		// Toggling mode on the open session tears the manager down so the next
		// prompt rebuilds it with the new mode (system prompt, tool preset, and
		// the <user_input mode> wrapper all come from the rebuilt config).
		const configResult = await agent.setSessionConfigOption({
			sessionId,
			configId: "mode",
			value: "plan",
		} as never);
		expect(managers[0].readMessages).toHaveBeenCalledWith("core-1");
		expect(managers[0].abort).toHaveBeenCalledWith("core-1");
		expect(managers[0].dispose).toHaveBeenCalledWith("mode_change");
		const modeOption = (
			configResult.configOptions as Array<{ id: string; currentValue?: unknown }>
		).find((option) => option.id === "mode");
		expect(modeOption?.currentValue).toBe("plan");
		expect(conn.sessionUpdate).toHaveBeenCalledWith({
			sessionId,
			update: { sessionUpdate: "current_mode_update", currentModeId: "plan" },
		});

		await agent.prompt({
			sessionId,
			prompt: [{ type: "text", text: "plan this" }],
		} as never);
		expect(managers).toHaveLength(2);
		expect(managers[1].start.mock.calls[0]?.[0].config.mode).toBe("plan");
		expect(managers[1].start.mock.calls[0]?.[0].initialMessages).toEqual([
			{ role: "user", content: "earlier turn" },
		]);
		expect(mocks.resolveSystemPrompt).toHaveBeenLastCalledWith(
			expect.objectContaining({ mode: "plan" }),
		);

		// The dedicated session/set_mode path behaves the same way.
		await agent.setSessionMode({ sessionId, modeId: "act" } as never);
		expect(managers[1].dispose).toHaveBeenCalledWith("mode_change");

		await agent.prompt({
			sessionId,
			prompt: [{ type: "text", text: "do it" }],
		} as never);
		expect(managers).toHaveLength(3);
		expect(managers[2].start.mock.calls[0]?.[0].config.mode).toBe("act");
	});

	it("does not start a manager just to switch mode before the first prompt", async () => {
		const manager = makeManager("core-1");
		mocks.createCliCore.mockImplementation(async () => manager);

		const { AcpAgent } = await import("./acpAgent");
		const conn = makeConn();
		const agent = new AcpAgent(conn as never);

		const { sessionId } = await agent.newSession({
			cwd: "/tmp",
			mcpServers: [],
		} as never);
		await agent.setSessionMode({ sessionId, modeId: "plan" } as never);

		expect(mocks.createCliCore).not.toHaveBeenCalled();

		await agent.prompt({
			sessionId,
			prompt: [{ type: "text", text: "plan this" }],
		} as never);
		expect(manager.start.mock.calls[0]?.[0].config.mode).toBe("plan");
	});

	it("CLINE_MODE starts a new session in that mode", async () => {
		process.env.CLINE_MODE = "plan";
		const manager = makeManager("core-1");
		mocks.createCliCore.mockImplementation(async () => manager);

		const { AcpAgent } = await import("./acpAgent");
		const agent = new AcpAgent(makeConn() as never);
		const res = await agent.newSession({ cwd: "/tmp", mcpServers: [] } as never);

		expect(
			(res.modes as { currentModeId?: string } | undefined)?.currentModeId,
		).toBe("plan");

		await agent.prompt({
			sessionId: res.sessionId,
			prompt: [{ type: "text", text: "plan this" }],
		} as never);
		expect(manager.start.mock.calls[0]?.[0].config.mode).toBe("plan");
		delete process.env.CLINE_MODE;
	});

	it("CLINE_MODE restores the mode on session/load (a fresh connection)", async () => {
		process.env.CLINE_MODE = "plan";
		const manager = makeManager("core-1");
		mocks.createCliCore.mockImplementation(async () => manager);

		const { AcpAgent } = await import("./acpAgent");
		const agent = new AcpAgent(makeConn() as never);
		const res = await agent.loadSession({
			sessionId: "acp-session-1",
			cwd: "/tmp",
			mcpServers: [],
		} as never);

		expect(
			(res.modes as { currentModeId?: string } | undefined)?.currentModeId,
		).toBe("plan");
		delete process.env.CLINE_MODE;
	});

	it("an unknown CLINE_MODE falls back to act", async () => {
		process.env.CLINE_MODE = "bogus";
		const manager = makeManager("core-1");
		mocks.createCliCore.mockImplementation(async () => manager);

		const { AcpAgent } = await import("./acpAgent");
		const agent = new AcpAgent(makeConn() as never);
		const res = await agent.newSession({ cwd: "/tmp", mcpServers: [] } as never);

		expect(
			(res.modes as { currentModeId?: string } | undefined)?.currentModeId,
		).toBe("act");
		delete process.env.CLINE_MODE;
	});
});
