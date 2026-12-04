import type { IDataObject, INodeListSearchResult, INodePropertyOptions } from 'n8n-workflow';
import type { KodiService } from '../KodiService';
import { DEFAULT_FIELDS, FIELDS_METHOD } from './descriptions';

/**
 * The lists the editor shows: library items to pick, fields, genres, screens and actions.
 * All of them are read from the connected Kodi, so they match its version and library.
 */

const PAGE = 100;

interface SearchConfig {
	method: string;
	key: string;
	idKey: string;
	properties: string[];
	filterField: string;
	sort: string;
	name: (item: IDataObject) => string;
}

const join = (value: unknown) => (Array.isArray(value) ? value.join(', ') : String(value ?? ''));

const withYear = (item: IDataObject) =>
	Number(item.year) > 0 ? `${item.label} (${item.year})` : String(item.label);

export const SEARCHES: Record<string, SearchConfig> = {
	searchMovies: {
		method: 'VideoLibrary.GetMovies',
		key: 'movies',
		idKey: 'movieid',
		properties: ['year'],
		filterField: 'title',
		sort: 'title',
		name: withYear,
	},
	searchTvShows: {
		method: 'VideoLibrary.GetTVShows',
		key: 'tvshows',
		idKey: 'tvshowid',
		properties: ['year'],
		filterField: 'title',
		sort: 'title',
		name: withYear,
	},
	searchEpisodes: {
		method: 'VideoLibrary.GetEpisodes',
		key: 'episodes',
		idKey: 'episodeid',
		properties: ['showtitle'],
		filterField: 'title',
		sort: 'tvshowtitle',
		name: (item) => (item.showtitle ? `${item.showtitle} – ${item.label}` : String(item.label)),
	},
	searchAlbums: {
		method: 'AudioLibrary.GetAlbums',
		key: 'albums',
		idKey: 'albumid',
		properties: ['artist', 'year'],
		filterField: 'album',
		sort: 'album',
		name: (item) =>
			join(item.artist) ? `${withYear(item)} – ${join(item.artist)}` : withYear(item),
	},
	searchArtists: {
		method: 'AudioLibrary.GetArtists',
		key: 'artists',
		idKey: 'artistid',
		properties: [],
		filterField: 'artist',
		sort: 'artist',
		name: (item) => String(item.label),
	},
	searchSongs: {
		method: 'AudioLibrary.GetSongs',
		key: 'songs',
		idKey: 'songid',
		properties: ['artist'],
		filterField: 'title',
		sort: 'title',
		name: (item) =>
			join(item.artist) ? `${item.label} – ${join(item.artist)}` : String(item.label),
	},
};

export async function searchLibrary(
	kodi: KodiService,
	config: SearchConfig,
	filter?: string,
	paginationToken?: string,
): Promise<INodeListSearchResult> {
	const start = Number(paginationToken) || 0;
	const params: IDataObject = {
		properties: config.properties,
		limits: { start, end: start + PAGE },
		sort: { method: config.sort, order: 'ascending', ignorearticle: true },
	};
	if (filter && filter.trim() !== '') {
		params.filter = { field: config.filterField, operator: 'contains', value: filter.trim() };
	}
	const result = ((await kodi.executeMethod(config.method, params)) ?? {}) as IDataObject;
	const items = (result[config.key] as IDataObject[] | undefined) ?? [];
	const total = Number((result.limits as IDataObject | undefined)?.total ?? 0);
	return {
		results: items.map((item) => ({ name: config.name(item), value: String(item[config.idKey]) })),
		paginationToken: start + items.length < total ? String(start + items.length) : undefined,
	};
}

export async function searchAddons(
	kodi: KodiService,
	filter?: string,
): Promise<INodeListSearchResult> {
	const result = ((await kodi.executeMethod('Addons.GetAddons', {
		properties: ['name'],
		enabled: 'all',
	})) ?? {}) as IDataObject;
	const needle = (filter ?? '').trim().toLowerCase();
	const addons = ((result.addons as IDataObject[] | undefined) ?? [])
		.map((addon) => ({
			name: `${addon.name ?? addon.addonid} (${addon.addonid})`,
			value: String(addon.addonid),
		}))
		.filter((addon) => needle === '' || addon.name.toLowerCase().includes(needle))
		.sort((a, b) => a.name.localeCompare(b.name));
	return { results: addons };
}

/** The fields Kodi offers for a resource, from its own description of the list method. */
export async function fieldOptions(
	kodi: KodiService,
	resource: string,
): Promise<INodePropertyOptions[]> {
	let names: string[] = [];
	const method = FIELDS_METHOD[resource];
	if (method) {
		const params = await kodi.getParamFields(method);
		names = params.find((field) => field.name === 'properties')?.enums ?? [];
	}
	if (names.length === 0) names = DEFAULT_FIELDS[resource] ?? [];
	const defaults = new Set(DEFAULT_FIELDS[resource] ?? []);
	return [...names]
		.sort((a, b) => a.localeCompare(b))
		.map((name) => ({
			name,
			value: name,
			description: defaults.has(name) ? 'Returned by default' : undefined,
		}));
}

export async function genreOptions(
	kodi: KodiService,
	method: string,
	params: IDataObject,
): Promise<INodePropertyOptions[]> {
	const result = ((await kodi.executeMethod(method, params)) ?? {}) as IDataObject;
	return ((result.genres as IDataObject[] | undefined) ?? [])
		.map((genre) => String(genre.label))
		.sort((a, b) => a.localeCompare(b))
		.map((label) => ({ name: label, value: label }));
}

const WINDOW_NAMES: Record<string, string> = {
	home: 'Home',
	videos: 'Videos',
	music: 'Music',
	pictures: 'Pictures',
	programs: 'Programs',
	games: 'Games',
	settings: 'Settings',
	weather: 'Weather',
	favouritesbrowser: 'Favourites',
	addonbrowser: 'Add-on Browser',
	filemanager: 'File Manager',
	systeminfo: 'System Information',
	eventlog: 'Event Log',
	profiles: 'Profiles',
	shutdownmenu: 'Power Menu',
	tvchannels: 'TV Channels',
	tvguide: 'TV Guide',
	tvrecordings: 'TV Recordings',
	radiochannels: 'Radio Channels',
	videoplaylist: 'Video Playlist',
	musicplaylist: 'Music Playlist',
	fullscreenvideo: 'Fullscreen Video',
	visualisation: 'Music Visualisation',
	slideshow: 'Slideshow',
	screensaver: 'Screensaver',
};

/** Screens: the common ones with friendly names first, then every other screen Kodi knows. */
export async function windowOptions(kodi: KodiService): Promise<INodePropertyOptions[]> {
	const introspection = await kodi.introspect();
	const known = (introspection.types?.['GUI.Window']?.enums as string[] | undefined) ?? [];
	const all = known.length > 0 ? known : Object.keys(WINDOW_NAMES);
	const common = all
		.filter((id) => WINDOW_NAMES[id])
		.map((id) => ({ name: WINDOW_NAMES[id], value: id }))
		.sort((a, b) => a.name.localeCompare(b.name));
	const others = all
		.filter((id) => !WINDOW_NAMES[id])
		.sort((a, b) => a.localeCompare(b))
		.map((id) => ({ name: `Other: ${id}`, value: id }));
	return [...common, ...others];
}

const FALLBACK_ACTIONS = [
	'back',
	'contextmenu',
	'down',
	'fastforward',
	'fullscreen',
	'info',
	'left',
	'mute',
	'osd',
	'pause',
	'play',
	'playpause',
	'right',
	'rewind',
	'select',
	'skipnext',
	'skipprevious',
	'stop',
	'up',
	'volumedown',
	'volumeup',
];

export async function actionOptions(kodi: KodiService): Promise<INodePropertyOptions[]> {
	const introspection = await kodi.introspect();
	const known = (introspection.types?.['Input.Action']?.enums as string[] | undefined) ?? [];
	return [...(known.length > 0 ? known : FALLBACK_ACTIONS)]
		.sort((a, b) => a.localeCompare(b))
		.map((action) => ({ name: action, value: action }));
}
