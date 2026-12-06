import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("the home-screen app launches LearnHarness from the same server with installable icons", () => {
	const manifest = JSON.parse(readFileSync(new URL("../app/manifest.webmanifest", import.meta.url), "utf8"));
	assert.equal(manifest.name, "LearnHarness");
	assert.equal(manifest.start_url, "/");
	assert.equal(manifest.scope, "/");
	assert.equal(manifest.display, "standalone");
	for (const size of [192, 512]) {
		const icon = manifest.icons.find((entry: { sizes: string }) => entry.sizes === `${size}x${size}`);
		assert.equal(icon?.type, "image/png");
		const png = readFileSync(new URL(`../public${icon.src}`, import.meta.url));
		assert.equal(png.toString("ascii", 12, 16), "IHDR");
		assert.equal(png.readUInt32BE(16), size);
		assert.equal(png.readUInt32BE(20), size);
	}
});
