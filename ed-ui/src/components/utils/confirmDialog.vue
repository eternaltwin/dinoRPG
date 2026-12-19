<template>
	<div v-if="visible" class="simple-confirm-dialog-mask" @click="rejectDialog">
		<div
			ref="dialog"
			class="simple-confirm-dialog dz-box"
			role="alertdialog"
			aria-modal="true"
			aria-labelledby="confirm-dialog-title"
			aria-describedby="confirm-dialog-message"
			tabindex="-1"
			@click.stop
			@keydown.esc.stop.prevent="rejectDialog"
			@keydown.tab="keepFocus"
		>
			<header class="simple-confirm-dialog-header">
				<h3 id="confirm-dialog-title" class="simple-confirm-dialog-title">{{ header }}</h3>
				<!-- For the mouse: the keyboard has Escape and the reject button -->
				<img
					class="simple-confirm-dialog-close"
					:src="getImgURL('icons', 'small_delete')"
					alt=""
					@click="rejectDialog"
				/>
			</header>

			<section class="simple-confirm-dialog-content">
				<i v-if="icon" :class="icon" class="simple-confirm-dialog-icon"></i>
				<p id="confirm-dialog-message" class="simple-confirm-dialog-message">{{ message }}</p>
			</section>

			<footer class="simple-confirm-dialog-footer">
				<DZButton v-if="rejectLabel" class="btn btn-reject" data-testid="confirm-reject" @click="rejectDialog">
					<span class="btn-content">
						<img :src="getImgURL('icons', 'small_delete')" alt="" />
						<span>{{ rejectLabel }}</span>
					</span>
				</DZButton>
				<DZButton class="btn btn-accept" data-testid="confirm-accept" @click="acceptDialog">
					<span class="btn-content">
						<img :src="getImgURL('icons', 'small_right')" alt="" />
						<span>{{ acceptLabel }}</span>
					</span>
				</DZButton>
			</footer>
		</div>
	</div>
</template>

<script lang="ts">
import { getImgURL } from '../../mixin/mixin.js';
import DZButton from '../common/DZButton.vue';

interface DialogInstance {
	previousFocus: HTMLElement | null;
	$refs: { dialog?: HTMLElement };
	$nextTick: () => Promise<void>;
	focusables: () => HTMLElement[];
}

export default {
	components: {
		DZButton
	},
	name: 'confirmDialog',
	emits: [
		'update:visible', // Pour le support de v-model:visible
		'confirm', // Quand l'utilisateur confirme
		'reject' // Quand l'utilisateur annule
	],
	data() {
		return {
			/** Element to give the focus back to. */
			previousFocus: null as HTMLElement | null,
			isDialogOpen: false,
			currentMessage: '',
			currentHeader: '',
			// Stocker les fonctions de callback pour l'acceptation et le rejet
			resolveCallback: null,
			rejectCallback: null,
			getImgURL
		};
	},
	props: {
		visible: Boolean,
		header: String,
		message: String,
		icon: String,
		acceptLabel: String,
		rejectLabel: String,
		onConfirm: Function,
		onReject: Function
	},
	watch: {
		async visible(this: DialogInstance, visible: boolean) {
			if (visible) {
				this.previousFocus = document.activeElement as HTMLElement | null;
				await this.$nextTick();
				// The reject button comes first: a key pressed by mistake confirms nothing
				(this.focusables()[0] ?? this.$refs.dialog)?.focus();
			} else {
				this.previousFocus?.focus?.();
				this.previousFocus = null;
			}
		}
	},
	methods: {
		focusables(this: DialogInstance): HTMLElement[] {
			return [...(this.$refs.dialog?.querySelectorAll<HTMLElement>('button') ?? [])];
		},
		/** Tab stays in the dialog: the page behind it cannot be used. */
		keepFocus(this: DialogInstance, event: KeyboardEvent) {
			const focusables = this.focusables();
			const edge = event.shiftKey ? focusables[0] : focusables[focusables.length - 1];
			if (focusables.length > 0 && document.activeElement !== edge) return;
			event.preventDefault();
			(event.shiftKey ? focusables[focusables.length - 1] : focusables[0])?.focus();
		},
		acceptDialog() {
			if (this.onConfirm) {
				this.onConfirm();
			}
		},
		rejectDialog() {
			if (this.onReject) {
				this.onReject();
			}
		}
	}
};
</script>

<style scoped>
.simple-confirm-dialog-mask {
	position: fixed;
	top: 0;
	left: 0;
	width: 100%;
	height: 100%;
	background-color: rgba(0, 0, 0, 0.4);
	display: flex;
	justify-content: center;
	align-items: center;
	z-index: 1000;
}

.simple-confirm-dialog {
	width: 90%;
	max-width: 400px;
	overflow: hidden;
}

.simple-confirm-dialog-header {
	display: flex;
	justify-content: space-between;
	align-items: center;
	padding-left: 24px;
	padding-right: 6px;
	margin-top: 1px;
}

.simple-confirm-dialog-close {
	cursor: pointer;
}

.simple-confirm-dialog-content {
	padding: 1rem;
	display: flex;
	align-items: center;
	gap: 1rem;
	color: #fdf1c4;
}

.simple-confirm-dialog-icon {
	font-size: 1.5rem;
	color: orange;
}

.simple-confirm-dialog-footer {
	padding: 1rem;
	display: flex;
	justify-content: flex-end;
	gap: 0.5rem;
}

.btn-content {
	display: flex;
	align-items: center;
	gap: 0.5rem;
}
</style>
