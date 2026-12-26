import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeRequest } from '../helpers/req.js';

vi.mock('../../prisma.js', () => ({
	prisma: {
		clanEvent: { findMany: vi.fn(), findUniqueOrThrow: vi.fn() },
		clanWarRanking: { findMany: vi.fn() },
		clanWar: { findMany: vi.fn() },
		clanWarAssault: { findMany: vi.fn() },
		player: { findMany: vi.fn() }
	}
}));
vi.mock('../../dao/playerDao.js', () => ({ auth: vi.fn() }));
vi.mock('../../dao/clansDao.js', () => ({ WAR_RANKING_ORDER: [] }));

import { Reward } from '@drpg/core/models/reward/RewardList';
import { computeWarHall, getClanWarTitles, getWarHall, getWarRewards } from '../../business/clanWarHallService.js';
import { prisma } from '../../prisma.js';

const p = prisma as any;
const end = new Date('2027-01-31T23:00:00Z');
const hours = (n: number) => new Date(end.getTime() - 100 * 3_600_000 + n * 3_600_000);

const war = (id: string, over = {}) => ({
	id,
	assaultsStartAt: hours(0),
	endsAt: hours(48),
	endReason: 'expiration',
	attacker: { name: 'Red' },
	defender: { name: 'Blue' },
	...over
});
const assault = (warId: string, playerId: string | null, damage: number, over = {}) => ({
	warId,
	playerId,
	playerName: `name-${playerId}`,
	victory: damage > 0,
	damage,
	defenderIds: [],
	...over
});
const ranking = (clanId: number, reputation: number) => ({ clanId, reputation, clan: { name: `Clan ${clanId}` } });

beforeEach(() => {
	vi.resetAllMocks();
	p.clanEvent.findUniqueOrThrow.mockResolvedValue({ endDate: end });
	p.clanWarRanking.findMany.mockResolvedValue([ranking(4, 150.4), ranking(2, 120), ranking(9, 90), ranking(1, 80)]);
	p.clanWar.findMany.mockResolvedValue([]);
	p.clanWarAssault.findMany.mockResolvedValue([]);
	p.player.findMany.mockResolvedValue([]);
});

describe('computeWarHall', () => {
	it('builds the ranking and the records', async () => {
		p.clanWar.findMany.mockResolvedValue([
			war('short', { endsAt: hours(20) }),
			war('held'),
			war('harder', { attacker: { name: 'Green' } }),
			war('forfeited', { endReason: 'forfeit', endsAt: hours(90) }),
			war('destroyed', { endReason: 'castleDestroyed', endsAt: hours(90) }),
			war('quiet', { endsAt: hours(99) })
		]);
		p.clanWarAssault.findMany.mockResolvedValue([
			assault('short', 'a', 30),
			assault('held', 'b', 40),
			assault('harder', 'a', 25),
			assault('harder', 'c', 0, { defenderIds: ['d1', 'd1', 'd2'] }),
			assault('forfeited', 'c', 0, { defenderIds: ['d1', 'gone'] }),
			assault('destroyed', 'c', 0, { defenderIds: ['gone'] }),
			assault('destroyed', 'c', 0, { defenderIds: ['gone'] })
		]);
		p.player.findMany.mockResolvedValue([
			{ id: 'd1', name: 'Dora' },
			{ id: 'd2', name: 'Dan' }
		]);

		expect(await computeWarHall('e1')).toEqual({
			ranking: [
				{ clanId: 4, clanName: 'Clan 4', rank: 1, reputation: 150 },
				{ clanId: 2, clanName: 'Clan 2', rank: 2, reputation: 120 },
				{ clanId: 9, clanName: 'Clan 9', rank: 3, reputation: 90 },
				{ clanId: 1, clanName: 'Clan 1', rank: 4, reputation: 80 }
			],
			longestSiege: { clanName: 'Blue', opponentName: 'Green', warId: 'harder', assaults: 2 },
			biggestAssault: { playerName: 'name-b', clanName: 'Red', warId: 'held', damage: 40 },
			bestAttacker: { playerName: 'name-a', clanName: 'Green', damage: 55 },
			// "gone" repelled more assaults but the player was deleted
			bestDefender: { playerName: 'Dora', repelled: 2 },
			wars: 6,
			assaults: 7
		});
	});

	it('has no record without assault rows', async () => {
		p.clanWar.findMany.mockResolvedValue([war('old', { endReason: null })]);
		expect(await computeWarHall('e1')).toMatchObject({
			longestSiege: null,
			biggestAssault: null,
			bestAttacker: null,
			bestDefender: null,
			wars: 1,
			assaults: 0
		});
	});
});

describe('getWarHall', () => {
	it('uses the saved results, computes the others, and never sends the config', async () => {
		const saved = { ranking: [], wars: 3 };
		const config = JSON.stringify({ rewards: { winner: Reward.WAR1A, podium: null }, warPlaces: [777] });
		p.clanEvent.findMany.mockResolvedValue([
			{ id: 'new', startDate: end, endDate: end, config, results: JSON.stringify(saved) },
			{ id: 'old', startDate: end, endDate: end, config, results: null }
		]);
		const hall = await getWarHall(makeRequest());
		expect(hall[0]).toEqual({
			id: 'new',
			startDate: end,
			endDate: end,
			rewards: { winner: Reward.WAR1A, podium: null, participant: null },
			results: saved
		});
		expect(hall[1].results.ranking).toHaveLength(4);
		expect(JSON.stringify(hall)).not.toContain('777');
		const { where, orderBy } = p.clanEvent.findMany.mock.calls[0][0];
		expect(where.closedAt).toEqual({ not: null });
		expect(orderBy).toEqual({ startDate: 'desc' });
	});

	it('reads the lists of rewards of the former admin form', () => {
		expect(getWarRewards({ rewards: { winner: [Reward.WAR1A, Reward.WAR1B], podium: null } } as any)).toEqual({
			winner: [Reward.WAR1A, Reward.WAR1B],
			podium: [],
			participant: []
		});
	});
});

describe('getClanWarTitles', () => {
	const events = [
		{ id: 'new', endDate: end, results: JSON.stringify({ ranking: [{ clanId: 1, rank: 2 }] }) },
		{ id: 'old', endDate: end, results: null }
	];

	it('gives the ranks 1 to 3 only', async () => {
		p.clanEvent.findMany.mockResolvedValue(events);
		expect(await getClanWarTitles(makeRequest({ params: { clanId: '1' } }))).toEqual([
			{ eventId: 'new', endDate: end, rank: 2 }
		]);
		expect(await getClanWarTitles(makeRequest({ params: { clanId: '4' } }))).toEqual([
			{ eventId: 'old', endDate: end, rank: 1 }
		]);
	});

	it('is empty for an invalid id', async () => {
		expect(await getClanWarTitles(makeRequest({ params: { clanId: 'x' } }))).toEqual([]);
		expect(p.clanEvent.findMany).not.toHaveBeenCalled();
	});
});
