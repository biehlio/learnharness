"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2Icon, MicIcon } from "lucide-react";
import { useSettingsDialog } from "@/components/settings/settings-dialog-provider";
import { Hint } from "@/components/ui/hint";
import { useMobileSession } from "./mobile-session";
import { DICTATION_PROVIDERS, type DictationRunConfig, type DictationEngineId } from "@/src/core";
import { DICTATION_KEYLESS, ELEVENLABS_DICTATION_KEYLESS, DictationTransportError, startDictationSession, warmDictation, type DictationSession } from "@/components/dictation-engines";
export { createWarmMinter, WARM_TOKEN_TTL_MS, DICTATION_KEYLESS, type WarmMinter } from "@/components/dictation-engines";
import { useDictationLanguage } from "@/components/dictation-preference";
import { setDictationActive } from "@/components/dictation-state";
import { dispatchFocusedPluginShortcut } from "@/components/plugin-input-focus";
export { isDictationActive } from "@/components/dictation-state";

/** Shared recorder: one warmed mono 16 kHz PCM graph, fixed destinations,
 * generation-guarded ownership, metering, and append-once asynchronous delivery.
 * Sessions own authentication, streaming, queued audio and transcript completion.
 * Stop drains the worklet before finalizing; cancellation discards without drain.
 * Failed completion remains destination-local until dismissed or re-recorded.
 */

/** Meter tuning — the owner's tested values, see the file header. */
const METER_FLOOR_DB = -50;
const METER_CEILING_DB = -10;
export const METER_TICK_MS = 60;
/** Rolling history: 48 cells × 60ms ≈ 2.9s of recent loudness. */
export const METER_CELLS = 48;

/** The Deepgram key's id in the keys store (the env-var name — the Keys
 *  section's openRow state and the PUT /api/keys/:id seam). */
export const DEEPGRAM_KEY_ID = "DEEPGRAM_API_KEY";

export const DICTATION_ACTIVE_ELSEWHERE = "Dictation is active elsewhere";

// Mounted controllers do not claim capture. Only start() acquires the single
// window-wide owner, synchronously, before settings/mic/token awaits.
let recordingOwner: symbol | null = null;
let recordingTarget: ((text: string) => unknown) | null = null;
const controllers = new Map<symbol, { primary: boolean; toggle: () => void; cancel: () => void }>();
function toggleGlobalDictation() {
	if (dispatchFocusedPluginShortcut("toggle-dictation")) return;
	for (const controller of controllers.values()) {
		if (controller.primary) {
			controller.toggle();
			return;
		}
	}
}
function cancelGlobalDictation() {
	if (recordingOwner) controllers.get(recordingOwner)?.cancel();
}
function registerController(id: symbol, controller: { primary: boolean; toggle: () => void; cancel: () => void }) {
	if (controllers.size === 0) {
		window.addEventListener("lh:kbd-toggle-dictation", toggleGlobalDictation);
		window.addEventListener("lh:kbd-cancel-dictation", cancelGlobalDictation);
	}
	controllers.set(id, controller);
	return () => {
		controllers.delete(id);
		if (controllers.size === 0) {
			window.removeEventListener("lh:kbd-toggle-dictation", toggleGlobalDictation);
			window.removeEventListener("lh:kbd-cancel-dictation", cancelGlobalDictation);
		}
	};
}

/* Persistent capture graph (mitigation C, owner 2026-09-27): one
 * app-lifetime AudioContext + a module-load memo. Created under the
 * click gesture (autoplay policy) and NEVER closed — per-run nodes
 * (source, worklet) disconnect at teardown instead. */
let sharedCtx: AudioContext | null = null;
let workletModule: Promise<void> | null = null;

function ensureAudioGraph(): { ctx: AudioContext; module: Promise<void> } {
	if (!sharedCtx) sharedCtx = new AudioContext({ sampleRate: 16000 });
	if (!workletModule) {
		workletModule = sharedCtx.audioWorklet.addModule("/worklets/pcm-capture.js").catch((e: unknown) => {
			workletModule = null; // failed load: retry next run
			throw e;
		});
	}
	return { ctx: sharedCtx, module: workletModule };
}

/** RMS (0..1) → normalized 0..1 across the audible dB window. */
export function rmsToMeter(rms: number): number {
	if (rms <= 0) return 0;
	const db = 20 * Math.log10(rms);
	const t = (db - METER_FLOOR_DB) / (METER_CEILING_DB - METER_FLOOR_DB);
	return Math.max(0, Math.min(1, t));
}

/**
 * The primary-input registry: at most ONE non-composer input can claim the
 * dictation target while mounted — the pending question's answer/thinking
 * field (question-dock.tsx). The page's `append` (the composer) is the
 * fallback when nobody claims. Module-level by design: the claimant is a
 * sibling subtree far from the hook's owner, and there is exactly one
 * window, one pending question, one target at a time.
 */
let questionTarget: ((text: string) => void | Promise<void>) | null = null;
let composerTarget: ((text: string) => void) | null = null;

/** File references use the very same default destination as dictation,
 * including claims whose dock is currently collapsed. A focused editor can
 * insert at its caret instead; callers use this only as the fallback. */
export function appendToPrimaryInput(text: string): boolean {
	const target = questionTarget ?? composerTarget;
	if (!target) return false;
	target(text);
	return true;
}

/* The CORE finisher registry: the pending question's dock needs finish()
 * without a prop bridge. Explicit plugin controllers never register here;
 * their submit paths await their own controller.finish(). */
let dictationFinisher: (() => Promise<void>) | null = null;

/** Finish the core page's dictation before continuing (see Dictation.finish). */
export function finishDictation(): Promise<void> {
	return dictationFinisher ? dictationFinisher() : Promise.resolve();
}

/** Join a dictated final onto the current text (shared separator rule). */
export function joinDictation(current: string, final: string): string {
	return current ? current.replace(/\s+$/, "") + " " + final : final;
}

/**
 * Claim the dictation target while mounted (and `claimed` is true). The
 * unmount guard is identity-based so dev-mode double-invoked effects
 * can't clear another claimant.
 */
export function usePluginQuestionDictationTarget(append: (text: string) => void | Promise<void>, claimed: boolean) {
	useEffect(() => {
		if (!claimed) return;
		questionTarget = append;
		return () => {
			if (questionTarget === append) {
				// Cancel/discard an obsolete capture before releasing its destination.
				if (recordingTarget === append) cancelGlobalDictation();
				questionTarget = null;
			}
		};
	}, [append, claimed]);
}

export function useDictationTarget(append: (text: string) => void, claimed: boolean) {
	useEffect(() => {
		if (!claimed) return;
		questionTarget = append;
		return () => {
			if (questionTarget === append) questionTarget = null;
		};
	}, [append, claimed]);
}

export type DictationPhase = "idle" | "connecting" | "recording" | "stopping";

export interface DictationDestination { id: string; append: (text: string) => void | Promise<void> }

export type Dictation = {
	phase: DictationPhase;
	/** One shared recorder; an explicit side destination never claims the main input. */
	destinationId: string;
	blocked?: boolean;
	toggleFor: (destination: DictationDestination) => void;
	finishFor: (destinationId: string) => Promise<void>;
	/** Terminal-state explanation for the latest recording. */
	error: string | null;
	/** Failed completion remains attached to its fixed destination until acknowledged. */
	errorFor: (destinationId: string) => string | null;
	dismissErrorFor: (destinationId: string) => void;
	/** Latest observed RMS, 0..1 — sampled by the meter's own tick, never reset. */
	levelRef: { current: number };
	/** Not idle — from the click until the stop completes (the optimistic window). */
	active: boolean;
	/** End + KEEP the transcript: flush the deferred buffer into the primary
	 *  input (the Stop pill and ⌘D). */
	toggle: () => void;
	stop: () => void;
	/** FINISH, THEN CONTINUE (owner, 2026-10-01 "nothing gets lost" round):
	 *  if a run is live, stop it and resolve only when the run has fully
	 *  ended — Deepgram's last finals have landed in the target field.
	 *  Pending settings/mic setup is awaited first; a pre-capture setup
	 *  failure rejects current waiters without creating a new persistent latch.
	 *  Plain Stop/toggle and cancel still tear down pending setup immediately.
	 *  A submit path awaits this before building its payload, so a learner
	 *  who forgets to stop dictation before Enter never loses the spoken
	 *  reasoning. Idle → rejects an unacknowledged failed completion, otherwise resolves
	 *  immediately (the common no-run submit
	 *  pays nothing). Every terminal path runs cleanup(), and cleanup()
	 *  settles the waiters. Cancel (Esc) normally resolves after discarding
	 *  buffered speech; cancel/dispose during asynchronous transcript delivery
	 *  rejects instead, so a waiting submit cannot send stale text. */
	finish: () => Promise<void>;
	/** End + DISCARD the transcript: no flush, immediate teardown. The Esc
	 *  semantics (owner, 2026-09-17 round 3): Esc is a cancel, not a stop —
	 *  before, it flushed exactly like the toggle did. */
	cancel: () => void;
	/** Clear presentation only; failed completion still requires explicit
	 * dismissErrorFor acknowledgment or a successful new recording. */
	clearError: () => void;
};

/**
 * Shared capture engine with one synchronous window-wide recording owner.
 * Each primary run captures its main/question or explicit side destination.
 * Explicit plugin controllers never claim the primary target or finisher;
 * their asynchronous transcript delivery is part of finishing.
 */
export function useDictation({ append, destination = "primary", disabled = false }: {
	append: (text: string) => void;
	/** Explicit destinations never register or consult the core primary target. */
	destination?: "primary" | "explicit";
	disabled?: boolean;
}): Dictation {
	const primary = destination === "primary";
	const owner = useRef(Symbol("dictation")).current;
	const { getConfiguration, engine } = useDictationLanguage();
	const providerRef = useRef<DictationEngineId | null>(null);
	const [phase, setPhaseState] = useState<DictationPhase>("idle");
	const phaseRef = useRef<DictationPhase>("idle");
	const setPhase = useCallback((next: DictationPhase) => {
		phaseRef.current = next;
		setPhaseState(next);
	}, []);
	const [destinationId, setDestinationId] = useState("main");
	const destinationRef = useRef<DictationDestination | null>(null);
	const disabledRef = useRef(disabled);
	disabledRef.current = disabled;
	const [error, setError] = useState<string | null>(null);
	/** Latest RMS from the worklet — the meter samples this (dictate pattern). */
	const levelRef = useRef(0);
	/** Fresh fallback for the next start; a live run retains its own target. */
	const appendRef = useRef(append);
	appendRef.current = append;
	useEffect(() => {
		if (!primary) return;
		const target = (text: string) => appendRef.current(text);
		composerTarget = target;
		return () => {
			if (composerTarget === target) composerTarget = null;
		};
	}, [primary]);

	// Live machinery (non-render values). The MediaStream tracks stop and
	// the per-run nodes disconnect on teardown; the socket is recreated per
	// run; the AudioContext is app-lifetime (mitigation C).
	const sessionRef = useRef<DictationSession | null>(null);
	const readyRef = useRef(false);
	const capturedRef = useRef(false);
	const finishRequestedRef = useRef(false);
	const flushRef = useRef<{ complete: () => void; cancel: () => void } | null>(null);
	const captureFailureRef = useRef<Error | undefined>(undefined);
	const streamRef = useRef<MediaStream | null>(null);
	/** Per-run graph nodes — the CONTEXT outlives runs (mitigation C). */
	const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
	const workletRef = useRef<AudioWorkletNode | null>(null);
	const genRef = useRef(0); // stale-handler guard (dictate pattern)
	/** Resolvers waiting for the run to fully end (finish(), owner
	 *  2026-10-01): released by cleanup() — every terminal path runs it. */
	const waitersRef = useRef<Array<{ resolve: () => void; reject: (error: unknown) => void }>>([]);
	const completionFailuresRef = useRef(new Map<string, { error: unknown }>());
	const [, renderErrors] = useState(0);
	const appendPendingRef = useRef(false);

	/** Full teardown of one run's machinery. Idempotent; generation-guarded by callers. */
	const cleanup = useCallback((text = "", options: { failure?: Error; successful?: boolean; warmNext?: boolean; retainFailure?: boolean } = {}) => {
		const { failure: transportFailure, successful = false, warmNext = true, retainFailure = true } = options;
		finishRequestedRef.current = false;
		const endGen = ++genRef.current;
		let appended: unknown;
		// A second cleanup (cancel/dispose) cannot turn an unfinished async
		// append into a successful finish: that would send the old draft.
		let failure: { error: unknown } | null = appendPendingRef.current
			? { error: new DOMException("Dictation transcript delivery canceled", "AbortError") }
			: transportFailure ? { error: transportFailure } : null;
		appendPendingRef.current = false;
		try {
			if (text) appended = (destinationRef.current?.append ?? appendRef.current)(text);
		} catch (error) {
			failure = { error };
		}
		flushRef.current?.cancel();
		flushRef.current = null;
		for (const track of streamRef.current?.getTracks() ?? []) track.stop();
		streamRef.current = null;
		sourceRef.current?.disconnect();
		sourceRef.current = null;
		workletRef.current?.disconnect();
		workletRef.current = null;
		// The AudioContext is app-lifetime (mitigation C) — nodes die, it stays.
		const session = sessionRef.current;
		sessionRef.current = null;
		session?.cancel();
		const complete = (failed: { error: unknown } | null) => {
			if (endGen !== genRef.current) return;
			appendPendingRef.current = false;
			const id = destinationRef.current?.id ?? "main";
			if (failed && retainFailure) completionFailuresRef.current.set(id, failed);
			else if (!failed && successful) completionFailuresRef.current.delete(id);
			const retained = completionFailuresRef.current.get(id);
			const visibleFailure = retained ?? failed;
			if (visibleFailure) setError(visibleFailure.error instanceof Error ? visibleFailure.error.message : "Dictation transcript could not be applied");
			renderErrors(revision => revision + 1);
			if (recordingOwner === owner) {
				recordingOwner = null;
				recordingTarget = null;
				setDictationActive(false);
			}
			setPhase("idle");
			// A plugin's async onTranscript is part of finishing, not a
			// fire-and-forget notification: send must see its controlled text.
			for (const waiter of waitersRef.current.splice(0)) {
				if (retained) waiter.reject(retained.error);
				else if (failed) waiter.reject(failed.error);
				else waiter.resolve();
			}
			if (warmNext && providerRef.current) warmDictation(providerRef.current);
		};
		if (appended && typeof (appended as PromiseLike<unknown>).then === "function") {
			appendPendingRef.current = true;
			setPhase("stopping");
			// Both branches consume the promise, including stop-without-finish.
			void Promise.resolve(appended).then(() => complete(failure), (error: unknown) => complete({ error }));
		} else complete(failure);
	}, [owner, setPhase]);

	const stop = useCallback(() => {
		if (phaseRef.current !== "recording" && phaseRef.current !== "connecting") return;
		setPhase("stopping");
		const gen = genRef.current;
		const stoppedAt = Date.now();
		const session = sessionRef.current;
		const worklet = workletRef.current;
		for (const track of streamRef.current?.getTracks() ?? []) track.stop();
		streamRef.current = null;
		sourceRef.current?.disconnect();
		sourceRef.current = null;
		// No graph means no captured speech; retire any pending microphone await.
		if (!session || !worklet) { cleanup(); return; }
		const finishCapture = () => {
			clearTimeout(timer);
			flushRef.current = null;
			if (gen !== genRef.current) return;
			worklet.disconnect();
			workletRef.current = null;
			session.finish(stoppedAt);
		};
		const timer = setTimeout(() => {
			if (gen !== genRef.current) return;
			captureFailureRef.current = new Error("Could not finish audio capture");
			setError(captureFailureRef.current.message);
			finishCapture(); // retain confirmed text, but never report a successful finish
		}, 1000);
		flushRef.current = { complete: finishCapture, cancel: () => clearTimeout(timer) };
		try { worklet.port.postMessage({ type: "flush" }); }
		catch {
			captureFailureRef.current = new Error("Could not finish audio capture");
			finishCapture();
		}
	}, [cleanup, setPhase]);

	const start = useCallback(async (destination?: DictationDestination) => {
		if (disabledRef.current || phaseRef.current !== "idle") return;
		if (recordingOwner !== null && recordingOwner !== owner) {
			setError(DICTATION_ACTIVE_ELSEWHERE);
			return;
		}
		const target = destination ?? { id: "main", append: primary ? questionTarget ?? appendRef.current : (text: string) => appendRef.current(text) };
		destinationRef.current = target;
		setDestinationId(target.id);
		recordingOwner = owner;
		recordingTarget = target.append;
		setDictationActive(true);
		setError(null);
		setPhase("connecting");
		readyRef.current = false;
		capturedRef.current = false;
		providerRef.current = null;
		finishRequestedRef.current = false;
		captureFailureRef.current = undefined;
		const gen = ++genRef.current;
		let configuration: DictationRunConfig;
		try {
			configuration = await getConfiguration();
		} catch (e) {
			if (gen !== genRef.current) return;
			cleanup("", { failure: e instanceof Error ? e : new Error("Dictation language unavailable"), retainFailure: false });
			return;
		}
		if (gen !== genRef.current) return;

		providerRef.current = configuration.engine;
		const session = startDictationSession(configuration, {
			limit: () => { if (gen === genRef.current) stop(); },
			ready: () => {
				if (gen !== genRef.current) return;
				readyRef.current = true;
				if (phaseRef.current === "connecting") setPhase("recording");
			},
		});
		sessionRef.current = session;
		void session.result.then(text => {
			if (gen === genRef.current) cleanup(text, { failure: captureFailureRef.current, successful: readyRef.current && capturedRef.current, retainFailure: capturedRef.current });
		}, (error: unknown) => {
			if (gen === genRef.current) cleanup(error instanceof DictationTransportError ? error.transcript : "", { failure: error instanceof Error ? error : new Error("Dictation failed"), retainFailure: capturedRef.current });
		});
		let stream: MediaStream;
		try {
			stream = await navigator.mediaDevices.getUserMedia({
				audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
			});
			if (gen !== genRef.current) {
				for (const track of stream.getTracks()) track.stop();
				return;
			}
			streamRef.current = stream;

			// Mitigation C: app-lifetime context + memoized worklet module —
			// per-run costs (context creation, module fetch) are gone.
			const { ctx, module } = ensureAudioGraph();
			await module;
			if (ctx.state === "suspended") await ctx.resume();
			if (gen !== genRef.current) return;

			const worklet = new AudioWorkletNode(ctx, "pcm-capture");
			workletRef.current = worklet;
			worklet.port.onmessage = (e) => {
				if (gen !== genRef.current || workletRef.current !== worklet) return;
				const msg = e.data as { type: string; rms?: number; buffer?: ArrayBuffer | ArrayBufferView };
				if (msg.type === "flushed") flushRef.current?.complete();
				else if (msg.type === "level") { capturedRef.current = true; levelRef.current = msg.rms ?? 0; }
				else if (msg.type === "audio" && msg.buffer) {
					// Preserve the exact view, not its surrounding backing allocation.
					const frame = ArrayBuffer.isView(msg.buffer)
						? new Int16Array(msg.buffer.buffer, msg.buffer.byteOffset, msg.buffer.byteLength / 2)
						: new Int16Array(msg.buffer);
					if (frame.byteLength) capturedRef.current = true;
					session.push(frame);
				}
			};
			const source = ctx.createMediaStreamSource(stream);
			sourceRef.current = source;
			source.connect(worklet);
			// Pull the graph with silence out (the worklet writes no output) —
			// an unconnected worklet node is never clocked.
			worklet.connect(ctx.destination);
		} catch (e) {
			if (gen !== genRef.current) return;
			const msg =
				e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "SecurityError")
					? "Microphone permission denied"
					: e instanceof Error
						? e.message
						: "mic unavailable";
			cleanup("", { failure: new Error(msg), retainFailure: false });
			return;
		}
		if (gen !== genRef.current) return;
		session.connect();
		if (finishRequestedRef.current) stop();
	}, [cleanup, getConfiguration, owner, primary, setPhase, stop]);

	const cancel = useCallback(() => {
		if (phaseRef.current === "idle") return;
		cleanup();
	}, [cleanup]);

	const finishCurrent = useCallback((): Promise<void> => {
		return new Promise((resolve, reject) => {
			if (phaseRef.current === "idle") {
				const failure = completionFailuresRef.current.get(destinationRef.current?.id ?? "main");
				if (failure) reject(failure.error);
				else resolve();
				return;
			}
			waitersRef.current.push({ resolve, reject });
			// "stopping" is already ending — the waiter just rides to cleanup.
			if (phaseRef.current === "connecting" && !workletRef.current) finishRequestedRef.current = true;
			else if (phaseRef.current === "recording" || phaseRef.current === "connecting") stop();
		});
	}, [stop]);
	const finishFor = useCallback((id: string) => {
		if (destinationRef.current?.id === id) return finishCurrent();
		const failure = completionFailuresRef.current.get(id);
		return failure ? Promise.reject(failure.error) : Promise.resolve();
	}, [finishCurrent]);
	const errorFor = (id: string) => {
		const failure = completionFailuresRef.current.get(id);
		return failure ? failure.error instanceof Error ? failure.error.message : "Dictation transcript could not be applied"
			: (destinationRef.current?.id ?? "main") === id ? error : null;
	};
	const dismissErrorFor = (id: string) => {
		completionFailuresRef.current.delete(id);
		if ((destinationRef.current?.id ?? "main") === id) setError(null);
		renderErrors(revision => revision + 1);
	};
	// A main submission must not stop or wait for side-input recording.
	const finish = useCallback(() => finishFor("main"), [finishFor]);

	// Publish finish() for the sibling subtrees (the pending question's
	// dock) — registered for as long as this page owns the hook.
	useEffect(() => {
		if (!primary) return;
		dictationFinisher = finish;
		return () => {
			if (dictationFinisher === finish) dictationFinisher = null;
		};
	}, [finish, primary]);

	const toggleFor = useCallback((destination?: DictationDestination) => {
		if (phaseRef.current === "idle") void start(destination);
		else if (phaseRef.current === "recording" || phaseRef.current === "connecting") stop();
		// Focus chooses where to START. An active run always stops into its
		// original destination, even after focus moves to a different field.
	}, [start, stop]);
	const toggle = useCallback(() => toggleFor(), [toggleFor]);

	// One shared pair of shortcut listeners, regardless of widget count:
	// focused plugin control first, otherwise core fallback; Esc always
	// cancels the actual recording owner rather than the focused widget.
	useEffect(() => { if (engine) warmDictation(engine); }, [engine]);
	useEffect(() => {
		return () => {
			// Navigation cancels capture: invalidate every pending await before
			// releasing resources, and never append into a different page's input.
			cleanup("", { warmNext: false });
		};
	}, [cleanup]);
	useEffect(() => registerController(owner, { primary, toggle, cancel }), [owner, primary, toggle, cancel]);

	return {
		phase,
		destinationId,
		toggleFor,
		finishFor,
		error,
		errorFor,
		dismissErrorFor,
		levelRef,
		active: phase !== "idle",
		toggle,
		stop,
		finish,
		cancel,
		clearError: () => setError(null),
	};
}

/**
 * The stats-bar dictation slot (owner placement, round 1): the row's middle
 * is one strip that is always the full free width —
 *
 *   idle      a wide, quiet "Dictate" button (mic + label, grayed out — the
 *             whole middle is the affordance, per the owner).
 *   active    optimistic from the CLICK: red stop pill + the fixed-width
 *             meter (no interim text ever shifts it). Spinner while
 *             Deepgram flushes the last final.
 *   error     retry/settings plus a separate explicit Dismiss error control.
 */
export function DictationBar({ dictation, disabled = false, compact: compactProp = false }: { dictation: Dictation; disabled?: boolean; compact?: boolean }) {
	const compact = !!useMobileSession() || compactProp;
	const { phase, levelRef, toggle, active, blocked } = dictation;
	const error = dictation.errorFor("main");
	const { open: openSettings } = useSettingsDialog();
	/** Credential failures open the affected provider's row, even if the
	 * selected preference changed after the failed recording. Other errors retry. */
	const credentialKey = DICTATION_PROVIDERS.find(({ id, label }) =>
		error === (id === "deepgram" ? DICTATION_KEYLESS : ELEVENLABS_DICTATION_KEYLESS) ||
		error?.startsWith(`${label} rejected authentication`) || error?.startsWith(`${label} rejected token minting`),
	)?.keyId ?? ((error === "Dictation needs an OpenAI key" || error?.startsWith("OpenAI rejected authentication")) ? "dictation:OPENAI_API_KEY" : error === "Dictation needs a Groq key" ? "dictation:GROQ_API_KEY" : error?.includes("Settings") ? "dictation" : undefined);
	const [levels, setLevels] = useState<number[]>(() => new Array(METER_CELLS).fill(0));
	/** Adaptive cell count (owner round 2): derived from the meter's
	 *  measured width — narrow rows show fewer bars instead of
	 *  overflowing under neighbors. */
	const [cellCount, setCellCount] = useState(METER_CELLS);
	const meterRef = useRef<HTMLDivElement | null>(null);

	// The meter's own heartbeat — 60ms samples of the level ref into a
	// rolling ring. Only THIS strip re-renders; the page never does.
	useEffect(() => {
		if (!active) return;
		setLevels(new Array(METER_CELLS).fill(0));
		const id = setInterval(() => {
			setLevels((ring) => {
				const next = ring.slice(1);
				next.push(rmsToMeter(levelRef.current));
				return next;
			});
		}, METER_TICK_MS);
		return () => clearInterval(id);
	}, [active, levelRef]);

	// Fit the cell count to the available width (4px pitch per cell:
	// 2px bar + 2px gap, clamped 8..48). The meter div's width is set by
	// the row's free space — cells carry no minimum width — so measuring
	// it once per activation + on resize keeps the strip honest in the
	// draft/home rows where the slider leaves little middle.
	useEffect(() => {
		if (!active) return;
		const el = meterRef.current;
		if (!el) return;
		const fit = () => {
			const w = el.clientWidth;
			setCellCount(Math.max(8, Math.min(METER_CELLS, Math.floor(w / 4))));
		};
		fit();
		const ro = new ResizeObserver(fit);
		ro.observe(el);
		return () => ro.disconnect();
	}, [active]);

	if (!active) {
		return (
			<div className={compact ? "flex min-w-0 flex-1 flex-wrap items-center justify-end gap-1" : "flex w-full min-w-0 items-center gap-2"}>
				{compact && error && <p role="alert" className="w-full text-xs text-destructive">{error}</p>}
				<div className={compact ? "shrink-0" : "min-w-0 flex-1"}><Hint
					// The error line truncates in the button; its tooltip reveals it.
					label={error ?? "Dictate"}
					action={error ? undefined : "toggle-dictation"}
					side="top"
				>
					<button
						type="button"
						onClick={() => {
							if (credentialKey) {
								openSettings("keys", credentialKey);
							} else {
								toggle();
							}
						}}
						disabled={disabled || blocked}
						aria-label={error ? `Dictation failed: ${error}` : "Start dictation"}
						data-testid="dictation-toggle"
						className={compact ? "grid size-11 place-items-center rounded-lg text-muted-foreground hover:bg-accent disabled:opacity-40" : "flex h-7 w-full items-center justify-center gap-1.5 rounded-md border border-border/50 bg-card/50 text-xs text-muted-foreground/70 shadow-lg backdrop-blur transition-colors hover:border-border hover:text-muted-foreground"}
					>
						<MicIcon className="size-3.5" />
						{!compact && <span className="max-w-full truncate">{error ?? "Dictate"}</span>}
					</button>
				</Hint></div>
				{error && <button type="button" onClick={() => dictation.dismissErrorFor("main")} className={compact ? "min-h-11 shrink-0 px-2 text-xs text-muted-foreground hover:text-foreground" : "shrink-0 text-xs text-muted-foreground hover:text-foreground"}>Dismiss error</button>}
			</div>
		);
	}

	return (
		<div className="flex w-full min-w-0 items-center gap-2" data-testid="dictation-bar">
			<Hint label="Stop dictation (Esc)" side="top">
				<button
					type="button"
					onClick={toggle}
					disabled={phase === "stopping"}
					aria-label="Stop dictation"
					data-testid="dictation-toggle"
					className={compact ? "grid size-11 shrink-0 place-items-center rounded-lg bg-destructive/10 text-destructive hover:bg-destructive/20" : "flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-destructive/10 px-2 text-xs font-medium text-destructive transition-colors hover:bg-destructive/20"}
				>
					{phase === "stopping" ? <Loader2Icon className="size-3.5 animate-spin" /> : <MicIcon className="size-3.5" />}
					<span className={compact ? "sr-only" : undefined}>Stop</span>
				</button>
			</Hint>
			<span className="size-1.5 shrink-0 animate-pulse rounded-full bg-destructive" aria-hidden />
			<div ref={meterRef} className="flex h-4 min-w-0 flex-1 items-center gap-[2px]" data-testid="dictation-meter">
				{levels.slice(-cellCount).map((v, i) => (
					<span
						key={i}
						className="min-w-0 flex-1 rounded-full bg-foreground/40"
						style={{ height: `${2 + Math.round(v * 14)}px` }}
					/>
				))}
			</div>
		</div>
	);
}
