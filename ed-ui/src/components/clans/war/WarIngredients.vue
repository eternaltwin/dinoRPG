<template>
	<div class="ingredients">
		<Tippy
			theme="normal"
			tag="div"
			v-for="ingredient in ingredients"
			:key="ingredient.ingredientId"
			class="ingredient"
			tabindex="0"
		>
			<img :src="getImgURL('ingredients', nameOf(ingredient.ingredientId))" alt="" />
			<p>x {{ ingredient.quantity }}</p>
			<template #content>
				<h1 v-html="formatContent($t(`ingredients.name.${nameOf(ingredient.ingredientId)}`))" />
				<p v-html="formatContent($t(`ingredients.description.${nameOf(ingredient.ingredientId)}`))" />
			</template>
		</Tippy>
	</div>
</template>

<script setup lang="ts">
import { ingredientList, type Ingredient } from '@drpg/core/models/ingredient/ingredientList';
import type { treasureIngredient } from '@drpg/core/models/clan/clan';

defineProps<{ ingredients: treasureIngredient[] }>();

function nameOf(ingredientId: number): string {
	return ingredientList[ingredientId as Ingredient]?.name ?? '';
}
</script>

<style lang="scss" scoped>
.ingredients {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	gap: 5px;
	margin: 6px 0;
}
.ingredient {
	display: flex;
	gap: 7px;
	align-items: center;
	background-color: #bc683c;
	border-radius: 80% 30px 30px 80%;
	color: white;
	width: 100px;

	p:first-letter {
		font-weight: normal;
		font-size: 75%;
		color: #fce3bc;
	}
}
</style>
