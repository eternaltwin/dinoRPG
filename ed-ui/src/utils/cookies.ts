/**
 * The session cookie is `HttpOnly`: scripts can't see it, and only the server sets or clears it. It comes with this
 * marker, which holds nothing secret and only tells that a session exists. See `ed-be/src/utils/server/session.ts`.
 */
const isHttps = window.location.protocol === 'https:';
const MARKER_COOKIE = `${isHttps ? '__Host-' : ''}drpg-logged`;

const expire = (name: string, domain = '') => {
	document.cookie = `${name}=; path=/; ${domain}max-age=0; SameSite=Lax${isHttps ? '; Secure' : ''}`;
};

export const isLoggedIn = (): boolean =>
	document.cookie.split(';').some(cookie => cookie.trim().startsWith(`${MARKER_COOKIE}=`));

/** The server does not know the session anymore: go back to the state of a visitor. */
export const forgetSession = () => expire(MARKER_COOKIE);

/**
 * Until 0.21 the credentials were in cookies readable by every site of the parent domain. They are worth nothing
 * now, but browsers would keep on sending them for 7 days.
 */
export const deleteLegacyCookies = () => {
	const parentDomain = window.location.hostname.split('.').slice(-2).join('.');
	const channel = import.meta.env.VITE_API_RELEASE_CHANNEL;
	for (const name of [`x-drpg-${channel}-user`, `x-drpg-${channel}-token`]) {
		expire(name);
		expire(name, `domain=${parentDomain}; `);
	}
};
