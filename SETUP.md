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

## 2. Set the passcode (Stage 2)

Changes from the app (Done, Add, Edit) need a shared passcode. You enter it once
on each phone or computer.

1. In the Apps Script editor, click the **gear icon** (Project Settings) in the left sidebar.
2. Scroll to **Script Properties** and click **Add script property**.
3. Property: `PASSCODE` (all caps). Value: the passcode you and Elaina will use.
4. Click **Save script properties**.

To change it later, edit the value here. Each device will ask for the new one
the next time someone makes a change.

The app also adds a **History** tab to your sheet the first time you mark something done.

## 3. Upgrades and Repairs (Stage 3)

The first time you open the Upgrades or Repairs page, the script adds two tabs to
your sheet, **Upgrade List** and **Repair List**, and copies in the items from your
old **Upgrades** tab (items with Category "Inspection" go to Repairs). The old tab
isn't changed, so you can delete it once you're happy.

Columns: Priority (Top, Medium or Low), Category, Item, Status, Price, Link, Notes,
Done Date. Old numbered priorities convert as 1-3 Top, 4-7 Medium, 8+ Low. You can
edit these tabs directly in the sheet too.

## 4. Weekly email (Stage 4)

Every Thursday around noon, the script emails a summary: past due, due in the
next 30 days, projects in progress, open Top-priority projects, and what got
done that week. It's sent from the Google account that owns the sheet.

1. In the Apps Script editor, open **Project Settings** (gear icon) > **Script Properties**
   and add `REMINDER_EMAILS` with the addresses, separated by commas.
2. Back in the **Editor** (`< >` icon), pick **setupWeeklyEmail** in the function
   dropdown at the top, then click **Run**. Google asks for permission to send email
   as you: click through the same "unverified app" screens as before.
3. A preview email arrives right away. After that, it comes every Thursday.

To send one any time, use **Email the weekly update now** at the bottom of the app.
To turn the schedule off, run **stopWeeklyEmail** the same way.

## 5. Appliances

The first time you open the Appliances page, the script adds an **Appliances** tab to
your sheet. It copies the dates and lifespans for the water heater, furnace, AC, roof
and smoke detectors from **Maintenance** (which isn't changed), and adds blank entries
for the refrigerator, range, washer and dryer. Delete a row in the sheet to remove one.

You can reorder the columns, but keep the header names as they are.

### Updating the script later

When the script changes in a later stage: paste the new code, save, then
**Deploy > Manage deployments**, click the pencil icon, set Version to
**New version**, and click **Deploy**. The URL stays the same.

## What's public

- The repo holds only the app's code, no house data.
- Anyone who has the app link can read the Maintenance, Upgrade List, Repair List and
  Appliances tabs, except serial numbers.
- Serial numbers are only sent to a device after the passcode is entered on it.
- Changes need the passcode. It's stored in the script's settings, not in this repo.
