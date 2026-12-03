/**
 * Helpers that turn Kodi's JSON-RPC introspection (JSON Schema draft 3 flavour) into something the
 * n8n UI can show, and user input back into JSON-RPC parameters.
 */

export interface KodiSchema {
	$ref?: string;
	extends?: string | string[];
	type?: string | Array<string | KodiSchema>;
	enums?: unknown[];
	items?: KodiSchema;
	properties?: Record<string, KodiSchema>;
	description?: string;
	default?: unknown;
	[key: string]: unknown;
}

export interface KodiParam extends KodiSchema {
	name: string;
	required?: boolean;
}

export interface KodiMethodInfo {
	description?: string;
	params?: KodiParam[];
	returns?: unknown;
	permission?: string;
}

export interface KodiIntrospection {
	methods: Record<string, KodiMethodInfo>;
	notifications?: Record<string, { description?: string; params?: KodiParam[] }>;
	types?: Record<string, KodiSchema>;
}

export type FieldKind = 'string' | 'number' | 'boolean' | 'options' | 'array' | 'object' | 'any';

export interface ParamField {
	name: string;
	kind: FieldKind;
	required: boolean;
	description: string;
	/** Allowed values of a string enumeration (kind "options"), or of the items of an array. */
	enums?: string[];
	default?: unknown;
}

const MAX_DEPTH = 8;

/** Follows `$ref` and `extends` so that the returned schema carries its own `type`, `enums`, `items`. */
export function resolveSchema(
	schema: KodiSchema | undefined,
	types: Record<string, KodiSchema> = {},
	depth = 0,
): KodiSchema {
	if (!schema || depth > MAX_DEPTH) return {};
	let resolved: KodiSchema = {};
	const parents = [
		schema.$ref,
		...(Array.isArray(schema.extends) ? schema.extends : [schema.extends]),
	];
	for (const parent of parents) {
		if (typeof parent === 'string' && types[parent]) {
			resolved = { ...resolved, ...resolveSchema(types[parent], types, depth + 1) };
		}
	}
	const own: KodiSchema = { ...schema };
	delete own.$ref;
	delete own.extends;
	return { ...resolved, ...own };
}

function kindOfType(type: string, schema: KodiSchema): FieldKind {
	switch (type) {
		case 'string':
			return Array.isArray(schema.enums) && schema.enums.length > 0 ? 'options' : 'string';
		case 'integer':
		case 'number':
			return 'number';
		case 'boolean':
			return 'boolean';
		case 'array':
			return 'array';
		case 'object':
			return 'object';
		default:
			return 'any';
	}
}

/** Which input control fits a parameter. Unions of different kinds are "any" (free text, JSON accepted). */
export function fieldKind(
	schema: KodiSchema | undefined,
	types: Record<string, KodiSchema> = {},
): FieldKind {
	const resolved = resolveSchema(schema, types);
	const type = resolved.type;
	if (typeof type === 'string') return kindOfType(type, resolved);
	if (Array.isArray(type)) {
		const kinds = new Set<FieldKind>();
		for (const member of type) {
			if (typeof member === 'string') {
				if (member !== 'null') kinds.add(kindOfType(member, resolved));
			} else {
				const memberSchema = resolveSchema(member, types);
				if (memberSchema.type !== 'null') kinds.add(fieldKind(memberSchema, types));
			}
		}
		if (kinds.size === 1) {
			const [only] = [...kinds];
			// The allowed values of an "options" union differ per member: keep it free text.
			return only === 'options' ? 'string' : only;
		}
	}
	return 'any';
}

function stringEnums(schema: KodiSchema): string[] | undefined {
	if (!Array.isArray(schema.enums)) return undefined;
	const values = schema.enums.filter((value): value is string => typeof value === 'string');
	return values.length > 0 ? values : undefined;
}

/** The parameters of a method in the order Kodi declares them. */
export function describeParams(
	method: KodiMethodInfo | undefined,
	types: Record<string, KodiSchema> = {},
): ParamField[] {
	const fields: ParamField[] = [];
	for (const param of method?.params ?? []) {
		if (!param || typeof param.name !== 'string') continue;
		const resolved = resolveSchema(param, types);
		const kind = fieldKind(param, types);
		let enums: string[] | undefined;
		if (kind === 'options') enums = stringEnums(resolved);
		if (kind === 'array') enums = stringEnums(resolveSchema(resolved.items, types));
		fields.push({
			name: param.name,
			kind,
			required: param.required === true,
			description: typeof resolved.description === 'string' ? resolved.description : '',
			enums,
			default: resolved.default,
		});
	}
	return fields;
}

function parseJson(text: string): { ok: boolean; value?: unknown } {
	try {
		return { ok: true, value: JSON.parse(text) };
	} catch {
		return { ok: false };
	}
}

/**
 * Converts what a user typed into a field to the JSON value Kodi expects.
 * Throws an Error with a readable message when the value cannot be used.
 */
export function coerceValue(value: unknown, field: Pick<ParamField, 'name' | 'kind'>): unknown {
	if (typeof value !== 'string') return value;
	const text = value.trim();
	switch (field.kind) {
		case 'string':
		case 'options':
			return value;
		case 'number': {
			const parsed = Number(text);
			if (text === '' || Number.isNaN(parsed)) {
				throw new Error(`Parameter "${field.name}" must be a number, got "${value}"`);
			}
			return parsed;
		}
		case 'boolean':
			if (/^(true|1|yes|on)$/i.test(text)) return true;
			if (/^(false|0|no|off)$/i.test(text)) return false;
			throw new Error(`Parameter "${field.name}" must be true or false, got "${value}"`);
		case 'array': {
			const parsed = parseJson(text);
			if (parsed.ok && Array.isArray(parsed.value)) return parsed.value;
			if (text.startsWith('[')) {
				throw new Error(`Parameter "${field.name}" is not a valid JSON array`);
			}
			// Convenience: "title, year, rating" for the many "properties" parameters.
			return text
				.split(',')
				.map((entry) => entry.trim())
				.filter((entry) => entry !== '');
		}
		case 'object': {
			const parsed = parseJson(text);
			if (parsed.ok && typeof parsed.value === 'object' && parsed.value !== null)
				return parsed.value;
			throw new Error(`Parameter "${field.name}" must be a JSON object`);
		}
		default: {
			const parsed = parseJson(text);
			return parsed.ok ? parsed.value : value;
		}
	}
}

/**
 * Builds the named `params` object of a call from field values.
 * Unset values (null, undefined, empty text) are left out so that Kodi applies its defaults.
 */
export function buildParams(
	values: Record<string, unknown>,
	fields: ParamField[],
): Record<string, unknown> | undefined {
	const known = new Map(fields.map((field) => [field.name, field]));
	const params: Record<string, unknown> = {};
	for (const [name, raw] of Object.entries(values)) {
		if (raw === null || raw === undefined) continue;
		if (typeof raw === 'string' && raw.trim() === '') continue;
		params[name] = coerceValue(raw, known.get(name) ?? { name, kind: 'any' });
	}
	const missing = fields.filter((field) => field.required && !(field.name in params));
	if (missing.length > 0) {
		throw new Error(
			`Missing required parameter${missing.length > 1 ? 's' : ''}: ${missing.map((f) => f.name).join(', ')}`,
		);
	}
	return Object.keys(params).length > 0 ? params : undefined;
}

/** Accepts the "JSON" way of giving parameters: an object (by name), an array (by position) or nothing. */
export function parseParamsJson(input: unknown): Record<string, unknown> | unknown[] | undefined {
	let value = input;
	if (typeof value === 'string') {
		if (value.trim() === '') return undefined;
		const parsed = parseJson(value);
		if (!parsed.ok) throw new Error('Parameters are not valid JSON');
		value = parsed.value;
	}
	if (value === null || value === undefined) return undefined;
	if (Array.isArray(value)) return value.length > 0 ? value : undefined;
	if (typeof value === 'object') {
		const object = value as Record<string, unknown>;
		return Object.keys(object).length > 0 ? object : undefined;
	}
	throw new Error('Parameters must be a JSON object (by name) or a JSON array (by position)');
}

const LEGACY_LIST_KEYS = ['movies', 'tvshows', 'albums', 'artists', 'songs'];

function asItem(value: unknown): Record<string, unknown> {
	if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
		return value as Record<string, unknown>;
	}
	return { value };
}

/**
 * Turns a JSON-RPC result into n8n items.
 *
 * Kodi list methods answer `{ limits: {...}, <name>: [...] }`. With `split` every list entry becomes
 * one item; `legacy` keeps the behaviour of node version 3, which only knew five list names.
 */
export function resultToItems(
	result: unknown,
	options: { split?: boolean; legacy?: boolean } = {},
): Array<Record<string, unknown>> {
	const split = options.split !== false;
	if (Array.isArray(result)) {
		return split ? result.map(asItem) : [{ result }];
	}
	if (result === null || typeof result !== 'object') {
		return [{ result }];
	}
	const object = result as Record<string, unknown>;
	if (!split) return [object];
	if (options.legacy) {
		const key = LEGACY_LIST_KEYS.find((name) => Array.isArray(object[name]));
		return key ? (object[key] as unknown[]).map(asItem) : [object];
	}
	const keys = Object.keys(object).filter((key) => key !== 'limits');
	if ('limits' in object && keys.length === 0) return [];
	if (keys.length === 1 && Array.isArray(object[keys[0]])) {
		return (object[keys[0]] as unknown[]).map(asItem);
	}
	return [object];
}
