<template>
	<!-- Read only: the messages are now written on Eternaltwin (EternaltwinThread.vue) -->
	<div id="threadPannel">
		<div class="title">
			<img :src="getImgURL('icons', 'small_browse_next')" />
			<p>{{ $t('messagerie.conversation') }}</p>
		</div>
		<div class="buttons">
			<div class="clickable" @click="refresh()" v-press>
				<img :src="getImgURL('icons', 'refresh')" />
				<p>{{ $t('messagerie.actualizeThread') }}</p>
			</div>
			<div class="clickable" @click="showParticipants = !showParticipants" v-press>
				<img :src="getImgURL('icons', 'player')" />
				<p>{{ $t('messagerie.participantsConv') }}</p>
			</div>
		</div>
		<div id="participants" v-if="showParticipants && myThread">
			<DZUser v-for="user in myThread.participants" :user="user.player" :key="user.player.id" />
		</div>
	</div>
	<div v-if="myThread && myThread.pinnedMessage">
		<Message :message="myThread.pinnedMessage" />
	</div>
	<div id="conversation" v-if="myThread" @scroll="onScroll">
		<Message v-for="message in myThread.messages" :key="message.id" :message="message" />
	</div>
</template>

<script lang="ts">
import { defineComponent } from 'vue';
import { FullThread } from '@drpg/core/models/messagerie/threadsBasic';
import { localStore } from '../../store/index.js';
import Message from './Message.vue';
import { MessagerieService } from '../../services/MessagerieService.js';
import { errorHandler } from '../../utils/index.js';
import DZUser from '../common/DZUser.vue';
import { formatDate } from '../../utils/formatDateTime';

export default defineComponent({
	name: 'Thread',
	props: {
		threadId: { type: String, required: true }
	},
	data() {
		return {
			localStore: localStore(),
			myThread: undefined as undefined | FullThread,
			currentThreadPage: 1,
			showParticipants: false
		};
	},
	components: { DZUser, Message },
	methods: {
		async refresh() {
			try {
				this.myThread = undefined;
				this.myThread = await MessagerieService.getThread(this.threadId);
			} catch (e) {
				errorHandler.handle(e, this.$toast);
			}
		},
		formatDate(dateString: string) {
			return formatDate(dateString);
		},
		onScroll(e) {
			const { scrollTop, offsetHeight, scrollHeight } = e.target;
			if (
				this.myThread &&
				scrollTop + offsetHeight >= scrollHeight &&
				this.myThread.messages.length - 10 * this.currentThreadPage >= 0
			) {
				this.currentThreadPage++;
			}
		}
	},
	watch: {
		async threadId() {
			this.myThread = undefined;
			this.myThread = await MessagerieService.getThread(this.threadId);
		},
		async currentThreadPage() {
			if (this.myThread && this.currentThreadPage > 1) {
				const olderMessages = await MessagerieService.loadMessages(this.myThread.id, this.currentThreadPage);
				this.myThread.messages.push(...olderMessages.messages);
			}
		}
	},
	async mounted() {
		try {
			this.myThread = await MessagerieService.getThread(this.threadId);
		} catch (e) {
			errorHandler.handle(e, this.$toast);
		}
	}
});
</script>

<style scoped lang="scss">
#threadPannel {
	display: flex;
	flex-direction: column;
	background-color: rgb(203 124 73);
	border-color: rgb(112 67 40);
	font-style: italic;
	border-style: solid;
	border-width: 2px;
	//mb-[10px] ml-[-12px] mt-[-18px] flex h-auto w-full flex-col border-2 border-[#704328] bg-[#cb7c49] p-[5px] italic
	.title {
		display: flex;
		background-color: rgb(174 97 57);
		align-items: center;
		gap: 0.75rem;
		padding: 4px;
		max-width: calc(100% - 8px);
	}
	.buttons {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-around;
		padding: 4px;
		gap: 5px;
		.clickable {
			display: flex;
			box-shadow: rgba(0, 0, 0, 0.3) 0px 0px 3px;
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
	#participants {
		display: flex;
		justify-content: space-around;
		//flex justify-around
	}
}
#conversation {
	display: flex;
	flex-direction: column;
	gap: 5px;
	overflow-y: auto;
	//max-height: 90%;
	//height: ;
}
</style>
