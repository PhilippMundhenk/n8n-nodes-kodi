import type { INodeExecutionData, INodePropertyOptions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Kodi } from '../nodes/Kodi/Kodi.node';
import { clearIntrospectionCache, fallbackIntrospection } from '../nodes/Kodi/KodiService';
import { BUILT_IN_OPERATIONS } from '../nodes/Kodi/actions/descriptions';
import {
	humanise,
	OPERATION_METHODS,
	operationAvailability,
	operationOptions,
} from '../nodes/Kodi/actions/discovery';
import { HANDLERS } from '../nodes/Kodi/actions/operations';
import {
	createKodiSimulator,
	type KodiSimulator,
	type SimulatorOptions,
} from './simulator/kodi-sim.mjs';
import { executeContext, loadOptionsContext, type Params } from './helpers';

const node = new Kodi();
let simulator: KodiSimulator;
let credentials: { host: string; port: number; enableDiscovery?: boolean };

async function startKodi(options: SimulatorOptions = {}) {
	await simulator?.stop();
	clearIntrospectionCache();
	simulator = createKodiSimulator(options);
	const info = await simulator.start();
	credentials = { host: info.host, port: info.httpPort };
}

beforeEach(async () => await startKodi());
afterEach(async () => await simulator.stop());

const operationsOf = async (resource: string, creds = credentials) =>
	(await node.methods.loadOptions.getOperations.call(loadOptionsContext(creds, { resource }))).map(
		(option: INodePropertyOptions) => String(option.value),
	);

async function run(params: Params): Promise<INodeExecutionData[]> {
	const context = executeContext({ credentials, params, typeVersion: 5 });
	return (await node.execute.call(context))[0];
}

describe('the basic set', () => {
	it('every built-in operation declares the methods it needs, and only those exist', () => {
		expect(Object.keys(OPERATION_METHODS).sort()).toEqual(Object.keys(HANDLERS).sort());
	});

	it('the built-in list of methods contains every method the built-in operations need', () => {
		const builtIn = new Set(Object.keys(fallbackIntrospection().methods));
		const needed = [...new Set(Object.values(OPERATION_METHODS).flat())];
		expect(needed.filter((method) => !builtIn.has(method))).toEqual([]);
	});

	it('the built-in list is sorted', () => {
		const names = Object.keys(fallbackIntrospection().methods);
		expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
	});
});

describe('Operation dropdown', () => {
	it('offers every built-in operation of a full Kodi, then the methods discovered beyond them', async () => {
		const movie = await operationsOf('movie');
		expect(movie.slice(0, 5)).toEqual(BUILT_IN_OPERATIONS.movie.map((option) => option.value));
		expect(movie.slice(5)).toEqual(['method:VideoLibrary.RefreshMovie']);
		const player = await operationsOf('player');
		expect(player.filter((value) => value.startsWith('method:'))).toEqual([
			'method:Player.SetSpeed',
		]);
	});

	it('hides what this Kodi does not offer', async () => {
		await startKodi({
			without: [
				'Player.SetSubtitle',
				'VideoLibrary.GetRecentlyAddedMovies',
				'Player.GetActivePlayers',
			],
		});
		expect(await operationsOf('movie')).not.toContain('getRecent');
		expect(await operationsOf('movie')).toContain('getAll');
		// without GetActivePlayers no player control works, only "Play" (Player.Open)
		expect((await operationsOf('player')).filter((value) => !value.startsWith('method:'))).toEqual([
			'play',
		]);
	});

	it('shows the whole basic set when Kodi cannot be asked', async () => {
		const offline = { host: '127.0.0.1', port: 1 };
		expect(await operationsOf('movie', offline)).toEqual(
			BUILT_IN_OPERATIONS.movie.map((option) => option.value),
		);
		await startKodi({ noIntrospect: true });
		expect(await operationsOf('player')).toEqual(
			BUILT_IN_OPERATIONS.player.map((option) => option.value),
		);
		expect(await operationsOf('volume', { ...credentials, enableDiscovery: false })).toEqual(
			BUILT_IN_OPERATIONS.volume.map((option) => option.value),
		);
	});

	it('names discovered methods readably and keeps Kodi’s description', async () => {
		const options = await node.methods.loadOptions.getOperations.call(
			loadOptionsContext(credentials, { resource: 'movie' }),
		);
		expect(options.at(-1)).toEqual({
			name: 'Refresh Movie (Kodi Method)',
			value: 'method:VideoLibrary.RefreshMovie',
			description: 'Refresh the given movie in the library',
		});
	});

	it('methods that fit no resource stay under Advanced', () => {
		const introspection = {
			methods: {
				'Favourites.GetFavourites': {},
				'PVR.GetChannels': {},
				'Settings.GetSettings': {},
				'VideoLibrary.RemoveMovie': {},
				'VideoLibrary.GetSeasons': {},
				'GUI.ActivateScreenSaver': {},
			},
		};
		const offered = (resource: string) =>
			operationOptions(resource, [], introspection, true).map((option) => option.value);
		expect(offered('movie')).toEqual(['method:VideoLibrary.RemoveMovie']);
		expect(offered('tvShow')).toEqual(['method:VideoLibrary.GetSeasons']);
		expect(offered('remote')).toEqual(['method:GUI.ActivateScreenSaver']);
		for (const resource of Object.keys(BUILT_IN_OPERATIONS)) {
			for (const value of offered(resource)) {
				expect(String(value)).not.toMatch(/Favourites|PVR|Settings/);
			}
		}
	});
});

describe('discovered names', () => {
	it('tell methods of the same name apart by their area, and sort by name', () => {
		const introspection = {
			methods: {
				'VideoLibrary.Export': {},
				'AudioLibrary.Export': {},
				'VideoLibrary.GetGenres': {},
				'AudioLibrary.GetGenres': {},
				'VideoLibrary.GetTags': {},
				'VideoLibrary.Scan': {},
			},
		};
		expect(
			operationOptions('library', [], introspection, true).map((option) => option.name),
		).toEqual([
			'Export (Music Library) (Kodi Method)',
			'Export (Video Library) (Kodi Method)',
			'Get Genres (Music Library) (Kodi Method)',
			'Get Genres (Video Library) (Kodi Method)',
			'Get Tags (Kodi Method)',
		]);
	});

	it('the remote buttons of Press Button are not offered again', () => {
		const introspection = {
			methods: {
				'Input.Back': {},
				'Input.Home': {},
				'Input.ShowCodec': {},
				'GUI.ActivateScreenSaver': {},
			},
		};
		expect(
			operationOptions('remote', [], introspection, true).map((option) => option.value),
		).toEqual(['method:GUI.ActivateScreenSaver', 'method:Input.ShowCodec']);
	});
});

describe('humanise', () => {
	it.each([
		['VideoLibrary.RefreshMovie', 'Refresh Movie'],
		['Player.GetActivePlayers', 'Get Active Players'],
		['VideoLibrary.GetTVShows', 'Get TV Shows'],
		['VideoLibrary.RefreshTVShow', 'Refresh TV Show'],
		['GUI.ActivateScreenSaver', 'Activate Screen Saver'],
		['Input.ShowOSD', 'Show OSD'],
	])('%s → %s', (method, name) => {
		expect(humanise(method)).toBe(name);
	});
});

describe('discovered methods in a workflow', () => {
	it('run with parameters as fields, read from Kodi', async () => {
		const out = await run({
			resource: 'movie',
			operation: 'method:VideoLibrary.RefreshMovie',
			methodParameters: { mappingMode: 'defineBelow', value: { movieid: '2', ignorenfo: 'true' } },
			options: {},
		});
		expect(out.map((item) => item.json)).toEqual([{ result: 'OK' }]);
		expect(
			simulator.state.calls.find((call) => call.method === 'VideoLibrary.RefreshMovie')?.params,
		).toEqual({
			movieid: 2,
			ignorenfo: true,
		});
	});

	it('get their fields from the operation', async () => {
		const mapping = await node.methods.resourceMapping.getMethodParameters.call(
			loadOptionsContext(credentials, { resource: 'player', operation: 'method:Player.SetSpeed' }),
		);
		expect(mapping.fields.map((field) => [field.id, field.required])).toEqual([
			['playerid', true],
			['speed', true],
		]);
	});

	it('split lists like the other operations', async () => {
		simulator.play({ movieid: 1 });
		const out = await run({
			resource: 'player',
			operation: 'method:Player.SetSpeed',
			methodParameters: { mappingMode: 'defineBelow', value: { playerid: 1, speed: '0' } },
			options: { splitItems: false },
		});
		expect(out.map((item) => item.json)).toEqual([{ speed: 0 }]);
	});
});

describe('adapting to the connected Kodi at run time', () => {
	it('a missing method gives a clear message', async () => {
		await startKodi({ without: ['VideoLibrary.GetRecentlyAddedMovies'] });
		const failure = await run({ resource: 'movie', operation: 'getRecent', limit: 2 }).catch(
			(error: unknown) => error,
		);
		expect(failure).toBeInstanceOf(NodeOperationError);
		expect((failure as NodeOperationError).message).toBe(
			'Your Kodi does not offer VideoLibrary.GetRecentlyAddedMovies, which this operation needs',
		);
		expect((failure as NodeOperationError).description).toContain('JSON-RPC API is version 13.5');
	});

	it('an optional parameter this Kodi does not know is left out, and the call repeated', async () => {
		await startKodi({ withoutParams: { 'VideoLibrary.Scan': ['showdialogs'] } });
		const out = await run({
			resource: 'library',
			operation: 'scan',
			library: 'video',
			options: { directory: '/media/' },
		});
		expect(out[0].json).toMatchObject({ success: true, started: 'scan' });
		const scans = simulator.state.calls.filter((call) => call.method === 'VideoLibrary.Scan');
		expect(scans.map((call) => call.params)).toEqual([
			{ showdialogs: false, directory: '/media/' },
			{ directory: '/media/' },
		]);
		expect(simulator.state.actions).toEqual(['VideoLibrary.Scan:/media/']);
	});

	it('a wrong value is reported plainly, before Kodi is called', async () => {
		await expect(run({ resource: 'volume', operation: 'set', volume: 'loud' })).rejects.toThrow(
			'The volume must be a number from 0 to 100',
		);
		await expect(run({ resource: 'volume', operation: 'increase', by: 'lots' })).rejects.toThrow(
			'The change must be a number from 0 to 100',
		);
		expect(simulator.state.calls.filter((call) => call.method === 'Application.SetVolume')).toEqual(
			[],
		);
	});

	it('an invalid value for a parameter Kodi knows is not "adapted" away', async () => {
		simulator.play({ movieid: 1 });
		await expect(
			run({
				resource: 'player',
				operation: 'method:Player.SetSpeed',
				methodParameters: { mappingMode: 'defineBelow', value: { playerid: 1, speed: 'fast' } },
				options: {},
			}),
		).rejects.toThrow('Invalid params');
	});
});

describe('Discover Methods reports availability', () => {
	it('lists each built-in operation with what is missing, and the discovered ones', async () => {
		await startKodi({ without: ['Player.SetSubtitle'] });
		const out = await run({ resource: 'advanced', operation: 'discover', options: {} });
		const report = out[0].json as {
			operations: Array<{
				resource: string;
				operation: string;
				available: boolean;
				missingMethods: string[];
			}>;
			discoveredOperations: Record<string, string[]>;
		};
		const subtitles = report.operations.find(
			(entry) => entry.resource === 'player' && entry.operation === 'setSubtitles',
		);
		expect(subtitles).toMatchObject({ available: false, missingMethods: ['Player.SetSubtitle'] });
		expect(report.operations.filter((entry) => !entry.available)).toHaveLength(1);
		expect(report.discoveredOperations.movie).toEqual(['VideoLibrary.RefreshMovie']);
		expect(report.discoveredOperations.player).toEqual(['Player.SetSpeed']);
	});

	it('operationAvailability names the missing methods', () => {
		expect(operationAvailability('volume', 'set', new Set(['Application.GetProperties']))).toEqual({
			available: false,
			missing: ['Application.SetVolume'],
		});
		expect(operationAvailability('volume', 'get', new Set(['Application.GetProperties']))).toEqual({
			available: true,
			missing: [],
		});
	});
});
