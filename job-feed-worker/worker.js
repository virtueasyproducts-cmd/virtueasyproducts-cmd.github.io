const JOBICY_API = "https://jobicy.com/api/v2/remote-jobs";
const REMOTIVE_API = "https://remotive.com/api/remote-jobs";
const REMOTEOK_API = "https://remoteok.com/api";
const HIMALAYAS_API = "https://himalayas.app/jobs/api/search";
const FREELANCER_API = "https://www.freelancer.com/api/projects/0.1/projects/active";

// ── QUERIES & FEEDS ──────────────────────────────────────────────

const REMOTEOK_TAGS = ["virtual-assistant", "assistant", "admin", "operations", "social-media"];
const HIMALAYAS_QUERIES = ["virtual assistant", "executive assistant", "operations coordinator", "administrative assistant", "personal assistant", "social media assistant"];
const JOBICY_QUERIES = [{ industry: "admin-support" }, { industry: "smm" }];
const REMOTIVE_CATEGORIES = ["virtual-assistant", "business", "admin"];
const WWR_FEEDS = [{ url: "https://weworkremotely.com/categories/remote-management-and-finance-jobs.rss", category: "management" }];
const FREELANCER_QUERIES = ["virtual assistant", "data entry", "executive assistant"];

// JSearch (RapidAPI) Query - Aggregates LinkedIn, Indeed, Glassdoor, etc.
const JSEARCH_QUERY = "Virtual Assistant"; 

// ── REFINED FILTERS ──────────────────────────────────────────────

const REQUIRE_TITLE_KEYWORDS = [
  "virtual assistant", "executive assistant", "administrative", "admin",
  "personal assistant", "assistant", "ea", "va", "secretary", "receptionist",
  "office manager", "chief of staff", "clerk", "data entry", "bookkeeper",
  "operations", "coordinator", "associate", "specialist", "project manager", 
  "project assistant", "social media", "community manager", "content coordinator"
];

const EXCLUDE_TITLE_KEYWORDS = [
  "engineer", "developer", "software", "backend", "frontend", "fullstack",
  "ios", "android", "devops", "qa", "site reliability", "machine learning", 
  "data scientist", "security", "network", "cloud", "blockchain", "crypto",
  "sysadmin", "it support", "vp", "director", "president", "head of", "principal", 
  "nurse", "physician", "surgeon", "therapist", "counselor", "medical", "dental",
  "attorney", "lawyer", "call center", "customer support", "customer service",
  "help desk", "helpdesk", "technical support"
];

const EXCLUDE_COMPANY_KEYWORDS = ["staffing", "recruiting", "temp agency", "hospital", "law firm"];

const escapeRegExp = (string) => string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function isTitleAllowed(title) {
  const t = title.toLowerCase();
  const hasExcluded = EXCLUDE_TITLE_KEYWORDS.some(kw => new RegExp(`\\b${escapeRegExp(kw)}\\b`, 'i').test(t));
  if (hasExcluded) return false;
  return REQUIRE_TITLE_KEYWORDS.some(kw => new RegExp(`\\b${escapeRegExp(kw)}\\b`, 'i').test(t));
}

function isCompanyAllowed(company) {
  if (!company) return true;
  return !EXCLUDE_COMPANY_KEYWORDS.some(kw => company.toLowerCase().includes(kw));
}

// An undated or unreadable date is dropped, never stamped with the fetch time: every page sorts and
// labels by postedAt, so a fake "today" put weeks-old US listings at the top as new (2026-12-07).
function isRecent(postedAt) {
  if (!postedAt) return false;
  const postDate = new Date(postedAt);
  if (isNaN(postDate.getTime())) return false;
  const fourWeeksAgo = new Date();
  fourWeeksAgo.setDate(fourWeeksAgo.getDate() - 28);
  return postDate >= fourWeeksAgo;
}

// ── WHO CAN APPLY ────────────────────────────────────────────────
// Every job carries `location` (where the source says it is open, as text, or null) and `openToPH`:
// true = open worldwide or names the Philippines / Asia; false = names other places only;
// null = the source did not say. Most Virtueasy buyers are in the Philippines and Pakistan.

const PH_RE = /\b(philippines|filipinos?|asia|apac|southeast asia)\b|\(ph\)/i;
// In a title only the country itself counts: "APAC" in a title has meant China and Japan only.
const TITLE_PH_RE = /\b(philippines|filipinos?)\b|\(ph\)/i;
const WORLD_RE =/\b(worldwide|anywhere|global|globally|world)\b/i;
const TITLE_ONLY_RE = /\b(us|usa|u\.s\.?|united states|canada|uk|australia|latam|eu|europe|emea)[\s-]*(only|based|residents?)\b/i;

function openToPHFromText(loc) {
  if (!loc || !String(loc).trim()) return null;
  if (PH_RE.test(loc) || WORLD_RE.test(loc)) return true;
  return false;
}

// The title wins over the source's location field: "US ONLY" or "(PH)" in a title is the employer talking.
function withAccess(job, location, openToPH) {
  let open = openToPH, where = location || null;
  const only = (job.title || "").match(TITLE_ONLY_RE);
  if (only) { open = false; where = `${only[0]} (from the title)`; }
  else if (TITLE_PH_RE.test(job.title || "")) open = true;
  return { ...job, location: where, openToPH: open };
}

// JSearch sends one of three date fields depending on the listing. "3 days ago" is relative to now.
function jsearchPostedAt(job) {
  if (job.job_posted_at_datetime_utc) return job.job_posted_at_datetime_utc;
  if (typeof job.job_posted_at_timestamp === "number" && job.job_posted_at_timestamp > 0) {
    return new Date(job.job_posted_at_timestamp * 1000).toISOString();
  }
  const rel = String(job.job_posted_at || "").toLowerCase();
  if (/just posted|today|just now/.test(rel)) return new Date().toISOString();
  const m = rel.match(/(\d+)\+?\s*(minute|hour|day|week|month)s?\s+ago/);
  if (m) {
    const ms = { minute: 6e4, hour: 36e5, day: 864e5, week: 6048e5, month: 2592e6 }[m[2]];
    return new Date(Date.now() - Number(m[1]) * ms).toISOString();
  }
  return null;
}

const WORLD_DESC_RE = /\b(open to (candidates|applicants) (from )?(anywhere|worldwide)|work from anywhere in the world|hiring worldwide)\b/i;

// ── FETCH FUNCTIONS ──────────────────────────────────────────────

let jsearchDateFields = null, jsearchReturned = null, jsearchSample = null, jsearchPageDated = null;

async function pageDatePosted(link) {
  try {
    const res = await fetch(link, { headers: { "User-Agent": "Mozilla/5.0 (compatible; Virtueasy/1.0)" }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const html = await res.text();
    const m = html.match(/"datePosted"\s*:\s*"([^"]+)"/);
    if (!m) return null;
    const d = new Date(m[1]);
    return isNaN(d.getTime()) || d.getTime() > Date.now() + 864e5 ? null : d.toISOString();
  } catch (_) { return null; }
}

async function fetchJSearch(query, env) {
  if (!env || !env.RAPIDAPI_KEY) return [];

  const params = new URLSearchParams({
    query: query,
    page: '1',
    num_pages: '1',
    date_posted: 'week',
    work_from_home: 'true',
    // Philippines since 2026-12-07: the US default returned only US-only listings with null dates.
    country: 'ph'
  });

  const url = `https://jsearch.p.rapidapi.com/search?${params}`;
  
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'x-rapidapi-key': env.RAPIDAPI_KEY,
        'x-rapidapi-host': 'jsearch.p.rapidapi.com'
      }
    });
    
    if (!res.ok) return [];
    const data = await res.json();
    // Shown in /refresh: the date-like fields JSearch actually sent, so a renamed field is visible.
    const first = (data.data || [])[0] || {};
    jsearchReturned = (data.data || []).length;
    jsearchSample = (data.data || []).map(j => [j.job_title, j.job_publisher, j.job_country, j.job_apply_link]);
    jsearchDateFields = Object.fromEntries(Object.entries(first).filter(([k]) => /post|date|time|ago/i.test(k)));

    // JSearch searches one country (default US) and tags each job with it. A US listing is US only
    // unless its own text says worldwide, and then it still needs a look, so it stays null.
    const mapped = (data.data || []).map(job => {
      const loc = [job.job_city, job.job_state, job.job_country].filter(Boolean).join(", ");
      const open = job.job_country === "PH" ? true : WORLD_DESC_RE.test(job.job_description || "") ? null : job.job_country ? false : null;
      return withAccess({
        id: `jsearch-${job.job_id || Math.random().toString(36).substring(2, 9)}`,
        title: job.job_title,
        company: job.employer_name,
        type: job.job_employment_type || "Full-time",
        category: "Virtual Assistant",
        url: job.job_apply_link || job.job_google_link || url,
        postedAt: jsearchPostedAt(job),
        source: job.job_publisher || "JSearch",
      }, loc, open);
    });
    // JSearch sends null dates (2026-12-07), and its date_posted filter is loose: "today" returned
    // listings 2 and 8 days old. So read the listing page's own schema.org datePosted. Pages that
    // block us (Indeed 401, JobLeads 403) stay undated and get dropped. Max 10 subrequests a run.
    await Promise.all(mapped.filter(j => !j.postedAt && j.url).slice(0, 10).map(async j => {
      j.postedAt = await pageDatePosted(j.url);
    }));
    jsearchPageDated = mapped.filter(j => j.postedAt).length;
    return mapped;
  } catch (err) {
    console.error("JSearch error:", err.message);
    return [];
  }
}

async function fetchWWR({ url, category }) {
  const res = await fetch(url, { headers: { "User-Agent": "Virtueasy/1.0" } });
  if (!res.ok) return [];
  const xml = await res.text();
  const items = xml.match(/<item>([\s\S]*?)<\/item>/g) || [];
  return items.map(item => {
    const titleMatch = item.match(/<title><!\[CDATA\[(.*?)\]\]><\/title>/) || item.match(/<title>(.*?)<\/title>/);
    const linkMatch = item.match(/<link>(.*?)<\/link>/);
    const pubDateMatch = item.match(/<pubDate>(.*?)<\/pubDate>/);
    const regionMatch = item.match(/<region>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/region>/);
    const region = regionMatch ? regionMatch[1].trim() : null;
    let rawTitle = titleMatch ? titleMatch[1].trim() : "Unknown Job";
    let company = "Unknown Company", title = rawTitle;
    if (rawTitle.includes(":")) {
      const parts = rawTitle.split(":");
      company = parts[0].trim(); title = parts.slice(1).join(":").trim();
    }
    return withAccess({
      id: `wwr-${Math.random().toString(36).substring(2, 9)}`, title, company, type: "Full-time", category,
      url: linkMatch ? linkMatch[1].trim() : "", postedAt: pubDateMatch ? pubDateMatch[1].trim() : null,
      source: "WeWorkRemotely",
    }, region, openToPHFromText(region));
  });
}

async function fetchFreelancer(query) {
  const params = new URLSearchParams({ query, limit: 50, compact: true });
  const res = await fetch(`${FREELANCER_API}?${params}`, { headers: { "User-Agent": "Virtueasy/1.0" } });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.result.projects || []).map(p => {
    const country = p.location && p.location.country && p.location.country.name;
    const loc = p.local ? (country ? `${country} (local job)` : "Local job") : country || "Worldwide (any Freelancer.com bidder)";
    const open = p.local ? (country ? openToPHFromText(country) : false) : country ? openToPHFromText(country) : true;
    return withAccess({
      id: `freelancer-${p.id}`, title: p.title, company: "Freelancer Client",
      type: p.type === "hourly" ? "Hourly Contract" : "Fixed Price", category: "Virtual Assistant",
      salary: p.budget ? `${p.budget.minimum}-${p.budget.maximum} ${p.currency.code}` : null,
      url: `https://www.freelancer.com/projects/${p.seo_url || p.id}`, postedAt: new Date(p.submitdate * 1000).toISOString(),
      source: "Freelancer.com",
    }, loc, open);
  });
}

async function fetchRemoteOK(tag) {
  const res = await fetch(`${REMOTEOK_API}?tag=${encodeURIComponent(tag)}`, { headers: { "User-Agent": "Virtueasy/1.0", "Accept": "application/json" } });
  if (!res.ok) return [];
  const data = await res.json();
  return (Array.isArray(data) ? data.slice(1) : []).map(j => withAccess({
    id: `remoteok-${j.id}`, title: j.position, company: j.company, type: "Full-time", category: tag,
    url: j.url, postedAt: j.date, source: "RemoteOK",
  }, j.location, openToPHFromText(j.location)));
}

async function fetchHimalayas(query) {
  const params = new URLSearchParams({ q: query, limit: 100 });
  const res = await fetch(`${HIMALAYAS_API}?${params}`, { headers: { "User-Agent": "Virtueasy/1.0" } });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.jobs || []).map(j => {
    const places = Array.isArray(j.locationRestrictions) ? j.locationRestrictions.map(x => (typeof x === "string" ? x : x && x.name)).filter(Boolean) : [];
    const loc = places.length ? places.join(", ") : "Worldwide";
    return withAccess({
    id: `himalayas-${j.guid}`, title: j.title, company: j.companyName, type: j.employmentType || "Full-time",
    // pubDate arrives as unix SECONDS; passed raw it parsed as Jan 1970 and isRecent() dropped nearly every Himalayas job.
    salary: j.minSalary && j.maxSalary ? `${j.minSalary}-${j.maxSalary} ${j.currency || "USD"}${j.salaryPeriod ? "/" + j.salaryPeriod : ""}` : null,
    url: j.applicationLink, postedAt: typeof j.pubDate === "number" ? new Date(j.pubDate * 1000).toISOString() : j.pubDate, source: "Himalayas",
    }, loc, places.length ? openToPHFromText(loc) : true);
  });
}

async function fetchJobicy(query) {
  const params = new URLSearchParams({ count: 100, industry: query.industry });
  const res = await fetch(`${JOBICY_API}?${params}`, { headers: { "User-Agent": "Virtueasy/1.0" } });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.jobs || []).map(j => withAccess({
    id: `jobicy-${j.id}`, title: j.jobTitle, company: j.companyName, type: j.jobType || "Full-time",
    url: j.url, postedAt: j.pubDate, source: "Jobicy",
  }, j.jobGeo, openToPHFromText(j.jobGeo)));
}

async function fetchRemotive(category) {
  const params = new URLSearchParams({ limit: 100, category });
  const res = await fetch(`${REMOTIVE_API}?${params}`, { headers: { "User-Agent": "Virtueasy/1.0" } });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.jobs || []).map(j => withAccess({
    id: `remotive-${j.id}`, title: j.title, company: j.company_name, type: j.job_type || "Full-time",
    url: j.url, postedAt: j.publication_date, source: "Remotive",
  }, j.candidate_required_location, openToPHFromText(j.candidate_required_location)));
}

// ── MAIN RUNNER ──────────────────────────────────────────────────

async function runFetch(env) {
  const allJobs = [];
  
  async function fetchSequential(items, fetchFn, source, requiresEnv = false) {
    for (const item of items) {
      try { 
        const jobs = requiresEnv ? await fetchFn(item, env) : await fetchFn(item); 
        allJobs.push(...jobs); 
      } 
      catch (err) { console.error(`${source} error:`, err.message); }
    }
  }

  // Trigger all platforms to fetch data concurrently to speed up Worker execution time
  await Promise.all([
    fetchSequential(JOBICY_QUERIES, fetchJobicy, "Jobicy"),
    fetchSequential(REMOTIVE_CATEGORIES, fetchRemotive, "Remotive"),
    fetchSequential(REMOTEOK_TAGS, fetchRemoteOK, "RemoteOK"),
    fetchSequential(HIMALAYAS_QUERIES, fetchHimalayas, "Himalayas"),
    fetchSequential(WWR_FEEDS, fetchWWR, "WWR"),
    fetchSequential(FREELANCER_QUERIES, fetchFreelancer, "Freelancer"),
    fetchSequential([JSEARCH_QUERY], fetchJSearch, "JSearch", true) // requiresEnv = true to pass the secret
  ]);

  const filtered = allJobs.filter(j => isTitleAllowed(j.title) && isCompanyAllowed(j.company) && isRecent(j.postedAt))
    .map(j => ({ ...j, postedAt: new Date(j.postedAt).toISOString() })); // one format; WWR sends RFC 822
  
  // Final Deduplication
  const seen = new Set();
  const final = filtered.filter(j => {
    const key = `${j.company}-${j.title}`.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => new Date(b.postedAt) - new Date(a.postedAt));

  const undated = allJobs.filter(j => !j.postedAt || isNaN(new Date(j.postedAt).getTime())).length;
  const openToPH = final.filter(j => j.openToPH === true).length;
  const payload = { updatedAt: new Date().toISOString(), count: final.length, openToPH, droppedUndated: undated, jobs: final };
  
  // Save to Cloudflare KV Namespace (Ensure your KV is bound to the variable VA_JOBS)
  await env.VA_JOBS.put("jobs", JSON.stringify(payload));
  console.log(`Stored ${final.length} deduplicated jobs in KV`);
  
  return payload;
}

// ── WORKER EXPORT ────────────────────────────────────────────────

export default {
  // Runs based on the cron trigger you setup in Cloudflare
  async scheduled(event, env, ctx) { 
    ctx.waitUntil(runFetch(env)); 
  },
  
  // Handles manual web requests
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cors = { 
      "Access-Control-Allow-Origin": "*", 
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Content-Type": "application/json" 
    };
    
    // Handle CORS preflight requests
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });

    // Endpoint to manually force the worker to fetch new jobs right now
    if (url.pathname === "/refresh") {
      const given = url.searchParams.get("secret");
      const okSecret = given && (given === env.REFRESH_SECRET || (env.CHECK_SECRET && given === env.CHECK_SECRET));
      if (!okSecret) return new Response("Unauthorized", { status: 401 });
      const res = await runFetch(env);
      const bySource = {};
      for (const j of res.jobs) bySource[j.source] = (bySource[j.source] || 0) + 1;
      return new Response(JSON.stringify({ ok: true, count: res.count, openToPH: res.openToPH, droppedUndated: res.droppedUndated, bySource, jsearchReturned, jsearchPageDated, jsearchDateFields, jsearchSample, updatedAt: res.updatedAt }), { headers: cors });
    }
    
    // Endpoint your front-end website will hit to pull the jobs list
    if (url.pathname === "/jobs") {
      const data = await env.VA_JOBS.get("jobs");
      return new Response(data || '{"jobs":[], "count":0, "updatedAt":null}', { headers: cors });
    }
    
    return new Response("Not Found", { status: 404 });
  }
};