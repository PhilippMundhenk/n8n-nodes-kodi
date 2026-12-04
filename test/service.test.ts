import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	buildBaseUrl,
	clearIntrospectionCache,
	fallbackIntrospection,
	isConnectionReset,
	KodiRpcError,
	KodiService,
	normaliseHost,
	type KodiTransport,
} from '../nodes/Kodi/KodiService';
import { describeParams } from '../nodes/Kodi/schema';

const credentials = { host: 'kodi.test', port: 8080 };

/** A transport that answers from a list and records what was sent. */
function scripted(answers: Array<unknown | Error>) {
	const sent: Array<{ url: string; body: unknown; timeout?: number }> = [];
	const transport: KodiTransport = async (url, body, timeout) => {
		sent.push({ url, body, timeout });
		const next = answers.shift();
		if (next instanceof Error) throw next;
		return next;
	};
	return { sent, transport };
}

const introspection = {
	methods: {
		'Player.Stop': {
			description: 'Stops playback',
			params: [{ name: 'playerid', required: true, type: 'integer' }],
		},
		'Application.Quit': { description: 'Quit application', params: [] },
		'Player.GetActivePlayers': { params: [] },
	},
	notifications: { 'Player.OnStop': { description: 'stopped' }, 'Application.OnVolumeChanged': {} },
	types: {},
};

beforeEach(() => clearIntrospectionCache());
afterEach(() => clearIntrospectionCache());

describe('normaliseHost / buildBaseUrl', () => {
	it.each([
		['kodi.local', 'kodi.local'],
		[' 192.0.2.10 ', '192.0.2.10'],
		['http://kodi.local:8080/jsonrpc', 'kodi.local'],
		['https://user:secret@kodi.local/', 'kodi.local'],
		['kodi.local:8080', 'kodi.local'],
		['[2001:db8::1]', '[2001:db8::1]'],
	])('%s -> %s', (input, host) => {
		expect(normaliseHost(input)).toBe(host);
	});

	it('builds the endpoint', () => {
		expect(buildBaseUrl({ host: 'kodi.local' })).toBe('http://kodi.local:8080/jsonrpc');
		expect(buildBaseUrl({ host: 'kodi.local', port: 8443, ssl: true })).toBe(
			'https://kodi.local:8443/jsonrpc',
		);
		expect(() => buildBaseUrl({ host: ' ' })).toThrow('No Kodi host');
	});

	it('never puts the credentials into the URL', () => {
		const url = buildBaseUrl({ host: 'kodi.local', username: 'kodi', password: 'p@ss:word' });
		expect(url).toBe('http://kodi.local:8080/jsonrpc');
	});
});

describe('isConnectionReset', () => {
	it('recognises dropped connections, also when wrapped', () => {
		expect(isConnectionReset(Object.assign(new Error('x'), { code: 'ECONNRESET' }))).toBe(true);
		expect(isConnectionReset(new Error('socket hang up'))).toBe(true);
		expect(isConnectionReset({ message: 'failed', cause: { code: 'EPIPE' } })).toBe(true);
		expect(isConnectionReset(new Error('connect ECONNREFUSED'))).toBe(false);
		expect(isConnectionReset(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }))).toBe(
			false,
		);
		expect(isConnectionReset(undefined)).toBe(false);
	});
});

describe('KodiService.executeMethod', () => {
	it('sends a JSON-RPC 2.0 request and returns the result', async () => {
		const { sent, transport } = scripted([{ jsonrpc: '2.0', id: 'x', result: 55 }]);
		const kodi = new KodiService(credentials, transport);
		expect(await kodi.executeMethod('Application.SetVolume', { volume: 55 }, 1234)).toBe(55);
		expect(sent).toHaveLength(1);
		expect(sent[0].url).toBe('http://kodi.test:8080/jsonrpc');
		expect(sent[0].timeout).toBe(1234);
		expect(sent[0].body).toMatchObject({
			jsonrpc: '2.0',
			method: 'Application.SetVolume',
			params: { volume: 55 },
		});
		expect(typeof (sent[0].body as { id: unknown }).id).toBe('string');
	});

	it('leaves out params when there are none', async () => {
		const { sent, transport } = scripted([{ result: 'pong' }]);
		await new KodiService(credentials, transport).executeMethod('JSONRPC.Ping');
		expect('params' in (sent[0].body as object)).toBe(false);
	});

	it('parses answers that arrive as text', async () => {
		const { transport } = scripted(['{"jsonrpc":"2.0","id":1,"result":"pong"}']);
		expect(await new KodiService(credentials, transport).executeMethod('JSONRPC.Ping')).toBe(
			'pong',
		);
	});

	it('explains non-JSON answers', async () => {
		const { transport } = scripted(['<html>login</html>']);
		await expect(
			new KodiService(credentials, transport).executeMethod('JSONRPC.Ping'),
		).rejects.toThrow('Kodi did not answer with JSON');
	});

	it('rejects answers that are no response object', async () => {
		const { transport } = scripted([[]]);
		await expect(new KodiService(credentials, transport).executeMethod('X.Y')).rejects.toThrow(
			'Unexpected answer from Kodi for X.Y',
		);
	});

	it('turns Kodi errors into KodiRpcError with the detail Kodi gives', async () => {
		const error = {
			code: -32602,
			message: 'Invalid params.',
			data: {
				method: 'GUI.ShowNotification',
				stack: { message: 'Missing parameter', name: 'title', type: 'string' },
			},
		};
		const { transport } = scripted([{ jsonrpc: '2.0', id: 1, error }]);
		const failure = await new KodiService(credentials, transport)
			.executeMethod('GUI.ShowNotification')
			.catch((caught: unknown) => caught);
		expect(failure).toBeInstanceOf(KodiRpcError);
		const rpc = failure as KodiRpcError;
		expect(rpc.message).toBe(
			'Kodi error: Invalid params: Missing parameter, parameter "title" (code: -32602)',
		);
		expect(rpc.code).toBe(-32602);
		expect(rpc.method).toBe('GUI.ShowNotification');
		expect(rpc.data).toEqual(error.data);
	});

	it('words errors without detail plainly', async () => {
		const { transport } = scripted([{ error: { code: -32601, message: 'Method not found.' } }]);
		await expect(new KodiService(credentials, transport).executeMethod('No.Such')).rejects.toThrow(
			'Kodi error: Method not found (code: -32601)',
		);
	});

	it('repeats a request once when the connection was dropped (issue #1)', async () => {
		const reset = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
		const { sent, transport } = scripted([reset, { result: 'OK' }]);
		expect(await new KodiService(credentials, transport).executeMethod('VideoLibrary.Scan')).toBe(
			'OK',
		);
		expect(sent).toHaveLength(2);
		expect(sent[1].body).toEqual(sent[0].body);
	});

	it('gives up after the second dropped connection', async () => {
		const reset = () => Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
		const { sent, transport } = scripted([reset(), reset(), { result: 'OK' }]);
		await expect(new KodiService(credentials, transport).executeMethod('X.Y')).rejects.toThrow(
			'socket hang up',
		);
		expect(sent).toHaveLength(2);
	});

	it('does not repeat after other failures', async () => {
		const { sent, transport } = scripted([
			new Error('connect ECONNREFUSED 192.0.2.1:8080'),
			{ result: 'OK' },
		]);
		await expect(new KodiService(credentials, transport).executeMethod('X.Y')).rejects.toThrow(
			'ECONNREFUSED',
		);
		expect(sent).toHaveLength(1);
	});

	it('sends batches unchanged', async () => {
		const { sent, transport } = scripted([[{ id: 1, result: 'pong' }]]);
		const batch = [{ jsonrpc: '2.0' as const, method: 'JSONRPC.Ping', id: 1 }];
		expect(await new KodiService(credentials, transport).makeRequest(batch)).toEqual([
			{ id: 1, result: 'pong' },
		]);
		expect(sent[0].body).toEqual(batch);
	});
});

describe('KodiService discovery', () => {
	it('reads methods, parameters and notifications from Kodi', async () => {
		const { sent, transport } = scripted([{ result: introspection }]);
		const kodi = new KodiService({ ...credentials, discoveryTimeout: 777 }, transport);
		const methods = await kodi.discoverMethods();
		expect(methods.map((method) => method.name)).toEqual([
			'Application.Quit',
			'Player.GetActivePlayers',
			'Player.Stop',
		]);
		expect(sent[0].body).toMatchObject({ method: 'JSONRPC.Introspect' });
		expect(sent[0].timeout).toBe(777);
		expect(kodi.usedFallback).toBe(false);
		expect(Object.keys(await kodi.getMethodsByCategory())).toEqual(['Application', 'Player']);
		expect(await kodi.getParamFields('Player.Stop')).toEqual(
			describeParams(introspection.methods['Player.Stop']),
		);
		expect(await kodi.getParamFields('No.Such')).toEqual([]);
		expect(await kodi.getMethodInfo('Application.Quit')).toEqual({
			description: 'Quit application',
			params: [],
		});
		expect(await kodi.getNotifications()).toEqual([
			{ name: 'Application.OnVolumeChanged', description: '' },
			{ name: 'Player.OnStop', description: 'stopped' },
		]);
		expect(sent).toHaveLength(1);
	});

	it('remembers the answer per Kodi for five minutes', async () => {
		let now = 1_000_000;
		const first = scripted([{ result: introspection }]);
		await new KodiService(credentials, first.transport, () => now).introspect();

		const second = scripted([{ result: introspection }]);
		now += 4 * 60 * 1000;
		await new KodiService(credentials, second.transport, () => now).introspect();
		expect(second.sent).toHaveLength(0);

		const other = scripted([{ result: introspection }]);
		await new KodiService(
			{ ...credentials, host: 'other.test' },
			other.transport,
			() => now,
		).introspect();
		expect(other.sent).toHaveLength(1);

		now += 2 * 60 * 1000;
		await new KodiService(credentials, second.transport, () => now).introspect();
		expect(second.sent).toHaveLength(1);
	});

	it('asks again when the answer is older than the caller accepts', async () => {
		let now = 1_000_000;
		const { sent, transport } = scripted([{ result: introspection }, { result: introspection }]);
		await new KodiService(credentials, transport, () => now).introspect(false, 30_000);
		now += 20_000;
		await new KodiService(credentials, transport, () => now).introspect(false, 30_000);
		expect(sent).toHaveLength(1);
		now += 20_000;
		await new KodiService(credentials, transport, () => now).introspect(false, 30_000);
		expect(sent).toHaveLength(2);
	});

	it('asks again when forced', async () => {
		const { sent, transport } = scripted([{ result: introspection }, { result: introspection }]);
		const kodi = new KodiService(credentials, transport);
		await kodi.introspect();
		await kodi.introspect();
		expect(sent).toHaveLength(1);
		await kodi.introspect(true);
		expect(sent).toHaveLength(2);
	});

	it.each([
		['the request fails', [new Error('connect ECONNREFUSED')]],
		['Kodi does not know Introspect', [{ error: { code: -32601, message: 'Method not found.' } }]],
		['the answer has no methods', [{ result: { methods: {} } }]],
	])('falls back to the built-in list when %s', async (_name, answers) => {
		const { transport } = scripted(answers);
		const kodi = new KodiService(credentials, transport);
		const methods = await kodi.discoverMethods();
		expect(kodi.usedFallback).toBe(true);
		expect(methods.map((method) => method.name)).toContain('VideoLibrary.Scan');
		expect(
			(await kodi.getParamFields('GUI.ShowNotification'))
				.filter((field) => field.required)
				.map((field) => field.name),
		).toEqual(['title', 'message']);
		expect((await kodi.getNotifications()).map((notification) => notification.name)).toContain(
			'Player.OnPlay',
		);
	});

	it('does not ask Kodi when discovery is switched off', async () => {
		const { sent, transport } = scripted([]);
		const kodi = new KodiService({ ...credentials, enableDiscovery: false }, transport);
		expect((await kodi.discoverMethods()).length).toBe(
			Object.keys(fallbackIntrospection().methods).length,
		);
		expect(kodi.usedFallback).toBe(true);
		expect(sent).toHaveLength(0);
	});

	it('does not cache a failed discovery', async () => {
		const failed = scripted([new Error('down')]);
		await new KodiService(credentials, failed.transport).introspect();
		const later = scripted([{ result: introspection }]);
		const kodi = new KodiService(credentials, later.transport);
		await kodi.introspect();
		expect(kodi.usedFallback).toBe(false);
	});
});

describe('built-in fallback list', () => {
	it('is sorted and every method has a category', () => {
		const names = Object.keys(fallbackIntrospection().methods);
		expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
		for (const name of names) expect(name).toMatch(/^[A-Za-z]+\.[A-Za-z]+$/);
	});
});
