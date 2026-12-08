import { deepgramListenUrl, elevenLabsAuthenticationError, DICTATION_MAX_PCM_BYTES, DICTATION_ENGINES, type DictationRunConfig, type DictationEngineId, type ElevenLabsDictationLanguage } from "@/src/core";
import { createWarmMinter } from "@/components/dictation-token";

/** Recognized by the idle control to open the Deepgram credential row. */
export const DICTATION_KEYLESS = "Dictation needs a Deepgram key";

/** Mint a fresh short-lived token (the route holds the real key
 *  server-side). Module-level: the start path's warm cache and the
 *  reconnect path both bottom out here. The keyless 503 (no
 *  DEEPGRAM_API_KEY) is the route's ONLY 503 — the raw message is
 *  dev-speak, so the error becomes the short client-authored line
 *  (zero-keys wave, owner 2026-09-25). */
async function mintDeepgramToken(): Promise<string> {
	const res = await fetch("/api/stt/token", { cache: "no-store" });
	const data = (await res.json()) as { token?: string; message?: string };
	if (!res.ok || !data.token) {
		if (res.status === 503) throw new Error(DICTATION_KEYLESS);
		throw new Error(data.message ?? `token route ${res.status}`);
	}
	return data.token;
}

const warmTokens = createWarmMinter(mintDeepgramToken);

export { createWarmMinter, WARM_TOKEN_TTL_MS, type WarmMinter } from "@/components/dictation-token";

export const ELEVENLABS_DICTATION_KEYLESS = "Dictation needs an ElevenLabs key";

// Only our token route's credential guidance is safe/actionable in the UI.
// Do not preserve arbitrary upstream messages, even with a familiar prefix.
const credentialMessages = [ELEVENLABS_DICTATION_KEYLESS, elevenLabsAuthenticationError(401), elevenLabsAuthenticationError(403)];
function isCredentialMessage(message: unknown): message is string {
	return typeof message === "string" && credentialMessages.includes(message);
}

async function mintElevenLabsToken(): Promise<string> {
	const response = await fetch("/api/stt/token?provider=elevenlabs", { cache: "no-store" });
	const data = await response.json() as { token?: string; message?: string };
	if (!response.ok || typeof data.token !== "string" || !data.token) {
		if (response.status === 503) throw new Error(ELEVENLABS_DICTATION_KEYLESS);
		throw new Error(isCredentialMessage(data.message) ? data.message : `ElevenLabs token route ${response.status}`);
	}
	return data.token;
}

// Provider tokens expire in 15 minutes and are consumed on use. Reserve each
// warmed promise exactly once, including concurrent starts and failed handshakes.
const tokens = createWarmMinter(mintElevenLabsToken, Date.now, 3 * 60_000, true);
const SEGMENT_BYTES = 20 * 16000 * 2;
const COMMIT_DEADLINE_MS = 10_000;

/** One immutable recording, selectively ported from upstream #1190 (93dd0401).
 * Only the recorder delivers text. A session ending itself settles the same
 * promise as an explicit Stop, including confirmed text on terminal failure. */
export interface DictationSession {
	connect(): void;
	push(frame: Int16Array): void;
	/** Called after capture drains; stoppedAt anchors a pending-startup deadline to Stop. */
	finish(stoppedAt?: number): void;
	cancel(): void;
	result: Promise<string>;
}
interface SessionEvents { ready(): void; limit(): void }

/** A terminal streaming failure can still carry finalized speech. Unlike
 * cancel, transport failure must deliver these words before rejecting Finish. */
export class DictationTransportError extends Error {
	constructor(readonly transcript: string, cause: unknown) {
		super(cause instanceof Error ? cause.message : "Deepgram connection lost", { cause });
	}
}

function completion() {
	let resolve!: (text: string) => void;
	let reject!: (error: unknown) => void;
	const result = new Promise<string>((yes, no) => { resolve = yes; reject = no; });
	return { result, resolve, reject };
}

/** Deepgram wire protocol, token cache, reconnect and completion live here.
 * Socket opens only after the mic graph is live; startup speech is queued. */
function deepgramSession(config: DictationRunConfig, token: Promise<string>, events: SessionEvents): DictationSession {
	const done = completion();
	let socket: WebSocket | null = null;
	let pending: Int16Array[] = [];
	const finals: string[] = [];
	let ended = false;
	let stopping = false;
	let reconnects = 0;
	let safety: ReturnType<typeof setTimeout> | undefined;
	function close() {
		clearTimeout(safety);
		const ws = socket;
		socket = null;
		pending = [];
		try { ws?.close(); } catch { /* The settled session no longer accepts socket events. */ }
	}
	function settle(error?: unknown) {
		if (ended) return;
		ended = true;
		close();
		const text = finals.join(" ");
		if (error) done.reject(text ? new DictationTransportError(text, error) : error);
		else done.resolve(text);
	}
	function send(frame: Int16Array) {
		socket!.send(frame.byteOffset === 0 && frame.byteLength === frame.buffer.byteLength ? frame.buffer : frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength));
	}
	function closeStream() {
		if (!socket || socket.readyState !== WebSocket.OPEN) return;
		try { socket.send(JSON.stringify({ type: "CloseStream" })); }
		catch { settle(new Error("Deepgram connection lost")); return; }
		clearTimeout(safety);
		safety = setTimeout(() => settle(), 3000);
	}
	function open(jwt: string) {
		if (ended) return;
		let ws: WebSocket;
		try { ws = new WebSocket(deepgramListenUrl(config.language), ["bearer", jwt]); }
		catch { settle(new Error("Could not connect to Deepgram")); return; }
		socket = ws;
		const live = () => !ended && socket === ws;
		ws.addEventListener("open", () => {
			if (!live()) return;
			try { for (const frame of pending) send(frame); }
			catch { settle(new Error("Deepgram connection lost")); return; }
			pending = [];
			events.ready();
			if (stopping) closeStream();
		});
		ws.addEventListener("message", event => {
			if (!live()) return;
			try {
				const msg = JSON.parse(event.data as string);
				const text: unknown = msg.channel?.alternatives?.[0]?.transcript;
				if (msg.type === "Results" && msg.is_final && typeof text === "string" && text) finals.push(text);
			} catch { /* ignore non-transcript events */ }
		});
		ws.addEventListener("close", event => {
			if (!live()) return;
			if (event.code === 1000) { settle(); return; }
			socket = null;
			if (!stopping && reconnects++ < 1) {
				mintDeepgramToken().then(open).catch(() => settle(new Error("Deepgram reconnect failed")));
			} else settle(new Error(`Deepgram connection lost (${event.code})`));
		});
	}
	return {
		result: done.result,
		connect: () => { void token.then(open, settle); },
		push(frame) {
			if (ended || stopping) return;
			if (socket?.readyState === WebSocket.OPEN) {
				try { send(frame); } catch { settle(new Error("Deepgram connection lost")); }
			} else { pending.push(frame); if (pending.length > 256) pending.shift(); }
		},
		finish() {
			if (ended || stopping) return;
			stopping = true;
			if (socket?.readyState === WebSocket.OPEN) closeStream();
			else if (!pending.length) settle();
			else safety = setTimeout(() => settle(new Error("Deepgram connection timed out")), 10_000);
		},
		cancel() { if (!ended) { ended = true; close(); done.resolve(""); } },
	};
}

/** Manual segments stay below the provider's ~36s automatic commit threshold.
 * Only one commit can be outstanding, so its committed_transcript (even empty)
 * acknowledges exactly that segment. Audio waits in this session’s bounded queue.
 * Sources: ElevenLabs realtime event-reference / transcripts-and-commit-strategies.
 */
function elevenlabsSession(language: ElevenLabsDictationLanguage, token: Promise<string>, events: SessionEvents): DictationSession {
	const done = completion();
	const finals: string[] = [];
	let pending: Int16Array[] = [];
	let socket: WebSocket | null = null;
	let ready = false;
	let waitingForSession = true;
	let startupDeadline: ReturnType<typeof setTimeout> | undefined;
	let disposed = false;
	let finishing = false;
	let reconnects = 0;
	let segment: ArrayBuffer[] = [];
	let segmentBytes = 0;
	let committing = false;
	let deadline: ReturnType<typeof setTimeout> | undefined;
	const current = () => !disposed;
	const clearDeadline = () => { if (deadline) clearTimeout(deadline); deadline = undefined; };
	function settle(error?: unknown) {
		if (!current()) return;
		disposed = true;
		clearDeadline();
		clearTimeout(startupDeadline);
		pending = []; segment = [];
		try { socket?.close(); } catch { /* Best-effort teardown. */ }
		const text = finals.join(" ");
		if (error) done.reject(text ? new DictationTransportError(text, error) : error);
		else done.resolve(text);
	}
	function fail(message: string) { settle(new Error(message)); }
	function send(frame: ArrayBuffer, commit = false) {
		let binary = "";
		for (const byte of new Uint8Array(frame)) binary += String.fromCharCode(byte);
		socket!.send(JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: btoa(binary), sample_rate: 16000, commit }));
	}
	function commit() {
		if (committing || !ready) return;
		committing = true;
		ready = false;
		try { send(new ArrayBuffer(0), true); }
		catch { fail("ElevenLabs finalization failed"); return; }
		deadline = setTimeout(() => fail("ElevenLabs commit acknowledgment timed out"), COMMIT_DEADLINE_MS);
	}
	function finish() {
		finishing = true;
		if (!current() || !ready || committing) return;
		if (segmentBytes === 0) settle(); // no captured audio, or last segment already acknowledged
		else commit();
	}
	function open(fresh: string) {
		ready = false;
		const url = new URL("wss://api.elevenlabs.io/v1/speech-to-text/realtime");
		url.search = new URLSearchParams({ model_id: "scribe_v3_live", audio_format: "pcm_16000", commit_strategy: "manual", token: fresh }).toString();
		if (language === "multi") url.searchParams.set("multilang_mode", "true");
		else if (language !== "auto") url.searchParams.set("language_code", language);
		const ws = new WebSocket(url.toString());
		socket = ws;
		const valid = () => current() && socket === ws;
		let sessionStarted = false;
		ws.addEventListener("message", (event) => {
			if (!valid()) return;
			let message: { message_type?: string; text?: string; error?: unknown };
			try { message = JSON.parse(event.data as string); } catch { return; }
			if (!message || typeof message !== "object") return;
			if (message.message_type === "session_started") {
				if (sessionStarted) return;
				sessionStarted = true;
				waitingForSession = false;
				clearTimeout(startupDeadline);
				ready = true;
				// Before a commit, reconnect can replay this bounded, uncommitted
				// segment. Confirmed text remains in this session, never replayed.
				try { for (const frame of segment) send(frame); }
				catch { fail("ElevenLabs audio connection failed"); return; }
				drain();
			} else if (message.message_type === "committed_transcript") {
				if (!committing || typeof message.text !== "string") { fail("ElevenLabs unexpected commit acknowledgment"); return; }
				clearDeadline();
				committing = false;
				segment = [];
				segmentBytes = 0;
				if (message.text) finals.push(message.text);
				ready = true;
				drain(); // drains capture queued during the acknowledged commit
			} else if (message.error !== undefined || message.message_type?.endsWith("_error") || message.message_type === "commit_throttled") {
				// Do not echo upstream payloads: they may contain private inputs.
				fail(message.message_type === "auth_error"
					? "ElevenLabs rejected authentication: check your API key in Settings → Providers → Dictation."
					: `ElevenLabs ${message.message_type?.replaceAll("_", " ") ?? "transcription error"}`);
			}
		});
		ws.addEventListener("close", () => {
			if (!valid()) return;
			ready = false;
			waitingForSession = true;
			if (committing || finishing) { fail("ElevenLabs connection lost before final commit acknowledgment"); return; }
			if (reconnects++ >= 1) { fail("ElevenLabs connection lost"); return; }
			void mintElevenLabsToken().then((freshToken) => { if (valid()) open(freshToken); }).catch((error: unknown) => {
				if (valid()) fail(error instanceof Error && isCredentialMessage(error.message) ? error.message : "ElevenLabs reconnect failed");
			});
		});
	}
	function sendAudio(frame: Int16Array) {
		if (!current() || !ready || socket?.readyState !== WebSocket.OPEN) return false;
		if (frame.byteLength > SEGMENT_BYTES) { fail("ElevenLabs audio frame exceeds segment limit"); return false; }
		if (segmentBytes + frame.byteLength > SEGMENT_BYTES) { commit(); return false; }
		const bytes = new Uint8Array(frame.buffer, frame.byteOffset, frame.byteLength).slice().buffer;
		try { send(bytes); } catch { fail("ElevenLabs audio connection failed"); return false; }
		segment.push(bytes);
		segmentBytes += frame.byteLength;
		if (segmentBytes === SEGMENT_BYTES) commit();
		return true;
	}
	function drain() {
		while (current() && pending.length) {
			if (!sendAudio(pending[0]!)) break;
			pending.shift();
		}
		if (!current()) return;
		events.ready();
		if (finishing && !pending.length) finish();
	}
	return {
		result: done.result,
		connect() { void token.then(fresh => { if (current()) { try { open(fresh); } catch { fail("ElevenLabs connection failed"); } } }, settle); },
		push(frame) {
			if (!current() || finishing) return;
			if (!sendAudio(frame)) {
				if (!current()) return;
				pending.push(frame);
				if (pending.length > 256) fail("ElevenLabs audio buffer overflow");
			}
		},
		finish(stoppedAt = Date.now()) {
			if (!current() || finishing) return;
			finishing = true;
			if (!pending.length && !segmentBytes && !ready) { settle(); return; }
			if (waitingForSession) startupDeadline = setTimeout(() => fail("ElevenLabs connection timed out"), Math.max(0, 10_000 - (Date.now() - stoppedAt)));
			if (!pending.length) finish();
		},
		cancel() {
			if (!current()) return;
			disposed = true;
			clearDeadline();
			clearTimeout(startupDeadline);
			pending = []; segment = [];
			try { socket?.close(); } catch { /* Best-effort; the session is already retired. */ }
			done.resolve("");
		},
	};
}

export function warmDictation(provider: DictationEngineId) {
	if (provider === "deepgram" || provider === "elevenlabs") (provider === "elevenlabs" ? tokens : warmTokens).refresh();
}

/** Prepare auth alongside mic acquisition; connect remains capture-graph gated. */
export function startDictationSession(config: DictationRunConfig, events: SessionEvents): DictationSession {
 if (config.engine === "openai" || config.engine === "groq" || config.engine === "custom" || config.engine === "parakeet") return batchSession(config, events);
 if (config.engine !== "deepgram" && config.engine !== "elevenlabs") throw new Error("Selected dictation engine is not available yet");
 const token = (config.engine === "elevenlabs" ? tokens : warmTokens).mint();
 void token.catch(() => {});
 return config.engine === "elevenlabs" ? elevenlabsSession(config.elevenlabsLanguage, token, events) : deepgramSession(config, token, events);
}

function batchSession(config: DictationRunConfig, events: SessionEvents): DictationSession {
	const done = completion();
	const controller = new AbortController();
	let frames: Int16Array[] = [];
	let bytes = 0;
	let finishing = false;
	const label = DICTATION_ENGINES.find(engine => engine.id === config.engine)!.label;
	return {
		result: done.result,
		connect: events.ready,
		push(frame) {
			if (finishing || controller.signal.aborted) return;
			const remaining = DICTATION_MAX_PCM_BYTES - bytes;
			if (frame.byteLength > remaining) frame = frame.slice(0, remaining / 2);
			if (frame.length) { frames.push(frame.slice()); bytes += frame.byteLength; }
			if (bytes >= DICTATION_MAX_PCM_BYTES) events.limit();
		},
		finish() {
			if (finishing || controller.signal.aborted) return;
			finishing = true;
			const pcm = new Uint8Array(bytes);
			let offset = 0;
			for (const frame of frames) {
				pcm.set(new Uint8Array(frame.buffer, frame.byteOffset, frame.byteLength), offset);
				offset += frame.byteLength;
			}
			frames = [];
			if (!pcm.length) { done.resolve(""); return; }
			void (async () => {
				try {
					const response = await fetch(`/api/stt/transcribe/${config.engine}`, {
						method: "POST", headers: { "Content-Type": "application/octet-stream", "x-dictation-config": encodeURIComponent(JSON.stringify(config)) },
						body: pcm, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(300_000)]),
					});
					const body = await response.json() as { text?: unknown; message?: unknown };
					if (!response.ok || typeof body.text !== "string") throw new Error(typeof body.message === "string" ? body.message : `${label} transcription failed`);
					done.resolve(body.text);
				} catch (error) { done.reject(error); }
			})();
		},
		cancel() { frames = []; controller.abort(); done.resolve(""); },
	};
}
