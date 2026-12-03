# Vendor connectors and stock sync (Nayax, SandStar)

Status: **sample data and export-file imports only.** No real Nayax or SandStar system is contacted. Live API features stay locked until AFB provides each vendor's **official API documentation** and **AFB-authorized credentials**, and an adapter has been written and tested against them.

## How it fits together

```
Driver's phone ──► AFB server (server/) ──► Nayax connector     (server/connectors/nayax.mjs)
                    │  saves visit first        SandStar connector  (server/connectors/sandstar.mjs)
                    │  then syncs each slot
                    └─ data/<client>/db.json  (AFB's own record of every count and sync)
```

- Connectors run **only on the server**. Credentials are read from server environment variables and never reach a phone or the public site.
- Each client's vendor settings and mappings live **outside the UI code**:
  - `clients/<client>/integrations.json`: per-vendor mode, sample files, export column names, what a stock write sends, live API settings (no secrets)
  - `clients/<client>/mappings.json`: machines and slots (seed copy; admin edits are saved to `data/<client>/mappings.json`)
  - `clients/<client>/sample-data/`: fictional sample files
- None of these files are copied into the public site (`dist/`). The build copies only images.

## Connector modes (set separately for each vendor)

| Mode | Reads stock | Sends stock | Use |
| --- | --- | --- | --- |
| `disabled` | No | No | Vendor not used |
| `sample` | Fictional sample file | **Simulated** (if `sample.simulateWrite`), labeled everywhere | Demos and tests |
| `export` | CSV files exported from the vendor portal and imported on the Admin screen | No. Counts become **Needs Manual Entry** with copy-ready text | Read access without an API |
| `live` | Not yet | Not yet | Locked: see "Turning on live API access" |

The AFB demo is set up as: **Nayax = export-only**, **SandStar = sample with simulated writes**.

## Machine and slot mapping

Each slot records:

| Field | Meaning |
| --- | --- |
| `afbSlotId` | AFB's slot ID (for example A1) |
| `vendorMachineIds` (on the machine) | Each vendor's ID for the machine |
| `vendorSlotIds` | Each vendor's ID for the slot or shelf |
| `sku` | Product SKU |
| `inventoryOwner` | The **one** vendor that keeps this slot's inventory record. Stock counts go only to this vendor. |
| `salesReportingSource` (on the machine, optional per slot) | When both vendors report the same sale, only this vendor's numbers count in totals |

The Admin screen (`#/admin`) edits all of this and lists **unmapped slots**: AFB slots with no vendor mapping, and vendor slots seen in sample or export data that aren't mapped to AFB.

## What happens when a driver completes a machine visit

1. The phone shows **last known stock** for each slot, with its time and source: the inventory owner's reading, or AFB's own last verified count, whichever is newer.
2. The driver enters **quantity added** and **verified final count** for each slot. Product swaps, planogram edits and price edits are recorded separately as **manager-review items** and are never sent to a vendor.
3. The phone saves the visit locally, then sends it to the AFB server. The server **saves the visit and one update record per slot before any vendor call**.
4. Each update gets a stable ID: `<visit ID>-r<revision>-<machine>-<slot>`. Sending the same visit again (double tap, flaky signal, retry) returns the same records and creates no new jobs. That ID is also the idempotency key sent to the vendor. Reopening and correcting a visit creates a new revision.
5. For each slot, the server sends **only** the machine ID, slot ID and the one measurement set in `stockWrite.measurement` (`finalCount` by default), using the field names in `stockWrite.fieldNames`. Quantity added stays in AFB.

### Sync statuses

| Status | Meaning | Who acts (from `responsibilities`) |
| --- | --- | --- |
| **Pending** | Saved, sync in progress, or the vendor's reply was unclear and is being **verified before any retry** | Office (watch) |
| **Confirmed** | Vendor confirmed it, or someone marked it as entered by hand. Simulated confirmations say "(simulated)". | Nobody |
| **Needs Manual Entry** | The vendor has no write access (export-only, live locked). Copy-ready text is shown for entry in the vendor app, then **Mark as entered**. | Office |
| **Needs Review** | Slot not mapped, vendor rejected the update, or an unclear reply could not be verified | Admin (mapping) or Office (check vendor app) |

**Unclear replies:** if the vendor may have received an update but the reply was lost, the update stays Pending with "verify before retry". On the next retry (manual, or automatic every `sync.autoRetrySeconds`), the server first asks the vendor whether it already has that update ID. If yes, it's marked Confirmed without re-sending. If no, it re-sends with the same ID. If the vendor can't be checked, it moves to Needs Review. After `sync.maxAutoAttempts` automatic checks it also moves to Needs Review.

Every update keeps a history (saved, sent payload, reply, verification) visible in `data/<client>/db.json`.

## Export file imports

Admin → **Import a vendor export file** → choose vendor → choose CSV. Column names are set per vendor in `exportImport.columns`:

```json
"columns": { "machineId": "Machine ID", "slotId": "Slot", "sku": "Product Code", "count": "Current Stock", "timestamp": "Last Updated" }
```

**These names are placeholders.** We don't have Nayax's or SandStar's export documentation, so update them to match a real export file's header row, then set `"columnsAreConfirmed": true`. The importer reports missing columns by name and skips bad rows with line numbers.

## Turning on live API access (later)

Needed from AFB, for each vendor separately:

1. The vendor's **official API documentation** (endpoint for reading stock, endpoint for writing a stock measurement, authentication, idempotency, and how to check whether an update was applied).
2. **AFB-authorized credentials** for that API, issued to AFB's account.

Then:

1. Store the credential only in the server's environment (for example `AFB_SANDSTAR_API_TOKEN` in the host's Environment settings or a local `.env`). Never commit it.
2. Implement `readInventory`, `pushStock` and `verifyUpdate` for `live` mode in that vendor's connector file, exactly as the documentation specifies. Set `stockWrite.fieldNames` and `measurement` to match the documented endpoint.
3. In `integrations.json` set `"mode": "live"`, `"liveApi.enabled": true`, `"liveApi.docsReference": "<link or document name and version>"`, and `baseUrl`.
4. Test against the vendor's sandbox, if one exists, before production.

Until all of that is done, the connector refuses to write and explains why on the Admin screen.

## Reusing for another client

Copy `integrations.json`, `mappings.json` and `sample-data/` into the new client's folder and edit them. Each client runs as its own server process with its own `CLIENT`, its own `data/<client>/` folder, its own `ADMIN_KEY`, and its own vendor credentials (different environment variable names per client, set on that client's host).
