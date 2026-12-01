<template>
	<div class="tiers">
		<div v-for="(tier, index) in tiers" :key="index" class="tier">
			<div class="tier-header">
				<span class="title">{{ rangeLabel(tier) }}</span>
				<label>
					Du rang
					<input type="number" min="1" v-model.number="tier.fromRank" @change="emitChange" />
				</label>
				<label>
					au rang
					<input
						type="number"
						min="1"
						placeholder="tous les suivants"
						v-model.number="tier.toRank"
						@change="emitChange"
					/>
				</label>
				<button type="button" class="remove" @click="removeTier(index)">Supprimer la tranche</button>
			</div>
			<div v-for="(reward, rewardIndex) in tier.rewards" :key="rewardIndex" class="reward">
				<select v-model.number="reward.item" @change="emitChange">
					<option v-for="item in items" :key="item.itemId" :value="item.itemId">
						{{ $t(`item.name.${item.name}`) }}
					</option>
				</select>
				<input type="number" min="1" v-model.number="reward.quantity" @change="emitChange" />
				<button type="button" class="remove" @click="removeReward(tier, rewardIndex)">✕</button>
			</div>
			<button type="button" @click="addReward(tier)">Ajouter un objet</button>
		</div>
		<button type="button" @click="addTier">Ajouter une tranche</button>
	</div>
</template>

<script lang="ts">
import { defineComponent, PropType } from 'vue';
import { Item, itemList } from '@drpg/core/models/item/ItemList';
import { RankRewardTier } from '@drpg/core/models/reward/rankRewards';

/** Tier being edited: an emptied number input gives '' */
type EditedTier = {
	fromRank: number | '';
	toRank: number | '' | null;
	rewards: { item: Item; quantity: number | '' }[];
};

/**
 * Generic editor of a rank reward grid (see core rankRewards): exclusive tiers by rank or range of ranks, an empty
 * last rank meaning every following rank. Validation is done by the server.
 */
export default defineComponent({
	name: 'RankRewardTiersEditor',
	props: {
		modelValue: { type: Array as PropType<RankRewardTier[]>, required: true }
	},
	emits: ['update:modelValue'],
	data() {
		return {
			tiers: [] as EditedTier[],
			items: Object.values(itemList).sort((a, b) => a.itemId - b.itemId)
		};
	},
	watch: {
		modelValue: {
			immediate: true,
			deep: true,
			handler(value: RankRewardTier[]) {
				// Only reset when the parent sends another grid, not on the echo of our own change
				if (JSON.stringify(value) === JSON.stringify(this.normalized())) return;
				this.tiers = value.map(t => ({ ...t, rewards: t.rewards.map(r => ({ ...r })) }));
			}
		}
	},
	methods: {
		normalized(): RankRewardTier[] {
			return this.tiers.map(t => ({
				fromRank: t.fromRank as number,
				toRank: t.toRank === '' || t.toRank === null ? null : t.toRank,
				rewards: t.rewards.map(r => ({ item: r.item, quantity: r.quantity as number }))
			}));
		},
		emitChange() {
			this.$emit('update:modelValue', this.normalized());
		},
		rangeLabel(tier: EditedTier): string {
			const rank = (n: number) => (n === 1 ? '1er' : `${n}e`);
			if (tier.fromRank === '') return 'Tranche';
			if (tier.toRank === '' || tier.toRank === null) return `${rank(tier.fromRank)} et suivants`;
			if (tier.toRank === tier.fromRank) return rank(tier.fromRank);
			return `Du ${rank(tier.fromRank)} au ${rank(tier.toRank)}`;
		},
		addTier() {
			const last = this.tiers[this.tiers.length - 1];
			const from = !last ? 1 : typeof last.toRank === 'number' ? last.toRank + 1 : Number(last.fromRank) + 1;
			this.tiers.push({ fromRank: from, toRank: from, rewards: [] });
			this.emitChange();
		},
		removeTier(index: number) {
			this.tiers.splice(index, 1);
			this.emitChange();
		},
		addReward(tier: EditedTier) {
			tier.rewards.push({ item: this.items[0].itemId, quantity: 1 });
			this.emitChange();
		},
		removeReward(tier: EditedTier, index: number) {
			tier.rewards.splice(index, 1);
			this.emitChange();
		}
	}
});
</script>

<style lang="scss" scoped>
.tiers {
	display: flex;
	flex-direction: column;
	gap: 10px;
	width: 100%;
}
.tier {
	border: 1px solid #c88f44;
	padding: 8px;
	display: flex;
	flex-direction: column;
	gap: 5px;
}
.tier-header,
.reward {
	display: flex;
	flex-direction: row;
	align-items: center;
	flex-wrap: wrap;
	gap: 8px;
}
.title {
	text-transform: uppercase;
	font-weight: bold;
	min-width: 120px;
}
label {
	color: #710;
	font-size: 9pt;
}
input[type='number'] {
	width: 110px;
	padding: 3px;
	border: 1px solid #c88f44;
	background-color: #f3ca92;
	color: #710;
}
select {
	padding: 3px;
	border: 1px solid #c88f44;
	background-color: #f3ca92;
	color: #710;
}
button {
	align-self: flex-start;
	background-color: #c64e36;
	color: #fffdba;
	border: none;
	padding: 4px 10px;
	cursor: pointer;
	border-radius: 5px;
}
.remove {
	background-color: #8a3a26;
}
</style>
