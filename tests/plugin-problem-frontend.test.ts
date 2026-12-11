import assert from "node:assert/strict";
import test from "node:test";
import { PluginFrontendManager } from "../components/plugin-manager.ts";
import { SessionModel } from "../components/session-core.ts";
import type { PluginFrontendContext, PluginInfo, PluginProblemSnapshot, PluginProblemEditorProps, LhMessage } from "../src/core/index.ts";

const snapshot: PluginProblemSnapshot = { protocolVersion: 1, problemId: "p", pluginId: "fixture", typeId: "code", label: "Code", contractVersion: 1,
  input: { statement: "Code", mode: "composition", modelSolution: "solution", payload: {} }, problemSchema: { type: "object" }, submissionSchema: { type: "string" }, requiresProcessing: false, requiresSubmissionRefinement: false };
const occurrence = { messageId: "pose", contentIndex: 0, toolCallId: "call", toolName: "code_problem" };
const messages = [{ id: "pose", role: "assistant", content: [{ type: "toolCall", id: "call", name: "code_problem", arguments: snapshot.input }] },
  { id: "ack", role: "toolResult", toolCallId: "call", toolName: "code_problem", content: [], isError: false, details: { pluginProblem: snapshot } }] as unknown as LhMessage[];

test("problem renderer registration is owner-scoped, receiver-bound and removed with activation", async () => {
  const info = (id: string): PluginInfo => ({ id, origin: "community", enabled: true, status: "active", revision: "1", manifest: { apiVersion: 1, id, name: id, version: "1.0.0", minAppVersion: "0.4.1", main: "index.js" } });
  const contexts: PluginFrontendContext[] = [];
  const manager = new PluginFrontendManager({ fetch: async () => Response.json({}), pathname: () => "/", navigate() {}, async importModule() { return { activate(context) {
    contexts.push(context);
    context.registerProblemRenderer({ id: "code", supportedContractVersions: [1], mountSubmissionEditor() { assert.equal(this.id, "code"); return { update() {}, focus() {}, dispose() {} }; } });
  } }; } });
  try {
    manager.reconcile([info("one"), info("two")]); await new Promise<void>(resolve => setImmediate(resolve));
    const registrations = manager.getSnapshot().problemRenderers!;
    assert.deepEqual(registrations.map(entry => entry.pluginId), ["one", "two"]);
    registrations[0]!.renderer.mountSubmissionEditor({} as HTMLElement, {} as PluginProblemEditorProps);
    assert.throws(() => contexts[0]!.registerProblemRenderer({ ...registrations[0]!.renderer, supportedContractVersions: [] }), /contract versions/);
    manager.reconcile([info("two")]); assert.deepEqual(manager.getSnapshot().problemRenderers!.map(entry => entry.pluginId), ["two"]);
  } finally { manager.dispose(); }
});

test("server-read availability gates practice sends, and active draft identity survives canonical adoption", async () => {
  let available = false; let posts = 0;
  const model = new SessionModel({ chatId: "chat", initialMessages: messages, fetch: async (url, init) => {
    if (init?.method === "POST") { posts++; return new Response("Busy", { status: 409 }); }
    assert.equal(String(url), "/api/chats/chat");
    return Response.json({ messages, pluginProblemAvailability: { problemId: "p", status: available ? "available" : "unavailable" } });
  } });
  const draft = model.pluginProblemDraft(snapshot); draft.submission = { status: "ready", value: "draft code" }; draft.thinking = "trace";
  const input = { type: "plugin-problem-submission" as const, problemId: "p", occurrence, submission: "draft code" };
  assert.equal(await model.send(input), false); assert.equal(posts, 0);
  await model.reconcile(); assert.equal(model.getState().pluginProblemAvailability?.status, "unavailable");
  assert.equal(await model.send(input), false); assert.equal(posts, 0);
  available = true; await model.reconcile(); assert.equal(model.pluginProblemDraft(snapshot), draft);
  assert.equal(model.getState().pluginProblemAvailability?.status, "available");
  assert.equal(await model.send({ ...input, occurrence: { ...occurrence, messageId: "stale" } }), false); assert.equal(posts, 0);
  assert.equal(await model.send(input), false); assert.equal(posts, 1); assert.equal(model.pluginProblemDraft(snapshot), draft);
  assert.equal(draft.thinking, "trace"); assert.deepEqual(draft.submission, { status: "ready", value: "draft code" });
});


test("same-tab structured problem recovery is occurrence-bound and retains failed submission work", async () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  let posts = 0;
  const mount = (record = messages) => {
    const model = new SessionModel({ chatId: "chat", initialMessages: record, fetch: async (_url, init) => {
      if (init?.method === "POST") { posts++; return new Response("refused", { status: 500 }); }
      return Response.json({ messages: record, pluginProblemAvailability: { problemId: "p", status: "available" } });
    } });
    model.recoverDrafts(storage); return model;
  };
  const first = mount(), draft = first.pluginProblemDraft(snapshot);
  draft.submission = { status: "ready", value: { files: [{ path: "answer.ts", text: "return 42" }], cases: [2, 4] } }; draft.thinking = "trace";
  const restored = mount(); assert.deepEqual(restored.pluginProblemDraft(snapshot), draft);
  assert.equal(restored.getState().pluginProblemAvailability, undefined);
  assert.equal(posts, 0); await restored.reconcile();
  assert.equal(await restored.send({ type: "plugin-problem-submission", problemId: "p", occurrence, submission: "code" }), false);
  assert.equal(posts, 1); assert.deepEqual(mount().pluginProblemDraft(snapshot), draft);
  const replacement = messages.map(message => message.id === "pose" ? { ...message, id: "new-pose" } : message);
  const next = mount(replacement); assert.deepEqual(next.pluginProblemDraft(snapshot).submission, { status: "empty" });
  first.pluginProblemDraft(snapshot).thinking = "persist again";
  first.setMessages([]);
  assert.deepEqual(mount().pluginProblemDraft(snapshot).submission, { status: "empty" });
});
