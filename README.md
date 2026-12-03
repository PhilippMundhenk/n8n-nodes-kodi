# n8n-nodes-kodi

<img src="nodes/Kodi/Kodi.svg" alt="" width="96" align="right">

[n8n](https://n8n.io) community nodes for the [Kodi](https://kodi.tv) media center.

- **Kodi**: call any method of Kodi's [JSON-RPC API](https://kodi.wiki/view/JSON-RPC_API): scan the
  library, list movies, control playback, show a notification on the TV, set the volume, shut the box
  down. The methods and their parameters are read from your Kodi, so the node offers what your version can do.
- **Kodi Trigger**: start a workflow when something happens in Kodi: playback started or stopped, a
  library scan finished, the volume changed, the system goes to sleep.

Not affiliated with the Kodi project or the XBMC Foundation.

## Installation

In n8n: **Settings → Community Nodes → Install**, package name `n8n-nodes-kodi`
([n8n documentation](https://docs.n8n.io/integrations/community-nodes/installation/)).

## Preparing Kodi

In Kodi under **Settings → Services → Control**:

| Setting | Needed for |
|---|---|
| *Allow remote control via HTTP*, with port, user name and password | the Kodi node |
| *Allow remote control from applications on other systems* | the Kodi Trigger (WebSocket, port 9090) |

## Credentials

| Field | Meaning |
|---|---|
| Host | Host name or IP address of the Kodi device |
| Port | Port of the web server, `8080` by default |
| Use HTTPS | For a web server with SSL or a reverse proxy in front of Kodi |
| User Name, Password | As set in Kodi; leave empty if Kodi asks for none |
| Enable Method Discovery | Ask Kodi for its methods (`JSONRPC.Introspect`). When off, or when Kodi does not answer, a built-in list of about 50 common methods is used |
| Discovery Timeout | How long to wait for that answer |

*Test* in the credential dialog sends a `JSONRPC.Ping`.

## Kodi

### Execute Method

1. Choose a **Method Category** (`Player`, `VideoLibrary`, …, or *All*) and a **Method**.
2. Fill in the parameters under **Values to Send**: one field per parameter of the method. Leave optional
   ones empty (or remove them) to use Kodi's defaults.

| Kind of parameter | What to enter | Example |
|---|---|---|
| text, number, switch, choice | the value | `Hello`, `50` |
| list | values separated by commas, or a JSON array | `title, year, rating` |
| JSON | a JSON object | `{ "start": 0, "end": 10 }` |
| text or JSON (several types allowed) | a plain value or JSON | `toggle`, `{ "file": "/media/film.mkv" }` |

With **Specify Parameters → Using JSON** all parameters are one JSON object (by name) or array (by
position), which is handy with expressions:

```json
{ "title": "n8n", "message": "{{ $json.title }} is ready", "displaytime": 8000 }
```

Lists that Kodi returns become one n8n item per entry: `VideoLibrary.GetMovies` with three movies gives
three items. Other answers are one item; a plain value such as `"OK"` arrives as `{ "result": "OK" }`.

Options:

| Option | Meaning |
|---|---|
| Split Lists Into Items | Switch off to get the answer of Kodi as one item, including `limits` |
| Include Method Info | Adds Kodi's description of the method to the output |
| Force Method Discovery | Asks Kodi for its methods again; they are otherwise remembered for five minutes |
| Timeout | How long to wait for Kodi, 30 seconds by default |

The node runs once per input item, so *Get movies → Kodi* can act on every movie.

### Raw JSON-RPC

Sends a request as you write it. `jsonrpc` and `id` are added when missing. An array is sent as a batch;
the output then has one item per answer, errors included.

```json
{ "method": "Application.SetVolume", "params": { "volume": 50 } }
```

### Discover Methods

Returns the methods of the connected Kodi by category, with parameters, plus its notifications.

### Examples

| Goal | Method | Parameters |
|---|---|---|
| Message on the TV | `GUI.ShowNotification` | title, message |
| Update the library after a download | `VideoLibrary.Scan` | none |
| Unwatched movies | `VideoLibrary.GetMovies` | properties `title, playcount`; filter `{ "field": "playcount", "operator": "is", "value": "0" }` |
| Pause | `Player.PlayPause` | playerid `1` |
| Play a file | `Player.Open` | item `{ "file": "/media/film.mkv" }` |

## Kodi Trigger

Choose the **Events** to react to, or none for all. Each notification starts the workflow with one item:

```json
{
  "event": "Player.OnPlay",
  "sender": "xbmc",
  "data": { "item": { "id": 2, "type": "movie" }, "player": { "playerid": 1, "speed": 1 } }
}
```

The trigger keeps a WebSocket connection to Kodi (port 9090, changeable in the node) and reconnects when
Kodi restarts, waiting between one second and one minute between attempts. Events that happen while
Kodi or n8n is unreachable are not delivered later. Kodi's WebSocket has no password: restrict it with
your firewall if needed. Requires n8n on Node.js 22 or newer.

## Compatibility

| | |
|---|---|
| n8n | developed and tested with n8n 2.x |
| Kodi | JSON-RPC API v9 and later (Kodi 18 "Leia" and newer) |

Workflows built with version 0.3 keep working: their nodes stay on node version 3. Newly added nodes use
version 4, which splits every list into items (see the [changelog](CHANGELOG.md)).

## Development

```bash
npm ci
npm run lint && npm run build
npm test                 # unit tests against the built-in Kodi simulator
npm run sim              # the simulator alone: JSON-RPC on :8080, notifications on :9090
N8N_BIN=/path/to/n8n npm run test:e2e   # runs workflows in a real n8n against the simulator
```

`npm run dev` starts n8n with the nodes loaded and rebuilds on change. The simulator
(`test/simulator`) is written from the public API documentation and contains no data of a real device.

Releases are published to npm by GitHub Actions when a version tag is pushed (`npm run release`).

## License

[MIT](LICENSE.md)
