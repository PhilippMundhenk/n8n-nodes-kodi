import { describe, expect, it } from 'vitest';
import {
	buildParams,
	coerceValue,
	describeParams,
	fieldKind,
	parseParamsJson,
	resolveSchema,
	resultToItems,
	type KodiSchema,
} from '../nodes/Kodi/schema';

const types: Record<string, KodiSchema> = {
	'Player.Id': { type: 'integer', minimum: 0 },
	'Global.Toggle': { type: [{ type: 'boolean' }, { type: 'string', enums: ['toggle'] }] },
	'Item.Fields.Base': { type: 'array', items: { type: 'string' } },
	'Video.Fields.Movie': {
		extends: 'Item.Fields.Base',
		items: { type: 'string', enums: ['title', 'year'] },
	},
	'Property.Name': { type: 'string', enums: ['volume', 'muted'] },
	Loop: { $ref: 'Loop' },
};

describe('resolveSchema', () => {
	it('follows $ref and extends, own keys win', () => {
		expect(resolveSchema({ $ref: 'Player.Id', description: 'x' }, types)).toEqual({
			type: 'integer',
			minimum: 0,
			description: 'x',
		});
		expect(resolveSchema({ $ref: 'Video.Fields.Movie' }, types)).toMatchObject({
			type: 'array',
			items: { enums: ['title', 'year'] },
		});
	});

	it('survives unknown and circular references', () => {
		expect(resolveSchema({ $ref: 'Nope' }, types)).toEqual({});
		expect(resolveSchema({ $ref: 'Loop' }, types)).toEqual({});
		expect(resolveSchema(undefined)).toEqual({});
	});
});

describe('fieldKind', () => {
	it.each([
		[{ type: 'string' }, 'string'],
		[{ type: 'string', enums: ['a'] }, 'options'],
		[{ type: 'integer' }, 'number'],
		[{ type: 'number' }, 'number'],
		[{ type: 'boolean' }, 'boolean'],
		[{ type: 'array' }, 'array'],
		[{ type: 'object' }, 'object'],
		[{ type: 'any' }, 'any'],
		[{}, 'any'],
		[{ $ref: 'Player.Id' }, 'number'],
		[{ $ref: 'Video.Fields.Movie' }, 'array'],
		[{ $ref: 'Global.Toggle' }, 'any'],
		[{ type: [{ type: 'null' }, { type: 'integer' }] }, 'number'],
		[{ type: ['null', 'string'] }, 'string'],
		[{ type: [{ type: 'string', enums: ['a'] }, { type: 'string' }] }, 'any'],
		[
			{
				type: [
					{ type: 'string', enums: ['a'] },
					{ type: 'string', enums: ['b'] },
				],
			},
			'string',
		],
		[{ type: [{ type: 'object' }, { type: 'object' }] }, 'object'],
	] as Array<[KodiSchema, string]>)('%j is %s', (schema, kind) => {
		expect(fieldKind(schema, types)).toBe(kind);
	});
});

describe('describeParams', () => {
	it('lists parameters with kind, required flag and allowed values', () => {
		const fields = describeParams(
			{
				params: [
					{ name: 'playerid', required: true, $ref: 'Player.Id' },
					{ name: 'properties', $ref: 'Video.Fields.Movie' },
					{ name: 'name', $ref: 'Property.Name', description: 'which one' },
					{ name: 'play', $ref: 'Global.Toggle', default: 'toggle' },
					{ nameless: true } as never,
				],
			},
			types,
		);
		expect(fields).toEqual([
			{
				name: 'playerid',
				kind: 'number',
				required: true,
				description: '',
				enums: undefined,
				default: undefined,
			},
			{
				name: 'properties',
				kind: 'array',
				required: false,
				description: '',
				enums: ['title', 'year'],
				default: undefined,
			},
			{
				name: 'name',
				kind: 'options',
				required: false,
				description: 'which one',
				enums: ['volume', 'muted'],
				default: undefined,
			},
			{
				name: 'play',
				kind: 'any',
				required: false,
				description: '',
				enums: undefined,
				default: 'toggle',
			},
		]);
		expect(describeParams(undefined)).toEqual([]);
		expect(describeParams({})).toEqual([]);
	});
});

describe('coerceValue', () => {
	const as = (kind: Parameters<typeof coerceValue>[1]['kind'], value: unknown) =>
		coerceValue(value, { name: 'p', kind });

	it('keeps non-text values', () => {
		expect(as('number', 5)).toBe(5);
		expect(as('array', ['a'])).toEqual(['a']);
		expect(as('string', false)).toBe(false);
	});

	it('converts text', () => {
		expect(as('string', ' a ')).toBe(' a ');
		expect(as('options', 'info')).toBe('info');
		expect(as('number', ' 42 ')).toBe(42);
		expect(as('boolean', 'TRUE')).toBe(true);
		expect(as('boolean', 'off')).toBe(false);
		expect(as('array', '["title","year"]')).toEqual(['title', 'year']);
		expect(as('array', 'title, year,')).toEqual(['title', 'year']);
		expect(as('object', '{"end":2}')).toEqual({ end: 2 });
		expect(as('any', '50')).toBe(50);
		expect(as('any', 'true')).toBe(true);
		expect(as('any', 'toggle')).toBe('toggle');
		expect(as('any', '{"file":"/a.mkv"}')).toEqual({ file: '/a.mkv' });
	});

	it('rejects text that does not fit', () => {
		expect(() => as('number', 'loud')).toThrow('Parameter "p" must be a number');
		expect(() => as('number', '')).toThrow('must be a number');
		expect(() => as('boolean', 'maybe')).toThrow('must be true or false');
		expect(() => as('array', '[1,')).toThrow('not a valid JSON array');
		expect(() => as('object', 'x')).toThrow('must be a JSON object');
		expect(() => as('object', '5')).toThrow('must be a JSON object');
	});
});

describe('buildParams', () => {
	const fields = describeParams(
		{
			params: [
				{ name: 'title', required: true, type: 'string' },
				{ name: 'displaytime', type: 'integer' },
				{ name: 'properties', $ref: 'Video.Fields.Movie' },
			],
		},
		types,
	);

	it('drops unset values and converts the rest', () => {
		expect(
			buildParams(
				{ title: 'Hi', displaytime: '2000', properties: 'title,year', extra: null },
				fields,
			),
		).toEqual({ title: 'Hi', displaytime: 2000, properties: ['title', 'year'] });
		expect(buildParams({ title: 'Hi', displaytime: '  ', properties: undefined }, fields)).toEqual({
			title: 'Hi',
		});
	});

	it('passes unknown parameters through (JSON when it parses)', () => {
		expect(buildParams({ title: 'x', future: '[1]' }, fields)).toEqual({ title: 'x', future: [1] });
	});

	it('names missing required parameters', () => {
		expect(() => buildParams({ displaytime: 1 }, fields)).toThrow(
			'Missing required parameter: title',
		);
		const two = describeParams({
			params: [
				{ name: 'a', required: true },
				{ name: 'b', required: true },
			],
		});
		expect(() => buildParams({}, two)).toThrow('Missing required parameters: a, b');
	});

	it('returns undefined when nothing is set', () => {
		expect(buildParams({ a: null, b: '' }, [])).toBeUndefined();
	});
});

describe('parseParamsJson', () => {
	it('accepts objects, arrays, text and nothing', () => {
		expect(parseParamsJson('{"volume": 50}')).toEqual({ volume: 50 });
		expect(parseParamsJson({ volume: 50 })).toEqual({ volume: 50 });
		expect(parseParamsJson('[1, "a"]')).toEqual([1, 'a']);
		expect(parseParamsJson('{}')).toBeUndefined();
		expect(parseParamsJson([])).toBeUndefined();
		expect(parseParamsJson('  ')).toBeUndefined();
		expect(parseParamsJson(null)).toBeUndefined();
		expect(parseParamsJson(undefined)).toBeUndefined();
	});

	it('rejects everything else', () => {
		expect(() => parseParamsJson('{volume}')).toThrow('not valid JSON');
		expect(() => parseParamsJson('5')).toThrow('must be a JSON object');
		expect(() => parseParamsJson(true)).toThrow('must be a JSON object');
	});
});

describe('resultToItems', () => {
	const movies = {
		limits: { start: 0, end: 2, total: 2 },
		movies: [{ movieid: 1 }, { movieid: 2 }],
	};
	const episodes = { limits: { total: 1 }, episodes: [{ episodeid: 1 }] };

	it('splits any Kodi list', () => {
		expect(resultToItems(movies)).toEqual([{ movieid: 1 }, { movieid: 2 }]);
		expect(resultToItems(episodes)).toEqual([{ episodeid: 1 }]);
		expect(resultToItems([{ playerid: 1 }, 'x'])).toEqual([{ playerid: 1 }, { value: 'x' }]);
		expect(resultToItems({ sources: ['a', 'b'] })).toEqual([{ value: 'a' }, { value: 'b' }]);
	});

	it('gives no items for an empty list', () => {
		expect(resultToItems({ limits: { start: 0, end: 0, total: 0 } })).toEqual([]);
		expect(resultToItems([])).toEqual([]);
	});

	it('keeps other answers whole', () => {
		expect(resultToItems('OK')).toEqual([{ result: 'OK' }]);
		expect(resultToItems(null)).toEqual([{ result: null }]);
		expect(resultToItems(55)).toEqual([{ result: 55 }]);
		expect(resultToItems({ volume: 5, muted: false })).toEqual([{ volume: 5, muted: false }]);
		expect(resultToItems({ a: [1], b: [2] })).toEqual([{ a: [1], b: [2] }]);
	});

	it('does not split when asked not to', () => {
		expect(resultToItems(movies, { split: false })).toEqual([movies]);
		expect(resultToItems([1, 2], { split: false })).toEqual([{ result: [1, 2] }]);
	});

	it('legacy mode knows only the five list names of node version 3', () => {
		expect(resultToItems(movies, { legacy: true })).toEqual([{ movieid: 1 }, { movieid: 2 }]);
		expect(resultToItems(episodes, { legacy: true })).toEqual([episodes]);
	});
});
