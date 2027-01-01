/** What a player chose on Eternaltwin to present themselves, shown on their profile. */
export interface EternaltwinProfile {
	/** Square picture, the default one for a player without an avatar. Takes `?size=40`, `100` or `200`. */
	avatarUrl: string | null;
	/** The title they wear, by locale id of Eternaltwin, such as `fr-FR`. */
	title: Record<string, string> | null;
}
