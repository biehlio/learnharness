"use client";

import { usePathname } from "next/navigation";
import { ModelControl } from "../model-picker";
import { SettingsGroup } from "./controls";

/** The same session writer as desktop's footer; never the Strong default. */
export function CurrentSessionSettings() {
	const pathname = usePathname();
	const id = pathname?.match(/^\/chat\/([^/]+)$/)?.[1];
	if (!id || id === "new") return null;
	return <SettingsGroup label="Current session" testid="current-session-settings">
		<div className="min-w-0 [&>[data-testid=model-control]]:flex-wrap [&_button]:min-h-11 [&_button]:min-w-0 [&_button]:max-w-full [&_button>span:first-child]:min-w-0 [&_button>span:first-child]:truncate">
			<ModelControl key={id} chatId={id} />
		</div>
	</SettingsGroup>;
}
