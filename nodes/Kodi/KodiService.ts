import type {
	KodiIntrospection,
	KodiMethodInfo,
	KodiParam,
	KodiSchema,
	ParamField,
} from './schema';
import { describeParams } from './schema';

/** What the credential type "kodiApi" stores. */
export interface KodiCredentials {
	host: string;
	port?: number;
	ssl?: boolean;
	username?: string;
	password?: string;
	enableDiscovery?: boolean;
	discoveryTimeout?: number;
}

export interface JsonRpcRequest {
	jsonrpc: '2.0';
	method: string;
	params?: unknown;
	id?: string | number | null;
}

export interface JsonRpcError {
	code: number;
	message: string;
	data?: unknown;
}

export interface JsonRpcResponse {
	jsonrpc?: string;
	id?: string | number | null;
	result?: unknown;
	error?: JsonRpcError;
}

export interface KodiMethod {
	name: string;
	description?: string;
	params?: unknown[];
	returns?: unknown;
}

/**
 * Sends one HTTP POST with the given JSON body to the Kodi endpoint and returns the parsed answer.
 * The node passes n8n's request helper here; tests pass a fake.
 */
export type KodiTransport = (url: string, body: unknown, timeoutMs?: number) => Promise<unknown>;

/** An error answered by Kodi itself (as opposed to a network problem). */
export class KodiRpcError extends Error {
	readonly code: number;

	readonly data: unknown;

	readonly method: string;

	constructor(method: string, error: JsonRpcError) {
		super(`Kodi error: ${describeRpcError(error)} (code: ${error.code})`);
		this.name = 'KodiRpcError';
		this.code = error.code;
		this.data = error.data;
		this.method = method;
	}
}

/** Kodi explains invalid parameters in `error.data.stack`; put that into the message. */
function describeRpcError(error: JsonRpcError): string {
	const base = String(error.message ?? 'Unknown error').replace(/\.$/, '');
	const stack = (error.data as { stack?: { name?: unknown; message?: unknown } } | undefined)
		?.stack;
	if (stack && typeof stack === 'object') {
		const parts = [stack.message, stack.name ? `parameter "${String(stack.name)}"` : undefined];
		const detail = parts.filter((part) => part !== undefined && part !== '').join(', ');
		if (detail) return `${base}: ${detail}`;
	}
	return base;
}

/** Host names are often pasted with protocol, port or path: keep the host only. */
export function normaliseHost(host: string): string {
	let value = String(host ?? '').trim();
	value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
	value = value.replace(/^[^@/]*@/, '');
	value = value.replace(/[/?#].*$/, '');
	if (!value.startsWith('[')) value = value.replace(/:\d+$/, '');
	return value;
}

export function buildBaseUrl(credentials: KodiCredentials): string {
	const host = normaliseHost(credentials.host);
	if (!host) throw new Error('No Kodi host configured in the credentials');
	const port = Number(credentials.port) || 8080;
	return `${credentials.ssl ? 'https' : 'http'}://${host}:${port}/jsonrpc`;
}

const RETRY_CODES = new Set(['ECONNRESET', 'EPIPE']);

/** True for a connection that the server dropped before answering (a stale keep-alive socket). */
export function isConnectionReset(error: unknown): boolean {
	let current = error as { code?: unknown; message?: unknown; cause?: unknown } | undefined;
	for (let depth = 0; current && depth < 5; depth++) {
		if (typeof current.code === 'string' && RETRY_CODES.has(current.code)) return true;
		if (typeof current.message === 'string' && /socket hang up|ECONNRESET/i.test(current.message)) {
			return true;
		}
		current = current.cause as typeof current;
	}
	return false;
}

function parseJsonAnswer(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

interface CacheEntry {
	at: number;
	value: KodiIntrospection;
}

const INTROSPECTION_TTL_MS = 5 * 60 * 1000;
const introspectionCache = new Map<string, CacheEntry>();

/** For tests. */
export function clearIntrospectionCache(): void {
	introspectionCache.clear();
}

let requestCounter = 0;

/**
 * JSON-RPC client for one Kodi instance.
 * Knows nothing about n8n: the HTTP call itself is injected as `transport`.
 */
export class KodiService {
	readonly baseUrl: string;

	private introspection: KodiIntrospection | undefined;

	/** True when the method list did not come from Kodi but from the built-in fallback. */
	usedFallback = false;

	constructor(
		private readonly credentials: KodiCredentials,
		private readonly transport: KodiTransport,
		private readonly now: () => number = Date.now,
	) {
		this.baseUrl = buildBaseUrl(credentials);
	}

	/** Sends a request (or a batch) and returns Kodi's answer unchanged. */
	async makeRequest<T = JsonRpcResponse>(
		request: JsonRpcRequest | JsonRpcRequest[],
		timeoutMs?: number,
	): Promise<T> {
		const send = async () => await this.transport(this.baseUrl, request, timeoutMs);
		// Kodi's web server closes idle connections without telling the client. A request sent on
		// such a socket fails before Kodi has seen it, so sending it once more is safe.
		const answer = await send().catch(async (error: unknown) => {
			if (isConnectionReset(error)) return await send();
			return await Promise.reject(error);
		});
		if (typeof answer === 'string') {
			const parsed = parseJsonAnswer(answer);
			if (parsed === undefined) {
				throw new Error(
					`Kodi did not answer with JSON. Is ${this.baseUrl} the JSON-RPC endpoint of a Kodi web server?`,
				);
			}
			return parsed as T;
		}
		return answer as T;
	}

	/** Sends one request and returns its result; throws KodiRpcError when Kodi answers with an error. */
	async executeRequest(request: JsonRpcRequest, timeoutMs?: number): Promise<unknown> {
		const response = await this.makeRequest<JsonRpcResponse>(request, timeoutMs);
		if (response === null || typeof response !== 'object' || Array.isArray(response)) {
			throw new Error(`Unexpected answer from Kodi for ${request.method}`);
		}
		if (response.error) throw new KodiRpcError(request.method, response.error);
		return response.result;
	}

	/** Calls one method and returns its result; throws KodiRpcError when Kodi answers with an error. */
	async executeMethod(method: string, params?: unknown, timeoutMs?: number): Promise<unknown> {
		const request: JsonRpcRequest = { jsonrpc: '2.0', method, id: `n8n-${++requestCounter}` };
		if (params !== undefined) request.params = params;
		return await this.executeRequest(request, timeoutMs);
	}

	private cacheKey(): string {
		return `${this.baseUrl}|${this.credentials.username ?? ''}`;
	}

	/**
	 * What Kodi can do: methods with parameters, notifications and types (JSONRPC.Introspect).
	 * Cached for a few minutes per Kodi instance because the editor asks for it on every dropdown.
	 * Falls back to a built-in list when discovery is switched off or fails.
	 */
	async introspect(force = false): Promise<KodiIntrospection> {
		if (this.introspection && !force) return this.introspection;
		if (this.credentials.enableDiscovery === false) {
			this.usedFallback = true;
			this.introspection = fallbackIntrospection();
			return this.introspection;
		}
		const key = this.cacheKey();
		const cached = introspectionCache.get(key);
		if (!force && cached && this.now() - cached.at < INTROSPECTION_TTL_MS) {
			this.introspection = cached.value;
			return cached.value;
		}
		try {
			const timeout = Number(this.credentials.discoveryTimeout) || 5000;
			const result = (await this.executeMethod('JSONRPC.Introspect', undefined, timeout)) as
				| Partial<KodiIntrospection>
				| undefined;
			if (result?.methods && Object.keys(result.methods).length > 0) {
				const value: KodiIntrospection = {
					methods: result.methods,
					notifications: result.notifications ?? {},
					types: result.types ?? {},
				};
				introspectionCache.set(key, { at: this.now(), value });
				this.usedFallback = false;
				this.introspection = value;
				return value;
			}
		} catch {
			// fall through to the built-in list
		}
		this.usedFallback = true;
		this.introspection = fallbackIntrospection();
		return this.introspection;
	}

	async discoverMethods(force = false): Promise<KodiMethod[]> {
		const { methods } = await this.introspect(force);
		return Object.keys(methods)
			.sort((a, b) => a.localeCompare(b))
			.map((name) => ({
				name,
				description: methods[name].description ?? '',
				params: methods[name].params ?? [],
				returns: methods[name].returns ?? {},
			}));
	}

	async getMethodsByCategory(force = false): Promise<Record<string, KodiMethod[]>> {
		const categories: Record<string, KodiMethod[]> = {};
		for (const method of await this.discoverMethods(force)) {
			const category = method.name.split('.')[0];
			(categories[category] ??= []).push(method);
		}
		return categories;
	}

	async getMethodInfo(method: string): Promise<KodiMethodInfo | undefined> {
		return (await this.introspect()).methods[method];
	}

	/** The parameters of a method, ready for the UI. Empty for unknown methods. */
	async getParamFields(method: string): Promise<ParamField[]> {
		const introspection = await this.introspect();
		return describeParams(introspection.methods[method], introspection.types);
	}

	async getNotifications(): Promise<Array<{ name: string; description: string }>> {
		const { notifications } = await this.introspect();
		return Object.keys(notifications ?? {})
			.sort((a, b) => a.localeCompare(b))
			.map((name) => ({ name, description: notifications?.[name].description ?? '' }));
	}
}

const p = (name: string, type: KodiSchema['type'], required = false): KodiParam => ({
	name,
	type,
	required,
});

const PROPERTIES = p('properties', 'array');
const LIMITS = p('limits', 'object');
const SORT = p('sort', 'object');
const FILTER = p('filter', 'object');
const LIST = [PROPERTIES, LIMITS, SORT, FILTER];
const PLAYER = p('playerid', 'integer', true);

/** Common methods of the JSON-RPC API v9 to v13, used when Kodi cannot be asked. */
const FALLBACK_METHODS: Record<string, KodiMethodInfo> = {
	'Addons.ExecuteAddon': {
		description: 'Executes the given addon with the given parameters (if possible)',
		params: [p('addonid', 'string', true), p('params', 'any'), p('wait', 'boolean')],
	},
	'Addons.GetAddonDetails': {
		description: 'Gets the details of a specific addon',
		params: [p('addonid', 'string', true), PROPERTIES],
	},
	'Addons.GetAddons': {
		description: 'Gets all available addons',
		params: [p('type', 'string'), p('content', 'string'), p('enabled', 'any'), PROPERTIES, LIMITS],
	},
	'Application.GetProperties': {
		description: 'Retrieves the values of the given properties',
		params: [p('properties', 'array', true)],
	},
	'Application.Quit': { description: 'Quit application' },
	'Application.SetMute': {
		description: 'Toggle mute/unmute',
		params: [p('mute', 'any', true)],
	},
	'Application.SetVolume': {
		description: 'Set the current volume',
		params: [p('volume', 'any', true)],
	},
	'AudioLibrary.Clean': { description: 'Cleans the audio library from non-existent items' },
	'AudioLibrary.GetAlbumDetails': {
		description: 'Retrieve details about a specific album',
		params: [p('albumid', 'integer', true), PROPERTIES],
	},
	'AudioLibrary.GetAlbums': { description: 'Retrieve all albums', params: LIST },
	'AudioLibrary.GetArtistDetails': {
		description: 'Retrieve details about a specific artist',
		params: [p('artistid', 'integer', true), PROPERTIES],
	},
	'AudioLibrary.GetArtists': {
		description: 'Retrieve all artists',
		params: [p('albumartistsonly', 'boolean'), ...LIST],
	},
	'AudioLibrary.GetSongs': { description: 'Retrieve all songs', params: LIST },
	'AudioLibrary.Scan': {
		description: 'Scans the audio sources for new library items',
		params: [p('directory', 'string'), p('showdialogs', 'boolean')],
	},
	'Files.GetDirectory': {
		description: 'Get the directories and files in the given directory',
		params: [p('directory', 'string', true), p('media', 'string'), PROPERTIES, SORT, LIMITS],
	},
	'Files.GetFileDetails': {
		description: 'Get details for a specific file',
		params: [p('file', 'string', true), p('media', 'string'), PROPERTIES],
	},
	'Files.GetSources': {
		description: 'Get the sources of the media windows',
		params: [p('media', 'string', true), LIMITS, SORT],
	},
	'GUI.ActivateWindow': {
		description: 'Activates the given window',
		params: [p('window', 'string', true), p('parameters', 'array')],
	},
	'GUI.GetProperties': {
		description: 'Retrieves the values of the given properties',
		params: [p('properties', 'array', true)],
	},
	'GUI.ShowNotification': {
		description: 'Shows a GUI notification',
		params: [
			p('title', 'string', true),
			p('message', 'string', true),
			p('image', 'string'),
			p('displaytime', 'integer'),
		],
	},
	'Input.ExecuteAction': {
		description: 'Execute a specific action',
		params: [p('action', 'string', true)],
	},
	'JSONRPC.Ping': { description: 'Ping responder' },
	'JSONRPC.Version': { description: 'Retrieve the JSON-RPC protocol version' },
	'Player.GetActivePlayers': { description: 'Returns all active players' },
	'Player.GetItem': {
		description: 'Retrieves the currently played item',
		params: [PLAYER, PROPERTIES],
	},
	'Player.GetProperties': {
		description: 'Retrieves the values of the given properties',
		params: [PLAYER, p('properties', 'array', true)],
	},
	'Player.Open': {
		description:
			'Start playback of either the playlist with the given ID, a slideshow or a single file',
		params: [p('item', 'object'), p('options', 'object')],
	},
	'Player.PlayPause': {
		description: 'Pauses or unpause playback and returns the new state',
		params: [PLAYER, p('play', 'any')],
	},
	'Player.Seek': {
		description: 'Seek through the playing item',
		params: [PLAYER, p('value', 'any', true)],
	},
	'Player.SetSpeed': {
		description: 'Set the speed of the current playback',
		params: [PLAYER, p('speed', 'any', true)],
	},
	'Player.Stop': { description: 'Stops playback', params: [PLAYER] },
	'Playlist.Add': {
		description: 'Add item(s) to playlist',
		params: [p('playlistid', 'integer', true), p('item', 'any', true)],
	},
	'Playlist.Clear': { description: 'Clear playlist', params: [p('playlistid', 'integer', true)] },
	'Playlist.GetItems': {
		description: 'Get all items from playlist',
		params: [p('playlistid', 'integer', true), PROPERTIES, LIMITS, SORT],
	},
	'Playlist.Remove': {
		description: 'Remove item from playlist',
		params: [p('playlistid', 'integer', true), p('position', 'integer', true)],
	},
	'System.GetProperties': {
		description: 'Retrieves the values of the given properties',
		params: [p('properties', 'array', true)],
	},
	'System.Hibernate': { description: 'Puts the system running Kodi into hibernate mode' },
	'System.Reboot': { description: 'Reboots the system running Kodi' },
	'System.Shutdown': { description: 'Shuts the system running Kodi down' },
	'System.Suspend': { description: 'Suspends the system running Kodi' },
	'VideoLibrary.Clean': {
		description: 'Cleans the video library for non-existent items',
		params: [p('showdialogs', 'boolean'), p('content', 'string'), p('directory', 'string')],
	},
	'VideoLibrary.GetEpisodes': {
		description: 'Retrieve all tv show episodes',
		params: [p('tvshowid', 'integer'), p('season', 'integer'), ...LIST],
	},
	'VideoLibrary.GetMovieDetails': {
		description: 'Retrieve details about a specific movie',
		params: [p('movieid', 'integer', true), PROPERTIES],
	},
	'VideoLibrary.GetMovies': { description: 'Retrieve all movies', params: LIST },
	'VideoLibrary.GetMusicVideos': { description: 'Retrieve all music videos', params: LIST },
	'VideoLibrary.GetTVShowDetails': {
		description: 'Retrieve details about a specific tv show',
		params: [p('tvshowid', 'integer', true), PROPERTIES],
	},
	'VideoLibrary.GetTVShows': { description: 'Retrieve all tv shows', params: LIST },
	'VideoLibrary.Scan': {
		description: 'Scans the video sources for new library items',
		params: [p('directory', 'string'), p('showdialogs', 'boolean')],
	},
};

const FALLBACK_NOTIFICATIONS = [
	'Application.OnVolumeChanged',
	'AudioLibrary.OnCleanFinished',
	'AudioLibrary.OnCleanStarted',
	'AudioLibrary.OnRemove',
	'AudioLibrary.OnScanFinished',
	'AudioLibrary.OnScanStarted',
	'AudioLibrary.OnUpdate',
	'GUI.OnDPMSActivated',
	'GUI.OnDPMSDeactivated',
	'GUI.OnScreensaverActivated',
	'GUI.OnScreensaverDeactivated',
	'Input.OnInputFinished',
	'Input.OnInputRequested',
	'Player.OnAVChange',
	'Player.OnAVStart',
	'Player.OnPause',
	'Player.OnPlay',
	'Player.OnPropertyChanged',
	'Player.OnResume',
	'Player.OnSeek',
	'Player.OnSpeedChanged',
	'Player.OnStop',
	'Playlist.OnAdd',
	'Playlist.OnClear',
	'Playlist.OnRemove',
	'System.OnLowBattery',
	'System.OnQuit',
	'System.OnRestart',
	'System.OnSleep',
	'System.OnWake',
	'VideoLibrary.OnCleanFinished',
	'VideoLibrary.OnCleanStarted',
	'VideoLibrary.OnRefresh',
	'VideoLibrary.OnRemove',
	'VideoLibrary.OnScanFinished',
	'VideoLibrary.OnScanStarted',
	'VideoLibrary.OnUpdate',
];

export function fallbackIntrospection(): KodiIntrospection {
	return {
		methods: FALLBACK_METHODS,
		notifications: Object.fromEntries(FALLBACK_NOTIFICATIONS.map((name) => [name, {}])),
		types: {},
	};
}
