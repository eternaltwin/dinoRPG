<template>
	<div class="actions" v-if="dinoz">
		<Resurrect :enabled="resurrect" @close="resurrect = false" />
		<NPCModal v-if="NPCModal" :text="NPCModal" :npcName="npcName" @close="continueMission()" />
		<div class="actions_top">
			<p>{{ $t('layout.action') }}</p>
		</div>
		<div class="action_content">
			<template v-for="d in dinozFullParty" :key="d.id">
				<MissionHUDVue
					v-if="d.missionHUD && d.missionId"
					:missionId="d.missionId"
					:dinozName="d.name"
					:dinozId="d.id"
					@abort="endMission(d.id)"
				/>
			</template>
			<MissionRewardModal v-if="missionReward" :missionReward="missionReward" @close="validateMission()" />
			<Tippy tag="p" theme="small" class="follow" v-if="leaderDinoz" @click="goToLeader()" v-press>
				{{ $t('hud.following') }}
				<template #content>
					{{ $t(`hud.follow`, { leader: leaderDinoz.name }) }}
				</template>
			</Tippy>
			<p class="follow" v-if="dinoz.tournament && dinoz.level >= dinoz.tournament.levelLimit">
				{{ $t('hud.dojoTeam', { max: dinoz.tournament.levelLimit }) }}
			</p>
			<DZDisclaimer
				v-if="dinoz.actions?.some(a => a.name === Action.STOP_REST) && dinoz.life < dinoz.maxLife / 2"
				:content="$t('hud.resting', { hp: hpRegen, min: minutesBeforeHour })"
				timer
			></DZDisclaimer>
			<DZDisclaimer
				v-else-if="dinoz.actions?.some(a => a.name === Action.STOP_REST) && dinoz.life >= dinoz.maxLife / 2"
				:content="$t('hud.restEnd')"
				help
			></DZDisclaimer>
			<DZDisclaimer
				v-else-if="dinoz.unavailableReason !== null && dinoz.unavailableReason !== undefined"
				:content="
					$t(`hud.unavailable.${dinoz.unavailableReason}`, {
						midnightTime: timeUntilMidnight,
						attackTime: attackCountdown,
						unavailableTime: timeUntilAvailable
					})
				"
				help
			></DZDisclaimer>
			<DZFollow v-if="dinoz.actions?.some(a => a.name === Action.FOLLOW)" :key="dinoz.id"></DZFollow>
			<Tippy
				tag="div"
				theme="normal"
				class="action"
				v-for="action in dinoz.actions?.filter(a => a.name !== Action.FOLLOW)"
				:key="action"
				:id="action.imgName"
				@click="launch(action)"
				v-press
			>
				<img :src="getImgURL('icons', action.imgName)" alt="" />
				<p v-if="action.name === 'shop'">{{ $t(`shop.item.${shopNameList[action.prop ?? '']}.name`) }}</p>
				<p v-else-if="action.name === 'npc'">{{ $t(`npc.name.${npcDisplayName(+(action.prop ?? '0'))}`) }}</p>
				<p v-else-if="action.name === 'mission' && mission?.actionType === MissionEnum.FINISH_MISSION">
					{{ $t(`missions.actions.terminate`) }}
				</p>
				<p v-else-if="action.name === 'mission'">{{ $t(`missions.npc.${action.prop}`) }}</p>
				<p v-else>
					{{ action.forDinoz ? `${dinoz.followers.find(f => f.id === action.forDinoz)?.name}: ` : '' }}
					{{ $t(`action.name.${action.name}`) }}
				</p>
				<template #content>
					<h1
						v-if="action.name === 'shop'"
						v-html="formatContent($t(`shop.item.${shopNameList[action.prop ?? '']}.name`))"
					/>
					<h1
						v-else-if="action.name === 'npc'"
						v-html="formatContent($t(`npc.name.${npcDisplayName(+(action.prop ?? '0'))}`))"
					/>
					<h1
						v-else-if="action.name === 'mission' && mission?.actionType === MissionEnum.FINISH_MISSION"
						v-html="formatContent($t(`missions.actions.terminate`))"
					/>
					<h1 v-else-if="action.name === 'mission'" v-html="formatContent($t(`missions.npc.${action.prop}`))" />
					<h1 v-else v-html="formatContent($t(`action.name.${action.name}`))" />
					<p
						v-if="action.name === 'shop'"
						v-html="formatContent($t(`shop.item.${shopNameList[action.prop ?? '']}.description`))"
					/>
					<p v-else-if="action.name === 'npc'" v-html="formatContent($t(`npc.description`))" />
					<p
						v-else-if="action.name === 'mission'"
						v-html="formatContent($t(`missions.tooltip`, { mission: $t(`missions.name.${missionName}`) }))"
					/>
					<p v-else v-html="formatContent($t(`action.description.${action.name}`))" />
				</template>
			</Tippy>
			<DZDisclaimer timer v-if="isSelling" class="selling" :content="$t('toast.isSelling')" />
		</div>
		<GatherRewardModal
			v-if="fastGatherOver && fastGatherResult"
			:rewards="fastGatherResult.rewards"
			:ingredientsAtMaxQuantity="fastGatherResult.ingredientsAtMaxQuantity"
			@close="closeFastGatherModal"
		/>
	</div>
</template>

<script lang="ts">
import { Action, ActionFiche } from '@drpg/core/models/dinoz/ActionList';
import { DinozFiche } from '@drpg/core/models/dinoz/DinozFiche';
import { UnavailableReason } from '@drpg/prisma/enums';
import { GatherType } from '@drpg/core/models/enums/GatherType';
import { ItemEffect } from '@drpg/core/models/enums/ItemEffect';
import { ConditionEnum, RewardEnum } from '@drpg/core/models/enums/Parser';
import { MissionHUD } from '@drpg/core/models/missions/missionHUD';
import { missionNameList, npcList } from '@drpg/core/models/npc/NpcList';
import { Rewarder } from '@drpg/core/models/reward/Rewarder';
import { orderDinozList, toSkillDetails } from '@drpg/core/utils/DinozUtils';
import { getSpecialStat, SpecialStat } from '@drpg/core/utils/getSpecialStat';
import { defineComponent, PropType } from 'vue';
import DZFollow from '../../components/dinoz/DZFollow.vue';
import MissionHUDVue from '../../components/dinoz/MissionHUD.vue';
import MissionRewardModal from '../../components/modal/MissionRewardModal.vue';
import NPCModal from '../../components/modal/NPCModal.vue';
import Resurrect from '../../components/modal/ResurrectModal.vue';
import { itinerantShopNameList, shopNameList } from '../../constants/index.js';
import {
	ClanChampionshipService,
	ClanService,
	DinozService,
	DungeonService,
	FightService,
	MissionService
} from '../../services/index.js';
import { playerStore, sessionStore, useDinozStore } from '../../store/index.js';
import { itemList } from '@drpg/core/models/item/ItemList';
import { errorHandler } from '../../utils/index.js';
import DZDisclaimer from '../common/DZDisclaimer.vue';
import { DigResponse } from '@drpg/core/returnTypes/Dinoz';
import GatherRewardModal from '../modal/GatherRewardModal.vue';
import type { GatherResult } from '@drpg/core/models/gather/gatherResult';

function formatCountdown(remainingMs: number): string {
	const safeSeconds = Math.max(0, Math.floor(remainingMs / 1000));
	const h = Math.floor(safeSeconds / 3600)
		.toString()
		.padStart(2, '0');
	const m = Math.floor((safeSeconds % 3600) / 60)
		.toString()
		.padStart(2, '0');
	const s = (safeSeconds % 60).toString().padStart(2, '0');
	return `${h}:${m}:${s}`;
}

export default defineComponent({
	name: 'DinozActions',
	emits: ['continueMission', 'endMission'],
	data() {
		return {
			shopNameList: shopNameList,
			itinerantShopNameList: itinerantShopNameList,
			resurrect: false as boolean,
			NPCModal: undefined as string | undefined,
			npcName: undefined as string | undefined,
			missionReward: undefined as Rewarder[] | undefined,
			sessionStore: sessionStore(),
			MissionEnum: ConditionEnum,
			digRewards: undefined as DigResponse | undefined,
			Action,
			itinerantName: '' as string,
			playerStore: playerStore(),
			timeUntilMidnight: '',
			timeUntilAvailable: '',
			minutesBeforeHour: 60 - new Date().getMinutes(),
			intervals: [] as number[],
			mission: useDinozStore().getDinoz(+this.$route.params.id)?.missionHUD,
			attackCountdown: 0 as number,
			fastGatherOver: false,
			fastGatherResult: null as GatherResult | null
		};
	},
	components: {
		Resurrect,
		MissionHUDVue,
		NPCModal,
		MissionRewardModal,
		DZDisclaimer,
		DZFollow,
		GatherRewardModal
	},
	props: {
		refreshDinoz: {
			type: Function as PropType<() => Promise<void>>,
			required: true
		}
	},
	methods: {
		computeTimeUntilMidnight() {
			const now = new Date();
			const midnightMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
			this.timeUntilMidnight = formatCountdown(midnightMs - now.getTime());
		},
		computeTimeUntilAvailable() {
			if (this.dinoz && this.dinoz.unavailableUntil) {
				const timeRemainingMs = new Date(this.dinoz.unavailableUntil).getTime() - Date.now();
				this.timeUntilAvailable = formatCountdown(timeRemainingMs);

				if (timeRemainingMs <= 0) {
					this.refreshDinoz();
				}
			}
		},
		computeTimeUntilNextHour() {
			const now = new Date();
			this.minutesBeforeHour = 60 - now.getMinutes();
			if (this.minutesBeforeHour === 0) {
				this.refreshDinoz();
			}
		},
		updateAttackCountdown() {
			const time = useDinozStore().getDinozAttackTimer(this.dinozId);
			if (!time) {
				return;
			}
			this.attackCountdown = time;
			return;
		},
		async launch(action: ActionFiche) {
			if (!this.dinoz) {
				this.$toast.open({
					message: 'Dinoz not found',
					type: 'error'
				});
				return;
			}
			if (action.confirm) {
				const res = await this.$confirm({
					message: this.$t(`action.popupConfirm`, { action: this.$t(`action.name.${action.name}`) }),
					header: this.$t('popup.attention'),
					acceptLabel: this.$t('popup.accept'),
					rejectLabel: this.$t('popup.reject'),
					icon: 'pi pi-trash'
				});
				if (!res) return;
			}
			switch (action.name) {
				case Action.IRMA:
				case Action.IRMAS:
				case Action.ACTION:
					try {
						const toast = await DinozService.useIrma(this.dinozId);
						if (toast.category === ItemEffect.ACTION && toast.value > 0) {
							const message = this.$t(`toast.${toast.category}`, { value: toast.value }, toast.value);
							this.$toast.open({
								message: message,
								type: 'info'
							});
						}
					} catch (e) {
						errorHandler.handle(e, this.$toast);
					}
					await this.refreshDinoz();
					break;
				case Action.LEVEL_UP:
					this.$router.push({
						name: 'Leveling',
						params: { id: this.dinozId.toString() }
					});
					break;
				case Action.SHOP:
					this.$router.push({
						name: 'ItemShopPage',
						params: { name: shopNameList[action.prop as number] }
					});
					break;
				case Action.DEMON_SHOP:
					this.$router.push({
						name: 'DemonShopPage',
						query: { tab: 'sacrifice' }
					});
					break;
				case Action.ITINERANT_SHOP:
					this.$router.push({
						name: 'ItinerantMerchantPage',
						params: { itinerantId: action.prop }
					});
					break;
				case Action.NPC:
					useDinozStore().clearNpc(this.dinozId);
					this.$router.push({
						name: 'NPC',
						params: {
							id: this.dinozId.toString(),
							npc: this.npcDisplayName(action.prop as number)
						}
					});
					break;
				case Action.FIGHT: {
					try {
						const fight = await FightService.processFight(this.dinozId);
						this.sessionStore.setFightResult(fight);

						if (fight.autoReequipped && fight.autoReequipped.length > 0) {
							const itemsStr = fight.autoReequipped
								.map(item => `${item.count}x ${this.$t(`item.name.${itemList[item.itemId].name}`)}`)
								.join(', ');
							this.$toast.open({
								message: this.$t('toast.autoReequipSuccess', { items: itemsStr }),
								type: 'success'
							});
						}
						if (fight.missingReequip && fight.missingReequip.length > 0) {
							const itemsStr = fight.missingReequip
								.map(item => `${item.count}x ${this.$t(`item.name.${itemList[item.itemId].name}`)}`)
								.join(', ');
							this.$toast.open({
								message: this.$t('toast.autoReequipMissing', { items: itemsStr }),
								type: 'warning'
							});
						}

						this.$router.push({
							name: 'Fight',
							params: { dinozId: this.dinozId.toString() }
						});
					} catch (e) {
						errorHandler.handle(e, this.$toast);
					}
					break;
				}
				case Action.RESURRECT:
					this.resurrect = true;
					break;
				case Action.MISSION:
					if (typeof this.dinoz.missionId !== 'number') {
						this.$toast.open({
							message: this.$t('toast.missingData'),
							type: 'error'
						});
						return;
					}
					if (this.mission && this.mission.actionType === ConditionEnum.FINISH_MISSION) {
						this.missionReward = await MissionService.finishMission(this.dinozId.toString(), this.dinoz.missionId);
					} else if (this.mission && this.mission.actionType === ConditionEnum.LAUNCH_FIGHT) {
						try {
							this.npcName = action.prop as string;
							const fight = await MissionService.startFightMission(
								this.dinozId.toString(),
								this.dinoz.missionId,
								action.prop as string
							);
							if (fight.autoReequipped && fight.autoReequipped.length > 0) {
								const itemsStr = fight.autoReequipped
									.map(item => `${item.count}x ${this.$t(`item.name.${itemList[item.itemId].name}`)}`)
									.join(', ');
								this.$toast.open({
									message: this.$t('toast.autoReequipSuccess', { items: itemsStr }),
									type: 'success'
								});
							}
							if (fight.missingReequip && fight.missingReequip.length > 0) {
								const itemsStr = fight.missingReequip
									.map(item => `${item.count}x ${this.$t(`item.name.${itemList[item.itemId].name}`)}`)
									.join(', ');
								this.$toast.open({
									message: this.$t('toast.autoReequipMissing', { items: itemsStr }),
									type: 'warning'
								});
							}
							this.sessionStore.setFightResult(fight);
							this.$router.push({
								name: 'Fight',
								params: { dinozId: this.dinozId.toString() }
							});
						} catch (e) {
							errorHandler.handle(e, this.$toast);
						}
					} else {
						try {
							if (this.mission && 'npcName' in this.mission) {
								const npcName = this.mission.npcName;
								const dialog = await MissionService.interactMission(
									this.dinozId.toString(),
									this.dinoz.missionId,
									action.prop as string
								);
								this.$router.push({
									name: 'NPC',
									params: { id: this.dinozId.toString(), npc: npcName },
									query: { dialog: dialog }
								});
							} else {
								this.npcName = action.prop as string;
								this.NPCModal = await MissionService.interactMission(
									this.dinozId.toString(),
									this.dinoz.missionId,
									action.prop as string
								);
							}
						} catch (e) {
							errorHandler.handle(e, this.$toast);
						}
					}
					break;
				case Action.DIG:
					try {
						this.digRewards = await DinozService.dig(this.dinozId);

						if (this.digRewards.fight) {
							this.sessionStore.setFightResult(this.digRewards.fight);
							this.$router.push({
								name: 'Fight',
								params: { dinozId: this.dinozId.toString() }
							});

							return;
						}

						for (const reward of this.digRewards.rewards) {
							if (reward.rewardType === RewardEnum.GOLD) {
								this.$toast.open({
									message: this.$t(`dig.gold`, { gold: reward.value }),
									type: 'reward'
								});
							} else if (reward.rewardType === RewardEnum.STATUS) {
								this.$toast.open({
									message: this.$t(`dig.status`, {
										item: this.$t(`status.name.${reward.value}`)
									}),
									type: 'success'
								});
							} else if (reward.rewardType === RewardEnum.SCENARIO) {
								if (reward.value === 1 && reward.step === 5) {
									this.$toast.open({
										message: this.$t(`quest.dig_star_found`),
										type: 'info'
									});
								}
							}
						}
					} catch (e) {
						errorHandler.handle(e, this.$toast);
					}
					await this.refreshDinoz();
					break;
				case Action.FISH:
				case Action.CUEILLE:
				case Action.ENERGY:
				case Action.SEEK:
				case Action.HUNT:
				case Action.XMAS:
				case GatherType.HUNT:
				case GatherType.SEEK:
				case GatherType.XMAS:
				case GatherType.TICTAC:
				case GatherType.LABO:
				case GatherType.ANNIV:
				case GatherType.PARTY:
				case Action.DAILY:
					{
						const dId = action.forDinoz ? Number(action.forDinoz) : Number(this.$route.params.id);
						const gType = String(action.name);

						if (this.playerStore.getPlayerOptions.bypassGatheringGrid) {
							await this.handleDirectGathering(dId, gType);
						} else {
							this.$router.push({
								name: 'Gather',
								params: {
									dinozId: dId.toString(),
									type: gType
								}
							});
						}
					}
					break;
				case Action.CONCENTRATE:
					await DinozService.cancelConcentration(this.dinozId);
					await this.refreshDinoz();
					break;
				case Action.MARKET:
					this.$router.push({
						name: 'MarketPage',
						params: { tab: 0 }
					});
					break;
				case Action.FOLLOW: {
					if (!useDinozStore().getDinozList) {
						this.$toast.open({ message: this.$t(`toast.dinozListMissing`), type: 'error' });
						return;
					}
					break;
				}
				case Action.UNFOLLOW: {
					try {
						await DinozService.unfollow(this.dinozId);

						// Refresh followed and following status
						const currentDinozList = useDinozStore().getDinozList;
						if (!currentDinozList) {
							this.$toast.open({ message: this.$t(`toast.dinozListMissing`), type: 'error' });
							return;
						}

						const currentDinoz = currentDinozList.find(dinoz => dinoz.id === this.dinozId);
						if (!currentDinoz || !currentDinoz.leaderId) {
							this.$toast.open({ message: this.$t(`toast.unknownDinoz`), type: 'error' });
							return;
						}

						const currentDinozIndex = currentDinozList.map(d => d.id).indexOf(currentDinoz.id);
						const leaderIndex = currentDinozList.map(d => d.id).indexOf(currentDinoz.leaderId);
						const leaderDinoz = currentDinozList[leaderIndex];

						if (currentDinozIndex > -1 && leaderIndex > -1) {
							currentDinoz.leaderId = null;
							const indexCurrentInFollowers = leaderDinoz.followers.map(d => d.id).indexOf(currentDinoz.id);
							leaderDinoz.followers.splice(indexCurrentInFollowers, 1);
						}

						useDinozStore().setDinozList(orderDinozList(currentDinozList));
					} catch (e) {
						errorHandler.handle(e, this.$toast);
					}
					await this.refreshDinoz();
					break;
				}
				case Action.DISBAND:
					try {
						await DinozService.disband(this.dinozId);

						let currentDinozList = useDinozStore().getDinozList;
						if (!currentDinozList) {
							this.$toast.open({ message: this.$t(`toast.dinozListMissing`), type: 'error' });
							return;
						}

						const currentDinoz = currentDinozList.find(dinoz => dinoz.id === this.dinozId);
						if (!currentDinoz) {
							this.$toast.open({ message: this.$t(`toast.unknownDinoz`), type: 'error' });
							return;
						}

						const previousLeader = currentDinoz.id;
						const followingdinoz = currentDinozList
							.filter(dinoz => dinoz.leaderId === previousLeader && dinoz.id !== previousLeader)
							.map(d => d.id);

						currentDinozList = currentDinozList.map(dinoz => {
							if (dinoz.id === currentDinoz.id) {
								dinoz.followers = [];
							} else if (followingdinoz.includes(dinoz.id)) {
								dinoz.leaderId = null;
							}
							return dinoz;
						});

						useDinozStore().setDinozList(orderDinozList(currentDinozList));
						await this.refreshDinoz();
					} catch (e) {
						errorHandler.handle(e, this.$toast);
					}
					break;
				case Action.CHANGE_LEADER:
					try {
						const followerId = this.dinozId;
						const currentLeader = useDinozStore().getDinozList.find(d => d.id === followerId)?.leaderId;

						if (!currentLeader) {
							this.$toast.open({ message: this.$t(`toast.noFollowers`), type: 'error' });
							return;
						}

						await DinozService.changeLeader(followerId, currentLeader);

						const dinozList = useDinozStore().getDinozList;
						if (!dinozList) {
							this.$toast.open({ message: this.$t(`toast.dinozListMissing`), type: 'error' });
							return;
						}

						useDinozStore().setDinozList(orderDinozList(dinozList));

						this.$toast.open({ message: this.$t(`toast.leaderChanged`), type: 'success' });

						await this.refreshDinoz();
					} catch (e) {
						errorHandler.handle(e, this.$toast);
					}
					break;
				case Action.CONGEL:
					try {
						await DinozService.frozeDinoz(this.dinozId);

						const currentDinoz = useDinozStore().getDinoz(this.dinozId);
						if (!currentDinoz) {
							this.$toast.open({ message: this.$t(`toast.unknownDinoz`), type: 'error' });
							return;
						}
						currentDinoz.unavailableReason = UnavailableReason.frozen;
						useDinozStore().setDinoz(currentDinoz);
						await this.refreshDinoz();
					} catch (e) {
						errorHandler.handle(e, this.$toast);
					}
					break;
				case Action.STOP_CONGEL:
					try {
						await DinozService.unfrozeDinoz(this.dinozId);
						await this.refreshDinoz();
					} catch (e) {
						errorHandler.handle(e, this.$toast);
					}
					break;
				case Action.REST:
					try {
						await DinozService.restDinoz(this.dinozId, true);
						await this.refreshDinoz();
					} catch (e) {
						errorHandler.handle(e, this.$toast);
					}
					break;
				case Action.STOP_REST:
					try {
						await DinozService.restDinoz(this.dinozId, false);
						await this.refreshDinoz();
					} catch (e) {
						errorHandler.handle(e, this.$toast);
					}
					break;
				case Action.REINCARNATION:
					try {
						await DinozService.reincarnate(this.dinozId);
						await this.refreshDinoz();
						this.$toast.open({
							message: this.$t('toast.reincarnation'),
							type: 'info'
						});
					} catch (e) {
						errorHandler.handle(e, this.$toast);
					}
					break;
				case Action.FB_TOURNAMENT:
					this.$router.push({
						name: 'Forcebrute',
						query: { dinozId: this.dinozId }
					});
					break;
				case Action.WAR_DEFEND:
					try {
						await ClanService.addDefenser(this.dinozId);
					} catch (e) {
						errorHandler.handle(e, this.$toast);
					}
					await this.refreshDinoz();
					break;
				case Action.WAR_REMOVE:
					try {
						await ClanService.removeDefender(this.dinozId);
					} catch (e) {
						errorHandler.handle(e, this.$toast);
					}
					await this.refreshDinoz();
					break;
				case Action.CDC_ENTER: {
					const clanId = this.playerStore.getClanId;
					try {
						await ClanChampionshipService.enter(this.dinozId);
					} catch (e) {
						errorHandler.handle(e, this.$toast);
						await this.refreshDinoz();
						return;
					}
					await this.refreshDinoz();
					if (clanId !== undefined) {
						this.$router.push({ name: 'ClanChampionshipMatch', params: { id: clanId } });
					}
					break;
				}
				case Action.CDC_LEAVE:
					try {
						await ClanChampionshipService.leave(this.dinozId);
					} catch (e) {
						errorHandler.handle(e, this.$toast);
					}
					await this.refreshDinoz();
					break;
				case Action.WAR_ATTACK:
					try {
						const fight = await ClanService.attackCastle(this.dinozId);
						const currentDinoz = useDinozStore().getDinoz(this.dinozId);
						if (!currentDinoz) {
							this.$toast.open({ message: this.$t(`toast.unknownDinoz`), type: 'error' });
							return;
						}

						const team = [currentDinoz.id, ...currentDinoz.followers.map(f => f.id)];
						for (const teamKey of team) {
							useDinozStore().setDinozAttackTimer(teamKey);
						}
						this.sessionStore.setFightResult(fight);

						if (fight.autoReequipped && fight.autoReequipped.length > 0) {
							const itemsStr = fight.autoReequipped
								.map(item => `${item.count}x ${this.$t(`item.name.${itemList[item.itemId].name}`)}`)
								.join(', ');
							this.$toast.open({
								message: this.$t('toast.autoReequipSuccess', { items: itemsStr }),
								type: 'success'
							});
						}
						if (fight.missingReequip && fight.missingReequip.length > 0) {
							const itemsStr = fight.missingReequip
								.map(item => `${item.count}x ${this.$t(`item.name.${itemList[item.itemId].name}`)}`)
								.join(', ');
							this.$toast.open({
								message: this.$t('toast.autoReequipMissing', { items: itemsStr }),
								type: 'warning'
							});
						}
						this.$router.push({
							name: 'Fight',
							params: { dinozId: this.dinozId.toString() }
						});
					} catch (e) {
						errorHandler.handle(e, this.$toast);
					}
					await this.refreshDinoz();
					break;
				case Action.DUNGEON_ENTER:
				case Action.DUNGEON:
					try {
						this.sessionStore.setDungeonRun(await DungeonService.enterDungeon(action.prop as string, this.dinozId));
					} catch (e) {
						errorHandler.handle(e, this.$toast);
						return;
					}
					useDinozStore().setDungeonName(this.dinozId, action.prop as string);
					this.$router.push({
						name: 'Dungeon',
						params: { id: action.prop },
						query: { dinozId: this.dinozId }
					});
					break;
				default:
					console.warn(`Unknown action: ${action.name}`);
					break;
			}
		},
		continueMission() {
			this.NPCModal = undefined;
			this.$emit('continueMission');
		},
		endMission(dinozId: number) {
			this.missionReward = undefined;
			const dinozToUpdate = useDinozStore().getDinoz(dinozId) as DinozFiche;
			dinozToUpdate.missionHUD = null;
			dinozToUpdate.missionId = undefined;
			useDinozStore().setDinoz(dinozToUpdate);
			this.$emit('endMission');
		},
		async validateMission() {
			this.missionReward = undefined;
			await this.refreshDinoz();
			await this.$refreshGold();
		},
		npcDisplayName(npcId: number) {
			return Object.values(npcList).find(npc => npc.id === npcId)?.name;
		},
		goToLeader() {
			if (!this.leaderDinoz) return;
			this.$router.push({ name: 'DinozPage', params: { id: this.leaderDinoz.id } });
		},
		async handleDirectGathering(dinozId: number, gatherType: string): Promise<void> {
			try {
				const gridContext = await DinozService.getGatherGrid(dinozId, gatherType);

				if (!gridContext || !gridContext.grid || gridContext.gatherTurn <= 0) {
					this.$toast.open({
						message: this.$t('toast.gatherAlertError'),
						type: 'error'
					});
					return;
				}

				const clickedBox: number[][] = [];
				let availableTurns = gridContext.gatherTurn;

				for (let rowNum = 0; rowNum < gridContext.grid.length; rowNum++) {
					const row = gridContext.grid[rowNum];
					for (let colNum = 0; colNum < row.length; colNum++) {
						if (row[colNum] === 0) {
							clickedBox.push([rowNum, colNum]);
							availableTurns--;

							if (availableTurns === 0) {
								break;
							}
						}
					}
					if (availableTurns === 0) {
						break;
					}
				}

				const result = await DinozService.gatherWithDinoz(dinozId, gatherType, clickedBox);
				if (result && result.rewards) {
					this.fastGatherResult = result;
					this.fastGatherOver = true;

					await this.$refreshGold();
				}

				if (result?.isGridComplete) {
					if (result.goldReward > 0) {
						this.$toast.success(this.$t('toast.finishGrid'));
					} else {
						this.$toast.info(this.$t('toast.dailyGridRewardsFinished'));
					}
				}

				await this.refreshDinoz();
			} catch (e) {
				this.$toast.open({
					message: this.$t('toast.gatherAlertError'),
					type: 'error'
				});
			}
		},
		closeFastGatherModal() {
			this.fastGatherOver = false;
			this.fastGatherResult = null;
		}
	},
	computed: {
		dinozId() {
			return +this.$route.params.id;
		},
		UnavailableReason() {
			return UnavailableReason;
		},
		isSelling() {
			return this.dinoz?.unavailableReason === UnavailableReason.selling;
		},
		hpRegen() {
			const currentDinoz = useDinozStore().getCurrentDinoz;
			if (!currentDinoz) {
				this.$toast.open({
					message: 'Dinoz not found',
					type: 'error'
				});
				return;
			}
			const skills = toSkillDetails(currentDinoz.skills);
			const priest = playerStore().isPriest;
			return (
				getSpecialStat(
					currentDinoz,
					currentDinoz.status.map(s => s.statusId),
					skills,
					SpecialStat.HP_REGEN,
					priest
				)?.value ?? 1
			);
		},
		missionName() {
			if (!this.dinoz) {
				return;
			}
			if (this.dinoz.missionId) {
				return missionNameList[this.dinoz.missionId];
			}
			return undefined;
		},
		storeMission() {
			return useDinozStore().getDinozList.find(dinoz => dinoz.id === this.dinozId)?.missionHUD || null;
		},
		leaderDinoz() {
			if (!this.dinoz) {
				return;
			}
			if (!this.dinoz.leaderId) return;
			return useDinozStore().getDinoz(this.dinoz.leaderId);
		},
		dinoz() {
			return useDinozStore().getDinoz(this.dinozId);
		},
		dinozFullParty() {
			return useDinozStore().getDinozParty(this.dinozId);
		}
	},
	watch: {
		storeMission: function (mission: MissionHUD) {
			this.mission = mission;
		}
	},
	async mounted() {
		const intervalId = window.setInterval(() => this.computeTimeUntilMidnight(), 1000);
		const intervalId2 = window.setInterval(() => this.computeTimeUntilNextHour(), 1000);
		const intervalId3 = window.setInterval(() => this.updateAttackCountdown(), 1000);
		const intervalId4 = window.setInterval(() => this.computeTimeUntilAvailable(), 1000);
		this.intervals.push(intervalId, intervalId2, intervalId3, intervalId4);
	},
	unmounted() {
		this.intervals.forEach(clearInterval);
	}
});
</script>

<style lang="scss" scoped>
.follow {
	padding: 5px 5px 5px 20px;
	background-color: #bc683c;
	background-image: url('../../assets/icons/small_missAct.webp');
	background-position: 5px 8px;
	background-repeat: no-repeat;
	line-height: 10pt;
	overflow: hidden;
	cursor: pointer;
	font-style: italic;
	color: #fce3bc;
	font-size: 9pt;
	align-self: stretch;
}

.actions {
	background:
		url('../../assets/background/banniere_left.webp') no-repeat,
		url('../../assets/background/banniere_right.webp') no-repeat,
		url('../../assets/background/banniere_middle.webp') repeat-x;
	background-position-x: left, right, center;
	background-color: #d19860;
	background-size: auto;
	box-shadow: inset 0 0 1px 2px #d3a76a;
	border-style: hidden solid solid solid;
	border-width: 0 1px 1px 1px;
	border-color: #9f5841;
	//float: left;
	//width: 185px;
	min-height: 90px;
	max-width: 221px;
	color: white;
	display: flex;
	flex-direction: column;
	gap: 0.2rem;

	.action {
		display: flex;
		flex-direction: row;
		align-items: center;
		gap: 0.5rem;
		margin-right: 5px;
		border-radius: 7px;
		font-size: 11pt;
		font-variant: small-caps;
		line-height: 10.5pt;
		font-weight: 700;
		width: 100%;

		&:hover {
			background-color: #9a4029;
			cursor: pointer;

			img {
				outline: 1px solid white;
			}
		}
	}

	.actions_top {
		width: 185px;
		height: 28px;

		p {
			color: white;
			padding-left: 2px;
			font-size: 7.5pt;
			text-shadow: 0.5px 0 1px grey;
			text-transform: uppercase;
			font-family: 'Trebuchet MS', Arial, sans-serif;
			font-weight: bold;
		}
	}

	.action_content {
		margin-bottom: 5px;
		display: flex;
		flex-direction: column;
		align-items: baseline;
		gap: 2px;
		padding-left: 5px;
		padding-right: 5px;
	}
}

@media (max-width: 539px) {
	.actions {
		width: 95%;
		max-width: 100%;

		.action_content {
			display: flex;
			flex-direction: row;
			justify-content: space-between;
			flex-wrap: wrap;
			gap: 0.2rem;

			.action {
				width: 46%;
			}

			.follow {
				width: 100%;
			}
		}
	}
}

.selling {
	margin-right: 1px;
}
</style>
