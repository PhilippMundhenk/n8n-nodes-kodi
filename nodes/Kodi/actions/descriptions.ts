import type { INodeProperties, INodePropertyOptions } from 'n8n-workflow';

/**
 * Node version 5: Resource → Operation for the everyday tasks, with "Advanced" keeping the raw
 * access of version 4. Everything here is plain data; ./operations.ts does the work.
 */

const V5 = [5];

/** The built-in operations of each resource, before discovery filters them. */
export const BUILT_IN_OPERATIONS: Record<string, INodePropertyOptions[]> = {};

interface Op {
	name: string;
	value: string;
	description: string;
	action: string;
}

const op = (name: string, value: string, description: string, action = description): Op => ({
	name,
	value,
	description,
	action,
});

const byName = <T extends { name: string }>(list: T[]): T[] =>
	[...list].sort((a, b) => a.name.localeCompare(b.name));

/**
 * The operations of a resource. The static list feeds n8n's node picker and AI agents; in the editor
 * the dropdown is loaded from the connected Kodi (getOperations), which filters it and adds the
 * methods Kodi offers beyond it.
 */
function operations(resource: string, list: Op[], defaultValue: string): INodeProperties {
	const options = byName(list) as INodePropertyOptions[];
	BUILT_IN_OPERATIONS[resource] = options;
	return {
		displayName: 'Operation Name or ID',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		description:
			'What to do. The list shows what your Kodi offers. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
		displayOptions: { show: { '@version': V5, resource: [resource] } },
		typeOptions: { loadOptionsMethod: 'getOperations', loadOptionsDependsOn: ['resource'] },
		options,
		default: defaultValue,
	};
}

/**
 * Shows a property only for the given resource and operations. No operations means all built-in
 * operations of the resource (not the discovered methods, which bring their own fields).
 */
function on(resource: string, ops: string[], property: INodeProperties): INodeProperties {
	const shown =
		ops.length > 0 ? ops : (BUILT_IN_OPERATIONS[resource] ?? []).map((o) => String(o.value));
	return {
		...property,
		displayOptions: { show: { '@version': V5, resource: [resource], operation: shown } },
	};
}

const regexId = {
	type: 'regex' as const,
	properties: { regex: '^[0-9]+$', errorMessage: 'A Kodi ID is a whole number, for example 42' },
};

/** "Pick from a list" or "enter the ID": the friendliest way to point at a library item. */
export function itemLocator(
	displayName: string,
	name: string,
	searchListMethod: string,
	required = true,
	description?: string,
): INodeProperties {
	return {
		displayName,
		name,
		type: 'resourceLocator',
		default: { mode: 'list', value: '' },
		required,
		description,
		modes: [
			{
				displayName: 'From List',
				name: 'list',
				type: 'list',
				placeholder: `Select a ${displayName.toLowerCase()}…`,
				typeOptions: { searchListMethod, searchable: true },
			},
			{
				displayName: 'By ID',
				name: 'id',
				type: 'string',
				placeholder: 'e.g. 42',
				validation: [regexId],
			},
		],
	};
}

const returnAll = (resource: string, ops: string[]): INodeProperties[] => [
	on(resource, ops, {
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		description: 'Whether to return all results or only up to a given limit',
	}),
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1 },
		default: 50,
		description: 'Max number of results to return',
		displayOptions: {
			show: { '@version': V5, resource: [resource], operation: ops, returnAll: [false] },
		},
	},
];

const watchedFilter: INodeProperties = {
	displayName: 'Watched Status',
	name: 'watched',
	type: 'options',
	options: [
		{ name: 'Any', value: 'any' },
		{ name: 'In Progress', value: 'inProgress', description: 'Started but not finished' },
		{ name: 'Unwatched', value: 'unwatched' },
		{ name: 'Watched', value: 'watched' },
	],
	default: 'any',
};

const playedFilter: INodeProperties = {
	displayName: 'Played Status',
	name: 'watched',
	type: 'options',
	options: [
		{ name: 'Any', value: 'any' },
		{ name: 'Never Played', value: 'unwatched' },
		{ name: 'Played', value: 'watched' },
	],
	default: 'any',
};

const customFilter: INodeProperties = {
	displayName: 'Custom Filter (JSON)',
	name: 'customFilter',
	type: 'json',
	default: '',
	placeholder: '{ "field": "rating", "operator": "greaterthan", "value": "7" }',
	description:
		'For experts: a Kodi filter rule, combined with the filters above. See <a href="https://kodi.wiki/view/JSON-RPC_API/v13#List.Filter.Movies">List.Filter</a>.',
};

function sortByOption(fields: Array<[string, string]>): INodeProperties {
	const property: INodeProperties = {
		displayName: 'Sort By',
		name: 'sortBy',
		type: 'options',
		options: byName(fields.map(([name, value]) => ({ name, value }))),
		default: '',
	};
	// the first field of each list is its natural order
	property.default = fields[0][1];
	return property;
}

const sortOptions = (fields: Array<[string, string]>): INodeProperties[] => [
	sortByOption(fields),
	{
		displayName: 'Sort Order',
		name: 'sortOrder',
		type: 'options',
		options: [
			{ name: 'Ascending', value: 'ascending' },
			{ name: 'Descending', value: 'descending' },
		],
		default: 'ascending',
	},
];

const fieldsOption = (what: string): INodeProperties => ({
	displayName: 'Fields Names or IDs',
	name: 'fields',
	type: 'multiOptions',
	typeOptions: { loadOptionsMethod: 'getFields', loadOptionsDependsOn: ['resource'] },
	default: [],
	description: `Which details of each ${what} to return. Leave empty for a useful default set. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.`,
});

const timeoutOption: INodeProperties = {
	displayName: 'Timeout (Ms)',
	name: 'timeout',
	type: 'number',
	typeOptions: { minValue: 1 },
	default: 30000,
	description: 'How long to wait for Kodi to answer, in milliseconds',
};

function optionsCollection(
	resource: string,
	ops: string[],
	extra: INodeProperties[] = [],
): INodeProperties {
	return on(resource, ops, {
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add option',
		default: {},
		options: byName([...extra, timeoutOption]),
	});
}

const mediaOptions = (withAll: boolean): INodePropertyOptions[] =>
	byName([
		{ name: 'Video', value: 'video' },
		{ name: 'Music', value: 'music' },
		{ name: 'Pictures', value: 'pictures' },
		...(withAll
			? [
					{ name: 'Files', value: 'files' },
					{ name: 'Programs', value: 'programs' },
				]
			: []),
	]);

/** What to play or add to a playlist. */
function itemToPlay(resource: string, ops: string[], withPlaylist: boolean): INodeProperties[] {
	const types: INodePropertyOptions[] = [
		{ name: 'Album', value: 'album' },
		{ name: 'Episode', value: 'episode' },
		{ name: 'File, Folder or URL', value: 'file' },
		{ name: 'Movie', value: 'movie' },
		{ name: 'Song', value: 'song' },
	];
	if (withPlaylist) {
		types.push({ name: 'Playlist (Start Playing It)', value: 'playlist' });
		types.push({ name: 'Party Mode (Random Music)', value: 'partymode' });
	}
	const show = (values: string[]) => ({
		show: { '@version': V5, resource: [resource], operation: ops, itemType: values },
	});
	return [
		on(resource, ops, {
			displayName: 'What to Play',
			name: 'itemType',
			type: 'options',
			options: byName(types),
			default: 'movie',
		}),
		{ ...itemLocator('Movie', 'movieId', 'searchMovies'), displayOptions: show(['movie']) },
		{ ...itemLocator('Episode', 'episodeId', 'searchEpisodes'), displayOptions: show(['episode']) },
		{ ...itemLocator('Album', 'albumId', 'searchAlbums'), displayOptions: show(['album']) },
		{ ...itemLocator('Song', 'songId', 'searchSongs'), displayOptions: show(['song']) },
		{
			displayName: 'Path or URL',
			name: 'path',
			type: 'string',
			default: '',
			required: true,
			placeholder: 'smb://nas/media/film.mkv or https://example.com/stream.m3u8',
			description: 'A file or folder Kodi can reach, or a stream URL',
			displayOptions: show(['file']),
		},
		{
			displayName: 'Playlist',
			name: 'playlist',
			type: 'options',
			options: [
				{ name: 'Music', value: 0 },
				{ name: 'Pictures', value: 2 },
				{ name: 'Video', value: 1 },
			],
			default: 1,
			displayOptions: show(['playlist']),
		},
		{
			displayName: 'Party Mode',
			name: 'partyMode',
			type: 'options',
			options: [
				{ name: 'Music', value: 'music' },
				{ name: 'Music Videos', value: 'video' },
			],
			default: 'music',
			displayOptions: show(['partymode']),
		},
	];
}

// ---------------------------------------------------------------------------------------------

export const resourceProperty: INodeProperties = {
	displayName: 'Resource',
	name: 'resource',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { '@version': V5 } },
	options: byName([
		{ name: 'Add-On', value: 'addon', description: 'List, run, enable or disable add-ons' },
		{
			name: 'Advanced',
			value: 'advanced',
			description: 'Any JSON-RPC method of Kodi, raw requests and method discovery',
		},
		{ name: 'Album', value: 'album', description: 'Albums in the music library' },
		{ name: 'Artist', value: 'artist', description: 'Artists in the music library' },
		{ name: 'Episode', value: 'episode', description: 'TV show episodes in the video library' },
		{ name: 'File', value: 'file', description: 'Media sources and folders' },
		{
			name: 'Library',
			value: 'library',
			description: 'Scan for new media or clean up the library',
		},
		{ name: 'Movie', value: 'movie', description: 'Movies in the video library' },
		{ name: 'Notification', value: 'notification', description: 'Show a message on the TV' },
		{
			name: 'Player',
			value: 'player',
			description: 'What is playing, play, pause, stop, skip, seek',
		},
		{ name: 'Playlist', value: 'playlist', description: 'The video and music playlists' },
		{
			name: 'Remote Control',
			value: 'remote',
			description: 'Press buttons, type text, open screens',
		},
		{ name: 'Song', value: 'song', description: 'Songs in the music library' },
		{ name: 'System', value: 'system', description: 'Version and power: shut down, reboot, sleep' },
		{ name: 'TV Show', value: 'tvShow', description: 'TV shows in the video library' },
		{ name: 'Volume', value: 'volume', description: 'Volume and mute' },
	]),
	default: 'player',
};

const player: INodeProperties[] = [
	operations(
		'player',
		[
			op('Get Status', 'getStatus', 'What is playing, position and state', 'Get the player status'),
			op('Pause', 'pause', 'Pause playback', 'Pause playback'),
			op('Resume', 'resume', 'Continue paused playback', 'Resume playback'),
			op('Toggle Pause', 'togglePause', 'Pause when playing, continue when paused', 'Toggle pause'),
			op('Stop', 'stop', 'Stop playback', 'Stop playback'),
			op('Next', 'next', 'Skip to the next item of the playlist', 'Skip to the next item'),
			op('Previous', 'previous', 'Go back to the previous item', 'Go to the previous item'),
			op('Seek', 'seek', 'Jump to a position', 'Seek'),
			op(
				'Play',
				'play',
				'Start playing a movie, episode, song, album, file or playlist',
				'Play an item',
			),
			op(
				'Set Repeat',
				'setRepeat',
				'Repeat nothing, the current item or the whole playlist',
				'Set repeat',
			),
			op('Set Shuffle', 'setShuffle', 'Switch shuffle on or off', 'Set shuffle'),
			op('Set Subtitles', 'setSubtitles', 'Show, hide or change subtitles', 'Set subtitles'),
		],
		'getStatus',
	),
	on('player', ['seek'], {
		displayName: 'Seek To',
		name: 'seekMode',
		type: 'options',
		options: [
			{ name: 'Jump (Like the Remote)', value: 'step', description: 'Kodi’s skip steps' },
			{ name: 'Percentage', value: 'percentage', description: 'A position from 0 to 100 %' },
			{
				name: 'Seconds Forward or Back',
				value: 'seconds',
				description: 'Relative, negative goes back',
			},
			{ name: 'Time', value: 'time', description: 'A position such as 1:23:45' },
		],
		default: 'step',
	}),
	{
		displayName: 'Jump',
		name: 'step',
		type: 'options',
		options: [
			{ name: 'Big Step Back', value: 'bigbackward' },
			{ name: 'Big Step Forward', value: 'bigforward' },
			{ name: 'Small Step Back', value: 'smallbackward' },
			{ name: 'Small Step Forward', value: 'smallforward' },
		],
		default: 'smallforward',
		displayOptions: {
			show: { '@version': V5, resource: ['player'], operation: ['seek'], seekMode: ['step'] },
		},
	},
	{
		displayName: 'Percentage',
		name: 'percentage',
		type: 'number',
		typeOptions: { minValue: 0, maxValue: 100, numberPrecision: 1 },
		default: 50,
		displayOptions: {
			show: { '@version': V5, resource: ['player'], operation: ['seek'], seekMode: ['percentage'] },
		},
	},
	{
		displayName: 'Seconds',
		name: 'seconds',
		type: 'number',
		default: 30,
		description: 'Positive to jump forward, negative to jump back',
		displayOptions: {
			show: { '@version': V5, resource: ['player'], operation: ['seek'], seekMode: ['seconds'] },
		},
	},
	{
		displayName: 'Time',
		name: 'time',
		type: 'string',
		default: '0:00:00',
		placeholder: '1:23:45',
		description: 'Hours:minutes:seconds or minutes:seconds',
		displayOptions: {
			show: { '@version': V5, resource: ['player'], operation: ['seek'], seekMode: ['time'] },
		},
	},
	on('player', ['setRepeat'], {
		displayName: 'Repeat',
		name: 'repeat',
		type: 'options',
		options: [
			{ name: 'All (Whole Playlist)', value: 'all' },
			{ name: 'Off', value: 'off' },
			{ name: 'One (Current Item)', value: 'one' },
		],
		default: 'off',
	}),
	on('player', ['setShuffle'], {
		displayName: 'Shuffle',
		name: 'shuffle',
		type: 'boolean',
		default: true,
		description: 'Whether to play the playlist in random order',
	}),
	on('player', ['setSubtitles'], {
		displayName: 'Subtitles',
		name: 'subtitles',
		type: 'options',
		options: [
			{ name: 'Next Language', value: 'next' },
			{ name: 'Off', value: 'off' },
			{ name: 'On', value: 'on' },
			{ name: 'Previous Language', value: 'previous' },
		],
		default: 'on',
	}),
	...itemToPlay('player', ['play'], true),
	optionsCollection(
		'player',
		['play'],
		[
			{
				displayName: 'Resume',
				name: 'resume',
				type: 'boolean',
				default: true,
				description: 'Whether to continue where it was last stopped',
			},
			{
				displayName: 'Shuffle',
				name: 'shuffle',
				type: 'boolean',
				default: false,
				description: 'Whether to play albums, folders and playlists in random order',
			},
		],
	),
	optionsCollection('player', [
		'getStatus',
		'pause',
		'resume',
		'togglePause',
		'stop',
		'next',
		'previous',
		'seek',
		'setRepeat',
		'setShuffle',
		'setSubtitles',
	]),
];

const volume: INodeProperties[] = [
	operations(
		'volume',
		[
			op('Get', 'get', 'Current volume and mute state', 'Get the volume'),
			op('Set', 'set', 'Set the volume to a value from 0 to 100', 'Set the volume'),
			op('Increase', 'increase', 'Make it louder by some steps', 'Increase the volume'),
			op('Decrease', 'decrease', 'Make it quieter by some steps', 'Decrease the volume'),
			op('Mute', 'mute', 'Switch the sound off', 'Mute'),
			op('Unmute', 'unmute', 'Switch the sound back on', 'Unmute'),
			op('Toggle Mute', 'toggleMute', 'Mute when on, unmute when muted', 'Toggle mute'),
		],
		'get',
	),
	on('volume', ['set'], {
		displayName: 'Volume',
		name: 'volume',
		type: 'number',
		typeOptions: { minValue: 0, maxValue: 100 },
		default: 50,
		description: 'From 0 (silent) to 100 (loudest)',
	}),
	on('volume', ['increase', 'decrease'], {
		displayName: 'By',
		name: 'by',
		type: 'number',
		typeOptions: { minValue: 1, maxValue: 100 },
		default: 5,
		description: 'How much to change the volume, in percent points',
	}),
	optionsCollection('volume', []),
];

const notification: INodeProperties[] = [
	operations(
		'notification',
		[op('Show', 'show', 'Show a message in the corner of the TV screen', 'Show a notification')],
		'show',
	),
	on('notification', ['show'], {
		displayName: 'Title',
		name: 'title',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'Doorbell',
	}),
	on('notification', ['show'], {
		displayName: 'Message',
		name: 'message',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'Someone is at the door',
	}),
	optionsCollection(
		'notification',
		['show'],
		[
			{
				displayName: 'Icon',
				name: 'icon',
				type: 'options',
				options: [
					{ name: 'Error', value: 'error' },
					{ name: 'Image URL', value: 'custom' },
					{ name: 'Info', value: 'info' },
					{ name: 'None', value: 'none' },
					{ name: 'Warning', value: 'warning' },
				],
				default: 'info',
			},
			{
				displayName: 'Image URL',
				name: 'image',
				type: 'string',
				default: '',
				placeholder: 'https://example.com/icon.png',
				description: 'Used when Icon is "Image URL"',
			},
			{
				displayName: 'Show For (Seconds)',
				name: 'displaySeconds',
				type: 'number',
				typeOptions: { minValue: 2 },
				default: 5,
			},
		],
	),
];

/** Movie, TV show, episode, album, artist, song: the library resources share one pattern. */
function libraryResource(config: {
	resource: string;
	singular: string;
	plural: string;
	searchMethod: string;
	idName: string;
	get?: boolean;
	recent?: boolean;
	watched?: boolean;
	filters: INodeProperties[];
	sort: Array<[string, string]>;
	extraGetMany?: INodeProperties[];
}): INodeProperties[] {
	const { resource, singular, plural } = config;
	const a = /^[aeiou]/i.test(singular) ? 'an' : 'a';
	const ops: Op[] = [
		op('Get Many', 'getAll', `Get many ${plural}, with filters`, `Get many ${plural}`),
	];
	if (config.get !== false) {
		ops.push(op('Get', 'get', `Get one ${singular} with its details`, `Get ${a} ${singular}`));
	}
	if (config.recent) {
		ops.push(
			op(
				'Get Recently Added',
				'getRecent',
				`The ${plural} added last`,
				`Get recently added ${plural}`,
			),
		);
	}
	if (config.watched) {
		ops.push(
			op(
				'Mark as Watched',
				'markWatched',
				`Mark ${a} ${singular} as watched`,
				`Mark ${a} ${singular} as watched`,
			),
		);
		ops.push(
			op(
				'Mark as Unwatched',
				'markUnwatched',
				`Mark ${a} ${singular} as not watched`,
				`Mark ${a} ${singular} as unwatched`,
			),
		);
	}
	const withId = ['get', 'markWatched', 'markUnwatched'];
	const label = singular.replace(/\b\w/g, (c) => c.toUpperCase());
	return [
		operations(resource, ops, 'getAll'),
		on(resource, withId, itemLocator(label, config.idName, config.searchMethod)),
		...returnAll(resource, ['getAll']),
		on(resource, ['getRecent'], {
			displayName: 'Limit',
			name: 'limit',
			type: 'number',
			typeOptions: { minValue: 1 },
			default: 50,
			description: 'Max number of results to return',
		}),
		...(config.extraGetMany ?? []),
		on(resource, ['getAll'], {
			displayName: 'Filters',
			name: 'filters',
			type: 'collection',
			placeholder: 'Add filter',
			default: {},
			options: byName([...config.filters, customFilter]),
		}),
		optionsCollection(resource, ['getAll'], [...sortOptions(config.sort), fieldsOption(singular)]),
		optionsCollection(resource, ['get', 'getRecent'], [fieldsOption(singular)]),
		optionsCollection(resource, ['markWatched', 'markUnwatched']),
	];
}

const titleContains = (what = 'Title'): INodeProperties => ({
	displayName: `${what} Contains`,
	name: 'titleContains',
	type: 'string',
	default: '',
	placeholder: 'e.g. star',
});

const genreFilter = (loadOptionsMethod: string): INodeProperties => ({
	displayName: 'Genre Name or ID',
	name: 'genre',
	type: 'options',
	typeOptions: { loadOptionsMethod },
	default: '',
	description:
		'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
});

const yearFilter: INodeProperties = {
	displayName: 'Year',
	name: 'year',
	type: 'number',
	default: 2000,
};

const movie = libraryResource({
	resource: 'movie',
	singular: 'movie',
	plural: 'movies',
	searchMethod: 'searchMovies',
	idName: 'movieId',
	recent: true,
	watched: true,
	filters: [titleContains(), genreFilter('getMovieGenres'), yearFilter, watchedFilter],
	sort: [
		['Title', 'title'],
		['Year', 'year'],
		['Rating', 'rating'],
		['Date Added', 'dateadded'],
		['Last Played', 'lastplayed'],
		['Play Count', 'playcount'],
		['Random', 'random'],
	],
});

const tvShow = libraryResource({
	resource: 'tvShow',
	singular: 'TV show',
	plural: 'TV shows',
	searchMethod: 'searchTvShows',
	idName: 'tvShowId',
	filters: [titleContains(), genreFilter('getTvShowGenres'), yearFilter, watchedFilter],
	sort: [
		['Title', 'title'],
		['Year', 'year'],
		['Rating', 'rating'],
		['Date Added', 'dateadded'],
		['Last Played', 'lastplayed'],
		['Random', 'random'],
	],
});

const episode = libraryResource({
	resource: 'episode',
	singular: 'episode',
	plural: 'episodes',
	searchMethod: 'searchEpisodes',
	idName: 'episodeId',
	recent: true,
	watched: true,
	filters: [
		titleContains(),
		watchedFilter,
		{
			displayName: 'Season',
			name: 'season',
			type: 'number',
			typeOptions: { minValue: 0 },
			default: 1,
			description: 'Only with a TV show selected; 0 is "Specials"',
		},
	],
	extraGetMany: [
		on('episode', ['getAll'], {
			...itemLocator(
				'TV Show',
				'tvShowId',
				'searchTvShows',
				false,
				'Only episodes of this show; leave empty for all shows',
			),
		}),
	],
	sort: [
		['Episode Number', 'episode'],
		['Title', 'title'],
		['First Aired', 'date'],
		['Date Added', 'dateadded'],
		['Last Played', 'lastplayed'],
		['Random', 'random'],
	],
});

const album = libraryResource({
	resource: 'album',
	singular: 'album',
	plural: 'albums',
	searchMethod: 'searchAlbums',
	idName: 'albumId',
	recent: true,
	filters: [
		titleContains(),
		{ ...titleContains('Artist'), name: 'artistContains' },
		genreFilter('getMusicGenres'),
		yearFilter,
	],
	sort: [
		['Title', 'album'],
		['Artist', 'artist'],
		['Year', 'year'],
		['Rating', 'rating'],
		['Date Added', 'dateadded'],
		['Play Count', 'playcount'],
		['Random', 'random'],
	],
});

const artist = libraryResource({
	resource: 'artist',
	singular: 'artist',
	plural: 'artists',
	searchMethod: 'searchArtists',
	idName: 'artistId',
	filters: [titleContains('Name'), genreFilter('getMusicGenres')],
	sort: [
		['Name', 'artist'],
		['Date Added', 'dateadded'],
		['Random', 'random'],
	],
});

const song = libraryResource({
	resource: 'song',
	singular: 'song',
	plural: 'songs',
	searchMethod: 'searchSongs',
	idName: 'songId',
	recent: true,
	filters: [
		titleContains(),
		{ ...titleContains('Artist'), name: 'artistContains' },
		{ ...titleContains('Album'), name: 'albumContains' },
		genreFilter('getMusicGenres'),
		yearFilter,
		playedFilter,
	],
	sort: [
		['Title', 'title'],
		['Artist', 'artist'],
		['Album', 'album'],
		['Year', 'year'],
		['Rating', 'rating'],
		['Play Count', 'playcount'],
		['Last Played', 'lastplayed'],
		['Random', 'random'],
	],
});

const library: INodeProperties[] = [
	operations(
		'library',
		[
			op('Scan', 'scan', 'Look for new movies, shows or music and add them', 'Scan the library'),
			op('Clean', 'clean', 'Remove entries whose files no longer exist', 'Clean the library'),
		],
		'scan',
	),
	on('library', [], {
		displayName: 'Library',
		name: 'library',
		type: 'options',
		options: [
			{ name: 'Music', value: 'audio' },
			{ name: 'Video', value: 'video' },
		],
		default: 'video',
	}),
	optionsCollection(
		'library',
		['scan'],
		[
			{
				displayName: 'Only This Folder',
				name: 'directory',
				type: 'string',
				default: '',
				placeholder: 'smb://nas/media/movies/',
				description: 'Scan just one folder instead of all sources',
			},
			{
				displayName: 'Show Progress on TV',
				name: 'showDialogs',
				type: 'boolean',
				default: false,
				description: 'Whether Kodi shows the scan progress on screen',
			},
		],
	),
	optionsCollection(
		'library',
		['clean'],
		[
			{
				displayName: 'Show Progress on TV',
				name: 'showDialogs',
				type: 'boolean',
				default: false,
				description: 'Whether Kodi shows the progress (and asks for confirmation) on screen',
			},
		],
	),
];

const remote: INodeProperties[] = [
	operations(
		'remote',
		[
			op('Press Button', 'press', 'Like pressing a button on the remote', 'Press a button'),
			op('Send Text', 'sendText', 'Type into the on-screen keyboard', 'Send text'),
			op(
				'Open Screen',
				'openWindow',
				'Go to a screen such as Home, Movies or Settings',
				'Open a screen',
			),
			op(
				'Toggle Fullscreen',
				'toggleFullscreen',
				'Switch between the video and the menus',
				'Toggle fullscreen',
			),
			op('Execute Action', 'executeAction', 'Any of Kodi’s built-in actions', 'Execute an action'),
		],
		'press',
	),
	on('remote', ['press'], {
		displayName: 'Button',
		name: 'button',
		type: 'options',
		options: [
			{ name: 'Back', value: 'Back' },
			{ name: 'Context Menu', value: 'ContextMenu' },
			{ name: 'Down', value: 'Down' },
			{ name: 'Home', value: 'Home' },
			{ name: 'Info', value: 'Info' },
			{ name: 'Left', value: 'Left' },
			{ name: 'OK / Select', value: 'Select' },
			{ name: 'Player Controls (OSD)', value: 'ShowOSD' },
			{ name: 'Right', value: 'Right' },
			{ name: 'Up', value: 'Up' },
		],
		default: 'Select',
	}),
	on('remote', ['press'], {
		displayName: 'Times',
		name: 'times',
		type: 'number',
		typeOptions: { minValue: 1, maxValue: 50 },
		default: 1,
		description: 'How often to press the button',
	}),
	on('remote', ['sendText'], {
		displayName: 'Text',
		name: 'text',
		type: 'string',
		default: '',
		required: true,
	}),
	on('remote', ['sendText'], {
		displayName: 'Submit',
		name: 'submit',
		type: 'boolean',
		default: true,
		description: 'Whether to close the keyboard and confirm the text',
	}),
	on('remote', ['openWindow'], {
		displayName: 'Screen Name or ID',
		name: 'window',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getWindows' },
		default: 'home',
		description:
			'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
	}),
	on('remote', ['executeAction'], {
		displayName: 'Action Name or ID',
		name: 'action',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getActions' },
		default: '',
		description:
			'See <a href="https://kodi.wiki/view/Action_IDs">Kodi actions</a>. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
	}),
	optionsCollection('remote', []),
];

const system: INodeProperties[] = [
	operations(
		'system',
		[
			op('Get Info', 'getInfo', 'Kodi version, name and what the device can do', 'Get system info'),
			op('Shut Down', 'shutdown', 'Switch the device off', 'Shut down the device'),
			op('Reboot', 'reboot', 'Restart the device', 'Reboot the device'),
			op('Suspend', 'suspend', 'Put the device to sleep', 'Suspend the device'),
			op('Hibernate', 'hibernate', 'Hibernate the device', 'Hibernate the device'),
			op('Quit Kodi', 'quit', 'Close the Kodi application', 'Quit Kodi'),
		],
		'getInfo',
	),
	optionsCollection('system', []),
];

const addon: INodeProperties[] = [
	operations(
		'addon',
		[
			op('Get Many', 'getAll', 'List installed add-ons', 'Get many add-ons'),
			op('Run', 'run', 'Start an add-on, optionally with parameters', 'Run an add-on'),
			op('Enable', 'enable', 'Enable an add-on', 'Enable an add-on'),
			op('Disable', 'disable', 'Disable an add-on', 'Disable an add-on'),
		],
		'getAll',
	),
	on('addon', ['run', 'enable', 'disable'], {
		...itemLocator('Add-On', 'addonId', 'searchAddons'),
		modes: [
			{
				displayName: 'From List',
				name: 'list',
				type: 'list',
				placeholder: 'Select an add-on…',
				typeOptions: { searchListMethod: 'searchAddons', searchable: true },
			},
			{
				displayName: 'By ID',
				name: 'id',
				type: 'string',
				placeholder: 'e.g. plugin.video.youtube',
			},
		],
	}),
	on('addon', ['run'], {
		displayName: 'Parameters',
		name: 'addonParams',
		type: 'string',
		default: '',
		placeholder: 'action=play&video_id=abc',
		description: 'Optional: what the add-on expects, as text or as a JSON object',
	}),
	...returnAll('addon', ['getAll']),
	on('addon', ['getAll'], {
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add filter',
		default: {},
		options: [
			{
				displayName: 'Content',
				name: 'content',
				type: 'options',
				options: [
					{ name: 'Any', value: 'unknown' },
					{ name: 'Music', value: 'audio' },
					{ name: 'Pictures', value: 'image' },
					{ name: 'Programs', value: 'executable' },
					{ name: 'Video', value: 'video' },
				],
				default: 'unknown',
			},
			{
				displayName: 'Enabled',
				name: 'enabled',
				type: 'options',
				options: [
					{ name: 'All', value: 'all' },
					{ name: 'Only Disabled', value: 'false' },
					{ name: 'Only Enabled', value: 'true' },
				],
				default: 'all',
			},
			{
				displayName: 'Type',
				name: 'type',
				type: 'options',
				options: [
					{ name: 'Any', value: 'unknown' },
					{ name: 'Media Sources (Plugins)', value: 'xbmc.python.pluginsource' },
					{ name: 'Programs and Scripts', value: 'xbmc.python.script' },
					{ name: 'Repositories', value: 'xbmc.addon.repository' },
					{ name: 'Services', value: 'xbmc.service' },
					{ name: 'Skins', value: 'xbmc.gui.skin' },
				],
				default: 'unknown',
			},
		],
	}),
	optionsCollection('addon', ['getAll'], [fieldsOption('add-on')]),
	optionsCollection(
		'addon',
		['run'],
		[
			{
				displayName: 'Wait Until Finished',
				name: 'wait',
				type: 'boolean',
				default: false,
				description: 'Whether to wait for the add-on to finish before continuing',
			},
		],
	),
	optionsCollection('addon', ['enable', 'disable']),
];

const file: INodeProperties[] = [
	operations(
		'file',
		[
			op('Get Sources', 'getSources', 'The media sources set up in Kodi', 'Get media sources'),
			op('List Folder', 'list', 'Files and folders in a folder', 'List a folder'),
		],
		'getSources',
	),
	on('file', [], {
		displayName: 'Media Type',
		name: 'media',
		type: 'options',
		options: mediaOptions(true),
		default: 'video',
		description: 'Which kind of files Kodi should show',
	}),
	on('file', ['list'], {
		displayName: 'Folder',
		name: 'directory',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'smb://nas/media/movies/',
		description: 'Path of a source or of a folder inside one (see Get Sources)',
	}),
	...returnAll('file', ['list']),
	optionsCollection('file', ['list'], [fieldsOption('file')]),
	optionsCollection('file', ['getSources']),
];

const playlist: INodeProperties[] = [
	operations(
		'playlist',
		[
			op('Get Items', 'getItems', 'What is in a playlist', 'Get playlist items'),
			op('Add', 'add', 'Add a movie, episode, song, album or file', 'Add to a playlist'),
			op('Clear', 'clear', 'Empty a playlist', 'Clear a playlist'),
		],
		'getItems',
	),
	on('playlist', [], {
		displayName: 'Playlist',
		name: 'playlistId',
		type: 'options',
		options: [
			{ name: 'Music', value: 0 },
			{ name: 'Pictures', value: 2 },
			{ name: 'Video', value: 1 },
		],
		default: 1,
	}),
	...itemToPlay('playlist', ['add'], false),
	optionsCollection('playlist', []),
];

const advanced: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { '@version': V5, resource: ['advanced'] } },
		options: [
			{
				name: 'Discover Methods',
				value: 'discover',
				description: 'List the methods and notifications the connected Kodi offers',
				action: 'Discover available methods',
			},
			{
				name: 'Execute Method',
				value: 'execute',
				description: 'Call any Kodi JSON-RPC method, with its parameters as fields or JSON',
				action: 'Execute a kodi method',
			},
			{
				name: 'Raw JSON-RPC',
				value: 'raw',
				description: 'Send a JSON-RPC request (or a batch of requests) as written',
				action: 'Send a raw JSON-RPC request',
			},
		],
		default: 'execute',
	},
];

/** Fields of a method that was discovered in the connected Kodi ("… (Kodi Method)" operations). */
const discoveredMethod: INodeProperties[] = [
	{
		displayName:
			'This operation was discovered in your Kodi. Its parameters below are read from Kodi as well.',
		name: 'discoveredNotice',
		type: 'notice',
		default: '',
		displayOptions: {
			show: { '@version': V5, operation: [{ _cnd: { startsWith: 'method:' } }] },
		},
	},
	{
		displayName: 'Parameters',
		name: 'methodParameters',
		type: 'resourceMapper',
		noDataExpression: true,
		default: { mappingMode: 'defineBelow', value: null },
		displayOptions: {
			show: { '@version': V5, operation: [{ _cnd: { startsWith: 'method:' } }] },
		},
		typeOptions: {
			loadOptionsDependsOn: ['operation'],
			resourceMapper: {
				resourceMapperMethod: 'getMethodParameters',
				mode: 'add',
				fieldWords: { singular: 'parameter', plural: 'parameters' },
				addAllFields: false,
				multiKeyMatch: false,
				supportAutoMap: false,
			},
		},
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add option',
		default: {},
		displayOptions: {
			show: { '@version': V5, operation: [{ _cnd: { startsWith: 'method:' } }] },
		},
		options: [
			{
				displayName: 'Split Lists Into Items',
				name: 'splitItems',
				type: 'boolean',
				default: true,
				description:
					'Whether a list answered by Kodi becomes one item per entry instead of a single item',
			},
			timeoutOption,
		],
	},
];

export const v5Properties: INodeProperties[] = [
	resourceProperty,
	...addon,
	...advanced,
	...album,
	...artist,
	...episode,
	...file,
	...library,
	...movie,
	...notification,
	...player,
	...playlist,
	...remote,
	...song,
	...system,
	...tvShow,
	...volume,
	...discoveredMethod,
];

/** Fields returned when the user picks none (checked against Kodi 21, JSON-RPC API 13.5). */
export const DEFAULT_FIELDS: Record<string, string[]> = {
	movie: [
		'title',
		'year',
		'genre',
		'rating',
		'runtime',
		'playcount',
		'lastplayed',
		'dateadded',
		'file',
	],
	tvShow: [
		'title',
		'year',
		'genre',
		'rating',
		'season',
		'episode',
		'watchedepisodes',
		'playcount',
		'dateadded',
	],
	episode: [
		'title',
		'showtitle',
		'season',
		'episode',
		'firstaired',
		'runtime',
		'playcount',
		'lastplayed',
		'tvshowid',
		'file',
	],
	album: ['title', 'artist', 'year', 'genre', 'rating', 'playcount'],
	artist: ['genre'],
	song: ['title', 'artist', 'album', 'year', 'track', 'duration', 'genre', 'playcount', 'file'],
	addon: ['name', 'version', 'enabled', 'summary'],
	file: ['title', 'size', 'mimetype', 'lastmodified'],
};

/** The list method whose "properties" parameter names the fields of a resource. */
export const FIELDS_METHOD: Record<string, string> = {
	movie: 'VideoLibrary.GetMovies',
	tvShow: 'VideoLibrary.GetTVShows',
	episode: 'VideoLibrary.GetEpisodes',
	album: 'AudioLibrary.GetAlbums',
	artist: 'AudioLibrary.GetArtists',
	song: 'AudioLibrary.GetSongs',
	addon: 'Addons.GetAddons',
	file: 'Files.GetDirectory',
};
