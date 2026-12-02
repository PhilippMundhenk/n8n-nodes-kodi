export interface SimulatorOptions {
	username?: string;
	password?: string;
	staleKeepAlive?: boolean;
	noIntrospect?: boolean;
}
export interface SimulatorState {
	volume: number;
	muted: boolean;
	playing: boolean;
	calls: Array<{ method: string; params?: unknown; transport: 'http' | 'ws' }>;
	connections: number;
}
export interface KodiSimulator {
	state: SimulatorState;
	notify(method: string, data?: unknown, sender?: string): void;
	dropWebSockets(): void;
	start(options?: { httpPort?: number; wsPort?: number; host?: string }): Promise<{
		httpPort: number;
		wsPort: number;
		host: string;
		url: string;
	}>;
	stop(): Promise<void>;
}
export function createKodiSimulator(options?: SimulatorOptions): KodiSimulator;
