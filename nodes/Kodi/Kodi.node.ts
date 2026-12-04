import {
	NodeApiError,
	NodeConnectionTypes,
	NodeOperationError,
	type IDataObject,
	type IExecuteFunctions,
	type ILoadOptionsFunctions,
	type INodeExecutionData,
	type INodeListSearchResult,
	type INodeProperties,
	type INodePropertyOptions,
	type INodeType,
	type INodeTypeDescription,
	type JsonObject,
	type ResourceMapperField,
	type ResourceMapperFields,
} from 'n8n-workflow';
import {
	EDITOR_DISCOVERY_MAX_AGE_MS,
	KodiRpcError,
	type JsonRpcRequest,
	type JsonRpcResponse,
	type KodiService,
} from './KodiService';
import { buildParams, parseParamsJson, resultToItems, type ParamField } from './schema';
import { createKodiService, DEFAULT_TIMEOUT_MS } from './transport';
import { BUILT_IN_OPERATIONS, v5Properties } from './actions/descriptions';
import { availabilityReport, METHOD_PREFIX, operationOptions } from './actions/discovery';
import {
	actionOptions,
	fieldOptions,
	genreOptions,
	searchAddons,
	searchLibrary,
	SEARCHES,
	windowOptions,
} from './actions/lookups';
import { runOperation, type OperationContext } from './actions/operations';

const LEGACY = { '@version': [3, 4] };

const ADVANCED_OPTIONS: INodeProperties = {
	displayName: 'Options',
	name: 'options',
	type: 'collection',
	placeholder: 'Add option',
	default: {},
	options: [
		{
			displayName: 'Force Method Discovery',
			name: 'forceDiscovery',
			type: 'boolean',
			default: false,
			description:
				'Whether to ask Kodi for its methods again instead of using the answer remembered for a few minutes',
		},
		{
			displayName: 'Include Method Info',
			name: 'includeMethodInfo',
			type: 'boolean',
			default: false,
			description: 'Whether to add the description of the method to the output',
		},
		{
			displayName: 'Split Lists Into Items',
			name: 'splitItems',
			type: 'boolean',
			default: true,
			description:
				'Whether a list answered by Kodi (movies, episodes, files, add-ons, …) becomes one item per entry instead of a single item',
		},
		{
			displayName: 'Timeout (Ms)',
			name: 'timeout',
			type: 'number',
			typeOptions: {
				minValue: 1,
			},
			default: 30000,
			description: 'How long to wait for the answer of Kodi, in milliseconds',
		},
	],
};

function toMapperField(field: ParamField): ResourceMapperField {
	const mapped: ResourceMapperField = {
		id: field.name,
		displayName: field.name,
		required: field.required,
		defaultMatch: false,
		canBeUsedToMatch: false,
		display: true,
	};
	switch (field.kind) {
		case 'string':
		case 'number':
		case 'boolean':
			mapped.type = field.kind;
			break;
		case 'options':
			mapped.type = 'options';
			mapped.options = (field.enums ?? []).map((value) => ({ name: value, value }));
			break;
		case 'array':
			// No type: the text is converted by the node ("a, b" or a JSON array).
			mapped.displayName = `${field.name} (list)`;
			break;
		case 'object':
			mapped.displayName = `${field.name} (JSON)`;
			break;
		default:
			mapped.displayName = `${field.name} (text or JSON)`;
	}
	return mapped;
}

/**
 * Kodi action node: calls methods of Kodi's JSON-RPC API.
 *
 * Programmatic style because the method list and the parameters of each method are read from the
 * connected Kodi (JSONRPC.Introspect) instead of being fixed in the node.
 */
export class Kodi implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Kodi',
		name: 'kodi',
		icon: { light: 'file:Kodi.svg', dark: 'file:Kodi.dark.svg' },
		group: ['transform'],
		version: [3, 4, 5],
		defaultVersion: 5,
		subtitle:
			'={{$parameter["resource"] && $parameter["resource"] !== "advanced" ? (String($parameter["operation"]).startsWith("method:") ? String($parameter["operation"]).slice(7) : $parameter["operation"] + ": " + $parameter["resource"]) : $parameter["operation"] === "execute" ? $parameter["method"] : $parameter["operation"] === "raw" ? "Raw JSON-RPC" : "Discover methods"}}',
		description:
			'Control Kodi: what is playing, play and pause, volume, notifications, your library, and any JSON-RPC method',
		defaults: {
			name: 'Kodi',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'kodiApi',
				required: true,
			},
		],
		properties: [
			...v5Properties,
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				displayOptions: { show: LEGACY },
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
						description: 'Call a Kodi JSON-RPC method',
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
				noDataExpression: true,
			},
			{
				displayName: 'Method Category Name or ID',
				name: 'methodCategory',
				type: 'options',
				displayOptions: {
					show: {
						operation: ['execute'],
					},
				},
				typeOptions: {
					loadOptionsMethod: 'getMethodCategories',
				},
				default: '',
				description:
					'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
				noDataExpression: true,
			},
			{
				displayName: 'Method Name or ID',
				name: 'method',
				type: 'options',
				displayOptions: {
					show: {
						operation: ['execute'],
					},
				},
				typeOptions: {
					loadOptionsMethod: 'getMethods',
					loadOptionsDependsOn: ['methodCategory'],
				},
				default: '',
				description:
					'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
				noDataExpression: true,
			},
			{
				displayName: 'Specify Parameters',
				name: 'specifyParameters',
				type: 'options',
				displayOptions: {
					show: {
						operation: ['execute'],
					},
				},
				options: [
					{
						name: 'Using Fields Below',
						value: 'fields',
						description: 'One field per parameter of the selected method',
					},
					{
						name: 'Using JSON',
						value: 'json',
						description: 'A JSON object (parameters by name) or array (by position)',
					},
				],
				default: 'fields',
				noDataExpression: true,
			},
			{
				displayName: 'Parameters',
				name: 'parameters',
				type: 'resourceMapper',
				noDataExpression: true,
				default: {
					mappingMode: 'defineBelow',
					value: null,
				},
				displayOptions: {
					show: {
						operation: ['execute'],
						specifyParameters: ['fields'],
					},
				},
				typeOptions: {
					loadOptionsDependsOn: ['method'],
					resourceMapper: {
						resourceMapperMethod: 'getMethodParameters',
						mode: 'add',
						fieldWords: {
							singular: 'parameter',
							plural: 'parameters',
						},
						addAllFields: false,
						multiKeyMatch: false,
						supportAutoMap: false,
					},
				},
			},
			{
				displayName: 'Parameters (JSON)',
				name: 'parametersJson',
				type: 'json',
				displayOptions: {
					show: {
						operation: ['execute'],
						specifyParameters: ['json'],
					},
				},
				default: '{}',
				placeholder: '{ "properties": ["title", "year"], "limits": { "end": 10 } }',
				description:
					'Parameters of the method as a JSON object (by name) or a JSON array (by position). See the <a href="https://kodi.wiki/view/JSON-RPC_API">Kodi JSON-RPC documentation</a>.',
			},
			{
				displayName: 'Raw JSON-RPC',
				name: 'rawPayload',
				type: 'json',
				displayOptions: {
					show: {
						operation: ['raw'],
					},
				},
				default: '{ "jsonrpc": "2.0", "method": "JSONRPC.Ping", "id": "n8n" }',
				description:
					'JSON-RPC request to send to Kodi, or an array of requests (batch). "jsonrpc" and "ID" are added when missing.',
			},
			{ ...ADVANCED_OPTIONS, displayOptions: { show: LEGACY } },
			{
				...ADVANCED_OPTIONS,
				displayOptions: { show: { '@version': [5], resource: ['advanced'] } },
			},
		],
	};

	methods = {
		listSearch: {
			async searchMovies(this: ILoadOptionsFunctions, filter?: string, token?: string) {
				return await searchLibrary(
					await createKodiService(this),
					SEARCHES.searchMovies,
					filter,
					token,
				);
			},
			async searchTvShows(this: ILoadOptionsFunctions, filter?: string, token?: string) {
				return await searchLibrary(
					await createKodiService(this),
					SEARCHES.searchTvShows,
					filter,
					token,
				);
			},
			async searchEpisodes(this: ILoadOptionsFunctions, filter?: string, token?: string) {
				return await searchLibrary(
					await createKodiService(this),
					SEARCHES.searchEpisodes,
					filter,
					token,
				);
			},
			async searchAlbums(this: ILoadOptionsFunctions, filter?: string, token?: string) {
				return await searchLibrary(
					await createKodiService(this),
					SEARCHES.searchAlbums,
					filter,
					token,
				);
			},
			async searchArtists(this: ILoadOptionsFunctions, filter?: string, token?: string) {
				return await searchLibrary(
					await createKodiService(this),
					SEARCHES.searchArtists,
					filter,
					token,
				);
			},
			async searchSongs(this: ILoadOptionsFunctions, filter?: string, token?: string) {
				return await searchLibrary(
					await createKodiService(this),
					SEARCHES.searchSongs,
					filter,
					token,
				);
			},
			async searchAddons(
				this: ILoadOptionsFunctions,
				filter?: string,
			): Promise<INodeListSearchResult> {
				return await searchAddons(await createKodiService(this), filter);
			},
		},
		loadOptions: {
			async getOperations(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const resource = this.getCurrentNodeParameter('resource') as string;
				const builtIn = BUILT_IN_OPERATIONS[resource] ?? [];
				try {
					const kodi = await createKodiService(this);
					const introspection = await kodi.introspect(false, EDITOR_DISCOVERY_MAX_AGE_MS);
					return operationOptions(resource, builtIn, introspection, !kodi.usedFallback);
				} catch {
					return builtIn;
				}
			},
			async getFields(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const resource = this.getCurrentNodeParameter('resource') as string;
				return await fieldOptions(await createKodiService(this), resource);
			},
			async getMovieGenres(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				return await genreOptions(await createKodiService(this), 'VideoLibrary.GetGenres', {
					type: 'movie',
				});
			},
			async getTvShowGenres(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				return await genreOptions(await createKodiService(this), 'VideoLibrary.GetGenres', {
					type: 'tvshow',
				});
			},
			async getMusicGenres(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				return await genreOptions(await createKodiService(this), 'AudioLibrary.GetGenres', {});
			},
			async getWindows(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				return await windowOptions(await createKodiService(this));
			},
			async getActions(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				return await actionOptions(await createKodiService(this));
			},
			async getMethodCategories(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const all: INodePropertyOptions = {
					name: 'All',
					value: 'All',
					description: 'Show all available methods',
				};
				try {
					const kodi = await createKodiService(this);
					const categories = await kodi.getMethodsByCategory();
					return [
						all,
						...Object.keys(categories).map((category) => ({
							name: category,
							value: category,
							description: `${categories[category].length} methods available`,
						})),
					];
				} catch {
					return [all];
				}
			},

			async getMethods(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const category = this.getCurrentNodeParameter('methodCategory') as string | undefined;
				const kodi = await createKodiService(this);
				const categories = await kodi.getMethodsByCategory();
				const methods =
					!category || category === 'All'
						? Object.values(categories).flat()
						: (categories[category] ?? []);
				return methods.map((method) => ({
					name: method.name,
					value: method.name,
					description: method.description ?? '',
				}));
			},
		},
		resourceMapping: {
			async getMethodParameters(this: ILoadOptionsFunctions): Promise<ResourceMapperFields> {
				const operation = this.getCurrentNodeParameter('operation') as string | undefined;
				const method = operation?.startsWith(METHOD_PREFIX)
					? operation.slice(METHOD_PREFIX.length)
					: (this.getCurrentNodeParameter('method') as string | undefined);
				if (!method) return { fields: [] };
				const kodi = await createKodiService(this);
				const fields = await kodi.getParamFields(method);
				return {
					fields: fields.map(toMapperField),
					emptyFieldsNotice:
						fields.length === 0 ? `${method} takes no parameters (or they are unknown)` : undefined,
				};
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const version = this.getNode().typeVersion;
		const legacy = version < 4;
		let kodi: KodiService | undefined;

		for (let i = 0; i < items.length; i++) {
			try {
				kodi ??= await createKodiService(this);
				const resource =
					version >= 5 ? (this.getNodeParameter('resource', i) as string) : 'advanced';
				const operation = this.getNodeParameter('operation', i) as string;
				const options = this.getNodeParameter('options', i, {}) as IDataObject;
				const timeout = Number(options.timeout) || DEFAULT_TIMEOUT_MS;

				if (resource !== 'advanced' && operation.startsWith(METHOD_PREFIX)) {
					// a method discovered in the connected Kodi, with fields read from Kodi
					const method = operation.slice(METHOD_PREFIX.length);
					const values = this.getNodeParameter(
						'methodParameters.value',
						i,
						{},
					) as IDataObject | null;
					const params =
						values && Object.keys(values).length > 0
							? buildParams(values, await kodi.getParamFields(method))
							: undefined;
					const result = await kodi.executeMethod(method, params, timeout);
					for (const json of resultToItems(result, { split: options.splitItems !== false })) {
						returnData.push({ json: json as IDataObject, pairedItem: { item: i } });
					}
					continue;
				}

				if (resource !== 'advanced') {
					const context: OperationContext = {
						kodi,
						node: this.getNode(),
						itemIndex: i,
						timeout,
						param: <T>(name: string, fallback?: T) => this.getNodeParameter(name, i, fallback) as T,
						locator: (name: string) =>
							String(this.getNodeParameter(name, i, '', { extractValue: true }) ?? ''),
					};
					for (const json of await runOperation(context, resource, operation)) {
						returnData.push({ json, pairedItem: { item: i } });
					}
					continue;
				}
				const split = options.splitItems !== false;
				const force = options.forceDiscovery === true && i === 0;
				if (force) await kodi.introspect(true);

				let outputs: IDataObject[];

				if (operation === 'execute') {
					const method = this.getNodeParameter('method', i) as string;
					if (!method) {
						throw new NodeOperationError(this.getNode(), 'No method selected', { itemIndex: i });
					}
					const mode = this.getNodeParameter('specifyParameters', i, 'fields') as string;
					let params: unknown;
					if (mode === 'json') {
						params = parseParamsJson(this.getNodeParameter('parametersJson', i, '{}'));
					} else {
						const values = this.getNodeParameter('parameters.value', i, {}) as IDataObject | null;
						if (values && Object.keys(values).length > 0) {
							params = buildParams(values, await kodi.getParamFields(method));
						}
					}
					const result = await kodi.executeMethod(method, params, timeout);
					if (options.includeMethodInfo) {
						const info = await kodi.getMethodInfo(method);
						outputs = [{ method: { name: method, ...info }, result } as IDataObject];
					} else {
						outputs = resultToItems(result, { split, legacy }) as IDataObject[];
					}
				} else if (operation === 'raw') {
					outputs = await executeRaw.call(this, kodi, i, timeout, { split, legacy });
				} else if (operation === 'discover') {
					const methods = await kodi.discoverMethods();
					const categories = await kodi.getMethodsByCategory();
					outputs = [
						{
							totalMethods: methods.length,
							discovered: !kodi.usedFallback,
							categories: Object.keys(categories).map((category) => ({
								name: category,
								methodCount: categories[category].length,
								methods: categories[category],
							})),
							allMethods: methods,
							notifications: await kodi.getNotifications(),
							...(version >= 5
								? availabilityReport(BUILT_IN_OPERATIONS, await kodi.introspect())
								: {}),
						} as unknown as IDataObject,
					];
				} else {
					throw new NodeOperationError(this.getNode(), `Unknown operation "${operation}"`, {
						itemIndex: i,
					});
				}

				for (const json of outputs) {
					returnData.push({ json, pairedItem: { item: i } });
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				if (error instanceof KodiRpcError) {
					throw new NodeApiError(
						this.getNode(),
						{ code: error.code, message: error.message, data: error.data } as JsonObject,
						{
							message: error.message,
							description: error.data ? JSON.stringify(error.data) : undefined,
							itemIndex: i,
						},
					);
				}
				if (
					error instanceof NodeApiError ||
					(error as { httpCode?: unknown }).httpCode !== undefined
				) {
					throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
				}
				throw new NodeOperationError(this.getNode(), error as Error, {
					itemIndex: i,
					description: (error as NodeOperationError).description ?? undefined,
				});
			}
		}

		return [returnData];
	}
}

async function executeRaw(
	this: IExecuteFunctions,
	kodi: KodiService,
	itemIndex: number,
	timeout: number,
	split: { split: boolean; legacy: boolean },
): Promise<IDataObject[]> {
	let payload = this.getNodeParameter('rawPayload', itemIndex) as unknown;
	if (typeof payload === 'string') {
		try {
			payload = JSON.parse(payload);
		} catch {
			throw new NodeOperationError(this.getNode(), 'Invalid JSON in raw payload', { itemIndex });
		}
	}
	const complete = (entry: unknown, index: number): JsonRpcRequest => {
		const request = entry as Partial<JsonRpcRequest> | null;
		if (!request || typeof request !== 'object' || typeof request.method !== 'string') {
			throw new NodeOperationError(
				this.getNode(),
				'Invalid JSON-RPC request: an object with a "method" is required',
				{ itemIndex },
			);
		}
		return { ...request, jsonrpc: '2.0', method: request.method, id: request.id ?? `n8n-${index}` };
	};

	if (Array.isArray(payload)) {
		if (payload.length === 0) {
			throw new NodeOperationError(this.getNode(), 'The JSON-RPC batch is empty', { itemIndex });
		}
		// A batch answers one response per request; errors stay in the output instead of failing.
		const responses = await kodi.makeRequest<JsonRpcResponse[]>(payload.map(complete), timeout);
		return (Array.isArray(responses) ? responses : [responses]) as unknown as IDataObject[];
	}

	const result = await kodi.executeRequest(complete(payload, 0), timeout);
	return resultToItems(result, split) as IDataObject[];
}
