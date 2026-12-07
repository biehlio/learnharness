/** A mounted starting flow handles ordinary entry locally to retain its draft.
 * Other pages fall through to the caller's normal route navigation. */
export const SHOW_STARTING_CHOICES = "lh:show-starting-choices";

export function showStartingChoices(): boolean {
	return !window.dispatchEvent(new CustomEvent(SHOW_STARTING_CHOICES, { cancelable: true }));
}
