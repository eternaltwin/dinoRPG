import type { DirectiveBinding, ObjectDirective } from 'vue';

type PressBinding = DirectiveBinding<boolean | undefined>;

/** Elements the browser already focuses and activates with the keyboard. */
const NATIVE = 'button, input, select, textarea, a[href]';

function onKeydown(this: HTMLElement, event: KeyboardEvent): void {
	// A key pressed on a button inside the element is for that button
	if (event.target !== this || (event.key !== 'Enter' && event.key !== ' ')) return;
	// Space would scroll the page
	event.preventDefault();
	if (!event.repeat) this.click();
}

function sync(el: HTMLElement, { value, modifiers }: PressBinding): void {
	if (el.matches(NATIVE)) return;
	if (value === false) {
		el.removeAttribute('tabindex');
		if (el.dataset.pressRole) el.removeAttribute('role');
		return;
	}
	el.tabIndex = 0;
	if (!modifiers.plain && !el.hasAttribute('role')) {
		el.setAttribute('role', 'button');
		el.dataset.pressRole = 'true';
	}
}

/**
 * Makes an element with a `@click` usable with the keyboard: reachable with Tab, activated by Enter and Space,
 * announced as a button.
 *
 * Prefer a `<button>` or a link for new elements: this is for images, rows and blocks which cannot easily be one.
 *
 * - `v-press="false"`: the element does nothing at the moment, Tab skips it.
 * - `v-press.plain`: keeps the role of the element, for a table row or a block containing other controls.
 */
export const press: ObjectDirective<HTMLElement, boolean | undefined> = {
	mounted(el, binding) {
		sync(el, binding);
		if (!el.matches(NATIVE)) el.addEventListener('keydown', onKeydown);
	},
	updated(el, binding) {
		if (binding.value !== binding.oldValue) sync(el, binding);
	},
	unmounted(el) {
		el.removeEventListener('keydown', onKeydown);
	}
};
