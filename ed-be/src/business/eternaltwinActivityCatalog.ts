import { StatTracking } from '@drpg/core/models/enums/statTracking';
import { Goal } from '@drpg/core/models/goals/GoalsType';
import { twinoidGoals } from '@drpg/core/models/goals/twinoidGoals';

const LOCALES = { de: 'de-DE', en: 'en-US', es: 'es-SP', fr: 'fr-FR' } as const;

/** A text by Eternaltwin locale. */
export type ActivityText = Record<string, string>;

/** Body of `PUT /api/v1/activity/catalog`. */
export interface ActivityCatalog {
	stats: {
		key: string;
		name: ActivityText;
		description?: ActivityText;
		icon?: string;
		rarity: number;
		hidden: boolean;
		goals: { score: number; points: number; title?: ActivityText; description?: ActivityText }[];
	}[];
}

/** Stats without an image in `ed-ui/src/assets/achievements`. */
const STATS_WITHOUT_ICON: ReadonlySet<string> = new Set(['medgol', 'medsil', 'medbro', 'medpla', 'lvlup1', 'lvlup2']);

/** Names a news of the game on Eternaltwin. */
export const activityNewsKey = (newsId: number) => `news-${newsId}`;

/** The languages that are not translated are left out; `undefined` if none is. */
export function toActivityText(text: Partial<Record<keyof typeof LOCALES, string>> | undefined) {
	const entries = Object.entries(LOCALES)
		.map(([lang, locale]) => [locale, text?.[lang as keyof typeof LOCALES]?.trim() ?? ''])
		.filter(([, value]) => value !== '');
	return entries.length > 0 ? (Object.fromEntries(entries) as ActivityText) : undefined;
}

/**
 * The goals of the game, for Eternaltwin: it unlocks them from the stats, as Twinoid did. It normalizes the
 * points itself.
 */
export function buildActivityCatalog(selfUrl: URL, goals: Record<StatTracking, Goal> = twinoidGoals): ActivityCatalog {
	return {
		stats: Object.values(goals).map(goal => ({
			key: goal.id,
			name: toActivityText(goal.name) ?? { 'en-US': goal.id },
			description: toActivityText(goal.description),
			// Stable address given by `ed-ui/vite.config.js`
			icon: STATS_WITHOUT_ICON.has(goal.id) ? undefined : new URL(`/achievements/${goal.id}.webp`, selfUrl).toString(),
			rarity: goal.rare,
			hidden: goal.hidden ?? false,
			goals: goal.unlocks.map(unlock => ({
				score: unlock.count,
				points: unlock.points,
				title: toActivityText(unlock.title),
				description: toActivityText(unlock.description)
			}))
		}))
	};
}
