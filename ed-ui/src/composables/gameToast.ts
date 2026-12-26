import { getCurrentInstance } from 'vue';
import type { ToastPluginApi } from 'vue-toast-notification';

/**
 * The toasts of the game (`$toast`) in a `<script setup>`. Unlike `useToast` of the library, which
 * displays its message as raw HTML, they are sanitized: they may hold the name of a member.
 */
export function useGameToast(): ToastPluginApi {
	const instance = getCurrentInstance();
	if (instance === null) throw new Error('useGameToast must be called in setup');
	return instance.appContext.config.globalProperties.$toast as ToastPluginApi;
}
