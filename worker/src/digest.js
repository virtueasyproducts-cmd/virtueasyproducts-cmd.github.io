/**
 * Weekly VA job digest - shared logic.
 *
 * Imported by both the Worker's scheduled handler (src/index.js) and the
 * manual CLI runner (scripts/weekly-digest.mjs), so the email that goes out
 * on a cron is byte-identical to one built by hand.
 *
 * Uses only fetch and standard JS so it runs unchanged on Workers and Node.
 */

export const WORKER_JOBS_URL = 'https://virtueasy-va-job-board.morgan-2bf.workers.dev/jobs';
export const ML_API = 'https://connect.mailerlite.com/api';
export const GROUP_ID = '185458839430104953';
export const FROM = 'hello@virtueasy.com';
export const FROM_NAME = 'Virtueasy';

// The digest is sent to this group, NOT to GROUP_ID directly. It holds
// everyone on the job board list who has finished the welcome sequence.
//
// Without it a Saturday signup gets welcome email 1, the Monday digest, and
// welcome email 2 all inside their first weekend. Three emails from a brand
// they just met reads as a list they need to escape.
export const DIGEST_READY_GROUP_ID = '193439252824983344';

// Must be longer than the welcome sequence (last email lands day 10). If the
// sequence gets longer, raise this or the two start overlapping again.
export const WELCOME_GRACE_DAYS = 10;

// Must match EARLY_ACCESS_DAYS in va-job-board.html. If these drift, the
// email either repeats jobs the board already shows or skips jobs entirely.
export const EARLY_ACCESS_DAYS = 7;

// MailerLite takes at most 50 requests per batch call.
const ML_BATCH_SIZE = 50;
const MAX_PROMOTION_BATCHES = 5;

const PINK = '#FF1F7A';
const INK = '#111111';
const MUTED = '#6b6b6b';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function daysAgo(dateStr) {
  const d = (Date.now() - new Date(dateStr).getTime()) / 86400000;
  if (d < 1) return 'today';
  if (d < 2) return 'yesterday';
  return `${Math.floor(d)}d ago`;
}

/**
 * @param jobsService Optional Worker service binding. Required when running
 *   inside the Worker: fetching the job board's workers.dev URL from another
 *   Worker on the same subdomain loops back to the caller instead of
 *   reaching it. Node has no such problem and passes nothing.
 */
export async function fetchJobs(jobsService = null) {
  const url = `${WORKER_JOBS_URL}?t=${Date.now()}`;
  const res = jobsService
    ? await jobsService.fetch(new Request(url))
    : await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`job feed returned HTTP ${res.status}`);
  const data = await res.json();
  const jobs = data.jobs || [];
  if (!jobs.length) throw new Error('job feed returned zero jobs - refusing to build an empty digest');
  return jobs;
}

/**
 * Keep only jobs still inside the early-access window. A job with an
 * unparseable date is EXCLUDED here (the board treats it as public), so the
 * two rules stay complementary and no job is both public and "exclusive".
 */
export function selectEarlyAccess(jobs) {
  const cutoff = Date.now() - EARLY_ACCESS_DAYS * 86400000;
  const seen = new Set();
  return jobs
    .filter(j => {
      const t = new Date(j.postedAt).getTime();
      return !isNaN(t) && t > cutoff;
    })
    .filter(j => {
      // The feed aggregates several sources; guard against the same role
      // appearing twice under different ids.
      const key = `${(j.title || '').toLowerCase().trim()}|${(j.company || '').toLowerCase().trim()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => new Date(b.postedAt) - new Date(a.postedAt));
}

/**
 * The feed aggregates sources that label categories differently - the same
 * category arrives as both "Virtual Assistant" and "virtual-assistant",
 * which would render as two separate sections in the email.
 */
export function normalizeCategory(raw) {
  const base = String(raw || '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  if (!base || base === 'other') return 'Other Remote Jobs';

  const synonyms = {
    admin: 'Administrative',
    administrative: 'Administrative',
    'admin support': 'Administrative',
    va: 'Virtual Assistant',
    'virtual assistant': 'Virtual Assistant',
    'executive assistant': 'Executive Assistant',
    'social media': 'Social Media',
    'online business manager': 'Online Business Manager',
    obm: 'Online Business Manager',
  };
  if (synonyms[base]) return synonyms[base];

  return base.replace(/\b\w/g, c => c.toUpperCase());
}

function groupByCategory(jobs) {
  const groups = new Map();
  for (const j of jobs) {
    const cat = normalizeCategory(j.category);
    if (!groups.has(cat)) groups.set(cat, []);
    groups.get(cat).push(j);
  }
  // Biggest categories first so the email leads with substance.
  return [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
}

function renderJob(job) {
  const salary = job.salary
    ? `<span style="color:${INK};font-weight:600;">${esc(job.salary)}</span> &nbsp;&middot;&nbsp; `
    : '';
  return `
  <tr>
    <td style="padding:14px 0;border-bottom:1px solid #ececec;">
      <a href="${esc(job.url)}" style="color:${INK};font-size:16px;font-weight:600;text-decoration:none;">${esc(job.title)}</a>
      <div style="color:${MUTED};font-size:14px;margin-top:3px;">${esc(job.company || 'Company not listed')}</div>
      <div style="color:${MUTED};font-size:13px;margin-top:6px;">
        ${salary}${esc(job.type || 'Remote')} &nbsp;&middot;&nbsp; ${esc(daysAgo(job.postedAt))} &nbsp;&middot;&nbsp; ${esc(job.source || '')}
      </div>
      <a href="${esc(job.url)}" style="color:${PINK};font-size:13px;font-weight:600;text-decoration:none;letter-spacing:0.06em;">APPLY &rarr;</a>
    </td>
  </tr>`;
}

// Offer block at the very top of every digest, above the first job listing.
const DECODER_OFFER = `
<table width="100%" cellpadding="0" cellspacing="0" style="background:#0A0A0A;border-radius:8px;margin:0 0 24px 0;">
  <tr><td style="padding:24px;font-family:Barlow,Arial,sans-serif;color:#F8F8F8;">
    <p style="margin:0 0 8px 0;font-family:'Bebas Neue',Impact,sans-serif;font-size:26px;letter-spacing:1px;color:#F8F8F8;">Before you apply, find the hidden test</p>
    <p style="margin:0 0 18px 0;font-size:15px;line-height:1.5;color:#F8F8F8;">Many VA job posts hide a small test, like a code word or a specific subject line. Miss it and your application gets skipped. Paste any post below into the free Job Post Decoder and see what the client is really checking for.</p>
    <a href="https://virtueasy.com/start/#decode" style="display:inline-block;background:#FF1F7A;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:6px;font-size:15px;">Decode a job post</a>
  </td></tr>
</table>`;

export function renderEmail(jobs) {
  const grouped = groupByCategory(jobs);
  const sections = grouped.map(([cat, list]) => `
    <tr><td style="padding:28px 0 4px;">
      <div style="font-size:12px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:${PINK};">
        ${esc(cat)} (${list.length})
      </div>
    </td></tr>
    <tr><td>
      <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
        ${list.map(renderJob).join('')}
      </table>
    </td></tr>`).join('');

  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f4f4;">
<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background:#f4f4f4;padding:24px 12px;">
<tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="max-width:600px;background:#ffffff;padding:32px;font-family:Helvetica,Arial,sans-serif;">

  <tr><td>${DECODER_OFFER}
  </td></tr>

  <tr><td style="font-size:12px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:${PINK};">
    Your Monday job list
  </td></tr>

  <tr><td style="padding-top:8px;">
    <h1 style="margin:0;font-size:30px;line-height:1.15;color:${INK};">${jobs.length} new VA jobs this week</h1>
  </td></tr>

  <tr><td style="padding-top:12px;color:${MUTED};font-size:15px;line-height:1.6;">
    Every VA job we found this week, in one list. Early applications tend to get read
    first, so the first few days after a post goes up are your best shot. Apply early.
  </td></tr>

  <tr><td style="padding-top:16px;color:${INK};font-size:15px;line-height:1.6;">
    Before you apply, paste the post into the
    <a href="https://virtueasy.com/get-hired-kit/" style="color:${PINK};font-weight:700;">VA Get Hired Kit</a>.
    It builds your application, interview answers and follow-ups from the listing itself. $5, one time.
  </td></tr>

  ${sections}

  <tr><td style="padding-top:32px;color:${INK};font-size:16px;line-height:1.6;">
    Found one worth applying to? The VA Get Hired Kit turns the job post into your application. $5 once, for every job you apply to.
  </td></tr>
  <tr><td style="padding-top:16px;">
    <a href="https://virtueasy.com/get-hired-kit/" style="background:${PINK};color:#ffffff;font-size:14px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;text-decoration:none;padding:14px 28px;display:inline-block;">
      See the $5 kit
    </a>
  </td></tr>

  <tr><td style="padding-top:32px;border-top:1px solid #ececec;color:${MUTED};font-size:12px;line-height:1.6;">
    You are getting this because you signed up for the weekly job list on the
    <a href="https://virtueasy.com/va-job-board" style="color:${MUTED};">Virtueasy job board</a>.<br>
    <a href="{$unsubscribe}" style="color:${MUTED};">Unsubscribe</a> &nbsp;&middot;&nbsp; {$account.company}
  </td></tr>

</table>
</td></tr>
</table>
</body>
</html>`;
}

/**
 * Monday note saying what the digest did. Mirrors the AIOS worker's Resend
 * setup (same RESEND_KEY, same onboarding@resend.dev sender).
 *
 * This used to ask Morgan to review and send. The digest now sends itself,
 * so the normal case is a receipt rather than a request, and the two cases
 * that still need her - a build that could not send, and an outright
 * failure - have to look different enough to notice in an inbox.
 *
 * Sends only to REPORT_TO. It has no access to the MailerLite subscriber
 * list and cannot reach it - that separation is deliberate.
 */
export async function sendReminder(env, result) {
  if (!env.RESEND_KEY) return { skipped: 'no RESEND_KEY configured' };

  const to = env.REPORT_TO || 'morganmessick@gmail.com';
  let subject, body;

  if (result.status === 'sent') {
    subject = `Sent: ${result.count} VA jobs went out this week`;
    body = `
      <p style="font-size:16px;">This week's job digest has gone out. Nothing needed from you.</p>
      <p style="font-size:16px;">
        <strong>${result.count} jobs</strong> &nbsp;&middot;&nbsp; ${result.name}<br>
        Subject line: ${result.subject}
      </p>
      <p><a href="${result.reportUrl}" style="background:#FF1F7A;color:#fff;padding:12px 24px;text-decoration:none;font-weight:700;display:inline-block;">See the report</a></p>
      <p style="color:#6b6b6b;font-size:13px;">
        Delivered to ${result.audience?.eligible ?? '?'} subscribers
        (${result.audience?.inSequence ?? 0} held back, still in the welcome sequence).
      </p>`;
  } else if (result.status === 'send_failed') {
    subject = `ACTION NEEDED: VA digest built but did not send`;
    body = `
      <p style="font-size:16px;">The digest built fine, but MailerLite refused the send. It is sitting as a <strong>draft</strong> and will not go out on its own.</p>
      <p style="font-size:16px;">
        <strong>${result.count} jobs</strong> &nbsp;&middot;&nbsp; ${result.name}<br>
        Subject line: ${result.subject}
      </p>
      <pre style="background:#f4f4f4;padding:12px;font-size:13px;white-space:pre-wrap;">${result.error}</pre>
      <p><a href="${result.reviewUrl}" style="background:#FF1F7A;color:#fff;padding:12px 24px;text-decoration:none;font-weight:700;display:inline-block;">Open the draft and send it</a></p>`;
  } else if (result.status === 'created') {
    // Only reachable if something calls createDigestDraft on its own. Kept so
    // a draft-only path never reports itself as delivered.
    subject = `${result.count} VA jobs ready to review`;
    body = `
      <p style="font-size:16px;">This week's job digest is built and waiting as a <strong>draft</strong>.</p>
      <p style="font-size:16px;">
        <strong>${result.count} jobs</strong> &nbsp;&middot;&nbsp; ${result.name}<br>
        Subject line: ${result.subject}
      </p>
      <p><a href="${result.reviewUrl}" style="background:#FF1F7A;color:#fff;padding:12px 24px;text-decoration:none;font-weight:700;display:inline-block;">Review and send</a></p>`;
  } else if (result.status === 'skipped') {
    subject = `VA digest skipped this week`;
    body = `<p style="font-size:16px;">No draft was created: <strong>${result.reason}</strong>.</p>
            <p style="color:#6b6b6b;font-size:13px;">Nothing is wrong if this says there were no new jobs.</p>`;
  } else {
    subject = `VA digest FAILED`;
    body = `<p style="font-size:16px;">The weekly digest did not run, so nothing went out this week.</p>
            <pre style="background:#f4f4f4;padding:12px;font-size:13px;white-space:pre-wrap;">${result.error}</pre>
            <p style="color:#6b6b6b;font-size:13px;">No campaign exists for this week. Check <code>npx wrangler tail</code>.</p>`;
  }

  return sendEmail(env, subject, `<div style="font-family:Helvetica,Arial,sans-serif;max-width:560px;">${body}</div>`);
}

/**
 * Generic Resend send. Only ever addresses REPORT_TO - it has no access to
 * the MailerLite subscriber list and must not gain one.
 */
export async function sendEmail(env, subject, html) {
  if (!env.RESEND_KEY) return { skipped: 'no RESEND_KEY configured' };
  const to = env.REPORT_TO || 'morganmessick@gmail.com';

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: 'Virtueasy Jobs <onboarding@resend.dev>',
      to: [to],
      subject,
      html,
    }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return { sent: true, to };
}

export function weekStamp(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

export function campaignName(stamp = weekStamp()) {
  return `VA Job Digest - week of ${stamp}`;
}

async function ml(apiKey, path, options = {}) {
  const res = await fetch(`${ML_API}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options.headers || {}),
    },
  });
  const raw = await res.text();
  let body = null;
  try { body = JSON.parse(raw); } catch { /* non-JSON error page */ }
  return { ok: res.ok, status: res.status, body, raw, headers: res.headers };
}

/**
 * Guard against a double-run building this week's digest twice.
 *
 * Checks sent and ready campaigns as well as drafts. While the run stopped
 * at a draft, that unsent draft was itself the evidence of a prior run. Now
 * that the run sends, a second run would find no draft left, build a fresh
 * one and blast the list twice in one week - so a sent campaign has to
 * count as evidence too.
 *
 * A failed lookup used to return false and accept the risk of a duplicate
 * draft. That was the right trade for a draft and the wrong one for a send,
 * so mlPaginate's throw is left to propagate and the run aborts instead.
 *
 * Returns the status it matched under, or null if this week is unbuilt.
 */
async function campaignExistsForWeek(apiKey, name) {
  for (const status of ['draft', 'ready', 'sent']) {
    const campaigns = await mlPaginate(apiKey, `/campaigns?filter[status]=${status}`);
    if (campaigns.some(c => c.name === name)) return status;
  }
  return null;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * MailerLite allows ~120 requests a minute.
 *
 * Paces every call and backs off when told to. Honours Retry-After when the
 * response carries it, since guessing shorter just burns the next attempt.
 */
async function mlWithRetry(apiKey, path, options = {}, attempts = 3) {
  let res;
  for (let i = 0; i < attempts; i++) {
    await sleep(550); // ~109 req/min, comfortably under the ceiling
    res = await ml(apiKey, path, options);
    if (res.status !== 429) return res;
    const retryAfter = Number(res.headers?.get?.('Retry-After')) || 0;
    await sleep(retryAfter ? retryAfter * 1000 : 5000 * (i + 1));
  }
  return res;
}

/** Page through a MailerLite collection endpoint, following its cursor. */
async function mlPaginate(apiKey, path) {
  const out = [];
  let cursor = null;
  // A hard page cap. The list is ~145 people; anything past 50 pages means
  // the cursor is not advancing and we would otherwise loop forever.
  for (let page = 0; page < 50; page++) {
    const sep = path.includes('?') ? '&' : '?';
    const url = `${path}${sep}limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const res = await ml(apiKey, url);
    if (!res.ok) throw new Error(`MailerLite HTTP ${res.status} on ${path}: ${res.raw.slice(0, 200)}`);
    out.push(...(res.body?.data || []));
    cursor = res.body?.meta?.next_cursor || null;
    if (!cursor) break;
  }
  return out;
}

/**
 * Move job board subscribers who are past the welcome sequence into the
 * digest group. Runs before every digest build.
 *
 * Uses account-level `subscribed_at`, which is not the same as the date they
 * joined the job board group. Someone already on another Virtueasy list who
 * later joins the job board looks old enough on day one and will get the
 * next digest while still mid-sequence. Rare, and the failure is one extra
 * email rather than a missed one, so it is not worth a per-group lookup.
 */
export async function syncDigestReady(apiKey) {
  const cutoff = Date.now() - WELCOME_GRACE_DAYS * 86400000;

  const [members, ready] = await Promise.all([
    mlPaginate(apiKey, `/groups/${GROUP_ID}/subscribers`),
    mlPaginate(apiKey, `/groups/${DIGEST_READY_GROUP_ID}/subscribers`),
  ]);

  const alreadyReady = new Set(ready.map(s => s.id));

  // An unparseable date is treated as too new. Better to delay someone's
  // first digest by a week than to blast a subscriber mid-sequence.
  const pending = members.filter(s => !alreadyReady.has(s.id));
  const due = pending.filter(s => {
    const t = new Date(s.subscribed_at).getTime();
    return !isNaN(t) && t < cutoff;
  });
  // Counted from the filter, not by subtracting successes. Deriving it meant
  // a failed add was indistinguishable from someone legitimately still in
  // the sequence, which hid 28 rate-limit failures behind a plausible number.
  const inSequence = pending.length - due.length;

  // Added in batches, never one call each. Cloudflare's free plan allows 50
  // outside requests per run. On 2026-12-20 and 12-27 about 40 people were due,
  // the one-by-one adds used up the allowance, and both the send and the alert
  // email after it were refused. Anyone past the cap below waits a week.
  let added = 0;
  const failed = [];
  const batchable = due.slice(0, ML_BATCH_SIZE * MAX_PROMOTION_BATCHES);
  for (let i = 0; i < batchable.length; i += ML_BATCH_SIZE) {
    const chunk = batchable.slice(i, i + ML_BATCH_SIZE);
    let responses = [];
    try {
      const res = await mlWithRetry(apiKey, '/batch', {
        method: 'POST',
        body: JSON.stringify({
          requests: chunk.map(s => ({
            method: 'POST',
            path: `api/subscribers/${s.id}/groups/${DIGEST_READY_GROUP_ID}`,
          })),
        }),
      }, 2);
      if (res.ok) responses = res.body?.responses || [];
      else console.error(`digest: promotion batch refused - HTTP ${res.status}`);
    } catch (err) {
      console.error(`digest: promotion batch failed - ${err.message}`);
    }
    // Responses come back in request order. A missing one counts as failed.
    chunk.forEach((s, n) => {
      const code = responses[n]?.code;
      if (code >= 200 && code < 300) added++;
      else failed.push(s.id);
    });
  }

  // Not fatal. A subscriber who misses this week's promotion gets picked up
  // by next week's run, so the digest still goes out to everyone else.
  if (failed.length) {
    console.error(`digest: ${failed.length} of ${due.length} promotions failed, they retry next run`);
  }

  return { added, failed: failed.length, eligible: alreadyReady.size + added, inSequence };
}

/**
 * Build this week's digest and create it as a MailerLite draft.
 *
 * This is the build half only - it creates and stops. The scheduled run
 * calls createAndSendDigest below, which sends what this returns; the
 * manual CLI calls this directly so a by-hand run still stops at a draft.
 */
export async function createDigestDraft(apiKey, jobsService = null) {
  const all = await fetchJobs(jobsService);
  const jobs = selectEarlyAccess(all);

  if (!jobs.length) {
    return { status: 'skipped', reason: 'no new jobs this week', total: all.length, count: 0 };
  }

  const name = campaignName();
  const existing = await campaignExistsForWeek(apiKey, name);
  if (existing) {
    return {
      status: 'skipped',
      reason: existing === 'sent'
        ? "this week's digest has already been sent"
        : `a ${existing} campaign already exists for this week`,
      name,
      count: jobs.length,
    };
  }

  // Promote anyone who has finished the welcome sequence, then check there is
  // actually someone to send to. A campaign aimed at an empty group is a
  // draft that cannot be sent, which is a confusing thing to review.
  const audience = await syncDigestReady(apiKey);
  if (!audience.eligible) {
    return {
      status: 'skipped',
      reason: `no subscribers past the ${WELCOME_GRACE_DAYS}-day welcome sequence yet`,
      count: jobs.length,
    };
  }

  const subject = `${jobs.length} new VA jobs this week`;
  const html = renderEmail(jobs);

  const res = await ml(apiKey, '/campaigns', {
    method: 'POST',
    body: JSON.stringify({
      name,
      type: 'regular',
      groups: [DIGEST_READY_GROUP_ID],
      emails: [{ subject, from: FROM, from_name: FROM_NAME, content: html }],
    }),
  });

  if (!res.ok) {
    throw new Error(`MailerLite HTTP ${res.status}: ${res.raw.slice(0, 300)}`);
  }

  const c = res.body.data;
  return {
    status: 'created',
    id: c.id,
    name,
    subject,
    count: jobs.length,
    total: all.length,
    audience,
    reviewUrl: `https://dashboard.mailerlite.com/campaigns/${c.id}/edit`,
  };
}

/**
 * Hand a built campaign to MailerLite for immediate delivery.
 *
 * `instant` is MailerLite's own word for send-now on the schedule endpoint;
 * there is no separate send endpoint. A non-2xx leaves the campaign as a
 * draft, so the caller can report it as still sendable by hand.
 */
export async function sendCampaign(apiKey, campaignId) {
  const res = await ml(apiKey, `/campaigns/${campaignId}/schedule`, {
    method: 'POST',
    body: JSON.stringify({ delivery: 'instant' }),
  });
  if (!res.ok) {
    throw new Error(`MailerLite HTTP ${res.status} sending campaign ${campaignId}: ${res.raw.slice(0, 300)}`);
  }
  return res.body?.data ?? null;
}

/**
 * Build this week's digest and send it.
 *
 * The run used to stop at a draft for Morgan to send by hand. It is the same
 * email every week off the same feed, so that review approved an unchanged
 * template; she asked for it to send on its own and to be told afterwards.
 *
 * The build stays a separate step so a failed send leaves a complete draft
 * behind rather than nothing. That case returns `send_failed`, which the
 * reminder reports as needing her - the one path that still does.
 */
export async function createAndSendDigest(apiKey, jobsService = null) {
  const result = await createDigestDraft(apiKey, jobsService);
  if (result.status !== 'created') return result;

  try {
    await sendCampaign(apiKey, result.id);
  } catch (err) {
    return { ...result, status: 'send_failed', error: err.message };
  }

  return {
    ...result,
    status: 'sent',
    sentAt: new Date().toISOString(),
    reportUrl: `https://dashboard.mailerlite.com/campaigns/${result.id}/reports`,
  };
}
