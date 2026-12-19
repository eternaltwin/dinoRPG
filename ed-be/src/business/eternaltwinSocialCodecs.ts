import { $ForumGrammar } from '@eternaltwin/core/forum/forum-grammar';
import { $NullableShortUser, $ShortUser } from '@eternaltwin/core/user/short-user';
import { CaseStyle, type IoType } from 'kryo';
import { ArrayType } from 'kryo/array';
import { $Boolean } from 'kryo/boolean';
import { $Date } from 'kryo/date';
import { IntegerType } from 'kryo/integer';
import { LiteralUnionType } from 'kryo/literal-union';
import { $Null } from 'kryo/null';
import { RecordType } from 'kryo/record';
import { TryUnionType } from 'kryo/try-union';
import { $Ucs2String } from 'kryo/ucs2-string';
import { $UuidHex } from 'kryo/uuid-hex';
import type { FriendStatus } from '@drpg/core/models/eternaltwin/EternaltwinSocial';

/**
 * Wire format of the top bar, friends and messages of Eternaltwin. `@eternaltwin/core` ships no codec
 * for them (0.17.7), unlike the forum. Only the fields the game reads are listed: the others are ignored.
 */

const changeCase = CaseStyle.SnakeCase;
const $Count = new IntegerType({ min: 0, max: Number.MAX_SAFE_INTEGER });
const nullable = <T>(type: IoType<T>) => new TryUnionType<T | null>({ variants: [$Null, type] });
const listOf = <T>(itemType: IoType<T>) => new ArrayType<T>({ itemType, maxLength: 100_000 });

export const $TopbarGames = listOf(
	new RecordType({
		properties: {
			key: { type: $Ucs2String },
			name: { type: $Ucs2String },
			description: { type: nullable($Ucs2String) },
			url: { type: $Ucs2String },
			favicon: { type: $Ucs2String }
		},
		changeCase
	})
);

export const $TopbarUsers = listOf(
	new RecordType({ properties: { id: { type: $UuidHex }, name: { type: $Ucs2String } }, changeCase })
);

export const $TopbarMe = new RecordType({
	properties: {
		messages: { type: nullable(new RecordType({ properties: { unreadThreadCount: { type: $Count } }, changeCase })) },
		friends: { type: nullable(new RecordType({ properties: { receivedRequestCount: { type: $Count } }, changeCase })) }
	},
	changeCase
});

export const $FriendList = new RecordType({
	properties: { items: { type: listOf(new RecordType({ properties: { user: { type: $ShortUser } }, changeCase })) } },
	changeCase
});

export const $Relation = new RecordType({
	properties: {
		status: {
			type: new LiteralUnionType<FriendStatus>({
				type: $Ucs2String,
				values: ['None', 'RequestSent', 'RequestReceived', 'Friend', 'Blocked']
			})
		}
	},
	changeCase
});

export const $WireThread = new RecordType({
	properties: {
		id: { type: $UuidHex },
		title: { type: $Ucs2String },
		lastMessageAt: { type: $Date },
		messageCount: { type: $Count },
		participants: {
			type: listOf(
				new RecordType({ properties: { user: { type: $ShortUser }, isRemoved: { type: $Boolean } }, changeCase })
			)
		},
		self: {
			type: new RecordType({
				properties: {
					isArchived: { type: $Boolean },
					isPinned: { type: $Boolean },
					unreadCount: { type: $Count }
				},
				changeCase
			})
		}
	},
	changeCase
});

export const $WireThreadListing = new RecordType({
	properties: {
		offset: { type: $Count },
		limit: { type: $Count },
		count: { type: $Count },
		items: { type: listOf($WireThread) }
	},
	changeCase
});

export const $WireMessage = new RecordType({
	properties: {
		id: { type: $UuidHex },
		number: { type: $Count },
		author: { type: $NullableShortUser },
		createdAt: { type: $Date },
		html: { type: nullable($Ucs2String) }
	},
	changeCase
});

export const $WireThreadPage = new RecordType({
	properties: {
		thread: { type: $WireThread },
		pinned: { type: nullable($WireMessage) },
		messages: { type: listOf($WireMessage) },
		canWrite: { type: $Boolean },
		grammar: { type: $ForumGrammar }
	},
	changeCase
});

export const $WireCreatedThread = new RecordType({
	properties: { thread: { type: $WireThread }, refused: { type: listOf($ShortUser) } },
	changeCase
});

export type WireThread = ReturnType<(typeof $WireThread)['clone']>;
export type WireMessage = ReturnType<(typeof $WireMessage)['clone']>;
