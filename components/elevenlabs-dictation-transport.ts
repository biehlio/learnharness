import type { ElevenLabsDictationLanguage } from "@/src/core";
import type { DictationTransport, DictationTransportEvents } from "@/components/dictation-transport";
import { createWarmMinter } from "@/components/dictation-token";

export const ELEVENLABS_DICTATION_KEYLESS = "Dictation needs an ElevenLabs key";

// Only our token route's credential guidance is safe/actionable in the UI.
// Do not preserve arbitrary upstream messages, even with a familiar prefix.
const credentialMessages = [ELEVENLABS_DICTATION_KEYLESS, ...[401, 403].map((status) =>
	`ElevenLabs rejected authentication (${status}): check your ElevenLabs API key in Settings → Providers → Dictation and replace it if invalid or revoked.`,
)];
function isCredentialMessage(message: unknown): message is string {
	return typeof message === "string" && credentialMessages.includes(message);
}

async function mintFreshToken(): Promise<string> {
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
const tokens = createWarmMinter(mintFreshToken, Date.now, 3 * 60_000, true);
const SEGMENT_BYTES = 20 * 16000 * 2;
const COMMIT_DEADLINE_MS = 10_000;

/** Manual segments stay below the provider's ~36s automatic commit threshold.
 * Only one commit can be outstanding, so its committed_transcript (even empty)
 * acknowledges exactly that segment. Audio waits in the shared capture queue.
 * Sources: ElevenLabs realtime event-reference / transcripts-and-commit-strategies.
 */
function connect(language: ElevenLabsDictationLanguage, token: string, events: DictationTransportEvents): DictationTransport {
	let socket: WebSocket;
	let ready = false;
	let disposed = false;
	let finishing = false;
	let reconnects = 0;
	let segment: ArrayBuffer[] = [];
	let segmentBytes = 0;
	let committing = false;
	let deadline: ReturnType<typeof setTimeout> | undefined;
	const current = () => !disposed && events.isCurrent();
	const clearDeadline = () => { if (deadline) clearTimeout(deadline); deadline = undefined; };
	function fail(message: string) {
		if (!current()) return;
		clearDeadline();
		events.onError(message);
		events.onComplete(new Error(message));
	}
	function send(frame: ArrayBuffer, commit = false) {
		let binary = "";
		for (const byte of new Uint8Array(frame)) binary += String.fromCharCode(byte);
		socket.send(JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: btoa(binary), sample_rate: 16000, commit }));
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
		if (!ready || committing) return;
		if (segmentBytes === 0) events.onComplete(); // no captured audio, or last segment already acknowledged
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
				ready = true;
				// Before a commit, reconnect can replay this bounded, uncommitted
				// segment. Confirmed text remains in the engine, never replayed.
				try { for (const frame of segment) send(frame); }
				catch { fail("ElevenLabs audio connection failed"); return; }
				events.onReady();
				if (current() && finishing && ready) finish();
			} else if (message.message_type === "committed_transcript") {
				if (!committing || typeof message.text !== "string") { fail("ElevenLabs unexpected commit acknowledgment"); return; }
				clearDeadline();
				committing = false;
				segment = [];
				segmentBytes = 0;
				if (message.text) events.onFinal(message.text);
				ready = true;
				events.onReady(); // drains capture queued during the acknowledged commit
				if (current() && finishing && ready) finish();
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
			if (committing || finishing) { fail("ElevenLabs connection lost before final commit acknowledgment"); return; }
			if (reconnects++ >= 1) { fail("ElevenLabs connection lost"); return; }
			void mintFreshToken().then((freshToken) => { if (valid()) open(freshToken); }).catch((error: unknown) => {
				if (valid()) fail(error instanceof Error && isCredentialMessage(error.message) ? error.message : "ElevenLabs reconnect failed");
			});
		});
	}
	open(token);
	return {
		sendAudio(frame) {
			if (!current() || !ready || socket.readyState !== WebSocket.OPEN) return false;
			if (frame.byteLength > SEGMENT_BYTES) { fail("ElevenLabs audio frame exceeds segment limit"); return false; }
			if (segmentBytes + frame.byteLength > SEGMENT_BYTES) { commit(); return false; }
			try { send(frame); } catch { fail("ElevenLabs audio connection failed"); return false; }
			segment.push(frame);
			segmentBytes += frame.byteLength;
			if (segmentBytes === SEGMENT_BYTES) commit();
			return true;
		},
		finish,
		dispose() {
			disposed = true;
			clearDeadline();
			segment = [];
			try { socket.close(); } catch { /* Best-effort; generations already invalidate callbacks. */ }
		},
	};
}

export const elevenlabsDictationTransport = {
	mintToken: () => tokens.mint(),
	refreshToken: () => tokens.refresh(),
	connect,
};
