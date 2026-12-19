<template>
	<div class="equip">
		<template v-for="(item, index) in getInventory" :key="index">
			<Tippy
				@click="!readonly && unequip(item)"
				v-press
				:class="{ readonly }"
				theme="normal"
				tag="img"
				v-if="item"
				:src="getImgURL('item', `item_${itemList[item].name}`)"
				:alt="itemList[item].name"
			>
				<template #content>
					<h1 v-html="formatContent($t(`item.name.${itemList[item].name}`))" />
					<p v-html="formatContent($t(`item.description.${itemList[item].name}`))" />
				</template>
			</Tippy>
			<Tippy theme="small" tag="img" v-else :src="getImgURL('item', `item_empty`)" alt="empty">
				<template #content>
					<p v-html="formatContent($t(`item.empty`))" />
				</template>
			</Tippy>
		</template>
	</div>
</template>

<script lang="ts">
import { defineComponent, type PropType } from 'vue';
import { itemList } from '@drpg/core/models/item/ItemList';
import { errorHandler } from '../../utils';
import { InventoryService } from '../../services';
import EventBus from '../../events/index.js';
import { useDinozStore } from '../../store';

export default defineComponent({
	name: 'DinozEquip',
	props: {
		// Dinoz to show. Defaults to the current one, whose id is in the route (dinoz page).
		dinozId: { type: Number, default: undefined },
		// Equipment of a dinoz the player does not own (clan championship): shown read only
		items: { type: Array as PropType<number[]>, default: undefined },
		maxItems: { type: Number, default: undefined }
	},
	computed: {
		itemList() {
			return itemList;
		},
		readonly(): boolean {
			return this.items !== undefined;
		},
		getInventory(): number[] {
			if (this.items !== undefined) {
				return this.items.concat(new Array(Math.max(0, (this.maxItems ?? 0) - this.items.length)).fill(undefined));
			}
			const store = useDinozStore();
			const dinoz =
				this.dinozId === undefined ? store.getCurrentDinoz : store.getDinozList.find(d => d.id === this.dinozId);
			if (!dinoz) return [];
			const placesToFill: number = dinoz.maxItems - dinoz.items.length;
			return dinoz.items.concat(new Array(placesToFill).fill(undefined));
		}
	},
	methods: {
		async unequip(itemId: number) {
			const dinozId = this.dinozId ?? parseInt(this.$route.params.id as string);
			try {
				const items = await InventoryService.equipInventoryItem(dinozId, itemId, false);
				useDinozStore().setItems(
					dinozId,
					items.map(item => item.itemId)
				);
				EventBus.emit('refreshInventory', true);
			} catch (error) {
				errorHandler.handle(error, this.$toast);
				return;
			}
		}
	}
});
</script>

<style lang="scss" scoped>
.equip {
	grid-area: equip;
	align-self: center;
	justify-self: center;
	width: 83px;
	height: 115px;
	background: url('../../assets/background/equipment_box.webp') no-repeat;
	display: flex;
	flex-wrap: wrap;
	row-gap: 3px;
	column-gap: 3px;
	padding-top: 23px;
	padding-left: 17px;
	align-items: self-start;
	align-content: flex-start;

	img {
		object-fit: contain;
		width: auto;
		height: auto;
		max-width: 100%;
		max-height: 100%;
		&:hover:not(.readonly) {
			outline: 1px solid white;
			cursor: pointer;
		}
	}
}
</style>
