// Real Chat/HostDialog fixture. Only transports and a plugin registration are synthetic.
import { createRoot } from "react-dom/client";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { Chat } from "../../components/chat";
import { InteractionLayersProvider } from "../../components/interaction-layers";
import { createPluginWindowOwner, PluginsProvider } from "../../components/plugins";
import { ServerEventsProvider } from "../../components/server-events";
import type { LhMessage, PlanTree, PluginInfo } from "../../src/core";
import { planBlocksFor } from "../../src/core/plan-blocks";
const noop = () => {};
const query = new URLSearchParams(location.search);
const tree: PlanTree = { version: 1, nodes: [{ id: "a", title: "Responding responsibly to changing evidence" }, { id: "b", title: "Considering the consequences" }], edges: [{ from: "a", to: "b" }] };
const assistant = (id: string, content: unknown[]) => ({ id, role: "assistant", api: "openai-completions", provider: "fixture", model: "fixture", timestamp: 1, stopReason: "toolUse", content,
	usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } }) as LhMessage;
const planTurn = [assistant("plan", [{ type: "toolCall", id: "plan-call", name: "plan_init", arguments: { tree } }]),
	{ id: "plan-result", role: "toolResult", toolCallId: "plan-call", toolName: "plan_init", content: [{ type: "text", text: "ok" }], details: { ok: true, tree }, timestamp: 2, isError: false } as unknown as LhMessage];
const messages: LhMessage[] = [...(query.has("no-plan") ? [] : [...planTurn, ...planBlocksFor([], planTurn, tree, planTurn)]), assistant("question", [
	{ type: "text", text: Array.from({ length: 30 }, (_, i) => `Lesson passage ${i + 1}. New evidence can change the best course of action without removing our responsibility to others.`).join("\n\n") },
	{ type: "toolCall", id: "pending-question", name: "quiz", arguments: { question: "How should you respond when the evidence changes?", type: "predict", nodeId: "a", options: [
		{ label: "Update the plan while keeping responsibility for the outcome.", value: "a" }, { label: "Ignore the evidence and never change the original plan.", value: "b" }, { label: "Treat uncertainty as permission to abandon responsibility.", value: "c" }], correctAnswer: "a", explanation: "Updating the plan preserves responsibility." } },
])];
const info: PluginInfo = { id: "fixture", origin: "community", enabled: true, status: "active", revision: "controls", manifest: { apiVersion: 1, id: "fixture", name: "Controls fixture", version: "1.0.0", minAppVersion: "0.4.1", main: "main.js" } };
declare global { interface Window { controlsRuns: { placement: string; surface: string; kind?: string; input?: unknown }[]; } }
window.controlsRuns = [];
window.fetch = async (input, init) => {
	if ((init?.method ?? "GET") !== "GET") throw new Error(`Fixture refuses mutation: ${String(input)}`);
	const url = String(input);
	if (url === "/api/models") return Response.json({ providers: [], models: [], slots: {} });
	if (url === "/api/plugins") return Response.json({ plugins: [info], directory: "/isolated/plugins" });
	if (url === "/api/settings") return Response.json({ settings: { graph: { enabled: !query.has("graph-off") } } });
	if (url === "/api/chats/controls/side-chats") return Response.json({ threads: [] });
	if (url === "/api/jobs?chatId=controls") return Response.json({ jobs: [], turnInFlight: false });
	if (url === "/api/chats/controls") return Response.json({ id: "controls", messages, turnInFlight: false, coverage: { totalMessages: 4, coveredCount: 2, uncoveredCount: 2, coveredTokens: 128, uncoveredTokens: 512, running: false, lastFoldedAt: null } });
	throw new Error(`Unexpected fixture request: ${url}`);
};
window.__lhPluginWindow = createPluginWindowOwner({ fetch: window.fetch, pathname: () => "/chat/controls", navigate: noop, async importModule() { return { activate(context) {
	context.registerAction({ id: "inspect", name: "Inspect pending draft", run(value) { window.controlsRuns.push({ placement: value.placement, surface: value.surface, ...("kind" in value ? { kind: value.kind } : {}), ...("view" in value ? { input: value.view.input } : {}) }); } });
	context.registerAction({ id: "disabled", name: "Unavailable action", disabled: true, run() { throw new Error("Disabled action ran"); } });
	context.registerAction({ id: "unplaced", name: "Unplaced action", run: noop });
	context.placeAction({ id: "inspect", actionId: "inspect", location: "top-bar", sessions: ["teaching"] });
	context.placeAction({ id: "disabled", actionId: "disabled", location: "top-bar", sessions: ["teaching"] });
} }; } });
const router = { bfcacheId: "controls", back: noop, forward: noop, refresh: noop, hmrRefresh: noop, push: noop, replace: noop, prefetch: noop };
createRoot(document.getElementById("root")!).render(<InteractionLayersProvider><AppRouterContext.Provider value={router}><PathnameContext.Provider value="/chat/controls"><ServerEventsProvider connect={() => ({ close: noop, onOpen: noop, onEvent: noop })}><PluginsProvider><div style={{ height: "100dvh" }}><Chat chatId="controls" title="Synthetic controls lesson with a pending draft" initialMessages={messages} kind={query.has("practice") ? "practice" : "teach"} /></div></PluginsProvider></ServerEventsProvider></PathnameContext.Provider></AppRouterContext.Provider></InteractionLayersProvider>);
