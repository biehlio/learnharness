import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const data = fs.mkdtempSync(path.join(tmpdir(), "lh-chat-list-isolation-"));
process.env.LH_DATA_DIR = data;
const { chatStore } = await import("../src/store/chats.ts");
test.after(() => fs.rmSync(data, { recursive: true, force: true }));

const healthy = chatStore.createChat("Healthy session");
const older = { ...healthy, id: "chat_older", title: "Older session", updatedAt: "2000-01-01T00:00:00.000Z" };
const damaged = { ...healthy, id: "chat_damaged", title: "Damaged session" };
const damagedFile = path.join(data, "chats", `${damaged.id}.json`);
fs.writeFileSync(path.join(data, "chats", `${older.id}.json`), JSON.stringify(older));

function saveDamaged(value: unknown): string {
	const bytes = `${JSON.stringify(value)}\n`;
	fs.writeFileSync(damagedFile, bytes);
	return bytes;
}

for (const value of [null, [], 17, "x", false]) {
	test(`skips non-object JSON without hiding healthy sessions: ${JSON.stringify(value)}`, (t) => {
		t.mock.method(console, "error", () => {});
		const bytes = saveDamaged(value);
		assert.deepEqual(chatStore.listChats().map(chat => chat.id), [healthy.id, older.id]);
		assert.equal(chatStore.getChat(damaged.id), null);
		assert.equal(fs.readFileSync(damagedFile, "utf8"), bytes);
	});
}

test("a non-string updatedAt cannot blank or reorder the healthy sessions", (t) => {
	t.mock.method(console, "error", () => {});
	const bytes = saveDamaged({ ...damaged, updatedAt: 17 });
	assert.deepEqual(chatStore.listChats().map(chat => chat.id), [healthy.id, older.id]);
	assert.equal(fs.readFileSync(damagedFile, "utf8"), bytes);
});
