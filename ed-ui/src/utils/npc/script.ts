import type { Instruction } from './movie';
import { Clip } from './stage';

const MAX_STEPS = 10_000;

function getMember(target: unknown, name: string): unknown {
	if (!(target instanceof Clip)) return undefined;
	switch (name) {
		case 'this':
			return target;
		case '_root':
			return target.stage.root;
		case '_parent':
			return target.parent;
		case '_currentframe':
			return target.frame;
		case '_totalframes':
			return target.length;
		case '_visible':
			return target.visible;
	}
	const own = target.variables.get(name) ?? target.child(name);
	return own ?? (target.parent ? undefined : target.stage.variables.get(name));
}

function setMember(target: unknown, name: string, value: unknown): void {
	if (!(target instanceof Clip)) return;
	if (name === '_visible') target.visible = !!value;
	// The scripts only ever empty the filters
	else if (name === 'filters') target.noFilters = true;
	else target.variables.set(name, value);
}

function callMethod(target: unknown, name: string, args: unknown[]): void {
	if (!(target instanceof Clip)) return;
	switch (name) {
		case 'gotoAndPlay':
			return target.goTo(args[0], true);
		case 'gotoAndStop':
			return target.goTo(args[0], false);
		case 'play':
			target.playing = true;
			return;
		case 'stop':
			target.playing = false;
			return;
	}
	throw new Error(`Unknown method in an NPC script: ${name}`);
}

/** Indexes of the `GetProperty` action. */
const PROPERTIES: Record<number, string> = { 4: '_currentframe', 5: '_totalframes', 7: '_visible' };

/** Runs a script of a frame: the few ActionScript 2 instructions that the NPCs use. */
export function runScript(clip: Clip, script: Instruction[]): void {
	const stack: unknown[] = [];
	const number = () => Number(stack.pop() ?? 0);
	const text = () => String(stack.pop());
	const args = () => Array.from({ length: number() }, () => stack.pop());
	const random = (max: number) => Math.floor(clip.stage.random() * max);

	for (let i = 0, steps = 0; i < script.length && steps < MAX_STEPS; i++, steps++) {
		const [name, value] = script[i];
		switch (name) {
			case 'push':
				stack.push(value);
				break;
			case 'undef':
				stack.push(undefined);
				break;
			case 'pop':
				stack.pop();
				break;
			case 'getv':
				stack.push(getMember(clip, text()));
				break;
			case 'setv': {
				const assigned = stack.pop();
				setMember(clip, text(), assigned);
				break;
			}
			case 'getm': {
				const member = text();
				stack.push(getMember(stack.pop(), member));
				break;
			}
			case 'setm': {
				const assigned = stack.pop();
				const member = text();
				setMember(stack.pop(), member, assigned);
				break;
			}
			case 'getp': {
				const property = PROPERTIES[number()];
				const target = stack.pop();
				stack.push(getMember(target instanceof Clip ? target : clip, property));
				break;
			}
			case 'arr':
				stack.push(args());
				break;
			case 'callm': {
				const method = text();
				const target = stack.pop();
				stack.push(callMethod(target, method, args()));
				break;
			}
			case 'rand':
				stack.push(random(number()));
				break;
			case 'add': {
				const right = stack.pop();
				const left = stack.pop();
				const isText = typeof left === 'string' || typeof right === 'string';
				stack.push(isText ? `${left}${right}` : Number(left ?? 0) + Number(right ?? 0));
				break;
			}
			case 'sub': {
				const right = number();
				stack.push(number() - right);
				break;
			}
			case 'eq': {
				// ActionScript compares as JavaScript does: `null == undefined`, `'1' == 1`
				const right = stack.pop();
				stack.push(stack.pop() == right);
				break;
			}
			case 'not':
				stack.push(!stack.pop());
				break;
			case 'if':
				if (stack.pop()) i = Number(value) - 1;
				break;
			case 'jmp':
				i = Number(value) - 1;
				break;
			case 'play':
				clip.playing = true;
				break;
			case 'stop':
				clip.playing = false;
				break;
			// A `play` follows when the script is a `gotoAndPlay`
			case 'goto':
				clip.goTo(value, false);
				break;
			case 'goto2':
				clip.goTo(stack.pop(), !!value);
				break;
			default:
				throw new Error(`Unknown instruction in an NPC script: ${name}`);
		}
	}
}
