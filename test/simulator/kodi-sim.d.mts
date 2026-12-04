export interface SimulatorOptions {
	username?: string;
	password?: string;
	staleKeepAlive?: boolean;
	noIntrospect?: boolean;
	without?: string[];
	withoutParams?: Record<string, string[]>;
}
export interface SimulatorItem {
	type: string;
	id: number | null;
	title: string;
	[key: string]: unknown;
}
export interface SimulatorState {
	volume: number;
	muted: boolean;
	playing: boolean;
	item: SimulatorItem | null;
	speed: number;
	timeSeconds: number;
	repeat: string;
	shuffled: boolean;
	subtitles: boolean;
	window: string;
	fullscreen: boolean;
	playlists: Record<number, SimulatorItem[]>;
	actions: string[];
	calls: Array<{ method: string; params?: unknown; transport: 'http' | 'ws' }>;
	connections: number;
}
export interface KodiSimulator {
	state: SimulatorState;
	library: {
		movies: Array<Record<string, unknown>>;
		episodes: Array<Record<string, unknown>>;
		addons: Array<Record<string, unknown>>;
	};
	notify(method: string, data?: unknown, sender?: string): void;
	play(item: Record<string, unknown>): void;
	dropWebSockets(): void;
	start(options?: { httpPort?: number; wsPort?: number; host?: string }): Promise<{
		httpPort: number;
		wsPort: number;
		host: string;
		url: string;
	}>;
	stop(): Promise<void>;
}
export const METHODS: Record<string, { description: string; params: Array<{ name: string }> }>;
export function createKodiSimulator(options?: SimulatorOptions): KodiSimulator;
