/** Warm-token cache (mitigation D, owner 2026-09-27): the click path takes
 *  the cached promise instead of a remote mint. TTL keeps a cached token
 *  from going stale (self-heal anyway: a rejected handshake rides the
 *  reconnect-once path with a FRESH mint); a failed mint resets the cache
 *  so the next call re-mints — the honest error path stays honest.
 *  refresh() re-mints in the background (page mount, run end); its
 *  failures are silently tolerated (a keyless pre-mint just doesn't warm). */
export const WARM_TOKEN_TTL_MS = 3 * 60_000;

export type WarmMinter = { mint: () => Promise<string>; refresh: () => void };

export function createWarmMinter(
	mint: () => Promise<string>,
	now: () => number = Date.now,
	ttlMs: number = WARM_TOKEN_TTL_MS,
	consumeOnMint = false,
): WarmMinter {
	let warm: { p: Promise<string>; at: number } | null = null;
	const getWarm = () => {
		if (!warm || now() - warm.at > ttlMs) {
			const promise = mint().catch((e: unknown) => {
				if (warm?.p === promise) warm = null;
				throw e;
			});
			warm = { p: promise, at: now() };
		}
		return warm.p;
	};
	const m: WarmMinter = {
		mint: () => {
			const promise = getWarm();
			// A reserved single-use token cannot authenticate another connection,
			// even while its HTTP mint is still pending.
			if (consumeOnMint) warm = null;
			return promise;
		},
		refresh: () => {
			warm = null;
			getWarm().catch(() => {}); // background best-effort, not consumption
		},
	};
	return m;
}

