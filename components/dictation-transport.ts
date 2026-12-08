/** A single recording's provider connection; capture and queued PCM stay in the shared engine. */
export interface DictationTransport {
	/** False while connecting or reconnecting: the engine must retain this frame. */
	sendAudio: (frame: ArrayBuffer) => boolean;
	/** Capture must already be stopped. Completes after acknowledged final transcripts (or Deepgram's existing safety net). */
	finish: () => void;
	dispose: () => void;
}

export interface DictationTransportEvents {
	/** The shared recording generation owns callback validity, including pending authentication. */
	isCurrent: () => boolean;
	onReady: () => void;
	onFinal: (text: string) => void;
	onComplete: (failure?: Error) => void;
	onError: (message: string) => void;
}
