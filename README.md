# House App

A simple home maintenance dashboard. It reads a Google Sheet through Google Apps Script
and runs on GitHub Pages. No login and no build step.

- `index.html`, `style.css`: the page
- `core.js`: shared helpers, passcode, page switching
- `maintenance.js`, `projects.js`: the Maintenance, Upgrades and Repairs pages
- `appliances.js`: the Appliances page (serial numbers need the passcode)
- `config.js`: the Apps Script URL, the "due soon" window (30 days) and the people who can mark things done
- `apps-script/Code.gs`: the script that lives in the Google Sheet
- `sample-data.js`: shown until the sheet is connected

See [SETUP.md](SETUP.md) to connect a sheet.
