# Design notes

Decisions behind the Kodi nodes, and the assumptions they rest on. Each assumption names what would
change if it turned out wrong.

## Layout: built-in operations, discovered operations, Advanced

Node version 5 offers **Resource → Operation** (Player → Pause, Movie → Get Many, …) for the tasks most
people need, and keeps raw access under **Advanced** (Execute Method, Raw JSON-RPC, Discover Methods).
Versions 3 and 4 stay unchanged, so existing workflows keep working.

The Operation list of each resource has two parts:

| Part | Source | When Kodi can't be asked |
|---|---|---|
| Built-in operations | written in this package (`nodes/Kodi/actions`) | all shown |
| Discovered operations, "… (Kodi Method)" | the connected Kodi (`JSONRPC.Introspect`) | none |

Each built-in operation declares the Kodi methods it calls (`OPERATION_METHODS` in
`nodes/Kodi/actions/discovery.ts`). The editor hides a built-in operation when the connected Kodi lacks
one of them. Every other method of the resource's area is offered as a discovered operation, with
parameter fields read from Kodi. A method belongs to an area by its name (`AREAS` in `discovery.ts`, e.g.
`VideoLibrary.*Movie*` → Movie); methods that fit no area (PVR, settings, profiles, favourites,
textures) are reached through Advanced. Methods that built-in operations of a resource already use are
not offered again there.

## Modules

| File | Role |
|---|---|
| `credentials/KodiApi.credentials.ts` | Kodi credential: host, port, HTTPS, login, discovery settings, connection test |
| `nodes/Kodi/Kodi.node.ts` | The Kodi node: description of versions 3 to 5, dropdowns, execution |
| `nodes/Kodi/KodiService.ts` | JSON-RPC client: requests, retry on dropped connections, discovery with cache, built-in basic set |
| `nodes/Kodi/transport.ts` | HTTP through n8n's request helper with the credential's authentication |
| `nodes/Kodi/schema.ts` | Reading Kodi's parameter schemas, converting field values, turning answers into items |
| `nodes/Kodi/actions/descriptions.ts` | Resources, operations and their fields (node version 5) |
| `nodes/Kodi/actions/operations.ts` | What each built-in operation does, and run-time adaptation |
| `nodes/Kodi/actions/discovery.ts` | Which operations a Kodi offers, discovered methods, availability report |
| `nodes/Kodi/actions/lookups.ts` | Searchable lists and dropdowns: library items, fields, genres, screens, actions |
| `nodes/KodiTrigger/KodiTrigger.node.ts` | The Kodi Trigger: WebSocket connection with reconnect |
| `nodes/KodiTrigger/notifications.ts` | Reading and filtering Kodi notifications |

Tests are in `test/`, the Kodi simulator in `test/simulator`. `tools/consistency_check.py` checks
before each release that the docs match the code (`tools/consistency.json`).

## Assumptions

1. **Kodi 18 to 21 are the versions in use** (JSON-RPC API 10 to 13). The built-in operations use only
   methods present in all four; this was checked against Kodi's own API description in its source code
   (tags 18.9-Leia, 19.5-Matrix, 20.5-Nexus, 21.3-Omega). The only difference among those methods is the
   optional `directory` parameter of `VideoLibrary.Clean`, missing in Kodi 18 and not sent by the node.
   *If older versions matter:* the editor hides what they lack, and the run-time checks below apply.
2. **Kodi's API description cannot be bundled.** Its files (`xbmc/interfaces/json-rpc/schema/*.json`)
   are GPL-2.0-or-later, this package is MIT. The built-in list of methods
   (`fallbackIntrospection` in `KodiService.ts`) is written by hand: names, parameter names and short
   descriptions. *If the licence question is settled differently,* a generated snapshot could replace it.
3. **Showing all built-in operations while Kodi is unreachable is better than showing none,** so that
   workflows can be built before Kodi is set up or while it is off. Run time then reports what does not
   work.
4. **Kodi's answer may be reused for 30 seconds in the editor and 5 minutes while workflows run.**
   *Refresh List* in the ⋯ menu of the Operation field asks again; n8n offers no custom buttons, so this
   is the "discovery button". A Kodi update is picked up at most 30 seconds later in the editor.
5. **The node picker and AI agents use the static list.** n8n builds the actions of the node picker and
   the tool descriptions from the fixed options; only the dropdown inside the node is loaded from Kodi.
   So the picker can show an action that a particular Kodi lacks; the node then says so.
6. **Adapting at run time stays conservative:** an optional parameter the connected Kodi does not
   declare is left out and the call repeated; values are never changed, and no other method is used as
   a replacement. A missing method gives *Your Kodi does not offer …*.
7. **"Operation Name or ID" as the field label** is required by n8n's lint rules for dropdowns loaded at
   run time (strict mode, needed for n8n Cloud verification).
8. **Player operations act on the video player before music before pictures** when several play.
9. **Mark as Unwatched** sets the play count to 0 and clears the resume point, like Kodi's own menu.
10. **The Kodi Trigger uses the WebSocket on port 9090**, Kodi's default, changeable in the node.
11. **The real Kodi used for checks is only queried.** Everything that changes state (play, pause,
    volume, scan, power, mark as watched, …) is tested against the simulator in `test/simulator`, whose
    library is made up.
12. **Releases need an explicit go.** Changes collect under *Unreleased* in the changelog; publishing to
    npm happens when a version tag is pushed.
