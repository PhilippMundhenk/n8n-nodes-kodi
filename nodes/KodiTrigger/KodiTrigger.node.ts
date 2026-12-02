import {
	NodeConnectionTypes,
	NodeOperationError,
	sleep,
	type IDataObject,
	type ILoadOptionsFunctions,
	type INodePropertyOptions,
	type INodeType,
	type INodeTypeDescription,
	type ITriggerFunctions,
	type ITriggerResponse,
} from 'n8n-workflow';
import { normaliseHost, type KodiCredentials } from '../Kodi/KodiService';
import { createKodiService, CREDENTIAL_NAME } from '../Kodi/transport';
import { parseNotification, wantsEvent } from './notifications';

const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 60000;

/**
 * Kodi trigger node: starts a workflow when Kodi announces something (playback started, library
 * scan finished, volume changed, …). Kodi sends these notifications only over its WebSocket/TCP
 * interface (port 9090), not over HTTP.
 */
export class KodiTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Kodi Trigger',
		name: 'kodiTrigger',
		icon: { light: 'file:../Kodi/Kodi.svg', dark: 'file:../Kodi/Kodi.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle:
			'={{($parameter["events"] || []).length ? $parameter["events"].join(", ") : "All events"}}',
		description:
			'Starts the workflow when Kodi sends a notification, such as playback or library events',
		defaults: {
			name: 'Kodi Trigger',
		},
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'kodiApi',
				required: true,
			},
		],
		properties: [
			{
				displayName:
					'Kodi sends notifications over its WebSocket port. Enable "Allow remote control from applications on other systems" in Kodi (Settings → Services → Control).',
				name: 'notice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Event Names or IDs',
				name: 'events',
				type: 'multiOptions',
				typeOptions: {
					loadOptionsMethod: 'getNotifications',
				},
				default: [],
				description:
					'Notifications to react to; leave empty for all. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
			{
				displayName: 'WebSocket Port',
				name: 'port',
				type: 'number',
				default: 9090,
				description:
					'Port of the WebSocket interface of Kodi (9090 unless changed in advancedsettings.xml)',
			},
		],
	};

	methods = {
		loadOptions: {
			async getNotifications(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const kodi = await createKodiService(this);
				return (await kodi.getNotifications()).map((notification) => ({
					name: notification.name,
					value: notification.name,
					description: notification.description,
				}));
			},
		},
	};

	async trigger(this: ITriggerFunctions): Promise<ITriggerResponse> {
		const credentials = (await this.getCredentials(CREDENTIAL_NAME)) as unknown as KodiCredentials;
		const events = this.getNodeParameter('events', []) as string[];
		const port = (this.getNodeParameter('port', 9090) as number) || 9090;
		const host = normaliseHost(credentials.host);
		if (!host) {
			throw new NodeOperationError(this.getNode(), 'No Kodi host configured in the credentials');
		}
		if (typeof WebSocket === 'undefined') {
			throw new NodeOperationError(
				this.getNode(),
				'The Kodi Trigger needs the built-in WebSocket client of Node.js 22 or newer',
			);
		}
		const url = `ws://${host}:${port}/jsonrpc`;

		let socket: WebSocket | undefined;
		let stopped = false;

		/** Opens one connection; resolves with true when it had been open, false when it never opened. */
		const listenOnce = (onOpen: () => void) =>
			new Promise<boolean>((resolve) => {
				let opened = false;
				const current = new WebSocket(url);
				socket = current;
				current.addEventListener('open', () => {
					opened = true;
					onOpen();
				});
				current.addEventListener('message', (message) => {
					const notification = parseNotification(message.data);
					if (!notification || !wantsEvent(events, notification.event)) return;
					this.emit([this.helpers.returnJsonArray([notification as unknown as IDataObject])]);
				});
				current.addEventListener('error', () => {
					// Usually a "close" event follows, but Node.js 22 sends none when connecting fails.
					resolve(opened);
				});
				current.addEventListener('close', () => resolve(opened));
			});

		/** Keeps a connection open until the workflow is deactivated, waiting longer after each failure. */
		const listenForever = async (first: Promise<boolean>) => {
			let retryMs = FIRST_RETRY_MS;
			let wasOpen = await first;
			while (!stopped) {
				if (wasOpen) retryMs = FIRST_RETRY_MS;
				this.logger.warn(`Kodi Trigger: no connection to ${url}, trying again in ${retryMs} ms`);
				await sleep(retryMs);
				if (stopped) break;
				retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
				wasOpen = await listenOnce(() => {});
			}
		};

		const closeFunction = async () => {
			stopped = true;
			socket?.close();
		};

		if (this.getMode() === 'manual') {
			// While testing in the editor a wrong host or a closed port should be reported at once.
			let first: Promise<boolean> | undefined;
			const opened = await new Promise<boolean>((resolve) => {
				first = listenOnce(() => resolve(true));
				void first.then((wasOpen) => resolve(wasOpen));
			});
			if (!opened) {
				stopped = true;
				throw new NodeOperationError(
					this.getNode(),
					`Could not connect to the Kodi WebSocket at ${url}`,
					{
						description:
							'Check that "Allow remote control from applications on other systems" is enabled in Kodi and that the port is reachable from n8n.',
					},
				);
			}
			void listenForever(first as unknown as Promise<boolean>);
		} else {
			void listenForever(listenOnce(() => {}));
		}

		return { closeFunction };
	}
}
