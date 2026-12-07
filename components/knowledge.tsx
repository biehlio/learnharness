"use client";

import { useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { GraphView } from "@/components/graph-view";
import { MinimalHome } from "@/components/minimal-home";
import { SidebarToggle } from "@/components/sidebar";
import { SurfaceRegion, usePageSurfaceBoundary, useSurfaceChromeStyle } from "./plugin-surfaces";

/** Browsing only: session-start state and controls belong to the starting surfaces. */
export function Knowledge({ rendering }: { rendering: boolean }) {
	const pathname = usePathname();
	const bodyRef = useRef<HTMLDivElement>(null);
	const surfaceTarget = usePageSurfaceBoundary({ active: pathname === "/knowledge", viewKey: "/knowledge", bodyRef });
	const chromeStyle = useSurfaceChromeStyle(surfaceTarget);
	const [folderFilterSlot, setFolderFilterSlot] = useState<HTMLElement | null>(null);
	return (
		<div className="relative h-[var(--lh-app-height,100dvh)]">
			{/* Keep the drag mask first: later controls subtract their no-drag regions. */}
			<div className="lh-drag absolute inset-x-0 top-0 h-13" aria-hidden="true" />
			<div ref={bodyRef} className="absolute inset-0">
				<main className="absolute inset-0">
					{rendering ? <GraphView browsingOnly folderFilterSlot={folderFilterSlot} /> : <MinimalHome browsingOnly />}
				</main>
				<SurfaceRegion target={surfaceTarget} />
			</div>
			{/* Match graph chrome's base rank so its full-width mobile row cannot block the toggle. */}
			<header style={chromeStyle} className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center gap-2 px-3 py-2">
				<div className="pointer-events-auto contents"><SidebarToggle /></div>
				<div ref={setFolderFilterSlot} data-testid="graph-folder-filter-slot" className="pointer-events-auto empty:hidden" />
			</header>
		</div>
	);
}
