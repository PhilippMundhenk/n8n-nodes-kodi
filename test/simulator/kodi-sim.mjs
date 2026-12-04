// A stand-in for Kodi's JSON-RPC interface (HTTP on the web server port, WebSocket for
// notifications). Hand-written from the public API documentation; the library below is made up
// (open movies of the Blender Foundation and invented shows), no data of a real device.
//
// It answers the methods the node uses in the shapes Kodi uses, including JSONRPC.Introspect with
// `$ref`, `extends`, enumerations and union types, list limits, sorting and filters, a player with
// a playlist, and notifications, so that the node can be exercised without a media center.

import http from 'node:http';
import { WebSocketServer } from 'ws';

const fieldsType = (id, enums) => ({
	id,
	extends: 'Item.Fields.Base',
	items: { type: 'string', enums },
});

const TYPES = {
	'Player.Id': { id: 'Player.Id', type: 'integer', minimum: 0, maximum: 2, default: -1 },
	'Playlist.Id': { id: 'Playlist.Id', type: 'integer', minimum: 0, maximum: 2, default: -1 },
	'Library.Id': { id: 'Library.Id', type: 'integer', minimum: 1, default: -1 },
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
	'Video.Fields.Movie': fieldsType('Video.Fields.Movie', [
		'title',
		'year',
		'rating',
		'playcount',
		'file',
		'genre',
		'runtime',
		'lastplayed',
		'dateadded',
		'plot',
		'resume',
	]),
	'Video.Fields.TVShow': fieldsType('Video.Fields.TVShow', [
		'title',
		'year',
		'genre',
		'rating',
		'season',
		'episode',
		'watchedepisodes',
		'playcount',
		'dateadded',
	]),
	'Video.Fields.Episode': fieldsType('Video.Fields.Episode', [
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
	]),
	'Audio.Fields.Album': fieldsType('Audio.Fields.Album', [
		'title',
		'artist',
		'year',
		'genre',
		'rating',
		'playcount',
	]),
	'Audio.Fields.Artist': fieldsType('Audio.Fields.Artist', ['genre', 'born', 'description']),
	'Audio.Fields.Song': fieldsType('Audio.Fields.Song', [
		'title',
		'artist',
		'album',
		'year',
		'track',
		'duration',
		'genre',
		'playcount',
		'file',
	]),
	'Addon.Fields': fieldsType('Addon.Fields', ['name', 'version', 'enabled', 'summary', 'author']),
	'List.Fields.Files': fieldsType('List.Fields.Files', [
		'title',
		'size',
		'mimetype',
		'lastmodified',
		'file',
	]),
	'List.Fields.All': fieldsType('List.Fields.All', [
		'title',
		'showtitle',
		'season',
		'episode',
		'artist',
		'album',
		'year',
		'file',
		'duration',
	]),
	'Player.Property.Name': {
		id: 'Player.Property.Name',
		type: 'string',
		enums: [
			'speed',
			'time',
			'totaltime',
			'percentage',
			'repeat',
			'shuffled',
			'subtitleenabled',
			'currentsubtitle',
			'currentaudiostream',
			'position',
			'playlistid',
		],
	},
	'List.Limits': {
		id: 'List.Limits',
		type: 'object',
		properties: { start: { type: 'integer', default: 0 }, end: { type: 'integer', default: -1 } },
	},
	'List.Sort': { id: 'List.Sort', type: 'object' },
	'List.Filter': { id: 'List.Filter', type: 'object' },
	'Application.Property.Name': {
		id: 'Application.Property.Name',
		type: 'string',
		enums: ['volume', 'muted', 'name', 'version'],
	},
	'GUI.Window': {
		id: 'GUI.Window',
		type: 'string',
		enums: [
			'home',
			'videos',
			'music',
			'settings',
			'weather',
			'systeminfo',
			'addonbrowser',
			'videoplaylist',
		],
	},
	'Input.Action': {
		id: 'Input.Action',
		type: 'string',
		enums: [
			'back',
			'down',
			'left',
			'noop',
			'osd',
			'playpause',
			'right',
			'select',
			'stop',
			'up',
			'volumeup',
		],
	},
	'Files.Media': {
		id: 'Files.Media',
		type: 'string',
		enums: ['video', 'music', 'pictures', 'files', 'programs'],
	},
};

const ref = (name, $ref, required = false) => ({ name, $ref, ...(required ? { required } : {}) });
const param = (name, type, required = false, extra = {}) => ({
	name,
	type,
	...(required ? { required } : {}),
	...extra,
});
const LIMITS = ref('limits', 'List.Limits');
const SORT = ref('sort', 'List.Sort');
const FILTER = ref('filter', 'List.Filter');
const PLAYER = ref('playerid', 'Player.Id', true);
const method = (description, params = [], returns = 'object') => ({ description, params, returns });
const listMethod = (description, fields, extra = []) =>
	method(description, [...extra, ref('properties', fields), LIMITS, SORT, FILTER]);
const recentMethod = (description, fields) =>
	method(description, [ref('properties', fields), LIMITS, SORT]);
const detailsMethod = (description, id, fields) =>
	method(description, [ref(id, 'Library.Id', true), ref('properties', fields)]);

export const METHODS = {
	'JSONRPC.Introspect': method('Enumerates all actions and descriptions'),
	'JSONRPC.Ping': method('Ping responder', [], 'string'),
	'JSONRPC.Version': method('Retrieve the JSON-RPC protocol version.'),
	'Application.GetProperties': method('Retrieves the values of the given properties', [
		param('properties', 'array', true, {
			uniqueItems: true,
			items: { $ref: 'Application.Property.Name' },
		}),
	]),
	'Application.SetVolume': method(
		'Set the current volume',
		[
			param(
				'volume',
				[
					{ type: 'integer', minimum: 0, maximum: 100 },
					{ type: 'string', enums: ['increment', 'decrement'] },
				],
				true,
			),
		],
		'integer',
	),
	'Application.SetMute': method(
		'Toggle mute/unmute',
		[ref('mute', 'Global.Toggle', true)],
		'boolean',
	),
	'Application.Quit': method('Quit application', [], 'string'),
	'GUI.ShowNotification': method(
		'Shows a GUI notification',
		[
			param('title', 'string', true),
			param('message', 'string', true),
			param(
				'image',
				[{ type: 'string', enums: ['info', 'warning', 'error'] }, { type: 'string' }],
				false,
				{ default: '' },
			),
			param('displaytime', 'integer', false, { minimum: 1500, default: 5000 }),
		],
		'string',
	),
	'GUI.ActivateWindow': method(
		'Activates the given window',
		[ref('window', 'GUI.Window', true), param('parameters', 'array')],
		'string',
	),
	'GUI.SetFullscreen': method(
		'Toggle fullscreen/GUI',
		[ref('fullscreen', 'Global.Toggle', true)],
		'boolean',
	),
	'Input.Back': method('Goes back in GUI', [], 'string'),
	'Input.ContextMenu': method('Shows the context menu', [], 'string'),
	'Input.Down': method('Navigate down in GUI', [], 'string'),
	'Input.Home': method('Goes to home window in GUI', [], 'string'),
	'Input.Info': method('Shows the information dialog', [], 'string'),
	'Input.Left': method('Navigate left in GUI', [], 'string'),
	'Input.Right': method('Navigate right in GUI', [], 'string'),
	'Input.Select': method('Select current item in GUI', [], 'string'),
	'Input.ShowOSD': method('Show the on-screen display for the current player', [], 'string'),
	'Input.Up': method('Navigate up in GUI', [], 'string'),
	'Input.SendText': method(
		'Send a generic (unicode) text',
		[param('text', 'string', true), param('done', 'boolean', false, { default: true })],
		'string',
	),
	'Input.ExecuteAction': method(
		'Execute a specific action',
		[ref('action', 'Input.Action', true)],
		'string',
	),
	'Player.GetActivePlayers': method('Returns all active players', [], 'array'),
	'Player.GetItem': method('Retrieves the currently played item', [
		PLAYER,
		ref('properties', 'List.Fields.All'),
	]),
	'Player.GetProperties': method('Retrieves the values of the given properties', [
		PLAYER,
		param('properties', 'array', true, { items: { $ref: 'Player.Property.Name' } }),
	]),
	'Player.PlayPause': method('Pauses or unpause playback and returns the new state', [
		PLAYER,
		{ ...ref('play', 'Global.Toggle'), default: 'toggle' },
	]),
	'Player.Stop': method('Stops playback', [PLAYER], 'string'),
	'Player.GoTo': method(
		'Go to previous/next/specific item in the playlist',
		[
			PLAYER,
			param(
				'to',
				[
					{ type: 'string', enums: ['previous', 'next'] },
					{ type: 'integer', minimum: 0 },
				],
				true,
			),
		],
		'string',
	),
	'Player.Seek': method('Seek through the playing item', [
		PLAYER,
		param(
			'value',
			[
				{ type: 'object', properties: { percentage: { type: 'number', required: true } } },
				{ type: 'object', properties: { time: { type: 'object', required: true } } },
				{ type: 'object', properties: { step: { type: 'string', required: true } } },
				{ type: 'object', properties: { seconds: { type: 'integer', required: true } } },
			],
			true,
		),
	]),
	'Player.SetRepeat': method(
		'Set the repeat mode of the player',
		[PLAYER, param('repeat', [{ type: 'string', enums: ['off', 'one', 'all', 'cycle'] }], true)],
		'string',
	),
	'Player.SetShuffle': method(
		'Shuffle/Unshuffle items in the player',
		[PLAYER, ref('shuffle', 'Global.Toggle', true)],
		'string',
	),
	'Player.SetSubtitle': method(
		'Set the subtitle displayed by the player',
		[
			PLAYER,
			param(
				'subtitle',
				[
					{ type: 'string', enums: ['previous', 'next', 'off', 'on'] },
					{ type: 'integer', minimum: 0 },
				],
				true,
			),
			param('enable', 'boolean', false, { default: false }),
		],
		'string',
	),
	'Player.Open': method(
		'Start playback of either the playlist with the given ID, a slideshow or a single file',
		[
			param('item', 'object'),
			param('options', 'object', false, {
				properties: { shuffled: { type: 'boolean' }, resume: { type: 'boolean' } },
			}),
		],
		'string',
	),
	'Playlist.GetItems': method('Get all items from playlist', [
		ref('playlistid', 'Playlist.Id', true),
		ref('properties', 'List.Fields.All'),
		LIMITS,
		SORT,
	]),
	'Playlist.GetProperties': method('Retrieves the values of the given properties', [
		ref('playlistid', 'Playlist.Id', true),
		param('properties', 'array', true),
	]),
	'Playlist.Add': method(
		'Add item(s) to playlist',
		[ref('playlistid', 'Playlist.Id', true), param('item', 'object', true)],
		'string',
	),
	'Playlist.Clear': method('Clear playlist', [ref('playlistid', 'Playlist.Id', true)], 'string'),
	'VideoLibrary.GetMovies': listMethod('Retrieve all movies', 'Video.Fields.Movie'),
	'VideoLibrary.GetMovieDetails': detailsMethod(
		'Retrieve details about a specific movie',
		'movieid',
		'Video.Fields.Movie',
	),
	'VideoLibrary.GetRecentlyAddedMovies': recentMethod(
		'Retrieve all recently added movies',
		'Video.Fields.Movie',
	),
	'VideoLibrary.SetMovieDetails': method(
		'Update the given movie with the given details',
		[
			ref('movieid', 'Library.Id', true),
			param('playcount', [{ type: 'null' }, { type: 'integer' }]),
			param('lastplayed', [{ type: 'null' }, { type: 'string' }]),
			param('resume', [{ type: 'null' }, { type: 'object' }]),
			param('title', [{ type: 'null' }, { type: 'string' }]),
		],
		'string',
	),
	'VideoLibrary.GetTVShows': listMethod('Retrieve all tv shows', 'Video.Fields.TVShow'),
	'VideoLibrary.GetTVShowDetails': detailsMethod(
		'Retrieve details about a specific tv show',
		'tvshowid',
		'Video.Fields.TVShow',
	),
	'VideoLibrary.GetEpisodes': method('Retrieve all tv show episodes', [
		param('tvshowid', 'integer', false, { default: -1 }),
		param('season', 'integer', false, { default: -1 }),
		ref('properties', 'Video.Fields.Episode'),
		LIMITS,
		SORT,
		FILTER,
	]),
	'VideoLibrary.GetEpisodeDetails': detailsMethod(
		'Retrieve details about a specific tv show episode',
		'episodeid',
		'Video.Fields.Episode',
	),
	'VideoLibrary.GetRecentlyAddedEpisodes': recentMethod(
		'Retrieve all recently added tv episodes',
		'Video.Fields.Episode',
	),
	'VideoLibrary.SetEpisodeDetails': method(
		'Update the given episode with the given details',
		[
			ref('episodeid', 'Library.Id', true),
			param('playcount', [{ type: 'null' }, { type: 'integer' }]),
			param('lastplayed', [{ type: 'null' }, { type: 'string' }]),
			param('resume', [{ type: 'null' }, { type: 'object' }]),
		],
		'string',
	),
	'VideoLibrary.GetGenres': method('Retrieve all genres', [
		param('type', [{ type: 'string', enums: ['movie', 'tvshow', 'musicvideo'] }], true),
		param('properties', 'array'),
		LIMITS,
		SORT,
	]),
	'VideoLibrary.Scan': method(
		'Scans the video sources for new library items',
		[
			param('directory', 'string', false, { default: '' }),
			param('showdialogs', 'boolean', false, { default: true }),
		],
		'string',
	),
	'VideoLibrary.Clean': method(
		'Cleans the video library for non-existent items',
		[
			param('showdialogs', 'boolean', false, { default: true }),
			param('content', 'string', false, { default: 'video' }),
			param('directory', 'string', false, { default: '' }),
		],
		'string',
	),
	'AudioLibrary.GetAlbums': listMethod(
		'Retrieve all albums from specified artist (and role) or that has songs of the specified genre',
		'Audio.Fields.Album',
	),
	'AudioLibrary.GetAlbumDetails': detailsMethod(
		'Retrieve details about a specific album',
		'albumid',
		'Audio.Fields.Album',
	),
	'AudioLibrary.GetRecentlyAddedAlbums': recentMethod(
		'Retrieve recently added albums',
		'Audio.Fields.Album',
	),
	'AudioLibrary.GetArtists': listMethod('Retrieve all artists', 'Audio.Fields.Artist', [
		param('albumartistsonly', 'boolean'),
	]),
	'AudioLibrary.GetArtistDetails': detailsMethod(
		'Retrieve details about a specific artist',
		'artistid',
		'Audio.Fields.Artist',
	),
	'AudioLibrary.GetSongs': listMethod('Retrieve all songs', 'Audio.Fields.Song'),
	'AudioLibrary.GetSongDetails': detailsMethod(
		'Retrieve details about a specific song',
		'songid',
		'Audio.Fields.Song',
	),
	'AudioLibrary.GetRecentlyAddedSongs': recentMethod(
		'Retrieve recently added songs',
		'Audio.Fields.Song',
	),
	'AudioLibrary.GetGenres': method('Get all genres', [param('properties', 'array'), LIMITS, SORT]),
	'AudioLibrary.Scan': method(
		'Scans the audio sources for new library items',
		[
			param('directory', 'string', false, { default: '' }),
			param('showdialogs', 'boolean', false, { default: true }),
		],
		'string',
	),
	'AudioLibrary.Clean': method(
		'Cleans the music library from non-existent items',
		[param('showdialogs', 'boolean', false, { default: true })],
		'string',
	),
	'Addons.GetAddons': method('Gets all available addons', [
		param('type', 'string', false, { default: 'unknown' }),
		param('content', 'string', false, { default: 'unknown' }),
		param('enabled', [{ type: 'boolean' }, { type: 'string', enums: ['all'] }], false, {
			default: 'all',
		}),
		ref('properties', 'Addon.Fields'),
		LIMITS,
		param('installed', [{ type: 'boolean' }, { type: 'string', enums: ['all'] }], false, {
			default: true,
		}),
	]),
	'Addons.ExecuteAddon': method(
		'Executes the given addon with the given parameters (if possible)',
		[
			param('addonid', 'string', true),
			param('params', [{ type: 'object' }, { type: 'array' }, { type: 'string' }], false, {
				default: '',
			}),
			param('wait', 'boolean', false, { default: false }),
		],
		'string',
	),
	'Addons.SetAddonEnabled': method(
		'Enables/Disables a specific addon',
		[param('addonid', 'string', true), ref('enabled', 'Global.Toggle', true)],
		'string',
	),
	'Files.GetSources': method('Get the sources of the media windows', [
		ref('media', 'Files.Media', true),
		LIMITS,
		SORT,
	]),
	'Files.GetDirectory': method('Get the directories and files in the given directory', [
		param('directory', 'string', true),
		{ ...ref('media', 'Files.Media'), default: 'files' },
		ref('properties', 'List.Fields.Files'),
		SORT,
		LIMITS,
	]),
	'System.GetProperties': method('Retrieves the values of the given properties', [
		param('properties', 'array', true),
	]),
	'System.Shutdown': method('Shuts the system running Kodi down', [], 'string'),
	'System.Reboot': method('Reboots the system running Kodi', [], 'string'),
	'System.Suspend': method('Suspends the system running Kodi', [], 'string'),
	'System.Hibernate': method('Puts the system running Kodi into hibernate mode', [], 'string'),
	'XBMC.GetInfoLabels': method('Retrieve info labels about Kodi and the system', [
		param('labels', 'array', true),
	]),
	'VideoLibrary.RefreshMovie': method(
		'Refresh the given movie in the library',
		[ref('movieid', 'Library.Id', true), param('ignorenfo', 'boolean', false, { default: false })],
		'string',
	),
	'Player.SetSpeed': method('Set the speed of the current playback', [
		PLAYER,
		param(
			'speed',
			[{ type: 'integer' }, { type: 'string', enums: ['increment', 'decrement'] }],
			true,
		),
	]),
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

// ---- the made-up library

const MOVIES = [
	{
		movieid: 1,
		label: 'Big Buck Bunny',
		title: 'Big Buck Bunny',
		year: 2008,
		rating: 6.4,
		playcount: 2,
		file: '/media/bbb.mkv',
		genre: ['Animation', 'Comedy'],
		runtime: 596,
		lastplayed: '2026-01-02 20:00:00',
		dateadded: '2025-01-01 10:00:00',
		plot: 'A giant rabbit.',
		resume: { position: 0, total: 0 },
	},
	{
		movieid: 2,
		label: 'Sintel',
		title: 'Sintel',
		year: 2010,
		rating: 7.4,
		playcount: 0,
		file: '/media/sintel.mkv',
		genre: ['Animation', 'Fantasy'],
		runtime: 888,
		lastplayed: '',
		dateadded: '2025-03-01 10:00:00',
		plot: 'A girl and a dragon.',
		resume: { position: 300, total: 888 },
	},
	{
		movieid: 3,
		label: 'Tears of Steel',
		title: 'Tears of Steel',
		year: 2012,
		rating: 5.5,
		playcount: 1,
		file: '/media/tos.mkv',
		genre: ['Science Fiction'],
		runtime: 734,
		lastplayed: '2026-02-03 21:00:00',
		dateadded: '2025-02-01 10:00:00',
		plot: 'Robots in Amsterdam.',
		resume: { position: 0, total: 0 },
	},
];

const TVSHOWS = [
	{
		tvshowid: 1,
		label: 'Garden Weekly',
		title: 'Garden Weekly',
		year: 2020,
		genre: ['Documentary'],
		rating: 7.0,
		season: 1,
		episode: 2,
		watchedepisodes: 1,
		playcount: 0,
		dateadded: '2025-04-01 10:00:00',
	},
	{
		tvshowid: 2,
		label: 'Space Cooks',
		title: 'Space Cooks',
		year: 2022,
		genre: ['Comedy'],
		rating: 8.1,
		season: 1,
		episode: 2,
		watchedepisodes: 0,
		playcount: 0,
		dateadded: '2025-05-01 10:00:00',
	},
];

const EPISODES = [
	{
		episodeid: 11,
		label: '1x01. Pilot',
		title: 'Pilot',
		showtitle: 'Garden Weekly',
		tvshowid: 1,
		season: 1,
		episode: 1,
		firstaired: '2020-03-01',
		runtime: 1500,
		playcount: 1,
		lastplayed: '2026-01-05 19:00:00',
		file: '/media/gw/s01e01.mkv',
		dateadded: '2025-04-01 10:00:00',
		resume: { position: 0, total: 0 },
	},
	{
		episodeid: 12,
		label: '1x02. Second',
		title: 'Second',
		showtitle: 'Garden Weekly',
		tvshowid: 1,
		season: 1,
		episode: 2,
		firstaired: '2020-03-08',
		runtime: 1500,
		playcount: 0,
		lastplayed: '',
		file: '/media/gw/s01e02.mkv',
		dateadded: '2025-04-01 10:00:00',
		resume: { position: 0, total: 0 },
	},
	{
		episodeid: 21,
		label: '1x01. Lift Off',
		title: 'Lift Off',
		showtitle: 'Space Cooks',
		tvshowid: 2,
		season: 1,
		episode: 1,
		firstaired: '2022-09-01',
		runtime: 1320,
		playcount: 0,
		lastplayed: '',
		file: '/media/sc/s01e01.mkv',
		dateadded: '2025-05-01 10:00:00',
		resume: { position: 0, total: 0 },
	},
	{
		episodeid: 22,
		label: '1x02. Zero Gravity Soup',
		title: 'Zero Gravity Soup',
		showtitle: 'Space Cooks',
		tvshowid: 2,
		season: 1,
		episode: 2,
		firstaired: '2022-09-08',
		runtime: 1320,
		playcount: 0,
		lastplayed: '',
		file: '/media/sc/s01e02.mkv',
		dateadded: '2025-05-02 10:00:00',
		resume: { position: 0, total: 0 },
	},
];

const ARTISTS = [
	{
		artistid: 1,
		label: 'The Example Band',
		artist: 'The Example Band',
		genre: ['Rock'],
		born: '',
		description: 'Made up.',
	},
	{
		artistid: 2,
		label: 'Placeholder Quartet',
		artist: 'Placeholder Quartet',
		genre: ['Jazz'],
		born: '',
		description: 'Also made up.',
	},
];

const ALBUMS = [
	{
		albumid: 1,
		label: 'First Light',
		title: 'First Light',
		artist: ['The Example Band'],
		year: 2019,
		genre: ['Rock'],
		rating: 8,
		playcount: 3,
		dateadded: '2025-06-01 10:00:00',
	},
	{
		albumid: 2,
		label: 'Blue Notes',
		title: 'Blue Notes',
		artist: ['Placeholder Quartet'],
		year: 2021,
		genre: ['Jazz'],
		rating: 7,
		playcount: 0,
		dateadded: '2025-07-01 10:00:00',
	},
];

const SONGS = [
	{
		songid: 1,
		label: 'Sunrise',
		title: 'Sunrise',
		artist: ['The Example Band'],
		album: 'First Light',
		albumid: 1,
		year: 2019,
		track: 1,
		duration: 201,
		genre: ['Rock'],
		playcount: 3,
		file: '/music/fl/01.flac',
		dateadded: '2025-06-01 10:00:00',
		lastplayed: '',
	},
	{
		songid: 2,
		label: 'Noon',
		title: 'Noon',
		artist: ['The Example Band'],
		album: 'First Light',
		albumid: 1,
		year: 2019,
		track: 2,
		duration: 187,
		genre: ['Rock'],
		playcount: 0,
		file: '/music/fl/02.flac',
		dateadded: '2025-06-01 10:00:00',
		lastplayed: '',
	},
	{
		songid: 3,
		label: 'Late Set',
		title: 'Late Set',
		artist: ['Placeholder Quartet'],
		album: 'Blue Notes',
		albumid: 2,
		year: 2021,
		track: 1,
		duration: 344,
		genre: ['Jazz'],
		playcount: 0,
		file: '/music/bn/01.flac',
		dateadded: '2025-07-01 10:00:00',
		lastplayed: '',
	},
];

const ADDONS = [
	{
		addonid: 'plugin.video.example',
		type: 'xbmc.python.pluginsource',
		content: 'video',
		name: 'Example Videos',
		version: '1.0.0',
		enabled: true,
		summary: 'Videos from nowhere',
		author: 'Nobody',
	},
	{
		addonid: 'script.example.tool',
		type: 'xbmc.python.script',
		content: 'executable',
		name: 'Example Tool',
		version: '2.1.0',
		enabled: false,
		summary: 'Does nothing',
		author: 'Nobody',
	},
	{
		addonid: 'service.example',
		type: 'xbmc.service',
		content: 'unknown',
		name: 'Example Service',
		version: '0.3.0',
		enabled: true,
		summary: 'Runs quietly',
		author: 'Nobody',
	},
];

const SOURCES = {
	video: [
		{ label: 'Movies', file: '/media/' },
		{ label: 'TV Shows', file: '/media/tv/' },
	],
	music: [{ label: 'Music', file: '/music/' }],
};

const DIRECTORY = {
	'/media/': [
		{
			label: 'bbb.mkv',
			file: '/media/bbb.mkv',
			filetype: 'file',
			type: 'movie',
			id: 1,
			title: 'Big Buck Bunny',
			size: 276134947,
			mimetype: 'video/x-matroska',
			lastmodified: '2025-01-01 10:00:00',
		},
		{
			label: 'sintel.mkv',
			file: '/media/sintel.mkv',
			filetype: 'file',
			type: 'movie',
			id: 2,
			title: 'Sintel',
			size: 129241752,
			mimetype: 'video/x-matroska',
			lastmodified: '2025-03-01 10:00:00',
		},
		{
			label: 'tv',
			file: '/media/tv/',
			filetype: 'directory',
			type: 'unknown',
			title: '',
			size: 0,
			mimetype: 'x-directory/normal',
			lastmodified: '2025-04-01 10:00:00',
		},
	],
};

const GENRES = {
	movie: ['Animation', 'Comedy', 'Fantasy', 'Science Fiction'],
	tvshow: ['Comedy', 'Documentary'],
	music: ['Jazz', 'Rock'],
};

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
		case 'null':
			return value === null;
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
	if (resolved.type === 'array' && Array.isArray(value)) {
		const items = resolved.items ? resolve(resolved.items) : undefined;
		if (items?.enums && value.some((entry) => !items.enums.includes(entry))) return false;
	}
	if (resolved.type === 'object' && resolved.properties && typeof value === 'object') {
		const allowed = Object.keys(resolved.properties);
		if (Object.keys(value).some((key) => !allowed.includes(key))) return false;
		for (const [key, property] of Object.entries(resolved.properties)) {
			if (property.required && !(key in value)) return false;
		}
	}
	return true;
}

// ---- list handling: filters, sorting, limits, fields

const text = (value) => (Array.isArray(value) ? value.join(' / ') : String(value ?? ''));
const FIELD_ALIASES = { album: ['album', 'title'], tvshow: ['showtitle'], artist: ['artist'] };

function ruleMatches(item, rule) {
	if (rule.and) return rule.and.every((part) => ruleMatches(item, part));
	if (rule.or) return rule.or.some((part) => ruleMatches(item, part));
	if (rule.field === 'inprogress') return (item.resume?.position ?? 0) > 0;
	const keys = FIELD_ALIASES[rule.field] ?? [rule.field];
	const raw = keys.map((key) => item[key]).find((value) => value !== undefined);
	const value = String(rule.value ?? '').toLowerCase();
	switch (rule.operator) {
		case 'contains':
			return text(raw).toLowerCase().includes(value);
		case 'is':
			return Array.isArray(raw)
				? raw.some((entry) => String(entry).toLowerCase() === value)
				: text(raw).toLowerCase() === value;
		case 'greaterthan':
			return Number(raw) > Number(rule.value);
		case 'lessthan':
			return Number(raw) < Number(rule.value);
		default:
			return true;
	}
}

const SORT_KEYS = {
	tvshowtitle: 'showtitle',
	date: 'firstaired',
	album: 'title',
	artist: 'artist',
};

function listOf(source, key, named, idKey) {
	let items = source;
	if (named.filter) items = items.filter((item) => ruleMatches(item, named.filter));
	if (named.sort?.method && named.sort.method !== 'random' && named.sort.method !== 'none') {
		const field = SORT_KEYS[named.sort.method] ?? named.sort.method;
		const direction = named.sort.order === 'descending' ? -1 : 1;
		items = [...items].sort((a, b) => {
			const left = a[field] ?? a.label;
			const right = b[field] ?? b.label;
			return (
				(typeof left === 'number' && typeof right === 'number'
					? left - right
					: text(left).localeCompare(text(right))) * direction
			);
		});
	}
	const total = items.length;
	const start = named.limits?.start ?? 0;
	const end = named.limits?.end ?? -1;
	const slice = items.slice(start, end < 0 ? undefined : end);
	const result = { limits: { start, end: start + slice.length, total } };
	// Like Kodi: an empty list has no list key at all.
	if (slice.length > 0) result[key] = slice.map((item) => pick(item, named.properties, idKey));
	return result;
}

function pick(item, properties = [], idKey) {
	const out = { [idKey]: item[idKey], label: item.label };
	for (const field of properties) if (field in item) out[field] = item[field];
	return out;
}

function details(source, idKey, detailsKey, named) {
	const item = source.find((entry) => entry[idKey] === named[idKey]);
	if (!item) return { error: rpcError(-32602, 'Invalid params.') };
	return { result: { [detailsKey]: pick(item, named.properties, idKey) } };
}

function recent(source, key, named, idKey) {
	const sorted = [...source].sort((a, b) => text(b.dateadded).localeCompare(text(a.dateadded)));
	return listOf(sorted, key, { ...named, sort: undefined }, idKey);
}

/**
 * @param {{ username?: string, password?: string, staleKeepAlive?: boolean, noIntrospect?: boolean, without?: string[], withoutParams?: Record<string, string[]> }} [options]
 *   without: methods this Kodi does not have, to play an older or newer Kodi version.
 *   withoutParams: per method, parameters this Kodi does not know.
 *   staleKeepAlive: answer with keep-alive but drop the connection right after each answer, the way
 *   Kodi's web server does with idle connections. A client that reuses the connection fails.
 */
export function createKodiSimulator(options = {}) {
	const state = {
		volume: 60,
		muted: false,
		playing: false,
		/** what is playing: { type, id, title, ... } or null */
		item: null,
		speed: 0,
		timeSeconds: 0,
		repeat: 'off',
		shuffled: false,
		subtitles: false,
		window: 'home',
		fullscreen: false,
		/** playlists by id: arrays of items */
		playlists: { 0: [], 1: [], 2: [] },
		/** power and other one-off actions, in order */
		actions: [],
		/** every JSON-RPC request received: { method, params, transport } */
		calls: [],
		/** number of TCP connections accepted on the HTTP port */
		connections: 0,
	};
	const library = {
		movies: MOVIES.map((movie) => ({ ...movie })),
		episodes: EPISODES.map((episode) => ({ ...episode })),
		addons: ADDONS.map((addon) => ({ ...addon })),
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

	function describe(item) {
		if (item.movieid) {
			const movie = library.movies.find((entry) => entry.movieid === item.movieid);
			return (
				movie && {
					type: 'movie',
					id: movie.movieid,
					title: movie.title,
					year: movie.year,
					file: movie.file,
					duration: movie.runtime,
				}
			);
		}
		if (item.episodeid) {
			const episode = library.episodes.find((entry) => entry.episodeid === item.episodeid);
			return (
				episode && {
					type: 'episode',
					id: episode.episodeid,
					title: episode.title,
					showtitle: episode.showtitle,
					season: episode.season,
					episode: episode.episode,
					file: episode.file,
					duration: episode.runtime,
				}
			);
		}
		if (item.songid) {
			const song = SONGS.find((entry) => entry.songid === item.songid);
			return (
				song && {
					type: 'song',
					id: song.songid,
					title: song.title,
					artist: song.artist,
					album: song.album,
					file: song.file,
					duration: song.duration,
				}
			);
		}
		if (item.albumid) {
			const song = SONGS.find((entry) => entry.albumid === item.albumid);
			return (
				song && {
					type: 'song',
					id: song.songid,
					title: song.title,
					artist: song.artist,
					album: song.album,
					file: song.file,
					duration: song.duration,
				}
			);
		}
		if (item.file || item.directory) {
			return {
				type: 'unknown',
				id: null,
				title: '',
				file: item.file ?? item.directory,
				duration: 600,
			};
		}
		return { type: 'unknown', id: null, title: '', file: '', duration: 0 };
	}

	function startPlaying(item) {
		state.item = item;
		state.playing = true;
		state.speed = 1;
		state.timeSeconds = 0;
		notify('Player.OnPlay', {
			item: { type: item.type, id: item.id },
			player: { playerid: playerId(), speed: 1 },
		});
	}

	const playerId = () => (state.item && ['song'].includes(state.item.type) ? 0 : 1);
	const asTime = (seconds) => ({
		hours: Math.floor(seconds / 3600),
		minutes: Math.floor((seconds % 3600) / 60),
		seconds: seconds % 60,
		milliseconds: 0,
	});

	function needsPlayer(named) {
		if (!state.playing || named.playerid !== playerId())
			return { error: rpcError(-32100, 'Failed to execute method.') };
		return undefined;
	}

	const methods = Object.fromEntries(
		Object.entries(METHODS)
			.filter(([name]) => !(options.without ?? []).includes(name))
			.map(([name, info]) => {
				const dropped = options.withoutParams?.[name] ?? [];
				return [name, { ...info, params: info.params.filter((p) => !dropped.includes(p.name)) }];
			}),
	);

	function call(method, params) {
		const info = methods[method];
		if (!info || (method === 'JSONRPC.Introspect' && options.noIntrospect)) {
			return { error: rpcError(-32601, 'Method not found.') };
		}
		let named = params ?? {};
		if (Array.isArray(named)) {
			named = Object.fromEntries(
				named.map((value, index) => [info.params[index]?.name ?? `arg${index}`, value]),
			);
		}
		for (const parameter of info.params) {
			const stack = {
				name: parameter.name,
				type: Array.isArray(parameter.type) ? 'mixed' : (resolve(parameter).type ?? 'any'),
			};
			if (!(parameter.name in named)) {
				if (parameter.required) {
					return {
						error: rpcError(-32602, 'Invalid params.', {
							method,
							stack: { ...stack, message: 'Missing parameter' },
						}),
					};
				}
				continue;
			}
			if (!valueMatches(named[parameter.name], parameter)) {
				return {
					error: rpcError(-32602, 'Invalid params.', {
						method,
						stack: { ...stack, message: 'Invalid type or value received' },
					}),
				};
			}
		}
		const known = new Set(info.params.map((parameter) => parameter.name));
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
						methods,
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
					version: { major: 21, minor: 2, revision: '21.2-Simulator', tag: 'stable' },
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
			case 'Application.SetMute':
				state.muted = named.mute === 'toggle' ? !state.muted : named.mute;
				notify('Application.OnVolumeChanged', { muted: state.muted, volume: state.volume });
				return { result: state.muted };
			case 'Application.Quit':
			case 'System.Shutdown':
			case 'System.Reboot':
			case 'System.Suspend':
			case 'System.Hibernate':
				state.actions.push(method);
				return { result: 'OK' };
			case 'System.GetProperties': {
				const all = { canshutdown: true, cansuspend: true, canhibernate: false, canreboot: true };
				return { result: Object.fromEntries(named.properties.map((name) => [name, all[name]])) };
			}
			case 'XBMC.GetInfoLabels': {
				const all = {
					'System.FriendlyName': 'Kodi (Simulator)',
					'System.Uptime': '3 minutes',
					'System.BuildDate': '2026-01-01',
				};
				return { result: Object.fromEntries(named.labels.map((name) => [name, all[name] ?? ''])) };
			}
			case 'GUI.ShowNotification':
				return { result: 'OK' };
			case 'GUI.ActivateWindow':
				state.window = named.window;
				return { result: 'OK' };
			case 'GUI.SetFullscreen':
				state.fullscreen = named.fullscreen === 'toggle' ? !state.fullscreen : named.fullscreen;
				return { result: state.fullscreen };
			case 'Input.Back':
			case 'Input.ContextMenu':
			case 'Input.Down':
			case 'Input.Home':
			case 'Input.Info':
			case 'Input.Left':
			case 'Input.Right':
			case 'Input.Select':
			case 'Input.ShowOSD':
			case 'Input.Up':
				return { result: 'OK' };
			case 'Input.SendText':
			case 'Input.ExecuteAction':
				state.actions.push(`${method}:${named.text ?? named.action}`);
				return { result: 'OK' };
			case 'Player.GetActivePlayers':
				return {
					result: state.playing
						? [
								{
									playerid: playerId(),
									playertype: 'internal',
									type: playerId() === 0 ? 'audio' : 'video',
								},
							]
						: [],
				};
			case 'Player.GetItem': {
				const failed = needsPlayer(named);
				if (failed) return failed;
				const item = { type: state.item.type, id: state.item.id, label: state.item.title };
				for (const field of named.properties ?? [])
					item[field] = state.item[field] ?? (field === 'artist' ? [] : '');
				return { result: { item } };
			}
			case 'Player.GetProperties': {
				const failed = needsPlayer(named);
				if (failed) return failed;
				const duration = state.item.duration ?? 0;
				const all = {
					speed: state.speed,
					time: asTime(state.timeSeconds),
					totaltime: asTime(duration),
					percentage: duration > 0 ? (state.timeSeconds / duration) * 100 : 0,
					repeat: state.repeat,
					shuffled: state.shuffled,
					subtitleenabled: state.subtitles,
					currentsubtitle: state.subtitles ? { index: 0, language: 'eng', name: 'English' } : null,
					currentaudiostream: { index: 0, language: 'eng', name: 'Stereo' },
					position: -1,
					playlistid: playerId(),
				};
				return { result: Object.fromEntries(named.properties.map((name) => [name, all[name]])) };
			}
			case 'Player.PlayPause': {
				if (!state.playing) return { error: rpcError(-32100, 'Failed to execute method.') };
				const play =
					named.play === undefined || named.play === 'toggle' ? state.speed === 0 : named.play;
				state.speed = play ? 1 : 0;
				notify(play ? 'Player.OnPlay' : 'Player.OnPause', {
					player: { playerid: named.playerid, speed: state.speed },
				});
				return { result: { speed: state.speed } };
			}
			case 'Player.Stop': {
				const failed = needsPlayer(named);
				if (failed) return failed;
				state.playing = false;
				state.item = null;
				notify('Player.OnStop', { end: false });
				return { result: 'OK' };
			}
			case 'Player.GoTo': {
				const failed = needsPlayer(named);
				if (failed) return failed;
				state.actions.push(`Player.GoTo:${named.to}`);
				state.timeSeconds = 0;
				return { result: 'OK' };
			}
			case 'Player.Seek': {
				const failed = needsPlayer(named);
				if (failed) return failed;
				const duration = state.item.duration ?? 0;
				const value = named.value;
				if ('percentage' in value)
					state.timeSeconds = Math.round((value.percentage / 100) * duration);
				else if ('time' in value)
					state.timeSeconds =
						(value.time.hours ?? 0) * 3600 +
						(value.time.minutes ?? 0) * 60 +
						(value.time.seconds ?? 0);
				else if ('seconds' in value) state.timeSeconds += value.seconds;
				else
					state.timeSeconds +=
						{ smallforward: 30, smallbackward: -30, bigforward: 600, bigbackward: -600 }[
							value.step
						] ?? 0;
				state.timeSeconds = Math.max(0, Math.min(duration, state.timeSeconds));
				return {
					result: {
						time: asTime(state.timeSeconds),
						totaltime: asTime(duration),
						percentage: duration ? (state.timeSeconds / duration) * 100 : 0,
					},
				};
			}
			case 'Player.SetRepeat': {
				const failed = needsPlayer(named);
				if (failed) return failed;
				state.repeat = named.repeat;
				return { result: 'OK' };
			}
			case 'Player.SetShuffle': {
				const failed = needsPlayer(named);
				if (failed) return failed;
				state.shuffled = named.shuffle === 'toggle' ? !state.shuffled : named.shuffle;
				return { result: 'OK' };
			}
			case 'Player.SetSubtitle': {
				const failed = needsPlayer(named);
				if (failed) return failed;
				state.subtitles = named.subtitle === 'off' ? false : true;
				return { result: 'OK' };
			}
			case 'Player.Open': {
				const item = named.item ?? {};
				if ('playlistid' in item) {
					const list = state.playlists[item.playlistid] ?? [];
					if (list.length === 0) return { error: rpcError(-32100, 'Failed to execute method.') };
					startPlaying(list[item.position ?? 0]);
				} else if ('partymode' in item) {
					startPlaying(describe({ songid: 1 }));
				} else {
					const described = describe(item);
					if (!described) return { error: rpcError(-32602, 'Invalid params.') };
					startPlaying(described);
				}
				state.shuffled = named.options?.shuffled ?? state.shuffled;
				return { result: 'OK' };
			}
			case 'Playlist.GetItems': {
				const items = state.playlists[named.playlistid] ?? [];
				const result = { limits: { start: 0, end: items.length, total: items.length } };
				if (items.length > 0) {
					result.items = items.map((item) => {
						const out = { type: item.type, id: item.id, label: item.title };
						for (const field of named.properties ?? []) if (field in item) out[field] = item[field];
						return out;
					});
				}
				return { result };
			}
			case 'Playlist.GetProperties':
				return {
					result: Object.fromEntries(
						named.properties.map((name) => [
							name,
							name === 'size' ? (state.playlists[named.playlistid] ?? []).length : null,
						]),
					),
				};
			case 'Playlist.Add': {
				const described = describe(named.item);
				if (!described) return { error: rpcError(-32602, 'Invalid params.') };
				state.playlists[named.playlistid].push(described);
				return { result: 'OK' };
			}
			case 'Playlist.Clear':
				state.playlists[named.playlistid] = [];
				return { result: 'OK' };
			case 'VideoLibrary.GetMovies':
				return { result: listOf(library.movies, 'movies', named, 'movieid') };
			case 'VideoLibrary.GetMovieDetails':
				return details(library.movies, 'movieid', 'moviedetails', named);
			case 'VideoLibrary.GetRecentlyAddedMovies':
				return { result: recent(library.movies, 'movies', named, 'movieid') };
			case 'VideoLibrary.SetMovieDetails':
			case 'VideoLibrary.SetEpisodeDetails': {
				const [source, idKey] =
					method === 'VideoLibrary.SetMovieDetails'
						? [library.movies, 'movieid']
						: [library.episodes, 'episodeid'];
				const item = source.find((entry) => entry[idKey] === named[idKey]);
				if (!item) return { error: rpcError(-32602, 'Invalid params.') };
				for (const key of ['playcount', 'lastplayed', 'resume', 'title'])
					if (key in named) item[key] = named[key];
				return { result: 'OK' };
			}
			case 'VideoLibrary.GetTVShows':
				return { result: listOf(TVSHOWS, 'tvshows', named, 'tvshowid') };
			case 'VideoLibrary.GetTVShowDetails':
				return details(TVSHOWS, 'tvshowid', 'tvshowdetails', named);
			case 'VideoLibrary.GetEpisodes': {
				let episodes = library.episodes;
				if (named.tvshowid !== undefined && named.tvshowid !== -1)
					episodes = episodes.filter((entry) => entry.tvshowid === named.tvshowid);
				if (named.season !== undefined && named.season !== -1)
					episodes = episodes.filter((entry) => entry.season === named.season);
				return { result: listOf(episodes, 'episodes', named, 'episodeid') };
			}
			case 'VideoLibrary.GetEpisodeDetails':
				return details(library.episodes, 'episodeid', 'episodedetails', named);
			case 'VideoLibrary.GetRecentlyAddedEpisodes':
				return { result: recent(library.episodes, 'episodes', named, 'episodeid') };
			case 'VideoLibrary.GetGenres':
				return {
					result: {
						limits: { total: GENRES[named.type].length },
						genres: GENRES[named.type].map((label, index) => ({ genreid: index + 1, label })),
					},
				};
			case 'AudioLibrary.GetGenres':
				return {
					result: {
						limits: { total: GENRES.music.length },
						genres: GENRES.music.map((label, index) => ({ genreid: index + 1, label })),
					},
				};
			case 'AudioLibrary.GetAlbums':
				return { result: listOf(ALBUMS, 'albums', named, 'albumid') };
			case 'AudioLibrary.GetAlbumDetails':
				return details(ALBUMS, 'albumid', 'albumdetails', named);
			case 'AudioLibrary.GetRecentlyAddedAlbums':
				return { result: recent(ALBUMS, 'albums', named, 'albumid') };
			case 'AudioLibrary.GetArtists':
				return { result: listOf(ARTISTS, 'artists', named, 'artistid') };
			case 'AudioLibrary.GetArtistDetails':
				return details(ARTISTS, 'artistid', 'artistdetails', named);
			case 'AudioLibrary.GetSongs':
				return { result: listOf(SONGS, 'songs', named, 'songid') };
			case 'AudioLibrary.GetSongDetails':
				return details(SONGS, 'songid', 'songdetails', named);
			case 'AudioLibrary.GetRecentlyAddedSongs':
				return { result: recent(SONGS, 'songs', named, 'songid') };
			case 'VideoLibrary.RefreshMovie':
				state.actions.push(`VideoLibrary.RefreshMovie:${named.movieid}`);
				return { result: 'OK' };
			case 'Player.SetSpeed': {
				const failed = needsPlayer(named);
				if (failed) return failed;
				if (typeof named.speed === 'number') state.speed = named.speed;
				return { result: { speed: state.speed } };
			}
			case 'VideoLibrary.Scan':
				notify('VideoLibrary.OnScanStarted');
				setTimeout(() => notify('VideoLibrary.OnScanFinished'), 50);
				state.actions.push(`${method}${named.directory ? `:${named.directory}` : ''}`);
				return { result: 'OK' };
			case 'AudioLibrary.Scan':
			case 'VideoLibrary.Clean':
			case 'AudioLibrary.Clean':
				state.actions.push(method);
				return { result: 'OK' };
			case 'Addons.GetAddons': {
				let addons = library.addons;
				if (named.type && named.type !== 'unknown')
					addons = addons.filter((addon) => addon.type === named.type);
				if (named.content && named.content !== 'unknown')
					addons = addons.filter((addon) => addon.content === named.content);
				if (named.enabled !== undefined && named.enabled !== 'all')
					addons = addons.filter((addon) => addon.enabled === named.enabled);
				const listed = listOf(
					addons,
					'addons',
					{ limits: named.limits, properties: named.properties },
					'addonid',
				);
				if (listed.addons)
					listed.addons = listed.addons.map(({ label, ...addon }) => ({
						...addon,
						type: addons.find((entry) => entry.addonid === addon.addonid).type,
					}));
				return { result: listed };
			}
			case 'Addons.ExecuteAddon':
				if (!library.addons.some((addon) => addon.addonid === named.addonid && addon.enabled)) {
					return { error: rpcError(-32602, 'Invalid params.') };
				}
				state.actions.push(
					`Addons.ExecuteAddon:${named.addonid}:${JSON.stringify(named.params ?? '')}`,
				);
				return { result: 'OK' };
			case 'Addons.SetAddonEnabled': {
				const addon = library.addons.find((entry) => entry.addonid === named.addonid);
				if (!addon) return { error: rpcError(-32602, 'Invalid params.') };
				addon.enabled = named.enabled === 'toggle' ? !addon.enabled : named.enabled;
				return { result: 'OK' };
			}
			case 'Files.GetSources': {
				const sources = SOURCES[named.media] ?? [];
				return {
					result: {
						limits: { start: 0, end: sources.length, total: sources.length },
						...(sources.length ? { sources } : {}),
					},
				};
			}
			case 'Files.GetDirectory': {
				const entries = DIRECTORY[named.directory];
				if (!entries) return { error: rpcError(-32602, 'Invalid params.') };
				const listed = listOf(
					entries,
					'files',
					{ limits: named.limits, properties: named.properties },
					'file',
				);
				if (listed.files)
					listed.files = listed.files.map((entry) => ({
						...entry,
						filetype: entries.find((source) => source.file === entry.file).filetype,
					}));
				return { result: listed };
			}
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

	function handlePayload(body, transport) {
		let payload;
		try {
			payload = JSON.parse(body);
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
				const output = payload === undefined ? '' : JSON.stringify(payload);
				res.writeHead(status, {
					'Content-Type': 'application/json',
					'Content-Length': Buffer.byteLength(output),
					...headers,
				});
				res.end(output, () => {
					if (options.staleKeepAlive) req.socket.destroy();
				});
			};
			const path = (req.url ?? '').split('?')[0];
			// Control endpoints for tests; a real Kodi has none of these.
			if (path === '/_sim/state' && req.method === 'GET')
				return send(200, { ...state, wsClients: wsServer.clients.size });
			if (path === '/_sim/notify' && req.method === 'POST') {
				const { method: name, data, sender } = JSON.parse(body || '{}');
				notify(name, data, sender);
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
		library,
		notify,
		/** Starts playing a library item without going through the API, for tests. */
		play(item) {
			startPlaying(describe(item));
		},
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
