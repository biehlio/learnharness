import React, { act } from "react";
(globalThis as { React?: typeof React }).React = React;
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { MessageResponse, ToolContentResponse } from "../components/ai-elements/message.tsx";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { MarkdownDisplayOnlyContext, MarkdownTable } from "../components/md-blocks.tsx";

const savedGlobals = new Map(["window", "document", "navigator", "IS_REACT_ACT_ENVIRONMENT"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
const { window, document } = parseHTML("<html><body></body></html>");
Object.assign(globalThis, { window, document, IS_REACT_ACT_ENVIRONMENT: true });
after(() => {
	for (const [key, descriptor] of savedGlobals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else Reflect.deleteProperty(globalThis, key);
	}
});
const roots: { root: Root; host: HTMLElement }[] = [];
const writes: string[] = [];
Object.defineProperty(globalThis, "navigator", {
	configurable: true,
	value: { clipboard: { writeText: async (text: string) => { writes.push(text); } } },
});

async function mount(content: React.ReactNode) {
	const host = document.createElement("div") as unknown as HTMLElement;
	document.body.append(host);
	const root = createRoot(host);
	roots.push({ root, host });
	await act(async () => root.render(<InteractionLayersProvider>{content}</InteractionLayersProvider>));
	return host;
}

async function copyTable(host: HTMLElement) {
	const button = host.querySelector<HTMLButtonElement>('button[aria-label="Copy table"]');
	assert.ok(button, "the rendered table offers Copy table");
	const before = writes.length;
	await act(async () => button.click());
	assert.equal(writes.length, before + 1, "Copy table writes to the clipboard");
	return writes.at(-1)!;
}

async function copyMarkdown(source: string) {
	return copyTable(await mount(<MessageResponse mode="static">{source}</MessageResponse>));
}

// Synthetic semantic props enter through the existing table component; all
// assertions observe the rendered Copy table action, never the private serializer.
type TableNode = NonNullable<React.ComponentProps<typeof MarkdownTable>["node"]>;
const text = (value: string): TableNode["children"][number] => ({ type: "text", value });
const element = (tagName: string, children: TableNode["children"], properties: TableNode["properties"] = {}): TableNode => ({
	type: "element", tagName, properties, children,
});
const cellTable = (children: TableNode["children"]) => element("table", [
	element("thead", [element("tr", [element("th", [text("Value")])])]),
	element("tbody", [element("tr", [element("td", children)])]),
]);
const renderChildren = (node: TableNode): React.ReactNode => node.children.map((child, key) => {
	if (child.type === "text") return child.value;
	if (child.type !== "element") return null;
	return React.createElement(child.tagName, { key }, child.children.length ? renderChildren(child) : undefined);
});
async function copyNode(node: TableNode) {
	// Browsers insert tbody for sectionless rows; keep the fixture DOM valid
	// while still covering a semantic node supplied without that wrapper.
	const children = node.children.some(child => child.type === "element" && child.tagName === "tr")
		? <tbody>{renderChildren(node)}</tbody> : renderChildren(node);
	return copyTable(await mount(<MarkdownTable node={node}>{children}</MarkdownTable>));
}

function tableCells(host: HTMLElement) {
	return [...host.querySelectorAll("tbody td")];
}

afterEach(async () => {
	for (const { root, host } of roots.splice(0)) {
		await act(async () => root.unmount());
		host.remove();
	}
	writes.length = 0;
});

test("Copy table preserves inline formatting, links, math, cell pipes and alignment from the message pipeline", async () => {
	const source = [
		"| Expression | New objects | Shared with the original |",
		"| :--- | :---: | ---: |",
		"| `a.copy()`, `a[:]`, `list(a)` | the **outer list** | *every* ~~old~~ element |",
		"| $x^2$ | [Guide](https://example.invalid/guide) | a\\|b |",
	].join("\n");
	const copied = await copyMarkdown(source);
	assert.equal(copied, source);
	const reread = await mount(<MessageResponse mode="static">{copied}</MessageResponse>);
	assert.deepEqual([...reread.querySelectorAll("td code")].map(code => code.textContent), ["a.copy()", "a[:]", "list(a)"]);
	assert.equal(reread.querySelector("td strong")?.textContent, "outer list");
	assert.equal(reread.querySelector("td em")?.textContent, "every");
});

test("Copy table keeps nested link formatting, deletion, breaks and cell pipes", async () => {
	const node = cellTable([
		element("a", [element("strong", [text("Guide")])], { href: "https://example.invalid/guide" }),
		text(" "), element("a", [text("no href")]),
		text(" "), element("del", [text("old")]),
		element("br", []), element("span", [text("a|b\nnext")]),
	]);
	assert.equal(await copyNode(node), "| Value |\n| --- |\n| [**Guide**](https://example.invalid/guide) no href ~~old~~<br>a\\|b next |");
});

test("Copy table round-trips HTML-only KaTeX in headers and formatted cells", async () => {
	const source = [
		"| $x^2$ | Meaning |",
		"| --- | --- |",
		String.raw`| **$\frac{1}{2}$** and $x\|y$ | $$\text{\$5}$$, a\|b |`,
	].join("\n");
	const copied = await copyMarkdown(source);
	assert.equal(copied, source);
	const reread = await mount(<MessageResponse mode="static">{copied}</MessageResponse>);
	assert.equal(tableCells(reread).length, 2);
	assert.deepEqual([...reread.querySelectorAll("table .katex[data-tex]")].map(formula => formula.getAttribute("data-tex")), [
		"x^2", String.raw`\frac{1}{2}`, String.raw`x\|y`, String.raw`\text{\$5}`,
	]);
	assert.equal(reread.querySelector("td strong .katex")?.getAttribute("data-tex"), String.raw`\frac{1}{2}`);
});

test("Copy table uses safe code fences and padding for backticks, spaces, pipes and newlines", async () => {
	for (const [source, expected] of [
		["a|b", "`a\\|b`"],
		["`x`", "`` `x` ``"],
		["a``b", "```a``b```"],
		[" x ", "`  x  `"],
		["  ", "`  `"],
		["a\nb", "`a b`"],
	] as const) {
		const copied = await copyNode(cellTable([element("code", [text(source)])]));
		assert.equal(copied, `| Value |\n| --- |\n| ${expected} |`);
		const reread = await mount(<MessageResponse mode="static">{copied}</MessageResponse>);
		assert.deepEqual([...reread.querySelectorAll("td code")].map(code => code.textContent), [source.replace(/\n/g, " ")]);
	}
});

test("Copy table escapes plain punctuation, HTML and entity-like text without creating formatting", async () => {
	const source = "| A |\n| --- |\n| **a \\*b\\* c** and \\<span> x\\_y \\$5 snake_case \\&amp; Q&A \\[x](y) [y] \\~~z~~ a\\\\b |";
	const original = await mount(<MessageResponse mode="static">{source}</MessageResponse>);
	const copied = await copyTable(original);
	assert.ok(!copied.includes("\\]"), "no legacy display-math closing delimiter");
	const reread = await mount(<MessageResponse mode="static">{copied}</MessageResponse>);
	const before = tableCells(original)[0]!;
	const after = tableCells(reread)[0]!;
	assert.equal(before.textContent, "a *b* c and <span> x_y $5 snake_case &amp; Q&A [x](y) [y] ~~z~~ a\\b");
	assert.equal(after.textContent, before.textContent);
	assert.deepEqual([...after.querySelectorAll("strong")].map(mark => mark.textContent), ["a *b* c"]);
	for (const tag of ["em", "a", "del", "span", "code"]) assert.equal(after.querySelectorAll(tag).length, 0, `no ${tag} made out of literal text`);
	assert.equal(await copyTable(reread), copied, "copying the pasted copy is stable");
});

test("Copy table preserves link destinations, spaces, parentheses, titles, brackets and literal entities", async () => {
	const source = '| A |\n| --- |\n| [Guide](<https://example.invalid/a)b>) [Two](<https://example.invalid/a b>) [T](https://example.invalid/x "Ti\\"tle") [Array \\] index](https://example.invalid/a?x=&amp;amp; "A &amp;amp; B") |';
	const copied = await copyMarkdown(source);
	assert.equal(copied, '| A |\n| --- |\n| [Guide](<https://example.invalid/a)b>) [Two](https://example.invalid/a%20b) [T](https://example.invalid/x "Ti\\"tle") [Array &#93; index](https://example.invalid/a?x=\\&amp; "A \\&amp; B") |');
	assert.equal(await copyMarkdown(copied), copied, "the pasted link destinations and titles survive another copy");
});

test("Copy table keeps footnotes and image metadata, degrades inline HTML and malformed references, and drops empty marks", async () => {
	assert.equal(await copyMarkdown("| A |\n| --- |\n| note[^n1] <kbd>K</kbd> |\n\n[^n1]: The note."), "| A |\n| --- |\n| note[^n1] K |");
	assert.equal(await copyNode(cellTable([
		element("a", [text("1")], { href: "#user-content-fn-%", dataFootnoteRef: true }),
	])), "| Value |\n| --- |\n| 1 |");
	assert.equal(await copyNode(cellTable([
		element("img", [], { src: "https://example.invalid/a b.png", alt: "a *chart* ]", title: "T" }),
	])), '| Value |\n| --- |\n| ![a \\*chart\\* &#93;](<https://example.invalid/a b.png> "T") |');
	assert.equal(await copyNode(cellTable([element("img", [], { alt: "no source" })])), "| Value |\n| --- |\n| no source |");
	assert.equal(await copyNode(cellTable([
		text("a"), element("strong", []), element("em", []), element("del", []), text("b"),
	])), "| Value |\n| --- |\n| ab |");
});

test("Copy table reads legacy KaTeX annotations once and retains visual text when math source is missing", async () => {
	const katex = element("span", [
		element("span", [element("math", [element("semantics", [
			element("mi", [text("visual mathml")]),
			element("annotation", [text("x|y")], { encoding: "application/x-tex" }),
		])])], { className: ["katex-mathml"] }),
		element("span", [text("visual duplicate")], { className: ["katex-html"] }),
	], { className: ["katex"] });
	assert.equal(await copyNode(cellTable([
		katex, text(" "), element("span", [katex], { className: ["katex-display"] }),
	])), "| Value |\n| --- |\n| $x\\|y$ $x\\|y$ |");
	const visual = element("span", [text("2")], { className: ["katex-html"] });
	const mathml = element("span", [text("2")], { className: ["katex-mathml"] });
	assert.equal(await copyNode(cellTable([
		element("span", [mathml, visual], { className: ["katex"] }), text(" "),
		element("span", [visual], { className: ["katex"], dataTex: "" }),
	])), "| Value |\n| --- |\n| 2 2 |");
});

test("Copy table preserves alignment from header properties and header or body styles", async () => {
	const node = element("table", [
		element("thead", [element("tr", [
			element("th", [text("L")], { align: "left" }),
			element("th", [text("C")], { style: "color: red; text-align: center;" }),
			element("th", [text("R")]),
			element("th", [text("N")]),
		])]),
		element("tbody", [element("tr", [
			element("td", [text("1")]), element("td", [text("2")]),
			element("td", [text("3")], { style: "text-align: right" }), element("td", [text("4")]),
		])]),
	]);
	assert.equal(await copyNode(node), "| L | C | R | N |\n| :--- | :---: | ---: | --- |\n| 1 | 2 | 3 | 4 |");
});

test("Copy table handles empty semantic tables and rows without section wrappers", async () => {
	assert.equal(await copyNode(element("table", [])), "");
	assert.equal(await copyNode(element("table", [element("tr", [element("th", [text("A")])])])), "| A |\n| --- |");
});

test("display-only tables retain rich content without a Copy table action", async () => {
	const host = await mount(<MarkdownDisplayOnlyContext.Provider value={true}>
		<MessageResponse mode="static">{"| A |\n| --- |\n| **bold** and `code` |"}</MessageResponse>
	</MarkdownDisplayOnlyContext.Provider>);
	assert.equal(host.querySelector('button[aria-label="Copy table"]'), null);
	assert.equal(host.querySelector("td strong")?.textContent, "bold");
	assert.equal(host.querySelector("td code")?.textContent, "code");
});

test("tool-content tables copy the same inline Markdown as transcript tables", async () => {
	const source = "| Meaning |\n| --- |\n| **bold** `code` $x^2$ |";
	assert.equal(await copyTable(await mount(<ToolContentResponse mode="static">{source}</ToolContentResponse>)), source);
});

test("Copy table retains the DOM extractor fallback when no semantic node is supplied", async () => {
	const host = await mount(<MarkdownTable>
		<thead><tr><th>A</th><th>B</th></tr></thead>
		<tbody><tr><td>one</td><td>a|b</td></tr></tbody>
	</MarkdownTable>);
	assert.equal(await copyTable(host), "| A | B |\n| --- | --- |\n| one | a\\|b |");
});
