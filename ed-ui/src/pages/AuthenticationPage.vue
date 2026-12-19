<template>
	<p v-if="!isLogged" @click="getRedirectUri()" v-press>
		{{ $t('alpha.login') }}
	</p>
</template>

<script lang="ts">
import { defineComponent } from 'vue';
import { OauthService } from '../services/index.js';
import { localStore, playerStore } from '../store/index.js';
import { errorHandler } from '../utils/index.js';
import { forgetReturnPath, takeReturnPath } from '../utils/reauthorize.js';

export default defineComponent({
	name: 'Authentication',
	data() {
		return {
			localStore: localStore(),
			playerStore: playerStore(),

			isLogged: false as boolean
		};
	},
	props: {
		autoLog: {
			type: Boolean
		}
	},
	methods: {
		async authenticateToET(): Promise<void> {
			try {
				// The server sets the session cookies
				await OauthService.authenticateUser(this.$route.query.code as string, this.$route.query.state as string);
				this.isLogged = true;
			} catch (err) {
				errorHandler.handle(err, this.$toast);
				return;
			}

			// Back to the page an automatic authorization left, if any.
			const returnPath = takeReturnPath();
			this.$router.push(returnPath ?? { name: 'News' });
		},
		async getRedirectUri(): Promise<void> {
			forgetReturnPath();
			const urlToRedirect = await OauthService.getRedirectUri();

			window.location.href = urlToRedirect.url;
		}
	},
	mounted(): void {
		setTimeout(() => {
			if (this.$route.query.error !== undefined) {
				// Eternaltwin sends `error` instead of `code` when the player declines consent.
				// Nothing to exchange, so say so rather than leave the page waiting.
				errorHandler.handle(new Error('eternaltwinConsentDeclined'), this.$toast);
				return;
			}
			if (this.$route.query.code !== undefined) {
				this.authenticateToET();
			}
		}, 1);
	},
	watch: {
		autoLog() {
			this.getRedirectUri();
		}
	}
});
</script>
