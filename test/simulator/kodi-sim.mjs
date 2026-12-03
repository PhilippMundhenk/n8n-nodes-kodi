// A small stand-in for Kodi's JSON-RPC interface (HTTP on the web server port, WebSocket for
// notifications). Hand-written from the public API documentation; no data of a real device.
//
// It answers a handful of methods in the shapes Kodi uses, including JSONRPC.Introspect with
// `$ref`, `extends`, enumerations and union types, so that the node's discovery, parameter
// handling, error reporting and trigger can be exercised without a media center.

import http from 'node:http';
import { WebSocketServer } from 'ws';

const TYPES = {
	'Player.Id': { id: 'Player.Id', type: 'integer', minimum: 0, maximum: 2, default: -1 },
	'Global.Toggle': {
		id: 'Global.Toggle',
		type: [{ type: 'boolean' }, { type: 'string', enums: ['toggle'] }],
	},
	'Item.Fields.Base': {
		id: 'Item.Fields.Base',
		type: 'array',
		uniqueItems: true,
		items: { type: 'string' },
	},
	'Video.Fields.Movie': {
		id: 'Video.Fields.Movie',
		extends: 'Item.Fields.Base',
		items: { type: 'string', enums: ['title', 'year', 'rating', 'playcount', 'file'] },
	},
	'List.Limits': {
		id: 'List.Limits',
		type: 'object',
		properties: { start: { type: 'integer', default: 0 }, end: { type: 'integer', default: -1 } },
	},
	'Application.Property.Name': {
		id: 'Application.Property.Name',
		type: 'string',
		enums: ['volume', 'muted', 'name', 'version'],
	},
};

const METHODS = {
	'JSONRPC.Introspect': {
		description: 'Enumerates all actions and descriptions',
		params: [],
		returns: 'object',
	},
	'JSONRPC.Ping': { description: 'Ping responder', params: [], returns: 'string' },
	'JSONRPC.Version': {
		description: 'Retrieve the JSON-RPC protocol version.',
		params: [],
		returns: 'object',
	},
	'Application.GetProperties': {
		description: 'Retrieves the values of the given properties',
		params: [
			{
				name: 'properties',
				required: true,
				type: 'array',
				uniqueItems: true,
				items: { $ref: 'Application.Property.Name' },
			},
		],
		returns: 'object',
	},
	'Application.SetVolume': {
		description: 'Set the current volume',
		params: [
			{
				name: 'volume',
				required: true,
				type: [
					{ type: 'integer', minimum: 0, maximum: 100 },
					{ type: 'string', enums: ['increment', 'decrement'] },
				],
			},
		],
		returns: 'integer',
	},
	'GUI.ShowNotification': {
		description: 'Shows a GUI notification',
		params: [
			{ name: 'title', required: true, type: 'string' },
			{ name: 'message', required: true, type: 'string' },
			{
				name: 'image',
				type: [{ type: 'string', enums: ['info', 'warning', 'error'] }, { type: 'string' }],
				default: '',
			},
			{ name: 'displaytime', type: 'integer', minimum: 1500, default: 5000 },
		],
		returns: 'string',
	},
	'Player.GetActivePlayers': {
		description: 'Returns all active players',
		params: [],
		returns: 'array',
	},
	'Player.PlayPause': {
		description: 'Pauses or unpause playback and returns the new state',
		params: [
			{ name: 'playerid', required: true, $ref: 'Player.Id' },
			{ name: 'play', $ref: 'Global.Toggle', default: 'toggle' },
		],
		returns: 'object',
	},
	'Player.Open': {
		description:
			'Start playback of either the playlist with the given ID, a slideshow or a single file',
		params: [
			{
				name: 'item',
				type: [
					{ type: 'object', properties: { file: { type: 'string' } } },
					{ type: 'object', properties: { movieid: { type: 'integer' } } },
				],
			},
			{ name: 'options', type: 'object', properties: { shuffled: { type: 'boolean' } } },
		],
		returns: 'string',
	},
	'VideoLibrary.GetMovies': {
		description: 'Retrieve all movies',
		params: [
			{ name: 'properties', $ref: 'Video.Fields.Movie' },
			{ name: 'limits', $ref: 'List.Limits' },
		],
		returns: 'object',
	},
	'VideoLibrary.GetEpisodes': {
		description: 'Retrieve all tv show episodes',
		params: [{ name: 'tvshowid', type: 'integer', default: -1 }],
		returns: 'object',
	},
	'VideoLibrary.Scan': {
		description: 'Scans the video sources for new library items',
		params: [
			{ name: 'directory', type: 'string', default: '' },
			{ name: 'showdialogs', type: 'boolean', default: true },
		],
		returns: 'string',
	},
};

const NOTIFICATIONS = {
	'Application.OnVolumeChanged': {
		description: 'The volume of the application has changed.',
		params: [],
	},
	'Player.OnPlay': {
		description: 'Playback of a media item has been started or the playback speed has changed.',
		params: [],
	},
	'Player.OnStop': { description: 'Playback of a media item has been stopped.', params: [] },
	'VideoLibrary.OnScanFinished': {
		description: 'Scanning the video library has been finished.',
		params: [],
	},
	'VideoLibrary.OnScanStarted': { description: 'A video library scan has started.', params: [] },
};

const MOVIES = [
	{
		movieid: 1,
		label: 'Big Buck Bunny',
		title: 'Big Buck Bunny',
		year: 2008,
		rating: 6.4,
		playcount: 2,
		file: '/media/bbb.mkv',
	},
	{
		movieid: 2,
		label: 'Sintel',
		title: 'Sintel',
		year: 2010,
		rating: 7.4,
		playcount: 0,
		file: '/media/sintel.mkv',
	},
	{
		movieid: 3,
		label: 'Tears of Steel',
		title: 'Tears of Steel',
		year: 2012,
		rating: 5.5,
		playcount: 1,
		file: '/media/tos.mkv',
	},
];

const rpcError = (code, message, data) => ({ code, message, ...(data ? { data } : {}) });

function typeMatches(value, type) {
	switch (type) {
		case 'string':
			return typeof value === 'string';
		case 'integer':
			return Number.isInteger(value);
		case 'number':
			return typeof value === 'number';
		case 'boolean':
			return typeof value === 'boolean';
		case 'array':
			return Array.isArray(value);
		case 'object':
			return typeof value === 'object' && value !== null && !Array.isArray(value);
		default:
			return true;
	}
}

function resolve(schema) {
	let out = {};
	for (const parent of [schema.$ref, schema.extends]) {
		if (parent && TYPES[parent]) out = { ...out, ...resolve(TYPES[parent]) };
	}
	return { ...out, ...schema };
}

function valueMatches(value, schema) {
	const resolved = resolve(schema);
	if (Array.isArray(resolved.type))
		return resolved.type.some((member) => valueMatches(value, member));
	if (!typeMatches(value, resolved.type)) return false;
	if (resolved.enums && !resolved.enums.includes(value)) return false;
	return true;
}

/**
 * @param {{ username?: string, password?: string, staleKeepAlive?: boolean, noIntrospect?: boolean }} [options]
 *   staleKeepAlive: answer with keep-alive but drop the connection right after each answer, the way
 *   Kodi's web server does with idle connections. A client that reuses the connection fails.
 */
export function createKodiSimulator(options = {}) {
	const state = {
		volume: 60,
		muted: false,
		playing: false,
		/** every JSON-RPC request received: { method, params, transport } */
		calls: [],
		/** number of TCP connections accepted on the HTTP port */
		connections: 0,
	};
	const sockets = new Set();
	const wsServer = new WebSocketServer({ noServer: true });
	let wsHttp;

	function notify(method, data = null, sender = 'xbmc') {
		const message = JSON.stringify({ jsonrpc: '2.0', method, params: { data, sender } });
		for (const client of wsServer.clients) {
			if (client.readyState === 1) client.send(message);
		}
	}

	function call(method, params) {
		const info = METHODS[method];
		if (!info || (method === 'JSONRPC.Introspect' && options.noIntrospect)) {
			return { error: rpcError(-32601, 'Method not found.') };
		}
		let named = params ?? {};
		if (Array.isArray(named)) {
			named = Object.fromEntries(
				named.map((value, index) => [info.params[index]?.name ?? `arg${index}`, value]),
			);
		}
		for (const param of info.params) {
			const stack = {
				name: param.name,
				type: Array.isArray(param.type) ? 'mixed' : (resolve(param).type ?? 'any'),
			};
			if (!(param.name in named)) {
				if (param.required) {
					return {
						error: rpcError(-32602, 'Invalid params.', {
							method,
							stack: { ...stack, message: 'Missing parameter' },
						}),
					};
				}
				continue;
			}
			if (!valueMatches(named[param.name], param)) {
				return {
					error: rpcError(-32602, 'Invalid params.', {
						method,
						stack: { ...stack, message: 'Invalid type or value received' },
					}),
				};
			}
		}
		const known = new Set(info.params.map((param) => param.name));
		const extra = Object.keys(named).find((name) => !known.has(name));
		if (extra) {
			return {
				error: rpcError(-32602, 'Invalid params.', {
					method,
					stack: { message: 'Too many parameters', name: extra },
				}),
			};
		}

		switch (method) {
			case 'JSONRPC.Introspect':
				return {
					result: {
						description: 'JSON-RPC API of Kodi (simulator)',
						id: 'http://xbmc.org/jsonrpc/ServiceDescription.json',
						version: '13.5.0',
						methods: METHODS,
						notifications: NOTIFICATIONS,
						types: TYPES,
					},
				};
			case 'JSONRPC.Ping':
				return { result: 'pong' };
			case 'JSONRPC.Version':
				return { result: { version: { major: 13, minor: 5, patch: 0 } } };
			case 'Application.GetProperties': {
				const all = {
					volume: state.volume,
					muted: state.muted,
					name: 'Kodi',
					version: { major: 21, minor: 2, tag: 'stable' },
				};
				return { result: Object.fromEntries(named.properties.map((name) => [name, all[name]])) };
			}
			case 'Application.SetVolume': {
				if (named.volume === 'increment') state.volume = Math.min(100, state.volume + 1);
				else if (named.volume === 'decrement') state.volume = Math.max(0, state.volume - 1);
				else state.volume = named.volume;
				notify('Application.OnVolumeChanged', { muted: state.muted, volume: state.volume });
				return { result: state.volume };
			}
			case 'GUI.ShowNotification':
				return { result: 'OK' };
			case 'Player.GetActivePlayers':
				return {
					result: state.playing ? [{ playerid: 1, playertype: 'internal', type: 'video' }] : [],
				};
			case 'Player.PlayPause':
				state.playing =
					named.play === undefined || named.play === 'toggle' ? !state.playing : named.play;
				notify(state.playing ? 'Player.OnPlay' : 'Player.OnStop', {
					player: { playerid: named.playerid },
				});
				return { result: { speed: state.playing ? 1 : 0 } };
			case 'Player.Open':
				state.playing = true;
				notify('Player.OnPlay', { item: named.item ?? null, player: { playerid: 1, speed: 1 } });
				return { result: 'OK' };
			case 'VideoLibrary.GetMovies': {
				const start = named.limits?.start ?? 0;
				const end = named.limits?.end ?? -1;
				const slice = MOVIES.slice(start, end < 0 ? undefined : end);
				const fields = ['movieid', 'label', ...(named.properties ?? [])];
				const result = { limits: { start, end: start + slice.length, total: MOVIES.length } };
				// Like Kodi: an empty list has no "movies" key at all.
				if (slice.length > 0) {
					result.movies = slice.map((movie) =>
						Object.fromEntries(fields.map((field) => [field, movie[field]])),
					);
				}
				return { result };
			}
			case 'VideoLibrary.GetEpisodes':
				return {
					result: {
						limits: { start: 0, end: 2, total: 2 },
						episodes: [
							{ episodeid: 11, label: '1x01. Pilot' },
							{ episodeid: 12, label: '1x02. Second' },
						],
					},
				};
			case 'VideoLibrary.Scan':
				notify('VideoLibrary.OnScanStarted');
				setTimeout(() => notify('VideoLibrary.OnScanFinished'), 50);
				return { result: 'OK' };
			default:
				return { error: rpcError(-32601, 'Method not found.') };
		}
	}

	function handle(request, transport) {
		if (
			request === null ||
			typeof request !== 'object' ||
			typeof request.method !== 'string' ||
			request.jsonrpc !== '2.0'
		) {
			return {
				jsonrpc: '2.0',
				id: request?.id ?? null,
				error: rpcError(-32600, 'Invalid request.'),
			};
		}
		state.calls.push({ method: request.method, params: request.params, transport });
		return { jsonrpc: '2.0', id: request.id ?? null, ...call(request.method, request.params) };
	}

	function handlePayload(text, transport) {
		let payload;
		try {
			payload = JSON.parse(text);
		} catch {
			return { jsonrpc: '2.0', id: null, error: rpcError(-32700, 'Parse error.') };
		}
		return Array.isArray(payload)
			? payload.map((entry) => handle(entry, transport))
			: handle(payload, transport);
	}

	function authorised(req) {
		if (!options.username) return true;
		const expected = `Basic ${Buffer.from(`${options.username}:${options.password ?? ''}`).toString('base64')}`;
		return req.headers.authorization === expected;
	}

	const server = http.createServer((req, res) => {
		const chunks = [];
		req.on('data', (chunk) => chunks.push(chunk));
		req.on('end', () => {
			const body = Buffer.concat(chunks).toString('utf8');
			const send = (status, payload, headers = {}) => {
				const text = payload === undefined ? '' : JSON.stringify(payload);
				res.writeHead(status, {
					'Content-Type': 'application/json',
					'Content-Length': Buffer.byteLength(text),
					...headers,
				});
				res.end(text, () => {
					if (options.staleKeepAlive) req.socket.destroy();
				});
			};
			const path = (req.url ?? '').split('?')[0];
			// Control endpoints for tests; a real Kodi has none of these.
			if (path === '/_sim/state' && req.method === 'GET')
				return send(200, { ...state, wsClients: wsServer.clients.size });
			if (path === '/_sim/notify' && req.method === 'POST') {
				const { method, data, sender } = JSON.parse(body || '{}');
				notify(method, data, sender);
				return send(200, { sent: wsServer.clients.size });
			}
			if (path !== '/jsonrpc') return send(404, { error: 'not found' });
			if (!authorised(req))
				return send(401, undefined, { 'WWW-Authenticate': 'Basic realm="Kodi"' });
			if (req.method !== 'POST') return send(405, { error: 'POST only' });
			return send(200, handlePayload(body, 'http'));
		});
	});
	server.on('connection', (socket) => {
		state.connections += 1;
		sockets.add(socket);
		socket.on('close', () => sockets.delete(socket));
	});

	wsServer.on('connection', (client) => {
		client.on('message', (data) =>
			client.send(JSON.stringify(handlePayload(data.toString('utf8'), 'ws'))),
		);
	});

	const listen = (srv, port, host) =>
		new Promise((resolvePromise, reject) => {
			srv.once('error', reject);
			srv.listen(port, host, () => resolvePromise(srv.address().port));
		});

	return {
		state,
		notify,
		/** Closes every WebSocket client, as when Kodi restarts. */
		dropWebSockets() {
			for (const client of wsServer.clients) client.terminate();
		},
		async start({ httpPort = 0, wsPort = 0, host = '127.0.0.1' } = {}) {
			wsHttp = http.createServer((_req, res) => {
				res.writeHead(426);
				res.end();
			});
			wsHttp.on('upgrade', (req, socket, head) => {
				if ((req.url ?? '').split('?')[0] !== '/jsonrpc') return socket.destroy();
				wsServer.handleUpgrade(req, socket, head, (client) =>
					wsServer.emit('connection', client, req),
				);
			});
			const ports = {
				httpPort: await listen(server, httpPort, host),
				wsPort: await listen(wsHttp, wsPort, host),
			};
			return { ...ports, host, url: `http://${host}:${ports.httpPort}/jsonrpc` };
		},
		async stop() {
			for (const client of wsServer.clients) client.terminate();
			for (const socket of sockets) socket.destroy();
			await Promise.all(
				[server, wsHttp]
					.filter(Boolean)
					.map((srv) => new Promise((done) => srv.close(() => done()))),
			);
		},
	};
}
