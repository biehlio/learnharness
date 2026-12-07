import { Knowledge } from "@/components/knowledge";
import { readSettingsRecord } from "@/src/server";
import { resolveSettings } from "@/src/core";

// Re-read the rendering preference on each visit, just like the current home.
export const dynamic = "force-dynamic";

export default function KnowledgePage() {
	const rendering = resolveSettings(readSettingsRecord() ?? null).graph.rendering;
	return <Knowledge rendering={rendering} />;
}
