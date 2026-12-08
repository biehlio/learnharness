import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { it } from "node:test";
import { getRenderedHome } from "../scripts/smoke-server.mjs";

const home = '<!doctype html><button data-testid="new-session">New session</button>';

async function fixture(handler: (request: IncomingMessage, response: ServerResponse, count: number) => void) {
	let requests = 0;
	const server = createServer((request, response) => handler(request, response, ++requests));
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const address = server.address();
	assert(address && typeof address !== "string");
	return {
		server,
		url: `http://127.0.0.1:${address.port}`,
		requests: () => requests,
		close: async () => {
			server.closeAllConnections();
			await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
		},
	};
}

it("smoke-server cold home accepts a complete healthy first response", async () => {
	const f = await fixture((_request, response) => response.end(home));
	try {
		await getRenderedHome(f.url);
		assert.equal(f.requests(), 1);
	} finally { await f.close(); }
});

for (const failure of ["reset", "incomplete", "timeout"] as const) {
	it(`smoke-server fails an accepted cold ${failure} without retrying a warmed server`, async () => {
		const f = await fixture((request, response, count) => {
			if (count > 1) { response.end(home); return; }
			if (failure === "reset") request.socket.destroy();
			if (failure === "incomplete") {
				response.writeHead(200, { "Content-Length": Buffer.byteLength(home) + 100 });
				response.write(home);
				setImmediate(() => response.destroy());
			}
			// The timeout case deliberately accepts the connection but sends nothing.
		});
		try {
			await assert.rejects(getRenderedHome(f.url), failure === "timeout" ? /timed out/ : /reset|hang up|aborted|incomplete/i);
			assert.equal(f.requests(), 1, "A healthy second response must not mask the accepted cold failure");
		} finally { await f.close(); }
	});
}

it("smoke-server retries connection refusal before the server starts listening", async () => {
	const f = await fixture((_request, response) => response.end(home));
	const address = f.server.address();
	assert(address && typeof address !== "string");
	await new Promise<void>(resolve => f.server.close(() => resolve()));
	const boot = getRenderedHome(f.url);
	const start = setTimeout(() => f.server.listen(address.port, "127.0.0.1"), 50);
	try {
		await boot;
		assert.equal(f.requests(), 1, "Only the eventual healthy connection reaches HTTP");
	} finally {
		clearTimeout(start);
		await f.close();
	}
});
