/**
 * Provider-aware BYOK mint: the renderer never holds real provider keys.
 *
 * The key lives server-side only (auth.json → process.env in the desktop
 * app; .env.local in dev — same seam as OPENROUTER_API_KEY). A dictation
 * run starts here: mint a short-lived access token (TTL 300s — a run can
 * outlast the 30s default), the renderer opens its WebSocket to Deepgram
 * with it, and audio flows renderer → Deepgram directly, never through
 * this server. The token is only checked at the WebSocket handshake, so
 * long dictation sessions survive the TTL fine (Deepgram docs).
 *
 * NOTE: the key needs ≥ Member permission in the Deepgram console to call
 * /auth/grant (their docs, token-based auth FAQ) — plain read/transcribe
 * keys return FORBIDDEN here.
 */
import { isDictationProvider } from "@/src/core";
import { keyValue } from "@/src/server";

/** Map an upstream Deepgram /auth/grant non-OK response to an actionable client message. */
function formatTokenGrantError(status: number, detail: string): string {
	if (status === 403) {
		return "Deepgram rejected token minting (403 Forbidden): check that your API key has the Member role (or higher) in the Deepgram console, as required to mint temporary dictation tokens.";
	}
	if (status === 401) {
		return "Deepgram rejected authentication (401): check your Deepgram API key in Settings → Providers → Dictation and replace it if invalid or revoked.";
	}
	return `Deepgram token grant failed (${status}): ${detail.slice(0, 200)}`;
}

export async function GET(request?: Request) {
	const provider = request ? new URL(request.url).searchParams.get("provider") ?? "deepgram" : "deepgram";
	if (!isDictationProvider(provider)) return Response.json({ message: "Unsupported dictation provider" }, { status: 400 });
	if (provider === "elevenlabs") return mintElevenLabsToken();
	const key = keyValue("DEEPGRAM_API_KEY");
	if (!key) {
		return Response.json(
			{ message: "No DEEPGRAM_API_KEY — add it to auth.json (desktop) or .env.local (dev)." },
			{ status: 503 },
		);
	}

	try {
		const res = await fetch("https://api.deepgram.com/v1/auth/grant", {
			method: "POST",
			headers: { Authorization: `Token ${key}`, "Content-Type": "application/json" },
			body: JSON.stringify({ ttl_seconds: 300 }),
		});
		if (!res.ok) {
			const detail = await res.text();
			return Response.json(
				{ message: formatTokenGrantError(res.status, detail) },
				{ status: 502 },
			);
		}
		const data = (await res.json()) as { access_token?: string };
		if (!data.access_token) {
			return Response.json({ message: "Deepgram grant returned no token" }, { status: 502 });
		}
		return Response.json({ token: data.access_token }, { headers: { "Cache-Control": "no-store" } });
	} catch {
		return Response.json({ message: "Deepgram unreachable" }, { status: 502 });
	}
}

/** Single-use tokens expire after 15 minutes and are consumed on connection.
 * https://elevenlabs.io/docs/api-reference/tokens/create
 */
async function mintElevenLabsToken() {
	const key = keyValue("ELEVENLABS_API_KEY");
	if (!key) return Response.json({ message: "No ELEVENLABS_API_KEY — add it in Settings → Providers → Dictation." }, { status: 503 });
	try {
		const response = await fetch("https://api.elevenlabs.io/v1/single-use-token/realtime_scribe", {
			method: "POST", headers: { "xi-api-key": key },
		});
		if (!response.ok) {
			const message = response.status === 401 || response.status === 403
				? `ElevenLabs rejected authentication (${response.status}): check your ElevenLabs API key in Settings → Providers → Dictation and replace it if invalid or revoked.`
				: `ElevenLabs token grant failed (${response.status})`;
			return Response.json({ message }, { status: 502 });
		}
		const data = await response.json() as { token?: unknown };
		if (typeof data.token !== "string" || !data.token) return Response.json({ message: "ElevenLabs grant returned no token" }, { status: 502 });
		return Response.json({ token: data.token }, { headers: { "Cache-Control": "no-store" } });
	} catch {
		return Response.json({ message: "ElevenLabs unreachable" }, { status: 502 });
	}
}
