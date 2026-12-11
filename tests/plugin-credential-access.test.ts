/**
 * Agent file tools must not open plugin secrets: credentials.json (and its
 * atomic-write temp) inside core-plugin-data/<id> or plugins/<id>/data.
 * Redirect data, auth and home BEFORE the first config import so no real
 * plugin data, credentials or personal profile is touched.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lh-plugin-credentials-")));
const DATA = path.join(ROOT, "data");
const HOME = path.join(ROOT, "home");
const previous = Object.fromEntries(["HOME", "USERPROFILE", "LH_AUTH_FILE", "LH_DATA_DIR"].map((key) => [key, process.env[key]]));
fs.mkdirSync(HOME);
fs.writeFileSync(path.join(ROOT, "auth.json"), "{}");
Object.assign(process.env, { HOME, USERPROFILE: HOME, LH_AUTH_FILE: path.join(ROOT, "auth.json"), LH_DATA_DIR: DATA });

// Import AFTER the env redirect.
const { isSensitivePath, resolveSourcePath, walkFiles } = await import("../src/agent/tools/fs-shared.ts");

after(() => {
	for (const [key, value] of Object.entries(previous)) {
		if (value === undefined) delete process.env[key]; else process.env[key] = value;
	}
	fs.rmSync(ROOT, { recursive: true, force: true });
});

const TEMP = ".credentials.json-0b5c1e8a-3f2d-4c6b-9a1e-7d4f2b8c6e10.tmp";
const core = path.join(DATA, "core-plugin-data", "listening");
const community = path.join(DATA, "plugins", "some-plugin", "data");

describe("plugin credential files", () => {
	it("denies credentials.json and its temp in core and community plugin data folders", () => {
		for (const file of [path.join(core, "credentials.json"), path.join(core, TEMP), path.join(community, "credentials.json"), path.join(community, TEMP)]) {
			assert.equal(isSensitivePath(file), true, file);
		}
	});

	it("keeps other plugin data and look-alike paths readable", () => {
		for (const file of [
			path.join(core, "settings.json"),
			path.join(core, "cache", "credentials.json"),
			path.join(DATA, "core-plugin-data", "credentials.json"),
			path.join(DATA, "plugins", "some-plugin", "credentials.json"),
			path.join(DATA, "notes", "credentials.json"),
		]) {
			assert.equal(isSensitivePath(file), false, file);
		}
	});

	it("refuses protected files and visits every ordinary file in both plugin roots", async () => {
		const allowed: string[] = [];
		const policy = { restricted: true, folders: [DATA], unavailable: [] };
		for (const directory of [core, community]) {
			fs.mkdirSync(directory, { recursive: true });
			for (const name of ["credentials.json", TEMP]) {
				const file = path.join(directory, name);
				fs.writeFileSync(file, "{}"); // inert placeholder, not a credential
				assert.throws(() => resolveSourcePath(file), /Access denied: .*protected location/);
				assert.throws(() => resolveSourcePath(file, policy), /Access denied: .*protected location/);
			}
			for (const name of ["settings.json", "notes.txt"]) {
				const file = path.join(directory, name);
				fs.writeFileSync(file, "{}");
				assert.equal(resolveSourcePath(file), file);
				assert.equal(resolveSourcePath(file, policy), file);
				allowed.push(file);
			}
		}
		const visited: string[] = [];
		const result = await walkFiles(DATA, (file) => { visited.push(file); return false; }, undefined, { policy });
		assert.deepEqual(result, { timedOut: false, aborted: false });
		assert.deepEqual(visited.sort(), allowed.sort());
	});
});
