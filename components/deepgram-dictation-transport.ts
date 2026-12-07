import { deepgramListenUrl, type DictationLanguage } from "@/src/core";
import type { DictationTransport, DictationTransportEvents } from "@/components/dictation-transport";

/** Recognized by the idle control to open the Deepgram credential row. */
export const DICTATION_KEYLESS = "Dictation needs a Deepgram key";

/** Mint a fresh short-lived token (the route holds the real key
 *  server-side). Module-level: the start path's warm cache and the
 *  reconnect path both bottom out here. The keyless 503 (no
 *  DEEPGRAM_API_KEY) is the route's ONLY 503 — the raw message is
 *  dev-speak, so the error becomes the short client-authored line
 *  (zero-keys wave, owner 2026-09-25). */
async function mintFreshToken(): Promise<string> {
	const res = await fetch("/api/stt/token");
	const data = (await res.json()) as { token?: string; message?: string };
	if (!res.ok || !data.token) {
		if (res.status === 503) throw new Error(DICTATION_KEYLESS);
		throw new Error(data.message ?? `token route ${res.status}`);
	}
	return data.token;
}

/** Warm-token cache (mitigation D, owner 2026-09-27): the click path takes
 *  the cached promise instead of a remote mint. TTL keeps a cached token
 *  from going stale (self-heal anyway: a rejected handshake rides the
 *  reconnect-once path with a FRESH mint); a failed mint resets the cache
 *  so the next call re-mints — the honest error path stays honest.
 *  refresh() re-mints in the background (page mount, run end); its
 *  failures are silently tolerated (a keyless pre-mint just doesn't warm). */
export const WARM_TOKEN_TTL_MS = 3 * 60_000;

export type WarmMinter = { mint: () => Promise<string>; refresh: () => void };

export function createWarmMinter(
	mint: () => Promise<string>,
	now: () => number = Date.now,
	ttlMs: number = WARM_TOKEN_TTL_MS,
): WarmMinter {
	let warm: { p: Promise<string>; at: number } | null = null;
	const m: WarmMinter = {
		mint: () => {
			if (!warm || now() - warm.at > ttlMs) {
				const p = mint().catch((e: unknown) => {
					warm = null; // failed mint: next call re-mints
					throw e;
				});
				warm = { p, at: now() };
			}
			return warm.p;
		},
		refresh: () => {
			warm = null;
			m.mint().catch(() => {}); // background best-effort
		},
	};
	return m;
}

const warmTokens = createWarmMinter(mintFreshToken);

/** Deepgram owns authentication, wire protocol, reconnect-once, and stream-close finalization.
 * The caller owns capture, pending audio, transcript buffering, and recording generations. */
function connect(
	language: DictationLanguage,
	token: string,
	events: DictationTransportEvents,
): DictationTransport {
	let ws: WebSocket;
	let reconnects = 0;
	let safety: ReturnType<typeof setTimeout> | null = null;

	function openSocket(token: string) {
		// Minted JWTs require "bearer"; "token" is only for raw API keys.
		ws = new WebSocket(deepgramListenUrl(language), ["bearer", token]);
		ws.addEventListener("open", () => {
			if (!events.isCurrent()) return;
			// Deepgram accepts queued audio faster than realtime; no KeepAlive
			// is needed because the capture worklet also streams silence.
			events.onReady();
		});
		ws.addEventListener("message", (ev) => {
			if (!events.isCurrent()) return;
			let msg: { type?: string; is_final?: boolean; channel?: { alternatives?: { transcript?: string }[] } };
			try {
				msg = JSON.parse(ev.data as string);
			} catch {
				return;
			}
			if (msg.type === "Results") {
				const text = msg.channel?.alternatives?.[0]?.transcript;
				if (msg.is_final && text) events.onFinal(text);
			}
		});
		ws.addEventListener("close", (ev) => {
			if (!events.isCurrent()) return;
			if (ev.code === 1000) {
				// CloseStream flushes the last finals before the normal close.
				events.onComplete();
				return;
			}
			if (reconnects < 1) {
				reconnects++;
				mintFreshToken() // never reuse a possibly stale warm token
					.then((freshToken) => {
						if (events.isCurrent()) openSocket(freshToken);
					})
					.catch(() => {
						if (events.isCurrent()) {
							events.onError("Deepgram reconnect failed");
							events.onComplete();
						}
					});
			} else {
				events.onError(`Deepgram connection lost (${ev.code})`);
				events.onComplete();
			}
		});
	}

	openSocket(token);
	return {
		sendAudio: (frame) => {
			if (ws.readyState !== WebSocket.OPEN) return false;
			ws.send(frame);
			return true;
		},
		finish: () => {
			if (ws.readyState !== WebSocket.OPEN) {
				events.onComplete();
				return;
			}
			try {
				ws.send(JSON.stringify({ type: "CloseStream" }));
			} catch {
				events.onComplete();
				return;
			}
			// Preserve the owner's three-second backstop if Deepgram never closes.
			safety = setTimeout(() => {
				if (events.isCurrent()) events.onComplete();
			}, 3000);
		},
		dispose: () => {
			if (safety) { clearTimeout(safety); safety = null; }
			if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
				try {
					ws.close();
				} catch {
					// Best-effort teardown, as before: shared generation guards
					// already prevent this connection from affecting later runs.
				}
			}
		},
	};
}

export const deepgramDictationTransport = {
	mintToken: () => warmTokens.mint(),
	refreshToken: () => warmTokens.refresh(),
	connect,
};
