/* Network-only: do not store any server responses or intercept app writes. */
const navigationTimeoutMs = 8000;
const unavailablePage = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>LearnHarness — Cannot reach server</title>
<main>
<h1>Cannot reach LearnHarness</h1>
<p>Check your connection to your private network and try again.</p>
<p><a href="">Retry</a></p>
</main>
</html>`;

self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
	const { request } = event;
	if (request.method !== "GET" || request.mode !== "navigate") return;
	const url = new URL(request.url);
	if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
	event.respondWith((async () => {
		const deadline = new AbortController();
		const timer = setTimeout(() => deadline.abort(), navigationTimeoutMs);
		try {
			const response = await fetch(request, {
				cache: "no-store",
				signal: AbortSignal.any?.([request.signal, deadline.signal]) ?? deadline.signal,
			});
			if (![502, 503, 504].includes(response.status)) return response;
		} catch {
			// An unreachable host, a stalled navigation, and an unavailable proxy recover the same way.
		} finally {
			// Once headers arrive, don't abort a healthy streamed page body.
			clearTimeout(timer);
		}
		return new Response(unavailablePage, {
			status: 503,
			headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
		});
	})());
});
