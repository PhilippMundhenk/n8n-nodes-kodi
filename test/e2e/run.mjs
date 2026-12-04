#!/usr/bin/env node
// End-to-end check in a real n8n:
//   1. pack this package and install it the way n8n installs community nodes (<user folder>/.n8n/nodes)
//   2. start the Kodi simulator (with a password)
//   3. import a credential and two workflows through the n8n CLI
//   4. run the action workflow with `n8n execute` and compare the node outputs
//   5. start n8n with the trigger workflow active, let "Kodi" send notifications and see the
//      workflow answer them
//
// Usage: N8N_BIN=/path/to/node_modules/.bin/n8n node test/e2e/run.mjs   (after `npm run build`)
// N8N_BIN defaults to `n8n` on the PATH.

import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createKodiSimulator, METHODS } from '../simulator/kodi-sim.mjs';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const userFolder = path.join(root, '.n8n-e2e');
const n8nBin = process.env.N8N_BIN ?? 'n8n';
const USER = 'kodi';
const PASSWORD = 'e2e-secret';

const step = (text) => console.log(`\n== ${text}`);

async function freePort() {
	return await new Promise((resolve, reject) => {
		const server = net.createServer();
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => {
			const { port } = server.address();
			server.close(() => resolve(port));
		});
	});
}

async function waitFor(check, what, timeoutMs = 60000) {
	const end = Date.now() + timeoutMs;
	for (;;) {
		const value = await check();
		if (value) return value;
		if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
}

const simulator = createKodiSimulator({ username: USER, password: PASSWORD });
let n8nProcess;

async function main() {
	const n8nPort = await freePort();
	const env = {
		...process.env,
		N8N_USER_FOLDER: userFolder,
		N8N_PORT: String(n8nPort),
		N8N_LISTEN_ADDRESS: '127.0.0.1',
		N8N_ENCRYPTION_KEY: 'n8n-nodes-kodi-e2e',
		N8N_DIAGNOSTICS_ENABLED: 'false',
		N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
		N8N_TEMPLATES_ENABLED: 'false',
		N8N_PERSONALIZATION_ENABLED: 'false',
		N8N_HIRING_BANNER_ENABLED: 'false',
		N8N_LOG_LEVEL: 'info',
		NO_PROXY: '127.0.0.1,localhost',
		no_proxy: '127.0.0.1,localhost',
	};
	const n8n = async (...args) => {
		try {
			return await run(n8nBin, args, { env, maxBuffer: 64 * 1024 * 1024 });
		} catch (error) {
			console.error(error.stdout, error.stderr);
			throw new Error(`n8n ${args.join(' ')} failed`);
		}
	};

	step('Install the packed package as a community node');
	await rm(userFolder, { recursive: true, force: true });
	const nodesDir = path.join(userFolder, '.n8n', 'nodes');
	await mkdir(nodesDir, { recursive: true });
	await writeFile(
		path.join(nodesDir, 'package.json'),
		JSON.stringify({ name: 'installed-nodes', private: true }),
	);
	const { stdout: packed } = await run(
		'npm',
		['pack', '--ignore-scripts', '--json', '--pack-destination', userFolder],
		{ cwd: root },
	);
	const tarball = JSON.parse(packed)[0];
	const files = tarball.files.map((file) => file.path);
	console.log(`${tarball.filename}: ${files.length} files`);
	for (const needed of [
		'dist/nodes/Kodi/Kodi.node.js',
		'dist/nodes/Kodi/Kodi.svg',
		'dist/nodes/Kodi/Kodi.dark.svg',
		'dist/nodes/KodiTrigger/KodiTrigger.node.js',
		'dist/credentials/KodiApi.credentials.js',
	]) {
		assert.ok(files.includes(needed), `${needed} is missing from the package`);
	}
	assert.ok(
		!files.some((file) => file.startsWith('test/') || file.startsWith('nodes/')),
		'sources or tests are in the package',
	);
	await run(
		'npm',
		[
			'install',
			'--legacy-peer-deps',
			'--ignore-scripts',
			'--no-audit',
			'--no-fund',
			path.join(userFolder, tarball.filename),
		],
		{ cwd: nodesDir },
	);

	step('Start the Kodi simulator');
	const kodi = await simulator.start();
	console.log(`JSON-RPC ${kodi.url}, notifications on port ${kodi.wsPort}`);
	const calls = (method) => simulator.state.calls.filter((call) => call.method === method);

	step('Import credential and workflows');
	const fill = async (name) =>
		(await readFile(path.join(here, name), 'utf8')).replaceAll(
			'"__WS_PORT__"',
			String(kodi.wsPort),
		);
	const credentialFile = path.join(userFolder, 'credentials.json');
	await writeFile(
		credentialFile,
		JSON.stringify([
			{
				id: 'kodiE2eCredential',
				name: 'Kodi simulator',
				type: 'kodiApi',
				data: {
					host: kodi.host,
					port: kodi.httpPort,
					ssl: false,
					username: USER,
					password: PASSWORD,
					enableDiscovery: true,
					discoveryTimeout: 5000,
				},
			},
		]),
	);
	await n8n('import:credentials', `--input=${credentialFile}`);
	for (const name of ['workflow-actions.json', 'workflow-trigger.json']) {
		const file = path.join(userFolder, name);
		await writeFile(file, await fill(name));
		await n8n('import:workflow', `--input=${file}`);
	}

	step('Run the action workflow');
	const { stdout } = await n8n('execute', '--id=kodiE2eActions', '--rawOutput');
	const jsonStart = stdout.indexOf('{');
	assert.ok(jsonStart >= 0, `no execution data in the output:\n${stdout}`);
	const execution = JSON.parse(stdout.slice(jsonStart));
	const runData = execution.data.resultData.runData;
	const failed = execution.data.resultData.error;
	assert.equal(failed, undefined, `the workflow failed: ${JSON.stringify(failed)}`);
	const output = (name) => {
		assert.ok(runData[name], `node "${name}" did not run; ran: ${Object.keys(runData).join(', ')}`);
		assert.equal(
			runData[name][0].error,
			undefined,
			`node "${name}" failed: ${JSON.stringify(runData[name][0].error)}`,
		);
		return runData[name][0].data.main[0].map((item) => item.json);
	};

	assert.deepEqual(output('Set volume'), [{ result: 42 }]);
	assert.deepEqual(calls('Application.SetVolume')[0].params, { volume: 42 });

	assert.deepEqual(
		output('Get movies').map((movie) => [movie.movieid, movie.title, movie.year]),
		[
			[1, 'Big Buck Bunny', 2008],
			[2, 'Sintel', 2010],
			[3, 'Tears of Steel', 2012],
		],
	);
	assert.deepEqual(calls('VideoLibrary.GetMovies')[0].params, { properties: ['title', 'year'] });

	// one call per movie, parameters from an expression
	assert.deepEqual(output('Notify'), [{ result: 'OK' }, { result: 'OK' }, { result: 'OK' }]);
	assert.deepEqual(
		calls('GUI.ShowNotification')
			.map((call) => call.params)
			.filter((params) => params.title === 'n8n'),
		['Big Buck Bunny', 'Sintel', 'Tears of Steel'].map((title) => ({
			title: 'n8n',
			message: title,
			displaytime: 2000,
		})),
	);

	assert.deepEqual(output('Raw batch'), [
		{ jsonrpc: '2.0', id: 'n8n-0', result: 'pong' },
		{ jsonrpc: '2.0', id: 'props', result: { volume: 42 } },
	]);

	const discovered = output('Discover')[0];
	assert.equal(discovered.discovered, true);
	assert.equal(discovered.totalMethods, Object.keys(METHODS).length);

	// a Kodi error stops the node; "continue on fail" turns it into an item
	const [wrong] = output('Wrong parameters');
	assert.match(wrong.error, /Invalid params: Missing parameter, parameter "message"/);
	// node version 5: the friendly operations
	assert.deepEqual(output('Friendly volume'), [{ volume: 25, muted: false }]);
	assert.deepEqual(output('Friendly unwatched movies'), [
		{ movieid: 2, label: 'Sintel', title: 'Sintel', year: 2010 },
	]);
	assert.deepEqual(output('Friendly play'), [{ success: true, started: 'movie', movieid: 3 }]);
	const [status] = output('Friendly status');
	assert.equal(status.playing, true);
	assert.equal(status.title, 'Tears of Steel');
	assert.deepEqual(output('Friendly notification'), [
		{ success: true, title: 'Now playing', message: 'Tears of Steel' },
	]);
	console.log('action workflow: all node outputs as expected');

	step('Activate the trigger workflow and start n8n');
	await n8n('publish:workflow', '--id=kodiE2eTrigger').catch(
		async () => await n8n('update:workflow', '--id=kodiE2eTrigger', '--active=true'),
	);
	const log = [];
	n8nProcess = spawn(n8nBin, ['start'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
	n8nProcess.stdout.on('data', (chunk) => log.push(chunk.toString()));
	n8nProcess.stderr.on('data', (chunk) => log.push(chunk.toString()));
	const exited = new Promise((resolve) => n8nProcess.once('exit', (code) => resolve(code)));
	const wsClients = async () => {
		const state = await (await fetch(`http://${kodi.host}:${kodi.httpPort}/_sim/state`)).json();
		return state.wsClients;
	};
	try {
		await Promise.race([
			waitFor(
				async () => (await wsClients()) === 1,
				'the trigger to connect to the simulator',
				180000,
			),
			exited.then((code) => Promise.reject(new Error(`n8n exited with code ${code}`))),
		]);
		console.log('trigger connected');

		const before = calls('GUI.ShowNotification').length;
		simulator.notify('Player.OnStop', { end: true }); // not selected in the workflow: must be ignored
		simulator.notify('Player.OnPlay', {
			item: { type: 'movie', id: 2 },
			player: { playerid: 1, speed: 1 },
		});
		await waitFor(
			() => calls('GUI.ShowNotification').length > before,
			'the workflow to react to Player.OnPlay',
		);
		await new Promise((resolve) => setTimeout(resolve, 1500));
		assert.deepEqual(
			calls('GUI.ShowNotification')
				.slice(before)
				.map((call) => call.params),
			[{ title: 'Player.OnPlay', message: 'movie 2 from xbmc' }],
		);
		console.log('trigger workflow reacted to Player.OnPlay and ignored Player.OnStop');

		// Kodi restarts: the trigger has to come back by itself
		simulator.dropWebSockets();
		await waitFor(async () => (await wsClients()) === 1, 'the trigger to reconnect');
		const afterRestart = calls('GUI.ShowNotification').length;
		simulator.notify('Player.OnPlay', { item: { type: 'episode', id: 7 } });
		await waitFor(
			() => calls('GUI.ShowNotification').length > afterRestart,
			'a reaction after reconnecting',
		);
		assert.deepEqual(calls('GUI.ShowNotification').at(-1).params, {
			title: 'Player.OnPlay',
			message: 'episode 7 from xbmc',
		});
		console.log('trigger reconnected after the connection was dropped');
	} catch (error) {
		console.error(log.join('').split('\n').slice(-60).join('\n'));
		throw error;
	}
}

try {
	await main();
	console.log('\nE2E OK');
} catch (error) {
	console.error(`\nE2E FAILED: ${error.stack ?? error}`);
	process.exitCode = 1;
} finally {
	if (n8nProcess && n8nProcess.exitCode === null) {
		n8nProcess.kill('SIGTERM');
		await new Promise((resolve) => {
			const timer = setTimeout(() => {
				n8nProcess.kill('SIGKILL');
				resolve();
			}, 15000);
			n8nProcess.once('exit', () => {
				clearTimeout(timer);
				resolve();
			});
		});
	}
	await simulator.stop().catch(() => {});
}
