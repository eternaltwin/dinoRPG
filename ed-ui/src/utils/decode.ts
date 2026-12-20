import { type IoType, readOrThrow } from 'kryo';
import { JSON_VALUE_READER } from 'kryo-json/json-value-reader';

/**
 * The backend relays Eternaltwin's wire format; decoding it with the `@eternaltwin/core` codecs gives
 * the official types (camelCase, `Date`, `ObjectType` symbols) and rejects a payload that does not
 * match them.
 */
export function decode<T>(type: IoType<T>, data: unknown): T {
	return readOrThrow(type, JSON_VALUE_READER, data as never);
}
