import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearIntrospectionCache } from '../nodes/Kodi/KodiService';
import { KodiTrigger } from '../nodes/KodiTrigger/KodiTrigger.node';
import { parseNotification, wantsEvent } from '../nodes/KodiTrigger/notifications';
import { createKodiSimulator, type KodiSimulator } from './simulator/kodi-sim.mjs';
import { loadOptionsContext, triggerContext, waitFor } from './helpers';

describe('parseNotification', () => {
	it('reads a notification', () => {
		const raw =
			'{"jsonrpc":"2.0","method":"Player.OnPlay","params":{"data":{"player":{"playerid":1}},"sender":"xbmc"}}';
		expect(parseNotification(raw)).toEqual({
			event: 'Player.OnPlay',
			sender: 'xbmc',
			data: { player: { playerid: 1 } },
		});
		expect(parseNotification(Buffer.from(raw))).toMatchObject({ event: 'Player.OnPlay' });
		expect(parseNotification('{"jsonrpc":"2.0","method":"System.OnQuit"}')).toEqual({
			event: 'System.OnQuit',
			sender: undefined,
			data: null,
		});
	});

	it('ignores answers and noise', () => {
		expect(parseNotification('{"jsonrpc":"2.0","id":1,"result":"pong"}')).toBeUndefined();
		expect(parseNotification('{"jsonrpc":"2.0","id":7,"method":"JSONRPC.Ping"}')).toBeUndefined();
		expect(parseNotification('not json')).toBeUndefined();
		expect(parseNotification('null')).toBeUndefined();
		expect(parseNotification(null)).toBeUndefined();
		expect(parseNotification(undefined)).toBeUndefined();
	});
});

describe('wantsEvent', () => {
	it('an empty selection means all', () => {
		expect(wantsEvent([], 'Player.OnPlay')).toBe(true);
		expect(wantsEvent(undefined, 'Player.OnPlay')).toBe(true);
		expect(wantsEvent(['Player.OnStop'], 'Player.OnPlay')).toBe(false);
		expect(wantsEvent(['Player.OnStop', 'Player.OnPlay'], 'Player.OnPlay')).toBe(true);
	});
});

describe('Kodi Trigger (issue #3: WebSocket notifications)', () => {
	const node = new KodiTrigger();
	let simulator: KodiSimulator;
	let info: Awaited<ReturnType<KodiSimulator['start']>>;
	let close: (() => Promise<void>) | undefined;

	beforeEach(async () => {
		clearIntrospectionCache();
		simulator = createKodiSimulator();
		info = await simulator.start();
		close = undefined;
	});
	afterEach(async () => {
		await close?.();
		await simulator.stop();
	});

	async function start(
		events: string[],
		mode: 'manual' | 'trigger' = 'trigger',
		port = info.wsPort,
	) {
		const setup = triggerContext({
			credentials: { host: info.host, port: info.httpPort },
			params: { events, port },
			mode,
		});
		const response = await node.trigger.call(setup.context);
		close = response.closeFunction;
		return setup;
	}

	const clients = async () =>
		(
			(await (await fetch(`http://${info.host}:${info.httpPort}/_sim/state`)).json()) as {
				wsClients: number;
			}
		).wsClients;

	async function connected(count = 1) {
		let current = -1;
		const end = Date.now() + 5000;
		while (current !== count) {
			if (Date.now() > end) throw new Error(`Expected ${count} WebSocket clients, have ${current}`);
			current = await clients();
			if (current !== count) await new Promise((resolve) => setTimeout(resolve, 20));
		}
	}

	it('is a trigger node without inputs', () => {
		expect(node.description.group).toEqual(['trigger']);
		expect(node.description.inputs).toEqual([]);
	});

	it('emits every notification when no event is selected', async () => {
		const { emitted } = await start([]);
		await connected();
		simulator.notify('Player.OnPlay', { player: { playerid: 1, speed: 1 } });
		simulator.notify('VideoLibrary.OnScanFinished');
		await waitFor(() => emitted.length === 2, 'two notifications');
		expect(emitted).toEqual([
			{ event: 'Player.OnPlay', sender: 'xbmc', data: { player: { playerid: 1, speed: 1 } } },
			{ event: 'VideoLibrary.OnScanFinished', sender: 'xbmc', data: null },
		]);
	});

	it('emits only the selected events', async () => {
		const { emitted } = await start(['Player.OnStop']);
		await connected();
		simulator.notify('Player.OnPlay');
		simulator.notify('Player.OnStop', { end: true });
		simulator.notify('Application.OnVolumeChanged');
		await waitFor(() => emitted.length === 1, 'one notification');
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(emitted).toEqual([{ event: 'Player.OnStop', sender: 'xbmc', data: { end: true } }]);
	});

	it('connects again after Kodi went away', async () => {
		const { emitted, warnings } = await start([]);
		await connected();
		simulator.dropWebSockets();
		await connected(1);
		expect(warnings.some((warning) => warning.includes('trying again'))).toBe(true);
		simulator.notify('System.OnWake');
		await waitFor(() => emitted.length === 1, 'a notification after reconnecting');
	});

	it('stops listening when the workflow is deactivated', async () => {
		const { emitted } = await start([]);
		await connected();
		await close?.();
		close = undefined;
		await connected(0);
		simulator.notify('Player.OnPlay');
		await new Promise((resolve) => setTimeout(resolve, 1300));
		expect(await clients()).toBe(0);
		expect(emitted).toEqual([]);
	});

	it('manual test: waits for the connection, then listens', async () => {
		const { emitted } = await start([], 'manual');
		expect(await clients()).toBe(1);
		simulator.notify('Player.OnPlay');
		await waitFor(() => emitted.length === 1, 'a notification');
	});

	it('manual test: reports a port nobody listens on', async () => {
		await expect(start([], 'manual', 1)).rejects.toThrow(
			'Could not connect to the Kodi WebSocket at ws://127.0.0.1:1/jsonrpc',
		);
	});

	it('needs a host', async () => {
		const setup = triggerContext({ credentials: { host: ' ' }, params: {} });
		await expect(node.trigger.call(setup.context)).rejects.toThrow('No Kodi host configured');
	});

	it('offers the notifications of the connected Kodi', async () => {
		const options = await node.methods.loadOptions.getNotifications.call(
			loadOptionsContext({ host: info.host, port: info.httpPort }),
		);
		expect(options.map((option) => option.value)).toEqual([
			'Application.OnVolumeChanged',
			'Player.OnPlay',
			'Player.OnStop',
			'VideoLibrary.OnScanFinished',
			'VideoLibrary.OnScanStarted',
		]);
		expect(options[1].description).toContain('Playback of a media item has been started');
	});
});
