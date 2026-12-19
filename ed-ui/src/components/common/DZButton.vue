<template>
	<component
		:is="to ? 'RouterLink' : 'button'"
		v-bind="to ? { to } : { type: 'button' }"
		:aria-disabled="off || undefined"
		:class="{
			'button-component': true,
			[size]: true,
			back,
			off,
			inactive
		}"
	>
		<img v-if="back && size === 'normal'" :src="getImgURL('button', 'button-back-arrow')" alt="" />
		<span class="content">
			<slot />
		</span>
	</component>
</template>

<script lang="ts">
import { defineComponent, type PropType } from 'vue';
import type { RouteLocationRaw } from 'vue-router';

export default defineComponent({
	name: 'DZButton',
	props: {
		/** Page to open: a link is rendered instead of a button, never wrap a DZButton in a RouterLink. */
		to: {
			type: [String, Object] as PropType<RouteLocationRaw>,
			default: undefined
		},
		size: {
			type: String,
			default: 'normal'
		},
		back: {
			type: Boolean,
			default: false
		},
		/** Disabled: greyed out with a forbidden cursor. */
		off: {
			type: Boolean,
			default: false
		},
		/** Unselected tab or toggle: greyed out but still clickable. */
		inactive: {
			type: Boolean,
			default: false
		}
	}
});
</script>

<style lang="scss" scoped>
.button-component {
	position: relative;
	// Reset of the native button
	box-sizing: content-box;
	margin: 0;
	padding: 0;
	border: none;
	background: none;
	font-family: inherit;
	letter-spacing: inherit;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	font-size: 9pt;
	font-variant: small-caps;
	cursor: pointer;
	text-decoration: none;

	&.tiny {
		padding: 2px 4x;
		color: #ffee92;
		font-size: 7.5pt;
		font-variant: normal;
		border: 1px solid #ffee92;
		outline: 1px solid #bc683c;
		background-color: #d65536;
		cursor: pointer;
		display: inline;
		min-width: 60px;
		height: 14px;
		text-align: center;
		text-transform: uppercase;

		&:hover {
			color: white;
			background-color: #b0dd00;
		}
	}

	&.small {
		border-color: #c5482c;
		border-style: double;
		background-clip: padding-box;
		background-color: #c5482c;
		color: #ffee92;
		padding: 2px 4px;
		line-height: 7pt;
		min-height: 28px;

		&:hover {
			background-color: #ffee92;
			color: #c5482c;
		}
	}

	&.normal {
		line-height: 7pt;
		min-width: 95px;
		height: 28px;
		color: #fff1ad;
		background-image: url('../../assets/button/button-left.webp'), url('../../assets/button/button-right.webp'),
			url('../../assets/button/button-middle.webp');
		background-repeat: no-repeat, no-repeat, repeat-x;
		background-position:
			left top,
			right top,
			center top;

		&:hover {
			background-image: url('../../assets/button/button-hover-left.webp'),
				url('../../assets/button/button-hover-right.webp'), url('../../assets/button/button-hover-middle.webp');
			color: white;
		}

		.content {
			display: inline-flex;
			align-items: center;
			gap: 4px;
			padding: 4px 8px;

			&:first-letter {
				color: white;
			}
		}

		&.back {
			margin-left: 15px;

			img {
				position: absolute;
				left: -15px;
				top: 0;
			}
		}
	}

	&.off {
		filter: grayscale(100%);
		cursor: not-allowed;
	}

	&.inactive {
		filter: grayscale(100%);

		&:hover {
			filter: none;
		}
	}
}
</style>
