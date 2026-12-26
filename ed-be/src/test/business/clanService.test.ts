import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeRequest } from '../helpers/req.js';
import { ClanRankingType } from '@drpg/core/models/rankings/clanRanking';
import { ClanMemberRight } from '@drpg/core/models/enums/ClanMemberRight';
import { CLAN_JOIN_MONEY } from '@drpg/core/constants';

vi.mock('../../dao/clansDao.js', () =>
	Object.fromEntries(
		[
			'acceptPlayerJoinRequest',
			'clanJoinRequest',
			'createClanPageRequest',
			'createClanRequest',
			'deleteClanPageRequest',
			'donateIngredientsToClan',
			'deleteClanRequest',
			'denyPlayerJoinRequest',
			'excludeClanMemberRequest',
			'getAllClansRequest',
			'getClanBannerRequest',
			'getClanHistoryCountRequest',
			'getClanHistoryRequest',
			'getClanMemberByPlayer',
			'getClanMemberRequest',
			'getClanMembersListRequest',
			'getClanMessagesCountRequest',
			'getClanMessagesRequest',
			'getClanPageRequest',
			'getClanPagesListRequest',
			'getClanRequestPrivate',
			'getClanRequestPublic',
			'getEventRankingClansRequest',
			'getFullClanTreasure',
			'getPlayerJoinListRequest',
			'getPlayerJoinRequest',
			'getRankingClansRequest',
			'getRankingWarClansRequest',
			'joinClanRequest',
			'leaveClanSelfRequest',
			'playerHasRightRequest',
			'searchClansByName',
			'searchClansByNameRequest',
			'updateClanBannerRequest',
			'updateClanContribution',
			'updateClanLanguagesRequest',
			'updateClanLeader',
			'updateClanMemberRequest',
			'updateClanPageRequest',
			'updateClanTreasure',
			'upsertClanIngredients'
		].map(m => [m, vi.fn()])
	)
);
vi.mock('../../dao/clanMessageDao.js', () => ({ getDataForMessageDeletion: vi.fn() }));
vi.mock('../../dao/notificationDao.js', () => ({ createNotification: vi.fn() }));
vi.mock('../../dao/playerDao.js', () => ({
	addMoney: vi.fn(),
	auth: vi.fn(),
	removeMoney: vi.fn(),
	isPlayerLeaderOfClanRequest: vi.fn(),
	getPlayerId: vi.fn()
}));
vi.mock('../../dao/playerIngredientDao.js', () => ({
	decreaseIngredientQuantity: vi.fn(),
	getAllIngredientsDataRequest: vi.fn()
}));
vi.mock('../../business/clanEventService.js', () => ({
	findActiveWarEvent: vi.fn(),
	isClanRosterLockedByWar: vi.fn()
}));
vi.mock('../../utils/server/translate.js', () => ({ default: (k: string) => k }));
vi.mock('../../context.js', () => ({ LOGGER: { error: vi.fn(), log: vi.fn() } }));
vi.mock('../../business/playerService.js', () => ({
	canCreateClan: vi.fn(),
	canJoinClan: vi.fn(),
	isPlayerLeaderOfClan: vi.fn()
}));
vi.mock('../../prisma.js', () => ({
	prisma: { clanMember: { findUnique: vi.fn() }, clanHistory: { create: vi.fn() } }
}));
vi.mock('../../business/clanChampionshipMatchService.js', () => ({ removePlayerFromBoards: vi.fn() }));
vi.mock('../../business/serverEventService.js', () => ({ kickPlayerFromWsChannels: vi.fn() }));
vi.mock('@drpg/core/models/event/Events', () => ({ currentEvents: vi.fn() }));

import { currentEvents } from '@drpg/core/models/event/Events';
import { kickPlayerFromWsChannels } from '../../business/serverEventService.js';
import * as clansDao from '../../dao/clansDao.js';
import { getDataForMessageDeletion } from '../../dao/clanMessageDao.js';
import { createNotification } from '../../dao/notificationDao.js';
import * as playerDao from '../../dao/playerDao.js';
import { getAllIngredientsDataRequest } from '../../dao/playerIngredientDao.js';
import { prisma } from '../../prisma.js';
import { LOGGER } from '../../context.js';
import { removePlayerFromBoards } from '../../business/clanChampionshipMatchService.js';
import { findActiveWarEvent, isClanRosterLockedByWar } from '../../business/clanEventService.js';
import { canCreateClan, canJoinClan, isPlayerLeaderOfClan } from '../../business/playerService.js';
import * as svc from '../../business/clanService.js';

const req = (params = {}, body = {}, file?: unknown) => makeRequest({ params, body, file } as never);

const auth = { id: 'p1', name: 'Bob', clanId: 1 };

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(playerDao.auth).mockResolvedValue(auth as never);
	vi.mocked(clansDao.playerHasRightRequest).mockResolvedValue(true as never);
	vi.mocked(currentEvents).mockReturnValue([{ name: 'evt', season: 2026 }] as never);
	vi.mocked(isClanRosterLockedByWar).mockResolvedValue(false);
	vi.mocked(findActiveWarEvent).mockResolvedValue({ id: 'war' } as never);
});

describe('listing & search', () => {
	it('getAllClans', async () => {
		vi.mocked(clansDao.getAllClansRequest).mockResolvedValue([{ id: 1 }] as never);
		expect(await svc.getAllClans(req({ page: '1' }))).toEqual([{ id: 1 }]);
	});
	it('getRankingClans by type', async () => {
		vi.mocked(clansDao.getRankingClansRequest).mockResolvedValue(['t'] as never);
		vi.mocked(clansDao.getEventRankingClansRequest).mockResolvedValue(['e'] as never);
		vi.mocked(clansDao.getRankingWarClansRequest).mockResolvedValue(['w'] as never);
		expect(await svc.getRankingClans(req({ page: '1', type: ClanRankingType.TREASURE }))).toEqual(['t']);
		expect(await svc.getRankingClans(req({ page: '1', type: ClanRankingType.EVENT }))).toEqual(['e']);
		expect(clansDao.getEventRankingClansRequest).toHaveBeenCalledWith(1, 'evt', 2026);
		expect(await svc.getRankingClans(req({ page: '1', type: ClanRankingType.WAR }))).toEqual(['w']);
		expect(await svc.getRankingClans(req({ page: '1', type: 'other' }))).toEqual(['t']);
	});
	it('getRankingClans EVENT returns an empty list when no seasonal event is active', async () => {
		vi.mocked(currentEvents).mockReturnValue([]);
		await expect(svc.getRankingClans(req({ page: '1', type: ClanRankingType.EVENT }))).resolves.toEqual([]);
		expect(clansDao.getEventRankingClansRequest).not.toHaveBeenCalled();
	});
	it('getRankingClans EVENT passes the active event name and season', async () => {
		vi.mocked(currentEvents).mockReturnValue([{ name: 'halloween', season: 2025 }] as never);
		vi.mocked(clansDao.getEventRankingClansRequest).mockResolvedValue(['e'] as never);
		expect(await svc.getRankingClans(req({ page: '2', type: ClanRankingType.EVENT }))).toEqual(['e']);
		expect(clansDao.getEventRankingClansRequest).toHaveBeenCalledWith(2, 'halloween', 2025);
	});
	it('searchClanByName and searchClans', async () => {
		vi.mocked(clansDao.searchClansByNameRequest).mockResolvedValue([{ id: 1 }] as never);
		vi.mocked(clansDao.searchClansByName).mockResolvedValue([{ id: 2 }] as never);
		expect(await svc.searchClanByName(req({ name: 'x', page: '1' }))).toEqual([{ id: 1 }]);
		expect(await svc.searchClans(req({ name: 'x' }))).toEqual([{ id: 2 }]);
	});
	it('getClan private and public', async () => {
		vi.mocked(clansDao.getClanRequestPrivate).mockResolvedValue({ id: 1, priv: true } as never);
		vi.mocked(clansDao.getClanRequestPublic).mockResolvedValue({ id: 2, priv: false } as never);
		expect(await svc.getClan(req({ id: '1' }))).toEqual({ id: 1, priv: true });
		expect(await svc.getClan(req({ id: '2' }))).toEqual({ id: 2, priv: false });
	});
	it('getClanMembers', async () => {
		vi.mocked(clansDao.getClanMembersListRequest).mockResolvedValue([{ id: 'm' }] as never);
		expect(await svc.getClanMembers(req({ id: '1' }))).toEqual([{ id: 'm' }]);
	});
});

describe('createClan', () => {
	it('creates a clan', async () => {
		vi.mocked(clansDao.searchClansByNameRequest).mockResolvedValue([] as never);
		vi.mocked(canCreateClan).mockResolvedValue(true as never);
		vi.mocked(clansDao.createClanRequest).mockResolvedValue({ id: 9 } as never);
		expect(await svc.createClan(req({}, { name: 'c', description: 'd', languages: ['fr'] }))).toEqual({ id: 9 });
		expect(playerDao.removeMoney).toHaveBeenCalled();
	});
	it('throws on existing name', async () => {
		vi.mocked(clansDao.searchClansByNameRequest).mockResolvedValue([{ id: 1 }] as never);
		await expect(svc.createClan(req({}, { name: 'c' }))).rejects.toThrow('existingNameClan');
	});
	it('throws when cannot create', async () => {
		vi.mocked(clansDao.searchClansByNameRequest).mockResolvedValue([] as never);
		vi.mocked(canCreateClan).mockResolvedValue(false as never);
		await expect(svc.createClan(req({}, { name: 'c' }))).rejects.toThrow('cannotCreateClan');
	});
});

describe('join flow', () => {
	it('joinClan notifies members', async () => {
		vi.mocked(canJoinClan).mockResolvedValue(true as never);
		vi.mocked(clansDao.joinClanRequest).mockResolvedValue({
			clan: { id: 1, leaderId: 'l', members: [{ playerId: 'm1' }] },
			player: { name: 'Bob' }
		} as never);
		await svc.joinClan(req({ id: '1' }));
		expect(createNotification).toHaveBeenCalledTimes(2);
	});
	it('joinClan throws when cannot join', async () => {
		vi.mocked(canJoinClan).mockResolvedValue(false as never);
		await expect(svc.joinClan(req({ id: '1' }))).rejects.toThrow("doesn't fill conditions");
	});
	it('acceptJoinRequest accepts', async () => {
		vi.mocked(clansDao.clanJoinRequest).mockResolvedValue({ clanId: 1, clan: { _count: { members: 1 } } } as never);
		vi.mocked(clansDao.acceptPlayerJoinRequest).mockResolvedValue({
			id: 1,
			dateJoin: new Date(),
			rights: 0,
			donation: 0,
			player: {},
			clan: {}
		} as never);
		const result = await svc.acceptJoinRequest(req({ id: '1' }));
		expect(result.id).toBe(1);
	});
	it('acceptJoinRequest throws when request missing', async () => {
		vi.mocked(clansDao.clanJoinRequest).mockResolvedValue(null as never);
		await expect(svc.acceptJoinRequest(req({ id: '1' }))).rejects.toThrow("doesn't exist");
	});
	it('acceptJoinRequest throws when clan full', async () => {
		vi.mocked(clansDao.clanJoinRequest).mockResolvedValue({ clanId: 1, clan: { _count: { members: 999 } } } as never);
		await expect(svc.acceptJoinRequest(req({ id: '1' }))).rejects.toThrow('is full');
	});
	it('acceptJoinRequest throws without right', async () => {
		vi.mocked(clansDao.clanJoinRequest).mockResolvedValue({ clanId: 1, clan: { _count: { members: 1 } } } as never);
		vi.mocked(clansDao.playerHasRightRequest).mockResolvedValue(false as never);
		await expect(svc.acceptJoinRequest(req({ id: '1' }))).rejects.toThrow('cannot accept');
	});
	it('acceptJoinRequest refuses a player who already played the running championship', async () => {
		vi.mocked(clansDao.clanJoinRequest).mockResolvedValue({
			clanId: 4,
			playerId: 'joiner',
			clan: { _count: { members: 1 } }
		} as never);
		vi.mocked(isClanInRunningChampionship).mockResolvedValueOnce(true);
		vi.mocked(hasPlayerPlayedRunningChampionship).mockResolvedValueOnce(true);
		await expect(svc.acceptJoinRequest(req({ id: '1' }))).rejects.toThrow('clanChampionship.joinerAlreadyPlayed');
		expect(isClanInRunningChampionship).toHaveBeenCalledWith(4);
		expect(hasPlayerPlayedRunningChampionship).toHaveBeenCalledWith('joiner');
		expect(clansDao.acceptPlayerJoinRequest).not.toHaveBeenCalled();
	});
	it('acceptJoinRequest lets a player who never played the running championship join a playing clan', async () => {
		vi.mocked(clansDao.clanJoinRequest).mockResolvedValue({
			clanId: 4,
			playerId: 'joiner',
			clan: { _count: { members: 1 } }
		} as never);
		vi.mocked(isClanInRunningChampionship).mockResolvedValueOnce(true);
		vi.mocked(hasPlayerPlayedRunningChampionship).mockResolvedValueOnce(false);
		vi.mocked(clansDao.acceptPlayerJoinRequest).mockResolvedValue({
			id: 7,
			dateJoin: new Date(),
			rights: 0,
			donation: 0,
			player: {},
			clan: {}
		} as never);
		expect((await svc.acceptJoinRequest(req({ id: '1' }))).id).toBe(7);
	});
	it('joinClan refuses a player who already played the running championship', async () => {
		vi.mocked(canJoinClan).mockResolvedValue(true as never);
		vi.mocked(isClanInRunningChampionship).mockResolvedValueOnce(true);
		vi.mocked(hasPlayerPlayedRunningChampionship).mockResolvedValueOnce(true);
		await expect(svc.joinClan(req({ id: '4' }))).rejects.toThrow('clanChampionship.alreadyPlayedNoJoin');
		expect(isClanInRunningChampionship).toHaveBeenCalledWith(4);
		expect(hasPlayerPlayedRunningChampionship).toHaveBeenCalledWith('p1');
		expect(playerDao.removeMoney).not.toHaveBeenCalled();
		expect(clansDao.joinClanRequest).not.toHaveBeenCalled();
	});
	it('denyJoinRequest refunds the requester, not the clan member who denies', async () => {
		vi.mocked(clansDao.clanJoinRequest).mockResolvedValue({ clanId: 1, playerId: 'requester' } as never);
		await svc.denyJoinRequest(req({ id: '1' }));
		expect(clansDao.playerHasRightRequest).toHaveBeenCalledWith(
			1,
			'p1',
			ClanMemberRight.MEMBER_ACCEPT_AND_DENY_REQUESTS
		);
		expect(clansDao.denyPlayerJoinRequest).toHaveBeenCalledWith(1);
		expect(playerDao.addMoney).toHaveBeenCalledTimes(1);
		expect(playerDao.addMoney).toHaveBeenCalledWith('requester', CLAN_JOIN_MONEY);
	});
	it('denyJoinRequest lets the requester cancel their own request without any clan right', async () => {
		vi.mocked(clansDao.clanJoinRequest).mockResolvedValue({ clanId: 1, playerId: 'p1' } as never);
		vi.mocked(clansDao.playerHasRightRequest).mockResolvedValue(false as never);
		await svc.denyJoinRequest(req({ id: '1' }));
		expect(playerDao.addMoney).toHaveBeenCalledWith('p1', CLAN_JOIN_MONEY);
	});
	it('denyJoinRequest refuses a player who is neither the requester nor allowed by the clan', async () => {
		vi.mocked(clansDao.clanJoinRequest).mockResolvedValue({ clanId: 1, playerId: 'requester' } as never);
		vi.mocked(clansDao.playerHasRightRequest).mockResolvedValue(false as never);
		await expect(svc.denyJoinRequest(req({ id: '1' }))).rejects.toThrow('cannot deny');
		expect(clansDao.denyPlayerJoinRequest).not.toHaveBeenCalled();
		expect(playerDao.addMoney).not.toHaveBeenCalled();
	});
	it('denyJoinRequest pays nothing for a request that does not exist', async () => {
		vi.mocked(clansDao.clanJoinRequest).mockResolvedValue(null as never);
		await expect(svc.denyJoinRequest(req({ id: '1' }))).rejects.toThrow("doesn't exist");
		expect(playerDao.addMoney).not.toHaveBeenCalled();
	});
	it('denyJoinRequest pays nothing when the request was already removed by a concurrent call', async () => {
		vi.mocked(clansDao.clanJoinRequest).mockResolvedValue({ clanId: 1, playerId: 'requester' } as never);
		vi.mocked(clansDao.denyPlayerJoinRequest).mockRejectedValue(new Error('P2025') as never);
		await expect(svc.denyJoinRequest(req({ id: '1' }))).rejects.toThrow('P2025');
		expect(playerDao.addMoney).not.toHaveBeenCalled();
	});
	it('getJoinRequest and getJoinRequestslist', async () => {
		vi.mocked(clansDao.getPlayerJoinRequest).mockResolvedValue({ id: 1 } as never);
		vi.mocked(clansDao.getPlayerJoinListRequest).mockResolvedValue({ list: [] } as never);
		expect(await svc.getJoinRequest(req())).toEqual({ id: 1 });
		expect(await svc.getJoinRequestslist(req({ id: '1' }))).toEqual({ list: [] });
	});
});

vi.mock('../../business/clanChampionshipService.js', () => ({
	hasPlayerPlayedRunningChampionship: vi.fn(),
	isClanInActiveChampionship: vi.fn(),
	isClanInRunningChampionship: vi.fn()
}));
import {
	hasPlayerPlayedRunningChampionship,
	isClanInActiveChampionship,
	isClanInRunningChampionship
} from '../../business/clanChampionshipService.js';

describe('deleteClan', () => {
	it('rejects when the clan is registered in the active championship', async () => {
		vi.mocked(isPlayerLeaderOfClan).mockResolvedValue(true as never);
		vi.mocked(isClanInActiveChampionship).mockResolvedValue(true as never);
		await expect(svc.deleteClan(req({ id: '3' }))).rejects.toThrow('clanChampionship.registeredNoDelete');
		expect(clansDao.deleteClanRequest).not.toHaveBeenCalled();
	});
	it('deletes when leader', async () => {
		vi.mocked(isPlayerLeaderOfClan).mockResolvedValue(true as never);
		vi.mocked(isClanInActiveChampionship).mockResolvedValue(false as never);
		expect(await svc.deleteClan(req({ id: '3' }))).toBe(3);
		expect(clansDao.deleteClanRequest).toHaveBeenCalledWith(3);
	});
	it('throws when not leader', async () => {
		vi.mocked(isPlayerLeaderOfClan).mockResolvedValue(false as never);
		await expect(svc.deleteClan(req({ id: '3' }))).rejects.toThrow('not leader');
	});
});

describe('right-guarded updates', () => {
	it('updateClanBanner updates with file', async () => {
		vi.mocked(clansDao.updateClanBannerRequest).mockResolvedValue(undefined as never);
		expect(await svc.updateClanBanner(req({ id: '1' }, {}, { buffer: Buffer.from('x') }))).toBe('clan');
	});
	it('updateClanBanner throws without file', async () => {
		await expect(svc.updateClanBanner(req({ id: '1' }))).rejects.toThrow('No file');
	});
	it('updateClanBanner throws without right', async () => {
		vi.mocked(clansDao.playerHasRightRequest).mockResolvedValue(false as never);
		await expect(svc.updateClanBanner(req({ id: '1' }, {}, { buffer: Buffer.from('x') }))).rejects.toThrow('right');
	});
	it('updateClanLanguages', async () => {
		vi.mocked(clansDao.updateClanLanguagesRequest).mockResolvedValue({ langs: ['fr'] } as never);
		expect(await svc.updateClanLanguages(req({ id: '1' }, { languages: ['fr'] }))).toEqual(['fr']);
	});
	it('updateClanLanguages throws without right', async () => {
		vi.mocked(clansDao.playerHasRightRequest).mockResolvedValue(false as never);
		await expect(svc.updateClanLanguages(req({ id: '1' }, {}))).rejects.toThrow('right');
	});
	it('getClanMember', async () => {
		vi.mocked(clansDao.getClanMemberRequest).mockResolvedValue({ id: 'm' } as never);
		expect(await svc.getClanMember(req({ clanId: '1', memberId: '2' }))).toEqual({ id: 'm' });
	});
	it('getClanMember throws without right', async () => {
		vi.mocked(clansDao.playerHasRightRequest).mockResolvedValue(false as never);
		await expect(svc.getClanMember(req({ clanId: '1', memberId: '2' }))).rejects.toThrow('right');
	});
	it('updateClanMember', async () => {
		vi.mocked(clansDao.updateClanMemberRequest).mockResolvedValue({ id: 'm' } as never);
		const r = req({ clanId: '1' }, { clanMember: { id: 2, rights: 1, nickname: 'n' } });
		expect(await svc.updateClanMember(r as never)).toEqual({ id: 'm' });
	});
	it('updateClanMember throws without right', async () => {
		vi.mocked(clansDao.playerHasRightRequest).mockResolvedValue(false as never);
		const r = req({ clanId: '1' }, { clanMember: { id: 2, rights: 1, nickname: 'n' } });
		await expect(svc.updateClanMember(r as never)).rejects.toThrow('right');
	});
	it('excludeClanMember', async () => {
		vi.mocked(clansDao.excludeClanMemberRequest).mockResolvedValue({ id: 'm' } as never);
		expect(await svc.excludeClanMember(req({ clanId: '1', id: '2' }))).toEqual({ id: 'm' });
	});
	it('excludeClanMember throws without right', async () => {
		vi.mocked(clansDao.playerHasRightRequest).mockResolvedValue(false as never);
		await expect(svc.excludeClanMember(req({ clanId: '1', id: '2' }))).rejects.toThrow('right');
	});
	it('excludeClanMember refuses while the clan plays the championship', async () => {
		vi.mocked(isClanInRunningChampionship).mockResolvedValueOnce(true);
		await expect(svc.excludeClanMember(req({ clanId: '1', id: '2' }))).rejects.toThrow('clanChampionship.rosterLocked');
		expect(isClanInRunningChampionship).toHaveBeenCalledWith(1);
		expect(clansDao.excludeClanMemberRequest).not.toHaveBeenCalled();
	});
	it('excludeClanMember scopes the member to the clan the right was checked on', async () => {
		vi.mocked(clansDao.excludeClanMemberRequest).mockResolvedValue({ id: 'm' } as never);
		await svc.excludeClanMember(req({ clanId: '1', id: '2' }));
		expect(clansDao.playerHasRightRequest).toHaveBeenCalledWith(1, 'p1', expect.anything());
		expect(clansDao.excludeClanMemberRequest).toHaveBeenCalledWith(2, 1, 'p1');
	});
	it('excludeClanMember refuses an anonymous caller before any write', async () => {
		vi.mocked(playerDao.auth).mockRejectedValueOnce(new Error('Missing authorization header'));
		await expect(svc.excludeClanMember(req({ clanId: '1', id: '2' }))).rejects.toThrow('authorization');
		expect(clansDao.excludeClanMemberRequest).not.toHaveBeenCalled();
	});
});

describe('pages, leave, banner, messages, history', () => {
	it('leaveClanSelf', async () => {
		vi.mocked(clansDao.leaveClanSelfRequest).mockResolvedValue({ id: 'm' } as never);
		expect(await svc.leaveClanSelf(req())).toEqual({ id: 'm' });
	});
	it('getClanPages / getClanPage', async () => {
		vi.mocked(clansDao.getClanPagesListRequest).mockResolvedValue([{ id: 1 }] as never);
		vi.mocked(clansDao.getClanPageRequest).mockResolvedValue({ id: 2 } as never);
		expect(await svc.getClanPages(req({ clanId: '1' }))).toEqual([{ id: 1 }]);
		expect(await svc.getClanPage(req({ id: '2' }))).toEqual({ id: 2 });
	});
	it('createClanPage / deleteClanPage / updateClanPage', async () => {
		vi.mocked(clansDao.createClanPageRequest).mockResolvedValue({ id: 1 } as never);
		vi.mocked(clansDao.deleteClanPageRequest).mockResolvedValue({ id: 1 } as never);
		vi.mocked(clansDao.updateClanPageRequest).mockResolvedValue({ id: 1 } as never);
		expect(await svc.createClanPage(req({}, { clanId: '1', name: 'n', content: 'c', isPublic: true }))).toEqual({
			id: 1
		});
		expect(await svc.deleteClanPage(req({ clanId: '1', pageId: '2' }))).toEqual({ id: 1 });
		expect(
			await svc.updateClanPage(req({ clanId: '1', id: '2' }, { name: 'n', content: 'c', isPublic: false }))
		).toEqual({ id: 1 });
	});
	it('deleteClanPage / updateClanPage scope the page to the clan the right was checked on', async () => {
		await svc.deleteClanPage(req({ clanId: '1', pageId: '2' }));
		expect(clansDao.deleteClanPageRequest).toHaveBeenCalledWith(2, 1);
		await svc.updateClanPage(req({ clanId: '1', id: '2' }, { name: 'n', content: 'c', isPublic: false }));
		expect(clansDao.updateClanPageRequest).toHaveBeenCalledWith(2, 1, 'n', 'c', false);
	});
	it('createClanPage throws without right', async () => {
		vi.mocked(clansDao.playerHasRightRequest).mockResolvedValue(false as never);
		await expect(svc.createClanPage(req({}, { clanId: '1' }))).rejects.toThrow('right');
	});
	it('getClanBanner', async () => {
		vi.mocked(clansDao.getClanBannerRequest).mockResolvedValue({ banner: 'b' } as never);
		expect(await svc.getClanBanner(req({ id: '1' }))).toBe('b');
	});
	it('getClanMessages / getClanHistory / counts', async () => {
		vi.mocked(clansDao.getClanMessagesRequest).mockResolvedValue([{ id: 1 }] as never);
		vi.mocked(clansDao.getClanHistoryRequest).mockResolvedValue([{ id: 2 }] as never);
		vi.mocked(clansDao.getClanHistoryCountRequest).mockResolvedValue(5 as never);
		vi.mocked(clansDao.getClanMessagesCountRequest).mockResolvedValue(7 as never);
		expect(await svc.getClanMessages(req({ id: '1', page: '0' }))).toEqual([{ id: 1 }]);
		expect(await svc.getClanHistory(req({ id: '1', page: '0' }))).toEqual({ history: [{ id: 2 }], count: 5 });
		expect(await svc.getClanMessagesCount(req({ id: '1' }))).toEqual({ count: 7 });
		expect(await svc.getClanHistoryCount(req({ id: '1' }))).toEqual({ count: 5 });
	});
	it('getPlayerHasRight', async () => {
		vi.mocked(clansDao.playerHasRightRequest).mockResolvedValue(true as never);
		expect(await svc.getPlayerHasRight(req({ clanId: '1', right: 'MEMBER_EDIT' }))).toBe(true);
	});
});

describe('roster locked by the end of a war event', () => {
	beforeEach(() => {
		vi.mocked(isClanRosterLockedByWar).mockResolvedValue(true);
		vi.mocked(canJoinClan).mockResolvedValue(true as never);
		vi.mocked(isPlayerLeaderOfClan).mockResolvedValue(true as never);
		vi.mocked(clansDao.clanJoinRequest).mockResolvedValue({
			clanId: 4,
			playerId: 'joiner',
			clan: { _count: { members: 1 } }
		} as never);
	});

	it('refuses a request before taking any money', async () => {
		await expect(svc.joinClan(req({ id: '4' }))).rejects.toThrow('clanWarEvent.rosterLocked');
		expect(isClanRosterLockedByWar).toHaveBeenCalledWith(4);
		expect(playerDao.removeMoney).not.toHaveBeenCalled();
		expect(clansDao.joinClanRequest).not.toHaveBeenCalled();
	});
	it('refuses an acceptance, on the clan of the request', async () => {
		await expect(svc.acceptJoinRequest(req({ id: '1' }))).rejects.toThrow('clanWarEvent.rosterLocked');
		expect(isClanRosterLockedByWar).toHaveBeenCalledWith(4);
		expect(clansDao.acceptPlayerJoinRequest).not.toHaveBeenCalled();
	});
	it('refuses an exclusion, a departure and a deletion', async () => {
		await expect(svc.excludeClanMember(req({ id: '2', clanId: '4' }))).rejects.toThrow('clanWarEvent.rosterLocked');
		await expect(svc.leaveClanSelf(req())).rejects.toThrow('clanWarEvent.rosterLocked');
		await expect(svc.deleteClan(req({ id: '4' }))).rejects.toThrow('clanWarEvent.rosterLocked');
		expect(clansDao.excludeClanMemberRequest).not.toHaveBeenCalled();
		expect(clansDao.leaveClanSelfRequest).not.toHaveBeenCalled();
		expect(clansDao.deleteClanRequest).not.toHaveBeenCalled();
	});
	it('still lets a request be denied', async () => {
		vi.mocked(clansDao.denyPlayerJoinRequest).mockResolvedValue({ id: 1 } as never);
		await expect(svc.denyJoinRequest(req({ id: '1' }))).resolves.toEqual({ id: 1 });
	});
});

describe('ingredients & treasure', () => {
	it('giveClanIngredients is refused outside a war event', async () => {
		vi.mocked(clansDao.getClanMembersListRequest).mockResolvedValue([{ player: { id: 'p1' } }] as never);
		vi.mocked(findActiveWarEvent).mockResolvedValue(null);
		await expect(
			svc.giveClanIngredients(req({ id: '1' }, { ingredients: [{ itemId: 1, quantity: 5 }] }))
		).rejects.toThrow('clanWarEvent.donationsClosed');
		expect(clansDao.donateIngredientsToClan).not.toHaveBeenCalled();
	});
	it('giveClanIngredients donates valid ingredients in one transaction', async () => {
		vi.mocked(clansDao.getClanMembersListRequest).mockResolvedValue([{ player: { id: 'p1' } }] as never);
		vi.mocked(clansDao.donateIngredientsToClan).mockResolvedValue(true);
		await svc.giveClanIngredients(req({ id: '1' }, { ingredients: [{ itemId: 1, quantity: 5 }] }));
		expect(clansDao.donateIngredientsToClan).toHaveBeenCalledWith(
			'p1',
			1,
			[{ ingredientId: 1, quantity: 5 }],
			expect.any(Number)
		);
	});
	it('giveClanIngredients merges the lines of a same ingredient', async () => {
		vi.mocked(clansDao.getClanMembersListRequest).mockResolvedValue([{ player: { id: 'p1' } }] as never);
		vi.mocked(clansDao.donateIngredientsToClan).mockResolvedValue(true);
		await svc.giveClanIngredients(
			req(
				{ id: '1' },
				{
					ingredients: [
						{ itemId: 1, quantity: 5 },
						{ itemId: 1, quantity: 5 }
					]
				}
			)
		);
		expect(vi.mocked(clansDao.donateIngredientsToClan).mock.calls[0][2]).toEqual([{ ingredientId: 1, quantity: 10 }]);
	});
	it('giveClanIngredients credits nothing when an ingredient is missing at write time', async () => {
		vi.mocked(clansDao.getClanMembersListRequest).mockResolvedValue([{ player: { id: 'p1' } }] as never);
		vi.mocked(clansDao.donateIngredientsToClan).mockResolvedValue(false);
		await expect(
			svc.giveClanIngredients(req({ id: '1' }, { ingredients: [{ itemId: 1, quantity: 5 }] }))
		).rejects.toThrow('notEnoughIngredients');
	});
	it('giveClanIngredients throws when not in clan', async () => {
		vi.mocked(clansDao.getClanMembersListRequest).mockResolvedValue([{ player: { id: 'other' } }] as never);
		await expect(svc.giveClanIngredients(req({ id: '1' }, { ingredients: [] }))).rejects.toThrow('not in the clan');
	});
	it.each([
		['zero', 0],
		['negative', -3],
		['string', '5'],
		['fractional', 1.5]
	])('giveClanIngredients refuses a %s quantity before any write', async (_label, quantity) => {
		vi.mocked(clansDao.getClanMembersListRequest).mockResolvedValue([{ player: { id: 'p1' } }] as never);
		await expect(svc.giveClanIngredients(req({ id: '1' }, { ingredients: [{ itemId: 1, quantity }] }))).rejects.toThrow(
			'wrongQuantity'
		);
		expect(clansDao.donateIngredientsToClan).not.toHaveBeenCalled();
	});
	it('getClanTreasureDetails', async () => {
		vi.mocked(clansDao.getClanMembersListRequest).mockResolvedValue([{ player: { id: 'p1' } }] as never);
		vi.mocked(clansDao.getFullClanTreasure).mockResolvedValue({ gold: 5 } as never);
		expect(await svc.getClanTreasureDetails(req({ id: '1' }))).toEqual({ gold: 5 });
	});
	it('getClanTreasureDetails throws when not in clan', async () => {
		vi.mocked(clansDao.getClanMembersListRequest).mockResolvedValue([] as never);
		await expect(svc.getClanTreasureDetails(req({ id: '1' }))).rejects.toThrow('not in the clan');
	});
});

describe('checkMessageCanBeDeleted', () => {
	it('allows own message', async () => {
		vi.mocked(getDataForMessageDeletion).mockResolvedValue({
			clan: { members: [{ playerId: 'p1' }], leaderId: 'l' },
			authorId: 'p1'
		} as never);
		await expect(svc.checkMessageCanBeDeleted(1, 'p1')).resolves.toBeUndefined();
	});
	it('throws when data null', async () => {
		vi.mocked(getDataForMessageDeletion).mockResolvedValue(null as never);
		await expect(svc.checkMessageCanBeDeleted(1, 'p1')).rejects.toThrow('cannot be null');
	});
	it('throws when not in clan', async () => {
		vi.mocked(getDataForMessageDeletion).mockResolvedValue({
			clan: { members: [{ playerId: 'other' }], leaderId: 'l' },
			authorId: 'other'
		} as never);
		await expect(svc.checkMessageCanBeDeleted(1, 'p1')).rejects.toThrow('other clan');
	});
	it('throws when not owner nor leader', async () => {
		vi.mocked(getDataForMessageDeletion).mockResolvedValue({
			clan: { members: [{ playerId: 'p1' }], leaderId: 'l' },
			authorId: 'other'
		} as never);
		await expect(svc.checkMessageCanBeDeleted(1, 'p1')).rejects.toThrow('not able to delete');
	});
});

describe('transfer leadership', () => {
	it('auth does not have a clan', async () => {
		vi.mocked(clansDao.getClanMemberByPlayer).mockResolvedValue(null);
		await expect(svc.transferLeadership(req({}, { newLeaderMemberId: 1 }))).rejects.toThrow('does not have a clan');
		expect(clansDao.updateClanLeader).not.toHaveBeenCalled();
	});
	it('auth is not the leader', async () => {
		vi.mocked(clansDao.getClanMemberByPlayer).mockResolvedValue({ id: 1, clanId: 2 } as never);
		vi.mocked(playerDao.isPlayerLeaderOfClanRequest).mockResolvedValue(false);
		await expect(svc.transferLeadership(req({}, { newLeaderMemberId: 1 }))).rejects.toThrow('is not the leader');
		expect(clansDao.updateClanLeader).not.toHaveBeenCalled();
	});
	it('new leader member not found', async () => {
		vi.mocked(clansDao.getClanMemberByPlayer).mockResolvedValue({ id: 1, clanId: 2 } as never);
		vi.mocked(playerDao.isPlayerLeaderOfClanRequest).mockResolvedValue(true);
		vi.mocked(clansDao.getClanMemberRequest).mockResolvedValue(null);
		const newLeaderMemberId = 1;
		await expect(svc.transferLeadership(req({}, { newLeaderMemberId: newLeaderMemberId }))).rejects.toThrow(
			`Member ${newLeaderMemberId} does not exist`
		);
		expect(clansDao.updateClanLeader).not.toHaveBeenCalled();
	});
	it('new leader is not a member of the clan', async () => {
		const clanId = 2;
		vi.mocked(clansDao.getClanMemberByPlayer).mockResolvedValue({ id: 1, clanId: clanId } as never);
		vi.mocked(playerDao.isPlayerLeaderOfClanRequest).mockResolvedValue(true);
		vi.mocked(clansDao.getClanMemberRequest).mockResolvedValue({
			id: 1,
			clanId: clanId + 1,
			player: { id: 'p1', name: 'test' }
		} as never);
		await expect(svc.transferLeadership(req({}, { newLeaderMemberId: 1 }))).rejects.toThrow('is not a member of clan');
		expect(clansDao.updateClanLeader).not.toHaveBeenCalled();
	});
	it('new leader is the current leader', async () => {
		const clanId = 2;
		vi.mocked(clansDao.getClanMemberByPlayer).mockResolvedValue({ id: 1, clanId: clanId } as never);
		vi.mocked(playerDao.isPlayerLeaderOfClanRequest).mockResolvedValue(true);
		vi.mocked(clansDao.getClanMemberRequest).mockResolvedValue({ id: 1, clanId: clanId, player: auth } as never);
		await expect(svc.transferLeadership(req({}, { newLeaderMemberId: 1 }))).rejects.toThrow(
			'is already the leader of clan'
		);
		expect(clansDao.updateClanLeader).not.toHaveBeenCalled();
	});
	it('successful transfer', async () => {
		const clanId = 2;
		vi.mocked(clansDao.getClanMemberByPlayer).mockResolvedValue({ id: 1, clanId: clanId } as never);
		vi.mocked(playerDao.isPlayerLeaderOfClanRequest).mockResolvedValue(true);
		vi.mocked(clansDao.getClanMemberRequest).mockResolvedValue({
			id: 1,
			clanId: clanId,
			player: { id: 7, name: 'test' }
		} as never);
		vi.mocked(prisma.clanHistory.create);
		await expect(svc.transferLeadership(req({}, { newLeaderMemberId: 2 }))).resolves.not.toThrow();
		expect(clansDao.updateClanLeader).toHaveBeenCalled();
	});
});

describe('championship board hooks on clan exit', () => {
	const removed = { id: 1, playerId: 'p2', clanId: 7 };
	it('excludeClanMember removes the excluded member from the boards', async () => {
		vi.mocked(clansDao.playerHasRightRequest).mockResolvedValue(true as never);
		vi.mocked(clansDao.excludeClanMemberRequest).mockResolvedValue(removed as never);
		vi.mocked(prisma.clanMember.findUnique).mockResolvedValue(null as never);
		await svc.excludeClanMember(req({ clanId: '7', id: '1' }));
		expect(removePlayerFromBoards).toHaveBeenCalledWith('p2', 7);
	});
	it('excludeClanMember skips the hook when the member stays (leader)', async () => {
		vi.mocked(clansDao.playerHasRightRequest).mockResolvedValue(true as never);
		vi.mocked(clansDao.excludeClanMemberRequest).mockResolvedValue(removed as never);
		vi.mocked(prisma.clanMember.findUnique).mockResolvedValue({ clanId: 7 } as never);
		await svc.excludeClanMember(req({ clanId: '7', id: '1' }));
		expect(removePlayerFromBoards).not.toHaveBeenCalled();
	});
	it('removes the pieces when the player already joined another clan', async () => {
		vi.mocked(clansDao.leaveClanSelfRequest).mockResolvedValue(removed as never);
		vi.mocked(prisma.clanMember.findUnique).mockResolvedValue({ clanId: 8 } as never);
		await svc.leaveClanSelf(req());
		expect(removePlayerFromBoards).toHaveBeenCalledWith('p2', 7);
	});
	it('a failing hook is logged and does not fail the exit', async () => {
		vi.mocked(clansDao.leaveClanSelfRequest).mockResolvedValue(removed as never);
		vi.mocked(prisma.clanMember.findUnique).mockResolvedValue(null as never);
		vi.mocked(removePlayerFromBoards).mockRejectedValueOnce(new Error('boom'));
		await expect(svc.leaveClanSelf(req())).resolves.toEqual(removed);
		expect(LOGGER.error).toHaveBeenCalled();
	});
	it('still removes the member from the boards when the channel kick fails, and the reverse', async () => {
		vi.mocked(clansDao.leaveClanSelfRequest).mockResolvedValue(removed as never);
		vi.mocked(prisma.clanMember.findUnique).mockResolvedValue(null as never);
		vi.mocked(kickPlayerFromWsChannels).mockImplementationOnce(() => {
			throw new Error('kick');
		});
		await expect(svc.leaveClanSelf(req())).resolves.toEqual(removed);
		expect(removePlayerFromBoards).toHaveBeenCalledWith('p2', 7);

		vi.mocked(removePlayerFromBoards).mockRejectedValueOnce(new Error('boom'));
		await expect(svc.leaveClanSelf(req())).resolves.toEqual(removed);
		expect(kickPlayerFromWsChannels).toHaveBeenCalledTimes(2);
		expect(LOGGER.error).toHaveBeenCalledTimes(2);
	});
	it('leaveClanSelf removes the member from the boards', async () => {
		vi.mocked(clansDao.leaveClanSelfRequest).mockResolvedValue(removed as never);
		vi.mocked(prisma.clanMember.findUnique).mockResolvedValue(null as never);
		await svc.leaveClanSelf(req());
		expect(removePlayerFromBoards).toHaveBeenCalledWith('p2', 7);
	});
	it('disconnects the member from the clan socket', async () => {
		vi.mocked(clansDao.leaveClanSelfRequest).mockResolvedValue(removed as never);
		vi.mocked(prisma.clanMember.findUnique).mockResolvedValue(null as never);
		await svc.leaveClanSelf(req());
		expect(kickPlayerFromWsChannels).toHaveBeenCalledWith('p2', ['WsClanForum.7']);
	});
	it('does not disconnect a member who stays (leader)', async () => {
		vi.mocked(clansDao.excludeClanMemberRequest).mockResolvedValue(removed as never);
		vi.mocked(clansDao.playerHasRightRequest).mockResolvedValue(true as never);
		vi.mocked(prisma.clanMember.findUnique).mockResolvedValue({ clanId: 7 } as never);
		await svc.excludeClanMember(req({ clanId: '7', id: '1' }));
		expect(kickPlayerFromWsChannels).not.toHaveBeenCalled();
	});
	it('leaveClanSelf skips the hook when the member stays (leader)', async () => {
		vi.mocked(clansDao.leaveClanSelfRequest).mockResolvedValue(removed as never);
		vi.mocked(prisma.clanMember.findUnique).mockResolvedValue({ clanId: 7 } as never);
		await svc.leaveClanSelf(req());
		expect(removePlayerFromBoards).not.toHaveBeenCalled();
	});
});
