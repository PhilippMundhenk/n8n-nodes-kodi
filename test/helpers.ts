import { sleep } from 'n8n-workflow';
import type {
	ICredentialDataDecryptedObject,
	IDataObject,
	IExecuteFunctions,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	ITriggerFunctions,
} from 'n8n-workflow';

export type Params = Record<string, unknown>;

/** What n8n's httpRequestWithAuthentication does for the Kodi credential: JSON POST with Basic auth. */
export function httpHelper(
	credentials: ICredentialDataDecryptedObject,
	seen: IHttpRequestOptions[] = [],
) {
	return async function (_name: string, options: IHttpRequestOptions): Promise<unknown> {
		seen.push(options);
		const headers: Record<string, string> = { ...(options.headers as Record<string, string>) };
		const auth = Buffer.from(`${credentials.username ?? ''}:${credentials.password ?? ''}`);
		headers.Authorization = `Basic ${auth.toString('base64')}`;
		const response = await fetch(options.url, {
			method: options.method,
			headers,
			body: JSON.stringify(options.body),
			signal: AbortSignal.timeout(options.timeout ?? 10000),
		});
		if (!response.ok) {
			throw Object.assign(new Error(`Request failed with status code ${response.status}`), {
				httpCode: String(response.status),
			});
		}
		return await response.json();
	};
}

function lookup(source: Params, path: string): unknown {
	let current: unknown = source;
	for (const part of path.split('.')) {
		if (current === null || typeof current !== 'object') return undefined;
		current = (current as Params)[part];
	}
	return current;
}

const node = (typeVersion: number) => ({
	id: 'test-node',
	name: 'Kodi',
	type: 'n8n-nodes-kodi.kodi',
	typeVersion,
	position: [0, 0] as [number, number],
	parameters: {},
});

export interface ExecuteSetup {
	credentials: ICredentialDataDecryptedObject;
	/** Node parameters, or one set per input item. */
	params: Params | Params[];
	items?: IDataObject[];
	typeVersion?: number;
	continueOnFail?: boolean;
	seen?: IHttpRequestOptions[];
}

export function executeContext(setup: ExecuteSetup): IExecuteFunctions {
	const items: INodeExecutionData[] = (setup.items ?? [{}]).map((json) => ({ json }));
	const paramsFor = (index: number) =>
		Array.isArray(setup.params) ? setup.params[index] : setup.params;
	return {
		getInputData: () => items,
		getNode: () => node(setup.typeVersion ?? 4),
		getCredentials: async () => setup.credentials,
		continueOnFail: () => setup.continueOnFail === true,
		getNodeParameter: (
			name: string,
			index: number,
			fallback?: unknown,
			options?: { extractValue?: boolean },
		) => {
			const value = lookup(paramsFor(index), name);
			if (value === undefined) return fallback;
			if (
				options?.extractValue &&
				value !== null &&
				typeof value === 'object' &&
				'value' in value
			) {
				return (value as { value: unknown }).value;
			}
			return value;
		},
		helpers: { httpRequestWithAuthentication: httpHelper(setup.credentials, setup.seen) },
	} as unknown as IExecuteFunctions;
}

export function loadOptionsContext(
	credentials: ICredentialDataDecryptedObject,
	current: Params = {},
): ILoadOptionsFunctions {
	return {
		getCredentials: async () => credentials,
		getCurrentNodeParameter: (name: string) => current[name],
		helpers: { httpRequestWithAuthentication: httpHelper(credentials) },
	} as unknown as ILoadOptionsFunctions;
}

export interface TriggerSetup {
	credentials: ICredentialDataDecryptedObject;
	params: Params;
	mode?: 'manual' | 'trigger';
}

export function triggerContext(setup: TriggerSetup) {
	const emitted: IDataObject[] = [];
	const warnings: string[] = [];
	const context = {
		getCredentials: async () => setup.credentials,
		getNode: () => ({ ...node(1), name: 'Kodi Trigger', type: 'n8n-nodes-kodi.kodiTrigger' }),
		getMode: () => setup.mode ?? 'trigger',
		getNodeParameter: (name: string, fallback?: unknown) => {
			const value = lookup(setup.params, name);
			return value === undefined ? fallback : value;
		},
		emit: (data: INodeExecutionData[][]) => {
			for (const item of data[0]) emitted.push(item.json);
		},
		logger: {
			warn: (message: string) => warnings.push(message),
			info() {},
			debug() {},
			error() {},
		},
		helpers: {
			returnJsonArray: (data: IDataObject[]) => data.map((json) => ({ json })),
			httpRequestWithAuthentication: httpHelper(setup.credentials),
		},
	} as unknown as ITriggerFunctions;
	return { context, emitted, warnings };
}

/** Polls until the check holds; fails after the timeout. */
export async function waitFor(check: () => boolean, what: string, timeoutMs = 5000): Promise<void> {
	const end = Date.now() + timeoutMs;
	while (!check()) {
		if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
		await sleep(20);
	}
}
