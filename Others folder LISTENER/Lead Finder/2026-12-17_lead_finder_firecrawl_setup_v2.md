# Lead Finder setup, Firecrawl version (Google Apps Script)

## What it does
Adds a **Lead Finder** menu to the tracker spreadsheet. One click searches the web for fence and deck contractors in one city, scrapes each contractor's own website, pulls any email and phone shown on the page, has Claude Sonnet score each 1 to 3, and adds rows to the Leads tab. Score 1 rows are marked Parked, never deleted.

## Before you start
1. Firecrawl: sign up at firecrawl.dev and create an API key. The free plan is 1,000 credits a month, no card.
2. Anthropic: a key made for this tool only, given to you privately.
3. Never paste a key into email, chat, the sheet, or the code.

## Install (about 5 minutes)
1. In the tracker spreadsheet, click Extensions > Apps Script.
2. Delete the default code. Paste the whole of `2026-12-17_lead_finder_firecrawl_apps_script_v2.gs`. Save.
3. At the top, edit CONFIG: CITY_LABEL and the two QUERIES (change "Austin TX" to your ONE city). Leave the rest. Save.
4. Reload the spreadsheet. A **Lead Finder** menu appears. Approve the permissions prompt.
5. Lead Finder > Set API keys. Paste the Firecrawl key, then the Anthropic key.
6. Lead Finder > Check Firecrawl access. It should say a test search returned 1 result.
7. Lead Finder > Find leads. A run takes about 2 to 3 minutes. Do not close the sheet.

## Credit use per run
- Searches: 2 credits per 10 results, so about 4 credits for two queries.
- Scrapes: 1 credit per page, up to SITE_LIMIT (10), plus up to 10 more for /contact pages. About 24 credits worst case.
- The free plan has 1,000 credits a month, so you can run it dozens of times.

## What to expect and what to do by hand
- Email and phone appear only if the site shows them. Many small contractor sites don't. Rows without an email say so in Notes.
- Owner name appears only if the page states it. Otherwise the Decision maker cell is blank. Find it on the About page or the state business registry.
- Review count and Rating stay blank. Fill them from the Google listing.
- The score and its reason are a first pass. Check every row. If there is no source for an email, do not send to it.
- Businesses whose site is already in the sheet are skipped.
- Directory sites (Yelp, Angi, Houzz and similar) are skipped automatically.

## If something breaks
Extensions > Apps Script > Executions shows the error. Likely causes: a key typed wrongly, out of credits, or the free plan's 10-calls-a-minute limit (the script pauses between calls to stay under it).
