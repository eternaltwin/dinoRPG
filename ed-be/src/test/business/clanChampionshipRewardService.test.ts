import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../context.js', () => ({ LOGGER: { log: vi.fn(), error: vi.fn() } }));
vi.mock('../../dao/playerItemDao.js', () => ({ increaseItemQuantities: vi.fn() }));
vi.mock('../../dao/rankRewardDao.js', () => ({ getRankRewardTiers: vi.fn() }));
vi.mock('../../utils/server/announcer.js', () => ({ checkAnnounce: vi.fn() }));
vi.mock('../../business/serverEventService.js', () => ({ sendSseMessageToUserInChannel: vi.fn() }));

import { DEFAULT_CHAMPIONSHIP_ITEM_TIERS } from '@drpg/core/models/clan/clanChampionshipRewards';
import { getRankRewardTiers } from '../../dao/rankRewardDao.js';
import { ClanChampionshipEventConfig } from '@drpg/core/models/clan/clanEventConfig';
import { RewardEnum } from '@drpg/core/models/enums/Parser';
import { Reward, rewardList } from '@drpg/core/models/reward/RewardList';
import { ClanEventType, PantheonMotif, RankRewardScope } from '@drpg/prisma';
import { increaseItemQuantities } from '../../dao/playerItemDao.js';
import { checkAnnounce } from '../../utils/server/announcer.js';
import { sendSseMessageToUserInChannel } from '../../business/serverEventService.js';
import { announceChampionshipRewards, payChampionshipRewards } from '../../business/clanChampionshipRewardService.js';

const tx = {
	clanMember: { findMany: vi.fn() },
	log: { createMany: vi.fn() },
	playerReward: { findMany: vi.fn(), createMany: vi.fn() },
	notification: { createManyAndReturn: vi.fn() },
	$executeRaw: vi.fn()
};

const config = (epicRewards?: ClanChampionshipEventConfig['epicRewards']): ClanChampionshipEventConfig => ({
	eventType: ClanEventType.championship,
	places: [],
	registrationEnd: '2026-11-23T00:00:00.000Z',
	phase: 'running',
	rounds: 2,
	epicRewards
});
const reg = (clanId: number | null) => ({ clanId, clanName: `Clan ${clanId}`, byeRounds: [] });
const match = (home: number, away: number, homeScore: number, awayScore: number) => ({
	homeClanId: home,
	awayClanId: away,
	homeClanName: `Clan ${home}`,
	awayClanName: `Clan ${away}`,
	homeScore,
	awayScore,
	status: 'finished' as const
});

beforeEach(() => {
	vi.resetAllMocks();
	tx.clanMember.findMany.mockResolvedValue([
		{ playerId: 'p1', clanId: 1 },
		{ playerId: 'p2', clanId: 1 },
		{ playerId: 'p3', clanId: 2 }
	]);
	tx.playerReward.findMany.mockResolvedValue([]);
	vi.mocked(getRankRewardTiers).mockResolvedValue(DEFAULT_CHAMPIONSHIP_ITEM_TIERS);
	tx.notification.createManyAndReturn.mockImplementation(async ({ data }: any) =>
		data.map((d: any, i: number) => ({ id: `n${i}`, ...d }))
	);
});

describe('payChampionshipRewards', () => {
	it('gives each member of each participating clan the items of its rank', async () => {
		await payChampionshipRewards(tx as any, 'ev-1', config(), [reg(1), reg(2), reg(null)], [match(1, 2, 10, 0)]);

		expect(tx.clanMember.findMany).toHaveBeenCalledWith({
			where: { clanId: { in: [1, 2] } },
			select: { playerId: true, clanId: true }
		});
		const grants = vi.mocked(increaseItemQuantities).mock.calls[0][0];
		expect(getRankRewardTiers).toHaveBeenCalledWith(RankRewardScope.clanChampionship, 'ev-1', tx);
		const first = DEFAULT_CHAMPIONSHIP_ITEM_TIERS[0].rewards.map(i => ({ itemId: i.item, quantity: i.quantity }));
		const second = DEFAULT_CHAMPIONSHIP_ITEM_TIERS[1].rewards.map(i => ({ itemId: i.item, quantity: i.quantity }));
		expect(grants).toEqual([
			...first.map(g => ({ playerId: 'p1', ...g })),
			...first.map(g => ({ playerId: 'p2', ...g })),
			...second.map(g => ({ playerId: 'p3', ...g }))
		]);
		expect(tx.log.createMany.mock.calls[0][0].data[0].values[2]).toBe('clan_championship_ev-1');
		expect(tx.playerReward.createMany).not.toHaveBeenCalled();
		expect(tx.notification.createManyAndReturn.mock.calls[0][0].data).toHaveLength(3);
	});

	it('grants the epic rewards added up, skipping the ones already owned', async () => {
		tx.playerReward.findMany.mockResolvedValue([{ playerId: 'p2', rewardId: Reward.CH1X1B }]);
		const payout = await payChampionshipRewards(
			tx as any,
			'ev-1',
			config({ winner: Reward.CH1X1A, top5: Reward.CH1X1B, participant: null }),
			[reg(1), reg(2)],
			[match(1, 2, 10, 0)]
		);

		expect(tx.playerReward.createMany.mock.calls[0][0]).toEqual({
			data: [
				{ playerId: 'p1', rewardId: Reward.CH1X1A },
				{ playerId: 'p1', rewardId: Reward.CH1X1B },
				{ playerId: 'p2', rewardId: Reward.CH1X1A },
				{ playerId: 'p3', rewardId: Reward.CH1X1B }
			],
			skipDuplicates: true
		});
		expect(payout.epics).toHaveLength(4);
		const notified = tx.notification.createManyAndReturn.mock.calls[0][0].data;
		const p2 = JSON.parse(notified.find((n: any) => n.playerId === 'p2').message);
		const p2Epics = p2.filter((r: any) => r.rewardType === RewardEnum.EPIC).map((r: any) => r.value);
		// CH1X1A and CH1X1B are displayed: p2 is told only about the one granted
		expect(p2Epics).toEqual([Reward.CH1X1A]);
		expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
	});

	it('pays nothing without participating clan', async () => {
		const payout = await payChampionshipRewards(tx as any, 'ev-1', config(), [reg(null)], []);
		expect(payout).toEqual({ notifications: [], epics: [] });
		expect(tx.clanMember.findMany).not.toHaveBeenCalled();
	});
});

describe('announceChampionshipRewards', () => {
	it('pushes the notifications and announces only the announced epic rewards', async () => {
		vi.mocked(sendSseMessageToUserInChannel).mockResolvedValue(undefined as any);
		const announced = Object.values(rewardList).find(r => r.announced)!.id as Reward;
		const silent = Object.values(rewardList).find(r => !r.announced)!.id as Reward;
		await announceChampionshipRewards({
			notifications: [{ id: 'n1', playerId: 'p1' } as any],
			epics: [
				{ playerId: 'p1', rewardId: announced },
				{ playerId: 'p1', rewardId: silent }
			]
		});
		expect(sendSseMessageToUserInChannel).toHaveBeenCalledTimes(1);
		expect(checkAnnounce).toHaveBeenCalledTimes(1);
		expect(checkAnnounce).toHaveBeenCalledWith(PantheonMotif.epic, 'p1', announced);
	});
});
