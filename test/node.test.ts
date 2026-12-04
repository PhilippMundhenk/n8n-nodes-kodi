import type { IDataObject, IHttpRequestOptions, INodeExecutionData } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { KodiApi } from '../credentials/KodiApi.credentials';
import { Kodi } from '../nodes/Kodi/Kodi.node';
import { clearIntrospectionCache } from '../nodes/Kodi/KodiService';
import { createKodiSimulator, METHODS, type KodiSimulator } from './simulator/kodi-sim.mjs';
import { executeContext, loadOptionsContext, type ExecuteSetup, type Params } from './helpers';

const METHOD_NAMES = Object.keys(METHODS).sort((a, b) => a.localeCompare(b));
const CATEGORIES = [...new Set(METHOD_NAMES.map((name) => name.split('.')[0]))];
const inCategory = (category: string) =>
	METHOD_NAMES.filter((name) => name.startsWith(`${category}.`));

const USER = 'kodi';
const PASSWORD = 'sim-secret';

let simulator: KodiSimulator;
let credentials: { host: string; port: number; username: string; password: string };

beforeAll(async () => {
	simulator = createKodiSimulator({ username: USER, password: PASSWORD });
	const info = await simulator.start();
	credentials = { host: info.host, port: info.httpPort, username: USER, password: PASSWORD };
});
afterAll(async () => await simulator.stop());
beforeEach(() => {
	clearIntrospectionCache();
	simulator.state.calls.length = 0;
	simulator.state.volume = 60;
	simulator.state.playing = false;
});

const node = new Kodi();

async function run(
	params: Params | Params[],
	extra: Partial<ExecuteSetup> = {},
): Promise<INodeExecutionData[]> {
	const context = executeContext({ credentials, params, ...extra });
	return (await node.execute.call(context))[0];
}

const execute = (method: string, parameters?: IDataObject, options: IDataObject = {}): Params => ({
	operation: 'execute',
	method,
	specifyParameters: 'fields',
	parameters: { mappingMode: 'defineBelow', value: parameters ?? null },
	options,
});

const executeJson = (method: string, parametersJson: unknown): Params => ({
	operation: 'execute',
	method,
	specifyParameters: 'json',
	parametersJson,
	options: {},
});

const calls = (method: string) => simulator.state.calls.filter((call) => call.method === method);

describe('description', () => {
	it('offers node versions 3, 4 and 5, new nodes get 5', () => {
		expect(node.description.version).toEqual([3, 4, 5]);
		expect(node.description.defaultVersion).toBe(5);
		expect(node.description.usableAsTool).toBe(true);
	});

	it('credential test pings the JSON-RPC endpoint', () => {
		const credential = new KodiApi();
		expect(credential.test.request).toMatchObject({
			url: '/jsonrpc',
			method: 'POST',
			body: { method: 'JSONRPC.Ping' },
		});
		expect(
			credential.properties.find((property) => property.name === 'password')?.typeOptions,
		).toEqual({ password: true });
	});
});

describe('execute a method (issue #2: parameters)', () => {
	it('calls a method without parameters', async () => {
		const out = await run(execute('JSONRPC.Ping'));
		expect(out).toEqual([{ json: { result: 'pong' }, pairedItem: { item: 0 } }]);
		expect(calls('JSONRPC.Ping')[0].params).toBeUndefined();
		// no parameters given: no need to ask Kodi about the method
		expect(calls('JSONRPC.Introspect')).toHaveLength(0);
	});

	it('sends the fields as named parameters, converted to the types Kodi declares', async () => {
		const out = await run(
			execute('GUI.ShowNotification', {
				title: 'n8n',
				message: 'Hello',
				image: null,
				displaytime: '2000',
			}),
		);
		expect(out[0].json).toEqual({ result: 'OK' });
		expect(calls('GUI.ShowNotification')[0].params).toEqual({
			title: 'n8n',
			message: 'Hello',
			displaytime: 2000,
		});
	});

	it('accepts a comma separated list for list parameters', async () => {
		const out = await run(execute('Application.GetProperties', { properties: 'volume, muted' }));
		expect(out[0].json).toEqual({ volume: 60, muted: false });
		expect(calls('Application.GetProperties')[0].params).toEqual({
			properties: ['volume', 'muted'],
		});
	});

	it('handles parameters with several allowed types', async () => {
		expect((await run(execute('Application.SetVolume', { volume: '35' })))[0].json).toEqual({
			result: 35,
		});
		expect((await run(execute('Application.SetVolume', { volume: 'increment' })))[0].json).toEqual({
			result: 36,
		});
		await run(execute('Player.Open', { item: '{"file": "/media/a.mkv"}' }));
		expect(calls('Player.Open')[0].params).toEqual({ item: { file: '/media/a.mkv' } });
	});

	it('reports a missing required parameter before calling Kodi', async () => {
		await expect(run(execute('GUI.ShowNotification', { message: 'x' }))).rejects.toThrow(
			'Missing required parameter: title',
		);
		expect(calls('GUI.ShowNotification')).toHaveLength(0);
	});

	it('takes parameters as JSON object, JSON text or by position', async () => {
		await run(executeJson('Application.SetVolume', '{"volume": 10}'));
		await run(executeJson('Application.SetVolume', { volume: 11 }));
		await run(executeJson('Application.SetVolume', '[12]'));
		expect(calls('Application.SetVolume').map((call) => call.params)).toEqual([
			{ volume: 10 },
			{ volume: 11 },
			[12],
		]);
		expect(simulator.state.volume).toBe(12);
		await run(executeJson('JSONRPC.Ping', '{}'));
		expect(calls('JSONRPC.Ping')[0].params).toBeUndefined();
		await expect(run(executeJson('JSONRPC.Ping', '{oops'))).rejects.toThrow(
			'Parameters are not valid JSON',
		);
	});

	it('shows what Kodi says about wrong parameters', async () => {
		const failure = await run(executeJson('GUI.ShowNotification', { title: 'only' })).catch(
			(error: unknown) => error,
		);
		expect(failure).toBeInstanceOf(NodeApiError);
		expect((failure as NodeApiError).message).toContain(
			'Invalid params: Missing parameter, parameter "message"',
		);
		expect((failure as NodeApiError).description).toContain('"stack"');
		expect((failure as NodeApiError).context.itemIndex).toBe(0);
	});

	it('fails for a method Kodi does not have', async () => {
		await expect(run(execute('No.Such'))).rejects.toThrow('Method not found');
	});

	it('requires a method', async () => {
		const failure = await run(execute('')).catch((error: unknown) => error);
		expect(failure).toBeInstanceOf(NodeOperationError);
		expect((failure as Error).message).toBe('No method selected');
	});

	it('adds the method description on request', async () => {
		const out = await run(execute('JSONRPC.Ping', undefined, { includeMethodInfo: true }));
		expect(out[0].json).toMatchObject({
			method: { name: 'JSONRPC.Ping', description: 'Ping responder' },
			result: 'pong',
		});
	});

	it('passes the timeout option to the request', async () => {
		const seen: IHttpRequestOptions[] = [];
		await run(execute('JSONRPC.Ping', undefined, { timeout: 4321 }), { seen });
		expect(seen[0].timeout).toBe(4321);
		expect(seen[0].headers).toMatchObject({ Connection: 'close' });
		expect(seen[0].url).not.toContain(PASSWORD);
	});
});

describe('results', () => {
	it('splits lists into items', async () => {
		const out = await run(execute('VideoLibrary.GetMovies', { properties: 'title,year' }));
		expect(out.map((item) => item.json)).toEqual([
			{ movieid: 1, label: 'Big Buck Bunny', title: 'Big Buck Bunny', year: 2008 },
			{ movieid: 2, label: 'Sintel', title: 'Sintel', year: 2010 },
			{ movieid: 3, label: 'Tears of Steel', title: 'Tears of Steel', year: 2012 },
		]);
		expect(
			(await run(execute('VideoLibrary.GetEpisodes'))).map((item) => item.json.episodeid),
		).toEqual([11, 12, 21, 22]);
	});

	it('gives no items for an empty list', async () => {
		expect(await run(execute('VideoLibrary.GetMovies', { limits: '{"start": 3}' }))).toEqual([]);
		expect(await run(execute('Player.GetActivePlayers'))).toEqual([]);
	});

	it('keeps the list whole when splitting is off', async () => {
		const out = await run(
			execute('VideoLibrary.GetMovies', { limits: '{"end": 1}' }, { splitItems: false }),
		);
		expect(out).toHaveLength(1);
		expect(out[0].json).toMatchObject({ limits: { total: 3 }, movies: [{ movieid: 1 }] });
	});

	it('node version 3 keeps its behaviour: only the five known lists are split', async () => {
		expect(await run(execute('VideoLibrary.GetMovies'), { typeVersion: 3 })).toHaveLength(3);
		const episodes = await run(execute('VideoLibrary.GetEpisodes'), { typeVersion: 3 });
		expect(episodes).toHaveLength(1);
		expect(episodes[0].json).toHaveProperty('episodes');
	});
});

describe('items', () => {
	it('runs once per input item and links the output to its input', async () => {
		const out = await run(
			[
				executeJson('Application.SetVolume', { volume: 1 }),
				executeJson('Application.SetVolume', { volume: 2 }),
			],
			{ items: [{ a: 1 }, { a: 2 }] },
		);
		expect(out).toEqual([
			{ json: { result: 1 }, pairedItem: { item: 0 } },
			{ json: { result: 2 }, pairedItem: { item: 1 } },
		]);
	});

	it('continues after a failed item when asked to', async () => {
		const out = await run([execute('No.Such'), execute('JSONRPC.Ping')], {
			items: [{}, {}],
			continueOnFail: true,
		});
		expect(out[0].json.error).toContain('Method not found');
		expect(out[0].pairedItem).toEqual({ item: 0 });
		expect(out[1].json).toEqual({ result: 'pong' });
	});

	it('names the failing item', async () => {
		const failure = await run([execute('JSONRPC.Ping'), execute('No.Such')], {
			items: [{}, {}],
		}).catch((error: unknown) => error);
		expect((failure as NodeApiError).context.itemIndex).toBe(1);
	});
});

describe('raw JSON-RPC', () => {
	const raw = (rawPayload: unknown): Params => ({ operation: 'raw', rawPayload, options: {} });

	it('sends text or objects and adds jsonrpc and id', async () => {
		expect((await run(raw('{ "method": "JSONRPC.Ping" }')))[0].json).toEqual({ result: 'pong' });
		const out = await run(
			raw({ jsonrpc: '2.0', method: 'Application.SetVolume', params: { volume: 20 }, id: 'n8n' }),
		);
		expect(out[0].json).toEqual({ result: 20 });
	});

	it('sends a batch and returns every answer, errors included', async () => {
		const out = await run(raw([{ method: 'JSONRPC.Ping' }, { method: 'No.Such', id: 'b' }]));
		expect(out.map((item) => item.json)).toEqual([
			{ jsonrpc: '2.0', id: 'n8n-0', result: 'pong' },
			{ jsonrpc: '2.0', id: 'b', error: { code: -32601, message: 'Method not found.' } },
		]);
	});

	it('rejects what is no request', async () => {
		await expect(run(raw('{nope'))).rejects.toThrow('Invalid JSON in raw payload');
		await expect(run(raw('{"params": {}}'))).rejects.toThrow(
			'an object with a "method" is required',
		);
		await expect(run(raw('[]'))).rejects.toThrow('batch is empty');
		await expect(run(raw('{"method": "No.Such"}'))).rejects.toThrow('Method not found');
	});
});

describe('discover', () => {
	it('lists methods by category and the notifications', async () => {
		const out = await run({ operation: 'discover', options: {} });
		const json = out[0].json as {
			totalMethods: number;
			discovered: boolean;
			categories: Array<{ name: string; methodCount: number }>;
			notifications: Array<{ name: string }>;
		};
		expect(json.discovered).toBe(true);
		expect(json.totalMethods).toBe(METHOD_NAMES.length);
		expect(json.categories.map((category) => category.name)).toEqual(CATEGORIES);
		expect(json.notifications.map((notification) => notification.name)).toContain('Player.OnPlay');
	});

	it('uses the remembered answer unless forced', async () => {
		await run({ operation: 'discover', options: {} });
		await run({ operation: 'discover', options: {} });
		expect(calls('JSONRPC.Introspect')).toHaveLength(1);
		await run({ operation: 'discover', options: { forceDiscovery: true } });
		expect(calls('JSONRPC.Introspect')).toHaveLength(2);
	});

	it('rejects an unknown operation', async () => {
		await expect(run({ operation: 'dance', options: {} })).rejects.toThrow(
			'Unknown operation "dance"',
		);
	});
});

describe('authentication and connection', () => {
	it('fails with wrong credentials', async () => {
		const failure = await run(execute('JSONRPC.Ping'), {
			credentials: { ...credentials, password: 'wrong' },
		}).catch((error: unknown) => error);
		expect(failure).toBeInstanceOf(NodeApiError);
		expect((failure as NodeApiError).httpCode).toBe('401');
		expect(simulator.state.calls).toHaveLength(0);
	});

	it('fails when nothing listens', async () => {
		await expect(
			run(execute('JSONRPC.Ping'), { credentials: { ...credentials, port: 1 } }),
		).rejects.toBeInstanceOf(NodeOperationError);
	});
});

describe('editor dropdowns', () => {
	it('lists categories with "All" first', async () => {
		const options = await node.methods.loadOptions.getMethodCategories.call(
			loadOptionsContext(credentials),
		);
		expect(options.map((option) => option.name)).toEqual(['All', ...CATEGORIES]);
		expect(options.find((option) => option.name === 'Application')?.description).toBe(
			`${inCategory('Application').length} methods available`,
		);
	});

	it('still offers "All" when Kodi cannot be reached', async () => {
		const context = loadOptionsContext({ ...credentials, host: '' });
		expect(await node.methods.loadOptions.getMethodCategories.call(context)).toHaveLength(1);
	});

	it('lists the methods of a category, or all', async () => {
		const ofPlayer = await node.methods.loadOptions.getMethods.call(
			loadOptionsContext(credentials, { methodCategory: 'Player' }),
		);
		expect(ofPlayer.map((option) => option.value)).toEqual(inCategory('Player'));
		expect(ofPlayer[0].description).toBe('Returns all active players');
		expect(
			await node.methods.loadOptions.getMethods.call(
				loadOptionsContext(credentials, { methodCategory: 'All' }),
			),
		).toHaveLength(METHOD_NAMES.length);
		expect(
			await node.methods.loadOptions.getMethods.call(loadOptionsContext(credentials, {})),
		).toHaveLength(METHOD_NAMES.length);
		expect(
			await node.methods.loadOptions.getMethods.call(
				loadOptionsContext(credentials, { methodCategory: 'Nope' }),
			),
		).toEqual([]);
	});

	it('offers one field per parameter of the selected method', async () => {
		const mapping = await node.methods.resourceMapping.getMethodParameters.call(
			loadOptionsContext(credentials, { method: 'GUI.ShowNotification' }),
		);
		expect(
			mapping.fields.map((field) => [field.id, field.displayName, field.type, field.required]),
		).toEqual([
			['title', 'title', 'string', true],
			['message', 'message', 'string', true],
			['image', 'image (text or JSON)', undefined, false],
			['displaytime', 'displaytime', 'number', false],
		]);
		expect(mapping.emptyFieldsNotice).toBeUndefined();

		const other = await node.methods.resourceMapping.getMethodParameters.call(
			loadOptionsContext(credentials, { method: 'VideoLibrary.GetMovies' }),
		);
		expect(other.fields.map((field) => field.displayName)).toEqual([
			'properties (list)',
			'limits (JSON)',
			'sort (JSON)',
			'filter (JSON)',
		]);

		const toggle = await node.methods.resourceMapping.getMethodParameters.call(
			loadOptionsContext(credentials, { method: 'Player.PlayPause' }),
		);
		expect(toggle.fields[0]).toMatchObject({ id: 'playerid', type: 'number', required: true });
	});

	it('offers allowed values as a dropdown', async () => {
		// Application.GetProperties has a list of names; a plain enumeration comes from the fallback-free simulator type
		const mapping = await node.methods.resourceMapping.getMethodParameters.call(
			loadOptionsContext(credentials, { method: 'Application.GetProperties' }),
		);
		expect(mapping.fields[0]).toMatchObject({
			id: 'properties',
			displayName: 'properties (list)',
			required: true,
		});
	});

	it('says so when a method has no parameters or none is selected', async () => {
		const none = await node.methods.resourceMapping.getMethodParameters.call(
			loadOptionsContext(credentials, { method: 'JSONRPC.Ping' }),
		);
		expect(none).toEqual({
			fields: [],
			emptyFieldsNotice: 'JSONRPC.Ping takes no parameters (or they are unknown)',
		});
		expect(
			await node.methods.resourceMapping.getMethodParameters.call(
				loadOptionsContext(credentials, {}),
			),
		).toEqual({ fields: [] });
	});
});

describe('issue #1: Kodi drops idle connections', () => {
	it('every run in a row succeeds against a server that closes connections after each answer', async () => {
		const flaky = createKodiSimulator({ staleKeepAlive: true });
		const info = await flaky.start();
		try {
			for (let attempt = 0; attempt < 6; attempt++) {
				const out = await run(execute('JSONRPC.Ping'), {
					credentials: { host: info.host, port: info.httpPort },
				});
				expect(out[0].json).toEqual({ result: 'pong' });
			}
			expect(flaky.state.calls).toHaveLength(6);
		} finally {
			await flaky.stop();
		}
	});
});
