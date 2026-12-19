import { createApp } from 'vue';
import App from './App.vue';
import router from './router/index.js';
import './css/main.scss';
import { plugin as VueTippy } from 'vue-tippy';
import { press } from './directives/press.js';
import { safeTippy } from './directives/safeTippy.js';
import { mixin } from './mixin/mixin.js';
import { createPinia } from 'pinia';
import piniaPluginPersistedstate from 'pinia-plugin-persistedstate';
import { initI18n } from './i18n/index.js';
import Loading from './components/utils/Loading.vue';
import clickOutside from './directives/clickOutside.js';
import ConfirmPlugin from './mixin/confirmPlugin';
import { createToastPlugin } from './utils/toast';
import dayjs from 'dayjs';
import { installMarktwinInteractions } from './utils/marktwin';
import utc from 'dayjs/plugin/utc';
import { deleteLegacyCookies } from './utils/cookies';

const vueTippyProps = {
	// The plugin's own directive is registered under another name: `v-tippy` is the sanitizing wrapper below
	directive: 'tippy-unsafe',
	component: 'Tippy',
	defaultProps: {
		placement: 'bottom-start',
		followCursor: true,
		allowHTML: true,
		inlinePositioning: true,
		duration: [50, 50],
		hideOnClick: false,
		offset: [10, 20]
	}
};

dayjs.extend(utc);
deleteLegacyCookies();

const app = createApp(App);
const pnia = createPinia().use(piniaPluginPersistedstate);
app.use(pnia);
app.use(await initI18n());
app.use(router);
app.use(ConfirmPlugin);
app.mixin(mixin);
app.use(VueTippy, vueTippyProps);
app.directive('tippy', safeTippy);
app.directive('press', press);
app.use(
	createToastPlugin({
		position: 'bottom',
		duration: 10000
	})
);
app.directive('clickOutside', clickOutside);
installMarktwinInteractions();

app.component('Loading', Loading);

app.mount('#app');
