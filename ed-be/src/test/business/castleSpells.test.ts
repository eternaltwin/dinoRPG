import { describe, expect, it, vi } from 'vitest';
import { type CastleSpell, ClanShopItem, ELEMENT_SPELLS } from '@drpg/core/models/clan/clanShop';
import { Skill } from '@drpg/core/models/dinoz/SkillList';
import { ElementType } from '@drpg/core/models/enums/ElementType';
import { PlaceEnum } from '@drpg/core/models/enums/PlaceEnum';
import { CLAN_WAR_PVP_RULES, type DinozToGetFighter } from '@drpg/core/models/fight/FightConfiguration';
import { FightOutcome } from '@drpg/core/models/fight/FightResult';
import { Monster, monsterList } from '@drpg/core/models/fight/MonsterList';
import { Item } from '@drpg/core/models/item/ItemList';
import seedrandom from 'seedrandom';

const error = vi.hoisted(() => vi.fn());
vi.mock('../../context.js', () => ({ LOGGER: { error, log: vi.fn(), warn: vi.fn() } }));
vi.mock('../../prisma.js', () => ({ prisma: {} }));

import { calculateFightBetweenPlayers, getCastleMonster } from '../../business/fightService.js';
import { computeRepelledPoints } from '../../business/clanWarResolution.js';
import getFighters from '../../utils/fight/getFighters.js';

const { FEAR, MONSTER, DROUGHT, SURGE, ZODIAC, MIRROR } = ClanShopItem;
const SEEDS = Array.from({ length: 60 }, (_, i) => `seed-${i}`);

const dinoz = (id: number, { skills = [] as Skill[], items = [] as Item[], life = 100, level = 30 } = {}) =>
	({
		id,
		playerId: `p${id}`,
		level,
		name: `d${id}`,
		life,
		maxLife: life,
		nbrUpFire: 8,
		nbrUpWood: 6,
		nbrUpWater: 9,
		nbrUpLightning: 7,
		nbrUpAir: 3,
		display: 'A093Rmo7JM3f2000',
		items: items.map(itemId => ({ itemId })),
		skills: skills.map(skillId => ({ skillId })),
		status: [],
		catches: []
	}) as DinozToGetFighter;

const fight = (attackers: DinozToGetFighter[], defenders: DinozToGetFighter[], spells?: CastleSpell[], seed = 's') =>
	calculateFightBetweenPlayers(
		CLAN_WAR_PVP_RULES,
		attackers,
		false,
		defenders,
		false,
		PlaceEnum.PORT_DE_PRECHE,
		undefined,
		seed,
		spells
	);
const announced = ({ steps }: ReturnType<typeof fight>) =>
	steps.filter(step => step.action === 'announce').map(step => step.txt);

describe('spells of the castle during a fight', () => {
	it('changes nothing without a spell of the fight', () => {
		for (const seed of SEEDS.slice(0, 10)) {
			const plain = fight([dinoz(1), dinoz(2)], [dinoz(3)], undefined, seed);
			expect(plain.castleSpellsUsed).toEqual([]);
			expect(fight([dinoz(1), dinoz(2)], [dinoz(3)], [ClanShopItem.FOG, ClanShopItem.RED], seed)).toEqual(plain);
		}
	});

	it('makes one attacker flee, not a lonely one', () => {
		for (const seed of SEEDS) {
			const result = fight([dinoz(1), dinoz(2)], [dinoz(3)], [FEAR], seed);
			expect(result.castleSpellsUsed).toEqual([FEAR]);
			expect(result.attackers.filter(a => a.escaped && a.hpLost === 0)).toHaveLength(1);
			expect(result.fighters.filter(f => f.escaped)).toHaveLength(1);
		}
		expect(fight([dinoz(1)], [dinoz(3)], [FEAR]).castleSpellsUsed).toEqual([]);
		expect(error).not.toHaveBeenCalled();
	});

	it('summons a monster for the defenders, even alone', () => {
		for (const level of [1, 14, 20, 25, 32, 39, 45, 55, 80]) {
			for (const defenders of [[dinoz(3)], []]) {
				const result = fight([dinoz(1, { level })], defenders, [MONSTER], `m${level}`);
				expect(result.castleSpellsUsed).toEqual([MONSTER]);
				expect(result.fighters.filter(f => !f.attacker)).toHaveLength(defenders.length + 1);
				expect(result.defenders).toHaveLength(defenders.length);
			}
		}
		expect(getCastleMonster([{ level: 3 }]).name).toBe(monsterList[Monster.GREEN_GIANT].name);
		expect(getCastleMonster([{ level: 26 }, { level: 10 }]).name).toBe(monsterList[Monster.BORG].name);
		expect(getCastleMonster([{ level: 80 }]).name).toBe(monsterList[Monster.CHIMCHEREE].name);
	});

	it('sets an element of every fighter to zero', () => {
		const base = (muted: Parameters<typeof getFighters>[4]) =>
			getFighters(
				{ dinozList: [dinoz(1)], monsterList: [] },
				{ dinozList: [dinoz(3)], monsterList: [monsterList[Monster.COBRA]] },
				PlaceEnum.PORT_DE_PRECHE,
				seedrandom('s'),
				muted
			).map(({ stats: { base } }) => [base[ElementType.WATER], base[ElementType.LIGHTNING], base[ElementType.FIRE]]);
		expect(base({})).toEqual([
			[9, 7, 8],
			[9, 7, 8],
			[0, 4, 5]
		]);
		expect(base({ water: true })).toEqual([
			[0, 7, 8],
			[0, 7, 8],
			[0, 4, 5]
		]);
		expect(base({ lightning: true })).toEqual([
			[9, 0, 8],
			[9, 0, 8],
			[0, 0, 5]
		]);
		expect(monsterList[Monster.COBRA].elements.lightning).toBe(4);
		expect(announced(fight([dinoz(1)], [dinoz(3)], [DROUGHT, SURGE])).slice(0, 2)).toEqual([DROUGHT, SURGE]);
		// Nobody to fight: kept for the next assault
		expect(fight([dinoz(1)], [], [DROUGHT, SURGE]).castleSpellsUsed).toEqual([]);
	});

	it.each([
		['fire', ElementType.FIRE, ClanShopItem.POLAR_STORM],
		['wood', ElementType.WOOD, ClanShopItem.DEFORESTATION],
		['water', ElementType.WATER, DROUGHT],
		['lightning', ElementType.LIGHTNING, SURGE],
		['air', ElementType.AIR, ClanShopItem.ANTICYCLONE]
	] as const)('sets only %s to zero, for the dinoz and the monsters', (element, type, spell) => {
		const elements = [ElementType.FIRE, ElementType.WOOD, ElementType.WATER, ElementType.LIGHTNING, ElementType.AIR];
		const monster = { ...monsterList[Monster.COBRA], elements: { ...monsterList[Monster.COBRA].elements } };
		Object.assign(monster.elements, { fire: 2, wood: 3, water: 4, lightning: 5, air: 6 });
		const base = (muted: Parameters<typeof getFighters>[4]) =>
			getFighters(
				{ dinozList: [dinoz(1)], monsterList: [] },
				{ dinozList: [dinoz(3)], monsterList: [monster] },
				PlaceEnum.PORT_DE_PRECHE,
				seedrandom('s'),
				muted
			).map(({ stats }) => elements.map(e => stats.base[e]));
		expect(base({ [element]: true })).toEqual(
			base({}).map(values => values.map((value, i) => (elements[i] === type ? 0 : value)))
		);
		expect(ELEMENT_SPELLS).toContainEqual({ spell, element });
		const result = fight([dinoz(1)], [dinoz(3)], [spell]);
		expect(result.castleSpellsUsed).toEqual([spell]);
		expect(announced(result)[0]).toBe(spell);
		expect(fight([dinoz(1)], [], [spell]).castleSpellsUsed).toEqual([]);
	});

	it('fights with every element at zero', () => {
		const spells = ELEMENT_SPELLS.map(({ spell }) => spell);
		for (const seed of SEEDS) {
			const result = fight([dinoz(1), dinoz(2)], [dinoz(3)], [...spells, MONSTER], seed);
			expect(result.castleSpellsUsed).toEqual([...spells, MONSTER]);
			for (const { hpLost } of [...result.attackers, ...result.defenders]) expect(Number.isFinite(hpLost)).toBe(true);
		}
		expect(error).not.toHaveBeenCalled();
	});

	it('kills an opponent with the Scale, unless the Zodiac Shield cancels it once', () => {
		let killed = 0;
		let cancelled = 0;
		for (const seed of SEEDS) {
			const weak = () => [dinoz(3, { items: [Item.SCALE], life: 1 }), dinoz(4)];
			const usesOf = (r: ReturnType<typeof fight>) =>
				r.steps.filter(s => s.action === 'itemUse' && s.itemId === Item.SCALE).length;
			const plain = fight([dinoz(1), dinoz(2)], weak(), [], seed);
			if (usesOf(plain) > 0 && plain.attackers.some(a => a.hpLost === 100)) killed++;
			const shielded = fight([dinoz(1), dinoz(2)], weak(), [ZODIAC], seed);
			if (shielded.castleSpellsUsed.includes(ZODIAC)) {
				cancelled++;
				expect(usesOf(shielded)).toBe(0);
			}
		}
		expect(killed).toBeGreaterThan(10);
		expect(cancelled).toBeGreaterThan(10);
	});

	it('returns Hypnosis against its caster, in both camps', () => {
		const used = { attacker: 0, defender: 0 };
		for (const seed of SEEDS) {
			for (const side of ['attacker', 'defender'] as const) {
				const casters = [dinoz(1, { skills: [Skill.HYPNOSE], life: 400 }), dinoz(2, { life: 400 })];
				const others = [dinoz(3, { life: 400 }), dinoz(4, { life: 400 })];
				const result =
					side === 'attacker' ? fight(casters, others, [MIRROR], seed) : fight(others, casters, [MIRROR], seed);
				// Everyone is back in their team at the end
				expect(result.attackers).toHaveLength(2);
				expect(result.defenders).toHaveLength(2);
				if (!result.castleSpellsUsed.includes(MIRROR)) continue;
				used[side]++;
				const step = result.steps.find(s => s.action === 'hypnotize');
				if (step?.action === 'hypnotize') expect(step.target.id).toBe(1);
				expect(result.steps.some(s => s.action === 'skillActivate' && s.skill === Skill.HYPNOSE)).toBe(false);
			}
		}
		expect(used.attacker).toBeGreaterThan(5);
		expect(used.defender).toBeGreaterThan(5);
	});

	it('only cancels Hypnosis when the caster is alone', () => {
		let used = 0;
		for (const seed of SEEDS) {
			const caster = dinoz(1, { skills: [Skill.HYPNOSE], life: 400 });
			const result = fight([caster], [dinoz(3), dinoz(4)], [MIRROR], seed);
			if (!result.castleSpellsUsed.includes(MIRROR)) continue;
			used++;
			expect(result.steps.some(s => s.action === 'hypnotize')).toBe(false);
		}
		expect(used).toBeGreaterThan(5);
	});

	it('plays every spell together', () => {
		const all = Object.values(ClanShopItem).slice(2) as CastleSpell[];
		for (const seed of SEEDS) {
			const team = (from: number) =>
				[0, 1, 2].map(i => dinoz(from + i, { skills: [Skill.HYPNOSE], items: [Item.SCALE] }));
			const result = fight(team(1), team(11), all, seed);
			expect(Object.values(FightOutcome)).toContain(result.outcome);
			expect(new Set(result.castleSpellsUsed).size).toBe(result.castleSpellsUsed.length);
		}
		expect(error).not.toHaveBeenCalled();
	});
});

describe('computeRepelledPoints', () => {
	it.each([
		[0, [], 1],
		[24, [], 1],
		[25, [], 0],
		[0, ['wind'], 2],
		[24, ['wind'], 1],
		[25, ['wind'], 0]
	])('%i points already won, spells %j: %i', (won, spells, points) => {
		expect(computeRepelledPoints(won, spells)).toBe(points);
	});
});
