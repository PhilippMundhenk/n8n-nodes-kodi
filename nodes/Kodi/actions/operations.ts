import { NodeOperationError, type IDataObject, type INode } from 'n8n-workflow';
import { KodiRpcError, type KodiService } from '../KodiService';
import { resultToItems } from '../schema';
import { DEFAULT_FIELDS } from './descriptions';

/** What an operation needs from n8n, so that it can be tested without n8n. */
export interface OperationContext {
	kodi: KodiService;
	node: INode;
	itemIndex: number;
	timeout: number;
	param<T = unknown>(name: string, fallback?: T): T;
	/** The value of a "From List / By ID" parameter. */
	locator(name: string): string;
}

type Handler = (ctx: OperationContext) => Promise<IDataObject[]>;

/**
 * Calls a Kodi method, adapting to the connected Kodi: an optional parameter this Kodi does not know
 * is left out (and the call repeated), and a method it does not offer gives a clear message.
 */
async function call(ctx: OperationContext, method: string, params?: IDataObject): Promise<unknown> {
	return await ctx.kodi
		.executeMethod(method, params, ctx.timeout)
		.catch(async (error: unknown) => await adapt(ctx, method, params, error));
}

async function adapt(
	ctx: OperationContext,
	method: string,
	params: IDataObject | undefined,
	error: unknown,
): Promise<unknown> {
	if (error instanceof KodiRpcError && error.code === -32601) {
		const version = await ctx.kodi.executeMethod('JSONRPC.Version').catch(() => undefined);
		const v = (version as { version?: IDataObject } | undefined)?.version;
		fail(
			ctx,
			`Your Kodi does not offer ${method}, which this operation needs`,
			`${v ? `Kodi's JSON-RPC API is version ${v.major}.${v.minor}. ` : ''}See "Advanced → Discover Methods" for what it offers.`,
		);
	}
	if (error instanceof KodiRpcError && error.code === -32602 && params) {
		const known = await ctx.kodi.getMethodInfo(method).catch(() => undefined);
		if (known?.params && !ctx.kodi.usedFallback) {
			const declared = new Set(known.params.map((param) => param.name));
			const required = known.params.filter((param) => param.required).map((param) => param.name);
			const unknown = Object.keys(params).filter((name) => !declared.has(name));
			if (unknown.length > 0 && unknown.every((name) => !required.includes(name))) {
				const adapted = Object.fromEntries(
					Object.entries(params).filter(([name]) => declared.has(name)),
				) as IDataObject;
				return await ctx.kodi.executeMethod(method, adapted, ctx.timeout);
			}
		}
	}
	return await Promise.reject(error);
}

function fail(ctx: OperationContext, message: string, description?: string): never {
	throw new NodeOperationError(ctx.node, message, { itemIndex: ctx.itemIndex, description });
}

function numericId(ctx: OperationContext, name: string, label: string): number {
	const raw = String(ctx.locator(name) ?? '').trim();
	if (!/^\d+$/.test(raw)) {
		const article = /^[aeiou]/i.test(label) ? 'an' : 'a';
		fail(
			ctx,
			`Choose ${article} ${label} from the list or enter its ID`,
			`"${raw}" is not a Kodi ID (a whole number).`,
		);
	}
	return Number(raw);
}

function options(ctx: OperationContext): IDataObject {
	return ctx.param<IDataObject>('options', {}) ?? {};
}

function fields(ctx: OperationContext, resource: string): string[] {
	const chosen = options(ctx).fields as string[] | undefined;
	return Array.isArray(chosen) && chosen.length > 0 ? chosen : DEFAULT_FIELDS[resource];
}

function parseJsonObject(
	ctx: OperationContext,
	value: unknown,
	what: string,
): IDataObject | undefined {
	if (value === undefined || value === null || value === '') return undefined;
	if (typeof value === 'object') return value as IDataObject;
	try {
		const parsed = JSON.parse(String(value));
		if (parsed && typeof parsed === 'object') return parsed as IDataObject;
	} catch {
		// reported below
	}
	return fail(ctx, `${what} is not a valid JSON object`);
}

// ---------------------------------------------------------------------------------------------
// Library: movies, TV shows, episodes, albums, artists, songs

interface LibraryInfo {
	list: string;
	details: string;
	recent?: string;
	set?: string;
	idKey: string;
	detailsKey: string;
	label: string;
	/** Filter field of "Title contains". */
	titleField: string;
}

const LIBRARY: Record<string, LibraryInfo> = {
	movie: {
		list: 'VideoLibrary.GetMovies',
		details: 'VideoLibrary.GetMovieDetails',
		recent: 'VideoLibrary.GetRecentlyAddedMovies',
		set: 'VideoLibrary.SetMovieDetails',
		idKey: 'movieid',
		detailsKey: 'moviedetails',
		label: 'movie',
		titleField: 'title',
	},
	tvShow: {
		list: 'VideoLibrary.GetTVShows',
		details: 'VideoLibrary.GetTVShowDetails',
		idKey: 'tvshowid',
		detailsKey: 'tvshowdetails',
		label: 'TV show',
		titleField: 'title',
	},
	episode: {
		list: 'VideoLibrary.GetEpisodes',
		details: 'VideoLibrary.GetEpisodeDetails',
		recent: 'VideoLibrary.GetRecentlyAddedEpisodes',
		set: 'VideoLibrary.SetEpisodeDetails',
		idKey: 'episodeid',
		detailsKey: 'episodedetails',
		label: 'episode',
		titleField: 'title',
	},
	album: {
		list: 'AudioLibrary.GetAlbums',
		details: 'AudioLibrary.GetAlbumDetails',
		recent: 'AudioLibrary.GetRecentlyAddedAlbums',
		idKey: 'albumid',
		detailsKey: 'albumdetails',
		label: 'album',
		titleField: 'album',
	},
	artist: {
		list: 'AudioLibrary.GetArtists',
		details: 'AudioLibrary.GetArtistDetails',
		idKey: 'artistid',
		detailsKey: 'artistdetails',
		label: 'artist',
		titleField: 'artist',
	},
	song: {
		list: 'AudioLibrary.GetSongs',
		details: 'AudioLibrary.GetSongDetails',
		recent: 'AudioLibrary.GetRecentlyAddedSongs',
		idKey: 'songid',
		detailsKey: 'songdetails',
		label: 'song',
		titleField: 'title',
	},
};

const ID_PARAM: Record<string, string> = {
	movie: 'movieId',
	tvShow: 'tvShowId',
	episode: 'episodeId',
	album: 'albumId',
	artist: 'artistId',
	song: 'songId',
};

type Rule = { field: string; operator: string; value: string | string[] };

/** Turns the "Filters" of the node into a Kodi filter. */
export function buildFilter(
	filters: IDataObject,
	resource: string,
	custom?: IDataObject,
): IDataObject | undefined {
	const info = LIBRARY[resource];
	const rules: Array<Rule | IDataObject> = [];
	const text = (value: unknown) => String(value ?? '').trim();
	if (text(filters.titleContains)) {
		rules.push({
			field: info.titleField,
			operator: 'contains',
			value: text(filters.titleContains),
		});
	}
	if (text(filters.artistContains)) {
		rules.push({ field: 'artist', operator: 'contains', value: text(filters.artistContains) });
	}
	if (text(filters.albumContains)) {
		rules.push({ field: 'album', operator: 'contains', value: text(filters.albumContains) });
	}
	if (text(filters.genre))
		rules.push({ field: 'genre', operator: 'is', value: text(filters.genre) });
	if (filters.year !== undefined && text(filters.year) !== '') {
		rules.push({ field: 'year', operator: 'is', value: text(filters.year) });
	}
	switch (filters.watched) {
		case 'watched':
			rules.push({ field: 'playcount', operator: 'greaterthan', value: '0' });
			break;
		case 'unwatched':
			rules.push({ field: 'playcount', operator: 'is', value: '0' });
			break;
		case 'inProgress':
			rules.push({ field: 'inprogress', operator: 'true', value: '' });
			break;
		default:
	}
	if (custom) rules.push(custom);
	if (rules.length === 0) return undefined;
	return rules.length === 1 ? (rules[0] as IDataObject) : { and: rules };
}

async function libraryGetMany(ctx: OperationContext, resource: string): Promise<IDataObject[]> {
	const info = LIBRARY[resource];
	const opts = options(ctx);
	const params: IDataObject = { properties: fields(ctx, resource) };
	if (!ctx.param<boolean>('returnAll', false)) {
		params.limits = { start: 0, end: Number(ctx.param('limit', 50)) };
	}
	if (opts.sortBy) {
		params.sort = {
			method: opts.sortBy,
			order: opts.sortOrder ?? 'ascending',
			ignorearticle: true,
		};
	}
	const filters = { ...ctx.param<IDataObject>('filters', {}) };
	if (resource === 'episode') {
		const show = String(ctx.locator('tvShowId') ?? '').trim();
		if (show !== '') {
			params.tvshowid = numericId(ctx, 'tvShowId', 'TV show');
			if (filters.season !== undefined && filters.season !== '')
				params.season = Number(filters.season);
		} else if (filters.season !== undefined && filters.season !== '') {
			fail(ctx, 'Choose a TV show to filter by season');
		}
	}
	const filter = buildFilter(
		filters,
		resource,
		parseJsonObject(ctx, filters.customFilter, 'Custom Filter'),
	);
	if (filter) params.filter = filter;
	return resultToItems(await call(ctx, info.list, params)) as IDataObject[];
}

async function libraryGet(ctx: OperationContext, resource: string): Promise<IDataObject[]> {
	const info = LIBRARY[resource];
	const id = numericId(ctx, ID_PARAM[resource], info.label);
	const result = (await call(ctx, info.details, {
		[info.idKey]: id,
		properties: fields(ctx, resource),
	})) as IDataObject;
	return [(result?.[info.detailsKey] as IDataObject) ?? {}];
}

async function libraryRecent(ctx: OperationContext, resource: string): Promise<IDataObject[]> {
	const info = LIBRARY[resource];
	const result = await call(ctx, info.recent as string, {
		properties: fields(ctx, resource),
		limits: { start: 0, end: Number(ctx.param('limit', 50)) },
	});
	return resultToItems(result) as IDataObject[];
}

async function libraryMark(ctx: OperationContext, resource: string, watched: boolean) {
	const info = LIBRARY[resource];
	const id = numericId(ctx, ID_PARAM[resource], info.label);
	const changes: IDataObject = watched
		? { playcount: 1 }
		: { playcount: 0, resume: { position: 0, total: 0 } };
	await call(ctx, info.set as string, { [info.idKey]: id, ...changes });
	const after = (await call(ctx, info.details, {
		[info.idKey]: id,
		properties: ['title', 'playcount'],
	})) as IDataObject;
	const details = (after?.[info.detailsKey] as IDataObject) ?? {};
	return [
		{
			[info.idKey]: id,
			title: details.title ?? details.label,
			playcount: details.playcount,
			watched: Number(details.playcount) > 0,
		},
	];
}

function libraryHandlers(resource: string): Record<string, Handler> {
	const info = LIBRARY[resource];
	const handlers: Record<string, Handler> = {
		[`${resource}.getAll`]: async (ctx) => await libraryGetMany(ctx, resource),
		[`${resource}.get`]: async (ctx) => await libraryGet(ctx, resource),
	};
	if (info.recent)
		handlers[`${resource}.getRecent`] = async (ctx) => await libraryRecent(ctx, resource);
	if (info.set) {
		handlers[`${resource}.markWatched`] = async (ctx) => await libraryMark(ctx, resource, true);
		handlers[`${resource}.markUnwatched`] = async (ctx) => await libraryMark(ctx, resource, false);
	}
	return handlers;
}

// ---------------------------------------------------------------------------------------------
// Player

interface ActivePlayer {
	playerid: number;
	type: string;
}

async function activePlayers(ctx: OperationContext): Promise<ActivePlayer[]> {
	const players = await call(ctx, 'Player.GetActivePlayers');
	return Array.isArray(players) ? (players as ActivePlayer[]) : [];
}

/** The player to control: video before music before pictures. */
async function activePlayer(ctx: OperationContext): Promise<ActivePlayer> {
	const players = await activePlayers(ctx);
	if (players.length === 0) {
		fail(
			ctx,
			'Nothing is playing in Kodi',
			'This operation needs something to be playing. Use "Player → Get Status" to check first, or "Player → Play" to start something.',
		);
	}
	const order = ['video', 'audio', 'picture'];
	return [...players].sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type))[0];
}

interface KodiTime {
	hours?: number;
	minutes?: number;
	seconds?: number;
}

const toSeconds = (time: KodiTime | undefined) =>
	time ? (time.hours ?? 0) * 3600 + (time.minutes ?? 0) * 60 + (time.seconds ?? 0) : 0;

export function formatTime(seconds: number): string {
	const s = Math.max(0, Math.floor(seconds));
	const hours = Math.floor(s / 3600);
	const minutes = Math.floor((s % 3600) / 60);
	const rest = s % 60;
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${hours}:${pad(minutes)}:${pad(rest)}`;
}

/** "1:23:45", "23:45" or "45" → Kodi's time object. */
export function parseTime(
	text: string,
): { hours: number; minutes: number; seconds: number; milliseconds: number } | undefined {
	const parts = String(text ?? '')
		.trim()
		.split(':');
	if (parts.length === 0 || parts.length > 3 || parts.some((part) => !/^\d+$/.test(part)))
		return undefined;
	const [hours, minutes, seconds] = [0, 0, 0, ...parts.map(Number)].slice(-3);
	if (minutes > 59 && parts.length > 1) return undefined;
	if (seconds > 59 && parts.length > 1) return undefined;
	const total = hours * 3600 + minutes * 60 + seconds;
	return {
		hours: Math.floor(total / 3600),
		minutes: Math.floor((total % 3600) / 60),
		seconds: total % 60,
		milliseconds: 0,
	};
}

const blankToNull = (value: unknown) =>
	value === undefined ||
	value === '' ||
	value === -1 ||
	(Array.isArray(value) && value.length === 0)
		? null
		: Array.isArray(value)
			? value.join(', ')
			: value;

async function playerStatus(ctx: OperationContext): Promise<IDataObject[]> {
	const players = await activePlayers(ctx);
	if (players.length === 0) {
		return [{ playing: false, paused: false, type: null, title: null }];
	}
	const order = ['video', 'audio', 'picture'];
	const player = [...players].sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type))[0];
	const itemResult = (await call(ctx, 'Player.GetItem', {
		playerid: player.playerid,
		properties: ['title', 'showtitle', 'season', 'episode', 'artist', 'album', 'year', 'file'],
	})) as { item?: IDataObject };
	const props = (await call(ctx, 'Player.GetProperties', {
		playerid: player.playerid,
		properties: [
			'speed',
			'time',
			'totaltime',
			'percentage',
			'repeat',
			'shuffled',
			'subtitleenabled',
			'currentsubtitle',
			'currentaudiostream',
		],
	})) as IDataObject;
	const item = itemResult?.item ?? {};
	const position = toSeconds(props.time as KodiTime);
	const duration = toSeconds(props.totaltime as KodiTime);
	const subtitle = props.currentsubtitle as IDataObject | undefined;
	const audio = props.currentaudiostream as IDataObject | undefined;
	return [
		{
			playing: true,
			paused: Number(props.speed) === 0,
			playerId: player.playerid,
			media: player.type,
			type: blankToNull(item.type),
			id: blankToNull(item.id),
			title: blankToNull(item.title) ?? blankToNull(item.label),
			showTitle: blankToNull(item.showtitle),
			season: blankToNull(item.season),
			episode: blankToNull(item.episode),
			artist: blankToNull(item.artist),
			album: blankToNull(item.album),
			year: blankToNull(item.year),
			file: blankToNull(item.file),
			position: formatTime(position),
			duration: formatTime(duration),
			positionSeconds: position,
			durationSeconds: duration,
			percentage: Math.round(Number(props.percentage ?? 0) * 10) / 10,
			speed: props.speed ?? null,
			repeat: props.repeat ?? null,
			shuffled: props.shuffled ?? null,
			subtitlesOn: props.subtitleenabled ?? null,
			subtitle: blankToNull(subtitle?.language) ?? blankToNull(subtitle?.name),
			audioLanguage: blankToNull(audio?.language) ?? blankToNull(audio?.name),
		},
	];
}

const playerAction =
	(method: string, params: (ctx: OperationContext) => IDataObject): Handler =>
	async (ctx) => {
		const player = await activePlayer(ctx);
		await call(ctx, method, { playerid: player.playerid, ...params(ctx) });
		return await playerStatus(ctx);
	};

/** The Kodi item for "What to Play". */
function itemToPlay(ctx: OperationContext): { item: IDataObject; kind: string } {
	const kind = ctx.param<string>('itemType', 'movie');
	switch (kind) {
		case 'movie':
			return { kind, item: { movieid: numericId(ctx, 'movieId', 'movie') } };
		case 'episode':
			return { kind, item: { episodeid: numericId(ctx, 'episodeId', 'episode') } };
		case 'album':
			return { kind, item: { albumid: numericId(ctx, 'albumId', 'album') } };
		case 'song':
			return { kind, item: { songid: numericId(ctx, 'songId', 'song') } };
		case 'file': {
			const path = String(ctx.param('path', '')).trim();
			if (!path) fail(ctx, 'Enter the path or URL to play');
			return /[\\/]$/.test(path)
				? { kind: 'folder', item: { directory: path, recursive: true } }
				: { kind, item: { file: path } };
		}
		case 'playlist':
			return { kind, item: { playlistid: Number(ctx.param('playlist', 1)), position: 0 } };
		case 'partymode':
			return { kind, item: { partymode: ctx.param<string>('partyMode', 'music') } };
		default:
			return fail(ctx, `Unknown item type "${kind}"`);
	}
}

const playerHandlers: Record<string, Handler> = {
	'player.getStatus': playerStatus,
	'player.pause': playerAction('Player.PlayPause', () => ({ play: false })),
	'player.resume': playerAction('Player.PlayPause', () => ({ play: true })),
	'player.togglePause': playerAction('Player.PlayPause', () => ({ play: 'toggle' })),
	'player.next': playerAction('Player.GoTo', () => ({ to: 'next' })),
	'player.previous': playerAction('Player.GoTo', () => ({ to: 'previous' })),
	'player.setRepeat': playerAction('Player.SetRepeat', (ctx) => ({
		repeat: ctx.param('repeat', 'off'),
	})),
	'player.setShuffle': playerAction('Player.SetShuffle', (ctx) => ({
		shuffle: ctx.param('shuffle', true),
	})),
	'player.setSubtitles': playerAction('Player.SetSubtitle', (ctx) => {
		const subtitles = ctx.param<string>('subtitles', 'on');
		return subtitles === 'next' || subtitles === 'previous'
			? { subtitle: subtitles, enable: true }
			: { subtitle: subtitles };
	}),
	'player.seek': playerAction('Player.Seek', (ctx) => {
		switch (ctx.param<string>('seekMode', 'step')) {
			case 'percentage':
				return { value: { percentage: Number(ctx.param('percentage', 50)) } };
			case 'seconds':
				return { value: { seconds: Math.round(Number(ctx.param('seconds', 30))) } };
			case 'time': {
				const time = parseTime(ctx.param<string>('time', ''));
				if (!time) fail(ctx, 'The time must look like 1:23:45, 23:45 or 45');
				return { value: { time } };
			}
			default:
				return { value: { step: ctx.param('step', 'smallforward') } };
		}
	}),
	'player.stop': async (ctx) => {
		const before = (await playerStatus(ctx))[0];
		if (!before.playing) fail(ctx, 'Nothing is playing in Kodi', 'There is nothing to stop.');
		await call(ctx, 'Player.Stop', { playerid: before.playerId as number });
		return [
			{ playing: false, stopped: true, type: before.type, id: before.id, title: before.title },
		];
	},
	'player.play': async (ctx) => {
		const { item, kind } = itemToPlay(ctx);
		const opts = options(ctx);
		const playOptions: IDataObject = {};
		if (['movie', 'episode', 'file'].includes(kind) && opts.resume !== undefined) {
			playOptions.resume = opts.resume;
		}
		if (['album', 'folder', 'playlist'].includes(kind) && opts.shuffle !== undefined) {
			playOptions.shuffled = opts.shuffle;
		}
		const params: IDataObject = { item };
		if (Object.keys(playOptions).length > 0) params.options = playOptions;
		await call(ctx, 'Player.Open', params);
		return [{ success: true, started: kind, ...item }];
	},
};

// ---------------------------------------------------------------------------------------------
// Volume, notification, library, remote, system, add-ons, files, playlists

async function volumeState(ctx: OperationContext): Promise<IDataObject[]> {
	const result = (await call(ctx, 'Application.GetProperties', {
		properties: ['volume', 'muted'],
	})) as IDataObject;
	return [{ volume: result.volume, muted: result.muted }];
}

const clampVolume = (value: number) => Math.min(100, Math.max(0, Math.round(value)));

function numberParam(ctx: OperationContext, name: string, fallback: number, label: string): number {
	const value = Number(ctx.param(name, fallback));
	if (!Number.isFinite(value)) fail(ctx, `${label} must be a number from 0 to 100`);
	return value;
}

async function changeVolume(ctx: OperationContext, sign: 1 | -1): Promise<IDataObject[]> {
	const by = numberParam(ctx, 'by', 5, 'The change');
	const [state] = await volumeState(ctx);
	await call(ctx, 'Application.SetVolume', {
		volume: clampVolume(Number(state.volume) + sign * by),
	});
	return await volumeState(ctx);
}

const setMute =
	(mute: boolean | 'toggle'): Handler =>
	async (ctx) => {
		await call(ctx, 'Application.SetMute', { mute });
		return await volumeState(ctx);
	};

const otherHandlers: Record<string, Handler> = {
	'volume.get': volumeState,
	'volume.set': async (ctx) => {
		await call(ctx, 'Application.SetVolume', {
			volume: clampVolume(numberParam(ctx, 'volume', 50, 'The volume')),
		});
		return await volumeState(ctx);
	},
	'volume.increase': async (ctx) => await changeVolume(ctx, 1),
	'volume.decrease': async (ctx) => await changeVolume(ctx, -1),
	'volume.mute': setMute(true),
	'volume.unmute': setMute(false),
	'volume.toggleMute': setMute('toggle'),

	'notification.show': async (ctx) => {
		const title = String(ctx.param('title', '')).trim();
		const message = String(ctx.param('message', '')).trim();
		if (!title || !message) fail(ctx, 'A notification needs a title and a message');
		const opts = options(ctx);
		const icon = (opts.icon as string) ?? 'info';
		const params: IDataObject = {
			title,
			message,
			displaytime: Math.max(2, Number(opts.displaySeconds ?? 5)) * 1000,
		};
		if (icon === 'custom') {
			if (!opts.image) fail(ctx, 'Enter the Image URL, or choose another icon');
			params.image = opts.image;
		} else if (icon !== 'none') {
			params.image = icon;
		}
		await call(ctx, 'GUI.ShowNotification', params);
		return [{ success: true, title, message }];
	},

	'library.scan': async (ctx) => {
		const library = ctx.param<string>('library', 'video');
		const opts = options(ctx);
		const params: IDataObject = { showdialogs: opts.showDialogs === true };
		if (opts.directory) params.directory = String(opts.directory);
		await call(ctx, library === 'audio' ? 'AudioLibrary.Scan' : 'VideoLibrary.Scan', params);
		return [
			{
				success: true,
				library: library === 'audio' ? 'music' : 'video',
				started: 'scan',
				hint: `Kodi scans in the background. To continue when it is done, use the Kodi Trigger with the event "${library === 'audio' ? 'AudioLibrary' : 'VideoLibrary'}.OnScanFinished".`,
			},
		];
	},
	'library.clean': async (ctx) => {
		const library = ctx.param<string>('library', 'video');
		await call(ctx, library === 'audio' ? 'AudioLibrary.Clean' : 'VideoLibrary.Clean', {
			showdialogs: options(ctx).showDialogs === true,
		});
		return [{ success: true, library: library === 'audio' ? 'music' : 'video', started: 'clean' }];
	},

	'remote.press': async (ctx) => {
		const button = ctx.param<string>('button', 'Select');
		const times = Math.min(50, Math.max(1, Math.round(Number(ctx.param('times', 1)))));
		for (let press = 0; press < times; press++) await call(ctx, `Input.${button}`);
		return [{ success: true, button, times }];
	},
	'remote.sendText': async (ctx) => {
		const text = String(ctx.param('text', ''));
		await call(ctx, 'Input.SendText', { text, done: ctx.param('submit', true) });
		return [{ success: true, text }];
	},
	'remote.openWindow': async (ctx) => {
		const window = ctx.param<string>('window', 'home');
		await call(ctx, 'GUI.ActivateWindow', { window });
		return [{ success: true, window }];
	},
	'remote.toggleFullscreen': async (ctx) => {
		const fullscreen = (await call(ctx, 'GUI.SetFullscreen', { fullscreen: 'toggle' })) as boolean;
		return [{ success: true, fullscreen }];
	},
	'remote.executeAction': async (ctx) => {
		const action = String(ctx.param('action', '')).trim();
		if (!action) fail(ctx, 'Choose an action');
		await call(ctx, 'Input.ExecuteAction', { action });
		return [{ success: true, action }];
	},

	'system.getInfo': async (ctx) => {
		const app = (await call(ctx, 'Application.GetProperties', {
			properties: ['name', 'version'],
		})) as IDataObject;
		const system = (await call(ctx, 'System.GetProperties', {
			properties: ['canshutdown', 'cansuspend', 'canhibernate', 'canreboot'],
		})) as IDataObject;
		const labels = (await call(ctx, 'XBMC.GetInfoLabels', {
			labels: ['System.FriendlyName', 'System.Uptime', 'System.BuildDate'],
		})) as IDataObject;
		const rpc = (await call(ctx, 'JSONRPC.Version')) as { version?: IDataObject };
		const version = (app.version ?? {}) as IDataObject;
		const rpcVersion = rpc?.version ?? {};
		return [
			{
				name: app.name,
				friendlyName: blankToNull(labels['System.FriendlyName']),
				version: `${version.major}.${version.minor}`,
				versionName: blankToNull(version.revision) ?? `${version.major}.${version.minor}`,
				releaseTag: version.tag ?? null,
				buildDate: blankToNull(labels['System.BuildDate']),
				uptime: blankToNull(labels['System.Uptime']),
				jsonRpcVersion: `${rpcVersion.major}.${rpcVersion.minor}.${rpcVersion.patch}`,
				canShutDown: system.canshutdown,
				canReboot: system.canreboot,
				canSuspend: system.cansuspend,
				canHibernate: system.canhibernate,
			},
		];
	},
	'system.shutdown': async (ctx) => await power(ctx, 'System.Shutdown', 'shutdown'),
	'system.reboot': async (ctx) => await power(ctx, 'System.Reboot', 'reboot'),
	'system.suspend': async (ctx) => await power(ctx, 'System.Suspend', 'suspend'),
	'system.hibernate': async (ctx) => await power(ctx, 'System.Hibernate', 'hibernate'),
	'system.quit': async (ctx) => await power(ctx, 'Application.Quit', 'quit'),

	'addon.getAll': async (ctx) => {
		const filters = ctx.param<IDataObject>('filters', {});
		const enabled = String(filters.enabled ?? 'all');
		const params: IDataObject = {
			properties: fields(ctx, 'addon'),
			enabled: enabled === 'all' ? 'all' : enabled === 'true',
		};
		if (filters.type && filters.type !== 'unknown') params.type = filters.type;
		if (filters.content && filters.content !== 'unknown') params.content = filters.content;
		if (!ctx.param<boolean>('returnAll', false)) {
			params.limits = { start: 0, end: Number(ctx.param('limit', 50)) };
		}
		return resultToItems(await call(ctx, 'Addons.GetAddons', params)) as IDataObject[];
	},
	'addon.run': async (ctx) => {
		const addonid = addonId(ctx);
		const raw = String(ctx.param('addonParams', '') ?? '').trim();
		const params: IDataObject = { addonid, wait: options(ctx).wait === true };
		if (raw) params.params = raw.startsWith('{') ? parseJsonObject(ctx, raw, 'Parameters') : raw;
		await call(ctx, 'Addons.ExecuteAddon', params);
		return [{ success: true, addonid }];
	},
	'addon.enable': async (ctx) => await setAddon(ctx, true),
	'addon.disable': async (ctx) => await setAddon(ctx, false),

	'file.getSources': async (ctx) =>
		resultToItems(
			await call(ctx, 'Files.GetSources', { media: ctx.param('media', 'video') }),
		) as IDataObject[],
	'file.list': async (ctx) => {
		const directory = String(ctx.param('directory', '')).trim();
		if (!directory)
			fail(ctx, 'Enter the folder to list', 'Use "File → Get Sources" to see where to start.');
		const params: IDataObject = {
			directory,
			media: ctx.param('media', 'video'),
			properties: fields(ctx, 'file'),
		};
		if (!ctx.param<boolean>('returnAll', false)) {
			params.limits = { start: 0, end: Number(ctx.param('limit', 50)) };
		}
		return resultToItems(await call(ctx, 'Files.GetDirectory', params)) as IDataObject[];
	},

	'playlist.getItems': async (ctx) =>
		resultToItems(
			await call(ctx, 'Playlist.GetItems', {
				playlistid: Number(ctx.param('playlistId', 1)),
				properties: [
					'title',
					'showtitle',
					'season',
					'episode',
					'artist',
					'album',
					'duration',
					'file',
				],
			}),
		) as IDataObject[],
	'playlist.add': async (ctx) => {
		const playlistid = Number(ctx.param('playlistId', 1));
		const { item } = itemToPlay(ctx);
		await call(ctx, 'Playlist.Add', { playlistid, item });
		return [
			{
				success: true,
				playlistId: playlistid,
				added: item,
				size: await playlistSize(ctx, playlistid),
			},
		];
	},
	'playlist.clear': async (ctx) => {
		const playlistid = Number(ctx.param('playlistId', 1));
		await call(ctx, 'Playlist.Clear', { playlistid });
		return [{ success: true, playlistId: playlistid, size: await playlistSize(ctx, playlistid) }];
	},
};

async function playlistSize(ctx: OperationContext, playlistid: number): Promise<number | null> {
	const result = (await call(ctx, 'Playlist.GetProperties', {
		playlistid,
		properties: ['size'],
	})) as IDataObject;
	return typeof result?.size === 'number' ? result.size : null;
}

function addonId(ctx: OperationContext): string {
	const id = String(ctx.locator('addonId') ?? '').trim();
	if (!id)
		fail(
			ctx,
			'Choose an add-on from the list or enter its ID',
			'An add-on ID looks like "plugin.video.youtube".',
		);
	return id;
}

async function setAddon(ctx: OperationContext, enabled: boolean): Promise<IDataObject[]> {
	const addonid = addonId(ctx);
	await call(ctx, 'Addons.SetAddonEnabled', { addonid, enabled });
	return [{ success: true, addonid, enabled }];
}

async function power(
	ctx: OperationContext,
	method: string,
	action: string,
): Promise<IDataObject[]> {
	await call(ctx, method);
	return [{ success: true, action }];
}

export const HANDLERS: Record<string, Handler> = {
	...Object.keys(LIBRARY).reduce(
		(all, resource) => ({ ...all, ...libraryHandlers(resource) }),
		{} as Record<string, Handler>,
	),
	...playerHandlers,
	...otherHandlers,
};

export async function runOperation(
	ctx: OperationContext,
	resource: string,
	operation: string,
): Promise<IDataObject[]> {
	const handler = HANDLERS[`${resource}.${operation}`];
	if (!handler) fail(ctx, `Unknown operation "${operation}" for "${resource}"`);
	return await handler(ctx);
}
