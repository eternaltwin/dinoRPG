import { ToastPluginApi } from 'vue-toast-notification';
import axios from 'axios';
import { forgetSession, isLoggedIn } from './cookies.js';
import { useLoadingStore } from '../store';
import { WsRequestError } from './WsRequestError.js';
import { translate } from '../i18n/index.js';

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
			ToastFunction.open({
				message: err.response.data,
				type: 'error'
			});
			// The session is over (expired, revoked by Eternaltwin, account deleted): reloading sends the player back to
			// the login page. Only once, since a visitor gets the same errors.
			if (['You are not logged in', 'Invalid user token'].includes(err.response.data) && isLoggedIn()) {
				forgetSession();
				window.location.reload();
			}

			useLoadingStore().setLoaderOff();
		}
	}
};
