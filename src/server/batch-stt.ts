import { DICTATION_MAX_PCM_BYTES, DICTATION_SAMPLE_RATE, isGroqDictationModel, isElevenLabsDictationLanguage } from "../core/dictation.ts";
import { resolveDictationRouting, type DictationRunConfig } from "../core/dictation-routing.ts";
import { readDictationRouting } from "../store/settings.ts";
import { apiRequestRefusal } from "./desktop-access.ts";
import { keyValue } from "./keys.ts";
import { normalizeBaseUrl } from "../core/settings.ts";
import { customSttKey } from "./custom-stt-key.ts";
import { transcribeParakeet } from "./local-stt/http.ts";
type Config = DictationRunConfig;
interface BatchTranscriptionDeps {
 fetchFn?: typeof fetch;
 transcribeLocal?: (pcm: Uint8Array, signal: AbortSignal) => Promise<string>;
}
const HEADER_LIMIT = 8192;
const RESPONSE_LIMIT = 1024 * 1024;
const OPENAI_ERROR_LIMIT = 16 * 1024;
const response = (body: Record<string, unknown>, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const failure = (message: string, status = 400) => response({ message }, status);
const stale = () => failure("Dictation settings changed during recording. Record again with the current settings.", 409);

function recordingConfig(request: Request): Config | undefined {
	const header = request.headers.get("x-dictation-config");
	if (!header || header.length > HEADER_LIMIT) return;
	try {
		const raw = JSON.parse(decodeURIComponent(header)) as Record<string, unknown>;
		const parsed = resolveDictationRouting({ engine: raw.engine, language: "en", [`${raw.engine}Language`]: raw.language });
		if (!["openai", "groq", "custom", "parakeet"].includes(String(raw.engine)) || !parsed.configuration || parsed.configuration.language !== raw.language) return;
		if (!isGroqDictationModel(raw.groqModel) || !isElevenLabsDictationLanguage(raw.elevenlabsLanguage)) return;
		if (typeof raw.customBaseUrl !== "string" || raw.customBaseUrl.length > 2048 || typeof raw.customModel !== "string" || raw.customModel.length > 2048) return;
		return {
			engine: parsed.configuration.engine, language: parsed.configuration.language,
			elevenlabsLanguage: raw.elevenlabsLanguage, groqModel: raw.groqModel,
			customBaseUrl: raw.customBaseUrl, customModel: raw.customModel,
		};
	} catch { return; }
}

function stillCurrent(config: Config): boolean {
	const current = readDictationRouting(Boolean(keyValue("DEEPGRAM_API_KEY")?.trim())).configuration;
	return current?.engine === config.engine && current.language === config.language
		&& (config.engine !== "groq" || current.groqModel === config.groqModel)
		&& (config.engine !== "custom" || (current.customBaseUrl === config.customBaseUrl && current.customModel === config.customModel));
}

class BodyLimitError extends Error { }

/** Count stream bytes, not just the optional announced size. Cancellation
 * wakes even a pending reader; never wait on cancellation of a remote stream. */
async function readBytes(message: Request | Response, limit: number, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
	signal.throwIfAborted();
	if (Number(message.headers.get("content-length")) > limit) {
		void message.body?.cancel().catch(() => undefined);
		throw new BodyLimitError();
	}
	if (!message.body) return new Uint8Array();
	const reader = message.body.getReader();
	const cancel = () => { void reader.cancel().catch(() => undefined); };
	signal.addEventListener("abort", cancel, { once: true });
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			signal.throwIfAborted();
			if (done) break;
			total += value.byteLength;
			if (total > limit) throw new BodyLimitError();
			chunks.push(value);
		}
	} finally {
		signal.removeEventListener("abort", cancel);
		cancel();
		reader.releaseLock();
	}
	const bytes = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
	return bytes;
}

/** OpenAI documents distinct quota, spend, and rate-limit failures under
 * HTTP 429. Classify only known structured codes/types; never display the
 * upstream text or headers, which may contain account details. Missing,
 * malformed, oversized or slow error bodies retain a helpful fallback. */
async function openAITranscriptionError(upstream: Response, signal: AbortSignal): Promise<string> {
	const status = upstream.status;
	if (status === 401) {
		void upstream.body?.cancel().catch(() => undefined);
		return "OpenAI rejected authentication (401): check your OpenAI API key in Settings → Providers → Dictation.";
	}
	let code: unknown;
	let type: unknown;
	try {
		const errorSignal = AbortSignal.any([signal, AbortSignal.timeout(3000)]);
		const result = JSON.parse(new TextDecoder().decode(await readBytes(upstream, OPENAI_ERROR_LIMIT, errorSignal))) as { error?: { code?: unknown; type?: unknown; }; } | null;
		code = result?.error?.code;
		type = result?.error?.type;
	} catch {
		// Preserve cancellation of the dictation itself; diagnostic parsing
		// failures alone do not replace the upstream HTTP failure.
		signal.throwIfAborted();
	}
	if (code === "model_not_found") return `OpenAI transcription model is unavailable (${status}). Check that your API project has access to gpt-transcribe; the free API tier is not supported.`;
	if (status !== 429) return `OpenAI transcription failed (${status}).`;
	switch (code) {
		case "credit_balance_exhausted": return "OpenAI API credits exhausted (429). Add credits to your API billing account before recording again.";
		case "organization_spend_limit_exceeded": return "OpenAI organization API spend limit reached (429). Check your organization’s API spend limits.";
		case "project_spend_limit_exceeded": return "OpenAI project API spend limit reached (429). Check your project’s API spend limits.";
		case "api_key_spend_limit_exceeded": return "OpenAI API key spend limit reached (429). Check the key’s API spend limit.";
		case "organization_usage_limit_exceeded": return "OpenAI organization API usage limit reached (429). Check your organization’s approved API usage limit.";
	}
	const quota = "OpenAI API quota exhausted (429). Check API credits, billing and spend limits for the API project; ChatGPT subscription access alone does not guarantee API quota.";
	const rate = "OpenAI API rate limit reached (429). Wait before recording again and check your gpt-transcribe rate limits; the free API tier is not supported.";
	if (code === "insufficient_quota") return quota;
	if (code === "rate_limit_exceeded" || code === "slow_down") return rate;
	if (type === "insufficient_quota") return quota;
	if (type === "rate_limit_error" || type === "rate_limit_exceeded") return rate;
	return "OpenAI rejected transcription (429). Check API credits, billing, rate limits and project access to gpt-transcribe; the free API tier is not supported.";
}

/** The only media format admitted is the capture worklet's signed 16-bit
 * little-endian mono PCM. The WAV header is generated here, never trusted
 * from the client. No audio is written to disk. */
function wav(pcm: Uint8Array<ArrayBuffer>): Blob {
	const header = new ArrayBuffer(44);
	const view = new DataView(header);
	const ascii = (offset: number, text: string) => {
		for (let i = 0;i < text.length;i++) view.setUint8(offset + i, text.charCodeAt(i));
	};
	ascii(0, "RIFF"); view.setUint32(4, 36 + pcm.byteLength, true); ascii(8, "WAVE");
	ascii(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
	view.setUint16(22, 1, true); view.setUint32(24, DICTATION_SAMPLE_RATE, true);
	view.setUint32(28, DICTATION_SAMPLE_RATE * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
	ascii(36, "data"); view.setUint32(40, pcm.byteLength, true);
	return new Blob([header, pcm], { type: "audio/wav" });
}

/** POST handler shared by the dynamic batch routes. Dependency injection is
 * limited to the transport and on-device inference for offline tests. */
export async function batchTranscriptionPost(request: Request, engine: string, deps: BatchTranscriptionDeps = {}): Promise<Response> {
	const refusal = apiRequestRefusal(request);
	if (refusal) return failure(refusal, 403);
	if (!["openai", "groq", "custom", "parakeet"].includes(engine)) return failure("Unknown batch dictation engine.", 404);
	if (request.headers.get("content-type") !== "application/octet-stream") return failure("Expected PCM audio.", 415);
	const config = recordingConfig(request);
	if (!config || config.engine !== engine) return failure("Invalid recording settings.");
	if (!stillCurrent(config)) return stale();


	let pcm: Uint8Array<ArrayBuffer>;
	try {
		pcm = await readBytes(request, DICTATION_MAX_PCM_BYTES, request.signal);
	} catch (error) {
		if (request.signal.aborted) return failure("Dictation cancelled.", 499);
		return error instanceof BodyLimitError ? failure("Recording exceeds the ten-minute limit.", 413) : failure("Could not read dictation audio.");
	}
	const announced = request.headers.get("content-length");
	if (!pcm.byteLength || pcm.byteLength % 2 !== 0 || (announced !== null && Number(announced) !== pcm.byteLength)) return failure("Invalid PCM audio.");
	// Upload yields. Reconfirm the snapshot immediately before choosing
	// routing/credentials; never process a clip under newly saved settings.
	if (!stillCurrent(config)) return stale();
	const signal = AbortSignal.any([request.signal, AbortSignal.timeout(300_000)]);
	try {
		signal.throwIfAborted();
		if (engine === "parakeet") {
			const text = await (deps.transcribeLocal ?? transcribeParakeet)(pcm, signal);
			signal.throwIfAborted();
			if (typeof text !== "string" || text.length > RESPONSE_LIMIT) return failure("Host returned an invalid transcription.", 502);
			return response({ text });
		}
		if (engine === "custom" && (!config.customBaseUrl || normalizeBaseUrl(config.customBaseUrl) !== config.customBaseUrl || !config.customModel.trim())) return failure("Configure a transcription server URL and model in Settings.", 503);
		const key = engine === "custom" ? customSttKey(config.customBaseUrl) : keyValue(engine === "groq" ? "GROQ_API_KEY" : "OPENAI_API_KEY");
		const label = engine === "custom" ? "Transcription server" : engine === "groq" ? "Groq" : "OpenAI";
		if (engine !== "custom" && !key?.trim()) return failure(`${label} dictation needs an API key in Settings.`, 503);
		const endpoint = engine === "custom" ? `${config.customBaseUrl}/audio/transcriptions` : engine === "groq" ? "https://api.groq.com/openai/v1/audio/transcriptions" : "https://api.openai.com/v1/audio/transcriptions";
		const form = new FormData();
		form.append("file", wav(pcm), "dictation.wav");
		form.append("model", engine === "custom" ? config.customModel : engine === "groq" ? config.groqModel : "gpt-transcribe");
		form.append("response_format", "json");
		const languageHint = config.language === "multi" ? undefined : config.language;
		if (languageHint) form.append("language", languageHint);
		const upstream = await (deps.fetchFn ?? fetch)(endpoint, {
			method: "POST", redirect: "error", cache: "no-store", signal,
			headers: key ? { Authorization: `Bearer ${key.trim()}` } : undefined,
			body: form,
		});
		if (!upstream.ok) {
			if (engine === "openai" && [401, 403, 404, 429].includes(upstream.status)) {
				return failure(await openAITranscriptionError(upstream, signal), 502);
			}
			void upstream.body?.cancel().catch(() => undefined);
			return failure(`${label} transcription failed (${upstream.status}).`, 502);
		}
		const result = JSON.parse(new TextDecoder().decode(await readBytes(upstream, RESPONSE_LIMIT, signal))) as { text?: unknown; } | null;
		if (!result || typeof result.text !== "string") return failure(`${label} returned an invalid transcription.`, 502);
		return response({ text: result.text });
	} catch {
		if (request.signal.aborted) return failure("Dictation cancelled.", 499);
		if (signal.aborted) return failure("Transcription timed out.", 504);
		return failure(engine === "parakeet" ? "Parakeet transcription could not be completed. Check the speech model in Settings and try again. No cloud service was used." : "Transcription could not be completed. Check your dictation provider settings and try again.", 502);
	}
}
