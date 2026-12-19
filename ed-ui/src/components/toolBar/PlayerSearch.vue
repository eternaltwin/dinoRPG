<template>
	<form
		ref="root"
		class="player-search"
		:class="{ inline }"
		role="search"
		v-click-outside="close"
		@submit.prevent="submit()"
	>
		<div class="field">
			<input
				v-model="text"
				type="text"
				role="combobox"
				autocomplete="off"
				maxlength="64"
				:aria-label="$t('topBar.searchPlayer')"
				:aria-expanded="open"
				:aria-controls="listId"
				:aria-activedescendant="active >= 0 ? `${listId}-${active}` : undefined"
				:placeholder="$t('topBar.searchPlayer')"
				@input="onInput()"
				@focus="open = searched !== ''"
				@keydown.down.prevent="move(1)"
				@keydown.up.prevent="move(-1)"
				@keydown.esc="close()"
			/>
			<button type="submit" :aria-label="$t('button.search')" :title="$t('topBar.searchPlayer')">
				<svg focusable="false" aria-hidden="true" viewBox="0 0 24 24">
					<path
						d="M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14"
					></path>
				</svg>
			</button>
		</div>
		<ul
			v-if="open"
			:id="listId"
			role="listbox"
			class="results"
			:style="position"
			:aria-label="$t('topBar.searchPlayer')"
		>
			<li v-if="players.length === 0" class="empty">{{ $t('button.noResults') }}</li>
			<li
				v-for="(player, i) in players"
				:id="`${listId}-${i}`"
				:key="player.id"
				role="option"
				:aria-selected="i === active"
				:class="{ active: i === active }"
				@mouseenter="active = i"
				@mousedown.prevent
				@click="visit(player)"
			>
				{{ player.name }}
			</li>
		</ul>
	</form>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useGameToast } from '../../composables/gameToast';
import { PlayerService } from '../../services';
import { errorHandler } from '../../utils';

/** What the backend asks for. */
const MIN_LENGTH = 3;
const DEBOUNCE_MS = 300;

type FoundPlayer = { id: string; name: string };

const props = defineProps<{
	/** In a menu: the results push what follows, instead of covering the page under the bar. */
	inline?: boolean;
}>();

const router = useRouter();
const toast = useGameToast();

const listId = props.inline ? 'player-search-menu' : 'player-search-bar';
const root = ref<HTMLFormElement | null>(null);
const text = ref('');
/** The search `players` answers. */
const searched = ref('');
const players = ref<FoundPlayer[]>([]);
const open = ref(false);
const active = ref(-1);
/** The bar hides what overflows: the results are placed on the page itself. */
const position = ref<{ top: string; right: string } | undefined>();

let timer: ReturnType<typeof setTimeout> | undefined;
let last = 0;

/** @returns `false` if the answer is of no use: refused, or the text changed meanwhile. */
async function search(): Promise<boolean> {
	clearTimeout(timer);
	const query = text.value.trim();
	const id = ++last;
	if (query.length < MIN_LENGTH) {
		searched.value = '';
		players.value = [];
		open.value = false;
		return false;
	}
	if (query !== searched.value) {
		let found: FoundPlayer[];
		try {
			found = await PlayerService.searchPlayers(query, true);
		} catch (err) {
			if (id === last) errorHandler.handle(err, toast);
			return false;
		}
		if (id !== last) return false;
		players.value = found;
		searched.value = query;
		active.value = -1;
	}
	if (!props.inline && root.value) {
		const box = root.value.getBoundingClientRect();
		position.value = {
			top: `${box.bottom + 6}px`,
			right: `${document.documentElement.clientWidth - box.right}px`
		};
	}
	open.value = true;
	return true;
}

function onInput() {
	last++;
	clearTimeout(timer);
	timer = setTimeout(search, DEBOUNCE_MS);
}

/** Enter goes to the chosen player, or to the one typed in full; otherwise the list says who to choose. */
async function submit() {
	const chosen = players.value[active.value];
	if (open.value && chosen) {
		visit(chosen);
		return;
	}
	if (!(await search())) return;
	const name = text.value.trim().toLowerCase();
	const named = players.value.filter(player => player.name.toLowerCase() === name);
	if (named.length === 1) visit(named[0]);
	else if (players.value.length === 1) visit(players.value[0]);
}

function move(step: number) {
	const count = players.value.length;
	if (!open.value || count === 0) return;
	active.value = active.value < 0 && step < 0 ? count - 1 : (active.value + step + count) % count;
}

function visit(player: FoundPlayer) {
	text.value = '';
	searched.value = '';
	players.value = [];
	close();
	router.push({ name: 'Account', params: { id: player.id } });
}

function close() {
	open.value = false;
	active.value = -1;
}

onBeforeUnmount(() => {
	last++;
	clearTimeout(timer);
});
</script>

<style scoped lang="scss">
.player-search {
	position: relative;
	flex-shrink: 0;
	font-family: arial, sans-serif;
	&.inline {
		width: 100%;
		.field {
			width: auto;
		}
		.results {
			position: static;
			max-width: none;
			margin-top: 4px;
		}
	}
}
.field {
	display: flex;
	align-items: center;
	box-sizing: border-box;
	width: 170px;
	height: 26px;
	border: 1px solid rgb(59, 65, 81);
	border-radius: 4px;
	&:focus-within {
		border-color: rgb(254, 125, 0);
	}
	input {
		flex: 1;
		min-width: 0;
		padding: 0 6px;
		border: none;
		outline: none;
		background: transparent;
		color: rgb(221, 223, 232);
		font: inherit;
		font-size: 1.1rem;
		// The border of the field shows the focus: the ring would be cut by the bar
		&:focus-visible {
			outline: none;
			box-shadow: none;
		}
		&::placeholder {
			color: rgb(150, 153, 168);
		}
	}
	button {
		display: flex;
		padding: 2px 4px;
		border: none;
		background: transparent;
		color: rgb(254, 125, 0);
		cursor: pointer;
		&:hover {
			color: rgb(255, 170, 90);
		}
	}
	svg {
		width: 18px;
		height: 18px;
		fill: currentcolor;
	}
}
.results {
	position: fixed;
	z-index: 101;
	box-sizing: border-box;
	min-width: 170px;
	max-width: 300px;
	max-height: 60vh;
	margin: 0;
	padding: 4px 0;
	overflow-y: auto;
	list-style: none;
	border: 1px solid rgb(59, 65, 81);
	border-radius: 4px;
	background-color: rgb(29, 32, 40);
	box-shadow: 0 4px 10px rgba(0, 0, 0, 0.5);
	color: rgb(221, 223, 232);
	font-size: 1.1rem;
	li {
		padding: 5px 10px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		cursor: pointer;
		&.active {
			background-color: rgba(254, 125, 0, 0.25);
		}
		&.empty {
			cursor: default;
			font-style: italic;
		}
	}
}
</style>
