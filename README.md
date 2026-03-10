# ICS Drop

A Chrome extension that lets you drag-and-drop `.ics` files onto Google Calendar to import events.

## Features

- Drag-and-drop `.ics` files directly onto Google Calendar
- Uses the Google Calendar API `events.import` endpoint (idempotent — no duplicates)
- Parses ICS files with full timezone support via ical.js
- Works in Chrome and other Chromium-based browsers

## Installation

1. Clone this repository
2. Set up a Google Cloud project with the Calendar API enabled
3. Create an OAuth client ID (type: Chrome Extension) and add it to `manifest.json`
4. Load the extension as unpacked from `chrome://extensions` (Developer Mode)
5. Navigate to Google Calendar and drag-and-drop an `.ics` file

## License

MIT
