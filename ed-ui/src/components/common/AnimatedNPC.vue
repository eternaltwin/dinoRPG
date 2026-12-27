<template>
	<img v-if="imageUrl" class="npc" :src="imageUrl" :alt="label" />
	<canvas v-else ref="canvas" class="npc" role="img" :aria-label="label" :width="size" :height="size" />
</template>

<script lang="ts">
import type { NpcLook } from '@drpg/core/models/npc/NpcLook';
import { defineComponent, markRaw, type PropType } from 'vue';
import { getNpcImageUrl, getNpcMovieUrl } from '../../utils/npc/assets';
import { NpcPlayer } from '../../utils/npc/player';

/** Size of the portrait on the page. */
const SIZE = 100;

export default defineComponent({
	name: 'AnimatedNPC',
	props: {
		/** Name of the file in `assets/npc`. */
		name: { type: String, required: true },
		/** Name of the NPC, for screen readers. */
		label: { type: String, required: true },
		look: { type: Object as PropType<NpcLook>, default: () => ({}) }
	},
	data() {
		return {
			// Past twice the size, the filters cost more than they show
			size: SIZE * Math.min(2, Math.max(1, window.devicePixelRatio)),
			player: undefined as NpcPlayer | undefined
		};
	},
	computed: {
		imageUrl(): string | undefined {
			return getNpcImageUrl(this.name);
		},
		/** The look is a new object at each step: only its content tells whether the animation starts again. */
		lookKey(): string {
			return `${this.look.frame}/${this.look.background}`;
		}
	},
	watch: {
		// Once the canvas of the new NPC is there
		name: { flush: 'post', handler: 'load' },
		lookKey() {
			this.player?.setLook(this.look);
		}
	},
	mounted() {
		this.load();
	},
	beforeUnmount() {
		this.player?.pause();
		this.player = undefined;
	},
	methods: {
		async load(): Promise<void> {
			this.player?.pause();
			this.player = undefined;
			const { name, lookKey } = this;
			const canvas = this.$refs.canvas as HTMLCanvasElement | undefined;
			if (this.imageUrl || !canvas) return;
			try {
				const url = getNpcMovieUrl(name);
				if (!url) throw new Error(`No animation for the NPC ${name}`);
				const player = await NpcPlayer.load(canvas, url, this.look);
				// The page may have changed in the meantime
				if (name !== this.name || !canvas.isConnected) return;
				this.player = markRaw(player);
				if (lookKey !== this.lookKey) player.setLook(this.look);
				if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) player.play();
			} catch (error) {
				// The dialog goes on without the portrait
				console.error(error);
			}
		}
	}
});
</script>

<style lang="scss" scoped>
.npc {
	display: block;
	float: right;
	position: relative;
	width: 100px;
	height: 100px;
	border: 1px solid #ffe044;
	background-color: #9a4029;
	padding: 1px;
}
</style>
