<template>
	<div class="inventory">
		<p class="wrapperMenu" @click="hidden = !hidden" v-press>{{ $t('inventory.sortBy') }}</p>
		<div ref="butt" class="wrapper" :class="hidden ? 'hidden' : 'shown'">
			<div class="label">
				<DZSelect class="sort-select" id="sort" v-model="sortOption" :options="sortOptions" @change="sortItems()" />
			</div>
		</div>
		<table>
			<tbody>
				<tr>
					<th class="name">{{ $t('inventory.itemName') }}</th>
					<th class="qty">{{ $t('inventory.stock') }}</th>
					<th class="act">{{ $t('inventory.actions') }}</th>
				</tr>
				<tr v-for="(item, index) in allItemsData" :class="index % 2 === 1 ? 'even' : ''" :key="index">
					<Tippy class="name" tag="td" theme="normal">
						<img :src="getImgURL('item', `item_${item.name}`)" :alt="item.name" />
						<p v-html="sanitizeHtml($t(`item.name.${item.name}`))" />
						<template #content>
							<h1 v-html="formatContent($t(`item.name.${item.name}`))" />
							<h2>{{ $t(`tooltip.item.maxQuantity`) }} {{ item.maxQuantity }}</h2>
							<p v-html="formatContent($t(`item.description.${item.name}`))" />
						</template>
					</Tippy>
					<td
						class="qty"
						:class="{
							full: isFull(item)
						}"
						v-tippy="{
							content: isFull(item) ? formatContent($t(`inventory.full`)) : '',
							theme: 'small'
						}"
					>
						<div>
							{{ item.quantity }}
						</div>
					</td>
					<td class="act">
						<a
							class="on"
							v-if="canUse(item)"
							:data-testid="`use-item-${item.itemId}`"
							v-tippy="{
								content: formatContent($t('tooltip.item.use')),
								theme: 'small'
							}"
							@click="useItem(item)"
							v-press
						>
							<img :src="getImgURL('icons', 'small_use')" alt="small_use" />
						</a>
						<a
							class="off"
							v-else
							v-tippy="{
								content: formatContent($t('tooltip.item.useOff')),
								theme: 'small'
							}"
						>
							<img :src="getImgURL('icons', 'small_use_off')" alt="small_use_off" />
						</a>
						<a
							class="on"
							v-if="item.canBeEquipped"
							:data-testid="`equip-item-${item.itemId}`"
							v-tippy="{
								content: formatContent($t('tooltip.item.equipTitle')),
								theme: 'small'
							}"
							@click="equipItem(item)"
							v-press
						>
							<img :src="getImgURL('icons', 'small_equip')" alt="small_equip" />
						</a>
						<a
							class="off"
							v-else
							v-tippy="{
								content: formatContent($t('tooltip.item.equipOff')),
								theme: 'small'
							}"
						>
							<img :src="getImgURL('icons', 'small_equip_off')" alt="small_equip_off" />
						</a>
					</td>
				</tr>
			</tbody>
		</table>
		<a class="button" @click="goToItemShop()" v-press>{{ $t(`button.shop`) }}</a>
	</div>
</template>

<script lang="ts" scoped>
import { defineComponent } from 'vue';
import { ItemFiche } from '@drpg/core/models/item/ItemFiche';
import { InventoryService, PlayerService } from '../../services/index.js';
import { errorHandler } from '../../utils/index.js';
import EventBus from '../../events/index.js';
import { ItemEffect } from '@drpg/core/models/enums/ItemEffect';
import { DinozFiche } from '@drpg/core/models/dinoz/DinozFiche';
import { playerStore, useDinozStore } from '../../store/index.js';
import { PlayerCommonData } from '@drpg/core/models/player/PlayerCommonData';
import { itemList } from '@drpg/core/models/item/ItemList';
import DZSelect from './DZSelect.vue';

export default defineComponent({
	name: 'InventoryTab',
	components: {
		DZSelect
	},
	props: {
		// Dinoz the items are used on. Defaults to the current one, whose id is in the route (dinoz page).
		dinozId: { type: Number, default: undefined },
		// A dinoz locked on the clan championship board can only equip items, not use them (see useItem in ed-be)
		equipOnly: { type: Boolean, default: false },
		// Loads the items without the full page loader, which blocks the page it is embedded in
		silent: { type: Boolean, default: false }
	},
	emits: ['itemUsed'],
	data() {
		return {
			allItemsData: [] as Array<ItemFiche>,
			itemList: itemList,
			playerStore: playerStore(),
			sortOption: playerStore().getSortOption,
			sortOptions: ['default', 'nameAsc', 'nameDesc', 'priceAsc', 'priceDesc', 'qtyAsc', 'qtyDesc'].map(o => ({
				value: o,
				label: this.$t(`inventory.sort.${o}`)
			})),
			hidden: true as boolean
		};
	},
	computed: {
		targetDinozId(): number {
			return this.dinozId ?? parseInt(this.$route.params.id as string);
		}
	},
	methods: {
		canUse(item: ItemFiche): boolean {
			return item.canBeUsedNow && !this.equipOnly;
		},
		goToItemShop() {
			this.$router.push({
				name: 'ItemShopPage',
				params: { name: 'flying' }
			});
		},
		isFull(item: ItemFiche): boolean {
			return (item.quantity ?? 0) >= (item.maxQuantity ?? 0);
		},
		async refreshDinozList(): Promise<void> {
			const dinozList: Array<DinozFiche> = useDinozStore().getDinozList;

			const commonData: PlayerCommonData = await PlayerService.getLoggedInData();

			const newDinozList = commonData.dinoz.map(d => d.id);
			const oldDinozList = dinozList.map(d => d.id);
			useDinozStore().setDinozList(commonData.dinoz);

			this.$router.push({ name: 'DinozPage', params: { id: newDinozList.find(x => !oldDinozList.includes(x)) } });
		},
		async useItem(item: ItemFiche): Promise<void> {
			if ((item.quantity ?? 0) > 0) {
				const res = await this.$confirm({
					message: this.$t(`inventory.confirmUse`, { name: this.$t(`item.name.${item.name}`) }),
					header: this.$t('popup.attention'),
					acceptLabel: this.$t('popup.accept'),
					rejectLabel: this.$t('popup.reject'),
					icon: 'pi pi-trash'
				});
				if (!res) return;
				try {
					const toasts = await InventoryService.useInventoryItem(item.itemId, this.targetDinozId);
					this.$emit('itemUsed', this.targetDinozId);
					for (const toast of toasts) {
						await this.resfreshInventory();
						if (toast.category === ItemEffect.EGG) {
							await this.refreshDinozList();
						} else if (toast.category === ItemEffect.GOLD) {
							await this.$refreshGold();
						} else {
							EventBus.emit('refreshDinoz', true);
						}

						let message: string;
						switch (toast.category) {
							case ItemEffect.SPECIAL:
								message = this.$t(`toast.special.${toast.value}`, {
									value: this.$t(`item.name.${toast.effect}`),
									qty: toast.quantity
								});
								break;
							case ItemEffect.SPHERE:
								message = this.$t(`toast.sphere`, { value: this.$t(`skill.name.${toast.value}`) });
								break;
							case ItemEffect.QUEST:
								message = this.$t(`quest.${toast.value}`);
								break;
							case ItemEffect.RESURRECT:
								message = this.$t(`toast.${toast.category}`);
								break;
							case ItemEffect.EGG:
								message = this.$t(`toast.${toast.category}`, { value: this.$t(`race.name.${toast.value}`) });
								break;
							default:
								message =
									typeof toast.value === 'number'
										? this.$t(`toast.${toast.category}`, { value: toast.value }, toast.value)
										: this.$t(`toast.${toast.category}`, { value: toast.value });
								break;
						}

						this.$toast.open({
							message: message,
							type: 'info'
						});
					}
				} catch (error) {
					errorHandler.handle(error, this.$toast);
					return;
				}
			}
		},
		async equipItem(item: ItemFiche): Promise<void> {
			if ((item.quantity ?? 0) > 0) {
				const dinozId = this.targetDinozId;
				try {
					const items = await InventoryService.equipInventoryItem(dinozId, item.itemId, true);
					await this.resfreshInventory();
					useDinozStore().setItems(
						dinozId,
						items.map(item => item.itemId)
					);
				} catch (error) {
					errorHandler.handle(error, this.$toast);
					return;
				}
			}
		},
		sortItems() {
			switch (this.sortOption) {
				case 'nameAsc':
					this.allItemsData.sort((a, b) =>
						this.$t(`item.name.${a.name}`).localeCompare(this.$t(`item.name.${b.name}`))
					);
					break;
				case 'nameDesc':
					this.allItemsData.sort((a, b) =>
						this.$t(`item.name.${b.name}`).localeCompare(this.$t(`item.name.${a.name}`))
					);
					break;
				case 'priceAsc':
					this.allItemsData.sort((a, b) => a.price - b.price);
					break;
				case 'priceDesc':
					this.allItemsData.sort((a, b) => b.price - a.price);
					break;
				case 'qtyAsc':
					this.allItemsData.sort((a, b) => (a.quantity ?? 0) - (b.quantity ?? 0));
					break;
				case 'qtyDesc':
					this.allItemsData.sort((a, b) => (b.quantity ?? 0) - (a.quantity ?? 0));
					break;
				default:
					this.allItemsData.sort((a, b) => a.itemId - b.itemId);
			}
			this.playerStore.setSortOption(this.sortOption);
		},
		async resfreshInventory(): Promise<void> {
			const items = await InventoryService.getAllItemsData(this.silent);
			this.allItemsData = items.map(i => {
				return {
					...itemList[i.id],
					maxQuantity: i.maxQuantity,
					quantity: i.quantity
				};
			});
			this.sortOption = this.playerStore.getSortOption;
			this.sortItems();
		}
	},
	async mounted(): Promise<void> {
		try {
			await this.resfreshInventory();
		} catch (err) {
			errorHandler.handle(err, this.$toast);
			return;
		}
		EventBus.on('refreshInventory', async () => {
			await this.resfreshInventory();
		});
	},
	unmounted() {
		EventBus.off('refreshInventory');
	}
});
</script>

<style lang="scss" scoped>
.inventory {
	width: 95%;
	table {
		width: 100%;
		margin-top: 10px;
		margin-bottom: 5px;
		tr {
			th {
				background-color: #ddb084;
				color: #874b2e;
				font-size: 10pt;
				font-variant: small-caps;
				padding-left: 5px;
				border-bottom: 1px solid #874b2e;
			}
			&.even {
				background-color: #ddb084;
			}
			&:hover td {
				background-color: #734945;
			}
		}
		td {
			vertical-align: middle;
			padding-top: 3px;
			padding-bottom: 3px;
			height: 34.5px;
		}
	}
}
.wrapperMenu {
	padding-left: 5px;
	padding-right: 5px;
	margin-top: 5px;
	margin-bottom: 5px;
	font-size: 8pt;
	border: 1px dashed rgba(0, 0, 0, 0.1);
	text-align: center;
	cursor: pointer;
	&:hover {
		background-color: #9a4029;
		color: #fce3bc;
	}
}
.hidden {
	max-height: 0;
}
.shown {
	max-height: 54px;
}
.wrapper {
	overflow: hidden;
	transition: max-height 0.2s ease-out;
	padding-left: 5px;
	padding-right: 5px;
	margin-top: 5px;
	margin-bottom: 5px;
	font-size: 8pt;
	.label {
		display: flex;
		justify-content: space-around;
	}

	&.shown {
		overflow: visible;
	}

	.sort-select {
		width: 100%;
	}
}
.name {
	color: white;
	min-width: 163px;
	font-size: 10pt !important;
	line-height: 11pt;
	font-variant: small-caps;
	cursor: help;
	img {
		position: relative;
		margin-right: 5px;
		border: 1px solid #ae6733;
		vertical-align: middle;
	}
	p {
		display: inline-block;
		vertical-align: middle;
		max-width: calc(100% - 45px);
	}
}
.type {
	font-weight: bold;
	text-align: center;
	color: #bc683c;
}
.full {
	color: yellow !important;
	cursor: help;
}
.act {
	padding-left: 5px;
	display: flex;
	align-content: space-evenly;
	align-items: center;
	a {
		height: fit-content;
	}
	img {
		padding-left: 5px;
		padding-right: 5px;
	}
}
.qty {
	color: white;
	font-weight: bold;
	text-align: center;
	padding-left: 4px;
	padding-right: 4px;
	vertical-align: center;
	& > div {
		height: 100%;
		display: flex;
		justify-content: center;
		align-items: center;
	}
}
.off:hover {
	background-color: transparent;
}
.on:hover {
	cursor: pointer;
}
</style>
