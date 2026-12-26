<template>
	<div
		class="map_container"
		ref="container"
		@pointermove="followMouse($event)"
		@touchstart="touchStart($event)"
		@touchmove="drag($event)"
	>
		<div v-if="mapReady" class="full_map" ref="world">
			<img class="map-img" :src="getImgURL('map/map', getPlaceMap() ?? '')" :alt="getPlaceMap()" />
			<svg class="paths" :width="mapSize.width" :height="mapSize.height" aria-hidden="true">
				<line
					v-for="place in targets"
					:key="place.placeId"
					:x1="center(currentPlace).x"
					:y1="center(currentPlace).y"
					:x2="center(place).x"
					:y2="center(place).y"
				/>
				<image
					v-for="(dot, index) in dots"
					:key="index"
					:href="getImgURL('map/icon', 'dot', true)"
					:x="Math.round(dot.x) - 8"
					:y="Math.round(dot.y) - 8"
				/>
			</svg>
			<template v-for="place in placeMap" :key="place.placeId">
				<img
					class="icon"
					:class="{
						myPos: myPos(place.placeId),
						canGo: canGo(place.placeId),
						stuck: !targets.length
					}"
					:src="getImgURL('map/icon', place.icon)"
					:alt="$t(`place.name.${place.name}`)"
					:style="{ left: place.posLeft + 'px', top: place.posTop + 'px' }"
					@click="moveTo(place.placeId)"
					v-press="canGo(place.placeId)"
					@mouseenter="show(place)"
					@mouseleave="hide()"
					@focus="focusPlace(place, $event)"
					@blur="hide()"
				/>
				<template v-if="place.placeId === PlaceEnum.MARAIS_COLLANT && showFloodedSwamp">
					<div class="flooded-swamp" :style="{ left: place.posLeft - 4 + 'px', top: place.posTop - 30 + 'px' }">
						<img
							:src="getImgURL('icons', 'act_move')"
							alt="flooded swamp"
							v-tippy="{
								content: formatContent($t(`place.hint.marais.flooded`)),
								theme: 'small'
							}"
						/>
					</div>
				</template>
				<template v-if="place.placeId === PlaceEnum.MARAIS_COLLANT && showFoggedSwamp">
					<div class="foggy-swamp" :style="{ left: place.posLeft - 4 + 'px', top: place.posTop - 30 + 'px' }">
						<img
							:src="getImgURL('icons', 'act_fight')"
							alt="flooded swamp"
							v-tippy="{
								content: formatContent($t(`place.hint.marais.foggy`)),
								theme: 'small'
							}"
						/>
					</div>
				</template>
			</template>
		</div>
		<div v-if="shownPlace" class="infos" ref="infos" aria-hidden="true">
			<span>{{ $t(`place.name.${shownPlace.name}`) }}</span>
		</div>
		<div v-if="moving" class="cache"></div>
	</div>
</template>

<script lang="ts">
import { defineComponent, PropType } from 'vue';
import { placeList } from '../../constants/index.js';
import { PlaceDisplayed } from '@drpg/core/models/place/PlaceDisplayed';
import { sessionStore, useDinozStore } from '../../store/index.js';
import { DinozService } from '../../services/index.js';
import { itemList } from '@drpg/core/models/item/ItemList';
import { errorHandler } from '../../utils/index.js';
import { DinozFiche } from '@drpg/core/models/dinoz/DinozFiche';
import { UnavailableReason } from '@drpg/prisma/enums';
import { PlaceEnum } from '@drpg/core/models/enums/PlaceEnum';
import { DinozStatusId } from '@drpg/core/models/dinoz/StatusList';
import { SWAMP_FLOODED_DAYS, SWAMP_FOG_DAYS } from '@drpg/core/models/place/PlaceList';
import { clamp, dottedPath, easeScroll, scrollRange, type Point } from '../../utils/worldMap.js';
import dayjs from 'dayjs';

/** From the corner of the 17px icons to their center. */
const ICON_CENTER = 8;

export default defineComponent({
	name: 'WorldMap',
	props: {
		dinozData: { type: Object as PropType<DinozFiche>, required: true }
	},
	data() {
		return {
			sessionStore: sessionStore(),

			placeMap: [] as Array<PlaceDisplayed>,
			mapSize: { width: 0, height: 0 },
			mapReady: false as boolean,
			shownPlace: undefined as PlaceDisplayed | undefined,
			moving: false as boolean,

			// Not used by the template: they change on every frame, which must not render the component again
			scroll: { x: 0, y: 0 } as Point,
			scrollTarget: { x: 0, y: 0 } as Point,
			mouse: undefined as Point | undefined,
			lastTouch: { x: 0, y: 0 } as Point,
			lastFrame: 0,
			animation: 0,
			resizeObserver: undefined as ResizeObserver | undefined,
			PlaceEnum,
			DinozStatusId
		};
	},
	methods: {
		center(place?: PlaceDisplayed): Point {
			return { x: (place?.posLeft ?? 0) + ICON_CENTER, y: (place?.posTop ?? 0) + ICON_CENTER };
		},
		viewSize() {
			const container = this.$refs.container as HTMLElement;
			return { width: container.clientWidth, height: container.clientHeight };
		},
		scrollRange() {
			const places = [this.currentPlace, ...this.targets].map(place => this.center(place));
			return scrollRange(places, this.viewSize(), this.mapSize);
		},
		/** Moves the view inside the map, smoothly unless `immediate`. */
		scrollTo({ x, y }: Point, immediate = false): void {
			const view = this.viewSize();
			this.scrollTarget = {
				x: clamp(x, 0, Math.max(0, this.mapSize.width - view.width)),
				y: clamp(y, 0, Math.max(0, this.mapSize.height - view.height))
			};
			if (immediate) this.scroll = { ...this.scrollTarget };
			this.requestDraw();
		},
		/** The view follows the mouse, between the places within reach. */
		followMouse(e: PointerEvent): void {
			if (e.pointerType !== 'mouse' || !this.mapReady) return;
			const rect = (this.$refs.container as HTMLElement).getBoundingClientRect();
			const { x, y } = this.scrollRange();
			this.mouse = { x: e.clientX - rect.left, y: e.clientY - rect.top };
			this.scrollTo({
				x: x.min + ((x.max - x.min) * this.mouse.x) / rect.width,
				y: y.min + ((y.max - y.min) * this.mouse.y) / rect.height
			});
		},
		touchStart(e: TouchEvent): void {
			this.mouse = undefined;
			this.lastTouch = { x: e.targetTouches[0].pageX, y: e.targetTouches[0].pageY };
		},
		drag(e: TouchEvent): void {
			if (!this.mapReady) return;
			e.preventDefault();
			const touch = { x: e.targetTouches[0].pageX, y: e.targetTouches[0].pageY };
			this.scrollTo(
				{ x: this.scroll.x - touch.x + this.lastTouch.x, y: this.scroll.y - touch.y + this.lastTouch.y },
				true
			);
			this.lastTouch = touch;
		},
		/** Shows the current place, as near as possible to the middle of the places within reach. */
		centerPos(): void {
			const view = this.viewSize();
			const range = this.scrollRange();
			const { x, y } = this.center(this.currentPlace);
			this.scrollTo(
				{
					x: clamp(x - view.width / 2, range.x.min, range.x.max),
					y: clamp(y - view.height / 2, range.y.min, range.y.max)
				},
				true
			);
		},
		show(place: PlaceDisplayed): void {
			this.shownPlace = place;
		},
		hide(): void {
			this.shownPlace = undefined;
		},
		/** With the keyboard, the view goes to the place. */
		focusPlace(place: PlaceDisplayed, e: FocusEvent): void {
			if (!(e.target as HTMLElement).matches(':focus-visible')) return;
			const view = this.viewSize();
			const { x, y } = this.center(place);
			this.mouse = undefined;
			this.show(place);
			this.scrollTo({ x: x - view.width / 2, y: y - view.height / 2 });
		},
		requestDraw(): void {
			if (this.animation) return;
			this.lastFrame = performance.now();
			this.animation = requestAnimationFrame(this.draw);
		},
		draw(now: number): void {
			this.animation = 0;
			const elapsed = Math.max(0, now - this.lastFrame);
			this.scroll = {
				x: easeScroll(this.scroll.x, this.scrollTarget.x, elapsed),
				y: easeScroll(this.scroll.y, this.scrollTarget.y, elapsed)
			};
			const world = this.$refs.world as HTMLElement | undefined;
			if (world) {
				world.style.transform = `translate(${-Math.round(this.scroll.x)}px, ${-Math.round(this.scroll.y)}px)`;
			}
			this.placeInfos();
			if (this.scroll.x !== this.scrollTarget.x || this.scroll.y !== this.scrollTarget.y) {
				this.lastFrame = now;
				this.animation = requestAnimationFrame(this.draw);
			}
		},
		/** The name of the place stands beside the mouse, or beside the place without a mouse. */
		placeInfos(): void {
			const infos = this.$refs.infos as HTMLElement | undefined;
			if (!infos || !this.shownPlace) return;
			const view = this.viewSize();
			const place = this.center(this.shownPlace);
			const { x, y } = this.mouse ?? { x: place.x - this.scroll.x, y: place.y - this.scroll.y };
			let left = x + 17;
			if (left + infos.offsetWidth > view.width) left = x - 12 - infos.offsetWidth;
			infos.style.left = `${Math.round(clamp(left, 0, view.width - infos.offsetWidth))}px`;
			infos.style.top = `${Math.round(clamp(y - 10, 0, view.height - infos.offsetHeight))}px`;
		},
		getPlaceMap() {
			return this.currentPlace?.map;
		},
		async moveTo(placeId: number): Promise<void> {
			if (this.moving || !this.dinozData.borderPlace?.includes(placeId)) {
				return;
			}

			// Check if dinoz is being sold
			if (this.dinozData.unavailableReason === UnavailableReason.selling) {
				this.$toast.open({ message: this.$t(`toast.isSelling`), type: 'error' });
				return;
			}

			this.moving = true;
			try {
				const moveTry = await DinozService.betaMove(this.dinozData.id, placeId);
				this.sessionStore.setFightResult(moveTry);

				if (moveTry.autoReequipped && moveTry.autoReequipped.length > 0) {
					const itemsStr = moveTry.autoReequipped
						.map(item => `${item.count}x ${this.$t(`item.name.${itemList[item.itemId].name}`)}`)
						.join(', ');
					this.$toast.open({
						message: this.$t('toast.autoReequipSuccess', { items: itemsStr }),
						type: 'success'
					});
				}
				if (moveTry.missingReequip && moveTry.missingReequip.length > 0) {
					const itemsStr = moveTry.missingReequip
						.map(item => `${item.count}x ${this.$t(`item.name.${itemList[item.itemId].name}`)}`)
						.join(', ');
					this.$toast.open({
						message: this.$t('toast.autoReequipMissing', { items: itemsStr }),
						type: 'warning'
					});
				}
				// Update Dinoz Place in the store if fight is win
				const dinozId = this.dinozData.id;
				const dinozList = useDinozStore().getDinozList;
				const place = placeList.find(place => place.placeId === placeId);

				if (!dinozList || !dinozId || !place) {
					this.$toast.open({
						message: this.$t(`toast.missingData`),
						type: 'error'
					});

					return;
				}

				if (moveTry.result) {
					useDinozStore().setDinozList(
						dinozList.map(dinoz => {
							if (dinoz.id === dinozId || dinoz.leaderId === dinozId) {
								useDinozStore().clearNpc(dinoz.id);
								if (dinoz.life !== 0) {
									// Update dinoz place
									dinoz.placeId = place.alias || placeId;

									// Update dinoz HP
									dinoz.life -= moveTry.hpLost.find(hpLost => hpLost.id === dinoz.id)?.hpLost || 0;
								} else {
									//Remove dead dinoz from the party
									dinoz.leaderId = null;
								}
							}
							return dinoz;
						})
					);
				}

				this.$router.push({
					name: 'Fight',
					params: { dinozId: this.dinozData.id?.toString() }
				});
			} catch (err) {
				errorHandler.handle(err, this.$toast);
			} finally {
				this.moving = false;
			}
		},
		myPos(placeId: number): boolean {
			return placeId === this.dinozData.placeId;
		},
		canGo(placeId: number): boolean {
			return this.dinozData.borderPlace?.includes(placeId) ?? false;
		},
		waitForImageToLoad(): void {
			const img = new Image();
			const map = this.getPlaceMap();
			img.src = this.getImgURL('map/map', map ?? '');

			img.onload = async () => {
				// The dinoz moved to another map in the meantime
				if (map !== this.getPlaceMap()) return;

				// We only keep places that belong to the current map and places that dinoz can reach (useful for hidden ones)
				this.placeMap = placeList.filter(
					place => place.map === map && (!place.hidden || this.canGo(place.placeId) || this.myPos(place.placeId))
				);
				this.mapSize = { width: img.naturalWidth, height: img.naturalHeight };
				this.shownPlace = undefined;

				// The frame is not wider than the map
				const boxMap = document.getElementById('boxMap');
				if (boxMap) boxMap.style.maxWidth = `${img.naturalWidth}px`;

				this.mapReady = true;
				await this.$nextTick();
				if (this.$refs.container) this.centerPos();
			};
		}
	},
	computed: {
		currentPlace(): PlaceDisplayed | undefined {
			return placeList.find(place => place.placeId === this.dinozData.placeId);
		},
		/** The places within reach, on this map. */
		targets(): PlaceDisplayed[] {
			return this.placeMap.filter(place => this.canGo(place.placeId) && !this.myPos(place.placeId));
		},
		dots(): Point[] {
			if (!this.shownPlace || !this.targets.includes(this.shownPlace)) return [];
			return dottedPath(this.center(this.currentPlace), this.center(this.shownPlace));
		},
		showFloodedSwamp() {
			if (!this.dinozData.status.some(status => status.statusId === DinozStatusId.SWAMP_BUOY)) {
				return false;
			}

			const day = dayjs().utc().day();

			if (!SWAMP_FLOODED_DAYS.includes(day)) {
				return false;
			}

			return true;
		},
		showFoggedSwamp() {
			if (!this.dinozData.status.some(status => status.statusId === DinozStatusId.SWAMP_LANTERN)) {
				return false;
			}

			const day = dayjs().utc().day();

			if (!SWAMP_FOG_DAYS.includes(day)) {
				return false;
			}

			return true;
		}
	},
	mounted(): void {
		this.resizeObserver = new ResizeObserver(() => {
			if (this.mapReady) this.centerPos();
		});
		this.resizeObserver.observe(this.$refs.container as HTMLElement);
		this.waitForImageToLoad();
	},
	updated(): void {
		this.placeInfos();
	},
	beforeUnmount(): void {
		this.resizeObserver?.disconnect();
		cancelAnimationFrame(this.animation);
	},
	watch: {
		'dinozData.borderPlace'() {
			this.waitForImageToLoad();
		}
	}
});
</script>

<style lang="scss" scoped>
.map_container {
	height: 250px;
	// Not `hidden`: the browser would scroll the container to the focused place, on top of our own scroll
	overflow: clip;
	position: relative;
	cursor: default;
}
.full_map {
	position: relative;
	width: fit-content;
}
.map-img {
	display: block;
	max-width: none;
}
.paths {
	position: absolute;
	inset: 0;
	z-index: 1;
	pointer-events: none;

	line {
		stroke: rgb(255 255 255 / 40%);
		stroke-width: 5px;
		stroke-linecap: round;
	}
}
.icon {
	position: absolute;
	z-index: 2;

	&.canGo {
		cursor: pointer;
		z-index: 3;
		animation: glow 0.52s infinite;
	}
	&.myPos {
		filter: drop-shadow(1px 0 0 white) drop-shadow(-1px 0 0 white) drop-shadow(0 1px 0 white)
			drop-shadow(0 -1px 0 white);

		// Nowhere to go: the dinoz itself blinks, more slowly
		&.stuck {
			filter: none;
			animation: glow-pause 1.05s infinite;
		}
	}
}
.infos {
	position: absolute;
	z-index: 5;
	box-sizing: border-box;
	width: 140px;
	min-height: 19px;
	padding: 2px 5px;
	border: 1px solid #6d3e23;
	border-radius: 7px;
	background-color: #bc683c;
	pointer-events: none;

	span {
		display: block;
		font:
			bold 13px/13px Arial,
			sans-serif;
		color: transparent;
		background: linear-gradient(#ffffbb 30%, #ffcc00 45%) 0 0 / 100% 13px;
		background-clip: text;
		filter: drop-shadow(0 0 1px #6f0000) drop-shadow(0 0 1px #6f0000);
	}
}
.cache {
	position: absolute;
	inset: 0;
	z-index: 6;
	background-color: rgb(188 104 60 / 50%);
}

.flooded-swamp,
.foggy-swamp {
	position: absolute;
	width: 24px;
	font-size: 0;
	z-index: 4;
	pointer-events: auto;

	img {
		width: 24px;
		height: 24px;
	}

	&::before,
	&::after {
		content: '';
		position: absolute;
		background-color: red;
		width: 100%;
		height: 2px;
		top: 50%;
		left: 0;
		transform-origin: center;
		pointer-events: none;
	}
	&::before {
		transform: translateY(-50%) rotate(45deg);
	}
	&::after {
		transform: translateY(-50%) rotate(-45deg);
	}
}

// The glow of the Flash map follows the sine of the time
@keyframes glow {
	0%,
	100% {
		filter: drop-shadow(0 0 1px rgb(255 255 255 / 0%)) drop-shadow(0 0 1px rgb(255 255 255 / 0%))
			drop-shadow(0 0 1px rgb(255 255 255 / 0%));
		animation-timing-function: ease-out;
	}
	50% {
		filter: drop-shadow(0 0 1px white) drop-shadow(0 0 1px white) drop-shadow(0 0 1px white);
		animation-timing-function: ease-in;
	}
}
@keyframes glow-pause {
	0%,
	50%,
	100% {
		filter: drop-shadow(0 0 1px rgb(255 255 255 / 0%)) drop-shadow(0 0 1px rgb(255 255 255 / 0%))
			drop-shadow(0 0 1px rgb(255 255 255 / 0%));
		animation-timing-function: ease-out;
	}
	25% {
		filter: drop-shadow(0 0 1px white) drop-shadow(0 0 1px white) drop-shadow(0 0 1px white);
		animation-timing-function: ease-in;
	}
}

@media (prefers-reduced-motion: reduce) {
	.icon.canGo,
	.icon.myPos.stuck {
		animation: none;
		filter: drop-shadow(0 0 1px white) drop-shadow(0 0 1px white) drop-shadow(0 0 1px white);
	}
}
</style>
