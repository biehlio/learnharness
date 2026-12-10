"use client";

/**
 * THE NOTIFICATION CHANNEL'S CLIENT HALF (push-architecture slice 3,
 * 2026-10-02): ONE EventSource("/api/events") per open window, held for
 * the window's lifetime — the channel that retires the app's poll
 * lattice. Every server-initiated change arrives as a named SSE frame;
 * consumers respond by fetching truth (notify → fetch, the architecture's
 * whole trick — see src/core/events.ts and server/events-stream.ts).
 *
 * This file is the ONE place in the app that knows EventSource exists.
 * EventSource owns transport retries between explicit attempts. Retry,
 * online, and foreground return replace stale channels; every (re)open
 * fires resync callbacks, healing with one ordinary fetch per consumer.
 *
 * Shape: the provider holds a hub (window-local fan-out — the client twin
 * of the server bus; per-window, NOT globalThis: each window's connection
 * is its own) and wires ONE source into it. The hooks are thin: latest-ref
 * callbacks (events fire between renders — never trust a stale closure)
 * plus hub membership for the component's lifetime.
 *
 * TEST SEAM: `connect` injects the source factory. Hub + wiring tests
 * drive plain functions; provider tests exercise Retry, browser lifecycle,
 * progress timeout, and cleanup with the same source contract.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SERVER_EVENT_TYPES, type ServerEventType, type ServerEvents } from "@/src/core";

/** The minimal source surface the provider consumes — EventSource behind
 *  this in production, fakes in tests. */
export interface NotifySource {
	close(): void;
	onOpen(cb: () => void): void;
	onError?(cb: () => void): void;
	onEvent(name: string, cb: (data: string) => void): void;
}

export function openEventsChannel(): NotifySource {
	const es = new EventSource("/api/events");
	return {
		close: () => es.close(),
		onOpen: (cb) => {
			es.onopen = () => cb();
		},
		onError: (cb) => { es.onerror = () => cb(); },
		onEvent: (name, cb) => {
			es.addEventListener(name, (ev) => cb((ev as MessageEvent).data));
		},
	};
}

/** The per-window fan-out: typed subscriptions over one source. Listener
 *  errors are isolated per the bus's law (one bad consumer never breaks
 *  the window), and dispatch iterates a snapshot (an unsubscribe during
 *  dispatch is safe). */
export function createNotifyHub() {
	const byType = new Map<string, Set<(data: never) => void>>();
	const resyncs = new Set<() => void>();
	return {
		subscribe<K extends ServerEventType>(type: K, cb: (payload: ServerEvents[K]) => void) {
			const set = byType.get(type) ?? new Set<(data: never) => void>();
			byType.set(type, set);
			const slot = cb as unknown as (data: never) => void;
			set.add(slot);
			return () => set.delete(slot);
		},
		/** Resync callbacks: fired on the source's every (re)open — "you may
		 *  have missed events while disconnected; refetch". A consumer that
		 *  mounts while ALREADY open gets no fire (it missed nothing by
		 *  birth); its own mount fetch is its initial truth. */
		onResync(cb: () => void) {
			resyncs.add(cb);
			return () => resyncs.delete(cb);
		},
		/** One named frame arrived: parse, fan out. Unparseable frames are
		 *  dropped loudly — the channel's payloads are tiny and schemaless,
		 *  a bad frame must never half-fire. */
		dispatch(name: string, raw: string) {
			const set = byType.get(name);
			if (!set) return;
			let payload: unknown;
			try {
				payload = JSON.parse(raw);
			} catch (err) {
				console.error(`[events] unparseable frame for ${name}:`, err);
				return;
			}
			for (const cb of [...set]) {
				try {
					(cb as unknown as (data: unknown) => void)(payload);
				} catch (err) {
					console.error(`[events] ${name} handler failed:`, err);
				}
			}
		},
		fireOpen() {
			for (const cb of [...resyncs]) {
				try {
					cb();
				} catch (err) {
					console.error("[events] resync handler failed:", err);
				}
			}
		},
	};
}

/** Wire one source into a hub — the provider's ENTIRE effect body, factored
 *  out so the wiring is testable without React. Returns the disconnect. */
type ConnectionResult = "connected" | "unreachable";

export function wireSource(source: NotifySource, hub: ReturnType<typeof createNotifyHub>, report?: (result: ConnectionResult) => void): () => void {
	let live = true;
	for (const name of SERVER_EVENT_TYPES) source.onEvent(name, (raw) => { if (live) hub.dispatch(name, raw); });
	source.onOpen(() => {
		if (!live) return;
		report?.("connected");
		hub.fireOpen();
	});
	source.onError?.(() => { if (live) report?.("unreachable"); });
	return () => { live = false; source.close(); };
}

// ── the React glue ──────────────────────────────────────────────────────────

const EventsContext = createContext<ReturnType<typeof createNotifyHub> | null>(null);
const ConnectionContext = createContext<{ unreachable: boolean; reconnecting: boolean; retry: () => void } | null>(null);

export function useServerConnection() { return useContext(ConnectionContext); }

export function ReconnectNotice({ retry, reconnecting = false }: { retry: () => void; reconnecting?: boolean }) {
	return <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b bg-card px-3 text-sm">
		<span role="status">{reconnecting ? "Reconnecting…" : "Live updates disconnected"}</span>
		<button type="button" onClick={retry} disabled={reconnecting} aria-busy={reconnecting}
			className="shrink-0 whitespace-nowrap rounded-md px-3 py-2 font-medium hover:bg-accent disabled:cursor-wait disabled:opacity-50">Retry connection</button>
	</div>;
}

/** Transport adapters may also be mounted in isolation with an injected bridge. */
export function useNotifyHub() { return useContext(EventsContext); }

export function ServerEventsProvider({ children, connect }: { children: ReactNode; connect?: () => NotifySource }) {
	const hub = useMemo(() => createNotifyHub(), []);
	const [attempt, setAttempt] = useState(0);
	const [unreachable, setUnreachable] = useState(false);
	const [reconnecting, setReconnecting] = useState(false);
	const retry = useCallback(() => {
		setReconnecting(true);
		setAttempt((previous) => previous + 1);
	}, []);
	useEffect(() => {
		const browser = !navigator.userAgent.includes("Electron");
		const offline = () => { setUnreachable(true); setReconnecting(false); };
		const foreground = () => { if (document.visibilityState === "visible") retry(); };
		if (browser) {
			window.addEventListener("offline", offline);
			window.addEventListener("online", retry);
			document.addEventListener("visibilitychange", foreground);
		}
		const disconnect = wireSource((connect ?? openEventsChannel)(), hub, browser
			? (result) => { setUnreachable(result === "unreachable"); setReconnecting(false); } : undefined);
		return () => {
			window.removeEventListener("offline", offline);
			window.removeEventListener("online", retry);
			document.removeEventListener("visibilitychange", foreground);
			disconnect();
		};
	}, [hub, connect, attempt, retry]);
	useEffect(() => {
		if (!reconnecting) return;
		// A tunnel can leave a request pending without open/error. Keep
		// EventSource's own recovery alive, but never disable Retry forever.
		const timer = setTimeout(() => setReconnecting(false), 10_000);
		return () => clearTimeout(timer);
	}, [reconnecting, attempt]);
	const connection = useMemo(() => ({ unreachable, reconnecting, retry }), [unreachable, reconnecting, retry]);
	return <EventsContext.Provider value={hub}><ConnectionContext.Provider value={connection}>{children}</ConnectionContext.Provider></EventsContext.Provider>;
}

/** Subscribe to one event type for this component's lifetime. The callback
 *  is a latest-ref: pass inline closures freely — the freshest render's
 *  closure runs, so state captured at the last completed render is safe to
 *  read (the provider re-stores it every render). */
export function useServerEvent<K extends ServerEventType>(type: K, cb: (payload: ServerEvents[K]) => void): void {
	const hub = useContext(EventsContext);
	if (!hub) throw new Error("useServerEvent requires <ServerEventsProvider>");
	const cbRef = useRef(cb);
	cbRef.current = cb;
	useEffect(() => {
		const off = hub.subscribe(type, (payload) => cbRef.current(payload));
		return () => {
			off();
		};
	}, [hub, type]);
}

/** Refetch truth on every (re)connect of the window's channel — the
 *  self-heal seam for EventSource reconnects and dev-server restarts. */
export function useServerResync(cb: () => void): void {
	const hub = useContext(EventsContext);
	if (!hub) throw new Error("useServerResync requires <ServerEventsProvider>");
	const cbRef = useRef(cb);
	cbRef.current = cb;
	useEffect(() => {
		const off = hub.onResync(() => cbRef.current());
		return () => {
			off();
		};
	}, [hub]);
}
