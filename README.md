# n8n-nodes-kodi

<img src="nodes/Kodi/Kodi.svg" alt="" width="96" align="right">

Control your [Kodi](https://kodi.tv) media center from [n8n](https://n8n.io) workflows.

- **Kodi**: see what is playing, pause and resume, change the volume, show a message on the TV, find
  movies and episodes, play them, scan the library, press remote buttons, shut the box down, and much more.
  Pick what you want from a list. When you need more, every method of Kodi's
  [JSON-RPC API](https://kodi.wiki/view/JSON-RPC_API) is one click away under **Advanced**.
- **Kodi Trigger**: start a workflow when something happens in Kodi: playback started or stopped, a
  library scan finished, the volume changed, the system goes to sleep.

Not affiliated with the Kodi project or the XBMC Foundation.

**Contents:** [Installation](#installation) · [Preparing Kodi](#preparing-kodi) · [Credentials](#credentials) ·
[First steps](#first-steps) · [Kodi node](#kodi) · [Kodi Trigger](#kodi-trigger) · [Advanced](#advanced) ·
[Compatibility](#compatibility) · [Development](#development)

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
| Host | Host name or IP address of the Kodi device, for example `192.168.1.50` or `kodi.local` |
| Port | Port of the web server, `8080` by default |
| Use HTTPS | For a web server with SSL or a reverse proxy in front of Kodi |
| User Name, Password | As set in Kodi; leave empty if Kodi asks for none |
| Enable Method Discovery | Ask Kodi which methods, fields and screens it has. When off, or when Kodi does not answer, a built-in list is used |
| Discovery Timeout | How long to wait for that answer |

*Test* in the credential dialog checks that Kodi answers.

## First steps

Three small workflows to get going. Each needs only the nodes named.

**1. A message on the TV when the doorbell rings**

*Webhook* (your doorbell calls it) → **Kodi**: Resource *Notification*, Operation *Show*,
Title `Doorbell`, Message `Someone is at the door`.

**2. Pause the film when the phone rings**

*Webhook* (from your phone or home automation) → **Kodi**: *Player → Get Status* → *If* `playing` is true
and `paused` is false → **Kodi**: *Player → Pause*.

**3. Add new downloads to the library and say when they are there**

Your download tool → **Kodi**: *Library → Scan* (Library *Video*).
A second workflow: **Kodi Trigger** with the event `VideoLibrary.OnScanFinished` → **Kodi**:
*Movie → Get Recently Added* (Limit 1) → **Kodi**: *Notification → Show*, Message `{{ $json.title }} is ready`.

## Kodi

Choose a **Resource** (what you want to work with) and an **Operation** (what to do with it).

**The operations come from your Kodi.** Once the credential is set, the Operation list shows what the
connected Kodi offers:

- **Built-in operations** (the table below) use only methods that exist unchanged in Kodi 18 to 21. If
  your Kodi lacks one of their methods, the operation is not offered.
- **Discovered operations**, marked *(Kodi Method)*, are all other methods your Kodi has in that area,
  for example *Movie → Refresh Movie* or *Player → Set Speed*. Their parameters are read from Kodi too,
  so a new Kodi version brings its new methods without an update of this node. Methods that fit no
  resource (PVR, settings, profiles, …) are under **Advanced**.
- If Kodi can't be reached while you edit, all built-in operations are shown. To discover again after
  a Kodi update, reopen the node or use *Refresh List* in the Operation menu.

At run time the node adapts as well: an optional parameter your Kodi does not know is left out, and a
missing method gives a clear message (*Your Kodi does not offer …*).
*Advanced → Discover Methods* lists which built-in operations work with your Kodi, why others don't,
and the discovered ones.

| Resource | Operations |
|---|---|
| **Player** | Get Status · Play · Pause · Resume · Toggle Pause · Stop · Next · Previous · Seek · Set Repeat · Set Shuffle · Set Subtitles |
| **Volume** | Get · Set · Increase · Decrease · Mute · Unmute · Toggle Mute |
| **Notification** | Show |
| **Movie** | Get Many · Get · Get Recently Added · Mark as Watched · Mark as Unwatched |
| **TV Show** | Get Many · Get |
| **Episode** | Get Many · Get · Get Recently Added · Mark as Watched · Mark as Unwatched |
| **Album**, **Song** | Get Many · Get · Get Recently Added |
| **Artist** | Get Many · Get |
| **Playlist** | Get Items · Add · Clear |
| **Library** | Scan · Clean |
| **Remote Control** | Press Button · Send Text · Open Screen · Toggle Fullscreen · Execute Action |
| **System** | Get Info · Shut Down · Reboot · Suspend · Hibernate · Quit Kodi |
| **Add-On** | Get Many · Run · Enable · Disable |
| **File** | Get Sources · List Folder |
| **Advanced** | Execute Method · Raw JSON-RPC · Discover Methods ([below](#advanced)) |

### Player

**Get Status** answers in one item that is easy to use in an *If* node:

```json
{
  "playing": true,
  "paused": false,
  "type": "episode",
  "title": "Pilot",
  "showTitle": "Garden Weekly",
  "season": 1,
  "episode": 1,
  "position": "0:12:34",
  "duration": "0:25:00",
  "percentage": 50.3,
  "repeat": "off",
  "shuffled": false,
  "subtitlesOn": true
}
```

When nothing plays, it is `{ "playing": false, "paused": false, "type": null, "title": null }`.

**Play** starts a movie, episode, song, album, a file, folder or stream URL, a playlist, or party mode
(random music). Movies and episodes continue where they were stopped unless you switch *Resume* off.

**Seek** jumps like the remote (small or big steps), to a percentage, to a time such as `1:23:45`, or a number
of seconds forward or back (negative goes back).

The other operations act on what is playing and answer with the new status. If nothing plays, they stop
with the message *Nothing is playing in Kodi*. Use *Get Status* first, or *Settings → On Error → Continue*
on the node, when that is expected.

### Movies, TV shows, episodes, music

**Pick an item** in two ways: *From List* searches your library as you type; *By ID* takes the number
Kodi uses, which is what you get from a previous node (`{{ $json.movieid }}`).

**Get Many** returns one item per movie (episode, album, …). Add **Filters** to narrow it down:

| Filter | Example |
|---|---|
| Title Contains | `star` |
| Genre | picked from the genres in your library |
| Year | `1999` |
| Watched Status | Any, Watched, Unwatched, In Progress |
| Artist / Album Contains | music only |
| Season | episodes, with a TV show selected |
| Custom Filter (JSON) | any [Kodi filter rule](https://kodi.wiki/view/JSON-RPC_API/v13#List.Filter.Movies), combined with the others |

**Options**: *Sort By* and *Sort Order*, and **Fields** to choose which details come back (plot, cast, art,
…). Without a choice you get a useful set, such as title, year, genre, rating, play count and file for movies.

**Mark as Watched / Unwatched** changes the play count, like the context menu in Kodi.

### Library, remote control, system, add-ons, files, playlists

- **Library → Scan** looks for new media, optionally in one folder only. Kodi scans in the background:
  continue with a Kodi Trigger on `VideoLibrary.OnScanFinished` (or `AudioLibrary.OnScanFinished`).
  **Clean** removes entries whose files are gone.
- **Remote Control → Press Button** presses Up, Down, OK, Back, Home, Info, the context menu or the player
  controls, as often as you like. **Open Screen** goes to Home, Movies, Settings, Weather and every other
  screen your Kodi knows. **Execute Action** offers all of Kodi's built-in actions.
- **System → Get Info** tells the Kodi version, the device name and what it can do (shut down, suspend, …).
- **Add-On → Run** starts an add-on, with parameters if it needs them (`?action=play` or JSON).
- **File → Get Sources** lists your media sources; **List Folder** what is inside one of them.
- **Playlist** shows, extends or empties the video, music or picture playlist.

### For every operation

- The node runs once per input item: *Movie → Get Many* → **Kodi**: *Movie → Mark as Watched* with
  `{{ $json.movieid }}` marks all of them.
- *Options → Timeout* sets how long to wait for Kodi (30 seconds by default).
- *Settings → On Error → Continue* turns a failure into an item with an `error` field.
- The node can be used as a tool by n8n's AI agents.

## Kodi Trigger

Choose the **Events** to react to, or none for all. Each notification starts the workflow with one item:

```json
{
  "event": "Player.OnPlay",
  "sender": "xbmc",
  "data": { "item": { "id": 2, "type": "movie" }, "player": { "playerid": 1, "speed": 1 } }
}
```

Useful events: `Player.OnPlay`, `Player.OnPause`, `Player.OnStop`, `VideoLibrary.OnScanFinished`,
`VideoLibrary.OnUpdate` (also when something was watched), `Application.OnVolumeChanged`,
`System.OnSleep`, `System.OnWake`. The list in the node comes from your Kodi.

The trigger keeps a WebSocket connection to Kodi (port 9090, changeable in the node) and reconnects when
Kodi restarts, waiting between one second and one minute between attempts. Events that happen while
Kodi or n8n is unreachable are not delivered later. Kodi's WebSocket has no password: restrict it with
your firewall if needed. Requires n8n on Node.js 22 or newer.

## Advanced

Resource **Advanced** gives you all of Kodi's JSON-RPC API, as read from your Kodi.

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

Lists that Kodi returns become one n8n item per entry. Other answers are one item; a plain value such as
`"OK"` arrives as `{ "result": "OK" }`.

| Option | Meaning |
|---|---|
| Split Lists Into Items | Switch off to get the answer of Kodi as one item, including `limits` |
| Include Method Info | Adds Kodi's description of the method to the output |
| Force Method Discovery | Asks Kodi for its methods again; they are otherwise remembered for five minutes |
| Timeout | How long to wait for Kodi, 30 seconds by default |

### Raw JSON-RPC

Sends a request as you write it. `jsonrpc` and `id` are added when missing. An array is sent as a batch;
the output then has one item per answer, errors included.

```json
{ "method": "Application.SetVolume", "params": { "volume": 50 } }
```

### Discover Methods

Returns the methods of the connected Kodi by category, with parameters, plus its notifications.

## Compatibility

| | |
|---|---|
| n8n | developed and tested with n8n 2.x |
| Kodi | JSON-RPC API v9 and later (Kodi 18 "Leia" and newer); checked against Kodi 21 "Omega" |

New Kodi nodes use node version 5 with the resources above. Nodes in existing workflows keep their
version: version 4 (0.4) and version 3 (0.3) show *Execute Method*, *Raw JSON-RPC* and *Discover Methods*
as before. See the [changelog](CHANGELOG.md).

## Development

```bash
npm ci
npm run lint && npm run build
npm test                 # unit tests against the built-in Kodi simulator
npm run sim              # the simulator alone: JSON-RPC on :8080, notifications on :9090
N8N_BIN=/path/to/n8n npm run test:e2e   # runs workflows in a real n8n against the simulator
```

Design decisions and the assumptions behind them are in [docs/DESIGN.md](docs/DESIGN.md).

`npm run dev` starts n8n with the nodes loaded and rebuilds on change. The simulator
(`test/simulator`) is written from the public API documentation; its library is made up.

Releases are published to npm by GitHub Actions when a version tag is pushed (`npm run release`).

## License

[MIT](LICENSE.md)
