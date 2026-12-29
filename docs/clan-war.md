# Clan Event War — Developer Reference

A maintainer's guide to the **clan event war**: the lifecycle of an event and of a war, the data
model, the REST surface, the settings and formulas, and what happens at a restart.

> **Scope.** The admin form only creates `war` events. `mana_war` (`ClanEventType`) has no rules of its own:
> `WAR_EVENT_TYPES` makes the code below treat an existing one as a war event.

The player version of the rules is the help page `ed-ui/src/i18n/helpPages/{fr,en,de,es}/18-gdc.md`. It
quotes the default numbers: update the 4 files when a default of [§5](#5-settings-and-constants) changes.

---

## 1. Overview

During a time-boxed event, clans build a castle at a secret place, declare wars paid in ingredients, defend
their castle with a line of dinoz, assault the enemy castles, buy improvements in the clan shop, and earn **reputation**, which gives
the final ranking and the rewards. Castles, defenders, places and rankings belong to one event; only the clan
treasure is kept from one event to the next.

### Layers

```
routes/clan.war.routes.ts            REST endpoints under /api/v1/clan/war
  → business/clanWar.ts              entry point: re-exports, boot, war status, forfeit
      → business/clanWar*.ts         one file per subject (below)
          → dao/clanWarDao.ts        locks, treasure, castle life, rankings
              → Prisma → PostgreSQL
```

Backend files, in `ed-be/src/`:

| File                                | Content                                                                                                                                                  |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `business/clanWar.ts`               | `scheduleWarExpiration`, `warStatus`, `forfeitWar`; re-exports the functions the routes use                                                              |
| `business/clanWarEvent.ts`          | `eventState` (for the front), `currentWar` (active event or error), `parseWarEvent` (config + settings)                                                  |
| `business/clanWarCastle.ts`         | `buildClanCastle` (build and rebuild), `castleStatus`, `addDefender`, `removeDefender`, `updateDefenseOrder`, `getSortedDefenders`                       |
| `business/clanWarDeclaration.ts`    | `declareWar`, `previewWar`, `findDeclareWarBlocker` (same checks for both), `computeDeclarationStakes`                                                   |
| `business/clanWarAssault.ts`        | `attackCastle`, `computeDefenderTeam`, alerts to the defenders                                                                                           |
| `business/clanWarDetails.ts`        | `getWarDetails`                                                                                                                                          |
| `business/clanWarShop.ts`           | `getClanShop`, `buyClanShopItem`, `findShopBlocker`                                                                                                      |
| `business/clanWarRepair.ts`         | `repairCastle`, `applyRepairTick`, `resumeRepairs`                                                                                                       |
| `business/clanWarResolution.ts`     | `resolveClanWar`, `resolveDestroyedCastle`, `closeEventWars`, `scheduleWarJobs`, `alertWarEnding`, `announceResolution`                                  |
| `business/clanWarClosureService.ts` | End of an event: `closeWarEvent`, `closeEndedWarEvents`, `scheduleClosureOfWarEvent`, `scheduleWarEventClosure`                                          |
| `business/clanWarHallService.ts`    | `computeWarHall`, `getWarHall`, `getClanWarTitles`, `getWarRewards`                                                                                      |
| `business/clanEventService.ts`      | `findActiveWarEvent`, `findVisibleWarEvent`, `isClanRosterLockedByWar`                                                                                   |
| `business/rewardPayoutService.ts`   | Payment of epic rewards, shared with the clan championship                                                                                               |
| `business/clanService.ts`           | Roster lock (`assertRosterNotLocked`) and closed donations (`giveClanIngredients`)                                                                       |
| `business/adminService.ts`          | `startClanWarEvent`: creation of an event                                                                                                                |
| `business/dinozService.ts`          | `getAvailableActions`: `WAR_DEFEND`, `WAR_REMOVE`, `WAR_ATTACK`                                                                                          |
| `cron/clanWarProspector.ts`         | `prospector`, `scheduleProspector`                                                                                                                       |
| `dao/clanWarDao.ts`                 | `lockCastles`, `lockWar`, `lockOpenWarsAgainst`, `lockClan`, `changeCastleLife`, `consumeTreasure`, `refundTreasure`, `getLockedRankings`, `saveRanking` |
| `dao/clansDao.ts`                   | `WAR_RANKING_ORDER`, `getRankingWarClansRequest`, `getWarHistory`, release of the defenders of a leaving member                                          |
| `utils/warCalculation.ts`           | Pure functions: reputation, points, shares, refund, Prospector, repair tick                                                                              |

Shared with the front, in `core/src/`: `models/clan/clanWarSettings.mts` (settings, defaults, bounds),
`models/clan/clanWar.mts` (constants, damage, repair presets, `ClanWarAlert`),
`models/clan/warCalculation.mts` (costs), `models/clan/clanEventConfig.mts` and `returnTypes/ClanWar.mts`
(every API type).

### Concurrency

Every write of a war happens in a transaction (`WAR_TRANSACTION`) that first locks the rows it depends on,
**always in this order**: castles, wars, clans, rankings. Keep it, or two transactions may deadlock. Read a row
after its lock, not before. Castle life only changes through `changeCastleLife`, an SQL update bounded between 0
and `maxLife`. Notifications, history and jobs come after the commit.

---

## 2. Lifecycle of an event

### 2.1 Creation

`startClanWarEvent()` takes an `EventForm`: start date, `duration` in **weeks**, places, one nullable reward per
tier, and optional `settings`. It refuses an event that is over, without a valid war place (`placeList[…].warPlace`),
with a reward that is not of type `RewardType.WAR`, with a setting out of its bounds,
too short for a single war, or overlapping another clan event. `ClanEvent.config` holds a serialized
`ClanWarEventConfig`:

```ts
type ClanWarEventConfig = {
	eventType: ClanEventType.war | ClanEventType.mana_war;
	rewards: { winner; podium; participant }; // Reward or null
	fight: { defenderActiveMax: 50 };
	warPlaces: PlaceEnum[]; // where castles may appear
	settings?: Partial<ClanWarSettings>;
};
```

Never read `config.settings` directly: `getClanWarSettings(config)` adds the defaults, also for the events created
before the settings existed.

### 2.2 Active, visible, closed

- **Active** (`findActiveWarEvent`): `startDate <= now < endDate` and `closedAt` is null. Required by every action of the
  war.
- **Visible** (`findVisibleWarEvent`): the active event, else the last closed one, for `RESULT_VISIBLE_DAYS` (7) after its
  `endDate`. Used by `eventState`, the war ranking and the reputation shown on the clan pages.
- **Closed**: `closedAt` is set. It is written once, by the closure.

### 2.3 Roster lock and new members

- During the last `rosterLockDays` of the event, and until its closure, nobody can join (request or acceptance), leave, be
  excluded from, or delete a clan that has a `ClanWarRanking` in this event (`isClanRosterLockedByWar`). A request can
  still be denied or canceled. The reason: the closure pays the members of that moment.
- A member can assault only `newMemberHours` after `ClanMember.dateJoin`. They can defend at once.

### 2.4 Donations

`giveClanIngredients()` refuses donations unless a war event is active: the treasure only serves the war.

### 2.5 Closure and payment

`closeWarEvent(eventId)` runs one second after `endDate`:

1. `closeEventWars(eventId)` resolves every war still open with `endReason: eventClosed` (the defender wins, usual points).
2. One transaction, under a `FOR UPDATE` lock of the event, stops if `closedAt` is set, the event is not over, or a war is
   still open. It then:
   - computes the hall of fame (`computeWarHall`), whose ranking is final;
   - pays the epic rewards to the current members of each ranked clan. Tiers are **exclusive**: rank 1 `winner`, ranks 2 and
     3 `podium`, the others `participant`. A reward already owned is not given twice;
   - frees every defender and deletes every castle. If another war event is already active (a very late closure), the castles
     are kept and an error is logged;
   - sets `closedAt` and `results`, and writes the `ClanWarEventClosed` log.
3. After the commit, players are notified and the announced rewards enter the pantheon.

A failure rolls everything back, is reported on Discord and tried again 10 minutes later (`war_event_closure_retry`).

> **Never clear `closedAt`.** It is the only guard of the payment. The migration `20261226120000_clan_war_rework` set it on the
> events already over, whose rewards were given by hand; it also closed their open wars and deleted their castles.

### 2.6 Hall of fame

`ClanEvent.results` is the JSON text of a `WarHallOfFame`: final ranking (`WAR_RANKING_ORDER`: reputation, then `totalPWin`,
then clan id), longest siege, biggest assault, best attacker, best defender, totals. Names are snapshots. For the events
closed without `results`, it is computed at each read, without the records (they have no assault row). The longest siege only
considers wars that were assaulted and ended by `expiration` or `eventClosed`. `getClanWarTitles` gives the ranks 1 to 3 of a
clan.

---

## 3. Lifecycle of a war

### 3.1 Castle

`buildClanCastle()` requires `CLAN_BUILD_CASTLE` and no standing castle. It creates the `ClanWarRanking` of the clan
(reputation 100) when missing.

|              | First castle                     | Rebuild (castle at 0)                  |
| ------------ | -------------------------------- | -------------------------------------- |
| Cost         | `castleBuildCost`                | free                                   |
| Life         | `castleLife` / `castleLife`      | `castleLife` / `castleLife`            |
| Place        | random in `warPlaces`            | the same                               |
| Defenders    | none                             | the survivors are still there          |
| Also         | the rest of the treasure is kept | `alertsSent` emptied, repairs finished |
| Clan history | `CASTLE_BUILD`                   | `CASTLE_REBUILD`                       |

A rebuilt castle has no protection: a war can be declared on it at once.

The place of a castle is a secret of its clan: no response may give it to anyone else.

### 3.2 Declaration

`declareWar()` and `previewWar()` share `loadDeclaration()` and `findDeclareWarBlocker()`. The first blocker wins, in the
order of `DeclareWarBlocker`: `noEvent`, `noClan`, `sameClan`, `noRight` (`WAR_OFFICER`), `tooLate`, `noCastle`, `alreadyAtWar`
(one attack at a time), `noCastleOpponent`, `shielded`, `defenderAlreadyUnderAttack` (`MAX_SIMULTANEOUS_ATTACKERS`),
`notEnoughIngredients`.

- `assaultsStartAt = now + preparationHours`, `endsAt = assaultsStartAt + warHours`. `tooLate` means after
  `lastDeclarationDate(endDate)`, so that a war ends before its event.
- `ClanWar.cost` stores the value really taken, for the refund.
- The shield of the attacker breaks (`shieldedUntil` is cleared).
- Jobs: `war_<id>` and `war_ending_<id>`. History and notifications: `WAR_START` / `WAR_ATTACKED`.

### 3.3 Clan shop

`getClanShop()` lists the items (`ClanShopItem`) for the members of a clan, `buyClanShopItem()` sells one to a `WAR_OFFICER`.
Both use `findShopBlocker()`; the first blocker wins, in the order of `ClanShopBlocker`. The price is taken from the treasure.

| Item       | Price          | Effect                                                                                           | Refused                                                                                 |
| ---------- | -------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `shield`   | `shieldCost`   | `ClanCastle.shieldedUntil`: nobody can declare war on the clan. Broken by its own declaration    | already shielded, end of the event, bought less than 36 h ago, any open war of the clan |
| `teleport` | `teleportCost` | another random place of `warPlaces`; the defenders stay behind and are freed; the shield is kept | open war against the clan, no other place                                               |
| spells     | `SPELL_PRICES` | added to `ClanCastle.spells`, see below                                                          | already active                                                                          |

All need a standing castle. The purchase locks the castle, as a declaration does: a war declared at the same time is either
seen by the purchase, or stopped by the shield. History: `CASTLE_SHIELD` / `CASTLE_TELEPORT` / `CASTLE_SPELL`.

The shield lasts `SHIELD_HOURS` (24), but never covers the last `SHIELD_FORBIDDEN_END_HOURS` (48) of the event: `shieldEnd()`
shortens it. `SHIELD_COOLDOWN_HOURS` (36) runs from the purchase (`shieldBoughtAt`), also when the shield was broken.

**Spells** (`CastleSpell`). They survive a destruction, and go with the castle when the event closes. An assault reads them
under the lock of the castle and removes, in the same transaction, those that had an effect.

| Spell                                          | Used up when                                 | Where                                                                   |
| ---------------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------------- |
| `healMinor` / `heal` / `healMajor`             | a surviving defender was hurt                | `healDefenders()`: 10 / 30 / 100, added together                        |
| `celestial`                                    | it added a defender                          | `computeDefenderTeam()`: +2, team of `MAX_FIGHTING_DEFENDERS` at most   |
| `drought` / `surge`                            | there was a fight                            | `getFighters()`: water / lightning of all the fighters at zero          |
| `polarStorm` / `deforestation` / `anticyclone` | there was a fight                            | `getFighters()`: fire / wood / air of all the fighters at zero          |
| `fear`                                         | there were two attacking dinoz or more       | `frightenAttacker()`: one leaves, without xp nor damage to the castle   |
| `monster`                                      | always, even without any defender            | `getCastleMonster()`: by the level of the best attacker, never captured |
| `zodiac`                                       | a `Scale` was cancelled                      | `checkDeaths()`                                                         |
| `mirror`                                       | an Hypnosis was sent back, whatever the camp | `Skill.HYPNOSE`: only cancelled when its caster is alone in its team    |
| `beyond`                                       | never                                        | `addDefender()`: 5 more places                                          |
| `reinforced`                                   | never                                        | `computeDefenderTeam()`: +1                                             |
| `fog`                                          | never                                        | `getFogSeconds()`: 30 s after the last assault, whoever led it          |
| `wind`                                         | never                                        | `computeRepelledPoints()`: 2 points, within the same limit per war      |
| `red` / `black`                                | never, one replaces the other                | `castleColor()`: `color` of the castle in the animation                 |

In the fight engine, `useCastleSpell()` announces a spell (`fight.announcement.<spell>`) and lists it in
`castleSpellsUsed`. A fight without spells draws the same random numbers as before.

### 3.4 Defence

- `addDefender()` — an alive and available dinoz of the player, at the place of a standing castle, within
  `fight.defenderActiveMax`. It becomes `unavailableReason = defending` and goes to the end of `defenseOrder`.
- `removeDefender()` — works even without an active event, a castle or a clan, so that no dinoz stays stuck.
- `updateDefenseOrder()` — `WAR_OFFICER`. The client sends the order it knew; a different one gives a 409.
- A member who leaves or is excluded takes their defenders out.

### 3.5 Assault

`attackCastle()` — the leading dinoz and its followers, at the place of the enemy castle, both castles standing, after
`assaultsStartAt`, player not a new member. The `WAR_ATTACK` action follows the same dates, so it is **not** shown during the
preparation.

1. The team is engaged once: `fight` is spent and `unavailableReason = restingAttack`, freed after `RESTING_ATTACK_TIMER` by
   the job `restingAttack_<dinozId>`.
2. `computeDefenderTeam()` takes the defenders in the order of the line until their total level reaches the one of the
   team, 6 at most.
3. The fight uses `CLAN_WAR_PVP_RULES`.
4. Victory: `computeAssaultDamage()`, limited by `maxAssaultDamage` and the life left. `splitAssaultDamage()` spreads the
   applied damage between the survivors in the animation.
5. Defeat: `repelledAssaults + 1` for the defending clan, for the first `MAX_REPELLED_POINTS_PER_WAR` of the war.
6. Xp: attackers when they win; defenders in full when they repel, times `DEFEATED_DEFENDER_XP_FACTOR` when beaten. Nothing for
   a fighter that escaped. A dead defender leaves the castle.
7. A `ClanWarAssault` row is written in all cases.
8. Castle at 0: `resolveDestroyedCastle()` in the same transaction.

Alerts to the defending clan: `FIRST_ASSAULT`, and `CASTLE_LIFE` when the life passes under a value of
`CASTLE_ALERT_THRESHOLDS` (once each per castle; several at once make a single alert, for the lowest). None of them is sent
for the assault that destroys the castle.

### 3.6 Repairs

`repairCastle()` — `WAR_OFFICER`, `0 < currentLife < maxLife`, at most `REPAIR_MAX_STACK` repairs in progress. `hpPerTick` 1
to 10, `frequency` in `RepairFrequency`, `tick` 1 to `REPAIR_MAX_TICKS`. Only the useful ticks (`usefulRepairTicks`) are stored
and billed. The front offers `REPAIR_PRESETS`, and these fields as advanced settings.

The job `repair_<id>` (`*/<frequency> * * * *`) calls `applyRepairTick()`, which reads `appliedTicks` in the database.
**In progress = `finishedAt` is null.** `finishedAt` is set when the ticks are done, `REPAIR_MAX_HP` is reached, the castle is full,
destroyed or rebuilt. A deleted castle takes its repairs with it.

### 3.7 Resolution

| `endReason`       | Trigger                                      | `winnerClanId` |
| ----------------- | -------------------------------------------- | -------------- |
| `castleDestroyed` | The assault of this war destroyed the castle | attacker       |
| `stolen`          | Another war destroyed the castle             | defender (\*)  |
| `expiration`      | Job `war_<id>` at `endsAt`                   | defender       |
| `forfeit`         | `forfeitWar()`, attacker only                | defender       |
| `eventClosed`     | `closeEventWars()`                           | defender       |

(\*) For the history only: the defender loses its castle and wins no point, and the attacker may win a share.

A war is over when `winnerClanId` is set. `resolveClanWar()` locks the war and stops if it is already over, so a job, an assault
and a restart can meet without counting anything twice. `endReason` is null on the wars resolved before the column:
`getWarHistory` then reads their `ClanWarResolved` log.

**Castle still standing** (`resolveDefendedWar`): the attacker loses its points in all cases. The defender wins points and
resets its `downtimeCount` only if the war had at least one assault.

**Castle destroyed** (`resolveDestroyedCastle`): every open war against this castle ends at once.

- Each attacker gets the points of a victory times its share of the damage, from its own reputation. The destroyer adds
  `FINAL_BLOW_BONUS`.
- The defender loses once (the points of a victory of the destroyer) and gets `downtimeCount + 1`.
- An attacker, other than the destroyer, whose share is below `REFUND_DAMAGE_SHARE` gets `REFUND_COST_FACTOR` of its `cost` back,
  as ingredients (`computeRefundIngredients`: the most expensive first, never above the value).
- `stolen` wars: `WAR_SHARED` (history, every member notified) when points were won, else `WAR_STOLEN` (history, leader notified).

In both cases the points **won** are multiplied by `REPEAT_WAR_FACTORS`, from the number of wars that brought points to this clan
against the same opponent during the last `REPEAT_WAR_DAYS`, whoever attacked. Losses are never reduced.

### 3.8 The Prospector

`prospector()` visits every ranked clan twice a day, at a random minute of each window, while an event is active.

- **Castle standing**: `castleStandingStreak + 1`, and `prospectorReward` points if the clan is "active": a war in progress, or one
  that ended within `prospectorActivityHours` and had at least one assault (`getClansAtWarSince`). Otherwise 0.
- **Castle destroyed**: `castleDownStreak + 1`, and a penalty that grows after `PROSPECTOR_DESTROYED_GRACE_VISITS` visits.

---

## 4. Data model

Source of truth: `ed-be/prisma/schema.prisma`.

| Model              | Key fields                                                                                                                                                                                                                                           |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ClanEvent`        | `eventType`, `startDate`, `endDate`, `config` (JSON text), `closedAt?`, `results?` (JSON text of `WarHallOfFame`)                                                                                                                                    |
| `ClanWar`          | `eventId`, `attackerClanId`, `defenderClanId`, `startedAt`, `assaultsStartAt`, `endsAt` (brought forward when the war ends early), `winnerClanId?`, `endReason?`, `isCastleDestroyed`, `cost`, `attackerPoints`, `defenderPoints`, `endingAlertSent` |
| `ClanWarAssault`   | `warId`, `playerId?` and `playerName` (snapshot), `victory`, `damage`, `castleLifeAfter`, `repelledPoints`, `archiveId?`, `defenderIds` (owners of the dinoz that defended), `createdAt`                                                             |
| `ClanWarRanking`   | `clanId` + `eventId` (unique), `reputation`, `totalPWin`, `totalPLost`, `downtimeCount`, `repelledAssaults`, `castleStandingStreak`, `castleDownStreak`                                                                                              |
| `ClanCastle`       | `clanId` (unique), `placeId`, `maxLife`, `currentLife`, `defender` (Dinoz[]), `defenseOrder`, `shieldedUntil?`, `shieldBoughtAt?`, `spells`, `alertsSent`                                                                                            |
| `ClanCastleRepair` | `castleId`, `hpPerTick`, `frequency` (minutes), `totalTicks`, `appliedTicks`, `startedAt`, `endsAt`, `finishedAt?`                                                                                                                                   |

`attackerPoints` and `defenderPoints` only hold points **won**; the losses go to `totalPLost`. A fight shows the place of the
castle, so `getWarDetails` returns a null `archiveId` to the other clans until the event is closed (a destroyed castle is rebuilt at the same place). It is also null
when the fight was purged.

---

## 5. Settings and constants

### Settings of an event

`ClanWarSettings`, tuned by the admin at the creation. Integers only.

| Setting                   | Default | Bounds         | Use                                                   |
| ------------------------- | ------- | -------------- | ----------------------------------------------------- |
| `preparationHours`        | 6       | 0 – 48         | Hours between a declaration and the first assault     |
| `warHours`                | 24      | 1 – 168        | Hours of assaults, after the preparation              |
| `castleLife`              | 300     | 50 – 5 000     | Life of a new castle, maximum life of any castle      |
| `castleBuildCost`         | 8 000   | 0 – 1 000 000  | Treasure value of the first castle, a rebuild is free |
| `maxAssaultDamage`        | 50      | 1 – 5 000      | Most damage of one assault                            |
| `prospectorReward`        | 20      | 0 – 500        | Points of a visit to a standing castle                |
| `prospectorActivityHours` | 72      | 1 – 336        | How recent the last war must be to get them           |
| `newMemberHours`          | 48      | 0 – 336        | Wait of a new member before an assault                |
| `rosterLockDays`          | 7       | 0 – 60         | Days of roster lock at the end of the event (0: none) |
| `shieldCost`              | 150 000 | 0 – 10 000 000 | Price of the shield in the clan shop                  |
| `teleportCost`            | 100 000 | 0 – 10 000 000 | Price of the teleportation in the clan shop           |

### Constants

`core/src/models/clan/clanWar.mts`:

| Constant                            | Value             | Use                                                        |
| ----------------------------------- | ----------------- | ---------------------------------------------------------- |
| `WAR_BASE_VALUE`                    | `11250`           | Base cost of a declaration                                 |
| `WAR_SCALE_PER_100_POINTS`          | `2250`            | Added per full 100 reputation points                       |
| `MAX_SIMULTANEOUS_ATTACKERS`        | `3`               | Open wars against one castle                               |
| `RESTING_ATTACK_TIMER`              | `600000` (10 min) | Rest after an assault                                      |
| `MAX_REPELLED_POINTS_PER_WAR`       | `25`              | Repelled assaults that count, per war                      |
| `DEFEATED_DEFENDER_XP_FACTOR`       | `0.5`             | Xp of beaten defenders                                     |
| `REPEAT_WAR_FACTORS`                | `[1, 0.5, 0.25]`  | Points of the 1st, 2nd, later victories over the same clan |
| `REPEAT_WAR_DAYS`                   | `7`               | Window of the above                                        |
| `FINAL_BLOW_BONUS`                  | `0.2`             | Bonus of the destroyer                                     |
| `REFUND_DAMAGE_SHARE`               | `0.1`             | Share of the damage below which the cost is refunded       |
| `REFUND_COST_FACTOR`                | `0.5`             | Part of the cost refunded                                  |
| `CASTLE_ALERT_THRESHOLDS`           | `[50, 25]`        | Castle life alerts, in percent                             |
| `WAR_ENDING_ALERT_HOURS`            | `2`               | Alert before the end of a war                              |
| `REPAIR_BASE_VALUE`                 | `500`             | Repair cost base                                           |
| `REPAIR_SCALE_FACTOR`               | `1.2`             | Exponent on the life per hour                              |
| `REPAIR_MAX_TICKS`                  | `15`              | Ticks of a repair                                          |
| `REPAIR_MAX_STACK`                  | `2`               | Repairs in progress                                        |
| `REPAIR_MAX_HP`                     | `75`              | Life restored by one repair                                |
| `PROSPECTOR_DESTROYED_PENALTY_BASE` | `3`               | Penalty step of a destroyed castle                         |
| `PROSPECTOR_DESTROYED_GRACE_VISITS` | `1`               | Free visits after a destruction                            |
| `PROSPECTOR_MORNING_WINDOW`         | 6 h – 11 h        | Morning visit, server time                                 |
| `PROSPECTOR_EVENING_WINDOW`         | 18 h – 23 h       | Evening visit, server time                                 |

---

## 6. Formulas

**Costs** (`core/.../warCalculation.mts`). `computeTreasureCost(value, ingredients)` takes the cheapest ingredients first. The value
really taken (`totalValue`) may exceed `value` a little, since an ingredient is not split.

```
war    = WAR_BASE_VALUE + floor(reputation / 100) * WAR_SCALE_PER_100_POINTS
repair = round( round(REPAIR_BASE_VALUE * (hpPerTick * 60 / frequency) ^ REPAIR_SCALE_FACTOR)
                * usefulTicks / REPAIR_MAX_TICKS )
usefulTicks = min(ticks, ceil(REPAIR_MAX_HP / hpPerTick))
```

| Preset   | `hpPerTick` × `ticks` | `frequency` | Duration | Cost   |
| -------- | --------------------- | ----------- | -------- | ------ |
| `slow`   | 5 × 15                | 30 min      | 7 h 30   | 7 924  |
| `normal` | 5 × 15                | 15 min      | 3 h 45   | 18 206 |
| `urgent` | 5 × 15                | 5 min       | 1 h 15   | 68 038 |

**Damage** (`computeAssaultDamage`):

```
min( sum over survivors of max(1, ceil(level / 6)), maxAssaultDamage, castle life )
```

**Points** (`ed-be/src/utils/warCalculation.ts`):

```
pWin (you, enemy) = clamp( 100 * (100 + enemy) / (100 + you), 10, 300 )
pLost(you, enemy) = clamp( 100 * (100 + you) / (100 + enemy), 10, 300 )

castle destroyed  attacker : round( (share + (destroyer ? FINAL_BLOW_BONUS : 0)) * pWin(attacker, defender) * repeatFactor )
                  defender : loses round( pWin(destroyer, defender) )
castle standing   attacker : loses round( pLost(attacker, defender) )
                  defender : round( pLost(attacker, defender) * repeatFactor ), or 0 without any assault
```

**Reputation** (`computeReputation`), recomputed at each change of a ranking:

```
reputation = max( 0, round( 100 * ((500 + totalPWin) / (500 + totalPLost)) ^ 0.8
                            - downtimeCount * (downtimeCount - 1) / 2 ) + repelledAssaults )
```

A point of `totalPWin` is therefore not a point of reputation; `previewWar` returns the real change of the reputation.

**Prospector** (`computeProspectorUpdate`):

```
standing  : totalPWin  += active ? prospectorReward : 0
destroyed : totalPLost += PROSPECTOR_DESTROYED_PENALTY_BASE * max(0, castleDownStreak - PROSPECTOR_DESTROYED_GRACE_VISITS)
```

---

## 7. Jobs and restart

`node-schedule` jobs live in memory only. The database holds what is needed to plan them again.

| Job                       | When                          | At boot                                                                                                   |
| ------------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------- |
| `war_<warId>`             | `endsAt`                      | `scheduleWarExpiration`: an expired war is resolved at once, the others are planned                       |
| `war_ending_<warId>`      | 2 h before `endsAt`           | Same function; sent at once if the time has passed and `endingAlertSent` is false                         |
| `repair_<repairId>`       | every `frequency` minutes     | `resumeRepairs`: resumes from `appliedTicks`. The ticks missed while the server was down are only delayed |
| `restingAttack_<dinozId>` | 10 min after an assault       | Not planned again: every resting dinoz is freed                                                           |
| `prospector`              | next random visit             | `scheduleProspector`: date in `ServerState[prospector]`, run at once if overdue                           |
| `war_event_closure_<id>`  | `endDate` + 1 s               | `scheduleWarEventClosure`: closes the events that ended meanwhile, plans the others                       |
| `war_event_closure_retry` | 10 min after a failed closure | Not planned again: the boot tries the closure itself                                                      |

The boot functions are startup tasks of `server.ts`. They run side by side; the locks and the conditional writes make their order
irrelevant.

---

## 8. REST API

Base `/api/v1/clan/war`, in `routes/clan.war.routes.ts`. The routes with a fixed first segment must stay before `GET /:clanId`.
The leader of a clan has every right.

| Method   | Path               | Business fn          | Access                              | Returns                  |
| -------- | ------------------ | -------------------- | ----------------------------------- | ------------------------ |
| `GET`    | `/`                | `eventState`         | anyone                              | `WarEventState` or empty |
| `PUT`    | `/castle`          | `buildClanCastle`    | `CLAN_BUILD_CASTLE`                 | —                        |
| `GET`    | `/castle`          | `castleStatus`       | clan member                         | `Castle` or null         |
| `GET`    | `/hall`            | `getWarHall`         | player                              | `WarHallEvent[]`         |
| `GET`    | `/titles/:clanId`  | `getClanWarTitles`   | player                              | `ClanWarTitle[]`         |
| `GET`    | `/details/:warId`  | `getWarDetails`      | player                              | `WarDetails`             |
| `GET`    | `/preview/:clanId` | `previewWar`         | player                              | `DeclareWarPreview`      |
| `GET`    | `/shop`            | `getClanShop`        | clan member                         | `ClanShopOffer[]`        |
| `POST`   | `/shop/:item`      | `buyClanShopItem`    | `WAR_OFFICER`                       | —                        |
| `GET`    | `/:clanId`         | `warStatus`          | anyone                              | `AttackStatus[]`         |
| `POST`   | `/:clanId`         | `declareWar`         | `WAR_OFFICER`                       | —                        |
| `DELETE` | `/:warId`          | `forfeitWar`         | `WAR_OFFICER` of the attacking clan | —                        |
| `PUT`    | `/dinoz/:dinozId`  | `addDefender`        | clan member, owner of the dinoz     | defence line             |
| `DELETE` | `/dinoz/:dinozId`  | `removeDefender`     | owner of the dinoz                  | defence line             |
| `PATCH`  | `/dinoz`           | `updateDefenseOrder` | `WAR_OFFICER`                       | `Defender[]`             |
| `PUT`    | `/attack/:dinozId` | `attackCastle`       | member of the attacking clan, owner | `FightResult`            |
| `PUT`    | `/repair`          | `repairCastle`       | `WAR_OFFICER`                       | —                        |

An event is created by `PUT /event/start` of the admin routes (`AdminRole.ADMIN`).

---

## 9. Frontend touchpoints

In `ed-ui/src/`:

| Concern                                | File                                                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| War tab of a clan                      | `components/clans/ClanWar.vue`                                                                                |
| Its parts                              | `components/clans/war/`: `CastleBuild`, `CastleDefence`, `CastleRepair`, `ClanShop`, `DeclareWar`, `WarTable` |
| Page of a war (`/clan/:id/war/:warId`) | `components/clans/war/WarDetails.vue`, with `WarLifeBar`, `WarDamageCurve`                                    |
| War ranking, history, hall of fame     | `components/rankings/ClansRanking.vue`, `WarHistory.vue`, `WarHall.vue`                                       |
| Donations                              | `pages/Ingredients.vue`                                                                                       |
| API client                             | `services/ClanService.ts`                                                                                     |
| Event state                            | `store/clanStore.ts` (`getWarEvent`, `isWarActive`, `isRosterLocked`), helpers in `utils/clanWar.ts`          |
| Admin                                  | `components/admin/EventCreation.vue`, `WarLogsView.vue`, `LogsView.vue`                                       |
| Texts                                  | `i18n/locales/{fr,en,de,es}.json`: `clan.war.*`, `ranking.hall.*`, `notification.clanWar.*`                   |

`clanStore.clanEvent` may be an event that is over (`active: false`): test `isWarActive()`, not its presence, before offering an action.
Enums of Prisma come from `@drpg/prisma/enums`.

---

## 10. Observability

- **Clan history** (`ClanHistoryType`): `CASTLE_BUILD`, `CASTLE_REBUILD`, `CASTLE_SHIELD`, `CASTLE_TELEPORT`, `CASTLE_SPELL`, `WAR_START`, `WAR_ATTACKED`, `WAR_PLAYER_ATTACKED`,
  `WAR_PLAYER_ATTACK`, `WAR_WON`, `WAR_LOSED`, `WAR_DEFENDED`, `WAR_LOSE`, `WAR_FORFEIT`, `WAR_SHARED`, `WAR_STOLEN`.
- **Notifications** (severity `clanWar`): the `clanEvent` of the message is one of the war types above, or a `ClanWarAlert`
  (`WAR_FIRST_ASSAULT`, `WAR_CASTLE_LIFE`, `WAR_ENDING_SOON`), which links to the page of the war.
- **Admin log** (`LogType`): `ClanWarCastleBuilt`, `ClanWarDeclared`, `ClanWarForfeited`, `ClanWarDefenderAdded`,
  `ClanWarDefenderRemoved`, `ClanWarDefenseOrderUpdated`, `ClanWarCastleAttacked`, `ClanWarCastleRepaired`, `ClanWarResolved`,
  `ClanWarShopPurchase`, `ClanWarEventClosed`.
- **Real time (SSE)**: `CLAN_WAR` `{ attacker, hpLost }` to the defending clan at each assault, `CLAN_PROSPECTOR`
  `{ standing, reputation }` to each visited clan.
- **Discord**: a failed closure of an event is reported there.
- **Tests**: `ed-be/src/test/business/clanWar*.test.ts`, `ed-be/src/test/utils/warCalculation.test.ts`.
