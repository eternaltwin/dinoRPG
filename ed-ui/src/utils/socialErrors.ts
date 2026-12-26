import {
	ETERNALTWIN_SOCIAL_ERROR_PREFIX,
	ETERNALTWIN_SOCIAL_ERRORS,
	type EternaltwinSocialError
} from '@drpg/core/models/eternaltwin/EternaltwinSocial';
import axios from 'axios';
import { ToastPluginApi } from 'vue-toast-notification';
import { translate } from '../i18n/index.js';
import { errorHandler } from './errorHandler.js';
import { ForumErrorCode } from './forumErrors.js';

/** Why the friends or the messages of Eternaltwin failed. */
export type SocialErrorCode = 'reauthorize' | EternaltwinSocialError;

/** The code a refusal carries, or `null` when it is not about Eternaltwin. */
export function socialErrorCode(err: unknown): SocialErrorCode | null {
	if (!axios.isAxiosError(err) || typeof err.response?.data !== 'string') return null;
	const body: string = err.response.data;
	if (body.startsWith(ForumErrorCode.Reauthorize)) return 'reauthorize';
	if (!body.startsWith(ETERNALTWIN_SOCIAL_ERROR_PREFIX)) return null;
	const code = body.slice(ETERNALTWIN_SOCIAL_ERROR_PREFIX.length);
	return ETERNALTWIN_SOCIAL_ERRORS.find(known => known === code) ?? 'unavailable';
}

/** Tells the player why, and returns the code for a caller that wants to react to it. */
export function handleSocialError(err: unknown, toast: ToastPluginApi): SocialErrorCode | null {
	const code = socialErrorCode(err);
	if (code === null) {
		errorHandler.handle(err, toast);
	} else {
		toast.open({ message: translate(`social.error.${code}`), type: 'error' });
	}
	return code;
}

/**
 * The failures that concern the whole page rather than one action: they are displayed in its place,
 * with what to do (`SocialNotice.vue`).
 */
export function socialNotice(err: unknown): SocialErrorCode | null {
	const code = socialErrorCode(err);
	return code === 'reauthorize' || code === 'disabled' || code === 'unavailable' ? code : null;
}
