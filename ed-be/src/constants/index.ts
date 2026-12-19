export * from './temporaryStatus.js';

export const apiRoutes = {
	adminRoute: '/api/v1/admin',
	dinozRoute: '/api/v1/dinoz',
	dungeonRoute: '/api/v1/dungeon',
	fightRoute: '/api/v1/fight',
	ingredientRoute: '/api/v1/ingredients',
	inventoryRoute: '/api/v1/inventory',
	levelRoute: '/api/v1/level',
	logRoute: '/api/v1/log',
	missionsRoutes: '/api/v1/missions',
	newsRoute: '/api/v1/news',
	npcRoute: '/api/v1/npc',
	oauthRoute: '/api/v1/oauth',
	playerRoute: '/api/v1/player',
	rankingRoutes: '/api/v1/ranking',
	shopRoutes: '/api/v1/shop',
	demonShopRoutes: '/api/v1/demon',
	offerRoutes: '/api/v1/offer',
	serverEventsRoute: '/api/v1/server-events',
	testingRoute: '/api/v1/testing',
	eternalTwinRoute: '/api/v1/eternaltwin',
	eternalTwinEventsRoute: '/api/v1/eternaltwin/events',
	eternaltwinSocial: '/api/v1/eternaltwin-social',
	clanRoutes: '/api/v1/clan',
	clanWarRoutes: '/api/v1/clan/war',
	clanChampionshipRoutes: '/api/v1/clan/championship',
	moderation: '/api/v1/moderation',
	pantheon: '/api/v1/pantheon',
	messagerie: '/api/v1/messagerie',
	notification: '/api/v1/notifications',
	dojo: '/api/v1/dojo',
	forum: '/api/v1/forum',
	events: '/api/v1/events',
	dinozBuildRoutes: '/api/v1/dinoz-build'
} as const;

export const regex = {
	DINOZ_NAME: /^[a-zA-Z0-9éèêëÉÈÊËîïÎÏôÔûÛ\-']{3,16}$/
};

export const wsTicketMaxTime = 300000; // 5 minutes (in ms)

export const SHARED_DINOZ_OPERATIONS_LOCK = 999001;
