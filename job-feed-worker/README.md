# virtueasy-va-job-board worker

Source of the `/jobs` feed worker (virtueasy-va-job-board.morgan-2bf.workers.dev). It was
created in the Cloudflare dashboard, so this copy was pulled from the live script on 2026-10-07.

There is no wrangler.toml on purpose: `wrangler deploy` replaces config wholesale and would drop the
dashboard bindings. Deploy with a Cloudflare API PUT to `workers/scripts/virtueasy-va-job-board`
using `keep_bindings: ["secret_text"]` and the `VA_JOBS` KV binding (fd3003a503424fdebf7f2445c51e5acd),
`main_module: "worker.js"`, `compatibility_date: "2026-04-22"`.
The cron trigger (`0 0 * * *`) lives separately and survives a script upload.

Bindings: `VA_JOBS` (KV), `RAPIDAPI_KEY`, `REFRESH_SECRET` and `CHECK_SECRET` (secrets).

## Each job

`id, title, company, type, category, url, postedAt, source`, sometimes `salary`, and since 2026-12-07:

- `postedAt` is always the real post date in ISO form. A job with no date is dropped, never stamped
  with the fetch time. (Before, JSearch jobs with no date got "now", so 3-week-old US listings sat
  at the top of every page as "Today".)
- `location`: where the source says the job is open, as text, or null.
- `openToPH`: `true` open worldwide or names the Philippines / Asia, `false` names other places
  only (or the title says "US only", "US-based" and the like), `null` the source did not say.

The payload also carries `openToPH` (count) and `droppedUndated`.

## Checking it

`GET /refresh?secret=<CHECK_SECRET>` runs the fetch now and answers with the count, the count open
to PH, jobs dropped for no date, jobs per source, and the date fields JSearch sent. The value is in
`~/.secrets/va-job-feed-check-secret.txt` on Morgan's PC. Each refresh spends one RapidAPI call.

On 2026-12-07 JSearch sent `job_posted_at`, `job_posted_at_timestamp` and
`job_posted_at_datetime_utc` all null. Same day it was switched to a Philippines search
(`country: 'ph'`, `date_posted: 'week'`), and an undated JSearch job now gets its date from the
listing page's own schema.org `datePosted` (up to 10 page fetches a run). Its `date_posted` filter
cannot stand in for a date: "today" returned listings 2 and 8 days old. Indeed (401) and JobLeads
(403) block the page read, so those stay undated and are dropped. First run: 10 returned, 4 dated
and kept (FindTalent, Remote Rocketship, Up2staff), all with no country, so `openToPH: null`.
`/refresh` also shows `jsearchReturned`, `jsearchPageDated` and `jsearchSample`.

Undo the 2026-12-07 change: roll back to version `5d7832e7-50e2-4257-8206-61aaf75b66a9`.
