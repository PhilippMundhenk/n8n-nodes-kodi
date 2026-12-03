import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class KodiApi implements ICredentialType {
	name = 'kodiApi';

	displayName = 'Kodi API';

	icon: Icon = { light: 'file:../nodes/Kodi/Kodi.svg', dark: 'file:../nodes/Kodi/Kodi.dark.svg' };

	documentationUrl = 'https://github.com/PhilippMundhenk/n8n-nodes-kodi#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'Host',
			name: 'host',
			type: 'string',
			required: true,
			default: '',
			placeholder: 'kodi.local',
			description: 'Host name or IP address of the Kodi device, without protocol and port',
		},
		{
			displayName: 'Port',
			name: 'port',
			type: 'number',
			default: 8080,
			description:
				'Port of the Kodi web server (Settings → Services → Control → Allow remote control via HTTP)',
		},
		{
			displayName: 'Use HTTPS',
			name: 'ssl',
			type: 'boolean',
			default: false,
			description:
				'Whether to connect with HTTPS (Kodi web server with SSL enabled, or a reverse proxy)',
		},
		{
			displayName: 'User Name',
			name: 'username',
			type: 'string',
			default: '',
		},
		{
			displayName: 'Password',
			name: 'password',
			type: 'string',
			typeOptions: {
				password: true,
			},
			default: '',
		},
		{
			displayName: 'Enable Method Discovery',
			name: 'enableDiscovery',
			type: 'boolean',
			default: true,
			description:
				'Whether to ask Kodi for its methods, parameters and notifications (JSONRPC.Introspect). When off, a built-in list of common methods is used.',
		},
		{
			displayName: 'Discovery Timeout (Ms)',
			name: 'discoveryTimeout',
			type: 'number',
			default: 5000,
			description: 'How long to wait for the discovery answer, in milliseconds',
			displayOptions: {
				show: {
					enableDiscovery: [true],
				},
			},
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			auth: {
				username: '={{$credentials.username}}',
				password: '={{$credentials.password}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL:
				'={{$credentials.ssl ? "https" : "http"}}://{{$credentials.host}}:{{$credentials.port}}',
			url: '/jsonrpc',
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
			},
			body: {
				jsonrpc: '2.0',
				method: 'JSONRPC.Ping',
				id: 'n8n-credential-test',
			},
			json: true,
		},
	};
}
