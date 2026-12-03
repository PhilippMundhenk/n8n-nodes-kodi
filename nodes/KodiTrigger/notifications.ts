export interface KodiNotification {
	/** Name of the notification, for example "Player.OnPlay". */
	event: string;
	/** Who sent it: "xbmc" for Kodi itself, otherwise the add-on or client. */
	sender?: unknown;
	data?: unknown;
}

/**
 * Reads one WebSocket message. Returns undefined for anything that is not a JSON-RPC notification
 * (answers to requests carry an "id" and are none).
 */
export function parseNotification(raw: unknown): KodiNotification | undefined {
	let message: unknown = raw;
	if (typeof raw !== 'string') {
		if (raw === null || raw === undefined) return undefined;
		message = String(raw);
	}
	let parsed: { method?: unknown; id?: unknown; params?: { sender?: unknown; data?: unknown } };
	try {
		parsed = JSON.parse(message as string);
	} catch {
		return undefined;
	}
	if (!parsed || typeof parsed !== 'object' || typeof parsed.method !== 'string') return undefined;
	if (parsed.id !== undefined && parsed.id !== null) return undefined;
	const params = parsed.params && typeof parsed.params === 'object' ? parsed.params : {};
	return { event: parsed.method, sender: params.sender, data: params.data ?? null };
}

/** An empty selection means every event. */
export function wantsEvent(selected: string[] | undefined, event: string): boolean {
	return !selected || selected.length === 0 || selected.includes(event);
}
