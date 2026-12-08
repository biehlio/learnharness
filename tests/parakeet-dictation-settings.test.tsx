import React, { act } from "react";
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { ParakeetDictationSettings } from "../components/settings/parakeet-dictation-settings.tsx";
import { setDictationActive } from "../components/dictation-state.ts";

function deferred<T>() { let resolve!: (value: T) => void; return { promise: new Promise<T>(done => { resolve = done; }), resolve }; }
const status = (state: "missing" | "ready" | "downloading") => Response.json({ model: { state, id: "fixture", label: "Fixture", totalBytes: 670_000_000, ...(state === "downloading" ? { receivedBytes: 100_000_000 } : {}) } });

test("Parakeet settings explicitly download, show progress, cancel/remove, and ignore polls older than an action", async () => {
 const dom = parseHTML("<html><body><div id='root'></div></body></html>");
 const values = { React, window: dom.window, document: dom.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, IS_REACT_ACT_ENVIRONMENT: true };
 const saved = new Map(Object.keys(values).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
 Object.assign(globalThis, values);
 const originalFetch = globalThis.fetch;
 const stalePoll = deferred<Response>(); const secondPoll = deferred<void>();
 const cancelPoll = deferred<Response>(); const thirdPoll = deferred<void>();
 let reads = 0; let mutations = 0; let failMutation = false;
 const methods: string[] = [];
 globalThis.fetch = async (input, init) => {
  const method = init?.method ?? "GET"; methods.push(method);
  if (method === "GET") {
   assert.equal(String(input), "/api/stt/local"); reads++;
   if (reads === 2) { secondPoll.resolve(); return stalePoll.promise; }
   if (reads === 3) { thirdPoll.resolve(); return cancelPoll.promise; }
   return status("missing");
  }
  assert.equal(String(input), "/api/stt/local/model"); mutations++;
  if (failMutation) return Response.json({}, { status: 500 });
  return status(method === "POST" ? "downloading" : "missing");
 };
 const { createRoot } = await import("react-dom/client"); const root = createRoot(document.getElementById("root")!);
 const button = () => document.querySelector<HTMLButtonElement>("button")!;
 try {
  await act(async () => root.render(<ParakeetDictationSettings />));
  assert.deepEqual(methods, ["GET"]); assert.equal(button().textContent, "Download");
  assert.match(document.body.textContent!, /25 European languages.*Automatic/);
  assert.match(document.body.textContent!, /machine running LearnHarness/);
  await act(async () => { await secondPoll.promise; });
  await act(async () => button().click()); assert.equal(mutations, 1); assert.equal(button().textContent, "Cancel");
  const progress = document.querySelector("progress")!; assert.equal(progress.getAttribute("value"), "100000000");
  await act(async () => { stalePoll.resolve(status("ready")); });
  assert.equal(button().textContent, "Cancel", "old status cannot overwrite download acknowledgement");
  await act(async () => { await thirdPoll.promise; });
  await act(async () => button().click()); assert.equal(button().textContent, "Download");
  await act(async () => { cancelPoll.resolve(status("ready")); }); assert.equal(button().textContent, "Download", "cancel cannot be undone by old readiness");
  await act(async () => { setDictationActive(true); }); assert.equal(button().disabled, true);
  await act(async () => { setDictationActive(false); }); assert.equal(button().disabled, false);
  failMutation = true; await act(async () => button().click()); assert.match(document.querySelector('[role="alert"]')!.textContent!, /Could not change/);
  assert.equal(button().textContent, "Download");
  assert.deepEqual(methods.filter(method => method !== "GET"), ["POST", "DELETE", "POST"]);
 } finally {
  await act(async () => { setDictationActive(false); root.unmount(); });
  globalThis.fetch = originalFetch;
  for (const [key, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); }
 }
});
