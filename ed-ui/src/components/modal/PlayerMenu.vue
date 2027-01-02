<template>
	<div class="dz-box player-menu" v-if="loadedPlayer">
		<RouterLink class="playerLink" :to="`/player/${loadedPlayer.id}`">
			{{ $t('playerMenu.title', { player: loadedPlayer.name }) }}
		</RouterLink>
		<EternaltwinIdentity :userId="loadedPlayer.id" compact />
		<div class="grid-menu">
			<a class="link-block" :href="`https://eternaltwin.org/users/${loadedPlayer.id}`" target="_blank">
				<img :src="getImgURL('icons', 'small_eternaltwin')" alt="eternaltwinProfile" /><br />
				{{ $t('playerMenu.gridMenu.pEternal') }}
			</a>
			<a class="link-block" @click="sendMessage()" v-press>
				<img :src="getImgURL('icons', 'mail')" alt="sendMessage" /><br />
				{{ $t('playerMenu.gridMenu.sendMSG') }}
			</a>
			<a v-if="!isMe && !isFriend" class="link-block" data-testid="add-friend" @click="toggleRequest()" v-press>
				<img :src="getImgURL('icons', 'addContact')" alt="" /><br />
				{{ $t(isRequested ? 'social.friends.cancel' : 'playerMenu.gridMenu.addContact') }}
			</a>
		</div>
		<div class="report">
			<p @click="report()" v-press>{{ $t('playerMenu.report.signal') }}</p>
			<p>{{ $t('playerMenu.report.block') }}</p>
			<p v-if="isAdmin" @click="banPlayer" v-press>Ban def user multi</p>
		</div>
		<span class="dashed"></span>
		<div class="profil">
			<div class="profil-info" v-if="loadedPlayer.customText">
				<div class="player-desc" v-html="sanitizeHtml(loadedPlayer.customText)"></div>
			</div>
			<p v-if="!isMe && contactText" class="contact">{{ $t(contactText) }}</p>
		</div>
	</div>
</template>

<script lang="ts">
import { defineComponent } from 'vue';
import { AdminService, PlayerService } from '../../services/index.js';
import { errorHandler, handleSocialError } from '../../utils/index.js';
import EventBus from '../../events/index.js';
import { Player } from '@drpg/prisma';
import { playerStore, useEternaltwinStore } from '../../store';
import { AdminRole } from '@drpg/prisma/enums';
import EternaltwinIdentity from '../social/EternaltwinIdentity.vue';

export default defineComponent({
	name: 'PlayerMenu',
	components: { EternaltwinIdentity },
	data() {
		return {
			loadedPlayer: undefined as undefined | Pick<Player, 'id' | 'name' | 'customText'>,
			social: useEternaltwinStore(),
			sending: false,
			isAdmin: playerStore().getRole === AdminRole.ADMIN
		};
	},
	props: {
		playerId: {
			type: String,
			required: true
		}
	},
	computed: {
		isMe(): boolean {
			return this.playerId === playerStore().getPlayerId;
		},
		isFriend(): boolean {
			return this.social.isFriend(this.playerId);
		},
		isRequested(): boolean {
			return this.social.requested.includes(this.playerId);
		},
		/** Nothing while the friends are unknown. */
		contactText(): string | null {
			if (this.isFriend) return 'social.friends.isFriend';
			if (this.isRequested) return 'social.friends.isRequested';
			return this.social.friends === null ? null : 'playerMenu.contact';
		}
	},
	methods: {
		async toggleRequest() {
			if (!this.loadedPlayer || this.sending) return;
			const { id, name } = this.loadedPlayer;
			this.sending = true;
			try {
				const action = this.isRequested ? 'Cancel' : 'Request';
				const status = await this.social.updateFriend(id, action);
				if (action === 'Request') {
					const key = status === 'Friend' ? 'social.friends.accepted' : 'social.friends.requested';
					this.$toast.open({ message: this.$t(key, { name }), type: 'success' });
				}
			} catch (err) {
				// The page of the friends offers to sign in again
				if (handleSocialError(err, this.$toast) === 'reauthorize') this.$router.push({ name: 'Friends' });
			} finally {
				this.sending = false;
			}
		},
		leave() {
			this.$emit('leavePlayerMenu');
		},
		sendMessage() {
			if (!this.loadedPlayer) return;
			EventBus.emit('message', true);
			EventBus.emit('messageToPlayer', { name: this.loadedPlayer.name, id: this.loadedPlayer.id });
		},
		report() {
			if (!this.loadedPlayer) return;
			EventBus.emit('report', this.loadedPlayer.id);
		},
		async banPlayer() {
			const res: boolean = await this.$confirm({
				message: this.$t('popup.confirmBanAction'),
				header: this.$t('popup.attention'),
				acceptLabel: this.$t('popup.accept'),
				rejectLabel: this.$t('popup.reject'),
				icon: 'pi pi-trash'
			});
			if (res) {
				try {
					await AdminService.banPlayer(this.playerId, 'multi', 'infiniteBan', '');
				} catch (err) {
					errorHandler.handle(err, this.$toast);
					return;
				}
			}
		}
	},
	async mounted() {
		// Without the friends, the player can still be added
		if (!this.isMe && this.social.friends === null) this.social.loadFriends().catch(() => undefined);
		try {
			this.loadedPlayer = await PlayerService.getPlayerMenuInfos(this.playerId);
		} catch (e) {
			errorHandler.handle(e, this.$toast);
			return;
		}
	}
});
</script>

<style lang="scss" scoped>
.player-menu {
	font-size: 10px;
	font-weight: 700;
	border: 1px solid #845a45;
	box-shadow: 0 2px 10px rgba(0, 0, 0, 0.1);
	border-radius: 4px;
	color: #f1e8e6;
	padding: 10px;
	padding-top: 4px;
	position: absolute;
	top: 100%;
	left: 0;
	width: 245px;
	height: auto;
	z-index: 1000;
	.grid-menu {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		margin-top: 7px;
		justify-content: center;
	}
	.report {
		text-align: right;
		color: #f1e8e6;
		cursor: pointer;
		transition: background-color 0.3s;
		font-size: 9px;
		display: flex;
		flex-direction: column;
		& p {
			cursor: pointer;
			transition: color 0.3s;
		}
		& p:hover {
			color: #ff9200;
		}
	}
	.profil {
		display: flex;
		flex-direction: column;
		gap: 10px;
		.profil-info {
			display: flex;
			justify-content: space-between;
			& img {
				width: 50px;
				height: 50px;
				border-radius: 50%;
				position: relative;
				left: 10px;
			}
		}
		.contact {
			margin-top: 2px;
			background-color: #fff;
			color: #c2381a;
			padding: 4px;
			border: 1px solid #ccc;
			border-radius: 4px;
		}
	}
	.dashed {
		border-top: 1px dashed #ff9200;
		margin-top: 2px;
		display: block;
	}
}

.link-block {
	background-color: #79432b;
	font-size: 10px;
	cursor: pointer;
	border-radius: 4px;
	color: #f1e8e6;
	display: inline-block;
	height: 50px;
	margin: 0 1px 1px 0;
	overflow: hidden;
	padding: 5px 0;
	text-align: center;
	text-decoration: none;
	width: 72px;
	& img {
		vertical-align: center;
		width: 16px;
		height: 16px;
	}
	&:hover {
		background-color: #8c5a42;
		color: #f9e0c6;
	}
}

.playerLink {
	padding: 2px 4px;
	margin-left: 12px;
	text-decoration: none;
	font-size: 10px;
	font-weight: 700;
	color: #ffee92;
	display: block;
	text-align: start;
	&:hover {
		background-color: transparent;
		color: #ffe031;
	}
}
.player-desc {
	background-color: #79432b;
	border-radius: 4px;
	color: #fce3bb;
	font-weight: 400;
	font-size: 10px;
	margin-top: 10px;
	padding: 5px;
	word-break: break-word;
	&::before {
		border-bottom: 5px solid #79432b;
		border-left: 5px solid transparent;
		border-right: 5px solid transparent;
		content: ' ';
		display: inline-block;
		height: 0;
		left: 32px;
		margin-top: -9px;
		position: absolute;
		width: 0;
	}
}
</style>
