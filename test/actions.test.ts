import type { IDataObject, INodeExecutionData, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Kodi } from '../nodes/Kodi/Kodi.node';
import { clearIntrospectionCache } from '../nodes/Kodi/KodiService';
import { DEFAULT_FIELDS, resourceProperty, v5Properties } from '../nodes/Kodi/actions/descriptions';
import { buildFilter, formatTime, HANDLERS, parseTime } from '../nodes/Kodi/actions/operations';
import { createKodiSimulator, type KodiSimulator } from './simulator/kodi-sim.mjs';
import { executeContext, loadOptionsContext, type ExecuteSetup, type Params } from './helpers';

let simulator: KodiSimulator;
let credentials: { host: string; port: number };

beforeAll(async () => {
	simulator = createKodiSimulator();
	const info = await simulator.start();
	credentials = { host: info.host, port: info.httpPort };
});
afterAll(async () => await simulator.stop());

beforeEach(async () => {
	clearIntrospectionCache();
	// a fresh Kodi for every test
	await simulator.stop();
	simulator = createKodiSimulator();
	const info = await simulator.start();
	credentials = { host: info.host, port: info.httpPort };
});

const node = new Kodi();
const list = (value: string | number) => ({ __rl: true, mode: 'list', value: String(value) });
const byId = (value: string) => ({ __rl: true, mode: 'id', value });

async function run(
	resource: string,
	operation: string,
	params: Params = {},
	extra: Partial<ExecuteSetup> = {},
): Promise<INodeExecutionData[]> {
	const context = executeContext({
		credentials,
		params: { resource, operation, ...params },
		typeVersion: 5,
		...extra,
	});
	return (await node.execute.call(context))[0];
}

const json = (items: INodeExecutionData[]) => items.map((item) => item.json);
const calls = (method: string) => simulator.state.calls.filter((call) => call.method === method);

describe('version 5 layout', () => {
	const operationsOf = (resource: string) =>
		v5Properties
			.filter(
				(property) =>
					property.name === 'operation' &&
					(property.displayOptions?.show?.resource as string[] | undefined)?.includes(resource),
			)
			.flatMap((property) => (property.options ?? []) as Array<{ value: string; action?: string }>);

	it('is the default version and keeps 3 and 4', () => {
		expect(node.description.version).toEqual([3, 4, 5]);
		expect(node.description.defaultVersion).toBe(5);
	});

	it('every operation in the editor does something, and nothing is left unreachable', () => {
		const resources = (resourceProperty.options as Array<{ value: string }>).map(
			(option) => option.value,
		);
		const offered = resources
			.filter((resource) => resource !== 'advanced')
			.flatMap((resource) => operationsOf(resource).map((option) => `${resource}.${option.value}`));
		expect(offered.filter((key) => !HANDLERS[key])).toEqual([]);
		expect(Object.keys(HANDLERS).filter((key) => !offered.includes(key))).toEqual([]);
		expect(operationsOf('advanced').map((option) => option.value)).toEqual([
			'discover',
			'execute',
			'raw',
		]);
	});

	it('every operation has an action text for AI agents', () => {
		const resources = (resourceProperty.options as Array<{ value: string }>).map(
			(option) => option.value,
		);
		for (const resource of resources) {
			for (const option of operationsOf(resource))
				expect(option.action, `${resource}.${option.value}`).toBeTruthy();
		}
	});

	it('version 3 and 4 fields stay hidden in version 5 and the other way round', () => {
		const legacyOperation = node.description.properties.find(
			(property: INodeProperties) =>
				property.name === 'operation' &&
				(property.displayOptions?.show?.['@version'] as number[])?.includes(4),
		);
		expect(legacyOperation?.displayOptions?.show?.['@version']).toEqual([3, 4]);
		for (const property of v5Properties) {
			expect(property.displayOptions?.show?.['@version'], property.name).toEqual([5]);
		}
	});

	it('the advanced resource still offers raw access', async () => {
		const out = await run('advanced', 'execute', {
			method: 'JSONRPC.Ping',
			specifyParameters: 'json',
			parametersJson: '{}',
			options: {},
		});
		expect(json(out)).toEqual([{ result: 'pong' }]);
		const raw = await run('advanced', 'raw', {
			rawPayload: '{ "method": "JSONRPC.Version" }',
			options: {},
		});
		expect(json(raw)).toEqual([{ version: { major: 13, minor: 5, patch: 0 } }]);
	});
});

describe('Player', () => {
	it('status when nothing plays', async () => {
		expect(json(await run('player', 'getStatus'))).toEqual([
			{ playing: false, paused: false, type: null, title: null },
		]);
	});

	it('status while an episode plays, as one flat item', async () => {
		simulator.play({ episodeid: 12 });
		simulator.state.timeSeconds = 754;
		simulator.state.subtitles = true;
		const [status] = json(await run('player', 'getStatus'));
		expect(status).toEqual({
			playing: true,
			paused: false,
			playerId: 1,
			media: 'video',
			type: 'episode',
			id: 12,
			title: 'Second',
			showTitle: 'Garden Weekly',
			season: 1,
			episode: 2,
			artist: null,
			album: null,
			year: null,
			file: '/media/gw/s01e02.mkv',
			position: '0:12:34',
			duration: '0:25:00',
			positionSeconds: 754,
			durationSeconds: 1500,
			percentage: 50.3,
			speed: 1,
			repeat: 'off',
			shuffled: false,
			subtitlesOn: true,
			subtitle: 'eng',
			audioLanguage: 'eng',
		});
	});

	it('music plays on the audio player', async () => {
		simulator.play({ songid: 3 });
		const [status] = json(await run('player', 'getStatus'));
		expect(status).toMatchObject({
			playerId: 0,
			media: 'audio',
			type: 'song',
			title: 'Late Set',
			artist: 'Placeholder Quartet',
			album: 'Blue Notes',
		});
	});

	it('pause, resume and toggle return the new status', async () => {
		simulator.play({ movieid: 1 });
		expect(json(await run('player', 'pause'))[0]).toMatchObject({ playing: true, paused: true });
		expect(calls('Player.PlayPause').at(-1)?.params).toEqual({ playerid: 1, play: false });
		expect(json(await run('player', 'resume'))[0]).toMatchObject({ paused: false });
		expect(json(await run('player', 'togglePause'))[0]).toMatchObject({ paused: true });
		expect(calls('Player.PlayPause').at(-1)?.params).toEqual({ playerid: 1, play: 'toggle' });
	});

	it('says plainly when nothing is playing', async () => {
		const failure = await run('player', 'pause').catch((error: unknown) => error);
		expect(failure).toBeInstanceOf(NodeOperationError);
		expect((failure as NodeOperationError).message).toBe('Nothing is playing in Kodi');
		expect((failure as NodeOperationError).description).toContain('Get Status');
		await expect(run('player', 'stop')).rejects.toThrow('Nothing is playing in Kodi');
	});

	it('stop says what was stopped', async () => {
		simulator.play({ movieid: 2 });
		expect(json(await run('player', 'stop'))).toEqual([
			{ playing: false, stopped: true, type: 'movie', id: 2, title: 'Sintel' },
		]);
		expect(simulator.state.playing).toBe(false);
	});

	it('next and previous', async () => {
		simulator.play({ albumid: 1 });
		await run('player', 'next');
		await run('player', 'previous');
		expect(calls('Player.GoTo').map((call) => call.params)).toEqual([
			{ playerid: 0, to: 'next' },
			{ playerid: 0, to: 'previous' },
		]);
	});

	it.each([
		[{ seekMode: 'step', step: 'bigforward' }, { step: 'bigforward' }, 700],
		[{ seekMode: 'percentage', percentage: 50 }, { percentage: 50 }, 444],
		[{ seekMode: 'seconds', seconds: -30.4 }, { seconds: -30 }, 70],
		[
			{ seekMode: 'time', time: '7:05' },
			{ time: { hours: 0, minutes: 7, seconds: 5, milliseconds: 0 } },
			425,
		],
	])('seek %j', async (params, value, position) => {
		simulator.play({ movieid: 2 });
		simulator.state.timeSeconds = 100;
		const [status] = json(await run('player', 'seek', params));
		expect(calls('Player.Seek')[0].params).toEqual({ playerid: 1, value });
		expect(status.positionSeconds).toBe(position);
	});

	it('rejects a time it cannot read', async () => {
		simulator.play({ movieid: 2 });
		await expect(run('player', 'seek', { seekMode: 'time', time: 'soon' })).rejects.toThrow(
			'The time must look like 1:23:45',
		);
		expect(calls('Player.Seek')).toEqual([]);
	});

	it('repeat, shuffle and subtitles', async () => {
		simulator.play({ movieid: 3 });
		expect(json(await run('player', 'setRepeat', { repeat: 'all' }))[0]).toMatchObject({
			repeat: 'all',
		});
		expect(json(await run('player', 'setShuffle', { shuffle: true }))[0]).toMatchObject({
			shuffled: true,
		});
		expect(json(await run('player', 'setSubtitles', { subtitles: 'on' }))[0]).toMatchObject({
			subtitlesOn: true,
		});
		await run('player', 'setSubtitles', { subtitles: 'next' });
		expect(calls('Player.SetSubtitle').map((call) => call.params)).toEqual([
			{ playerid: 1, subtitle: 'on' },
			{ playerid: 1, subtitle: 'next', enable: true },
		]);
		expect(json(await run('player', 'setSubtitles', { subtitles: 'off' }))[0]).toMatchObject({
			subtitlesOn: false,
		});
	});

	it.each([
		[
			{ itemType: 'movie', movieId: list(2), options: { resume: true } },
			{ item: { movieid: 2 }, options: { resume: true } },
			'Sintel',
		],
		[{ itemType: 'episode', episodeId: byId('21') }, { item: { episodeid: 21 } }, 'Lift Off'],
		[{ itemType: 'song', songId: list(1) }, { item: { songid: 1 } }, 'Sunrise'],
		[
			{ itemType: 'album', albumId: list(1), options: { shuffle: true, resume: true } },
			{ item: { albumid: 1 }, options: { shuffled: true } },
			'Sunrise',
		],
		[
			{ itemType: 'file', path: 'https://example.com/stream.m3u8' },
			{ item: { file: 'https://example.com/stream.m3u8' } },
			'',
		],
		[
			{ itemType: 'file', path: '/media/' },
			{ item: { directory: '/media/', recursive: true } },
			'',
		],
		[{ itemType: 'partymode', partyMode: 'music' }, { item: { partymode: 'music' } }, 'Sunrise'],
	])('play %j', async (params, sent, title) => {
		const out = json(await run('player', 'play', params));
		expect(out[0]).toMatchObject({ success: true });
		expect(calls('Player.Open')[0].params).toEqual(sent);
		expect(simulator.state.item?.title).toBe(title);
	});

	it('plays a playlist from the start', async () => {
		await run('playlist', 'add', { playlistId: 1, itemType: 'movie', movieId: list(3) });
		await run('player', 'play', { itemType: 'playlist', playlist: 1 });
		expect(calls('Player.Open')[0].params).toEqual({ item: { playlistid: 1, position: 0 } });
		expect(simulator.state.item?.title).toBe('Tears of Steel');
	});

	it('asks for a valid ID', async () => {
		const failure = await run('player', 'play', { itemType: 'movie', movieId: byId('abc') }).catch(
			(error: unknown) => error,
		);
		expect((failure as NodeOperationError).message).toBe(
			'Choose a movie from the list or enter its ID',
		);
		await expect(run('player', 'play', { itemType: 'file', path: '  ' })).rejects.toThrow(
			'Enter the path or URL to play',
		);
		expect(calls('Player.Open')).toEqual([]);
	});
});

describe('Volume', () => {
	it('get, set, increase, decrease, never beyond 0 and 100', async () => {
		expect(json(await run('volume', 'get'))).toEqual([{ volume: 60, muted: false }]);
		expect(json(await run('volume', 'set', { volume: 35 }))).toEqual([
			{ volume: 35, muted: false },
		]);
		expect(json(await run('volume', 'increase', { by: 10 }))).toEqual([
			{ volume: 45, muted: false },
		]);
		expect(json(await run('volume', 'decrease', { by: 50 }))).toEqual([
			{ volume: 0, muted: false },
		]);
		expect(json(await run('volume', 'set', { volume: 140 }))).toEqual([
			{ volume: 100, muted: false },
		]);
	});

	it('mute, unmute, toggle', async () => {
		expect(json(await run('volume', 'mute'))[0].muted).toBe(true);
		expect(json(await run('volume', 'unmute'))[0].muted).toBe(false);
		expect(json(await run('volume', 'toggleMute'))[0].muted).toBe(true);
	});
});

describe('Notification', () => {
	it('shows title and message with an icon and a time', async () => {
		const out = await run('notification', 'show', {
			title: 'Doorbell',
			message: 'Someone is at the door',
			options: { icon: 'warning', displaySeconds: 8 },
		});
		expect(json(out)).toEqual([
			{ success: true, title: 'Doorbell', message: 'Someone is at the door' },
		]);
		expect(calls('GUI.ShowNotification')[0].params).toEqual({
			title: 'Doorbell',
			message: 'Someone is at the door',
			image: 'warning',
			displaytime: 8000,
		});
	});

	it('defaults to the info icon for five seconds; "none" sends no image', async () => {
		await run('notification', 'show', { title: 'a', message: 'b' });
		await run('notification', 'show', { title: 'a', message: 'b', options: { icon: 'none' } });
		await run('notification', 'show', {
			title: 'a',
			message: 'b',
			options: { icon: 'custom', image: 'https://example.com/i.png' },
		});
		expect(calls('GUI.ShowNotification').map((call) => call.params)).toEqual([
			{ title: 'a', message: 'b', image: 'info', displaytime: 5000 },
			{ title: 'a', message: 'b', displaytime: 5000 },
			{ title: 'a', message: 'b', image: 'https://example.com/i.png', displaytime: 5000 },
		]);
	});

	it('needs a title and a message, and an image for a custom icon', async () => {
		await expect(run('notification', 'show', { title: 'only' })).rejects.toThrow(
			'needs a title and a message',
		);
		await expect(
			run('notification', 'show', { title: 'a', message: 'b', options: { icon: 'custom' } }),
		).rejects.toThrow('Enter the Image URL');
	});
});

describe('Library resources', () => {
	it('movies: get many with default fields', async () => {
		const out = json(await run('movie', 'getAll', { returnAll: true }));
		expect(out.map((movie) => movie.title)).toEqual(['Big Buck Bunny', 'Sintel', 'Tears of Steel']);
		expect(Object.keys(out[0]).sort()).toEqual(
			['label', 'movieid', ...DEFAULT_FIELDS.movie].sort(),
		);
		expect(calls('VideoLibrary.GetMovies')[0].params).toEqual({ properties: DEFAULT_FIELDS.movie });
	});

	it('movies: limit, filters, sort and chosen fields', async () => {
		const out = json(
			await run('movie', 'getAll', {
				returnAll: false,
				limit: 1,
				filters: { genre: 'Animation', watched: 'unwatched' },
				options: { sortBy: 'year', sortOrder: 'descending', fields: ['title', 'year'] },
			}),
		);
		expect(out).toEqual([{ movieid: 2, label: 'Sintel', title: 'Sintel', year: 2010 }]);
		expect(calls('VideoLibrary.GetMovies')[0].params).toEqual({
			properties: ['title', 'year'],
			limits: { start: 0, end: 1 },
			sort: { method: 'year', order: 'descending', ignorearticle: true },
			filter: {
				and: [
					{ field: 'genre', operator: 'is', value: 'Animation' },
					{ field: 'playcount', operator: 'is', value: '0' },
				],
			},
		});
	});

	it('movies: in progress, title, year and a custom expert filter', async () => {
		expect(
			json(
				await run('movie', 'getAll', { returnAll: true, filters: { watched: 'inProgress' } }),
			).map((movie) => movie.title),
		).toEqual(['Sintel']);
		expect(
			json(
				await run('movie', 'getAll', { returnAll: true, filters: { titleContains: 'steel' } }),
			).map((movie) => movie.title),
		).toEqual(['Tears of Steel']);
		expect(
			json(await run('movie', 'getAll', { returnAll: true, filters: { year: 2008 } })).map(
				(movie) => movie.title,
			),
		).toEqual(['Big Buck Bunny']);
		const custom = await run('movie', 'getAll', {
			returnAll: true,
			filters: {
				watched: 'watched',
				customFilter: '{ "field": "rating", "operator": "greaterthan", "value": "6" }',
			},
		});
		expect(json(custom).map((movie) => movie.title)).toEqual(['Big Buck Bunny']);
		await expect(run('movie', 'getAll', { filters: { customFilter: '{ nope' } })).rejects.toThrow(
			'Custom Filter is not a valid JSON object',
		);
	});

	it('movies: nothing found gives no items', async () => {
		expect(
			await run('movie', 'getAll', { returnAll: true, filters: { titleContains: 'zzz' } }),
		).toEqual([]);
	});

	it('movies: get one, recently added, mark watched and unwatched', async () => {
		expect(
			json(await run('movie', 'get', { movieId: list(3), options: { fields: ['title', 'plot'] } })),
		).toEqual([
			{
				movieid: 3,
				label: 'Tears of Steel',
				title: 'Tears of Steel',
				plot: 'Robots in Amsterdam.',
			},
		]);
		expect(json(await run('movie', 'getRecent', { limit: 2 })).map((movie) => movie.title)).toEqual(
			['Sintel', 'Tears of Steel'],
		);
		expect(json(await run('movie', 'markWatched', { movieId: list(2) }))).toEqual([
			{ movieid: 2, title: 'Sintel', playcount: 1, watched: true },
		]);
		expect(json(await run('movie', 'markUnwatched', { movieId: byId('1') }))).toEqual([
			{ movieid: 1, title: 'Big Buck Bunny', playcount: 0, watched: false },
		]);
		expect(calls('VideoLibrary.SetMovieDetails').map((call) => call.params)).toEqual([
			{ movieid: 2, playcount: 1 },
			{ movieid: 1, playcount: 0, resume: { position: 0, total: 0 } },
		]);
	});

	it('TV shows and episodes', async () => {
		expect(
			json(await run('tvShow', 'getAll', { returnAll: true, filters: { genre: 'Comedy' } })).map(
				(show) => show.title,
			),
		).toEqual(['Space Cooks']);
		expect(json(await run('tvShow', 'get', { tvShowId: list(1) }))[0]).toMatchObject({
			tvshowid: 1,
			title: 'Garden Weekly',
			watchedepisodes: 1,
		});
		const ofShow = await run('episode', 'getAll', {
			returnAll: true,
			tvShowId: list(1),
			filters: { season: 1, watched: 'unwatched' },
		});
		expect(json(ofShow).map((episode) => episode.title)).toEqual(['Second']);
		expect(calls('VideoLibrary.GetEpisodes')[0].params).toMatchObject({ tvshowid: 1, season: 1 });
		const all = await run('episode', 'getAll', { returnAll: true, tvShowId: list('') });
		expect(json(all)).toHaveLength(4);
		expect(json(await run('episode', 'getRecent', { limit: 1 }))[0]).toMatchObject({
			title: 'Zero Gravity Soup',
		});
		expect(json(await run('episode', 'markWatched', { episodeId: list(22) }))[0]).toMatchObject({
			watched: true,
		});
		await expect(
			run('episode', 'getAll', { returnAll: true, filters: { season: 2 } }),
		).rejects.toThrow('Choose a TV show to filter by season');
	});

	it('albums, artists and songs', async () => {
		expect(
			json(
				await run('album', 'getAll', { returnAll: true, filters: { artistContains: 'quartet' } }),
			).map((album) => album.title),
		).toEqual(['Blue Notes']);
		expect(calls('AudioLibrary.GetAlbums')[0].params).toMatchObject({
			filter: { field: 'artist', operator: 'contains', value: 'quartet' },
		});
		await run('album', 'getAll', { returnAll: true, filters: { titleContains: 'light' } });
		expect(calls('AudioLibrary.GetAlbums')[1].params).toMatchObject({
			filter: { field: 'album', operator: 'contains', value: 'light' },
		});
		expect(json(await run('album', 'get', { albumId: list(1) }))[0]).toMatchObject({
			albumid: 1,
			title: 'First Light',
		});
		expect(json(await run('album', 'getRecent', { limit: 1 }))[0]).toMatchObject({
			title: 'Blue Notes',
		});
		expect(
			json(await run('artist', 'getAll', { returnAll: true, filters: { genre: 'Rock' } })),
		).toEqual([{ artistid: 1, label: 'The Example Band', genre: ['Rock'] }]);
		expect(json(await run('artist', 'get', { artistId: list(2) }))[0]).toMatchObject({
			artistid: 2,
			label: 'Placeholder Quartet',
		});
		expect(
			json(
				await run('song', 'getAll', {
					returnAll: true,
					filters: { albumContains: 'first', watched: 'watched' },
				}),
			).map((song) => song.title),
		).toEqual(['Sunrise']);
		expect(json(await run('song', 'get', { songId: list(3) }))[0]).toMatchObject({
			title: 'Late Set',
			duration: 344,
		});
		expect(json(await run('song', 'getRecent', { limit: 5 }))).toHaveLength(3);
	});

	it('an unknown ID is reported by Kodi', async () => {
		await expect(run('movie', 'get', { movieId: byId('99') })).rejects.toThrow('Invalid params');
	});
});

describe('buildFilter', () => {
	it('is undefined without filters and a single rule without "and"', () => {
		expect(buildFilter({}, 'movie')).toBeUndefined();
		expect(buildFilter({ watched: 'any', titleContains: '  ' }, 'movie')).toBeUndefined();
		expect(buildFilter({ titleContains: 'x' }, 'artist')).toEqual({
			field: 'artist',
			operator: 'contains',
			value: 'x',
		});
		expect(buildFilter({ year: 0 }, 'movie')).toEqual({
			field: 'year',
			operator: 'is',
			value: '0',
		});
	});
});

describe('time helpers', () => {
	it.each([
		['45', { hours: 0, minutes: 0, seconds: 45, milliseconds: 0 }],
		['90', { hours: 0, minutes: 1, seconds: 30, milliseconds: 0 }],
		['23:45', { hours: 0, minutes: 23, seconds: 45, milliseconds: 0 }],
		['1:23:45', { hours: 1, minutes: 23, seconds: 45, milliseconds: 0 }],
		['', undefined],
		['1:2:3:4', undefined],
		['1:75', undefined],
		['a:10', undefined],
	])('parseTime(%j)', (input, expected) => {
		expect(parseTime(input)).toEqual(expected);
	});

	it('formatTime', () => {
		expect(formatTime(0)).toBe('0:00:00');
		expect(formatTime(3725.9)).toBe('1:02:05');
		expect(formatTime(-5)).toBe('0:00:00');
	});
});

describe('Library, Remote Control, System', () => {
	it('scan and clean', async () => {
		const [scan] = json(
			await run('library', 'scan', { library: 'video', options: { directory: '/media/new/' } }),
		);
		expect(scan).toMatchObject({ success: true, library: 'video', started: 'scan' });
		expect(scan.hint).toContain('VideoLibrary.OnScanFinished');
		expect(calls('VideoLibrary.Scan')[0].params).toEqual({
			showdialogs: false,
			directory: '/media/new/',
		});
		await run('library', 'scan', { library: 'audio', options: { showDialogs: true } });
		expect(calls('AudioLibrary.Scan')[0].params).toEqual({ showdialogs: true });
		await run('library', 'clean', { library: 'video' });
		await run('library', 'clean', { library: 'audio' });
		expect(simulator.state.actions).toEqual([
			'VideoLibrary.Scan:/media/new/',
			'AudioLibrary.Scan',
			'VideoLibrary.Clean',
			'AudioLibrary.Clean',
		]);
	});

	it('buttons, text, screens, fullscreen, actions', async () => {
		expect(json(await run('remote', 'press', { button: 'Down', times: 3 }))).toEqual([
			{ success: true, button: 'Down', times: 3 },
		]);
		expect(calls('Input.Down')).toHaveLength(3);
		await run('remote', 'press', { button: 'ShowOSD' });
		expect(calls('Input.ShowOSD')).toHaveLength(1);
		await run('remote', 'sendText', { text: 'sintel', submit: true });
		expect(calls('Input.SendText')[0].params).toEqual({ text: 'sintel', done: true });
		await run('remote', 'openWindow', { window: 'videos' });
		expect(simulator.state.window).toBe('videos');
		expect(json(await run('remote', 'toggleFullscreen'))).toEqual([
			{ success: true, fullscreen: true },
		]);
		await run('remote', 'executeAction', { action: 'playpause' });
		expect(calls('Input.ExecuteAction')[0].params).toEqual({ action: 'playpause' });
		await expect(run('remote', 'executeAction', { action: '' })).rejects.toThrow(
			'Choose an action',
		);
	});

	it('system info in one item', async () => {
		expect(json(await run('system', 'getInfo'))).toEqual([
			{
				name: 'Kodi',
				friendlyName: 'Kodi (Simulator)',
				version: '21.2',
				versionName: '21.2-Simulator',
				releaseTag: 'stable',
				buildDate: '2026-01-01',
				uptime: '3 minutes',
				jsonRpcVersion: '13.5.0',
				canShutDown: true,
				canReboot: true,
				canSuspend: true,
				canHibernate: false,
			},
		]);
	});

	it.each([
		['shutdown', 'System.Shutdown'],
		['reboot', 'System.Reboot'],
		['suspend', 'System.Suspend'],
		['hibernate', 'System.Hibernate'],
		['quit', 'Application.Quit'],
	])('power: %s', async (operation, method) => {
		expect(json(await run('system', operation))).toEqual([{ success: true, action: operation }]);
		expect(simulator.state.actions).toEqual([method]);
	});
});

describe('Add-ons, files, playlists', () => {
	it('lists add-ons with filters', async () => {
		expect(
			json(await run('addon', 'getAll', { returnAll: true })).map((addon) => addon.addonid),
		).toEqual(['plugin.video.example', 'script.example.tool', 'service.example']);
		const enabledServices = await run('addon', 'getAll', {
			returnAll: true,
			filters: { enabled: 'true', type: 'xbmc.service' },
		});
		expect(json(enabledServices).map((addon) => addon.addonid)).toEqual(['service.example']);
		await run('addon', 'getAll', {
			returnAll: false,
			limit: 1,
			filters: { content: 'video', enabled: 'false' },
		});
		expect(calls('Addons.GetAddons').at(-1)?.params).toEqual({
			properties: DEFAULT_FIELDS.addon,
			enabled: false,
			content: 'video',
			limits: { start: 0, end: 1 },
		});
	});

	it('runs, enables and disables add-ons', async () => {
		await run('addon', 'run', {
			addonId: list('plugin.video.example'),
			addonParams: '?action=list',
		});
		await run('addon', 'run', {
			addonId: byId('plugin.video.example'),
			addonParams: '{ "action": "play" }',
			options: { wait: true },
		});
		expect(calls('Addons.ExecuteAddon').map((call) => call.params)).toEqual([
			{ addonid: 'plugin.video.example', wait: false, params: '?action=list' },
			{ addonid: 'plugin.video.example', wait: true, params: { action: 'play' } },
		]);
		expect(json(await run('addon', 'enable', { addonId: list('script.example.tool') }))).toEqual([
			{ success: true, addonid: 'script.example.tool', enabled: true },
		]);
		await run('addon', 'disable', { addonId: list('service.example') });
		expect(simulator.library.addons.map((addon) => addon.enabled)).toEqual([true, true, false]);
		await expect(run('addon', 'run', { addonId: list('') })).rejects.toThrow('Choose an add-on');
	});

	it('sources and folders', async () => {
		expect(json(await run('file', 'getSources', { media: 'video' }))).toEqual([
			{ label: 'Movies', file: '/media/' },
			{ label: 'TV Shows', file: '/media/tv/' },
		]);
		const folder = json(
			await run('file', 'list', { media: 'video', directory: '/media/', returnAll: true }),
		);
		expect(folder.map((entry) => [entry.label, entry.filetype])).toEqual([
			['bbb.mkv', 'file'],
			['sintel.mkv', 'file'],
			['tv', 'directory'],
		]);
		expect(folder[0]).toMatchObject({ size: 276134947, mimetype: 'video/x-matroska' });
		expect(
			json(await run('file', 'list', { directory: '/media/', returnAll: false, limit: 1 })),
		).toHaveLength(1);
		await expect(run('file', 'list', { directory: '' })).rejects.toThrow(
			'Enter the folder to list',
		);
	});

	it('playlist: add, list, clear', async () => {
		expect(json(await run('playlist', 'getItems', { playlistId: 0 }))).toEqual([]);
		const [added] = json(
			await run('playlist', 'add', { playlistId: 0, itemType: 'song', songId: list(2) }),
		);
		expect(added).toEqual({ success: true, playlistId: 0, added: { songid: 2 }, size: 1 });
		await run('playlist', 'add', { playlistId: 0, itemType: 'album', albumId: list(2) });
		expect(
			json(await run('playlist', 'getItems', { playlistId: 0 })).map((item) => item.title),
		).toEqual(['Noon', 'Late Set']);
		expect(json(await run('playlist', 'clear', { playlistId: 0 }))).toEqual([
			{ success: true, playlistId: 0, size: 0 },
		]);
	});
});

describe('items and errors', () => {
	it('runs per input item, with expressions resolved by n8n', async () => {
		const out = await run(
			'volume',
			'set',
			{},
			{
				params: [
					{ resource: 'volume', operation: 'set', volume: 10 },
					{ resource: 'volume', operation: 'set', volume: 20 },
				],
				items: [{}, {}],
			},
		);
		expect(out.map((item) => [item.json.volume, item.pairedItem])).toEqual([
			[10, { item: 0 }],
			[20, { item: 1 }],
		]);
	});

	it('continue on fail keeps going with an error item', async () => {
		const out = await run('player', 'pause', {}, { continueOnFail: true });
		expect(json(out)).toEqual([{ error: 'Nothing is playing in Kodi' }]);
	});
});

describe('editor lists', () => {
	const ctx = (current: Params = {}) => loadOptionsContext(credentials, current);

	it('pick movies, shows, episodes, albums, artists and songs, with search', async () => {
		const movies = await node.methods.listSearch.searchMovies.call(ctx());
		expect(movies.results).toEqual([
			{ name: 'Big Buck Bunny (2008)', value: '1' },
			{ name: 'Sintel (2010)', value: '2' },
			{ name: 'Tears of Steel (2012)', value: '3' },
		]);
		expect(movies.paginationToken).toBeUndefined();
		expect(
			(await node.methods.listSearch.searchMovies.call(ctx(), 'tel')).results.map(
				(result) => result.value,
			),
		).toEqual(['2']);
		expect(
			(await node.methods.listSearch.searchTvShows.call(ctx())).results.map(
				(result) => result.name,
			),
		).toEqual(['Garden Weekly (2020)', 'Space Cooks (2022)']);
		expect((await node.methods.listSearch.searchEpisodes.call(ctx(), 'soup')).results).toEqual([
			{ name: 'Space Cooks – 1x02. Zero Gravity Soup', value: '22' },
		]);
		expect((await node.methods.listSearch.searchAlbums.call(ctx())).results[0]).toEqual({
			name: 'Blue Notes (2021) – Placeholder Quartet',
			value: '2',
		});
		expect((await node.methods.listSearch.searchArtists.call(ctx(), 'band')).results).toEqual([
			{ name: 'The Example Band', value: '1' },
		]);
		expect((await node.methods.listSearch.searchSongs.call(ctx(), 'late')).results).toEqual([
			{ name: 'Late Set – Placeholder Quartet', value: '3' },
		]);
		expect((await node.methods.listSearch.searchAddons.call(ctx(), 'tool')).results).toEqual([
			{ name: 'Example Tool (script.example.tool)', value: 'script.example.tool' },
		]);
	});

	it('pages through long lists', async () => {
		for (let index = 0; index < 150; index++) {
			simulator.library.movies.push({
				movieid: 100 + index,
				label: `Extra ${index}`,
				title: `Extra ${index}`,
				year: 2000,
			});
		}
		const first = await node.methods.listSearch.searchMovies.call(ctx());
		expect(first.results).toHaveLength(100);
		expect(first.paginationToken).toBe('100');
		const second = await node.methods.listSearch.searchMovies.call(
			ctx(),
			undefined,
			first.paginationToken,
		);
		expect(second.results).toHaveLength(53);
		expect(second.paginationToken).toBeUndefined();
	});

	it('fields come from Kodi and mark the defaults', async () => {
		const fields = await node.methods.loadOptions.getFields.call(ctx({ resource: 'movie' }));
		expect(fields.map((field) => field.value)).toContain('plot');
		expect(fields.find((field) => field.value === 'title')?.description).toBe(
			'Returned by default',
		);
		expect(fields.find((field) => field.value === 'plot')?.description).toBeUndefined();
		for (const resource of Object.keys(DEFAULT_FIELDS)) {
			const offered = (await node.methods.loadOptions.getFields.call(ctx({ resource }))).map(
				(field) => field.value,
			);
			expect(offered, resource).toEqual(expect.arrayContaining(DEFAULT_FIELDS[resource]));
		}
	});

	it('genres, screens and actions', async () => {
		expect(
			(await node.methods.loadOptions.getMovieGenres.call(ctx())).map((genre) => genre.value),
		).toEqual(['Animation', 'Comedy', 'Fantasy', 'Science Fiction']);
		expect(
			(await node.methods.loadOptions.getTvShowGenres.call(ctx())).map((genre) => genre.value),
		).toEqual(['Comedy', 'Documentary']);
		expect(
			(await node.methods.loadOptions.getMusicGenres.call(ctx())).map((genre) => genre.value),
		).toEqual(['Jazz', 'Rock']);
		const windows = await node.methods.loadOptions.getWindows.call(ctx());
		expect(windows[0]).toEqual({ name: 'Add-on Browser', value: 'addonbrowser' });
		expect(windows.map((window) => window.name)).toContain('Home');
		const actions = await node.methods.loadOptions.getActions.call(ctx());
		expect(actions.map((action) => action.value)).toContain('playpause');
	});

	it('screens and actions still work when Kodi gives no types', async () => {
		const bare = createKodiSimulator({ noIntrospect: true });
		const info = await bare.start();
		try {
			const offline = loadOptionsContext({ host: info.host, port: info.httpPort });
			expect(
				(await node.methods.loadOptions.getWindows.call(offline)).map((window) => window.value),
			).toContain('home');
			expect(
				(await node.methods.loadOptions.getActions.call(offline)).map((action) => action.value),
			).toContain('playpause');
			const fields = await node.methods.loadOptions.getFields.call(
				loadOptionsContext({ host: info.host, port: info.httpPort }, { resource: 'file' }),
			);
			expect(fields.map((field) => field.value)).toEqual([...DEFAULT_FIELDS.file].sort());
		} finally {
			await bare.stop();
		}
	});
});

it('outputs are plain JSON', async () => {
	simulator.play({ movieid: 1 });
	const outputs: IDataObject[] = json(await run('player', 'getStatus'));
	expect(JSON.parse(JSON.stringify(outputs))).toEqual(outputs);
});

it('error messages use the right article', async () => {
	await expect(run('episode', 'get', { episodeId: byId('x') })).rejects.toThrow(
		'Choose an episode from the list or enter its ID',
	);
	await expect(run('album', 'get', { albumId: byId('') })).rejects.toThrow('Choose an album');
	await expect(run('tvShow', 'get', { tvShowId: byId('') })).rejects.toThrow('Choose a TV show');
});
