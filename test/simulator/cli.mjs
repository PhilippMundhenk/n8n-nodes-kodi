#!/usr/bin/env node
// Runs the Kodi simulator on fixed ports:  npm run sim -- [--http 8080] [--ws 9090] [--user kodi --password secret]
import { createKodiSimulator } from './kodi-sim.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => {
	const index = args.indexOf(`--${name}`);
	return index >= 0 ? args[index + 1] : fallback;
};

const simulator = createKodiSimulator({
	username: option('user'),
	password: option('password'),
	staleKeepAlive: args.includes('--stale-keepalive'),
	without: option('without', '').split(',').filter(Boolean),
});
const info = await simulator.start({
	httpPort: Number(option('http', 8080)),
	wsPort: Number(option('ws', 9090)),
	host: option('host', '127.0.0.1'),
});
console.log(
	`Kodi simulator: JSON-RPC at ${info.url}, notifications at ws://${info.host}:${info.wsPort}/jsonrpc`,
);
for (const signal of ['SIGINT', 'SIGTERM'])
	process.on(signal, () => simulator.stop().then(() => process.exit(0)));
