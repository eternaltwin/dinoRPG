/** Time left as `2 d 03:04:05`. `daysLabel` translates the days, only shown when there are some. */
export function formatCountdown(ms: number, daysLabel: (days: number) => string): string {
	const total = Math.max(0, Math.floor(ms / 1000));
	const days = Math.floor(total / 86400);
	const pad = (n: number) => String(n).padStart(2, '0');
	const time = [Math.floor((total % 86400) / 3600), Math.floor((total % 3600) / 60), total % 60].map(pad).join(':');
	return days > 0 ? `${daysLabel(days)} ${time}` : time;
}
