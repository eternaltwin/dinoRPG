import { ToastPluginApi } from 'vue-toast-notification';
import axios from 'axios';
import { forgetSession, isLoggedIn } from './cookies.js';
import { useLoadingStore } from '../store';
import { WsRequestError } from './WsRequestError.js';
import { translate } from '../i18n/index.js';
import { reauthorize } from './reauthorize.js';

/** Several requests usually fail together when the server is out of reach: a single message is enough. */
const UNREACHABLE_TOAST_INTERVAL = 5000;
let lastUnreachableToast = 0;

/**
 * Text of a refusal. Business errors are a string, already written for the player; anything else (the report of the
 * validators for a 400, the page of a proxy) would be displayed as `[object Object]` or as raw HTML.
 */
function responseMessage(status: number, data: unknown): string {
	if (typeof data === 'string' && data !== '' && !data.trimStart().startsWith('<')) {
		return data;
	}
	return translate(status === 400 ? 'toast.invalidForm' : 'toast.basicError');
}

export const errorHandler = {
	handle(err: unknown, ToastFunction: ToastPluginApi): void {
		if (err instanceof WsRequestError) {
			ToastFunction.open({
				message: err.serverMessage ?? translate('clanChampionship.connectionLost'),
				type: 'error'
			});
			return;
		}
		if (axios.isAxiosError(err) && err.response) {
			// The session is over (expired, revoked after Eternaltwin refused the token, account deleted): the player
			// goes through the Eternaltwin authorization again, which brings a player still signed in there straight
			// back. Only once, since a visitor gets the same errors.
			if (['You are not logged in', 'Invalid user token'].includes(err.response.data) && isLoggedIn()) {
				forgetSession();
				useLoadingStore().setLoaderOff();
				void reauthorize().then(started => {
					// Already tried a moment ago, or the game out of reach: the login page. Not a reload, which would
					// replay the spent code when the current page is still the callback.
					if (!started) window.location.replace(`${import.meta.env.BASE_URL}authentication`);
				});
				return;
			}
			ToastFunction.open({
				message: responseMessage(err.response.status, err.response.data),
				type: 'error'
			});

			useLoadingStore().setLoaderOff();
			return;
		}
		// No response: offline, server down or timeout. A cancelled request (page left) is not a failure.
		if (axios.isAxiosError(err) && !axios.isCancel(err)) {
			useLoadingStore().setLoaderOff();
			if (Date.now() - lastUnreachableToast < UNREACHABLE_TOAST_INTERVAL) return;
			lastUnreachableToast = Date.now();
			ToastFunction.open({ message: translate('toast.serverUnreachable'), type: 'error' });
		}
	}
};
