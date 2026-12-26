<template>
	<section class="clan-shop" aria-labelledby="clan-shop-title">
		<h3 id="clan-shop-title">{{ $t('clan.war.shop.title') }}</h3>
		<p class="help">{{ $t('clan.war.shop.help') }}</p>
		<p v-if="commonBlocker" id="shop-reason" class="reason common">
			{{ $t(`clan.war.shop.blocker.${commonBlocker}`) }}
		</p>
		<template v-for="section in sections" :key="section.name">
			<h4>{{ $t(`clan.war.shop.section.${section.name}`) }}</h4>
			<p v-if="section.name === 'nextAssault'" class="help">{{ $t('clan.war.shop.sectionHelp.nextAssault') }}</p>
			<ul>
				<li
					v-for="offer in section.offers"
					:key="offer.item"
					:class="{ active: isActive(offer) }"
					:data-testid="`shop-${offer.item}`"
				>
					<div class="text">
						<strong>{{ $t(`clan.war.shop.${offer.item}.name`) }}</strong>
						<p>{{ $t(`clan.war.shop.${offer.item}.description`) }}</p>
						<p v-if="hasOwnReason(offer)" :id="`shop-${offer.item}-reason`" class="reason">
							{{ $t(`clan.war.shop.blocker.${offer.blocker}`, { date: date(offer.availableAt) }) }}
						</p>
					</div>
					<span v-if="isActive(offer)" class="tag">{{ $t('clan.war.shop.active') }}</span>
					<div v-else class="buy">
						<span v-html="formatContent(`${formatNumber(offer.price)} :gold:`)" />
						<DZButton
							:off="!!offer.blocker || pending"
							:aria-label="`${$t('clan.war.shop.buy')} – ${$t(`clan.war.shop.${offer.item}.name`)}`"
							:aria-describedby="reasonId(offer)"
							@click="buy(offer)"
							>{{ $t('clan.war.shop.buy') }}</DZButton
						>
					</div>
				</li>
			</ul>
		</template>
	</section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useToast } from 'vue-toast-notification';
import { CLAN_SHOP_SECTIONS, ClanShopItem, type ClanShopOffer } from '@drpg/core/models/clan/clanShop';
import { formatNumber } from '@drpg/core/utils/string';
import { confirm } from '../../../mixin/confirmPlugin';
import { ClanService } from '../../../services';
import { errorHandler } from '../../../utils';
import { formatWarDate } from '../../../utils/clanWar';
import DZButton from '../../common/DZButton.vue';

const props = defineProps<{ offers: ClanShopOffer[] }>();
const emit = defineEmits<{ bought: [] }>();

const { t, locale } = useI18n();
const $toast = useToast();
const pending = ref(false);

const sections = computed(() =>
	Object.entries(CLAN_SHOP_SECTIONS).map(([name, items]) => ({
		name,
		offers: items.map(item => props.offers.find(offer => offer.item === item)).filter(offer => offer !== undefined)
	}))
);

/** Reason that closes the whole shop: shown once rather than on each item. */
const commonBlocker = computed(() => {
	const blocker = props.offers[0]?.blocker;
	return blocker && props.offers.every(offer => offer.blocker === blocker) ? blocker : null;
});

function isActive({ blocker }: ClanShopOffer): boolean {
	return blocker === 'alreadyActive' || blocker === 'alreadyShielded';
}

function hasOwnReason(offer: ClanShopOffer): boolean {
	return !!offer.blocker && !commonBlocker.value && !isActive(offer);
}

function reasonId(offer: ClanShopOffer): string | undefined {
	if (hasOwnReason(offer)) return `shop-${offer.item}-reason`;
	return offer.blocker ? 'shop-reason' : undefined;
}

function date(value: Date | string | null): string {
	return value ? formatWarDate(value, locale.value) : '';
}

async function buy({ item, price, blocker, activeUntil }: ClanShopOffer) {
	if (blocker || pending.value) return;
	const own = item === ClanShopItem.SHIELD || item === ClanShopItem.TELEPORT;
	const name = t(`clan.war.shop.${item}.name`);
	const accepted = await confirm({
		message: t(own ? `clan.war.shop.${item}.confirm` : 'clan.war.shop.confirmSpell', {
			name,
			cost: formatNumber(price),
			until: date(activeUntil)
		}),
		header: t('popup.attention'),
		acceptLabel: t('popup.accept'),
		rejectLabel: t('popup.reject'),
		icon: 'pi pi-exclamation-triangle'
	});
	if (!accepted) return;
	pending.value = true;
	try {
		await ClanService.buyClanShopItem(item);
		$toast.open({
			message: t(own ? `clan.war.shop.${item}.bought` : 'clan.war.shop.boughtSpell', { name }),
			type: 'success'
		});
	} catch (e) {
		errorHandler.handle(e, $toast);
	} finally {
		pending.value = false;
		// Also after a refusal: something changed since the offers were read
		emit('bought');
	}
}
</script>

<style lang="scss" scoped>
.clan-shop {
	margin: 16px auto 0;
	width: 100%;
	box-sizing: border-box;
	border: 2px solid #874a16;
	border-radius: 4px;
	background-color: #fce3bc;
	padding: 12px;

	h3 {
		text-align: center;
		margin-bottom: 8px;
		color: #874a16;
		text-transform: uppercase;
		font-size: 0.9em;
		letter-spacing: 1px;
		border-bottom: 1px solid #c88f44;
		padding-bottom: 6px;
	}
	ul {
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin: 8px 0 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		padding: 8px;
		font-size: 0.9em;
		background-color: #f3ca92;
		border: 1px solid #c88f44;
		border-radius: 4px;
	}
	li.active {
		background-color: #fff3dc;
	}
	h4 {
		margin: 14px 0 0;
		color: #874a16;
	}
	strong {
		color: #874a16;
	}
}
.tag {
	margin-left: auto;
	padding: 2px 8px;
	border-radius: 4px;
	font-weight: bold;
	color: #fff;
	background-color: #4d6b1c;
}
.text {
	flex: 1 1 200px;
}
.buy {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 4px;
	margin-left: auto;
}
.help {
	font-size: 0.9em;
	font-style: italic;
	text-align: center;
}
.reason {
	color: #a93226;
	font-weight: bold;

	&.common {
		margin-top: 8px;
		text-align: center;
	}
}
</style>
