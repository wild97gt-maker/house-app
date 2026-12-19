# House App setup

The app is a web page hosted free on GitHub Pages. It reads your Google Sheet
through a small Google Apps Script that lives inside the sheet.

## 1. Add the script to your sheet (about 5 minutes)

1. Open your maintenance Google Sheet.
2. In the menu, click **Extensions > Apps Script**. A new tab opens with a code editor.
3. Delete everything in the editor, then paste in the whole contents of
   [`apps-script/Code.gs`](apps-script/Code.gs).
4. Click the **Save** icon (the floppy disk). If it asks for a project name, use `House App`.
5. Click the blue **Deploy** button (top right) > **New deployment**.
6. Click the gear icon next to "Select type" and choose **Web app**.
7. Set:
   - Description: `House App`
   - Execute as: **Me**
   - Who has access: **Anyone**
8. Click **Deploy**. Google asks you to authorize:
   - Click **Authorize access** and pick your Google account.
   - If you see "Google hasn't verified this app", click **Advanced**, then
     **Go to House App (unsafe)**. This is expected: it's your own script, not a third-party app.
   - Click **Allow**.
9. Copy the **Web app URL** (it starts with `https://script.google.com/macros/s/` and ends with `/exec`).
   Send it to Claude, and it gets added to `config.js`.

To check it works, paste that URL into your browser with `?action=maintenance`
on the end. You should see your maintenance items as text.

### Updating the script later

When the script changes in a later stage: paste the new code, save, then
**Deploy > Manage deployments**, click the pencil icon, set Version to
**New version**, and click **Deploy**. The URL stays the same.

## What's public

- The repo holds only the app's code, no house data.
- Anyone who has the web app URL can read the Maintenance tab (Stage 1 is read-only).
  Edits added in Stage 2 will need a passcode.
