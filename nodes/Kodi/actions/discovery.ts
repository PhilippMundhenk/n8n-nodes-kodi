import type { INodePropertyOptions } from 'n8n-workflow';
import type { KodiIntrospection } from '../schema';

/**
 * Which operations the connected Kodi can do.
 *
 * The built-in operations ("basic set") use only methods that exist unchanged in Kodi 18 to 21. Each
 * declares the methods it needs, so the editor can hide what a given Kodi lacks. All other methods of
 * the connected Kodi are offered under the resource they belong to ("discovered"), with parameter
 * fields read from Kodi, so new Kodi versions bring their new methods without an update of this node.
 */

/** The Kodi methods each built-in operation calls. */
export const OPERATION_METHODS: Record<string, string[]> = {
	'player.getStatus': ['Player.GetActivePlayers', 'Player.GetItem', 'Player.GetProperties'],
	'player.pause': ['Player.GetActivePlayers', 'Player.PlayPause'],
	'player.resume': ['Player.GetActivePlayers', 'Player.PlayPause'],
	'player.togglePause': ['Player.GetActivePlayers', 'Player.PlayPause'],
	'player.stop': ['Player.GetActivePlayers', 'Player.Stop'],
	'player.next': ['Player.GetActivePlayers', 'Player.GoTo'],
	'player.previous': ['Player.GetActivePlayers', 'Player.GoTo'],
	'player.seek': ['Player.GetActivePlayers', 'Player.Seek'],
	'player.play': ['Player.Open'],
	'player.setRepeat': ['Player.GetActivePlayers', 'Player.SetRepeat'],
	'player.setShuffle': ['Player.GetActivePlayers', 'Player.SetShuffle'],
	'player.setSubtitles': ['Player.GetActivePlayers', 'Player.SetSubtitle'],
	'volume.get': ['Application.GetProperties'],
	'volume.set': ['Application.SetVolume', 'Application.GetProperties'],
	'volume.increase': ['Application.SetVolume', 'Application.GetProperties'],
	'volume.decrease': ['Application.SetVolume', 'Application.GetProperties'],
	'volume.mute': ['Application.SetMute', 'Application.GetProperties'],
	'volume.unmute': ['Application.SetMute', 'Application.GetProperties'],
	'volume.toggleMute': ['Application.SetMute', 'Application.GetProperties'],
	'notification.show': ['GUI.ShowNotification'],
	'movie.getAll': ['VideoLibrary.GetMovies'],
	'movie.get': ['VideoLibrary.GetMovieDetails'],
	'movie.getRecent': ['VideoLibrary.GetRecentlyAddedMovies'],
	'movie.markWatched': ['VideoLibrary.SetMovieDetails', 'VideoLibrary.GetMovieDetails'],
	'movie.markUnwatched': ['VideoLibrary.SetMovieDetails', 'VideoLibrary.GetMovieDetails'],
	'tvShow.getAll': ['VideoLibrary.GetTVShows'],
	'tvShow.get': ['VideoLibrary.GetTVShowDetails'],
	'episode.getAll': ['VideoLibrary.GetEpisodes'],
	'episode.get': ['VideoLibrary.GetEpisodeDetails'],
	'episode.getRecent': ['VideoLibrary.GetRecentlyAddedEpisodes'],
	'episode.markWatched': ['VideoLibrary.SetEpisodeDetails', 'VideoLibrary.GetEpisodeDetails'],
	'episode.markUnwatched': ['VideoLibrary.SetEpisodeDetails', 'VideoLibrary.GetEpisodeDetails'],
	'album.getAll': ['AudioLibrary.GetAlbums'],
	'album.get': ['AudioLibrary.GetAlbumDetails'],
	'album.getRecent': ['AudioLibrary.GetRecentlyAddedAlbums'],
	'artist.getAll': ['AudioLibrary.GetArtists'],
	'artist.get': ['AudioLibrary.GetArtistDetails'],
	'song.getAll': ['AudioLibrary.GetSongs'],
	'song.get': ['AudioLibrary.GetSongDetails'],
	'song.getRecent': ['AudioLibrary.GetRecentlyAddedSongs'],
	'library.scan': ['VideoLibrary.Scan', 'AudioLibrary.Scan'],
	'library.clean': ['VideoLibrary.Clean', 'AudioLibrary.Clean'],
	'remote.press': ['Input.Select'],
	'remote.sendText': ['Input.SendText'],
	'remote.openWindow': ['GUI.ActivateWindow'],
	'remote.toggleFullscreen': ['GUI.SetFullscreen'],
	'remote.executeAction': ['Input.ExecuteAction'],
	'system.getInfo': [
		'Application.GetProperties',
		'System.GetProperties',
		'XBMC.GetInfoLabels',
		'JSONRPC.Version',
	],
	'system.shutdown': ['System.Shutdown'],
	'system.reboot': ['System.Reboot'],
	'system.suspend': ['System.Suspend'],
	'system.hibernate': ['System.Hibernate'],
	'system.quit': ['Application.Quit'],
	'addon.getAll': ['Addons.GetAddons'],
	'addon.run': ['Addons.ExecuteAddon'],
	'addon.enable': ['Addons.SetAddonEnabled'],
	'addon.disable': ['Addons.SetAddonEnabled'],
	'file.getSources': ['Files.GetSources'],
	'file.list': ['Files.GetDirectory'],
	'playlist.getItems': ['Playlist.GetItems'],
	'playlist.add': ['Playlist.Add', 'Playlist.GetProperties'],
	'playlist.clear': ['Playlist.Clear', 'Playlist.GetProperties'],
};

/** Methods a built-in operation can call besides the ones it needs (Press Button presses any of these). */
const ALSO_USED: Record<string, string[]> = {
	remote: [
		'Input.Back',
		'Input.ContextMenu',
		'Input.Down',
		'Input.Home',
		'Input.Info',
		'Input.Left',
		'Input.Right',
		'Input.Select',
		'Input.ShowOSD',
		'Input.Up',
	],
};

/** Where a discovered method belongs. Methods that fit no resource stay under Advanced. */
const AREAS: Record<string, (method: string) => boolean> = {
	player: (m) => m.startsWith('Player.'),
	volume: (m) => /^Application\.(Get|Set)(Volume|Mute)/.test(m),
	notification: (m) => m === 'GUI.ShowNotification' || m === 'JSONRPC.NotifyAll',
	movie: (m) => /^VideoLibrary\..*Movie/.test(m),
	tvShow: (m) => /^VideoLibrary\..*(TVShow|Season)/.test(m),
	episode: (m) => /^VideoLibrary\..*Episode/.test(m),
	album: (m) => /^AudioLibrary\..*Album/.test(m),
	artist: (m) => /^AudioLibrary\..*Artist/.test(m),
	song: (m) => /^AudioLibrary\..*Song/.test(m),
	playlist: (m) => m.startsWith('Playlist.'),
	library: (m) =>
		/^(Video|Audio)Library\.(Scan|Clean|Export|Get(Genres|Tags|Roles|Sources|Properties|AvailableArt|AvailableArtTypes))$/.test(
			m,
		),
	remote: (m) => m.startsWith('Input.') || (m.startsWith('GUI.') && m !== 'GUI.ShowNotification'),
	system: (m) =>
		m.startsWith('System.') ||
		m.startsWith('XBMC.') ||
		/^Application\.(Quit|GetProperties)$/.test(m),
	addon: (m) => m.startsWith('Addons.'),
	file: (m) => m.startsWith('Files.'),
};

export const METHOD_PREFIX = 'method:';

/** "VideoLibrary.RefreshMovie" → "Refresh Movie"; "Player.GetActivePlayers" → "Get Active Players". */
export function humanise(method: string): string {
	const action = method.split('.').slice(1).join('.');
	return action
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
		.replace(/\bTV Show/g, 'TV Show')
		.trim();
}

/** Methods the built-in operations of a resource already use; they are not offered again. */
function coveredMethods(resource: string): Set<string> {
	return new Set([
		...Object.entries(OPERATION_METHODS)
			.filter(([key]) => key.startsWith(`${resource}.`))
			.flatMap(([, methods]) => methods),
		...(ALSO_USED[resource] ?? []),
	]);
}

const NAMESPACES: Record<string, string> = {
	VideoLibrary: 'Video Library',
	AudioLibrary: 'Music Library',
	GUI: 'Screen',
	Input: 'Remote',
	Application: 'Kodi',
	XBMC: 'Kodi',
	JSONRPC: 'JSON-RPC',
};

/** Readable names for discovered methods; where two would read the same, the area is added. */
export function discoveredNames(methods: string[]): Map<string, string> {
	const names = new Map(methods.map((method) => [method, humanise(method)]));
	const counts = new Map<string, number>();
	for (const name of names.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
	for (const [method, name] of names) {
		if ((counts.get(name) ?? 0) > 1) {
			const namespace = method.split('.')[0];
			names.set(method, `${name} (${NAMESPACES[namespace] ?? namespace})`);
		}
	}
	return names;
}

export interface Availability {
	available: boolean;
	missing: string[];
}

export function operationAvailability(
	resource: string,
	operation: string,
	methods: Set<string>,
): Availability {
	const needed = OPERATION_METHODS[`${resource}.${operation}`] ?? [];
	const missing = needed.filter((method) => !methods.has(method));
	return { available: missing.length === 0, missing };
}

/**
 * The Operation dropdown of a resource: the built-in operations this Kodi can do, then every other
 * method of the resource's area. Without discovery (Kodi not reachable or discovery off) all built-in
 * operations are offered, so that a workflow can still be built.
 */
export function operationOptions(
	resource: string,
	builtIn: INodePropertyOptions[],
	introspection: KodiIntrospection,
	discovered: boolean,
): INodePropertyOptions[] {
	if (!discovered) return builtIn;
	const methods = new Set(Object.keys(introspection.methods));
	const offered = builtIn.filter(
		(option) => operationAvailability(resource, String(option.value), methods).available,
	);
	const area = AREAS[resource];
	if (!area) return offered;
	const covered = coveredMethods(resource);
	const found = [...methods]
		.filter((method) => area(method) && !covered.has(method))
		.sort((a, b) => a.localeCompare(b));
	const names = discoveredNames(found);
	const extras = found
		.sort((a, b) => (names.get(a) as string).localeCompare(names.get(b) as string))
		.map((method) => ({
			name: `${names.get(method)} (Kodi Method)`,
			value: `${METHOD_PREFIX}${method}`,
			description: introspection.methods[method].description ?? method,
		}));
	return [...offered, ...extras];
}

export interface OperationReport {
	resource: string;
	operation: string;
	name: string;
	available: boolean;
	missingMethods: string[];
}

/** For "Advanced → Discover Methods": what works with this Kodi and what does not, and why. */
export function availabilityReport(
	builtIn: Record<string, INodePropertyOptions[]>,
	introspection: KodiIntrospection,
): { operations: OperationReport[]; discoveredOperations: Record<string, string[]> } {
	const methods = new Set(Object.keys(introspection.methods));
	const operations: OperationReport[] = [];
	const discoveredOperations: Record<string, string[]> = {};
	for (const [resource, options] of Object.entries(builtIn)) {
		for (const option of options) {
			const { available, missing } = operationAvailability(resource, String(option.value), methods);
			operations.push({
				resource,
				operation: String(option.value),
				name: option.name,
				available,
				missingMethods: missing,
			});
		}
		const area = AREAS[resource];
		if (area) {
			const covered = coveredMethods(resource);
			discoveredOperations[resource] = [...methods]
				.filter((method) => area(method) && !covered.has(method))
				.sort();
		}
	}
	return { operations, discoveredOperations };
}
