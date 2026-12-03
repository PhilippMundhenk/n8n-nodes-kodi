# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- **Parameters for methods** (#2). *Execute Method* shows one field per parameter of the selected method,
  read from Kodi (name, required or not, type, allowed values). Alternatively the parameters can be given
  as JSON, by name or by position. Text is converted to what Kodi expects (`title, year` becomes a list,
  `50` a number).
- **Kodi Trigger** node (#3): starts a workflow on Kodi notifications (playback, library scans, volume,
  system events) over Kodi's WebSocket interface, with a choice of events and automatic reconnecting.
- The node runs once per input item, supports *Continue On Fail*, links output items to their input and can
  be used as a tool by AI agents.
- Options *Split Lists Into Items* and *Timeout*; *Raw JSON-RPC* accepts batches and adds `jsonrpc`/`id`.
- Credentials: connection test, *Use HTTPS*.
- Errors show what Kodi reports, for example which parameter is missing.
- Unit tests, a Kodi simulator (`npm run sim`) and an end-to-end test that runs workflows in a real n8n; CI.

### Changed

- Node version 4: every list Kodi returns (episodes, files, add-ons, …) is split into items, not only
  movies, TV shows, albums, artists and songs. Existing workflows keep node version 3 and its behaviour.
- The method list is remembered for five minutes per Kodi instead of being fetched for every dropdown.
- Requests go through n8n's HTTP helper; user name and password are no longer part of the URL.
- Built and linted with `@n8n/node-cli`; the package has no runtime dependencies (`node-fetch` and gulp
  are gone). Publishing happens from GitHub Actions with npm provenance.

### Fixed

- Every second *Execute step* failed (#1): Kodi's web server drops idle connections, and the next request
  reused the dead connection. Each request now uses its own connection, and a request that hits a dropped
  connection is sent once more.

## [0.3.0] - 2025-08-19

- Dynamic method discovery, raw JSON-RPC, documentation.
