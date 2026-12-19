<template>
	<DZUser v-if="user.isPlayer" :user="user" />
	<!-- No profile in the game -->
	<a
		v-else
		class="outsider"
		:href="`${ETERNALTWIN_URL}/users/${user.id}`"
		:title="$t('playerMenu.gridMenu.pEternal')"
		target="_blank"
		rel="noopener noreferrer"
	>
		<img :src="getImgURL('icons', 'small_eternaltwin')" alt="" />
		{{ user.name }}
	</a>
</template>

<script setup lang="ts">
import type { EternaltwinUser } from '@drpg/core/models/eternaltwin/EternaltwinSocial';
import { getImgURL } from '../../mixin/mixin';
import { ETERNALTWIN_URL } from '../../utils/goTo';
import DZUser from '../common/DZUser.vue';

defineProps<{ user: EternaltwinUser }>();
</script>

<style scoped lang="scss">
.outsider {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 2px 4px;
	border-radius: 4px;
	background-color: #79432b;
	color: #f1e8e6;
	font-size: 9pt;
	line-height: 1;
	text-decoration: none;
	&:hover {
		background-color: #8c5a42;
	}
	img {
		width: 12px;
		height: 12px;
	}
}
</style>
