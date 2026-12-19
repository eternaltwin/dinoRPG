import { createI18n, I18n } from 'vue-i18n';
import { localStore } from '../store/localStore.js';

let i18n: I18n;
const loadedLanguages: Array<string> = [];

export interface LangInfos {
	caption: string;
	icon: string;
	short: LocalesEnum;
}

export enum LocalesEnum {
	EN = 'en',
	FR = 'fr',
	DE = 'de',
	ES = 'es'
}

export const Locales: Record<string, LangInfos> = {
	[LocalesEnum.FR]: {
		caption: 'Français',
		icon: '/src/assets/design/lang_fr.webp',
		short: LocalesEnum.FR
	},
	[LocalesEnum.EN]: {
		caption: 'English',
		icon: '/src/assets/design/lang_en.webp',
		short: LocalesEnum.EN
	},
	[LocalesEnum.ES]: {
		caption: 'Español',
		icon: '/src/assets/design/lang_es.webp',
		short: LocalesEnum.ES
	},
	[LocalesEnum.DE]: {
		caption: 'Deutsch',
		icon: '/src/assets/design/lang_de.webp',
		short: LocalesEnum.DE
	}
};

export const defaultLocale = LocalesEnum.FR;

/** First language of the browser the game is translated in. */
export const browserLocale = (languages: readonly string[] = navigator.languages): LocalesEnum =>
	languages
		.map(language => language.slice(0, 2).toLowerCase())
		.find((language): language is LocalesEnum => Object.values<string>(LocalesEnum).includes(language)) ??
	defaultLocale;

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/**
 * A missing key is displayed as the key itself, and some keys are built from the URL (gather type, NPC name):
 * escaped, such a key can't carry markup to a `v-html` binding.
 */
export const escapeMissingKey = <T>(translated: T, key: string): T =>
	translated === key ? (key.replace(/[&<>"']/g, char => HTML_ESCAPES[char]) as T) : translated;

/** For code outside a component (once initI18n is done). */
export const translate = (key: string): string => (i18n.global.t as (key: string) => string)(key);

export const initI18n = async () => {
	const store = localStore();
	// Kept from the first visit: the dates and the messages read it too
	if (!store.getLanguage) store.setLanguage(browserLocale());

	i18n = createI18n({
		locale: store.getLanguage,
		fallbackLocale: defaultLocale,
		silentFallbackWarn: true,
		silentTranslationWarn: true,
		postTranslation: escapeMissingKey,
		messages: { fr: {}, en: {}, es: {}, de: {} },
		datetimeFormats: {
			fr: {
				long: {
					year: 'numeric',
					month: 'long',
					day: 'numeric'
				}
			}
		}
	});

	// load default language
	const messages = await import(`./locales/${defaultLocale}.json`);
	i18n.global.setLocaleMessage(defaultLocale, messages.default);
	loadedLanguages.push(defaultLocale);

	await loadLanguage(i18n.global.locale as string);

	return i18n;
};

export const loadLanguage = async (locale: string): Promise<string> => {
	if (loadedLanguages.includes(locale)) {
		return setI18nLanguage(locale);
	}

	// load locale messages with dynamic import
	const messages = await import(`./locales/${locale}.json`);

	i18n.global.setLocaleMessage(locale, messages.default);
	loadedLanguages.push(locale);

	return setI18nLanguage(locale);
};

function setI18nLanguage(locale: string): string {
	i18n.global.locale = locale;
	// Read by the screen readers and the translation tools
	document.documentElement.lang = locale;
	return locale;
}
