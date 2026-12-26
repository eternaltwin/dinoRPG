import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useToast } from 'vue-toast-notification';
import type { DeclareWarPreview } from '@drpg/core/returnTypes/ClanWar';
import { formatNumber } from '@drpg/core/utils/string';
import { confirm } from '../../../mixin/confirmPlugin';
import { ClanService } from '../../../services';
import { errorHandler } from '../../../utils';
import { formatWarDate } from '../../../utils/clanWar';

/** Declaration of war, from the page of a clan or in answer to its attack. */
export function useDeclareWar(onDeclared: () => Promise<void> | void) {
	const { t, locale } = useI18n();
	const $toast = useToast();
	const pending = ref(false);

	function blockerText({ blocker, truceUntil }: DeclareWarPreview): string {
		return t(`clan.war.blocker.${blocker}`, { date: truceUntil ? formatWarDate(truceUntil, locale.value) : '' });
	}

	async function declare(clan: { id: number; name: string }, preview: DeclareWarPreview): Promise<void> {
		if (preview.blocker || pending.value) return;
		const accepted = await confirm({
			message: t('popup.declareWar', { name: clan.name, cost: formatNumber(preview.cost) }),
			header: t('popup.attention'),
			acceptLabel: t('popup.accept'),
			rejectLabel: t('popup.reject'),
			icon: 'pi pi-exclamation-triangle'
		});
		if (!accepted) return;
		pending.value = true;
		try {
			await ClanService.declareWar(clan.id);
			await onDeclared();
		} catch (e) {
			errorHandler.handle(e, $toast);
		} finally {
			pending.value = false;
		}
	}

	/** Same thing where no preview is shown: a refusal is told in a toast. */
	async function declareBack(clan: { id: number; name: string }): Promise<void> {
		try {
			const preview = await ClanService.getWarPreview(clan.id);
			if (preview.blocker) $toast.open({ message: blockerText(preview), type: 'error' });
			else await declare(clan, preview);
		} catch (e) {
			errorHandler.handle(e, $toast);
		}
	}

	return { blockerText, declare, declareBack, pending };
}
