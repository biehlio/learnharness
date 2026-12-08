"use client";

import { useEffect, useRef, useState } from "react";
import type { LocalSttStatus } from "@/src/core";
import { useDictationActive } from "@/components/dictation-state";
import { SettingsRow } from "./controls";

const actionClass = "shrink-0 rounded-sm border border-border px-2 py-1 text-xs hover:border-muted-foreground disabled:opacity-40";
function mb(bytes: number) { return `${Math.round(bytes / 1_000_000)} MB`; }

export function ParakeetDictationSettings() {
	const active = useDictationActive();
	const [status, setStatus] = useState<LocalSttStatus | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	// Serialized polls and mutations: a delayed GET cannot overwrite an action.
	const generation = useRef(0);
	const mutating = useRef(false);
	const mounted = useRef(false);
	useEffect(() => {
		mounted.current = true;
		let cancelled = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const poll = async () => {
			if (mutating.current) { timer = setTimeout(poll, 1000); return; }
			const gen = generation.current;
			try {
				const response = await fetch("/api/stt/local");
				if (!response.ok) throw new Error("Could not check speech model");
				const next = await response.json() as LocalSttStatus;
				if (!cancelled && gen === generation.current) { setStatus(next); setError(null); }
			} catch {
				if (!cancelled && gen === generation.current) setError("Could not check speech model");
			} finally { if (!cancelled) timer = setTimeout(poll, 1000); }
		};
		void poll();
		return () => { mounted.current = false; cancelled = true; clearTimeout(timer); };
	}, []);
	async function action(method: "POST" | "DELETE") {
		if (mutating.current) return;
		mutating.current = true;
		const gen = ++generation.current;
		setBusy(true); setError(null);
		try {
			const response = await fetch("/api/stt/local/model", { method });
			if (!response.ok) throw new Error("Could not change speech model");
			const next = await response.json() as LocalSttStatus;
			if (mounted.current && gen === generation.current) setStatus(next);
		} catch (error) {
			if (mounted.current) setError(error instanceof Error ? error.message : "Could not change speech model");
		} finally {
			mutating.current = false;
			if (mounted.current) setBusy(false);
		}
	}
	const model = status?.model;
	return <>
		<SettingsRow label="Parakeet TDT 0.6B v3" hint={model?.state === "downloading" ? `Downloading ${mb(model.receivedBytes)} of ${mb(model.totalBytes)}…` : model?.state === "ready" ? `Ready · ${mb(model.totalBytes)}` : model ? `Download · ${mb(model.totalBytes)}` : "Checking model…"}>
			{model && <button type="button" disabled={active || busy} className={actionClass} onClick={() => void action(model.state === "missing" ? "POST" : "DELETE")}>
				{model.state === "missing" ? "Download" : model.state === "downloading" ? "Cancel" : "Remove"}
			</button>}
		</SettingsRow>
		{model?.state === "downloading" && <progress aria-label="Speech model download" className="h-1 w-full" max={model.totalBytes} value={model.receivedBytes} />}
		<SettingsRow label="Dictation language" hint="25 European languages"><span className="text-xs text-muted-foreground">Automatic</span></SettingsRow>
		<p className="text-[11px] text-muted-foreground/70">Audio is processed on the machine running LearnHarness, without a cloud transcription service.</p>
		{(error || (model?.state === "missing" && model.error)) && <p role="alert" className="text-xs text-destructive">{error || (model?.state === "missing" && model.error)}</p>}
	</>;
}

