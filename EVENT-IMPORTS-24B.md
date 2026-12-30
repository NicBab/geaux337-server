# Batch 24B — Event covers, admission and bulk publication

## Install

Replace the repository-relative files from all five Batch 24B ZIPs in their
respective repositories. Server must already include Batch 24A. Stop running
development servers, preserve private environment files, and back up the
database before deploying the new non-destructive migrations.

On geaux337-server:

```bash
npm run db:deploy
npm run db:generate
npm run build
npm run dev
```

Restart each frontend with its existing environment and `npm run dev`.
Deploy server and clients together: the consumer and marketing adapters now
accept AT_DOOR, UNKNOWN and null prices, which older builds may reject.

## Sources and image handling

- Ticketmaster Discovery returns provider image URLs as well as pricing. The
  importer chooses a landscape non-fallback HTTPS cover when available and
  retains its original source link. Check your provider agreement and image
  display rights before publication.
- Local JSON imports can optionally include `imageUrl` (public HTTPS),
  `admissionMode` (NONE, EXTERNAL, AT_DOOR or UNKNOWN), or both. Old 24A
  JSON remains valid. The server can enrich that file by reading event
  structured metadata from expressly authorized event websites.
- In the server's existing private `.env`, configure
  `EVENT_IMPORT_LOCAL_HOSTS` as comma-separated **exact hostnames** for sites
  which permit automated collection and display of their data. For example,
  if permission has been obtained from the earlier starter-file publishers,
  the setting would be:

  ```dotenv
  EVENT_IMPORT_LOCAL_HOSTS=www.hideawayonlee.com,www.lafayettetravel.com
  ```

  The allowlist defaults to empty. It does not authorize access by itself.
  Only add publishers that permit this use. Facebook/Instagram scraping and
  automated logins are not implemented. No provider permissions or credentials
  are supplied by this batch.

- Enrichment uses uniquely matching Event JSON-LD by title and start time
  (including Central local timestamps), its event image or matching
  OpenGraph image, USD offers, explicit door-price wording, and available
  organizer/end time/age metadata. It does not guess from unrelated page
  images or generic pricing. HTML-only listings without matching metadata,
  ambiguous dates, inaccessible pages, unsupported formats or missing
  information remain flagged. It does not follow redirects, fetch arbitrary
  unapproved sites, or download remote images into R2.
- Images are displayed from source-provided public URLs, not re-uploaded or
  stored in R2. If a publisher removes or blocks the image, its cover can
  become unavailable. The existing authorized R2 upload feature remains
  unchanged. The administrator must confirm image-display permission before
  publication; never use an unrelated image just to fill the card.

## Repair the existing import

1. Go to Admin > Event Imports.
2. Re-upload the original 24A Acadiana JSON (or run Ticketmaster discovery
   again). Approved local source metadata is fetched as part of preview.
3. Rows with a matching, unreviewed draft and newly available image/admission
   fields show **Enrichment available**. Select them; use **Save / enrich
   drafts**. Exact source identity and optimistic version protection keep the
   original event ID, avoid duplicate listings, and protect confirmed prices,
   links, existing images and manual R2 uploads.
4. The migration changes ambiguous legacy zero-price values on unreviewed
   imports to unknown so they don't falsely appear as Free. Re-importing a
   genuinely free listing restores known free admission. Reviewed/published
   events and non-imported events are not automatically changed. Previously
   published imports can be corrected using their existing event editor.
5. New complete drafts (all review fields, cover, known price and admission
   method included) are eligible for explicit bulk publication from the
   import preview. Check the actual details and image-display permission,
   then select **Publish N ready drafts**. Publication is admin-only and
   version-bound; it uses the existing publish validation, records review and
   lifecycle history, and refuses stale/incomplete/non-imported events.
   Existing or incomplete drafts use the ordinary editor. No automatic
   publication, payment, reservation or native checkout is enabled.

## Admission behavior

- NONE: confirmed free (0 cents).
- AT_DOOR: positive price or null (pay at venue, no ticket URL).
- EXTERNAL: HTTPS purchase URL on publication; known price or null.
- UNKNOWN: price/method unconfirmed; null or a positive documented amount.
- NATIVE: unchanged future ticketing mode, still blocked from publication.

Null price is not zero. The app and website display Price TBD, door admission,
free and purple online-ticket badges without changing the approved status
badge styling. Price extraction does not infer the payment method from an
amount alone.

The batch enriches existing candidate URLs; it does not discover arbitrary
Facebook or local-site event pages. Ticketmaster discovery, local listing
JSON, and permitted website enrichment are the ingestion channels in this
release.

## Verification on the five supplied source archives

- Server: `npm run db:validate`, `npm run build`, `npm run lint` — passed;
  all 15 migrations on a fresh isolated PostgreSQL 16 database and upgrade of
  a populated 24A-only test database — passed.
- Server targeted regression:
  `node --import tsx --test tests/integration/event-imports.test.ts tests/integration/events.test.ts tests/integration/event-images.test.ts`
  — 34 passed, 0 failed, 0 skipped (isolated test PostgreSQL).
- Admin, client, organizer and marketing: `npm run typecheck`,
  `npm run lint`, `npm run build` — passed. Marketing has two pre-existing
  unrelated unused-image-import warnings. An unused invalid PNG import in
  MerchPreview was removed to unblock the build; its actual public image URL
  is unchanged.
- Client and marketing public-event mapper smoke checks: free, door,
  unknown, external-null and original image mapping passed.
- Changed TS/TSX/Markdown Prettier checks and Prisma formatting passed;
  repository-relative diff reviewed manually for layer separation,
  permissions, migration ordering, and unrelated changes. No architecture
  script is present in these five repositories.
- Authenticated browser smoke test, real provider/website credentials and
  remote source/image availability were not verified. No user's running
  database, Git remotes or deployed services were modified.
