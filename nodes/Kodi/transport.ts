import type {
	IAllExecuteFunctions,
	ICredentialDataDecryptedObject,
	IHttpRequestOptions,
} from 'n8n-workflow';
import { KodiService, type KodiCredentials, type KodiTransport } from './KodiService';

export const CREDENTIAL_NAME = 'kodiApi';

export const DEFAULT_TIMEOUT_MS = 30000;

type RequestContext = Pick<IAllExecuteFunctions, 'helpers' | 'getCredentials'>;

/** HTTP POST through n8n's request helper, which adds the Basic auth of the credential. */
export function createTransport(context: RequestContext): KodiTransport {
	return async (url, body, timeoutMs) => {
		const options: IHttpRequestOptions = {
			method: 'POST',
			url,
			body: body as IHttpRequestOptions['body'],
			json: true,
			timeout: timeoutMs ?? DEFAULT_TIMEOUT_MS,
			headers: {
				'Content-Type': 'application/json',
				// Kodi's web server drops idle keep-alive connections without notice; the next request on
				// such a connection fails ("socket hang up"). Use a fresh connection for every request.
				Connection: 'close',
			},
		};
		return await context.helpers.httpRequestWithAuthentication.call(
			context as IAllExecuteFunctions,
			CREDENTIAL_NAME,
			options,
		);
	};
}

export async function createKodiService(context: RequestContext): Promise<KodiService> {
	const credentials = (await context.getCredentials(
		CREDENTIAL_NAME,
	)) as ICredentialDataDecryptedObject as unknown as KodiCredentials;
	return new KodiService(credentials, createTransport(context));
}
