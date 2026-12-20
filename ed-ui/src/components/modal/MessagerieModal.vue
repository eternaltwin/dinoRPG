<template>
	<dialog ref="messageRef" @close="onClose()">
		<div class="modal">
			<div
				class="menu"
				:class="{
					leftShow: !threadSelected,
					leftHide: threadSelected
				}"
			>
				<div class="tabs" role="tablist">
					<button
						type="button"
						role="tab"
						:aria-selected="!archives"
						:class="{ active: !archives }"
						@click="show(false)"
					>
						{{ $t('social.messages.tab') }}
					</button>
					<button
						type="button"
						role="tab"
						:aria-selected="archives"
						:class="{ active: archives }"
						data-testid="old-messages"
						@click="show(true)"
					>
						<img v-if="notifiedThreads.length > 0" :src="getImgURL('icons', 'small_notif')" alt="" />
						{{ $t('social.messages.archives') }}
					</button>
				</div>
				<div class="actions">
					<div class="title">
						<img :src="getImgURL('icons', 'small_browse_next')" />
						<p>{{ $t('messagerie.actions') }}</p>
					</div>
					<div class="buttons">
						<div
							v-if="!archives && !notice"
							@click="create()"
							v-press
							class="clickable"
							style="box-shadow: 0 0 3px rgba(0, 0, 0, 0.3)"
						>
							<img :src="getImgURL('icons', 'edit')" />
							<span>{{ $t('messagerie.create') }}</span>
						</div>
						<div @click="toggleSearch()" v-press class="clickable" style="box-shadow: 0 0 3px rgba(0, 0, 0, 0.3)">
							<img :src="getImgURL('icons', 'search')" />
							<span>{{ $t('messagerie.research') }}</span>
						</div>
					</div>
				</div>
				<div class="search">
					<div v-if="isSearchVisible">
						<div>
							<label for="conv_list_filter"><img :src="getImgURL('icons', 'search')" class="size-10" /></label>
							<input
								v-model="searchQuery"
								id="conv_list_filter"
								maxlength="64"
								:placeholder="$t('messagerie.search')"
								@input="searchLater()"
							/>
						</div>
					</div>
				</div>
				<div class="threads">
					<div class="title">
						<img :src="getImgURL('icons', 'thread')" />
						<span>{{ $t('messagerie.conversations') }}</span>
					</div>
					<template v-if="archives">
						<div
							class="thread"
							v-for="thread in filteredThreads()"
							:key="thread.id"
							@click="selectThread(thread.id)"
							v-press
							:class="{ selected: thread.id === selectedThreadId }"
						>
							<p class="name" :key="notifiedThreads.length">
								<img v-if="notifiedThreads.includes(thread.id)" :src="getImgURL('icons', 'small_notif')" />
								{{ thread.title }}
							</p>
							<div v-if="thread.createdBy">
								<span>
									<b class="creator">{{ thread.createdBy.name }}</b>
									, {{ thread.participants.length }} {{ $t('messagerie.participants') }},
								</span>
								<span class="date">{{ formatDate(thread.updatedAt.toString()) }}</span>
							</div>
						</div>
						<p v-if="filteredThreads().length === 0" class="none">{{ $t('social.messages.empty') }}</p>
					</template>
					<template v-else>
						<div
							class="thread"
							v-for="thread in etwinThreads"
							:key="thread.id"
							:data-testid="`thread-${thread.id}`"
							@click="selectThread(thread.id)"
							v-press
							:class="{ selected: thread.id === selectedThreadId }"
						>
							<p class="name">
								<img
									v-if="thread.self.unreadCount > 0"
									:src="getImgURL('icons', 'small_notif')"
									:alt="$t('forum.unread')"
								/>
								<img v-if="thread.self.isPinned" :src="getImgURL('icons', 'pin')" :alt="$t('forum.pinned')" />
								{{ thread.title }}
							</p>
							<div>
								<span>{{ participantNames(thread) }}, </span>
								<span class="date">{{ formatDate(thread.lastMessageAt) }}</span>
							</div>
						</div>
						<p v-if="loaded && etwinThreads.length === 0" class="none">{{ $t('social.messages.empty') }}</p>
						<DZButton v-if="etwinThreads.length < etwinCount" size="small" @click="loadThreads(etwinThreads.length)">
							{{ $t('social.messages.more') }}
						</DZButton>
					</template>
				</div>
			</div>
			<div
				class="conversations"
				:class="{
					rightHide: !threadSelected,
					rightShow: threadSelected
				}"
			>
				<DZButton class="mobile" back @click="unselect()">{{ $t('button.return') }}</DZButton>
				<SocialNotice v-if="!archives && notice" :error="notice" @retry="loadThreads()" />
				<template v-else>
					<DZDisclaimer v-if="archives" help content="social.messages.archivesHelp" />
					<DZDisclaimer help v-if="!threadSelected" content="messagerie.disclaimer" />
					<EternaltwinNewThread v-if="creationMode" :key="recipient?.id" :to="recipient" @created="onCreated" />
					<template v-else-if="selectedThreadId && threadSelected">
						<Thread v-if="archives" :thread-id="selectedThreadId" />
						<EternaltwinThreadView v-else :thread-id="selectedThreadId" @read="onRead" @sent="loadThreads()" />
					</template>
				</template>
			</div>
		</div>
		<div class="close" @click="close()" v-press>X</div>
	</dialog>
</template>

<script lang="ts">
import type { MessageThreadMeta } from '@eternaltwin/core/message/message';
import { ThreadsBasic } from '@drpg/core/models/messagerie/threadsBasic';
import { NotificationSeverity } from '@drpg/prisma/enums';
import { defineComponent } from 'vue';
import EventBus from '../../events/index.js';
import { EternaltwinSocialService } from '../../services/index.js';
import { MessagerieService } from '../../services/MessagerieService.js';
import { localStore, playerStore, useEternaltwinStore } from '../../store/index.js';
import DZButton from '../common/DZButton.vue';
import DZDisclaimer from '../common/DZDisclaimer.vue';
import Thread from '../message/Thread.vue';
import EternaltwinNewThread from '../message/EternaltwinNewThread.vue';
import EternaltwinThreadView from '../message/EternaltwinThread.vue';
import SocialNotice from '../social/SocialNotice.vue';
import { errorHandler, handleSocialError, type SocialErrorCode, socialNotice } from '../../utils/index.js';
import { formatDateTime } from '../../utils/formatDateTime';

/** Names shown for a thread before "+ n". */
const MAX_NAMES = 3;

/**
 * The private messages of Eternaltwin and, read only, the conversations written in the game before.
 */
export default defineComponent({
	name: 'messagerie',
	components: { DZDisclaimer, DZButton, Thread, EternaltwinNewThread, EternaltwinThreadView, SocialNotice },
	data() {
		return {
			localStore: localStore(),
			playerStore: playerStore(),
			social: useEternaltwinStore(),
			messageRef: null as HTMLDialogElement | null,
			/** The conversations of the game are displayed, instead of those of Eternaltwin. */
			archives: false,
			threads: [] as ThreadsBasic[],
			etwinThreads: [] as MessageThreadMeta[],
			etwinCount: 0,
			loaded: false,
			/** Last list asked for: an older answer is dropped. */
			listing: 0,
			notice: null as SocialErrorCode | null,
			creationMode: false as boolean,
			recipient: undefined as { id: string; name: string } | undefined,
			threadSelected: false as boolean,
			selectedThreadId: null as string | null,
			isSearchVisible: false,
			searchQuery: '',
			searchTimer: undefined as ReturnType<typeof setTimeout> | undefined
		};
	},
	computed: {
		notifiedThreads(): string[] {
			return this.playerStore.getNotifications
				.filter(n => n.severity === NotificationSeverity.message)
				.map(n => n.message);
		}
	},
	methods: {
		create(recipient?: { id: string; name: string }) {
			this.recipient = recipient;
			this.creationMode = true;
			this.threadSelected = true;
			this.selectedThreadId = null;
		},
		unselect() {
			this.threadSelected = false;
			this.creationMode = false;
			this.selectedThreadId = null;
		},
		async show(archives: boolean) {
			if (archives === this.archives) return;
			this.archives = archives;
			this.searchQuery = '';
			this.unselect();
			await this.load();
		},
		async load() {
			if (!this.archives) return this.loadThreads();
			try {
				this.threads = await MessagerieService.getThreads();
			} catch (err) {
				errorHandler.handle(err, this.$toast);
			}
		},
		/** The threads of Eternaltwin, from the start or after the `offset` first ones. */
		async loadThreads(offset = 0) {
			const listing = ++this.listing;
			try {
				const page = await EternaltwinSocialService.getThreads(this.searchQuery.trim(), offset);
				if (listing !== this.listing) return;
				// A thread may have moved from a page to the other meanwhile
				const before = offset === 0 ? [] : this.etwinThreads.filter(t => !page.items.some(item => item.id === t.id));
				this.etwinThreads = [...before, ...page.items];
				this.etwinCount = page.items.length === 0 ? this.etwinThreads.length : page.count;
				this.loaded = true;
				this.notice = null;
			} catch (err) {
				if (listing !== this.listing) return;
				this.notice = socialNotice(err);
				if (this.notice === null) {
					handleSocialError(err, this.$toast);
				} else {
					// The small screens only show one side: the one that explains
					this.creationMode = false;
					this.threadSelected = true;
				}
			}
		},
		searchLater() {
			clearTimeout(this.searchTimer);
			if (!this.archives) this.searchTimer = setTimeout(() => this.loadThreads(), 300);
		},
		close(): void {
			this.messageRef?.close();
		},
		onClose(): void {
			this.unselect();
			this.isSearchVisible = false;
			this.searchQuery = '';
			this.archives = false;
			this.notice = null;
		},
		selectThread(id: string) {
			this.creationMode = false;
			this.threadSelected = true;
			this.selectedThreadId = id;
			if (this.archives && this.notifiedThreads.includes(id)) {
				// The server marks them as read when it returns the thread
				this.playerStore.setNotifications(
					this.playerStore.getNotifications.filter(n => n.severity !== NotificationSeverity.message || n.message !== id)
				);
			}
		},
		onRead(id: string) {
			const thread = this.etwinThreads.find(t => t.id === id);
			if (thread) thread.self.unreadCount = 0;
			void this.social.loadSummary();
		},
		onCreated(thread: MessageThreadMeta) {
			this.selectThread(thread.id);
			void this.loadThreads();
		},
		participantNames(thread: MessageThreadMeta): string {
			const others = thread.participants
				.filter(({ user, isRemoved }) => !isRemoved && user.id !== this.playerStore.getPlayerId)
				.map(({ user }) => user.displayName.current.value);
			const names = others.slice(0, MAX_NAMES).join(', ');
			return others.length > MAX_NAMES ? `${names} + ${others.length - MAX_NAMES}` : names;
		},
		formatDate(date: string | Date) {
			return formatDateTime(date);
		},
		toggleSearch() {
			this.isSearchVisible = !this.isSearchVisible;
		},
		filteredThreads() {
			if (!this.searchQuery) {
				return this.threads;
			}
			return this.threads.filter(thread => thread.title.toLowerCase().includes(this.searchQuery.toLowerCase()));
		}
	},
	mounted(): void {
		this.messageRef = this.$refs.messageRef as HTMLDialogElement;
		EventBus.on('message', () => {
			this.messageRef?.close();
			this.onClose();
			this.messageRef?.showModal();
			void this.load();
		});
		EventBus.on('messageToPlayer', e => this.create({ id: e.id, name: e.name }));
	}
});
</script>

<style scoped>
dialog {
	background-color: #fff0c5;
	border: 3px solid #cb7c49;
	color: #ffee92;
	max-height: 100%;
	max-width: 90%;
	min-width: 200px;
	outline: 2px solid #000;
	overflow: visible;
	padding: 0;
	width: auto;
	position: fixed;
	top: 2vh;
	bottom: 2vh;
	&::backdrop {
		background: linear-gradient(0deg, rgba(107, 32, 17, 0.2), rgba(107, 32, 17, 0.4) 70%, rgba(0, 0, 0, 0.7));
	}
}
.mobile {
	display: none;
}
.modal {
	display: flex;
	flex-direction: row;
	height: 93vh;
	.menu {
		display: flex;
		flex-direction: column;
		width: 30%;
		padding: 5px;
		gap: 15px;
		.tabs {
			display: flex;
			gap: 2px;
			button {
				flex: 1;
				padding: 6px 4px;
				border: 2px solid rgb(112 67 40);
				background-color: rgb(174 97 57);
				color: #ffee92;
				font: inherit;
				font-size: 12px;
				cursor: pointer;
				&:hover {
					filter: brightness(110%);
				}
				&.active {
					background-color: rgb(112 67 40);
					font-weight: bold;
				}
				img {
					width: 12px;
					height: 12px;
				}
			}
		}
		.none {
			margin: 0;
			padding: 8px;
			font-style: italic;
		}
		.actions {
			background-color: rgb(203 124 73);
			border-color: rgb(112 67 40);
			font-style: italic;
			border-style: solid;
			border-width: 2px;
			padding: 5px;
			.title {
				display: flex;
				background-color: rgb(174 97 57);
				align-items: center;
				gap: 0.75rem;
				padding: 4px;
			}
			.buttons {
				display: flex;
				flex-wrap: nowrap;
				padding: 4px;
				.clickable {
					display: flex;
					box-shadow: rgba(0, 0, 0, 0.3) 0px 0px 3px;
					width: 50%;
					text-align: center;
					gap: 0.5rem;
					align-items: center;
					cursor: pointer;
					padding: 6px;
					&:hover {
						background-color: rgb(174 97 57);
					}
				}
			}
		}
		.threads {
			display: flex;
			flex-direction: column;
			background-color: #cb7c49;
			border-color: #704328;
			border-style: solid;
			border-width: 2px;
			padding-bottom: 4px;
			overflow-y: auto;
			.title {
				display: flex;
				background-color: rgb(174 97 57);
				align-items: center;
				gap: 0.75rem;
				padding: 4px;
			}
			.thread {
				display: flex;
				padding-top: 8px;
				flex-direction: column;
				gap: 3px;
				cursor: pointer;
				transition:
					background-color 0.5s ease,
					box-shadow 0.5s ease;
				&:hover {
					background-color: hsla(0, 0%, 100%, 0.2);
					box-shadow: 0 0 5px rgba(0, 0, 0, 0.5);
					transition:
						background-color 0.5s ease,
						box-shadow 0.5s ease;
				}
				&::after {
					content: ' ';
					border: 1px solid #b37c4a;
				}
				.name {
					padding-left: 3px;
					color: white;
					font-size: 17.6px;
					font-weight: 700;
					font-variant: all-petite-caps;
					overflow: hidden;
					text-overflow: ' [...]';
					white-space: nowrap;
					max-width: calc(100% - 50px);
					img {
						width: 16px;
						height: 16px;
					}
				}
				span {
					padding-left: 3px;
					font-size: 11px;
				}
				.creator {
					color: white;
					margin-right: -3px;
				}
				.date {
					opacity: 0.6;
				}
			}
		}
	}
	.conversations {
		width: 70%;
		padding: 5px;
		scrollbar-width: thin;
		scrollbar-color: rgb(112, 67, 40) rgb(203, 124, 73);
		display: flex;
		flex-direction: column;
		gap: 15px;
	}
}
@media (max-width: 539px) {
	.mobile {
		display: inherit;
		width: 80%;
		align-self: center;
	}
	label {
		width: 40%;
	}
	.modal {
		.leftShow {
			width: 100%;
			transition: transform 0.3s ease-out;
			transform: translateX(0%);
		}
		.leftHide {
			transform: translateX(-100%);
			width: 0;
			opacity: 0;
			padding: 0;
		}
		.rightShow {
			width: 100%;
			display: flex;
			transition: transform 0.3s ease-out;
			transform: translateX(0%);
		}
		.rightHide {
			transform: translateX(100%);
			opacity: 0;
			width: 0%;
			padding: 0;
		}
	}
}
li {
	&.selected {
		background-color: #e6b479;
		border-color: black;
		& b,
		span {
			color: #7e4d2a;
		}
	}
}
.close {
	top: 0;
	right: 0;
	position: absolute;
	color: rgb(185 28 28);
	background-color: rgb(254 215 170);
	border-color: rgb(239 68 68);
	border-width: 2px;
	border-style: solid;
	cursor: pointer;
	padding: 0.25rem 0.75rem;
	font-weight: 800;
	&:hover {
		filter: brightness(120%);
	}
}
</style>
