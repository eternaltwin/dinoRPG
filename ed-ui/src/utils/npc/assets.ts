const urls = {
	...import.meta.glob<string>('../../assets/npc/*.json', { eager: true, query: '?url', import: 'default' }),
	...import.meta.glob<string>('../../assets/npc/*.webp', { eager: true, query: '?url', import: 'default' })
};

/** Address of the animation of an NPC, if there is one. */
export const getNpcMovieUrl = (name: string): string | undefined => urls[`../../assets/npc/${name}.json`];

/** Address of the image of an NPC, for those that are not animated. */
export const getNpcImageUrl = (name: string): string | undefined => urls[`../../assets/npc/${name}.webp`];
