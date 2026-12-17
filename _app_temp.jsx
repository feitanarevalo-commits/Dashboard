const { useState, useEffect, useCallback, useRef } = React;
// All constants (PLATFORMS, STATUSES, STATUS_TAGS, TAG_COLORS,
// DEFAULT_CONFIG, SAMPLE_LEADS, SAMPLE_HISTORY) come from config.js

// ─── UTILS ────────────────────────────────────────────────
function getRowClass(lead) {
  const c = lead.campaigns||[];
  const v = c.includes('VIRALS') || c.includes('VVV');
  if(c.includes('MSN') && v) return 'row-both';
  if(c.includes('MSN')) return 'row-msn';
  if(v) return 'row-vvv';
  return '';
}
function avatarLetter(name){ return name ? name[0].toUpperCase() : '?'; }
function hasStatusTag(lead){ return STATUS_TAGS.some(t=>lead.tags.includes(t)); }
// Any status whose text contains "contacted" (e.g. a Close "Recently Contacted"
// status) counts as Contacted — so those leads land in the Contacted tab and run
// on the recycle clock exactly like a plain "Contacted" lead.
function isContacted(lead){ return !!(lead && (lead.tags||[]).some(t=>{ const s=String(t); return /contacted/i.test(s) && !/\bnot[\s-]*contacted/i.test(s); })); }
// Directly "Contacted" — a fresh contact the rep made, EXCLUDING the imported
// "Recently Contacted" Close status. Used by the rep's daily "Contacted (today)"
// counter so it reflects work done that day, not pre-contacted imports.
function isDirectContacted(lead){ return !!(lead && (lead.tags||[]).some(t=>{ const s=String(t); return /contacted/i.test(s) && !/\bnot[\s-]*contacted/i.test(s) && !/recently[\s-]*contacted/i.test(s); })); }
// Already present in the Close CRM. Tracked as a FLAG (not a status tag) so it
// shows as a badge under the channel name and marks origin=Imported, while the
// lead keeps its real status tag (e.g. Potential). Legacy 'Existing Leads' tag
// still counts for older leads that haven't been migrated.
function isInClose(lead){ return !!(lead && (lead.inClose || lead.fromClose || lead.closeLeadId || (lead.tags||[]).includes('Existing Leads'))); }
// A rep's "workable" lead — what counts toward their lead count: only Potential
// or High Ticket (HT). Pending Qualification, Contacted and For Recycle are NOT
// counted even though they're assigned to the rep — they live in their own tabs.
function isWorkable(lead){ return !!(lead && ((lead.tags||[]).includes('Potential') || (lead.tags||[]).includes('HT'))); }
// Has this lead EVER been qualified as Potential/HT — not just right now?
// The Home KPIs count fresh/imported off this, so a raw bulk sheet import (which
// arrives untagged) doesn't read as a mountain of fresh leads nobody has worked.
// It reads the lead's own timeline first, so a lead that was qualified, then
// contacted, recycled and picked up by someone else still counts as qualified
// work. The tag check is the fallback for leads that predate history events.
function isQualifiedLead(lead){
  if(!lead) return false;
  if(isWorkable(lead)) return true;
  return (lead.history||[]).some(e=>e && e.type==='qualified');
}
// The taggable statuses shown on every lead picker. Driven by the admin-editable
// config.statusTags (so "+ Add tag" in Customize actually adds a usable tag),
// with HT always available. Falls back to the built-in STATUSES.
function statusOptions(config){
  const base=(config&&Array.isArray(config.statusTags)&&config.statusTags.length)?config.statusTags:STATUSES;
  return [...new Set([...base,'HT','Invalid','Won'])];
}
// Status tags that have their OWN dedicated tab. A lead carrying one has "landed"
// there and should leave the general Scraper / Lead Management lists.
// 'NQ' (Not Qualified) is its own dedicated tab — a lead a rep reviewed and
// rejected. Listing it here keeps NQ leads OUT of the general Scraper / Lead
// Management working lists (they've "landed" in the NQ tab), and out of Pending.
// 'Awaiting Potential' parks a lead a rep judged Potential-worthy but doesn't
// want to promote today (Close/SmartReach push off the Potential tag, and the
// daily count credits the day it's tagged Potential). It has its own tab; the
// rep re-tags it Potential the next day. Kept out of Pending and the general
// working lists, and NOT counted as workable until promoted.
const STATUS_TAB_TAGS = ['Pending Qualification','NQ','Awaiting Potential','Contacted','For Recycle','Partner','Won','Invalid'];   // 'Invalid' = manual dead-email tag → Invalid Emails tab; 'Won' = matched to a Close won opportunity → Won tab
// Already a signed partner — the lead is won. It leaves the rep's queue and the
// campaign tabs (it isn't workable pipeline any more) and lives in its own tab.
function isPartnerLead(lead){ return (lead&&(lead.tags||[]).includes('Partner'))||false; }
// Won in Close — matched from a won opportunity by close-won-sync (nightly + the
// admin 'Sync from Close' button). Like Partner it's out of the pipeline (never
// recycled, never in the Potential queue), but kept in its OWN tab so won deals
// are tracked apart from partners.
function isWonLead(lead){ return (lead&&(lead.tags||[]).includes('Won'))||false; }
// Deep link to the lead's page in Close. Only leads with a RESOLVED Close id get
// one — a lead that's on Close but whose id hasn't been backfilled yet has no
// addressable page, and a link to Close's home screen is worse than no link.
function closeLeadUrl(lead){
  const id=lead&&lead.closeLeadId;
  return id ? `https://app.close.com/lead/${id}/` : null;
}
// The channel's own page. Falls back to building one from the channel id so a
// lead imported without a URL is still openable.
function channelUrl(lead){
  if(!lead) return null;
  const u=String(lead.url||'').trim();
  if(u) return /^https?:\/\//i.test(u) ? u : 'https://'+u;
  const cid=String(lead.channelId||'').trim();
  return cid ? `https://www.youtube.com/channel/${cid}` : null;
}
// Where does this lead actually live in the dashboard? Search results say
// "Contacted Leads" rather than just naming the lead, so you know which tab to
// open to work it. Mirrors the tab predicates in App.renderMain, in the order a
// lead is routed: a dedicated status tab wins, then a pool, then its campaign.
// Returns {tab, label} — tab is the nav id so the result can jump straight there.
function leadLocation(lead, config){
  if(!lead) return {tab:'lead-mgmt', label:'Lead Management'};
  if(lead.archived) return {tab:'archive', label:'Archive'};
  const tags=lead.tags||[];
  if(isWonLead(lead))              return {tab:'won',     label:'Won'};
  if(tags.includes('Invalid'))     return {tab:'invalidemails', label:'Invalid Emails'};
  if(tags.includes('For Recycle')) return {tab:'recycle',  label:'For Recycle'};
  if(isPartnerLead(lead))          return {tab:'partner',  label:'Already Partner'};
  if(isContacted(lead))            return {tab:'contacted',label:'Contacted Leads'};
  if(tags.includes('Pending Qualification')) return {tab:'pending', label:'Pending Qualification'};
  if(lead.pool && !lead.assignedTo && (lead.campaigns||[]).length===0){
    const p={highticket:'High Ticket Pool',msn:'MSN Pool',virals:'VIRALS Pool',cs:'CS Pool'}[lead.pool];
    if(p) return {tab:'pool-'+lead.pool, label:p};
  }
  const camp=(config&&config.campaigns||[]).find(c=>(lead.campaigns||[]).includes(c.id));
  if(camp) return {tab:camp.id.toLowerCase(), label:camp.label+' Campaign'};
  if(!lead.assignedTo) return {tab:'lead-mgmt', label:'Unassigned · Lead Management'};
  return {tab:'lead-mgmt', label:'Lead Management'};
}
function hasTabStatusTag(lead){ return isContacted(lead) || STATUS_TAB_TAGS.some(t=>(lead.tags||[]).includes(t)); }
// Non-admins allowed into Lead Management, but SCOPED to only their own leads
// (they can view + edit leads assigned to them, never other reps'). Admins keep
// the full cross-team view. Add a name here to grant another rep the same.
const LEAD_MGMT_SOLO_REPS = ['Mikka'];
function canSeeLeadMgmt(user, isAdmin){ return !!(isAdmin || (user && LEAD_MGMT_SOLO_REPS.includes(user.name))); }
// Any status tag — built-in OR admin-added (config.statusTags). Used to drop a
// lead from the FRESH Scraper queue the moment it's triaged with any status.
function hasAnyStatusTag(lead, config){
  const tags=lead.tags||[];
  if(isContacted(lead)) return true;
  if(STATUS_TAGS.some(t=>tags.includes(t))) return true;
  if(STATUS_TAB_TAGS.some(t=>tags.includes(t))) return true;
  const custom=(config&&Array.isArray(config.statusTags))?config.statusTags:[];
  return custom.some(t=>tags.includes(t));
}
// Normalize a raw status/tag string from a sheet into a canonical STATUS_TAGS
// value, so tag-based routing (Potential → rep, Contacted → Contacted tab, …)
// works no matter how the sheet spells or cases it. Unknown tags pass through.
function canonTag(raw){
  const s=String(raw||'').trim();
  if(!s) return '';
  const k=s.toLowerCase().replace(/[^a-z]/g,'');
  const MAP={
    potential:'Potential', potentials:'Potential', potentiallead:'Potential', potentialleads:'Potential',
    contacted:'Contacted', contact:'Contacted', contacting:'Contacted',
    notqualified:'Not Qualified', nq:'Not Qualified', unqualified:'Not Qualified', disqualified:'Not Qualified',
    existingleads:'Existing Leads', existinglead:'Existing Leads', existing:'Existing Leads',
    forrecycle:'For Recycle', recycle:'For Recycle', recycled:'For Recycle', recycling:'For Recycle',
    duplicate:'Duplicate', duplicates:'Duplicate', dupe:'Duplicate', dup:'Duplicate',
    ht:'HT', hot:'HT', hotlead:'HT', hottlead:'HT',
  };
  return MAP[k] || s;
}
// Map an imported campaign value onto one of the dashboard's CONFIGURED campaigns,
// so a sheet that says "Virals" (or "viral", "vvv") resolves to the real campaign
// id "VIRALS (VVV)" instead of adding a second stray tag. Unknown values are kept
// verbatim. Matches by: exact (normalized) id/label, then id-prefix either way,
// then the viral/vvv brand family, then substring.
// The platform a lead really belongs to — URL first, because many hand-imported
// TikTok/Instagram leads carry platform "Youtube"; then the platform field.
function leadPlatform(l){
  const u=String((l&&(l.url||l.channelUrl))||'').toLowerCase();
  if(u.includes('tiktok.com')) return 'TikTok';
  if(u.includes('instagram.com')) return 'Instagram';
  if(u.includes('youtube.com')||u.includes('youtu.be')) return 'YouTube';
  const p=String((l&&l.platform)||'').toLowerCase();
  return p==='tiktok'?'TikTok':p==='instagram'?'Instagram':'YouTube';
}
// A campaign can be limited to certain platforms via campaign.platforms (e.g. CS =
// ['TikTok','Instagram']). A lead on another platform keeps the campaign tag but
// doesn't count toward, or show in, that campaign. No list = every platform.
function campaignCountsLead(c,l){ return !c || !Array.isArray(c.platforms) || !c.platforms.length || c.platforms.includes(leadPlatform(l)); }
function countsInCampaign(l,c){ return !!c && (l.campaigns||[]).includes(c.id) && campaignCountsLead(c,l); }
function canonCampaign(raw, campaigns){
  const v=String(raw||'').trim(); if(!v) return '';
  const list=Array.isArray(campaigns)?campaigns:[];
  const norm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]/g,'');
  const nv=norm(v); if(!nv) return v;
  const exact=list.find(c=>norm(c.id)===nv||norm(c.label)===nv); if(exact) return exact.id;
  const pre=list.find(c=>{const n=norm(c.id); return n&&(n.startsWith(nv)||nv.startsWith(n));}); if(pre) return pre.id;
  if(/viral|vvv/.test(nv)){ const vir=list.find(c=>/viral|vvv/.test(norm(c.id))); if(vir) return vir.id; }
  const inc=list.find(c=>{const n=norm(c.id); return n&&(n.includes(nv)||nv.includes(n));}); if(inc) return inc.id;
  return v;
}

// ─── LEAD ORIGIN: Fresh vs Imported (re: Close.io) ─────────
// Fresh   = NOT yet on Close — still needs to be imported. The import queue.
// Imported= already on Close: it was pushed via "Send to Close" (importedToClose),
//           pulled back from Close (fromClose), or carries a Close lead id.
// "Send to Close" only sends Fresh leads and flips them to Imported on success,
// so the same lead is never pushed (and duplicated in Close) twice.
function leadOrigin(lead){
  // Manual override always wins — a rep's Origin toggle (or a sheet's IMPORTED
  // Yes/No column) sets this explicit flag.
  if(lead.imported === true) return 'Imported';
  if(lead.imported === false) return 'Fresh';
  // Otherwise decide from Close: a lead found in the real Close DB (the dedup
  // check tags it "Existing Leads") — or one pushed to / loaded from Close — is
  // already on Close, so it's an existing/imported lead, not fresh.
  if(lead.inClose || (lead.tags||[]).includes('Existing Leads')) return 'Imported';
  if(lead.importedToClose || lead.fromClose || lead.closeLeadId) return 'Imported';
  return 'Fresh';
}
// Convenience: a Fresh lead is one not yet on Close.
function isFresh(lead){ return leadOrigin(lead)==='Fresh'; }
// Where a lead ENTERED the system:
//   'import'  — Google-Sheet / agency import (source:'import') OR a MANUAL add
//               (source:'manual'). A hand-typed lead isn't scraped — it's manual data
//               entry, so it belongs with Sheet import, not Scraper.
//   'pool'    — a Lead Pool (HighTicket/MSN/VIRALS) filled by the automated scraper;
//               `l.pool` persists even after a rep claims it, so it's the reliable mark
//   'scraper' — the in-dashboard Scraper tool (source:'scraper') ONLY
//   'other'   — no provenance (e.g. loaded straight from Close, very old records)
// Falls back to the lead's first 'scraped' history event for records that pre-date the tags.
function leadSource(l){
  if(!l) return 'other';
  if(l.source==='import'||l.source==='manual') return 'import';
  if(l.pool==='highticket'||l.pool==='msn'||l.pool==='virals') return 'pool';
  if(l.source==='scraper') return 'scraper';
  const sc=(l.history||[]).find(e=>e && e.type==='scraped');
  if(sc){ const v=String(sc.via||'').toLowerCase();
    if(v.includes('import')||v.includes('manual')) return 'import';   // 'added manually' counts as import
    if(v.includes('pool')) return 'pool';
    return 'scraper';
  }
  return 'other';
}
// Was this lead FRESH WHEN WE FOUND IT — i.e. did the rep actually source it?
// leadOrigin() cannot answer that: pushing a lead to Close gives it a
// closeLeadId, which flips it to 'Imported'. So a rep's own fresh find reads
// "Imported" the moment they do their job, and diligent reps look like they
// sourced nothing. This reads the lead's own record instead:
//   'preexisting' — the Close dedup check flagged it, it was loaded from Close,
//                   or the rep manually marked it Imported
//   'sourced'     — we pushed it to Close ourselves (a 'close' event on its
//                   timeline), it's marked explicitly Fresh, or it was never
//                   on Close at all
//   'unknown'     — carries a Close id but no push record; predates history
//                   tracking, so there is genuinely no evidence either way
function leadSourcing(lead){
  if(!lead) return 'unknown';
  const tags=lead.tags||[];
  // PUSH EVIDENCE WINS. Close import only ever sends FRESH leads
  // (`isWorkable(l) && isFresh(l)`), so proof that we uploaded this lead is
  // proof it was fresh at that moment. Flags set AFTERWARDS must not override
  // it: the Close dedup check re-finds our own upload and sets inClose, and the
  // recycle flow sets imported:true — both would otherwise recategorise a lead
  // the rep genuinely sourced as "pre-existing".
  if(lead.importedToClose===true || (lead.history||[]).some(e=>e && e.type==='close')) return 'sourced';
  if(lead.imported===false) return 'sourced';
  if(lead.imported===true || lead.inClose || lead.fromClose || tags.includes('Existing Leads')) return 'preexisting';
  if(lead.closeLeadId) return 'unknown';
  return 'sourced';
}
function isSourcedFresh(lead){ return leadSourcing(lead)==='sourced'; }
// Canonical JSON — keys sorted at every level, so two objects with identical
// CONTENT always produce the same string.
//
// This is what stops mass no-op writes. Postgres jsonb does not preserve key
// order (it sorts by key length then bytewise), so a lead that round-trips
// through the database comes back ordered differently from the object the app
// sent. Plain JSON.stringify is order-sensitive, so any code path that rebuilds
// lead objects made EVERY lead look "changed" and the client pushed hundreds of
// byte-identical rows — bumping their versions, which in turn got other reps'
// in-flight edits rejected and made their tags appear to revert.
function stableStringify(v){
  if(v===null||typeof v!=='object') return JSON.stringify(v===undefined?null:v);
  if(Array.isArray(v)) return '['+v.map(stableStringify).join(',')+']';
  return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stableStringify(v[k])).join(',')+'}';
}
// Fields a rep can actually edit. Used to rescue a rejected save: we re-apply
// ONLY what they changed on top of the server's newer row.
//
// OWNERSHIP IS NOT IN THIS LIST, deliberately. `assignedTo`/`dateAssigned` used
// to be, and that is what sent JC's leads back to JC after Robert reassigned
// them to Rein: JC's tab held a base from before he claimed the lead, so the
// merge read "JC changed the owner" and re-asserted JC on top of Robert's newer
// row — then pushed it. The 11 leads that kept flipping were at version 48-50
// while the 29 that stuck were at 2-9.
//
// A reassignment is an authoritative act. Whoever reached the server last owns
// the lead, and a rejected save must never quietly overturn that. A real
// reassignment still works — it's a fresh write with its own history event, not
// a merge.
const LEAD_EDIT_FIELDS=['tags','campaigns','emails','lastContactDate',
  'contactDateManual','note','url','channelName','niche','followers','platform','imported','urlBroken','links','channels','agency','pool','qaStatus','qaBy','qaAt','smartReachAt','smartReachCampaign'];
// Merge a rejected local edit onto the server's newer row.
//   base   = what we believed the server held BEFORE our edit
//   local  = the rep's copy (base + their change)
//   server = the row the DB actually has now
// Anything the rep changed relative to `base` wins; everything else takes the
// server's value, so a teammate's concurrent change is preserved too. Without
// this the rep's edit was simply discarded and their tag "reverted".
function mergeLeadEdit(server, local, base){
  if(!server) return local;
  if(!local) return server;
  const out={...server};
  let changed=false;
  const same=(a,b)=>JSON.stringify(a===undefined?null:a)===JSON.stringify(b===undefined?null:b);
  LEAD_EDIT_FIELDS.forEach(f=>{
    if(!same(local[f], (base||{})[f])){ out[f]=local[f]; changed=true; }   // the rep touched this field
  });
  // History is append-only on both sides — union it, oldest first.
  const seen=new Set(), hist=[];
  [...(server.history||[]), ...(local.history||[])].forEach(e=>{
    if(!e) return;
    const k=[e.ts,e.type,e.actor,e.to,e.from].join('|');
    if(seen.has(k)) return; seen.add(k); hist.push(e);
  });
  hist.sort((a,b)=>String(a.ts||'').localeCompare(String(b.ts||'')));
  out.history=hist;
  return changed || hist.length!==((server.history||[]).length) ? out : server;
}
// "Scraped By" is a PEOPLE record — which teammate (rep or lead-gen) sourced the
// lead, so credit survives reassignment (e.g. JC scrapes → assigned to Mikka →
// still reads JC). The Make automation isn't a person, so pool leads have no
// human scraper and show "—" instead. The raw scrapedBy value is kept on the
// lead either way; this only controls what the column reports.
const AUTOMATION_SCRAPERS=['make scraper','make','make.com','automation','bot','scraper bot'];
function isAutomationScraper(lead){
  const s=String((lead&&lead.scrapedBy)||'').trim().toLowerCase();
  return !!s && AUTOMATION_SCRAPERS.includes(s);
}
function humanScraper(lead){
  const s=String((lead&&lead.scrapedBy)||'').trim();
  if(!s || isAutomationScraper(lead)) return '';
  return s;
}

// ─── PER-LEAD HISTORY ────────────────────────────────────
// An append-only record of everything that happened to a lead: who did it and
// exactly when. Lives on the lead itself (data.history in Supabase) so it
// travels with the record. Nothing here is ever edited or reordered.
const HISTORY_CAP=40;
// Ceiling on a stored undo payload. Single edits are ~1 KB; a bulk assign of 200
// is still small because undoSnap only keeps the fields undo needs. What this
// really guards is undelete/unarchive, which carry WHOLE leads — "Clear ALL
// leads" would otherwise write megabytes into one activity_log row.
const PAYLOAD_CAP_BYTES=64*1024;
// "Jul 9, 2026 · 2:34 PM" — 12-hour, local time.
function fmtHistDate(ts){
  const d=new Date(ts); if(isNaN(d)) return '';
  return d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});
}
function fmtHistTime(ts){
  if(!ts) return '';
  const d=new Date(ts); if(isNaN(d)) return '';
  const date=d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});
  const time=d.toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',hour12:true});
  return `${date} · ${time}`;
}
function histEvent(actor,type,extra){ return {ts:new Date().toISOString(), actor:actor||'', type, ...(extra||{})}; }
// The ownership + accountability chain. These events are NEVER trimmed, so a
// lead that has been scraped, qualified, contacted, recycled and picked up by
// someone else still shows every hand-off and who did what — which is also what
// the Home KPIs read from, so the numbers stay explainable after a recycle.
const HIST_KEY_TYPES=['scraped','qualified','assigned','recycle'];
// Append events, trimming to the cap. Only context events age out.
function pushHist(lead, evs){
  const add=(Array.isArray(evs)?evs:[evs]).filter(Boolean);
  if(!add.length) return (lead&&lead.history)||[];
  const h=[...((lead&&lead.history)||[]), ...add];
  if(h.length<=HISTORY_CAP) return h;
  const isKey=e=>HIST_KEY_TYPES.includes(e.type);
  const keys=h.filter(isKey);
  const rest=h.filter(e=>!isKey(e));
  const keep=rest.slice(Math.max(0, rest.length-Math.max(0,HISTORY_CAP-keys.length)));
  return [...keys,...keep].sort((a,b)=>String(a.ts||'').localeCompare(String(b.ts||'')));
}
// Derive events by diffing a lead before/after an edit. Only meaningful field
// changes are logged, so background writes (Close id backfill, urlBroken flags)
// don't spam the timeline.
function diffHistory(old, upd, actor){
  if(!old||!upd) return [];
  const evs=[];
  const oldTags=old.tags||[], newTags=upd.tags||[];
  const gained=newTags.filter(t=>!oldTags.includes(t));
  const lost=oldTags.filter(t=>!newTags.includes(t));
  gained.forEach(t=>{
    if(t==='Potential') evs.push({type:'qualified', from:lost.join(', '), to:'Potential'});
    else evs.push({type:'tag', from:lost.join(', '), to:t});
  });
  if(!gained.length && lost.length) evs.push({type:'tag', from:lost.join(', '), to:''});
  if((old.assignedTo||'')!==(upd.assignedTo||'')) evs.push({type:'assigned', from:old.assignedTo||'', to:upd.assignedTo||''});
  const oc=(old.campaigns||[]).join(', '), nc=(upd.campaigns||[]).join(', ');
  if(oc!==nc) evs.push({type:'campaign', from:oc, to:nc});
  if((old.lastContactDate||'')!==(upd.lastContactDate||'')) evs.push({type:'contact', from:old.lastContactDate||'', to:upd.lastContactDate||'', manual:!!upd.contactDateManual});
  if((old.note||'')!==(upd.note||'')) evs.push({type:'note', to:(upd.note?'added':'cleared')});
  // Contact-detail + identity edits also belong on the timeline — a replaced URL
  // or a changed email is exactly the kind of change someone later asks about.
  // (Followers is deliberately NOT diffed: enrichment refreshes it and would
  // flood the timeline with noise.)
  if((old.url||'')!==(upd.url||'')) evs.push({type:'url', from:old.url||'', to:upd.url||''});
  const oe=(old.emails||[]).join(', '), ne=(upd.emails||[]).join(', ');
  if(oe!==ne) evs.push({type:'emails', from:oe, to:ne});
  if((old.channelName||'')!==(upd.channelName||'')) evs.push({type:'renamed', from:old.channelName||'', to:upd.channelName||''});
  if(leadOrigin(old)!==leadOrigin(upd)) evs.push({type:'origin', to:leadOrigin(upd)});
  // NOTE: qaStatus is deliberately NOT diffed. The lead timeline is visible to
  // reps, and QA is our own review marker — it must leave no trace on their side.
  // Who marked it and when is kept on the lead as qaBy/qaAt and surfaced only in
  // the admin-only badge tooltip.
  if(!!old.urlBroken!==!!upd.urlBroken) evs.push({type:'link', to:upd.urlBroken?'broken':'working'});
  // closeLeadId is deliberately NOT diffed: the Contacted tab resolves it in the
  // background, which would log an automated backfill as if a rep did it. The
  // real "sent to Close" action logs its own event.
  const ts=new Date().toISOString();
  return evs.map(e=>({ts, actor:actor||'', ...e}));
}
// One-line human sentence for an event.
function histSentence(e){
  const who=e.actor||'Someone';
  switch(e.type){
    case 'scraped':   return `${who} scraped this lead`;
    case 'qualified': return `${who} tagged it Potential`;
    case 'assigned':  return e.to ? `${e.from?`Reassigned to ${e.to}`:`Assigned to ${e.to}`}` : `Unassigned from ${e.from}`;
    case 'tag':       return e.to ? `${who} tagged it ${e.to}` : `${who} cleared the status`;
    case 'campaign':  return e.to ? `${who} set campaign to ${e.to}` : `${who} cleared the campaign`;
    case 'close':     return `${who} sent it to Close.io`;
    case 'contact':   return e.manual ? `${who} corrected the last-contacted date` : (e.actor ? `${who} logged a contact` : `Contacted${e.tag?` (${e.tag})`:''}`);
    case 'recycle':   return e.via ? `Auto-recycled — ${e.via}` : `${who} recycled it — clock reset`;
    case 'merge':     return e.via ? `Merged — ${e.via}` : `${who} merged a duplicate record into this lead`;
    case 'smartreach':return `${who} sent it to SmartReach${e.to?` → ${e.to}`:''}`;
    case 'archive':   return e.to==='restored' ? `${who} restored it from the archive` : `${who} archived it`;
    case 'import':    return `${who} imported it`;
    case 'note':      return e.to==='cleared' ? `${who} cleared the note` : `${who} updated the note`;
    case 'url':       return e.from ? `${who} replaced the channel URL` : `${who} added the channel URL`;
    case 'emails':    return e.to ? `${who} updated the email(s) → ${e.to}` : `${who} removed the email(s)`;
    case 'renamed':   return `${who} renamed it${e.from?` (was "${e.from}")`:''}`;
    case 'origin':    return `${who} marked it ${e.to}${e.via?` · ${e.via}`:''}`;
    case 'link':      return e.to==='broken' ? `Flagged as a bad link${e.via?` · ${e.via}`:''}` : `Link verified working${e.via?` · ${e.via}`:''}`;
    default:          return `${who} updated the lead`;
  }
}
const HIST_ICON={scraped:'◎',qualified:'🏷',assigned:'→',tag:'🏷',campaign:'◆',close:'☁',contact:'✉',recycle:'↻',archive:'🗄',import:'⬆',note:'📝',url:'🔗',emails:'✉',renamed:'✎',origin:'⇄',link:'🔗',merge:'⧉',smartreach:'✉'};
function isRecycled(lead){
  return (lead.tags||[]).includes('For Recycle') || lead.recycled === true;
}
// ─── QA REVIEW ───────────────────────────────────────────
// Some reps' leads get checked by an admin before they count as done. Every lead
// starts Awaiting (an unset field reads as Awaiting, so nothing needs
// backfilling) and only an admin can move it to Done QA — the rep sees the state
// but can't mark their own work reviewed.
// Which reps are in the QA loop is config-driven (`config.qaReps`) so adding or
// removing someone doesn't need a code change; it defaults to Bella and Mica.
const QA_DEFAULT_REPS=['Bella','Mica'];
function qaReps(config){
  const r=config&&config.qaReps;
  return Array.isArray(r)?r:QA_DEFAULT_REPS;
}
function isQaRep(name,config){ return !!name && qaReps(config).includes(name); }
// A lead is only in the QA loop if it belongs to one of those reps.
function leadNeedsQA(lead,config){ return !!lead && isQaRep(lead.assignedTo,config); }
function leadQA(lead){ return (lead && lead.qaStatus==='Done QA') ? 'Done QA' : 'Awaiting'; }
// Recycle window (days) for a contacted lead — mirrors the Contacted tab:
// MSN = 90 days, VVV = 30 days, otherwise a 30-day default.
function recycleThresholdDays(lead){
  // Match on the campaign TEXT so "VIRALS", "VIRALS (VVV)", "VIRALS (CID)" and
  // plain "VVV" all get the 30-day recycle; MSN gets 90; everything else 30.
  const c=(lead.campaigns||[]).join(' ').toUpperCase();
  if(c.includes('MSN')||c.includes('MCN')) return 90;
  if(c.includes('VIRALS')||c.includes('VVV')) return 30;
  return 30;
}
// ─── RECENTLY-CONTACTED GUARD ────────────────────────────
// Another copy of this same channel — under ANY teammate — was contacted and is
// still inside its recycle window. Contacting it again now double-touches the
// creator, so the row is flagged and imports warn up-front. Returns
// {rep, days, left} or null. Reuses the same timezone-safe calendar-day maths as
// the recycle countdown, so "10 days ago" means the same thing everywhere.
// `recs` comes from the dup index: [{id, rep, contacted, lastContact, threshold}]
function contactWarnFor(lead, recs){
  if(!lead || !recs || !recs.length) return null;
  let best=null;
  recs.forEach(r=>{
    if(String(r.id)===String(lead.id) || !r.contacted || !r.lastContact) return;
    const d=toLocalDay(r.lastContact); if(!d) return;
    if(!best || d>best.date) best={date:d, rep:r.rep||'', threshold:r.threshold||30};
  });
  if(!best) return null;
  const days=dayDiff(best.date, new Date());
  if(days==null) return null;
  const left=best.threshold-days;
  if(left<=0) return null;          // already due for recycling — re-working it is fine
  return {rep:best.rep, days, left};
}
// Parse "1.5M" / "23K" / "12000" → a number for range filtering.
function parseFollowers(v){
  if(v==null) return 0;
  const s=String(v).trim().toUpperCase();
  const n=parseFloat(s.replace(/[^0-9.]/g,''))||0;
  if(s.includes('M')) return n*1e6;
  if(s.includes('K')) return n*1e3;
  return n;
}
function fmtFollowers(n){
  if(n>=1e6) return (n/1e6).toFixed(n%1e6?1:0)+'M';
  if(n>=1e3) return (n/1e3).toFixed(n%1e3?1:0)+'K';
  return String(n);
}
// Deterministic pseudo stat so placeholder ER/Growth look stable per lead
// (clearly cosmetic until real audience data is wired in).
function pseudoStat(seed, lo, hi){
  let h=0; const s=String(seed||'x');
  for(let i=0;i<s.length;i++){ h=(h*31+s.charCodeAt(i))>>>0; }
  return (lo + (h%1000)/1000*(hi-lo));
}

// Pull email addresses out of free text (a YouTube channel's description /
// "for business inquiries: x@gmail.com"). The Data API doesn't expose the gated
// business email, so this catches the ones creators list publicly.
function extractEmails(text){
  if(!text) return [];
  const m=String(text).match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g)||[];
  return [...new Set(m.map(e=>e.replace(/[.,;:>)\]]+$/,'').toLowerCase()))]
    .filter(e=>!/\.(png|jpg|jpeg|gif|webp)$/.test(e));
}
// Map a raw result from the Make/Apify scraper into a dashboard lead.
// Tolerant of field-name variations across Apify actors/platforms.
function mapDiscoveryResult(item, fallbackPlatform, i){
  item = item || {};
  const get=(...keys)=>{ for(const k of keys){ const v=item[k]; if(v!=null && v!=='') return v; } return ''; };
  // Support raw YouTube Data API search items (nested snippet / id objects).
  const sn = item.snippet || {};
  const idObj = (item.id && typeof item.id === 'object') ? item.id : {};
  const idStr = (typeof item.id === 'string') ? item.id : '';  // channels.list: id is the channel id
  const ytChannelId = sn.channelId || idObj.channelId || idStr || '';
  const ytThumb = (sn.thumbnails && (sn.thumbnails.high||sn.thumbnails.medium||sn.thumbnails.default)||{}).url || '';
  const name=get('channel_name','channelName','username','handle','ownerUsername','name','fullName') || sn.channelTitle || sn.title;
  let url=get('url','channel_url','channelUrl','profile_url','profileUrl','webUrl','link','video_url','videoUrl','inputUrl');
  if(!url){
    if(ytChannelId) url='https://www.youtube.com/channel/'+ytChannelId;
    else if(idObj.videoId) url='https://www.youtube.com/watch?v='+idObj.videoId;
  }
  // Subscriber/follower count — incl. YouTube channels.list statistics (nested).
  const stats=item.statistics||{};
  const followersRaw=get('followersCount','followers','subscriberCount','subscribers','subscribers_count','fansCount','fans') || stats.subscriberCount || '';
  const followers = followersRaw==='' ? '' :
    ((typeof followersRaw==='number' || /^\d+$/.test(String(followersRaw))) ? fmtFollowers(Number(followersRaw)) : String(followersRaw));
  const niche=get('niche','category','businessCategoryName','categoryName');
  // Email: explicit field first, then scraped from the channel description.
  const explicitEmail=get('email','publicEmail','businessEmail');
  const descText=[sn.description, item.description,
    (item.brandingSettings&&item.brandingSettings.channel&&item.brandingSettings.channel.description)].filter(Boolean).join('  ');
  const emails=[...new Set([...(explicitEmail?[String(explicitEmail).toLowerCase()]:[]), ...extractEmails(descText)])];
  const thumb=get('thumbnail','thumbnailUrl','avatar','profilePic','profilePicUrl','profilePicUrlHD','displayUrl','image','picture','imageUrl') || ytThumb;
  const channelId=get('channel_id','channelId','channelID','ownerId','authorId','userId','user_id') || ytChannelId;
  // Determine platform: explicit field → infer from URL → searched tab → fallback.
  let platform=item.platform || fallbackPlatform || '';
  if(!platform || platform==='All'){
    const u=String(url).toLowerCase();
    platform = (u.includes('youtube')||u.includes('youtu.be')) ? 'YouTube'
             : u.includes('tiktok') ? 'TikTok'
             : u.includes('instagram') ? 'Instagram'
             : (fallbackPlatform || 'YouTube');
  }
  return {
    id: Date.now()+Math.floor(Math.random()*1e6)+i,
    channelName: String(name||('influencer_'+(i+1))),
    url: String(url||''),
    platform: platform,
    niche: String(niche||''),
    followers: followers,
    emails: emails,
    thumbnail: thumb ? String(thumb) : '',
    channelId: channelId ? String(channelId) : '',
    addedAt: new Date().toISOString(),
    tags: [], campaigns: [], assignedTo: null, dateAssigned: null, lastContactDate: null, channels: [],
  };
}
// Stable identity key for de-duplicating leads. For YouTube, normalise to the
// bare channel id (UC…) whether it lives in channelId OR is embedded in the URL,
// so a scraped result (has channelId) matches a lead that only has the channel
// URL (e.g. an imported/manual Pending lead). Falls back to channelId > URL >
// name for non-YouTube leads.
// A YouTube channel id (UC…) found anywhere in a string, lowercased. Globally
// unique, so matching on it is zero-false-positive.
function _ucId(s){ const m=String(s||'').match(/UC[\w-]{20,}/i); return m?m[0].toLowerCase():''; }
// Canonical channel HANDLE/path from a URL — only real channel-identity forms
// (@handle, /c/Name, /user/Name, /channel/…). URL-decoded + unicode-safe so
// "@Comentários…" isn't truncated at the first non-ASCII char, and case/host/
// trailing-slash variants of the SAME channel collapse to one key. Returns '' for
// non-channel URLs (e.g. /watch?v=…) so distinct videos never merge.
function _channelHandle(u){
  let s=String(u||'');
  try{ s=decodeURIComponent(s); }catch(e){}
  s=s.trim().toLowerCase().replace(/^https?:\/\//,'').replace(/^www\./,'').replace(/^m\.youtube\.com/,'youtube.com');
  let m;
  if(m=s.match(/\/@([^\s/?#]+)/)) return '@'+m[1];
  if(m=s.match(/\/(c|user|channel)\/([^\s/?#]+)/)) return m[1]+'/'+m[2];
  if(m=s.match(/^@([^\s/?#]+)/)) return '@'+m[1];
  return '';
}
// TikTok / Instagram PROFILE key, namespaced by platform: "tt:@name" / "ig:name".
// Without the prefix a TikTok "@name" collided with a YouTube "@name" handle (two
// different creators read as one lead), and Instagram "/name/reels" vs "/name"
// variants of the same profile read as two. Post/reel URLs ("/p/…", "/reel/…")
// aren't profiles → '' so they fall through to the full-URL key.
const _IG_NON_PROFILE=new Set(['p','reel','reels','tv','explore','stories','accounts','direct','about','developer','legal']);
function _socialKey(u){
  let s=String(u||'');
  try{ s=decodeURIComponent(s); }catch(e){}
  s=s.trim().toLowerCase().replace(/^https?:\/\//,'').replace(/^(www\.|m\.|vm\.)/,'');
  let m;
  if(m=s.match(/^tiktok\.com\/@([^\s/?#]+)/)) return 'tt:@'+m[1];
  if((m=s.match(/^instagram\.com\/([^\s/?#]+)/)) && !_IG_NON_PROFILE.has(m[1])) return 'ig:'+m[1];
  return '';
}
function leadKey(l){
  if(!l) return '';
  // 1) YouTube channel id (UC…) — from channelId, then anywhere in url/channelUrl
  //    or a links[] entry. This is the strongest identity and never false-matches.
  const cid=String(l.channelId||'').trim();
  if(/^UC[\w-]{20,}$/i.test(cid)) return cid.toLowerCase();
  let uc=_ucId(l.url)||_ucId(l.channelUrl)||_ucId(cid);
  if(!uc && Array.isArray(l.links)) for(const x of l.links){ uc=_ucId(x&&(x.url||x)); if(uc) break; }
  if(uc) return uc;
  // 1b) TikTok / Instagram profile — before the handle step so "tiktok.com/@x"
  //     never collapses onto a YouTube "@x".
  const soc=_socialKey(l.url)||_socialKey(l.channelUrl);
  if(soc) return soc;
  // 2) Canonical channel handle/path — collapses URL-format variants of the same
  //    channel (trailing slash, /videos, case, %-encoding) that the raw-URL fallback
  //    used to miss, letting a real duplicate slip through as "distinct".
  const hnd=_channelHandle(l.url)||_channelHandle(l.channelUrl);
  if(hnd) return hnd;
  // 3) Full normalized URL (query PRESERVED, so different videos stay distinct),
  //    then channel name as the last resort for leads with no id/url at all.
  const nu=String(l.url||l.channelUrl||'').trim().toLowerCase().replace(/^https?:\/\//,'').replace(/^www\./,'').replace(/\/+$/,'');
  if(nu) return nu;
  return String(l.channelId || l.channelName || '').trim().toLowerCase();
}
// String hash used to split the MSN/VIRALS/recycle pools evenly across reps via
// `hash % repCount`. Uses cyrb53 (two independent 32-bit lanes → a 53-bit result).
// WHY not the old ×31 + fmix32: that finalizer still left a mod-5 correlation for
// our near-sequential "uc…" channel-id keys, so `%5` collapsed 117 MSN pool leads
// onto just 2 of 5 reps (60/54/1/1/1). cyrb53 %n is verified uniform on that same
// data (≈24 each). Keep the name (only the two pool-share funcs consume it).
function strHash32(s){
  const str=String(s||''); let h1=0xdeadbeef, h2=0x41c6ce57;
  for(let i=0;i<str.length;i++){ const ch=str.charCodeAt(i); h1=Math.imul(h1^ch,2654435761); h2=Math.imul(h2^ch,1597334677); }
  h1=Math.imul(h1^(h1>>>16),2246822507); h1^=Math.imul(h2^(h2>>>13),3266489909);
  h2=Math.imul(h2^(h2>>>16),2246822507); h2^=Math.imul(h1^(h1>>>13),3266489909);
  return 4294967296*(2097151&h2)+(h1>>>0);   // 53-bit unsigned; `%n` is uniform
}
// Parse the pipe-delimited Close description we write on push back into fields,
// e.g. "URL: x | Platform: YouTube | Niche: Fit | Followers: 90K | Status: Potential
// | Campaign: MSN | Rep: Pen | Assigned: 2026-06-23". Skips empty/null values.
function parseCloseDescription(desc){
  const out={};
  if(typeof desc!=='string' || !desc) return out;
  desc.split('|').forEach(part=>{
    const idx=part.indexOf(':'); if(idx<0) return;
    const k=part.slice(0,idx).trim().toLowerCase();
    const v=part.slice(idx+1).trim();
    if(!v || v.toLowerCase()==='null' || v.toLowerCase()==='undefined') return;
    if(['url','platform','niche','followers','status','campaign','rep','assigned'].includes(k)) out[k]=v;
  });
  return out;
}

// Cross-tab duplicate index: leadKey -> [{id, rep, contacted}] for every channel
// held by 2+ lead records. Provided at the App root so any LeadsTable row (in ANY
// rep / lead-gen / campaign / pool tab) can flag "this channel is also being worked
// elsewhere" without prop-drilling through every wrapper.
const DupContext = React.createContext(null);
// Is the signed-in user an admin? Context rather than a prop because the QA
// toggle lives deep inside LeadsTable, which is rendered from a dozen places
// (and via RepDashboard, which doesn't take an isAdmin prop at all).
const AdminContext = React.createContext({isAdmin:false,name:''});
// Live presence — who's signed in and whether they're active / idle / away.
const PresenceContext = React.createContext({online:[], me:''});
// Derive a status from a presence row. last_seen = heartbeat (tab open),
// last_active = last mouse/keyboard activity. Thresholds: >3m no activity = Idle,
// >10m = Away (AFK); no heartbeat for 90s = Offline (drops off the online list).
function presenceStatus(u){
  const now=Date.now();
  const seen=now-new Date(u.last_seen).getTime();
  const idleMs=now-new Date(u.last_active||u.last_seen).getTime();
  if(seen>90000)       return {key:'offline',label:'Offline',color:'#9AA0A6',idleMs};
  if(idleMs>10*60000)  return {key:'away',   label:'Away',   color:'#E8912D',idleMs};
  if(idleMs>3*60000)   return {key:'idle',   label:'Idle',   color:'#E6B800',idleMs};
  return                      {key:'active', label:'Active', color:'#22A559',idleMs};
}
function fmtAgo(ms){ const m=Math.floor(ms/60000); if(m<1)return'just now'; if(m<60)return m+'m ago'; const h=Math.floor(m/60); return h+'h ago'; }
// Human-readable "what are they looking at" label from the current nav state,
// written into the presence heartbeat so Who's-online can show each person's
// current screen. Mirrors the sidebar nav labels; unknown tabs pass through
// title-cased so a new tab still reads sensibly instead of blank.
function viewLabel(tab, activeRep, showRepSelect, config){
  if(showRepSelect) return 'Choosing a rep';
  if(tab==='rep-home' && activeRep) return `${activeRep}'s dashboard`;
  const MAP={home:'Home',scraper:'Scraper','ai-scraper':'AI Scraper',history:'History','lead-mgmt':'Lead Management','google-import':'Google Sheets',agency:'Agency',leaves:'Leaves',knowledge:'Knowledge Base',attendance:'Attendance',archive:'Archive',restore:'Version History',errors:'Error Log',
    pending:'Pending Qualification',nq:'NQ',awaiting:'Awaiting Potential',contacted:'Contacted',recycle:'For Recycle',partner:'Already Partner',won:'Won',duplicates:'Duplicates',emailerrors:'Email Errors',invalidemails:'Invalid Emails'};
  if(MAP[tab]) return MAP[tab];
  if(tab && tab.indexOf('pool-')===0){ const p=tab.slice(5); return ({highticket:'High Ticket Pool',msn:'MSN Pool',virals:'VIRALS Pool',cs:'CS Pool'})[p]||'Lead Pool'; }
  const camp=((config&&config.campaigns)||[]).find(c=>String(c.id).toLowerCase()===String(tab).toLowerCase());
  if(camp) return `${camp.label} campaign`;
  return tab ? (String(tab).charAt(0).toUpperCase()+String(tab).slice(1)) : 'Home';
}
// Names on an APPROVED leave that covers the given day (default today). Used to
// skip reps who are out of office in auto-distribution. Dates are 'YYYY-MM-DD'
// strings, so lexical comparison is date comparison.
function repsOnLeave(leaves, ymd){
  const day = ymd || ymdLocal(new Date());
  const s = new Set();
  (leaves||[]).forEach(l=>{ if(l && l.status==='Approved' && l.name && String(l.start_date||'')<=day && day<=String(l.end_date||'')) s.add(l.name); });
  return s;
}

// ─── PERMISSIONS ──────────────────────────────────────────
function userRole(name, config){
  const u = (config.users||[]).find(x=>x.name===name);
  return u ? u.role : 'employee';
}
function isAdminUser(user){ return user && user.role === 'admin'; }

// Effective password = per-browser override (if the user changed it) else the
// default from config.js. Overrides live in localStorage, so they are
// per-device only — there is no backend to sync them across browsers.
function pwKey(name){ return 'enfinity_pw_'+name; }
function effectivePassword(user){
  try{ const o=localStorage.getItem(pwKey(user.name)); if(o!=null) return o; }catch(e){}
  return user.password;
}

// CSV-safe cell: quote + escape only when the value contains a comma, quote,
// or newline. Keeps numbers/plain text unquoted so spreadsheets parse cleanly.
function csvCell(v){
  const s=v==null?'':String(v);
  return /[",\n]/.test(s) ? '"'+s.replace(/"/g,'""')+'"' : s;
}
function csvRow(arr){ return arr.map(csvCell).join(','); }
function downloadFile(text, filename, type='text/csv;charset=utf-8'){
  const blob = new Blob([text],{type});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
function pct(n,d){ return d ? Math.round(n/d*1000)/10 : 0; }      // one-decimal %
function daysSince(dateStr){
  if(!dateStr) return '';
  const d=new Date(dateStr); if(isNaN(d)) return '';
  return Math.max(0,Math.round((Date.now()-d.getTime())/864e5));
}

// When a lead first entered the dashboard (scraped or imported), as epoch ms.
// Prefers the explicit `addedAt` ISO stamp, then falls back to `dateAssigned`,
// then to the numeric `id` (ids are Date.now()-based), so even leads created
// before this field existed still sort roughly right. Returns 0 if unknown.
function leadAddedMs(l){
  if(l && l.addedAt){ const t=new Date(l.addedAt).getTime(); if(!isNaN(t)) return t; }
  if(l && l.dateAssigned){ const t=new Date(l.dateAssigned).getTime(); if(!isNaN(t)) return t; }
  const n=l?Number(l.id):NaN;
  if(!isNaN(n) && n>1e12 && n<2e13) return n;   // id looks like a ms timestamp
  return 0;
}
// Human-readable "added" timestamp for a lead, or '—' when unknown.
function fmtAddedAt(l){
  const ms=leadAddedMs(l); if(!ms) return '—';
  return new Date(ms).toLocaleString('en-CA',
    {year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).replace(',','');
}
// Local YYYY-MM-DD for a date/ms (uses local calendar day, not UTC).
function ymdLocal(d){
  const x=new Date(d); if(isNaN(x)) return '';
  return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`;
}
// Coerce ANY date a sheet/CRM might hand us into 'YYYY-MM-DD'. Every date filter
// in the app compares these as plain strings, so a sheet value like "7/14/26"
// silently never matches a window and the lead vanishes from Home/KPIs. Handles
// ISO, M/D/YY, M/D/YYYY and D-Mon-YYYY; returns '' when it can't be trusted.
function toYmd(v){
  const s=String(v==null?'':v).trim();
  if(!s) return '';
  if(/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0,10);
  const m=/^(\d{1,2})[/](\d{1,2})[/](\d{2}|\d{4})$/.exec(s);
  if(m){
    let y=Number(m[3]); if(y<100) y+=2000;            // "26" → 2026
    const mo=Number(m[1]), da=Number(m[2]);           // sheets are US M/D/Y
    if(mo>=1&&mo<=12&&da>=1&&da<=31) return `${y}-${String(mo).padStart(2,'0')}-${String(da).padStart(2,'0')}`;
    return '';
  }
  const d=new Date(s);
  return isNaN(d)?'':ymdLocal(d);
}
// Parse any date value to a LOCAL calendar day (midnight local time). A bare
// "YYYY-MM-DD" is treated as a local day — NOT UTC — which avoids the western-
// timezone off-by-one that made the recycle countdown drift and mis-count.
function toLocalDay(v){
  if(v==null||v==='') return null;
  if(v instanceof Date){ return isNaN(v)?null:new Date(v.getFullYear(),v.getMonth(),v.getDate()); }
  const s=String(v).trim();
  const m=s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if(m) return new Date(+m[1],+m[2]-1,+m[3]);
  const d=new Date(s); return isNaN(d)?null:new Date(d.getFullYear(),d.getMonth(),d.getDate());
}
// Whole calendar days between two dates (a → b), timezone-safe. Returns null if
// either can't be parsed. Stable within a day (no time-of-day drift).
function dayDiff(a,b){ const x=toLocalDay(a),y=toLocalDay(b); if(!x||!y) return null; return Math.round((y-x)/86400000); }
// The calendar day a lead belongs to for daily tracking: the day it was
// assigned to the rep (a plain YYYY-MM-DD string, used as-is), else the day it
// was added/scraped. Returns '' if neither is known.
function leadDayStr(l){
  if(l && l.dateAssigned){
    const s=String(l.dateAssigned);
    if(/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0,10);   // already a date string — no TZ shift
    const d=new Date(s); if(!isNaN(d)) return ymdLocal(d);
  }
  const ms=leadAddedMs(l); return ms?ymdLocal(ms):'';
}

// Per-lead export — one row per lead with the full detail set (raw + derived
// fields) so the download is useful for offline analysis, not just a name list.
function exportCSV(leads, filename='leads.csv') {
  const cols = ['Channel','Platform','Niche','URL','Followers','Followers (#)',
    'Email(s)','# Emails','Status Tags','Origin','Recycled','Campaign(s)',
    'Scraped By','Assigned To','Added','Date Assigned','Last Contact','Days Since Assigned','# Channels'];
  const rows = [csvRow(cols), ...leads.map(l => csvRow([
    l.channelName, l.platform, l.niche, l.url,
    l.followers, parseFollowers(l.followers)||'',
    (l.emails||[]).join('; '), (l.emails||[]).length,
    (l.tags||[]).join('; '), leadOrigin(l), isRecycled(l)?'Yes':'No',
    (l.campaigns||[]).join(', '), humanScraper(l), l.assignedTo||'',
    fmtAddedAt(l), l.dateAssigned||'', l.lastContactDate||'', daysSince(l.dateAssigned),
    (l.channels||[]).length
  ]))].join('\n');
  downloadFile(rows, filename);
}

// Close.io-ready export — one row per lead with the columns Close's lead
// importer recognises (Company / Contact Name / Contact Email + useful custom
// fields). The rep downloads this and imports it in her own Close account; it's
// the same data the automated Make push sends.
function exportCloseCSV(leads, filename='close_import.csv') {
  const cols = ['Company','Contact Name','Contact Email','URL','Platform','Niche',
    'Followers','Status','Campaign','Assigned Rep','Date Assigned'];
  const rows = [csvRow(cols), ...leads.map(l => csvRow([
    l.channelName, l.channelName, (l.emails||[])[0]||'',
    l.url, l.platform, l.niche, l.followers,
    (l.tags||[]).join('; '), (l.campaigns||[]).join(', '),
    l.assignedTo||'', l.dateAssigned||''
  ]))].join('\n');
  downloadFile(rows, filename);
}

// One lead in the shape the Make "Close batch import" scenario iterates over:
// flat fields for the Close contact + leadJson (full object) for round-tripping.
function toCloseLeadItem(l){
  // Make builds Close's JSON body by raw string-substitution, so:
  //  - j()  : JSON-escaped string for QUOTED body slots ("name":"{{name}}").
  //           A " or \ in a channel name would otherwise break the body (400).
  //  - lit(): a JSON LITERAL ("value" or null) for UNQUOTED custom-field slots
  //           ("custom.cf":{{x}}). Close rejects empty-string custom fields, so
  //           empty values must become null, not "".
  const j=s=>JSON.stringify(String(s==null?'':s)).slice(1,-1);
  const lit=v=>{ const s=String(v==null?'':v).trim(); return s?JSON.stringify(s):'null'; };
  const email0=(l.emails||[])[0]||'';
  // contacts as a JSON-array literal — Close rejects a contact with an empty
  // email, so leads with no email get an empty array (no contact) instead.
  const contacts=email0
    ? JSON.stringify([{name:String(l.channelName||''),emails:[{email:email0,type:'office'}]}])
    : '[]';
  return {
    name:j(l.channelName), email:j(email0), emails:l.emails||[], contacts,
    url:j(l.url), closeLeadId:l.closeLeadId||null, leadJson:JSON.stringify(l),
    platform:lit(l.platform), niche:lit(l.niche), followers:lit(l.followers),
    status:lit((l.tags||[]).join(', ')), campaign:lit((l.campaigns||[]).join(', ')),
    assignedTo:lit(l.assignedTo), dateAssigned:lit(l.dateAssigned)
  };
}

// SmartReach is an email-outreach tool, so its export carries ONLY the channel
// name + email (one prospect per lead's primary email; leads without an email
// are skipped since they can't be emailed).
function exportSmartReachCSV(leads, filename='smartreach.csv') {
  // SmartReach's CSV importer expects lowercase headers `email,first_name`
  // (email first). first_name carries the channel/contact name as shown.
  const cols = ['email','first_name'];
  const rows = [csvRow(cols), ...leads
    .filter(l=>(l.emails||[]).length>0)
    .map(l => csvRow([(l.emails||[])[0]||'', l.channelName]))
  ].join('\n');
  downloadFile(rows, filename);
}
// One prospect for the Make "SmartReach add" scenario — name + email only.
// One prospect for the Make "SmartReach add" scenario. campaign_id is the
// SmartReach campaign the rep picked in the bulk send — Make creates the
// prospect then assigns it to that campaign (not just the global Prospects list).
function toSmartReachItem(l, campaignId){
  return { name:l.channelName, email:(l.emails||[])[0]||'', campaign_id: campaignId?String(campaignId):'' };
}

// Comprehensive Sales KPI report (one row per rep + a totals row). Includes
// raw counts, derived conversion rates, email coverage, average audience size,
// and per-campaign / per-platform splits, under a titled header block.
function exportKpiCSV(repRows, info, filename='enfinity_sales_kpis.csv') {
  info = info || {};
  const camps = info.campaigns || [];          // [{id,label}]
  const plats = info.platforms || [];           // ['YouTube',...]
  const fmtRow = r => {
    return csvRow([
      r.rep, r.total, r.fresh, r.recycled, r.potential, r.contacted, r.ht,
      pct(r.contacted,r.total), pct(r.potential,r.total),
      r.withEmail, pct(r.withEmail,r.total), r.avgFoll||0,
      ...camps.map(c=>(r.byCampaign&&r.byCampaign[c.id])||0),
      ...plats.map(p=>(r.byPlatform&&r.byPlatform[p])||0),
    ]);
  };
  // Totals row: sum counts, recompute rates/averages on the aggregate.
  const sum = k => repRows.reduce((s,r)=>s+(r[k]||0),0);
  const tFoll = repRows.reduce((s,r)=>s+((r.avgFoll||0)*(r.follKnown||0)),0);
  const tFollKnown = sum('follKnown');
  const totals = {
    rep:'All Reps', total:sum('total'), fresh:sum('fresh'), recycled:sum('recycled'),
    potential:sum('potential'), contacted:sum('contacted'), ht:sum('ht'),
    withEmail:sum('withEmail'), avgFoll: tFollKnown?Math.round(tFoll/tFollKnown):0,
    byCampaign:Object.fromEntries(camps.map(c=>[c.id,repRows.reduce((s,r)=>s+((r.byCampaign&&r.byCampaign[c.id])||0),0)])),
    byPlatform:Object.fromEntries(plats.map(p=>[p,repRows.reduce((s,r)=>s+((r.byPlatform&&r.byPlatform[p])||0),0)])),
  };
  const cols = ['Sales Rep','Total Assigned','Fresh','Recycled','Potential','Contacted','High Ticket',
    'Contact Rate %','Potential Rate %','With Email','Email Coverage %','Avg Followers',
    ...camps.map(c=>`Campaign: ${c.label}`), ...plats.map(p=>`Platform: ${p}`)];
  // Per-rep × campaign section: one row per (rep, campaign) + All Reps totals.
  const campRow = (repLabel,c,s)=>csvRow([repLabel, c.label, s.total, s.potential,
    pct(s.potential,s.total), s.contacted, pct(s.contacted,s.total), s.ht]);
  const campSection = [];
  if(camps.length){
    campSection.push('', 'Per-Rep x Campaign Breakdown',
      csvRow(['Sales Rep','Campaign','Total','Potential','Pot %','Contacted','Contact %','High Ticket']));
    const blank = {total:0,potential:0,contacted:0,ht:0};
    repRows.forEach(r=>camps.forEach(c=>campSection.push(campRow(r.rep,c,(r.campaignStats&&r.campaignStats[c.id])||blank))));
    camps.forEach(c=>{
      const s=repRows.reduce((a,r)=>{const x=(r.campaignStats&&r.campaignStats[c.id])||{};a.total+=x.total||0;a.potential+=x.potential||0;a.contacted+=x.contacted||0;a.ht+=x.ht||0;return a;},{total:0,potential:0,contacted:0,ht:0});
      campSection.push(campRow('All Reps',c,s));
    });
  }
  const lines = [
    'Enfinity Sales Dashboard — Sales KPI Report',
    `Period:,${info.period||''}`,
    `Date range:,${info.rangeStart||''} to ${info.rangeEnd||''}`,
    `Generated:,${new Date().toISOString().replace('T',' ').slice(0,16)}`,
    '',
    csvRow(cols),
    ...repRows.map(fmtRow),
    fmtRow(totals),
    ...campSection,
  ];
  downloadFile(lines.join('\n'), filename);
}

function exportPDF(repName) {
  const style = document.createElement('style');
  style.id = 'print-style';
  style.textContent = `@media print { .no-print,.sidebar,.topbar,.toolbar,.main-header,.drawer,.drawer-overlay,.toasts { display: none !important; } .print-header { display: block !important; } body { font-size: 11pt; } }`;
  document.head.appendChild(style);
  document.querySelector('.print-header') && (document.querySelector('.print-header').style.display='block');
  window.print();
  setTimeout(() => { const s = document.getElementById('print-style'); s && s.remove(); }, 500);
}

// ─── TOAST ────────────────────────────────────────────────
function Toast({toasts}) {
  const icons = {success:'✅',error:'❌',info:'ℹ️'};
  return <div className="toasts">{toasts.map(t=><div key={t.id} className={`toast ${t.type}${t.exiting?' exiting':''}`}><span>{icons[t.type]}</span>{t.msg}</div>)}</div>;
}

// ─── TAG BADGE ────────────────────────────────────────────
// NOTE: this shadows the `var TAG_COLORS` in config.js — the tag pills render
// from THIS copy, so a colour added only to config.js silently falls back to the
// grey "Duplicate" style. Keep the two in sync until they're merged.
const TAG_COLORS={
  'Potential':{bg:'#E3FCF2',color:'#00875A'},
  'Not Qualified':{bg:'#FFEBE6',color:'#DE350B'},
  'NQ':{bg:'#FFEBE6',color:'#DE350B'},
  'Awaiting Potential':{bg:'#FEF9C3',color:'#A16207'},
  'Invalid':{bg:'#FFEBE6',color:'#BF2600'},
  'Contacted':{bg:'#EBF2FF',color:'#1366D6'},
  'For Recycle':{bg:'#FFF4E5',color:'#FF8B00'},
  'Existing Leads':{bg:'#EAE6FF',color:'#6554C0'},
  'Duplicate':{bg:'#F0F2F5',color:'#68737D'},
  'HT':{bg:'#FFF4E5',color:'#FF8B00'},
  'Partner':{bg:'#E6F4EA',color:'#1E7B45'},
  'Won':{bg:'#FEF3C7',color:'#92400E'},
};

function TagBadge({tag}) {
  if(tag==='HT') return <span className="tag tag-ht">⚡ HT</span>;
  return <span className={`tag ${STATUS_CLS[tag]||'tag-duplicate'}`}>{tag}</span>;
}

// ─── TOGGLE ───────────────────────────────────────────────
function Toggle({checked,onChange}) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={checked} onChange={e=>onChange(e.target.checked)} />
      <div className="toggle-track" />
      <div className="toggle-thumb" />
    </label>
  );
}

// Build the editable per-URL links list for a lead: each entry is
// {url, campaigns}. Prefers an existing structured `lead.links`; otherwise
// derives one from url + channels, attaching the lead's campaigns to the
// primary URL. Reconciles any lead.campaigns not yet mapped to a URL.
function buildLeadLinks(lead){
  if(Array.isArray(lead.links) && lead.links.length){
    const links=lead.links.map(l=>({url:l.url||'',campaigns:[...(l.campaigns||[])]}));
    const known=new Set(links.flatMap(l=>l.campaigns));
    const extras=(lead.campaigns||[]).filter(c=>!known.has(c));
    if(extras.length && links[0]) links[0].campaigns=[...new Set([...links[0].campaigns,...extras])];
    return links;
  }
  const urls=[lead.url||'', ...((lead.channels)||[]).filter(Boolean)];
  return urls.map((u,i)=>({url:u, campaigns:i===0?[...(lead.campaigns||[])]:[]}));
}

// ─── LEAD MODAL ───────────────────────────────────────────
function LeadModal({lead,onClose,onSave,onDelete,config}) {
  const [form,setForm] = useState({
    ...lead,
    emails:[...(lead.emails||[])],
    tags: Array.isArray(lead.tags) ? [...lead.tags] : [],
    links: buildLeadLinks(lead),
  });
  const [newEmail,setNewEmail] = useState('');
  const [newUrl,setNewUrl] = useState('');
  const [confirmDel,setConfirmDel] = useState(false);
  function upd(k,v){setForm(f=>({...f,[k]:v}));}
  function addEmail(){if(newEmail&&!form.emails.includes(newEmail)){setForm(f=>({...f,emails:[...f.emails,newEmail]}));setNewEmail('');}}
  function delEmail(e){setForm(f=>({...f,emails:f.emails.filter(x=>x!==e)}));}
  function addLink(){const u=newUrl.trim();if(u){setForm(f=>({...f,links:[...(f.links||[]),{url:u,campaigns:[]}]}));setNewUrl('');}}
  function delLink(i){setForm(f=>({...f,links:(f.links||[]).filter((_,j)=>j!==i)}));}
  function updLink(i,patch){setForm(f=>{const links=[...(f.links||[])];links[i]={...links[i],...patch};return{...f,links};});}
  function toggleLinkCampaign(i,campId){setForm(f=>{const links=[...(f.links||[])];const cur=links[i].campaigns||[];links[i]={...links[i],campaigns:cur.includes(campId)?cur.filter(x=>x!==campId):[...cur,campId]};return{...f,links};});}
  // Derive url / channels / campaigns from the per-URL links, then save.
  function saveLead(){
    const links=(form.links||[]).map(l=>({url:(l.url||'').trim(),campaigns:[...(l.campaigns||[])]}));
    const primary=links[0]||{url:'',campaigns:[]};
    const extra=links.slice(1).filter(l=>l.url);
    const ordered=[primary,...extra];
    const campaigns=[...new Set(ordered.flatMap(l=>l.campaigns))];
    onSave({...form, links:ordered, url:primary.url, channels:extra.map(l=>l.url), campaigns});
    onClose();
  }
  function toggleTag(t){
    const tags=form.tags||[];
    upd('tags', tags.includes(t) ? tags.filter(x=>x!==t) : [...tags,t]);
  }

  return (
    <div className="modal-overlay" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div className="modal">
        <div className="modal-header">
          <div>
            <h2>Edit Lead</h2>
            <p style={{color:'var(--text-dim)',fontSize:13,marginTop:3}}>{lead.channelName}</p>
            {/* Straight out to the channel and to Close — the two places you go
                to actually check a lead, one click from where you already are. */}
            <div className="lead-links">
              {channelUrl(lead) && <a className="lead-link" href={channelUrl(lead)} target="_blank" rel="noreferrer" title={channelUrl(lead)}>
                {PLATFORM_ICON[lead.platform]||'▶'} Open channel ↗</a>}
              {closeLeadUrl(lead)
                ? <a className="lead-link lead-link-close" href={closeLeadUrl(lead)} target="_blank" rel="noreferrer" title="Open this lead in Close.io">☁ Open in Close ↗</a>
                : isInClose(lead) && <span className="lead-link lead-link-off" title="On Close, but its Close id hasn't been resolved yet — open the Contacted tab and the dashboard backfills it.">☁ on Close</span>}
            </div>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} style={{fontSize:16,padding:'4px 8px'}}>✕</button>
        </div>
        <div className="form-group"><label className="form-label">Channel Name</label><input value={form.channelName} onChange={e=>upd('channelName',e.target.value)}/></div>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12}}>
          <div className="form-group"><label className="form-label">Platform</label><select value={form.platform} onChange={e=>upd('platform',e.target.value)} style={{width:'100%'}}>{PLATFORMS.map(p=><option key={p}>{p}</option>)}</select></div>
          <div className="form-group"><label className="form-label">Niche</label><input value={form.niche} onChange={e=>upd('niche',e.target.value)}/></div>
        </div>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12}}>
          <div className="form-group"><label className="form-label">Followers / Subscribers</label><input value={form.followers} onChange={e=>upd('followers',e.target.value)}/></div>
        </div>
        <div className="form-group">
          <label className="form-label" style={{display:'flex',alignItems:'center',justifyContent:'space-between'}}>
            Channel URLs
            <span style={{fontSize:10,fontWeight:400,color:'var(--text-light)',textTransform:'none',letterSpacing:0}}>First URL = primary · tag each URL with the campaign it qualifies for</span>
          </label>
          <div className="email-rows">
            {(form.links||[]).map((lnk,i)=>(
              <div key={i} style={{display:'flex',flexDirection:'column',gap:6,padding:'8px 10px',border:'1px solid var(--border)',borderRadius:8,marginBottom:6,background:'var(--bg)'}}>
                <div className="email-row" style={{margin:0}}>
                  <input value={lnk.url} onChange={e=>updLink(i,{url:e.target.value})} placeholder={i===0?'Primary channel URL (e.g. youtube.com/@handle)':'Additional channel URL...'} style={{flex:1}}/>
                  {i===0
                    ? <span style={{fontSize:10,color:'var(--text-light)',padding:'0 6px',whiteSpace:'nowrap'}}>primary</span>
                    : <button className="btn btn-danger btn-xs" onClick={()=>delLink(i)}>✕</button>}
                </div>
                <div style={{display:'flex',gap:6,alignItems:'center',flexWrap:'wrap'}}>
                  <span style={{fontSize:10,color:'var(--text-dim)',textTransform:'uppercase',letterSpacing:'.3px',fontWeight:600}}>Campaign</span>
                  {(config.campaigns||[]).map(c=>{
                    const on=(lnk.campaigns||[]).includes(c.id);
                    return <button key={c.id} type="button" onClick={()=>toggleLinkCampaign(i,c.id)}
                      style={{fontSize:11,fontWeight:700,padding:'3px 10px',borderRadius:20,cursor:'pointer',border:`1px solid ${on?c.color:'var(--border)'}`,background:on?c.color+'22':'transparent',color:on?c.color:'var(--text-dim)'}}>
                      {on?'● ':'○ '}{c.label}</button>;
                  })}
                  {(config.campaigns||[]).length===0 && <span style={{fontSize:11,color:'var(--text-light)'}}>No campaigns configured</span>}
                </div>
              </div>
            ))}
            <div className="email-row">
              <input placeholder="Add another channel URL..." value={newUrl} onChange={e=>setNewUrl(e.target.value)} onKeyDown={e=>e.key==='Enter'&&addLink()}/>
              <button className="btn btn-outline btn-xs" onClick={addLink}>+ Add URL</button>
            </div>
          </div>
        </div>
        <div className="form-group">
          <label className="form-label">Emails</label>
          <div className="email-rows">
            {form.emails.map((em,i)=>(
              <div className="email-row" key={i}>
                <input value={em} onChange={e=>{const arr=[...form.emails];arr[i]=e.target.value;upd('emails',arr);}}/>
                <button className="btn btn-danger btn-xs" onClick={()=>delEmail(em)}>✕</button>
              </div>
            ))}
            <div className="email-row">
              <input placeholder="Add email address..." value={newEmail} onChange={e=>setNewEmail(e.target.value)} onKeyDown={e=>e.key==='Enter'&&addEmail()}/>
              <button className="btn btn-outline btn-xs" onClick={addEmail}>+ Add</button>
            </div>
          </div>
        </div>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12}}>
          <div className="form-group">
            <label className="form-label">Assign to Rep</label>
            <select value={form.assignedTo||''} onChange={e=>{upd('assignedTo',e.target.value||null);if(e.target.value&&!form.dateAssigned)upd('dateAssigned',new Date().toISOString().split('T')[0]);}} style={{width:'100%'}}>
              <option value="">— Unassigned —</option>
              {(config.salesReps||[]).map(r=><option key={r}>{r}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Date Assigned</label>
            <input type="date" value={form.dateAssigned||''} onChange={e=>upd('dateAssigned',e.target.value)}/>
          </div>
        </div>
        <div className="modal-footer">
          <div>
            {!confirmDel
              ? <button className="btn btn-danger btn-sm" onClick={()=>setConfirmDel(true)}>🗑 Delete Lead</button>
              : <div style={{display:'flex',alignItems:'center',gap:8}}>
                  <span style={{fontSize:12,color:'var(--danger)',fontWeight:600}}>Confirm delete?</span>
                  <button className="btn btn-danger btn-sm" onClick={()=>{onDelete(lead.id);onClose();}}>Yes, Delete</button>
                  <button className="btn btn-ghost btn-sm" onClick={()=>setConfirmDel(false)}>Cancel</button>
                </div>
            }
          </div>
          <div className="modal-footer-right">
            <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" onClick={saveLead}>Save Changes</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── CONTEXT MENU ────────────────────────────────────────
function ContextMenu({x,y,lead,sel,allLeads,config,campColorMap,onEdit,onDelete,onOpenEdit,onClose}) {
  const isBulk=sel&&sel.length>1&&sel.includes(lead.id);
  const [live,setLive]=useState({...lead});
  const ref=React.useRef(null);
  useEffect(()=>{
    function outside(e){if(ref.current&&!ref.current.contains(e.target))onClose();}
    function esc(e){if(e.key==='Escape')onClose();}
    document.addEventListener('mousedown',outside);
    document.addEventListener('keydown',esc);
    return()=>{document.removeEventListener('mousedown',outside);document.removeEventListener('keydown',esc);};
  },[]);
  const pos={top:y,left:x};
  useEffect(()=>{
    const el=ref.current; if(!el) return;
    const m=8, vw=window.innerWidth, vh=window.innerHeight;
    const w=el.offsetWidth, fullH=el.scrollHeight;
    // Clamp horizontally, choose a top that keeps the menu on-screen, then cap
    // its height to the space below that top so it scrolls instead of overflowing.
    let left=x, top=y;
    if(left + w > vw - m) left = Math.max(m, vw - w - m);
    const h = Math.min(fullH, vh - 2*m);
    if(top + h > vh - m) top = Math.max(m, vh - h - m);
    el.style.left = left + 'px';
    el.style.top = top + 'px';
    el.style.maxHeight = (vh - top - m) + 'px';
  },[]);
  function applyToTargets(patch){
    if(isBulk){
      (allLeads||[]).filter(l=>sel.includes(l.id)).forEach(l=>{
        let u={...l};
        if(patch.tags!==undefined) u.tags=patch.tags(l.tags);
        if(patch.campaigns!==undefined) u.campaigns=patch.campaigns(l.campaigns);
        if(patch.assignedTo!==undefined){u.assignedTo=patch.assignedTo;u.dateAssigned=ymdLocal(new Date());}
        onEdit(u);
      });
    }
  }
  function toggleTag(t){
    // Single-select: choosing a tag replaces any existing one (toggles off if same).
    const nextTags=tags=>tags.includes(t)?[]:[t];
    if(isBulk){applyToTargets({tags:nextTags});}
    const u={...live,tags:nextTags(live.tags)};setLive(u);onEdit(u);
  }
  function toggleCamp(c){
    const nextCamps=camps=>camps.includes(c)?camps.filter(x=>x!==c):[...camps,c];
    if(isBulk){applyToTargets({campaigns:nextCamps});}
    const u={...live,campaigns:nextCamps(live.campaigns)};setLive(u);onEdit(u);
  }
  function assignRep(r){
    // r falsy → unassign (clear the assignment date too).
    const patch = r ? {assignedTo:r,dateAssigned:new Date().toISOString().split('T')[0]} : {assignedTo:null,dateAssigned:null};
    if(isBulk){applyToTargets(patch);}
    const u={...live,...patch};
    setLive(u);onEdit(u);onClose();
  }
  function openAll(){
    const targets = isBulk ? (allLeads||[]).filter(l=>sel.includes(l.id)) : [live];
    const urls = targets.map(l=>l.url).filter(Boolean);
    urls.forEach(u=>{
      const a=document.createElement('a');
      a.href=u; a.target='_blank'; a.rel='noopener noreferrer';
      document.body.appendChild(a); a.click(); a.remove();
    });
    onClose();
  }
  const openCount = isBulk ? (allLeads||[]).filter(l=>sel.includes(l.id) && l.url).length : (live.url?1:0);
  return(
    <div className="ctx-menu" ref={ref} style={{top:y,left:x}}>
      {isBulk&&<div style={{background:'var(--accent)',color:'white',fontSize:11,fontWeight:700,padding:'6px 14px',textAlign:'center'}}>
        Applying to {sel.length} selected leads
      </div>}
      {!isBulk&&<div className="ctx-item" onClick={()=>{onOpenEdit(live);onClose();}}>
        <span>✏</span> Edit Lead
      </div>}
      {openCount>0&&<div className="ctx-item" onClick={openAll}>
        <span>🔗</span> {isBulk?`Open ${openCount} profile${openCount!==1?'s':''} in new tabs`:'Open profile in new tab'}
      </div>}
      <div className="ctx-sep"/>
      <div className="ctx-section-label">Tags</div>
      {statusOptions(config).map(t=>{
        const on=live.tags.includes(t);
        const c=TAG_COLORS[t]||{bg:'#F0F2F5',color:'#68737D'};
        return(
          <div key={t} className="ctx-item" onClick={()=>toggleTag(t)}>
            <div style={{width:14,height:14,borderRadius:3,border:`2px solid ${on?c.color:'var(--border)'}`,background:on?c.color:'transparent',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}>
              {on&&<span style={{color:'white',fontSize:8,lineHeight:1}}>✓</span>}
            </div>
            <span style={on?{color:c.color,fontWeight:600}:{}}>{t==='HT'?'⚡ HT':t}</span>
          </div>
        );
      })}
      <div className="ctx-sep"/>
      <div className="ctx-section-label">Campaign</div>
      {(config.campaigns||[]).map(camp=>{
        const on=live.campaigns.includes(camp.id);
        return(
          <div key={camp.id} className="ctx-item" onClick={()=>toggleCamp(camp.id)}>
            <div style={{width:14,height:14,borderRadius:3,border:`2px solid ${on?camp.color:'var(--border)'}`,background:on?camp.color:'transparent',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}>
              {on&&<span style={{color:'white',fontSize:8,lineHeight:1}}>✓</span>}
            </div>
            <span style={{color:camp.color,fontWeight:600}}>● {camp.label}</span>
          </div>
        );
      })}
      <div className="ctx-sep"/>
      <div className="ctx-section-label">Assign to Rep</div>
      {(config.salesReps||[]).map(r=>{
        const on=live.assignedTo===r;
        return(
          <div key={r} className="ctx-item" onClick={()=>assignRep(r)}>
            <RepAvatar rep={r} config={config} size={20}/>
            <span style={on?{fontWeight:600}:{}}>{r}</span>
            {on&&<span style={{marginLeft:'auto',color:'var(--accent)',fontSize:11}}>✓</span>}
          </div>
        );
      })}
      {(live.assignedTo||isBulk)&&(
        <div className="ctx-item" onClick={()=>assignRep(null)}>
          <div style={{width:20,height:20,borderRadius:'50%',border:'1px dashed var(--border)',display:'flex',alignItems:'center',justifyContent:'center',fontSize:11,color:'var(--text-dim)',flexShrink:0}}>✕</div>
          <span style={{color:'var(--text-dim)'}}>Unassign</span>
        </div>
      )}
      <div className="ctx-sep"/>
      <div className="ctx-item danger" onClick={()=>{if(window.confirm(`Delete "${live.channelName}"?`)){onDelete(live.id);}onClose();}}>
        <span>🗑</span> Delete Lead
      </div>
    </div>
  );
}

// Human names for the column filters, used by the active-filter chips. Without
// these a rep could have three filters on (one of them scrolled off-screen on a
// wide table), see an empty table, and have no way to tell which one did it.
const FILTER_LABELS={tags:'Status', assignedTo:'Assigned to', campaign:'Campaign',
  platform:'Platform', origin:'Origin', emails:'Email', qa:'QA', followers:'Followers'};
// Follower-count ranges for the Followers column filter. parseFollowers handles
// mixed storage ("6090", "18.2K", "1.2M"). Shared by the header options + passesFilters.
const FOLLOWER_BUCKETS=[
  {label:'< 1K',       test:n=>n<1000},
  {label:'1K – 10K',   test:n=>n>=1000 && n<10000},
  {label:'10K – 100K', test:n=>n>=10000 && n<100000},
  {label:'100K – 1M',  test:n=>n>=100000 && n<1000000},
  {label:'1M+',        test:n=>n>=1000000},
];

// ─── INLINE PICKER ───────────────────────────────────────
function InlinePicker({type,selected,options,campColorMap,onChange,single=false}) {
  const [open,setOpen]=useState(false);
  const ref=React.useRef(null);
  useEffect(()=>{
    function outside(e){if(ref.current&&!ref.current.contains(e.target))setOpen(false);}
    document.addEventListener('mousedown',outside);
    return()=>document.removeEventListener('mousedown',outside);
  },[]);
  function toggle(val){
    // single = only one selection allowed (replace); else multi-select toggle.
    const next = single
      ? (selected.includes(val) ? [] : [val])
      : (selected.includes(val) ? selected.filter(x=>x!==val) : [...selected,val]);
    onChange(next);
    if(single) setOpen(false);
  }
  return(
    <div className="inline-picker" style={{position:'relative',minWidth:80}} ref={ref}>
      <div style={{display:'flex',gap:3,flexWrap:'wrap',alignItems:'center',cursor:'pointer',minHeight:24}} onClick={()=>setOpen(o=>!o)}>
        {selected.length===0&&<span style={{fontSize:11,color:'var(--text-light)',padding:'2px 4px'}}>— ▾</span>}
        {type==='tag'&&selected.map(t=>{
          const c=TAG_COLORS[t]||{bg:'#F0F2F5',color:'#68737D'};
          return<span key={t} style={{fontSize:10,fontWeight:600,padding:'2px 7px',borderRadius:20,background:c.bg,color:c.color,whiteSpace:'nowrap'}}>{t==='HT'?'⚡ HT':t}</span>;
        })}
        {type==='campaign'&&selected.map(c=>{
          const col=(campColorMap&&campColorMap[c])||'var(--accent)';
          return<span key={c} style={{fontSize:10,fontWeight:700,padding:'2px 7px',borderRadius:20,background:col+'20',color:col,whiteSpace:'nowrap'}}>● {c}</span>;
        })}
        {selected.length>0&&<span style={{fontSize:9,color:'var(--text-dim)',opacity:.7}}>▾</span>}
      </div>
      {open&&(
        <div style={{position:'fixed',zIndex:500,background:'var(--card)',border:'1px solid var(--border)',borderRadius:'var(--radius)',boxShadow:'var(--shadow-lg)',minWidth:170,padding:'6px 0',marginTop:4}}
          ref={el=>{if(el&&ref.current){const r=ref.current.getBoundingClientRect();el.style.top=(r.bottom+4)+'px';el.style.left=r.left+'px';}}}>
          {options.map(opt=>{
            const val=opt.id||opt;
            const active=selected.includes(val);
            let pill;
            if(type==='tag'){const c=TAG_COLORS[val]||{bg:'#F0F2F5',color:'#68737D'};pill=<span style={{fontSize:11,fontWeight:600,padding:'1px 8px',borderRadius:20,background:c.bg,color:c.color}}>{val==='HT'?'⚡ HT':val}</span>;}
            else{const col=(campColorMap&&campColorMap[val])||'var(--accent)';pill=<span style={{fontSize:11,fontWeight:700,padding:'1px 8px',borderRadius:20,background:col+'20',color:col}}>● {val}</span>;}
            return(
              <div key={val} style={{display:'flex',alignItems:'center',gap:8,padding:'7px 14px',cursor:'pointer',background:active?'var(--accent-light)':'transparent'}} onClick={()=>toggle(val)}>
                <div style={{width:14,height:14,borderRadius:3,border:`2px solid ${active?'var(--accent)':'var(--border)'}`,background:active?'var(--accent)':'transparent',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}>
                  {active&&<span style={{color:'white',fontSize:9,fontWeight:700}}>✓</span>}
                </div>
                {pill}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── COL HEADER (with filter dropdown) ───────────────────
function ColHeader({col, label, sortCol, sortDir, onSort, leads, leadsForCol, colFilter, setColFilter, openFilterCol, setOpenFilterCol, config}) {
  // Build options from the rows that survive the OTHER filters, so a dropdown
  // never offers a value that returns nothing. Falls back to the full list for
  // tables that don't pass leadsForCol (e.g. the Contacted tab).
  const optionLeads = (typeof leadsForCol==='function' ? leadsForCol(col) : leads) || [];
  const ref = useRef(null);
  const isOpen = openFilterCol === col;
  const hasFilter = colFilter[col] != null;

  useEffect(()=>{
    if(!isOpen) return;
    function outside(e){
      if(ref.current && !ref.current.contains(e.target)) setOpenFilterCol(null);
    }
    function esc(e){ if(e.key==='Escape') setOpenFilterCol(null); }
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', esc);
    return()=>{ document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', esc); };
  },[isOpen]);

  // Build filter options for this column
  function getOptions(){
    // All options come from optionLeads (rows passing the OTHER filters), and
    // catch-all options only appear if they'd actually match something — so no
    // choice in this menu can lead to an empty table.
    if(col==='tags'){
      const all=new Set();
      optionLeads.forEach(l=>(l.tags||[]).forEach(t=>all.add(t)));
      const opts=[...all].sort();
      if(optionLeads.some(l=>(l.tags||[]).length===0)) opts.push('Unassigned');
      return opts;
    }
    if(col==='assignedTo'){
      const all=new Set();
      optionLeads.forEach(l=>{ if(l.assignedTo) all.add(l.assignedTo); });
      const opts=[...all].sort();
      if(optionLeads.some(l=>!l.assignedTo)) opts.push('Unassigned');
      return opts;
    }
    if(col==='campaign'){
      const all=new Set();
      optionLeads.forEach(l=>(l.campaigns||[]).forEach(c=>all.add(c)));
      const opts=[...all].sort();
      if(optionLeads.some(l=>(l.campaigns||[]).length===0)) opts.push('None');
      return opts;
    }
    if(col==='platform'){
      const all=new Set();
      optionLeads.forEach(l=>{ if(l.platform) all.add(l.platform); });
      return [...all].sort();
    }
    if(col==='origin'){
      return ['Fresh','Imported'].filter(o=>optionLeads.some(l=>leadOrigin(l)===o));
    }
    if(col==='qa'){
      const inLoop=optionLeads.filter(l=>leadNeedsQA(l,config));
      return ['Awaiting','Done QA'].filter(o=>inLoop.some(l=>leadQA(l)===o));
    }
    // Emailable vs not — "No email" is the one people actually want, to find the
    // rows that can't be sent to SmartReach/Close yet.
    if(col==='emails'){
      const has=optionLeads.some(l=>(l.emails||[]).filter(Boolean).length>0);
      const none=optionLeads.some(l=>(l.emails||[]).filter(Boolean).length===0);
      return [has&&'Has email', none&&'No email'].filter(Boolean);
    }
    // Distinct assignment dates present, newest first. Normalised to YYYY-MM-DD so
    // the mixed storage formats (7/16/26 and 2026-07-16) collapse to one option.
    if(col==='dateAssigned'){
      const all=new Set();
      optionLeads.forEach(l=>{ const d=toLocalDay(l.dateAssigned); if(d) all.add(ymdLocal(d)); });
      return [...all].sort().reverse();
    }
    // Follower ranges — only offer a bucket that actually has rows.
    if(col==='followers'){
      return FOLLOWER_BUCKETS.filter(b=>optionLeads.some(l=>b.test(parseFollowers(l.followers)))).map(b=>b.label);
    }
    return [];
  }

  const filterOpts = getOptions();
  const isSorted = sortCol===col;
  const sortLabel = isSorted ? (sortDir==='asc'?'▲':'▼') : '⇅';

  function handleSort(dir){
    onSort(col, dir);
    setOpenFilterCol(null);
  }
  function handleFilter(val){
    setColFilter(f=>({...f,[col]:val}));
    setOpenFilterCol(null);
  }
  function clearFilter(){
    setColFilter(f=>{const n={...f};delete n[col];return n;});
    setOpenFilterCol(null);
  }

  return(
    <th style={{position:'relative',userSelect:'none',whiteSpace:'nowrap',cursor:'pointer'}}
      className={`sortable${isSorted?' sort-'+sortDir:''}`}
      ref={ref}>
      <span onClick={()=>setOpenFilterCol(isOpen?null:col)} style={{display:'inline-flex',alignItems:'center',gap:4}}>
        {label}
        <span className="sort-chevron" style={{fontSize:9,opacity: hasFilter?1:.4,color:hasFilter?'var(--accent)':undefined}}>
          {hasFilter ? '●' : sortLabel}
        </span>
      </span>
      {isOpen&&(
        <div style={{position:'fixed',zIndex:600,background:'var(--card)',border:'1px solid var(--border)',borderRadius:'var(--radius)',boxShadow:'var(--shadow-lg)',minWidth:180,padding:'4px 0'}}
          ref={el=>{
            if(el&&ref.current){
              const thRect=ref.current.getBoundingClientRect();
              el.style.top=(thRect.bottom+2)+'px';
              el.style.left=thRect.left+'px';
            }
          }}
          onClick={e=>e.stopPropagation()}>
          <div className="col-filter-item" onClick={()=>handleSort('asc')}>Sort A → Z</div>
          <div className="col-filter-item" onClick={()=>handleSort('desc')}>Sort Z → A</div>
          {filterOpts.length>0&&<>
            <div className="col-filter-sep"/>
            <div className="col-filter-section">{col==='dateAssigned'?'Filter by date':'Filter'}</div>
            <div style={{maxHeight:240,overflowY:'auto'}}>
              {filterOpts.map(opt=>(
                <div key={opt} className={`col-filter-item${colFilter[col]===opt?' col-filter-active':''}`} onClick={()=>handleFilter(opt)}>
                  {opt}
                </div>
              ))}
            </div>
          </>}
          {hasFilter&&<>
            <div className="col-filter-sep"/>
            <div className="col-filter-item col-filter-clear" onClick={clearFilter}>✕ Clear filter</div>
          </>}
        </div>
      )}
    </th>
  );
}

// ─── INLINE EMAIL (paste/edit email directly in the table) ──
// ZeroBounce status → small badge shown next to the email. Only the clearly-bad
// and the "risky" states get a badge; valid/unknown stay clean.
// ZeroBounce results that mean "don't email this address". HARD = the mailbox is
// dead / dangerous; do_not_mail = role, disposable or suppressed addresses (often
// deliverable, but risky) — shown in the Invalid Emails tab only on request.
const HARD_BAD_EMAIL=['invalid','spamtrap','abuse','does_not_accept_mail','mailbox_not_found'];   // last two = display statuses from effectiveEmailStatus
// Nightly auto-check results (email_validations table, filled by the email-autocheck
// edge fn for leads on reps' working dashboards), by lowercase email — loaded by App
// (non-valid statuses only). A lead's own emailStatus wins when it is newer.
let AUTO_EMAIL_STATUS={};
// Emails the scraper must never bring back (Supabase blocked_emails: ZeroBounce
// invalid/spamtrap/abuse, leads tagged Invalid, leads stamped invalid). The DB
// also refuses such scraped inserts (trg_leads_scrape_guard); this is the client side.
let BLOCKED_EMAILS=new Set();
function leadEmailsLc(l){ return ((l&&l.emails&&l.emails.length)?l.emails:[l&&l.email]).map(e=>String(e||'').trim().toLowerCase()).filter(e=>e.includes('@')); }
function emailStatusOf(l){
  if(!l) return '';
  const own=String(l.emailStatus||'').toLowerCase();
  const es=((l.emails&&l.emails.length)?l.emails:[l.email]).map(e=>String(e||'').trim().toLowerCase()).filter(e=>e.includes('@'));
  const auto=es.length ? AUTO_EMAIL_STATUS[es[0]] : null;
  if(!auto) return own;
  if(!own) return auto.status;
  return (Date.parse(auto.checked_at||0)||0) > (Date.parse(l.emailCheckedAt||0)||0) ? auto.status : own;
}
function isHardBadEmail(l){ return HARD_BAD_EMAIL.includes(effectiveEmailStatus(l)); }
// Manually tagged "Invalid" by a rep/admin (status tag, single-select).
function isInvalidTagged(l){ return !!(l && (l.tags||[]).includes('Invalid')); }
// Belongs in the Invalid Emails tab: tagged Invalid OR ZeroBounce-dead.
function inInvalidTab(l){ return !isWonLead(l) && (isInvalidTagged(l) || isHardBadEmail(l)); }
// A Contacted / For Recycle lead with a dead email is PARKED: it leaves those tabs
// and the recycle pool (and the nightly recycle_due_leads skips it) and lives only in
// the Invalid Emails tab, until someone fixes the email. Partners are never parked;
// leads on a rep's working dashboard stay where they are.
// SmartReach send/export block: ONLY ZeroBounce "invalid" (catch-all, unknown,
// do_not_mail, spamtrap, abuse… are still allowed, by request 2026-11-06).
// 2026-11-06 (2nd ask): also do_not_mail — every red ⚠ badge blocks. Catch-all /
// unknown still send.
// EXCEPTION (2026-11-06, 3rd ask): "do not mail" because the address is a ROLE /
// support inbox (contact@, info@, hello@, contato@…) IS allowed — ZeroBounce sub
// "role_based" / "role_based_catch_all". Other do-not-mail kinds (disposable, toxic,
// global_suppression, mx_forward, possible_trap) stay blocked. When the sub-status
// wasn't saved (older checks) we recognise the role prefix instead.
const SR_BLOCK_STATUSES=['invalid','do_not_mail','spamtrap','abuse','does_not_accept_mail','mailbox_not_found'];
const ROLE_EMAIL_RE=/^(contact|contacts|contactus|contact[._-]?us|info|infos|information|support|suporte|soporte|help|hello|hi|hey|hola|ola|ciao|bonjour|hallo|business|biz|businessinquiries|business[._-]?inquiries|collab|collabs|collaboration|collaborations|collabo|partner|partners|partnership|partnerships|inquiries|inquiry|enquiries|enquiry|media|press|pr|socialmedia|management|mgmt|manager|booking|bookings|sales|ventas|vendas|comercial|commerciale|commercial|team|crew|admin|office|biuro|marketing|mail|email|general|sponsor|sponsors|sponsorship|sponsorships|brand|brands|ads|advertising|work|talent|agency|contato|contacto|contatti|kontakt|kontakty|redazione|redaction|atendimento|atencion|connect|studio|shop|store|orders|service|customerservice|care|hr|jobs|careers|webmaster|editor|editorial|news|newsletter)\d*$/;
function primaryEmailLc(l){ return leadEmailsLc(l)[0]||''; }
function emailSubOf(l){
  const e=primaryEmailLc(l); const auto=e&&AUTO_EMAIL_STATUS[e];
  const own=String((l&&l.emailStatus)||'');
  const autoWins=auto && (!own || (Date.parse(auto.checked_at||0)||0) > (Date.parse((l&&l.emailCheckedAt)||0)||0));
  return String((autoWins ? auto.sub : (l&&l.emailSub)) || '').toLowerCase();
}
function isRoleEmailOk(l){
  const sub=emailSubOf(l);
  if(sub) return sub.startsWith('role_based');
  return ROLE_EMAIL_RE.test(primaryEmailLc(l).split('@')[0]||'');
}
// The status the dashboard ACTS on (badge, SmartReach block, Invalid Emails tab,
// parking). Role / support inboxes (info@, contact@, hello@…) are excused:
//   • do_not_mail because it's a role inbox → '' (no badge, sendable)
//   • invalid with a soft / unknown reason → '' (2026-11-06, 5th ask)
// …EXCEPT hard bounces, which keep a specific badge and stay blocked:
//   • does_not_accept_mail / no_dns_entries / unroutable_ip_address → "Does not accept mail"
//   • mailbox_not_found → "Mailbox not found"
const NO_MAIL_SUBS=['does_not_accept_mail','no_dns_entries','unroutable_ip_address'];
function effectiveEmailStatus(l){
  const st=emailStatusOf(l);
  if(st==='do_not_mail') return isRoleEmailOk(l) ? '' : st;
  if(st==='invalid'){
    const sub=emailSubOf(l);
    if(NO_MAIL_SUBS.includes(sub)) return 'does_not_accept_mail';
    if(sub==='mailbox_not_found') return 'mailbox_not_found';
    if(ROLE_EMAIL_RE.test(primaryEmailLc(l).split('@')[0]||'')) return '';
    return st;
  }
  return st;
}
function isSrBlockedEmail(l){
  if(isInvalidTagged(l)) return true;
  return SR_BLOCK_STATUSES.includes(effectiveEmailStatus(l));
}
// Status to SHOW on the email badge.
function emailBadgeStatusOf(l){ return effectiveEmailStatus(l); }
function srBlockLabel(l){
  if(isInvalidTagged(l)) return 'tagged Invalid';
  const s=effectiveEmailStatus(l);
  if(s==='does_not_accept_mail') return 'does not accept mail';
  if(s==='mailbox_not_found') return 'mailbox not found';
  if(s!=='do_not_mail') return s;
  const sub=emailSubOf(l); return 'do not mail'+(sub?' · '+sub.replace(/_/g,' '):'');
}
function isEmailParked(l){
  if(isInvalidTagged(l)) return true;
  if(!isHardBadEmail(l)) return false;
  const t=l.tags||[];
  if(t.some(x=>/partner/i.test(String(x)))) return false;
  return t.includes('For Recycle') || isContacted(l);
}
// Invalid Emails tab: leads ZeroBounce marked invalid (from the rep Actions
// "Validate emails" or the Email Errors re-check), so reps can find a new email.
// Won tab — leads matched to a Close WON opportunity. Out of the pipeline:
// never recycled, never in the Potential queue. Admins get the manual sync +
// last-run time; the nightly cron keeps it current on its own.
function WonView({leads, isAdmin, syncState, onSync, busy, onEdit, onDelete, onBulkDelete, onArchive, onBulkAssign, hideRepFilter, config, campColorMap}){
  const when=syncState&&syncState.finished_at ? new Date(syncState.finished_at) : null;
  const ago=when ? (()=>{ const m=Math.round((Date.now()-when.getTime())/60000); if(m<60) return m<=1?'just now':`${m} min ago`; const h=Math.round(m/60); if(h<24) return `${h} h ago`; return `${Math.round(h/24)} d ago`; })() : null;
  return (
    <div>
      <div style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap',padding:'10px 14px',marginBottom:12,borderRadius:10,
        background:'var(--success-light,#E3FCEF)',border:'1px solid var(--success,#1E7B45)'}}>
        <span style={{fontSize:16,lineHeight:1}}>🏆</span>
        <span style={{fontSize:13,fontWeight:600,color:'var(--success,#1E7B45)'}}>
          {leads.length} won lead{leads.length===1?'':'s'} — matched to a won opportunity in Close. Out of recycling and the Potential queue.
        </span>
        <span style={{marginLeft:'auto',display:'flex',alignItems:'center',gap:10}}>
          {ago && <span style={{fontSize:11.5,color:'var(--text-dim)'}}>Synced {ago}</span>}
          {isAdmin && <button onClick={onSync} disabled={busy}
            style={{border:'none',borderRadius:8,padding:'8px 15px',fontWeight:700,fontSize:12.5,cursor:busy?'default':'pointer',opacity:busy?.6:1,
              fontFamily:'inherit',background:'var(--success,#1E7B45)',color:'#fff'}}>
            {busy?'Syncing…':'↻ Sync from Close'}</button>}
        </span>
      </div>
      <LeadsTable leads={leads} onEdit={onEdit} onDelete={onDelete} onBulkDelete={onBulkDelete} onArchive={onArchive} onBulkAssign={onBulkAssign} showAssigned showCampaign showOrigin hideRepFilter={hideRepFilter} config={config} feats={config.features||{}} campColorMap={campColorMap} filename="won_leads" printTitle="Won"/>
    </div>
  );
}
function InvalidEmailsView({leads, tableProps}){
  const [withDnm,setWithDnm]=useState(()=>{ try{ return localStorage.getItem('invalidEmailsDnm')==='1'; }catch(e){ return false; } });
  useEffect(()=>{ try{ localStorage.setItem('invalidEmailsDnm',withDnm?'1':'0'); }catch(e){} },[withDnm]);
  const isDnm=l=>emailBadgeStatusOf(l)==='do_not_mail';   // role/support inboxes excluded
  const dnm=leads.filter(isDnm).length;
  const shown=leads.filter(l=>inInvalidTab(l) || (withDnm && isDnm(l)));
  return (
    <div style={{display:'flex',flexDirection:'column',flex:1,minHeight:0}}>
      <div style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap',margin:'12px 16px 0',padding:'10px 14px',borderRadius:10,background:'var(--danger-light,#FFEBE6)',color:'var(--danger,#DE350B)',fontSize:13,fontWeight:500}}>
        <span>✉ Leads tagged <b>Invalid</b>, or whose email ZeroBounce marked <b>invalid</b> (or abuse / spamtrap). Contacted / For Recycle ones are kept here instead — out of the recycle pool — until the email is fixed. Editing the email clears the mark.</span>
        <label style={{marginLeft:'auto',display:'flex',alignItems:'center',gap:6,cursor:'pointer',color:'var(--text-dim)',fontWeight:600,fontSize:12.5}}
          title="ZeroBounce 'do not mail' = role addresses (info@, support@), disposable or suppressed emails — often deliverable but risky">
          <input type="checkbox" checked={withDnm} onChange={e=>setWithDnm(e.target.checked)}/>
          Also show "do not mail" ({dnm})
        </label>
      </div>
      <LeadsTable leads={shown} {...tableProps}/>
    </div>
  );
}
function EmailStatusBadge({status}){
  const s=String(status||'').toLowerCase();
  if(!s || s==='valid' || s==='unknown') return null;
  const bad = s==='invalid' || s==='spamtrap' || s==='abuse' || s==='do_not_mail' || s==='does_not_accept_mail' || s==='mailbox_not_found';
  const label = s==='invalid' ? '⚠ Invalid'
    : s==='does_not_accept_mail' ? '⚠ Does not accept mail'
    : s==='mailbox_not_found' ? '⚠ Mailbox not found'
    : (s==='catch-all' ? 'Catch-all' : ('⚠ '+s.replace(/_/g,' ')));
  const style = bad
    ? {background:'var(--danger-light,#FFEBE6)',color:'var(--danger,#DE350B)',border:'1px solid var(--danger,#DE350B)'}
    : {background:'var(--warn-light,#FFF4E5)',color:'var(--warn,#B25E00)',border:'1px solid var(--warn,#FF8B00)'};
  return <span title={s==='does_not_accept_mail'?'ZeroBounce: this domain does not accept email — a send would hard-bounce':s==='mailbox_not_found'?'ZeroBounce: this mailbox does not exist — a send would hard-bounce':`ZeroBounce: ${s}`} onMouseDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}
    style={{marginLeft:6,fontSize:10,fontWeight:700,padding:'1px 6px',borderRadius:20,whiteSpace:'nowrap',cursor:'default',...style}}>{label}</span>;
}
function InlineEmail({emails, status, onSave}) {
  const [editing,setEditing]=useState(false);
  const [val,setVal]=useState('');
  const list=Array.isArray(emails)?emails:[];
  const rest=list.slice(1);
  function start(e){ e.stopPropagation(); setVal(list[0]||''); setEditing(true); }
  function commit(){ const v=val.trim(); onSave(v?[v,...rest]:rest); setEditing(false); }
  const stop=e=>e.stopPropagation();
  if(editing){
    return <input className="inline-email-input" autoFocus value={val}
      onClick={stop} onMouseDown={stop}
      onChange={e=>setVal(e.target.value)} onBlur={commit}
      onKeyDown={e=>{ if(e.key==='Enter'){e.preventDefault();commit();} else if(e.key==='Escape'){setEditing(false);} }}
      placeholder="paste email…"/>;
  }
  return (
    <span className="inline-picker" onMouseDown={stop} onClick={start} title="Click to add / edit email">
      {list[0]
        ? <span className="inline-email">{list[0]}</span>
        : <span className="inline-email-empty">+ email</span>}
      {list.length>1 && <span className="more-emails">+{list.length-1}</span>}
      {list[0] && <EmailStatusBadge status={status}/>}
    </span>
  );
}

// Quick note on a lead — e.g. why a Pending lead is parked, so a rep sees their
// own reminder when they come back to it. Saved on the lead (syncs to Supabase).
function NoteModal({lead,onClose,onSave}){
  const [text,setText]=useState(lead.note||'');
  function save(){ onSave({...lead,note:text.trim()}); onClose(); }
  return (
    <div className="modal-overlay" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div className="modal" style={{maxWidth:480}}>
        <div className="modal-header">
          <div><h2>📝 Note</h2><p style={{color:'var(--text-dim)',fontSize:13,marginTop:3}}>{lead.channelName}</p></div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} style={{fontSize:16,padding:'4px 8px'}}>✕</button>
        </div>
        <div className="form-group">
          <textarea value={text} onChange={e=>setText(e.target.value)} autoFocus onKeyDown={e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey))save();}}
            placeholder="e.g. Waiting on their reply about rates · follow up next week · not a fit for MSN yet…"
            style={{width:'100%',minHeight:150,fontSize:13,lineHeight:1.55,padding:'10px 12px',resize:'vertical'}}/>
          <div style={{fontSize:11,color:'var(--text-light)',marginTop:5}}>Only you and admins see this. Saved to the lead — ⌘/Ctrl+Enter to save.</div>
        </div>
        <div className="modal-footer">
          <div>{lead.note && <button type="button" className="btn btn-ghost" style={{color:'var(--danger)'}} onClick={()=>{onSave({...lead,note:''});onClose();}}>Clear note</button>}</div>
          <div className="modal-footer-right">
            <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={save}>Save note</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── LEADS TABLE ──────────────────────────────────────────
// ─── IMPORT GUARD ────────────────────────────────────────
// After a sheet import, some rows may be channels a teammate contacted recently
// that aren't due for recycling. One summary — not N confirm dialogs — so it
// stays readable on a 200-row import. Nothing is dropped unless asked.
function ImportWarnModal({items,onKeepTag,onRemove,onKeepAll,onClose}){
  const byRep={};
  items.forEach(i=>{ const r=i.rep||'Unassigned'; byRep[r]=(byRep[r]||0)+1; });
  const breakdown=Object.keys(byRep).sort((a,b)=>byRep[b]-byRep[a]).map(r=>`${r} ${byRep[r]}`).join(' · ');
  const show=items.slice(0,8);
  return (
    <div className="modal-overlay" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div className="modal" style={{width:640,maxWidth:'94vw'}}>
        <div className="modal-header">
          <div>
            <h2>⚠ {items.length} imported lead{items.length!==1?'s were':' was'} recently contacted</h2>
            <p style={{color:'var(--text-dim)',fontSize:13,marginTop:3}}>
              Still inside the recycle window — emailing them now would double-touch the creator.{breakdown?` (${breakdown})`:''}
            </p>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} style={{fontSize:16,padding:'4px 8px'}}>✕</button>
        </div>
        <div style={{maxHeight:'44vh',overflowY:'auto',border:'1px solid var(--border)',borderRadius:10}}>
          {show.map((i,n)=>(
            <div key={n} style={{display:'flex',alignItems:'center',gap:10,padding:'10px 14px',borderBottom:n<show.length-1?'1px solid var(--border-light)':'none',fontSize:13}}>
              <span style={{fontWeight:600,flex:1,minWidth:0,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{i.channelName}</span>
              {i.rep && <span className="tag tag-contacted" style={{fontSize:10.5}}>{i.rep}</span>}
              <span className="recent-contact-flag" style={{marginLeft:0}}>⏳ {i.days}d ago · recycle in {i.left}d</span>
            </div>
          ))}
          {items.length>show.length && (
            <div style={{padding:'9px 14px',fontSize:12.5,color:'var(--text-dim)'}}>…and {items.length-show.length} more</div>
          )}
        </div>
        <div className="modal-footer">
          <button className="btn btn-danger btn-sm" onClick={onRemove}
            title="Delete these rows from the import — the rest still import normally">🗑 Remove them from this import</button>
          <div className="modal-footer-right">
            <button className="btn btn-ghost" onClick={onKeepAll} title="Import them as-is, no tag">Keep all</button>
            <button className="btn btn-primary" onClick={onKeepTag}
              title="Import them but tag them Recently Contacted so nobody emails them by accident">Keep &amp; tag “Recently Contacted”</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── LEAD HISTORY PANEL ──────────────────────────────────
// The lead's own record: who scraped it and who qualified it (with exact date +
// 12-hour time) up top, then everything else that happened, oldest → newest.
// Leads created before per-event logging (or by the pool scrapers, which insert
// without history) have gaps. The panel FILLS them for display only — never
// written back — from dates the lead already carries, each labelled with where
// the date came from: added date → 'scraped', assigned date → 'assigned',
// last-contacted date → 'contacted'. A contacted lead with no contact date at all
// asks Close for its latest contact activity when the panel opens.
const ymdToTs=d=>{ const s=toYmd(d); return s ? s+'T12:00:00' : ''; };   // local noon: date-only, no TZ day shift
function derivedHistory(lead, closeDate){
  const hist=(lead.history||[]).filter(e=>e && !(e.legacy && !e.ts));     // drop undated "before tracking" stubs
  const has=fn=>hist.some(fn);
  const extra=[];
  const legacyScraped=(lead.history||[]).find(e=>e&&e.type==='scraped'&&e.legacy);
  if(!has(e=>e.type==='scraped'&&e.ts) && lead.addedAt)
    extra.push({type:'scraped', ts:lead.addedAt, actor:(legacyScraped&&legacyScraped.actor)||lead.scrapedBy||'', via:'date from when the lead was added', derived:true});
  if(lead.assignedTo && !has(e=>e.type==='assigned') && ymdToTs(lead.dateAssigned))
    extra.push({type:'assigned', ts:ymdToTs(lead.dateAssigned), from:'', to:lead.assignedTo, via:'date from the assigned date', derived:true, dateOnly:true});
  const contacted=(lead.tags||[]).find(t=>/contacted/i.test(String(t)));
  const hasContact=has(e=>e.ts && (e.type==='contact'||e.type==='smartreach'||(e.type==='tag'&&/contacted/i.test(String(e.to||'')))));
  if(contacted && !hasContact){
    if(ymdToTs(lead.lastContactDate)) extra.push({type:'contact', ts:ymdToTs(lead.lastContactDate), actor:'', tag:contacted, via:'date from the last-contacted date', derived:true, dateOnly:true});
    else if(closeDate) extra.push({type:'contact', ts:closeDate, actor:'', tag:contacted, via:'date from Close activity', derived:true});
  }
  if(!extra.length) return hist;
  const t=e=>{ const v=Date.parse(e.ts||''); return isNaN(v)?0:v; };
  return [...hist, ...extra].sort((a,b)=>t(a)-t(b));
}
function LeadHistoryModal({lead,onClose}){
  // Contacted but no contact date anywhere → look up Close's latest contact.
  const [closeDate,setCloseDate]=useState(null);
  const needClose=!!lead.closeLeadId && !lead.lastContactDate && (lead.tags||[]).some(t=>/contacted/i.test(String(t)))
    && !(lead.history||[]).some(e=>e&&e.ts&&(e.type==='contact'||e.type==='smartreach'||(e.type==='tag'&&/contacted/i.test(String(e.to||'')))));
  useEffect(()=>{
    if(!needClose) return;
    let live=true;
    fetch(DEFAULT_CONFIG.supabaseUrl+'/functions/v1/close-last-contact',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({leadIds:[lead.closeLeadId]})})
      .then(r=>r.json()).then(res=>{ const d=res&&res.contacts&&res.contacts[lead.closeLeadId]; if(live&&d) setCloseDate(d); }).catch(()=>{});
    return ()=>{ live=false; };
  },[lead.id, needClose]);
  const hist=derivedHistory(lead, closeDate);
  const firstOf=t=>hist.find(e=>e.type===t);
  const scraped=firstOf('scraped'), qualified=firstOf('qualified');
  function Fact({icon,label,ev,fallbackWho}){
    const who=(ev&&ev.actor)||fallbackWho||'';
    return (
      <div style={{background:'var(--card)',padding:'14px 16px'}}>
        <div style={{fontSize:10,fontWeight:800,letterSpacing:'.07em',textTransform:'uppercase',color:'var(--text-dim)',marginBottom:6}}>{icon} {label}</div>
        <div style={{fontSize:17,fontWeight:700,letterSpacing:'-.01em',color:who?'var(--text)':'var(--text-light)'}}>{who||'No record'}</div>
        <div style={{fontSize:12.5,color:'var(--text-dim)',marginTop:3}}>
          {ev&&ev.ts ? (ev.dateOnly?fmtHistDate(ev.ts):fmtHistTime(ev.ts))+(ev.derived?' · from lead data':'')
            : ev&&ev.legacy ? <span style={{color:'var(--warn)'}}>on record before history tracking · date unknown</span>
            : <span style={{color:'var(--text-light)'}}>—</span>}
        </div>
      </div>
    );
  }
  return (
    <div className="modal-overlay" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div className="modal" style={{width:620,maxWidth:'94vw'}}>
        <div className="modal-header">
          <div>
            <h2>🕘 Lead History</h2>
            <p style={{color:'var(--text-dim)',fontSize:13,marginTop:3}}>{lead.channelName}</p>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} style={{fontSize:16,padding:'4px 8px'}}>✕</button>
        </div>

        {/* the two facts that matter, up front */}
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:1,background:'var(--border)',border:'1px solid var(--border)',borderRadius:12,overflow:'hidden',marginBottom:12}}>
          <Fact icon="◎" label="Scraped by" ev={scraped} fallbackWho={humanScraper(lead)}/>
          <Fact icon="🏷" label="Qualified (Potential) by" ev={qualified} fallbackWho=""/>
        </div>

        {/* Where the lead ENTERED the system — derived from durable fields (source /
            pool / first 'scraped' event), so it shows even for leads created before
            per-event history logging (which otherwise start at "Assigned to …"). */}
        {(()=>{
          const src=leadSource(lead);
          const poolName={highticket:'High Ticket',msn:'MSN',virals:'VIRALS',cs:'CS'}[lead.pool]||'';
          const M={
            pool:   {icon:'🗂', text:'Lead pool'+(poolName?` · ${poolName}`:''), color:'#8B5CF6'},
            scraper:{icon:'🔍', text:'Scraper',              color:'#2563EB'},
            import: (lead.source==='manual' || (lead.history||[]).some(e=>e&&e.type==='scraped'&&/manual/i.test(String(e.via||''))))
                      ? {icon:'✍', text:'Manual add', color:'#059669'}
                      : {icon:'📄', text:'Sheet / agency import', color:'#059669'},
            other:  (lead.fromClose||lead.closeLeadId)
                      ? {icon:'☁', text:'Loaded from Close',   color:'#64748B'}
                      : {icon:'•', text:'Origin not recorded (older lead)', color:'var(--text-light)'},
          }[src];
          return (
            <div style={{display:'flex',alignItems:'center',gap:10,padding:'10px 14px',border:'1px solid var(--border)',borderRadius:12,marginBottom:16,background:'var(--bg)'}}>
              <span style={{fontSize:10.5,fontWeight:800,letterSpacing:'.06em',textTransform:'uppercase',color:'var(--text-dim)'}}>Came from</span>
              <span style={{display:'inline-flex',alignItems:'center',gap:6,fontSize:13.5,fontWeight:700,color:M.color}}>
                <span style={{fontSize:14}}>{M.icon}</span>{M.text}
              </span>
              {leadSource(lead)!=='other' && lead.scrapedBy && <span style={{fontSize:11.5,color:'var(--text-light)'}}>· by {lead.scrapedBy}</span>}
            </div>
          );
        })()}

        {hist.length===0 ? (
          <div style={{textAlign:'center',padding:'28px 12px',color:'var(--text-dim)',fontSize:13}}>
            <div style={{fontSize:24,marginBottom:6}}>🕘</div>
            Nothing recorded yet.
            <div style={{fontSize:11.5,color:'var(--text-light)',marginTop:4}}>History starts from the next action on this lead.</div>
          </div>
        ) : (
          <div style={{maxHeight:'46vh',overflowY:'auto',paddingRight:4}}>
            {hist.map((e,i)=>{
              const key=e.type==='scraped'||e.type==='qualified';
              return (
                <div key={i} style={{display:'grid',gridTemplateColumns:'26px 1fr',gap:12,position:'relative',padding:'11px 0'}}>
                  {i<hist.length-1 && <span style={{position:'absolute',left:12.5,top:34,bottom:-11,width:1,background:'var(--border)'}}/>}
                  <div style={{width:26,height:26,borderRadius:'50%',display:'flex',alignItems:'center',justifyContent:'center',fontSize:11,flexShrink:0,
                    background:key?'var(--accent)':'var(--bg)',border:`1px solid ${key?'var(--accent)':'var(--border)'}`,color:key?'#fff':'var(--text-dim)'}}>
                    {HIST_ICON[e.type]||'•'}
                  </div>
                  <div>
                    <div style={{fontSize:13.5,color:key?'var(--text)':'var(--text-dim)'}}>
                      {histSentence(e)}
                      {key && <span style={{marginLeft:7,fontSize:9.5,fontWeight:800,letterSpacing:'.05em',textTransform:'uppercase',color:'var(--accent)',background:'var(--accent-light)',padding:'2px 6px',borderRadius:4}}>Key</span>}
                    </div>
                    <div style={{fontSize:11.5,color:'var(--text-light)',marginTop:2,fontVariantNumeric:'tabular-nums'}}>
                      {e.ts ? (e.dateOnly?fmtHistDate(e.ts):fmtHistTime(e.ts)) : <span style={{color:'var(--warn)'}}>date unknown · recorded before history tracking</span>}
                      {e.via?` · ${e.via}`:''}
                    </div>
                    {(e.from||e.to) && e.type!=='scraped' && (
                      <div style={{marginTop:5,fontSize:11.5,color:'var(--text-dim)',display:'flex',gap:6,alignItems:'center',flexWrap:'wrap'}}>
                        <span style={{padding:'1.5px 7px',borderRadius:5,fontWeight:700,fontSize:10.5,border:'1px solid var(--border)'}}>{e.from||'—'}</span>
                        <span>→</span>
                        <span style={{padding:'1.5px 7px',borderRadius:5,fontWeight:700,fontSize:10.5,border:'1px solid var(--border)'}}>{e.to||'—'}</span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <div className="modal-footer">
          <span style={{fontSize:11,color:'var(--text-light)'}}>Append-only · {hist.length} event{hist.length!==1?'s':''} recorded</span>
          <div className="modal-footer-right"><button className="btn btn-ghost" onClick={onClose}>Close</button></div>
        </div>
      </div>
    </div>
  );
}

function LeadsTable({leads,onEdit,onDelete,onBulkDelete=null,onArchive=null,onBulkAssign,showAssigned=false,showCampaign=true,showOrigin=false,onRowOpen=null,embedded=false,toolbarStart=null,toolbarAfterSearch=null,toolbarEnd=null,searchValue=null,onSearchChange=null,searchFilters=true,searchAlsoLeads=[],searchPlaceholder='Search channels, niches, platforms...',hideSearch=false,smartReachSend=null,closeSend=null,hideExport=false,hideRepFilter=false,onClaim=null,claimLabel='⚡ Claim to me',claimTitle='Assign the selected leads to you and move them into your queue',onDateFilterChange=null,repFilterField='assignedTo',repBreakdown=null,breakdownField=null,config,feats,campColorMap,filename='leads',printTitle='Lead Report'}) {
  const adminCtx = React.useContext(AdminContext)||{};
  const qaAdmin = !!adminCtx.isAdmin;
  const [sel,setSel] = useState([]);
  const _dupCtx = React.useContext(DupContext) || {};
  const dupIndex = _dupCtx.dupIndex || {};
  const emailDupSet = _dupCtx.emailDupIds || null;   // ids in a same-email·same-campaign group
  const [searchState,setSearchState] = useState('');
  // When the parent provides search control (e.g. Scraper uses it as the
  // scrape keyword), the box is controlled by the parent; otherwise local.
  const search = onSearchChange!=null ? (searchValue||'') : searchState;
  const setSearch = onSearchChange!=null ? onSearchChange : setSearchState;
  // NOTE: the toolbar's Status/Rep selects deliberately have no state of their
  // own — they read and write colFilter, the same store the column dropdowns use.
  // They used to be separate, which meant "Status: Potential" in the toolbar and
  // "Tags: Contacted" on the column were ANDed into an impossible request, and
  // the table just went empty with nothing explaining why.
  const [sortCol,setSortCol] = useState('');
  const [sortDir,setSortDir] = useState('asc');
  const [bulkRep,setBulkRep] = useState('');
  const [bulkTags,setBulkTags] = useState([]);
  const [bulkCamps,setBulkCamps] = useState([]);
  const [editLead,setEditLead] = useState(null);
  const [noteLead,setNoteLead] = useState(null);
  const [histLead,setHistLead] = useState(null);
  const [ctxMenu,setCtxMenu] = useState(null);
  const [page,setPage] = useState(1);
  const [colFilter,setColFilter] = useState({});
  const [openFilterCol,setOpenFilterCol] = useState(null);
  const [srCampaign,setSrCampaign] = useState('');  // selected SmartReach campaign id (rep dashboard)
  const [recheckId,setRecheckId] = useState(null);  // lead id whose bad-link badge is being re-verified
  // Surface the Date-Assigned column filter to the parent (rep header) so the
  // SmartReach export can scope to the same day the table is filtered to.
  useEffect(()=>{ if(typeof onDateFilterChange==='function') onDateFilterChange(colFilter.dateAssigned||''); },[colFilter.dateAssigned]);
  const PAGE_SIZE=25;

  const cols = config.columns||{};
  const allReps = config.salesReps||[];

  function handleSort(col, dir){
    setSortCol(col);
    setSortDir(dir||'asc');
  }

  // Apply column filters on top of search/status/rep filters
  // ONE filter predicate, used by the table AND by the header dropdowns, so the
  // options a header offers can never disagree with what the table shows.
  // `skipCol` ignores one column's own filter — that's how a dropdown lists the
  // values still reachable given the OTHER active filters, instead of offering
  // dead ends that silently return zero rows.
  function passesFilters(l, cf, skipCol){
    const s=(searchFilters?search:'').toLowerCase();
    // Coerce before matching. A lead written straight to Supabase (the Make
    // ingest bypasses normalizeLead) can be missing channelName/niche/platform,
    // and a bare .toLowerCase() on it threw here — taking the whole app down on
    // the first keystroke in search. One bad row must never break the table.
    if(s){
      // Search matches the whole lead, not just channel/niche/platform — reps
      // routinely paste an email or a channel URL to find a lead, and those
      // returned nothing before. Include emails, url, handle and assignee too.
      const hay=[l.channelName,l.niche,l.platform,l.url,l.channelId,l.handle,l.assignedTo,l.scrapedBy,...(l.emails||[])]
        .map(v=>String(v==null?'':v).toLowerCase());
      if(!hay.some(h=>h.includes(s))) return false;
    }
    if(skipCol!=='tags' && cf.tags){
      if(cf.tags==='Unassigned'){ if((l.tags||[]).length>0) return false; }
      else if(!(l.tags||[]).includes(cf.tags)) return false;
    }
    if(skipCol!=='assignedTo' && cf.assignedTo){
      if(cf.assignedTo==='Unassigned'){ if(l.assignedTo) return false; }
      else if(l.assignedTo!==cf.assignedTo) return false;
    }
    // Filter by who scraped the lead (used by the Unassigned tab, which is divided
    // per-scraper). Separate from the assignedTo filter above.
    if(skipCol!=='scrapedBy' && cf.scrapedBy){
      if(l.scrapedBy!==cf.scrapedBy) return false;
    }
    if(skipCol!=='campaign' && cf.campaign){
      if(cf.campaign==='None'){ if((l.campaigns||[]).length>0) return false; }
      else if(!(l.campaigns||[]).includes(cf.campaign)) return false;
    }
    if(skipCol!=='platform' && cf.platform){ if(l.platform!==cf.platform) return false; }
    if(skipCol!=='followers' && cf.followers){ const b=FOLLOWER_BUCKETS.find(x=>x.label===cf.followers); if(b && !b.test(parseFollowers(l.followers))) return false; }
    if(skipCol!=='origin' && cf.origin){ if(leadOrigin(l)!==cf.origin) return false; }
    // QA is only meaningful for leads in the review loop; a filter on it hides
    // everyone else's leads rather than lumping them in with "Awaiting".
    if(skipCol!=='qa' && cf.qa){
      if(!leadNeedsQA(l,config)) return false;
      if(leadQA(l)!==cf.qa) return false;
    }
    if(skipCol!=='emails' && cf.emails){
      const n=(l.emails||[]).filter(Boolean).length;
      if(cf.emails==='No email' ? n>0 : n===0) return false;
    }
    // Date-assigned filter = an exact YYYY-MM-DD. Normalise the lead's date first
    // so the mixed storage formats (7/16/26 and 2026-07-16) both match.
    if(skipCol!=='dateAssigned' && cf.dateAssigned){
      const d=toLocalDay(l.dateAssigned);
      if(!d || ymdLocal(d)!==cf.dateAssigned) return false;
    }
    return true;
  }
  // Rows still reachable if you ignore ONE column's filter — feeds that column's
  // dropdown so it only offers values that actually return something.
  // When a search term is active, widen the searchable set with searchAlsoLeads
  // (e.g. a pool tab's already-CLAIMED leads) so a search finds them even though
  // the default browse view only lists the base set (the unclaimed queue).
  const baseLeads = (searchFilters && String(search||'').trim() && searchAlsoLeads.length)
    ? (()=>{ const seen=new Set(leads.map(l=>String(l.id))); return leads.concat(searchAlsoLeads.filter(l=>!seen.has(String(l.id)))); })()
    : leads;
  const leadsForCol = col => baseLeads.filter(l=>passesFilters(l, colFilter, col));

  const filtered = baseLeads.filter(l=>passesFilters(l, colFilter)).sort((a,b)=>{
    if(!sortCol) return 0;
    const dir=sortDir==='asc'?1:-1;
    if(sortCol==='channelName') return dir*String(a.channelName||'').localeCompare(String(b.channelName||''));
    if(sortCol==='platform') return dir*(a.platform||'').localeCompare(b.platform||'');
    if(sortCol==='niche') return dir*(a.niche||'').localeCompare(b.niche||'');
    if(sortCol==='followers'){
      const fa=parseInt(String(a.followers).replace(/[^0-9]/g,''))||0;
      const fb=parseInt(String(b.followers).replace(/[^0-9]/g,''))||0;
      return dir*(fa-fb);
    }
    if(sortCol==='assignedTo') return dir*(a.assignedTo||'').localeCompare(b.assignedTo||'');
    if(sortCol==='dateAssigned') return dir*(a.dateAssigned||'').localeCompare(b.dateAssigned||'');
    // Group the blanks together first, then sort by address — so "no email" is one
    // contiguous block you can act on, not scattered through the page.
    if(sortCol==='emails'){
      const ea=((a.emails||[]).filter(Boolean)[0]||''), eb=((b.emails||[]).filter(Boolean)[0]||'');
      if(!ea!==!eb) return dir*((ea?1:0)-(eb?1:0));
      return dir*ea.localeCompare(eb);
    }
    // Awaiting first ascending — the ones still needing a look come to the top.
    if(sortCol==='qa'){
      const qv=l=>leadNeedsQA(l,config) ? (leadQA(l)==='Done QA'?1:0) : 2;
      return dir*(qv(a)-qv(b));
    }
    return 0;
  });

  // Set or clear one filter. Shared by the toolbar selects and the column
  // dropdowns so there's exactly one source of truth.
  function setColFilterValue(col,val){
    setColFilter(f=>{ const n={...f}; if(val) n[col]=val; else delete n[col]; return n; });
  }
  function clearAllFilters(){ setColFilter({}); setSearch(''); }
  const activeFilters=Object.keys(colFilter).filter(k=>colFilter[k]);
  useEffect(()=>setPage(1),[search,sortCol,sortDir,colFilter,leads.length]);
  const totalPages=Math.max(1,Math.ceil(filtered.length/PAGE_SIZE));
  const paginated=filtered.slice((page-1)*PAGE_SIZE,page*PAGE_SIZE);
  // ADMIN-ONLY, and only where it's relevant — a table holding at least one lead
  // belonging to a rep in the QA loop. Reps never see the column at all: it is
  // our own review marker, not something they act on or should be measured by.
  const showQA=React.useMemo(()=>qaAdmin && (leads||[]).some(l=>leadNeedsQA(l,config)),[qaAdmin,leads,config]);

  const allSel=filtered.length>0&&filtered.every(l=>sel.includes(l.id));
  // Selected leads that actually have an email (the SmartReach-sendable subset).
  const selEmailableAll=filtered.filter(l=>sel.includes(l.id)&&(l.emails||[]).length>0);
  // SmartReach never gets an email ZeroBounce marked INVALID (catch-all / unknown /
  // do-not-mail etc. still go). Those are listed in a prompt instead of being sent.
  const selSrInvalid=selEmailableAll.filter(isSrBlockedEmail);
  const selEmailable=selEmailableAll.filter(l=>!isSrBlockedEmail(l));
  // Close only ever takes FRESH leads (not already on Close). Even if the rep
  // ticks imported/existing leads, they're skipped — Close would just duplicate
  // them. So "Send to Close" auto-narrows the selection to the fresh ones.
  const selCloseFresh=filtered.filter(l=>sel.includes(l.id)&&leadOrigin(l)==='Fresh');
  function toggleAll(){setSel(allSel?[]:filtered.map(l=>l.id));}
  function toggleOne(id){setSel(s=>s.includes(id)?s.filter(x=>x!==id):[...s,id]);}
  const lastIdx=useRef(null);
  // Drag-to-select (marquee): press on a row/empty area and sweep across rows.
  const dragging=useRef(false);
  const dragStart=useRef(null);
  const didDrag=useRef(false);
  const INTERACTIVE='input,select,button,a,.inline-picker,.channel-name-link';
  useEffect(()=>{
    function up(){ dragging.current=false; }
    document.addEventListener('mouseup',up);
    return()=>document.removeEventListener('mouseup',up);
  },[]);
  function rowMouseDown(e,idx){
    if(e.button!==0 || e.target.closest(INTERACTIVE)) return;
    dragging.current=true; didDrag.current=false; dragStart.current=idx;
  }
  function containerMouseDown(e){
    if(e.button!==0) return;
    if(e.target.closest('tr')||e.target.closest('thead')||e.target.closest(INTERACTIVE)) return;
    dragging.current=true; didDrag.current=false; dragStart.current=null;
  }
  function rowMouseEnter(idx){
    if(!dragging.current) return;
    if(dragStart.current==null) dragStart.current=idx;
    if(idx!==dragStart.current) didDrag.current=true;
    const a=Math.min(dragStart.current,idx), b=Math.max(dragStart.current,idx);
    setSel(paginated.slice(a,b+1).map(l=>l.id));
  }
  function rowClick(e,lead,idx){
    // Ignore clicks on interactive cell content (links, inputs, pickers, buttons).
    if(e.target.closest(INTERACTIVE)) return;
    if(didDrag.current){ didDrag.current=false; return; } // was a drag-select, not a click
    if(e.shiftKey && lastIdx.current!=null){
      const a=Math.min(lastIdx.current,idx), b=Math.max(lastIdx.current,idx);
      const ids=paginated.slice(a,b+1).map(l=>l.id);
      setSel(s=>Array.from(new Set([...s,...ids])));
    } else {
      toggleOne(lead.id);
      lastIdx.current=idx;
    }
  }
  function openSelected(){
    const targets=filtered.filter(l=>sel.includes(l.id));
    targets.map(l=>l.url).filter(Boolean).forEach(u=>{
      const a=document.createElement('a'); a.href=u; a.target='_blank'; a.rel='noopener noreferrer';
      document.body.appendChild(a); a.click(); a.remove();
    });
  }

  function doSaveBulk(){
    const today=new Date().toISOString().split('T')[0];
    sel.forEach(id=>{
      const l=leads.find(x=>x.id===id);if(!l)return;
      let u={...l};
      if(bulkRep==='__unassign__'){u.assignedTo=null;u.dateAssigned=null;}
      else if(bulkRep){u.assignedTo=bulkRep;u.dateAssigned=today;}
      if(bulkTags.length){u.tags=[...bulkTags];}  // single-select: replace tag
      bulkCamps.forEach(c=>{if(!u.campaigns.includes(c))u.campaigns=[...u.campaigns,c];});
      onEdit(u);
    });
    setSel([]);setBulkRep('');setBulkTags([]);setBulkCamps([]);
  }
  function toggleBulkTag(t){setBulkTags(ts=>ts.includes(t)?[]:[t]);}
  function toggleBulkCamp(c){setBulkCamps(cs=>cs.includes(c)?cs.filter(x=>x!==c):[...cs,c]);}
  function patchLead(id,patch){const l=leads.find(x=>x.id===id);if(l)onEdit({...l,...patch});}
  // Re-check ONE lead's URL on demand — e.g. a rep replaced a broken link and
  // wants the "bad link" badge to clear. Single lead, so allowApi:true (exact Data
  // API resolution). Clears the flag (and fills channelId/followers) if it resolves
  // now; leaves it if the URL still 404s. Also clears false positives from the bulk sweep.
  async function recheckUrl(lead){
    const wh=((config&&config.ytLookupWebhook)||'').trim();
    if(!wh || !lead.url || recheckId===lead.id) return;
    setRecheckId(lead.id);
    try{
      const r=await fetch(wh,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:lead.url,allowApi:true})});
      const j=await r.json().catch(()=>({}));
      if(j && j.ok!==false){
        const subs=String(j.subs||'').trim(), cid=String(j.channelId||'').trim(), nm=String(j.name||'').trim();
        // Broken only on an explicit not-found (real 404); an empty lookup response
        // (e.g. an unresolvable @handle URL, or a rate-limited API) is treated as
        // "still fine" so the false "bad link" badge clears.
        const dead=j.notFound === true;
        if(!dead) patchLead(lead.id,{ urlBroken:false, channelId:lead.channelId||cid, followers:String(lead.followers||'').trim()?lead.followers:(subs||lead.followers) });
      }
    }catch(e){}
    setRecheckId(null);
  }
  function handleCtx(e,lead){e.preventDefault();setCtxMenu({x:e.clientX,y:e.clientY,lead});}

  // leadsForCol (not the raw list) so each dropdown offers only values that still
  // return rows given the other active filters.
  const colHeaderProps = {sortCol,sortDir,onSort:handleSort,leads,leadsForCol,colFilter,setColFilter,openFilterCol,setOpenFilterCol,config};

  return (
    <div className={embedded?'lt-embedded':''} style={embedded?{display:'flex',flexDirection:'column'}:{display:'flex',flexDirection:'column',flex:1,overflow:'hidden'}}>
      <div className="toolbar no-print">
        {toolbarStart}
        {!hideSearch && <div className="search-field">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
          <input placeholder={searchPlaceholder} value={search} onChange={e=>setSearch(e.target.value)}/>
        </div>}
        {toolbarAfterSearch}
        <select value={colFilter.tags||''} onChange={e=>setColFilterValue('tags',e.target.value)}>
          <option value="">All Status</option>
          {statusOptions(config).map(s=><option key={s} value={s}>{s==='HT'?'HT (High Ticket)':s}</option>)}
        </select>
        {showAssigned && !hideRepFilter && (
          <select value={colFilter[repFilterField]||''} onChange={e=>setColFilterValue(repFilterField,e.target.value)}>
            <option value="">{repFilterField==='scrapedBy'?'All Scrapers':'All Reps'}</option>
            {allReps.map(r=><option key={r}>{r}</option>)}
          </select>
        )}
        <span className="count-label no-print">{filtered.length} lead{filtered.length!==1?'s':''}{sel.length>0&&` · ${sel.length} selected`}</span>
        {!hideExport && <div className="export-group no-print" style={{marginLeft:'auto'}}>
          {feats.exportCSV && <button className="btn btn-outline btn-sm" onClick={()=>exportCSV(filtered,`${filename}.csv`)}>⬇ CSV</button>}
          {feats.exportPDF && <button className="btn btn-outline btn-sm" onClick={()=>exportPDF()}>🖨 PDF</button>}
        </div>}
        {toolbarEnd && <div className="no-print" style={{marginLeft:'auto',display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}}>{toolbarEnd}</div>}
      </div>

      {/* Per-rep workload strip (admin monitoring). Shows how many leads in this
          tab fall to each person, so you can watch whether reps are clearing their
          pile. When breakdownField is set the chips also filter the table. */}
      {repBreakdown && repBreakdown.length>0 && (
        <div className="no-print" style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',padding:'9px 20px',borderBottom:'1px solid var(--border)',background:'var(--bg)'}}>
          <span style={{fontSize:10.5,fontWeight:800,letterSpacing:'.07em',color:'var(--text-dim)',textTransform:'uppercase'}}>Per rep · to clear</span>
          {breakdownField && colFilter[breakdownField] && (
            <button onClick={()=>setColFilterValue(breakdownField,'')} title="Show everyone"
              style={{fontSize:11.5,fontWeight:600,color:'var(--accent)',background:'none',border:'none',cursor:'pointer',fontFamily:'inherit',padding:'0 2px'}}>← All</button>
          )}
          {repBreakdown.map(r=>{
            const active = !!breakdownField && colFilter[breakdownField]===r.name;
            const clickable = !!breakdownField;
            return (
              <button key={r.name} disabled={!clickable}
                onClick={clickable?()=>setColFilterValue(breakdownField, active?'':r.name):undefined}
                title={clickable?`Show only leads scraped by ${r.name} (${r.count})`:`${r.name}: ${r.count} lead${r.count!==1?'s':''} to clear`}
                style={{display:'inline-flex',alignItems:'center',gap:7,padding:'4px 11px 4px 5px',borderRadius:999,border:`1px solid ${active?'var(--accent)':'var(--border)'}`,background:active?'var(--accent-light)':'var(--card)',color:'var(--text)',fontSize:12,fontWeight:600,cursor:clickable?'pointer':'default',fontFamily:'inherit'}}>
                <RepAvatar rep={r.name} config={config} size={18} bgOverride="var(--card)"/>
                {r.name}
                <span style={{fontWeight:800,fontVariantNumeric:'tabular-nums',color:active?'var(--accent)':'var(--text-dim)'}}>{r.count}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* What's actually filtering the table, in one place. A column's ● dot can
          scroll off-screen on a wide table, so filters were effectively invisible
          — you'd get an empty table and no idea which one caused it. */}
      {activeFilters.length>0 && (
        <div className="filter-chips no-print">
          <span className="fc-label">Filtered by</span>
          {activeFilters.map(k=>(
            <button key={k} className="fc-chip" title={`Remove the ${FILTER_LABELS[k]||k} filter`}
              onClick={()=>setColFilterValue(k,'')}>
              {FILTER_LABELS[k]||k}: <b>{String(colFilter[k])}</b><span className="fc-x">✕</span>
            </button>
          ))}
          <button className="fc-clear" onClick={clearAllFilters} title="Remove every filter and clear the search box">Clear all</button>
        </div>
      )}

      {sel.length>0&&(
        <div className="bulk-panel no-print">
          <span style={{fontWeight:700,color:'var(--accent)',fontSize:13,whiteSpace:'nowrap'}}>✓ {sel.length} selected</span>
          <div className="toolbar-sep"/>
          {onClaim&&<>
            <button className="btn btn-primary btn-sm" onClick={()=>{onClaim(sel);setSel([]);}} title={claimTitle}>{claimLabel}</button>
            <div className="toolbar-sep"/>
          </>}
          {feats.bulkAssign&&<>
            <span className="bulk-panel-label">Rep</span>
            <RepSelect value={bulkRep} onChange={setBulkRep} reps={allReps} config={config}/>
          </>}
          <div className="toolbar-sep"/>
          <span className="bulk-panel-label">Tags</span>
          <select value={bulkTags[0]||''} onChange={e=>setBulkTags(e.target.value?[e.target.value]:[])}
            title="Set a status tag on the selected leads" style={{fontSize:12.5,padding:'5px 10px',minWidth:160}}>
            <option value="">— none —</option>
            {statusOptions(config).map(t=><option key={t} value={t}>{t==='HT'?'⚡ HT':t}</option>)}
          </select>
          <div className="toolbar-sep"/>
          <span className="bulk-panel-label">Campaign</span>
          <div className="bulk-chip">
            {(config.campaigns||[]).map(c=>{
              const on=bulkCamps.includes(c.id);
              return<span key={c.id} className={`bulk-chip-item${on?' active':''}`}
                style={on?{background:c.color+'22',color:c.color,borderColor:c.color}:{}}
                onClick={()=>toggleBulkCamp(c.id)}>● {c.label}</span>;
            })}
          </div>
          <div className="toolbar-sep"/>
          <button className="btn btn-primary btn-sm" onClick={doSaveBulk}
            disabled={!bulkRep&&bulkTags.length===0&&bulkCamps.length===0}>
            Save Changes
          </button>
          <button className="btn btn-outline btn-sm" onClick={openSelected} title="Open each selected lead's URL in a new tab">🔗 Open {sel.length}</button>
          {closeSend&&(<>
            <div className="toolbar-sep"/>
            <button className="btn btn-sm" disabled={!selCloseFresh.length}
              style={{background:'#3E5C76',color:'#fff',borderColor:'#3E5C76'}}
              onClick={()=>{
                const n=selCloseFresh.length;
                const skipped=sel.length-n;
                if(!window.confirm(`Send ${n} fresh lead${n!==1?'s':''} to Close?`+(skipped>0?`\n\n(${skipped} already-imported lead${skipped!==1?'s':''} will be skipped.)`:'')+`\n\nThis pushes ${n!==1?'them':'it'} into the Close CRM and marks ${n!==1?'them':'it'} as Imported.`)) return;
                closeSend.onSend(selCloseFresh); setSel([]);
              }}
              title={selCloseFresh.length
                ? `Send ${selCloseFresh.length} FRESH lead(s) to Close${selCloseFresh.length<sel.length?` · ${sel.length-selCloseFresh.length} already-imported skipped`:''}`
                : 'None of the selected leads are Fresh — leads already on Close (Imported) can’t be re-sent'}>⬆ Send {selCloseFresh.length} to Close{selCloseFresh.length<sel.length?` (of ${sel.length})`:''}</button>
          </>)}
          {smartReachSend&&(<>
            <div className="toolbar-sep"/>
            <span className="bulk-panel-label">SmartReach</span>
            <select value={srCampaign} onChange={e=>setSrCampaign(e.target.value)} style={{fontSize:12,padding:'5px 10px'}}>
              <option value="">{(smartReachSend.campaigns||[]).length?'— campaign —':'no campaigns synced'}</option>
              {(smartReachSend.campaigns||[]).map(c=><option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
            <button className="btn btn-sm" disabled={!srCampaign||selEmailableAll.length===0}
              style={{background:selEmailable.length?'#3F7D74':'#9CA3AF',color:'#fff',borderColor:selEmailable.length?'#3F7D74':'#9CA3AF'}}
              onClick={()=>{
                const camp=(smartReachSend.campaigns||[]).find(c=>String(c.id)===String(srCampaign));
                const label=camp?camp.label:'';
                const n=selEmailable.length;
                const NL=String.fromCharCode(10);
                const badList=selSrInvalid.slice(0,15).map(l=>'  • '+(l.channelName||l.name||'?')+' — '+((l.emails&&l.emails[0])||l.email||'')+'  ('+srBlockLabel(l)+')').join(NL)+(selSrInvalid.length>15?NL+'  …and '+(selSrInvalid.length-15)+' more':'');
                if(!n){ window.alert(`⛔ Can't send to SmartReach — invalid email${selSrInvalid.length!==1?'s':''}.`+NL+NL+`${selSrInvalid.length===1?'This email is':'These emails are'} invalid / do not mail:`+NL+badList+NL+NL+`Fix the email on the lead (editing it clears the mark), then send again.`); return; }
                if(!window.confirm(`Send ${n} lead${n!==1?'s':''} to SmartReach${label?' → '+label:''}?`+NL+NL+`This adds ${n!==1?'them':'it'} to the SmartReach outreach campaign and starts emailing.`
                  +(selSrInvalid.length?NL+NL+`⛔ ${selSrInvalid.length} lead${selSrInvalid.length!==1?'s':''} with an invalid / do-not-mail email will NOT be sent:`+NL+badList:''))) return;
                smartReachSend.onSend(selEmailable, srCampaign, label);
                setSel([]); setSrCampaign('');
              }}
              title={selSrInvalid.length?`${selSrInvalid.length} selected lead(s) have an invalid / do-not-mail email — they can't be sent to SmartReach`:(selEmailable.length?`Send the ${selEmailable.length} selected lead(s) with an email to the chosen SmartReach campaign`:'Select leads that have an email first')}>
              ✉ Send {selEmailable.length} to SmartReach{selSrInvalid.length?` · ⛔ ${selSrInvalid.length} invalid`:''}
            </button>
          </>)}
          {onArchive&&(<>
            <div className="toolbar-sep"/>
            <button className="btn btn-outline btn-sm"
              onClick={()=>{ if(window.confirm(`Archive ${sel.length} selected lead(s)?\n\nThey move out of the active dashboard into the Archive to keep things fast. You can restore them anytime from History or the Archive view.`)){ onArchive(sel); setSel([]); } }}
              title="Move the selected leads to the Archive (recoverable)">🗄 Archive {sel.length}</button>
          </>)}
          {/* Bulk Delete removed — deletion is per-lead via the row Actions (🗑), to
              avoid accidental mass deletes from the selection bar. */}
          <button className="btn btn-ghost btn-sm" onClick={()=>{setSel([]);setBulkRep('');setBulkTags([]);setBulkCamps([]);setSrCampaign('');}}>✕ Clear</button>
        </div>
      )}

      <div className="print-header">{printTitle} — {filtered.length} leads — {new Date().toLocaleDateString()}</div>

      <div className="table-container" onMouseDown={containerMouseDown}>
        {filtered.length===0
          ? <div className="empty"><div className="empty-icon">📭</div><h3>No leads found</h3>
              <p>{activeFilters.length
                ? `No lead matches all ${activeFilters.length} filter${activeFilters.length!==1?'s':''} at once: ${activeFilters.map(k=>`${FILTER_LABELS[k]||k} = ${colFilter[k]}`).join(' + ')}${search?` (plus the search "${search}")`:''}.`
                : (search?`Nothing matches the search "${search}".`:'Try adjusting your filters')}</p>
              {(activeFilters.length>0||search) && <button className="btn btn-outline btn-sm" style={{marginTop:10}} onClick={clearAllFilters}>Clear all filters</button>}
            </div>
          : (
          <table>
            <thead>
              <tr>
                {feats.bulkAssign && <th style={{width:82}}><label title="Select all rows" style={{display:'inline-flex',alignItems:'center',gap:5,cursor:'pointer',whiteSpace:'nowrap'}}><input type="checkbox" checked={allSel} onChange={toggleAll}/><span style={{fontSize:9,letterSpacing:.3}}>Select all</span></label></th>}
                {cols.thumbnail && <th style={{width:50}}>Photo</th>}
                {cols.channelName && <ColHeader col="channelName" label="Channel" {...colHeaderProps}/>}
                {cols.url && <th>URL</th>}
                {cols.platform && <ColHeader col="platform" label="Platform" {...colHeaderProps}/>}
                {cols.niche && <ColHeader col="niche" label="Niche" {...colHeaderProps}/>}
                {cols.followers && <ColHeader col="followers" label="Followers" {...colHeaderProps}/>}
                {cols.emails && <ColHeader col="emails" label="Email" {...colHeaderProps}/>}
                {cols.tags && <ColHeader col="tags" label="Tags" {...colHeaderProps}/>}
                {showOrigin && <ColHeader col="origin" label="Origin" {...colHeaderProps}/>}
                {showCampaign && cols.campaign && <ColHeader col="campaign" label="Campaign" {...colHeaderProps}/>}
                {showAssigned && cols.assignedTo && <ColHeader col="assignedTo" label="Assigned To" {...colHeaderProps}/>}
                {showAssigned && cols.dateAssigned && <ColHeader col="dateAssigned" label="Date Assigned" {...colHeaderProps}/>}
                {showQA && <ColHeader col="qa" label="QA" {...colHeaderProps}/>}
                <th style={{width:80}} className="no-print">Actions</th>
              </tr>
            </thead>
            <tbody>
              {paginated.map((lead,idx)=>(
                <tr key={lead.id} className={`${getRowClass(lead)}${sel.includes(lead.id)?' row-selected':''}`} onContextMenu={e=>handleCtx(e,lead)} onClick={e=>rowClick(e,lead,idx)} onMouseDown={e=>rowMouseDown(e,idx)} onMouseEnter={()=>rowMouseEnter(idx)} style={{cursor:'pointer'}}>
                  {feats.bulkAssign && <td><input type="checkbox" checked={sel.includes(lead.id)} onChange={()=>toggleOne(lead.id)}/></td>}
                  {cols.thumbnail && (
                    <td>
                      <a href={lead.url} target="_blank" rel="noopener noreferrer">
                        <div className="thumb thumb-lg" title={`Visit ${lead.channelName}`}>
                          {lead.thumbnail
                            ? <img src={lead.thumbnail} alt={lead.channelName} loading="lazy" onError={e=>{e.target.style.display='none';e.target.parentNode.textContent=avatarLetter(lead.channelName);}}/>
                            : avatarLetter(lead.channelName)}
                        </div>
                      </a>
                    </td>
                  )}
                  {cols.channelName && (
                    <td>
                      <div className={`channel-name${onRowOpen?' channel-name-link':''}`} onClick={onRowOpen?()=>onRowOpen(lead):undefined}>
                        {lead.channelName}
                        {(()=>{
                          const recs=dupIndex[leadKey(lead)];
                          if(!recs) return null;
                          const others=recs.filter(r=>r.id!==lead.id);
                          if(!others.length) return null;
                          const mine=lead.assignedTo||'';
                          const otherReps=[...new Set(others.map(r=>r.rep||'Unassigned'))];
                          // Cross-rep = at least one other holder is a DIFFERENT person.
                          const crossRep=others.some(r=>(r.rep||'')!==mine);
                          const label=otherReps.join(', ');
                          return <span className={`dup-flag${crossRep?' dup-flag-cross':''}`} title={`Same channel also worked by: ${label}`}>⚠ dup</span>;
                        })()}
                        {emailDupSet && emailDupSet.has(String(lead.id)) && <span className="dup-flag"
                          style={{background:'var(--warn-light,#FFF4E5)',color:'var(--warn,#B25E00)',borderColor:'var(--warn,#FF8B00)'}}
                          title="Another of your leads in this campaign has the SAME email — SmartReach will merge them into one prospect. Fix the wrong email before sending.">✉ shared email</span>}
                        {(()=>{
                          // A teammate contacted this same channel and it's still
                          // inside its recycle window — emailing it now double-touches
                          // the creator. Live-computed, so it's right on every tab.
                          const w=contactWarnFor(lead, dupIndex[leadKey(lead)]);
                          if(!w) return null;
                          return <span className="recent-contact-flag"
                            title={`${w.rep||'A teammate'} contacted this channel ${w.days} day${w.days!==1?'s':''} ago — not due for recycling for another ${w.left} day${w.left!==1?'s':''}. Contacting it now would double-touch the creator.`}>
                            ⏳ contacted {w.days}d ago{w.rep?` · ${w.rep}`:''} · recycle in {w.left}d
                          </span>;
                        })()}
                      </div>
                      {isInClose(lead) && <div className="in-close-badge" title="This channel already exists in your Close CRM">☁ In Close</div>}
                      {isRejectedCloseStatus(lead.closeStatus) && <div style={{display:'inline-flex',alignItems:'center',gap:4,marginTop:4,fontSize:10,fontWeight:700,padding:'2px 8px',borderRadius:20,background:'#FFEBE6',color:'#DE350B',whiteSpace:'nowrap'}}
                        title={`Close status: "${lead.closeStatus}" — rejected in Close. Still fair game to offer to another campaign.`}>☁ {lead.closeStatus}</div>}
                      {lead.urlBroken && (recheckId===lead.id
                        ? <div className="url-broken-badge" style={{opacity:.65}}>⏳ checking…</div>
                        : <span className="url-broken-badge" role="button" tabIndex={0} style={{cursor:'pointer'}}
                            onClick={e=>{e.stopPropagation();recheckUrl(lead);}}
                            onKeyDown={e=>{if(e.key==='Enter'){e.stopPropagation();recheckUrl(lead);}}}
                            title="URL returned 404 when last checked. Replaced the link? Click to re-check — it clears if the URL resolves now.">⚠ bad link</span>)}
                      {lead.channels && lead.channels.length>1 && <div className="channel-sub">{lead.channels.length} channels</div>}
                    </td>
                  )}
                  {cols.url && (
                    <td style={{maxWidth:160}}>
                      {lead.url
                        ? <a href={lead.url} target="_blank" rel="noopener noreferrer" style={{fontSize:11,color:'var(--accent)',textDecoration:'none',display:'block',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}} title={lead.url}>
                            {lead.url.replace(/https?:\/\/(www\.)?/,'')}
                          </a>
                        : <span style={{color:'var(--text-light)'}}>—</span>}
                    </td>
                  )}
                  {cols.platform && <td><span className="platform-badge">{PLATFORM_ICON[lead.platform]} {lead.platform}</span></td>}
                  {cols.niche && <td style={{color:'var(--text-dim)',fontSize:11}}>{lead.niche}</td>}
                  {cols.followers && <td><span className="followers-val">{lead.followers}</span></td>}
                  {cols.emails && (
                    <td className="email-cell">
                      <InlineEmail emails={lead.emails||[]} status={emailBadgeStatusOf(lead)} onSave={arr=>patchLead(lead.id,{emails:arr})}/>
                    </td>
                  )}
                  {cols.tags && (
                    <td>
                      <InlinePicker type="tag" selected={lead.tags} options={statusOptions(config)} campColorMap={campColorMap}
                        onChange={tags=>patchLead(lead.id,{tags})} single/>
                    </td>
                  )}
                  {showOrigin && (
                    <td>
                      {/* Click to override Fresh ↔ Imported (sets the explicit
                          flag). Auto-derives from the Close DB check otherwise. */}
                      <button type="button" className={`origin-badge origin-toggle ${leadOrigin(lead)==='Fresh'?'fresh':'imported'}`}
                        title={`${leadOrigin(lead)} — click to mark as ${leadOrigin(lead)==='Fresh'?'Imported (already in Close)':'Fresh (not in Close)'}`}
                        onClick={()=>patchLead(lead.id,{imported: leadOrigin(lead)==='Fresh'})}>
                        {leadOrigin(lead)==='Fresh' ? '● Fresh' : '↻ Imported'}
                      </button>
                    </td>
                  )}
                  {showCampaign && cols.campaign && (
                    <td>
                      <InlinePicker type="campaign" selected={lead.campaigns} options={[...new Set([...(config.campaigns||[]).map(c=>c.id), ...(lead.campaigns||[])])]} campColorMap={campColorMap}
                        onChange={campaigns=>patchLead(lead.id,{campaigns})}/>
                    </td>
                  )}
                  {showAssigned && cols.assignedTo && (
                    <td>
                      {lead.assignedTo
                        ? <div style={{display:'flex',alignItems:'center',gap:6}}><div style={{width:22,height:22,borderRadius:'50%',background:'var(--accent-light)',color:'var(--accent)',display:'flex',alignItems:'center',justifyContent:'center',fontSize:10,fontWeight:700}}>{lead.assignedTo[0]}</div><span style={{fontWeight:600}}>{lead.assignedTo}</span></div>
                        : <span style={{color:'var(--text-light)',fontSize:11}}>Unassigned</span>}
                    </td>
                  )}
                  {showAssigned && cols.dateAssigned && (
                    <td style={{fontSize:11,color:'var(--text-dim)'}}>{lead.dateAssigned||'—'}</td>
                  )}
                  {showQA && (
                    <td className="no-print">
                      {leadNeedsQA(lead,config) ? (()=>{
                        const done=leadQA(lead)==='Done QA';
                        // Awaiting is stored as null to match normalizeLead: writing
                        // the string would leave stored and normalized values
                        // differing, which is a no-op write on every single load.
                        return (
                          <button type="button" className={`qa-badge qa-toggle${done?' done':''}`}
                            title={(done && lead.qaBy ? `Marked Done QA by ${lead.qaBy}${lead.qaAt?' on '+String(lead.qaAt).slice(0,10):''}. ` : '')
                              + `Click to mark as ${done?'Awaiting':'Done QA'}. Admin-only review marker — reps never see it and it changes nothing about the lead.`}
                            onClick={()=>patchLead(lead.id, done
                              ? {qaStatus:null, qaBy:null, qaAt:null}
                              : {qaStatus:'Done QA', qaBy:adminCtx.name||'', qaAt:new Date().toISOString()})}>
                            {done?'✓ Done QA':'◔ Awaiting'}
                          </button>
                        );
                      })() : <span style={{color:'var(--text-light)',fontSize:11}}>—</span>}
                    </td>
                  )}
                  <td className="no-print">
                    <div data-tour="row-actions" style={{display:'flex',gap:5}}>
                      <button className="btn-icon" onClick={()=>onRowOpen?onRowOpen(lead):setEditLead(lead)} title={onRowOpen?'View profile':'Edit lead'}>{onRowOpen?'👁':'✏'}</button>
                      {onEdit && <button className="btn-icon note-ind-btn" onClick={()=>setNoteLead(lead)} style={lead.note?{color:'var(--accent)',borderColor:'var(--accent-light)',background:'var(--accent-light)'}:{}} title={lead.note?('Note: '+String(lead.note).slice(0,100)+(String(lead.note).length>100?'…':'')):'Add a note'}>📝{lead.note && <span className="note-dot"/>}</button>}
                      <button className="btn-icon" onClick={()=>setHistLead(lead)} title={humanScraper(lead)?`History — scraped by ${humanScraper(lead)}`:'History — who scraped & qualified this lead'}>🕘</button>
                      {onDelete && <button className="btn-icon" style={{color:'var(--danger)',borderColor:'rgba(222,53,11,.25)'}} onClick={()=>{if(window.confirm(`Delete "${lead.channelName}"?`))onDelete(lead.id);}} title="Delete lead">🗑</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {totalPages>1&&(
        <div className="pagination no-print">
          <button className="page-btn" onClick={()=>setPage(1)} disabled={page===1}>«</button>
          <button className="page-btn" onClick={()=>setPage(p=>Math.max(1,p-1))} disabled={page===1}>‹</button>
          {Array.from({length:totalPages},(_,i)=>i+1).filter(p=>p===1||p===totalPages||Math.abs(p-page)<=2).reduce((acc,p,i,arr)=>{
            if(i>0&&p-arr[i-1]>1)acc.push(<span key={'e'+p} style={{padding:'0 4px',color:'var(--text-dim)'}}>…</span>);
            acc.push(<button key={p} className={`page-btn${page===p?' active':''}`} onClick={()=>setPage(p)}>{p}</button>);
            return acc;
          },[])}
          <button className="page-btn" onClick={()=>setPage(p=>Math.min(totalPages,p+1))} disabled={page===totalPages}>›</button>
          <button className="page-btn" onClick={()=>setPage(totalPages)} disabled={page===totalPages}>»</button>
          <span style={{fontSize:12,color:'var(--text-dim)',marginLeft:8}}>Page {page} of {totalPages} · {filtered.length} leads</span>
        </div>
      )}
      {editLead&&<LeadModal lead={editLead} config={config} onClose={()=>setEditLead(null)} onSave={l=>{if(onEdit)onEdit(l);setEditLead(null);}} onDelete={id=>{if(onDelete)onDelete(id);setEditLead(null);}}/>}
      {noteLead&&<NoteModal lead={noteLead} onClose={()=>setNoteLead(null)} onSave={l=>{if(onEdit)onEdit(l);setNoteLead(null);}}/>}
      {histLead&&<LeadHistoryModal lead={leads.find(l=>l.id===histLead.id)||histLead} onClose={()=>setHistLead(null)}/>}
      {ctxMenu&&<ContextMenu x={ctxMenu.x} y={ctxMenu.y} lead={ctxMenu.lead} sel={sel} allLeads={leads} config={config} campColorMap={campColorMap} onEdit={l=>{if(onEdit)onEdit(l);}} onDelete={id=>{if(onDelete)onDelete(id);setCtxMenu(null);}} onOpenEdit={l=>setEditLead(l)} onClose={()=>setCtxMenu(null)}/>}
    </div>
  );
}

// ─── HOME VIEW ────────────────────────────────────────────
const PERIODS=[{id:'daily',label:'Daily',days:1},{id:'weekly',label:'Weekly',days:7},{id:'monthly',label:'Monthly',days:30},{id:'yearly',label:'Yearly',days:365}];

// ─── LEAVES VIEW ──────────────────────────────────────────
// Everyone files leave requests; admins approve/reject. Stored in Supabase and
// (optionally) mirrored to a Google Sheet via config.leavesWebhook.
function LeavesView({leaves,currentUser,isAdmin,onFile,onDecide,onDelete}) {
  const LEAVE_TYPES=['Vacation','Sick','Personal','Emergency','Unpaid','Other'];
  const today=new Date().toISOString().split('T')[0];
  const [type,setType]=useState('Vacation');
  const [start,setStart]=useState('');
  const [end,setEnd]=useState('');
  const [reason,setReason]=useState('');
  const dayCount=(()=>{ if(!start||!end) return 0; const d=Math.round((new Date(end)-new Date(start))/86400000)+1; return d>0?d:0; })();
  function submit(e){ e.preventDefault(); if(!start||!end||end<start) return; onFile({type,start,end,days:dayCount,reason:reason.trim()}); setType('Vacation');setStart('');setEnd('');setReason(''); }
  const visible=isAdmin?leaves:leaves.filter(l=>l.name===currentUser.name);
  const pending=visible.filter(l=>l.status==='Pending').length;
  const sorted=[...visible].sort((a,b)=>((a.status==='Pending'?0:1)-(b.status==='Pending'?0:1))||(b.id-a.id));
  const badge=s=> s==='Approved'?{background:'#E3FCF2',color:'#00875A'}:s==='Rejected'?{background:'#FFEBE6',color:'#DE350B'}:{background:'#FFF4E5',color:'#FF8B00'};
  return (
    <div className="home-content">
      <div className="card">
        <div className="card-header"><div className="card-title">🌴 File a Leave Request</div></div>
        <div className="card-body">
          <form onSubmit={submit} style={{display:'flex',flexWrap:'wrap',gap:14,alignItems:'flex-end'}}>
            <div style={{display:'flex',flexDirection:'column',gap:4}}><label className="form-label">Type</label>
              <select value={type} onChange={e=>setType(e.target.value)} style={{padding:'7px 10px',minWidth:130}}>{LEAVE_TYPES.map(t=><option key={t}>{t}</option>)}</select></div>
            <div style={{display:'flex',flexDirection:'column',gap:4}}><label className="form-label">From</label>
              <input type="date" value={start} min={today} onChange={e=>setStart(e.target.value)}/></div>
            <div style={{display:'flex',flexDirection:'column',gap:4}}><label className="form-label">To</label>
              <input type="date" value={end} min={start||today} onChange={e=>setEnd(e.target.value)}/></div>
            <div style={{display:'flex',flexDirection:'column',gap:4,flex:1,minWidth:220}}><label className="form-label">Reason</label>
              <input value={reason} onChange={e=>setReason(e.target.value)} placeholder="Optional note for the approver"/></div>
            <div style={{fontSize:12,color:'var(--text-dim)',alignSelf:'center',minWidth:60}}>{dayCount>0?`${dayCount} day${dayCount>1?'s':''}`:''}</div>
            <button type="submit" className="btn btn-primary" disabled={!start||!end||end<start}>Submit Request</button>
          </form>
        </div>
      </div>
      <div className="card">
        <div className="card-header"><div className="card-title">{isAdmin?'All Leave Requests':'My Leave Requests'}{pending?` · ${pending} pending`:''}</div></div>
        <div className="card-body" style={{padding:0,overflowX:'auto'}}>
          <table className="kpi-table">
            <thead><tr>{isAdmin&&<th>Name</th>}<th>Type</th><th>From</th><th>To</th><th>Days</th><th>Reason</th><th>Status</th><th>Action</th><th>Decided by</th></tr></thead>
            <tbody>
              {sorted.length===0 && <tr><td colSpan={isAdmin?9:8} style={{padding:16,color:'var(--text-dim)'}}>No leave requests yet.</td></tr>}
              {sorted.map(l=>{ const canDelete=isAdmin||l.name===currentUser.name; return (
                <tr key={l.id}>
                  {isAdmin&&<td style={{fontWeight:600}}>{l.name}</td>}
                  <td>{l.type}</td><td>{l.start_date||'—'}</td><td>{l.end_date||'—'}</td><td>{l.days||'—'}</td>
                  <td style={{maxWidth:240,whiteSpace:'normal'}}>{l.reason||'—'}</td>
                  <td><span style={{...badge(l.status),fontWeight:700,fontSize:11,padding:'2px 9px',borderRadius:8}}>{l.status}</span></td>
                  <td><div style={{display:'flex',gap:6}}>
                    {isAdmin&&l.status==='Pending'&&<>
                      <button className="btn btn-sm" style={{background:'#00875A',color:'#fff'}} onClick={()=>onDecide(l.id,'Approved')}>Approve</button>
                      <button className="btn btn-sm" style={{background:'#DE350B',color:'#fff'}} onClick={()=>onDecide(l.id,'Rejected')}>Reject</button>
                    </>}
                    {canDelete&&<button className="btn btn-sm btn-ghost" title="Delete this request" style={{color:'#DE350B'}} onClick={()=>onDelete(l)}>🗑</button>}
                    {!canDelete&&!(isAdmin&&l.status==='Pending')&&<span style={{color:'var(--text-dim)',fontSize:12}}>—</span>}
                  </div></td>
                  <td style={{fontSize:12,color:'var(--text-dim)'}}>{l.decided_by||'—'}{l.decided_by&&l.decided_at?` · ${String(l.decided_at).slice(0,10)}`:''}</td>
                </tr>
              );})}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ─── ATTENDANCE VIEW (admin-only) ─────────────────────────
// Automatic login sessions: login time, duration on the dashboard, logout time.
// Recorded automatically on sign-in/out; only admins see this log.
function AttendanceView({sessions,config}) {
  const [rep,setRep]=useState('');
  // Attendance is a DAILY record: default to today so the view answers "who is
  // on today", not "every session ever". '' = All dates (the full history).
  const todayStr=ymdLocal(new Date());
  const [day,setDay]=useState(todayStr);
  const reps=config.salesReps||[];
  const sessionDay=s=>{ const t=s.login_at; if(!t) return ''; const d=new Date(t); return isNaN(d)?'':ymdLocal(d); };
  const rows=sessions.filter(s=>(!rep||s.name===rep) && (!day||sessionDay(s)===day));
  const names=[...new Set([...reps,...sessions.map(s=>s.name)])];
  const atToday=!day||day>=todayStr;
  const shiftDay=n=>setDay(d=>{ const base=d||todayStr; const t=new Date(base+'T00:00:00'); t.setDate(t.getDate()+n);
    const next=ymdLocal(t); return next>todayStr?todayStr:next; });
  const dayLabel=day? new Date(day+'T00:00:00').toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'}) : 'All dates';
  const relWord=!day?'full history':(day===todayStr?'Today':(()=>{ const n=Math.round((new Date(todayStr+'T00:00:00')-new Date(day+'T00:00:00'))/86400000); return n===1?'Yesterday':n+' days ago'; })());
  const fmt=ts=>{ if(!ts) return '—'; try{ return new Date(ts).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}); }catch(e){ return ts; } };
  const isActive=s=> !s.logout_at && (Date.now()-new Date(s.last_seen).getTime())<5*60*1000;
  const dur=s=>{ const end=s.logout_at||s.last_seen; if(!s.login_at||!end) return '—'; return fmtDuration((new Date(end)-new Date(s.login_at))/1000); };
  const stat=s=> isActive(s)?{t:'Active',bg:'#E3FCF2',c:'#00875A'}:(s.logout_at?{t:'Logged out',bg:'#F0F2F5',c:'#68737D'}:{t:'Ended',bg:'#FFF4E5',c:'#FF8B00'});
  return (
    <div className="home-content">
      <div className="card">
        <div className="card-header" style={{display:'flex',gap:10,alignItems:'center',flexWrap:'wrap'}}>
          <div className="card-title">⏱ Login Sessions <span style={{fontWeight:400,color:'var(--text-dim)',fontSize:12}}>· {rows.length} session{rows.length!==1?'s':''} · {relWord}</span></div>
          {/* Day picker — prev / calendar / next / Today, plus All dates for the
              full record. Next + Today grey out once you're on today. */}
          <div style={{marginLeft:'auto',display:'flex',alignItems:'center',gap:6,flexWrap:'wrap'}}>
            <button onClick={()=>shiftDay(-1)} title="Previous day"
              style={{border:'1px solid var(--border)',background:'var(--bg)',cursor:'pointer',width:30,height:30,borderRadius:8,fontSize:15,color:'var(--text-dim)',lineHeight:1}}>‹</button>
            <label style={{position:'relative',display:'inline-flex',alignItems:'center',gap:8,cursor:'pointer',padding:'5px 10px',border:`1px solid ${day?'var(--accent)':'var(--border)'}`,borderRadius:8,background:'var(--bg)'}}
              title="Pick a date to see that day's sessions">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{flex:'none',color:'var(--text-dim)'}}>
                <rect x="3" y="4.5" width="18" height="17" rx="2.5"></rect><path d="M3 9.5h18M8 2.5v4M16 2.5v4"></path>
              </svg>
              <span style={{fontSize:13,fontWeight:600,whiteSpace:'nowrap'}}>{dayLabel}</span>
              <input type="date" value={day} max={todayStr}
                onChange={e=>{ if(e.target.value) setDay(e.target.value>todayStr?todayStr:e.target.value); }}
                style={{position:'absolute',inset:0,width:'100%',height:'100%',opacity:0,cursor:'pointer'}}/>
            </label>
            <button onClick={()=>shiftDay(1)} disabled={atToday} title="Next day"
              style={{border:'1px solid var(--border)',background:'var(--bg)',cursor:atToday?'default':'pointer',width:30,height:30,borderRadius:8,fontSize:15,color:'var(--text-dim)',lineHeight:1,opacity:atToday?.35:1,pointerEvents:atToday?'none':'auto'}}>›</button>
            <button onClick={()=>setDay(todayStr)} disabled={day===todayStr} title="Jump to today"
              style={{border:'1px solid var(--border)',background:'var(--bg)',cursor:day===todayStr?'default':'pointer',padding:'0 11px',height:30,borderRadius:8,fontSize:12.5,fontWeight:600,color:'var(--text-dim)',opacity:day===todayStr?.35:1,pointerEvents:day===todayStr?'none':'auto'}}>Today</button>
            <button onClick={()=>setDay(day?'':todayStr)} title={day?'Show every recorded session':'Back to a single day'}
              style={{border:`1px solid ${day?'var(--border)':'var(--accent)'}`,background:day?'var(--bg)':'var(--accent)',cursor:'pointer',padding:'0 11px',height:30,borderRadius:8,fontSize:12.5,fontWeight:600,color:day?'var(--text-dim)':'#fff'}}>All dates</button>
            <select value={rep} onChange={e=>setRep(e.target.value)} style={{padding:'6px 10px',border:`1px solid ${rep?'var(--accent)':'var(--border)'}`,borderRadius:8,fontSize:13,background:'var(--bg)',color:'var(--text)'}}>
              <option value="">All people</option>
              {names.map(r=><option key={r} value={r}>{r}</option>)}
            </select>
          </div>
        </div>
        <div className="card-body" style={{padding:0,overflowX:'auto'}}>
          <table className="kpi-table">
            <thead><tr><th>Name</th><th>Login</th><th>Logout</th><th>Duration</th><th>Status</th></tr></thead>
            <tbody>
              {rows.length===0 && <tr><td colSpan={5} style={{padding:16,color:'var(--text-dim)'}}>
                {day ? <>No sessions on <b>{dayLabel}</b>{rep?` for ${rep}`:''} — use ‹ or the calendar to check another day, or “All dates” for the full record.</>
                     : (rep?`No login sessions recorded for ${rep}.`:'No login sessions recorded yet.')}
              </td></tr>}
              {rows.map(s=>{ const st=stat(s); return (
                <tr key={s.id}>
                  <td style={{fontWeight:600}}>{s.name}</td>
                  <td>{fmt(s.login_at)}</td>
                  <td>{s.logout_at?fmt(s.logout_at):(isActive(s)?'—':fmt(s.last_seen))}</td>
                  <td>{dur(s)}</td>
                  <td><span style={{background:st.bg,color:st.c,fontWeight:700,fontSize:11,padding:'2px 9px',borderRadius:8}}>{st.t}</span></td>
                </tr>
              );})}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ─── CLOSE DATABASE SEARCH ────────────────────────────────
// Live free-text search of the real Close org (~628k leads) to check whether a
// lead already exists. Replaces the old (now-empty) "loaded from Close" view.
// Compact date + "Nd ago" for Close conversation timestamps.
function fmtCloseDate(iso){
  if(!iso) return '';
  const d=new Date(iso); if(isNaN(d)) return '';
  const days=Math.round((Date.now()-d.getTime())/864e5);
  const ds=d.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'2-digit'});
  return ds+(days>=0?` · ${days===0?'today':days===1?'1d ago':days+'d ago'}`:'');
}
// Statuses that mean "don't re-pitch" — highlighted red in the Close search.
function isNegCloseStatus(s){
  return /not\s*interested|unqualified|not\s*qualif|do\s*not\s*contact|lost|bad\s*fit|dead|reject|declin/i.test(String(s||''));
}
// A Close status that means the lead was REJECTED there (e.g. "Rejected", "Rejected
// MSN", "Not Interested"). Surfaced as a badge so reps can still offer it to another
// campaign instead of re-pitching a dead one. Close status is backfilled onto the
// lead (l.closeStatus) in the Contacted/Recycle views.
function isRejectedCloseStatus(s){
  return /reject|not\s*interested|declin|unqualif|not\s*qualif|lost|bad\s*fit|dead|do\s*not\s*contact/i.test(String(s||''));
}
// Statuses that mean the deal is WON in Close — a signed/onboarding partner. These
// leads must NOT be recycled; they belong in Already Partner. Conservative on
// purpose (only unambiguous won states) so a live lead is never wrongly parked.
function isWonCloseStatus(s){
  return /distribut\w*\s*partner|active\s*partner|closed[\s-]*won|\bwon\b|\bcustomer\b|\bsigned\b|onboard/i.test(String(s||''));
}
// Compact Close-DB search for the rep-dashboard header — type a name/email/URL and
// get a dropdown of matching Close leads (status, owner, last-contacted, open link).
// Reuses the same closeSearchWebhook as the full Search Close DB tab.
function MiniCloseSearch({config}){
  const wh=(config.closeSearchWebhook||'').trim();
  const [q,setQ]=useState('');
  const [open,setOpen]=useState(false);
  const [loading,setLoading]=useState(false);
  const [res,setRes]=useState(null);   // {leads,total,err} or null
  const seq=useRef(0);
  const boxRef=useRef(null);
  useEffect(()=>{ const h=e=>{ if(boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); }; document.addEventListener('mousedown',h); return ()=>document.removeEventListener('mousedown',h); },[]);
  function run(e){ e&&e.preventDefault(); const term=q.trim(); if(!term||!wh) return;
    const my=++seq.current; setLoading(true); setOpen(true); setRes(null);
    fetch(wh,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({q:term})})
      .then(r=>r.json()).then(d=>{ if(my!==seq.current) return; setRes({leads:(d&&d.leads)||[], total:(d&&d.total)||0, err:(d&&d.ok===false)?(d.error||'failed'):null}); })
      .catch(()=>{ if(my===seq.current) setRes({leads:[],total:0,err:'search failed'}); })
      .finally(()=>{ if(my===seq.current) setLoading(false); });
  }
  return (
    <div ref={boxRef} style={{position:'relative'}}>
      <form onSubmit={run} style={{display:'flex',alignItems:'center',gap:6,background:'var(--card)',border:'1px solid var(--border)',borderRadius:9,padding:'0 10px',height:34}}>
        <span style={{color:'var(--text-dim)',fontSize:13}}>☁</span>
        <input value={q} onChange={e=>setQ(e.target.value)} onFocus={()=>{ if(res) setOpen(true); }}
          placeholder="Search Close DB…" title="Search your Close database by name, email or URL"
          style={{background:'transparent',border:'none',color:'var(--text)',fontSize:13,fontFamily:'inherit',outline:'none',width:158}}/>
        <button type="submit" disabled={!q.trim()||loading} aria-label="Search Close"
          style={{background:'none',border:'none',color:q.trim()?'var(--text-dim)':'var(--text-light)',cursor:q.trim()?'pointer':'default',fontSize:13,padding:0,lineHeight:1}}>{loading?'…':'🔍'}</button>
      </form>
      {open && (res||loading) && (
        <div style={{position:'absolute',top:'calc(100% + 6px)',right:0,width:340,maxHeight:360,overflowY:'auto',background:'var(--card)',border:'1px solid var(--border)',borderRadius:12,boxShadow:'0 16px 40px -12px rgba(0,0,0,.25)',padding:8,zIndex:60}}>
          {loading && <div style={{padding:12,color:'var(--text-dim)',fontSize:12.5}}>Searching Close…</div>}
          {!loading && res && res.err && <div style={{padding:12,color:'#ef4444',fontSize:12.5}}>Search failed: {res.err}</div>}
          {!loading && res && !res.err && res.leads.length===0 && <div style={{padding:12,color:'var(--text-dim)',fontSize:12.5}}>No Close leads match “{q}”. <span style={{color:'var(--text-light)'}}>Likely a fresh lead.</span></div>}
          {!loading && res && !res.err && res.leads.length>0 && <>
            <div style={{fontSize:11,color:'var(--text-dim)',padding:'2px 6px 6px'}}>{res.total} match{res.total!==1?'es':''}{res.total>res.leads.length?` · showing ${res.leads.length}`:''}</div>
            {res.leads.slice(0,8).map(l=>{ const neg=isNegCloseStatus(l.status); return (
              <div key={l.id} style={{padding:'7px 8px',borderRadius:8,display:'flex',flexDirection:'column',gap:3}}>
                <div style={{display:'flex',alignItems:'center',gap:6,justifyContent:'space-between'}}>
                  <span style={{fontSize:12.5,fontWeight:600,color:'var(--text)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{l.channelName||l.name||'—'}</span>
                  {l.closeUrl && <a href={l.closeUrl} target="_blank" rel="noreferrer" style={{fontSize:11,color:'var(--accent)',flexShrink:0,textDecoration:'none'}}>Open ↗</a>}
                </div>
                <div style={{display:'flex',alignItems:'center',gap:8,fontSize:11,color:'var(--text-dim)',flexWrap:'wrap'}}>
                  {l.status && <span style={{padding:'1px 7px',borderRadius:999,fontWeight:600,background:neg?'rgba(239,68,68,.15)':'rgba(99,102,241,.15)',color:neg?'#ef4444':'var(--accent)'}}>{neg?'⚠ ':''}{l.status}</span>}
                  {l.assignedTo && <span>{l.assignedTo}</span>}
                  {l.lastContacted && <span>· {fmtCloseDate(l.lastContacted)}</span>}
                </div>
              </div>
            );})}
          </>}
        </div>
      )}
    </div>
  );
}

function CloseSearchView({config}) {
  const [q,setQ]=useState('');
  const [leads,setLeads]=useState([]);
  const [loading,setLoading]=useState(false);
  const [searched,setSearched]=useState(false);
  const [total,setTotal]=useState(0);
  const wh=(config.closeSearchWebhook||'').trim();
  // "See more" — expand one row to show the lead's recent Close conversation.
  const convWh=((config.supabaseUrl||'').trim())+'/functions/v1/close-conversation';
  const [openId,setOpenId]=useState(null);   // accordion: at most one open
  const [convos,setConvos]=useState({});      // leadId -> {loading, items, error}
  function toggleConvo(id){
    if(openId===id){ setOpenId(null); return; }
    setOpenId(id);
    if(!convos[id]){
      setConvos(c=>({...c,[id]:{loading:true}}));
      fetch(convWh,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({leadId:id})})
        .then(r=>r.json())
        .then(d=>setConvos(c=>({...c,[id]:{loading:false,items:(d&&d.items)||[],error:(d&&d.ok===false)?(d.error||'failed'):null}})))
        .catch(e=>setConvos(c=>({...c,[id]:{loading:false,items:[],error:String(e)}})));
    }
  }
  // Each search gets a sequence number; only the LATEST one's response is applied.
  // This makes rapid/back-to-back searches (and a cleared box mid-flight) safe —
  // an older, slower response can never clobber a newer search's results. Each
  // user's browser runs its own instance, so concurrent users never interfere.
  const seqRef=useRef(0);
  function clearResults(){ seqRef.current++; setLeads([]); setTotal(0); setSearched(false); setLoading(false); }
  function run(e){ e&&e.preventDefault(); const term=q.trim(); if(!term||!wh) return;
    const myseq=++seqRef.current; setLoading(true); setSearched(true);
    fetch(wh,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({q:term})})
      .then(r=>r.json()).then(d=>{ if(myseq!==seqRef.current) return; if(d&&d.ok===false) throw new Error(d.error||'failed'); setLeads((d&&d.leads)||[]); setTotal((d&&d.total)||0); })
      .catch(()=>{ if(myseq===seqRef.current){ setLeads([]); setTotal(0); } })
      .finally(()=>{ if(myseq===seqRef.current) setLoading(false); });
  }
  const th={textAlign:'left',padding:'8px 10px',borderBottom:'2px solid var(--border)',fontWeight:600,fontSize:12};
  const td={padding:'7px 10px',borderBottom:'1px solid var(--border)',verticalAlign:'top'};
  return (
    <div className="home-content">
      <div className="card">
        <div className="card-header"><div className="card-title">☁ Search Close Database <span style={{fontWeight:400,color:'var(--text-dim)',fontSize:12}}>· check if a lead already exists</span></div></div>
        <div className="card-body">
          <form onSubmit={run} style={{display:'flex',gap:8}}>
            <input value={q} onChange={e=>{ const v=e.target.value; setQ(v); if(!v.trim()) clearResults(); }} placeholder="Search by channel name, email, or URL…" style={{flex:1,padding:'9px 12px'}} autoFocus/>
            <button type="submit" className="btn btn-primary" disabled={loading||!q.trim()}>{loading?'Searching…':'🔍 Search'}</button>
          </form>
          <div style={{marginTop:6,fontSize:12,color:'var(--text-dim)'}}>Searches your full Close database (~628k leads) — by lead name, contact email & channel fields.</div>
        </div>
      </div>
      {searched && <div className="card">
        <div className="card-header"><div className="card-title">{loading?'Searching…':`${total} match${total!==1?'es':''}${total>leads.length?` · showing ${leads.length}`:''}`}</div></div>
        <div className="card-body" style={{padding:0,overflowX:'auto'}}>
          {!loading && leads.length===0 && <div style={{padding:'28px 24px',textAlign:'center',color:'var(--text-dim)',fontSize:13,lineHeight:1.6}}>No leads in Close match “{q}”.<br/><span style={{fontSize:12}}>That likely means it's a <b>fresh lead</b> — not in your Close database yet.</span></div>}
          {leads.length>0 && <table style={{width:'100%',borderCollapse:'collapse',fontSize:13}}>
            <thead><tr><th style={th}>Lead / Channel</th><th style={th}>Followers</th><th style={th}>Niche</th><th style={th}>Status</th><th style={th}>Last Contacted</th><th style={th}>Handled By</th><th style={th}>Assigned</th><th style={th}></th></tr></thead>
            <tbody>{leads.map(l=>{
              const neg=isNegCloseStatus(l.status);
              const open=openId===l.id;
              const conv=convos[l.id];
              return (<React.Fragment key={l.id}>
              <tr style={open?{background:'var(--accent-light)'}:{}}>
                <td style={td}>{l.channelName||l.name}{l.url?<a href={l.url} target="_blank" rel="noreferrer" title={l.url} style={{marginLeft:6,fontSize:11,textDecoration:'none'}}>↗</a>:null}</td>
                <td style={td}>{l.followers||'—'}</td><td style={td}>{l.niche||'—'}</td>
                <td style={td}>{l.status?<span style={{padding:'2px 8px',borderRadius:999,fontSize:11,fontWeight:600,whiteSpace:'nowrap',background:neg?'#FFEBE6':'var(--accent-light)',color:neg?'#DE350B':'var(--accent)'}}>{neg?'⚠ ':''}{l.status}</span>:'—'}</td>
                <td style={td}>{l.lastContacted?<div><div style={{whiteSpace:'nowrap'}}>{fmtCloseDate(l.lastContacted)}{l.lastContactType?<span style={{color:'var(--text-dim)'}}> · {l.lastContactType}</span>:''}</div>{l.leadReplied?<div style={{fontSize:11,color:'var(--success)',whiteSpace:'nowrap'}}>↩ lead replied {fmtCloseDate(l.leadReplied)}</div>:null}</div>:<span style={{color:'var(--text-light)'}}>never</span>}</td>
                <td style={td}>{l.handledBy||'—'}</td>
                <td style={td}>{l.assignedTo||'—'}</td>
                <td style={{...td,whiteSpace:'nowrap'}}>
                  <button className="btn btn-ghost btn-sm" style={{fontSize:11}} onClick={()=>toggleConvo(l.id)} title="Show this lead's recent Close conversation">{open?'Hide ▲':'See more ▾'}</button>
                  {l.closeUrl?<a href={l.closeUrl} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm" style={{fontSize:11,marginLeft:4}}>Open ↗</a>:null}
                </td>
              </tr>
              {open && <tr><td colSpan={8} style={{padding:0,background:'var(--bg)',borderBottom:'1px solid var(--border)'}}>
                <div style={{padding:'10px 16px'}}>
                  <div style={{fontSize:11,fontWeight:700,color:'var(--text-dim)',textTransform:'uppercase',letterSpacing:'.03em',marginBottom:6}}>Recent conversation (Close)</div>
                  {conv&&conv.loading&&<div style={{fontSize:12,color:'var(--text-dim)'}}>Loading last conversation…</div>}
                  {conv&&conv.error&&<div style={{fontSize:12,color:'var(--danger)'}}>Couldn't load conversation: {conv.error}</div>}
                  {conv&&!conv.loading&&!conv.error&&(conv.items||[]).length===0&&<div style={{fontSize:12,color:'var(--text-dim)'}}>No emails, calls or notes recorded in Close for this lead.</div>}
                  {conv&&(conv.items||[]).map((it,idx)=>{
                    const incoming=it.direction==='incoming';
                    const col=incoming?'var(--success)':(it.type==='Note'?'var(--warn)':'var(--accent)');
                    const dirLabel=incoming?'← reply':it.direction==='outgoing'?'→ sent':(it.direction||'');
                    return (<div key={idx} style={{borderLeft:`3px solid ${col}`,padding:'6px 10px',margin:'6px 0',background:'var(--card)',borderRadius:6}}>
                      <div style={{fontSize:11,color:'var(--text-dim)',display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
                        <span style={{fontWeight:700,color:col}}>{it.type}{dirLabel?` · ${dirLabel}`:''}</span>
                        <span>{fmtCloseDate(it.date)}</span>{it.by?<span>· {it.by}</span>:null}
                      </div>
                      {it.subject&&<div style={{fontWeight:600,fontSize:12.5,marginTop:2}}>{it.subject}</div>}
                      {it.snippet&&<div style={{fontSize:12,color:'var(--text)',marginTop:2,whiteSpace:'pre-wrap',maxHeight:130,overflow:'auto',lineHeight:1.5}}>{it.snippet}</div>}
                    </div>);
                  })}
                </div>
              </td></tr>}
              </React.Fragment>);
            })}</tbody>
          </table>}
        </div>
      </div>}
    </div>
  );
}

// ─── KNOWLEDGE BASE ───────────────────────────────────────
// The Sales Operations Manual (KB_ARTICLES) as a navigable, searchable site,
// plus an admin-managed Quick Links list (kb_links in Supabase).
// Admin: edit or add a knowledge-base article.
function ArticleEditModal({article,allArticles,onSave,onClose}){
  const isNew = !article || !article.id;
  const [title,setTitle]=useState(article?article.title:'');
  const [chapter,setChapter]=useState(article?article.chapter:'');
  const [body,setBody]=useState(article?article.body:'');
  const chapters=[...new Set((allArticles||[]).map(a=>a.chapter))].sort();
  function submit(e){
    e&&e.preventDefault();
    const t=title.trim(), c=chapter.trim();
    if(!t||!c) return;
    const id = isNew ? 'kb_'+Date.now().toString(36)+Math.floor(Math.random()*1000).toString(36) : article.id;
    onSave({ id, title:t, chapter:c, body });
  }
  return (
    <div className="modal-overlay" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div className="modal" style={{maxWidth:760,width:'92vw',maxHeight:'90vh',display:'flex',flexDirection:'column'}}>
        <div className="modal-header">
          <div><h2>{isNew?'➕ New Article':'✏️ Edit Article'}</h2>{!isNew && <p style={{color:'var(--text-dim)',fontSize:13,marginTop:3}}>{article.title}</p>}</div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} style={{fontSize:16,padding:'4px 8px'}}>✕</button>
        </div>
        <form onSubmit={submit} style={{display:'flex',flexDirection:'column',gap:14,overflow:'auto'}}>
          <div className="form-group">
            <label className="form-label">Title *</label>
            <input value={title} onChange={e=>setTitle(e.target.value)} placeholder="e.g. Email Templates" autoFocus required/>
          </div>
          <div className="form-group">
            <label className="form-label">Chapter *</label>
            <input value={chapter} onChange={e=>setChapter(e.target.value)} placeholder="e.g. 3 · Sales Process" list="kb-chapters-list" required/>
            <datalist id="kb-chapters-list">{chapters.map(c=><option key={c} value={c}/>)}</datalist>
            <div style={{fontSize:11,color:'var(--text-light)',marginTop:5,lineHeight:1.4}}>Use an existing chapter or create a new one. Suggested format: <code>N · Chapter Name</code> (the leading number becomes the tile monogram).</div>
          </div>
          <div className="form-group">
            <label className="form-label">Body (markdown)</label>
            <textarea value={body} onChange={e=>setBody(e.target.value)} placeholder={"## Section Title\nIntro paragraph. **Bold** and links like https://example.com auto-render.\n\n### Subsection\n- bullet point\n- another bullet\n\n☐ Checklist item\n☐ Another item\n\n> A highlighted note or callout."} style={{width:'100%',minHeight:300,fontFamily:'ui-monospace,Menlo,Consolas,monospace',fontSize:13,lineHeight:1.55,padding:'10px 12px',resize:'vertical'}}/>
            <div style={{fontSize:11,color:'var(--text-light)',marginTop:5,lineHeight:1.5}}>Markdown supported: <code>## Heading</code>, <code>### Subhead</code>, <code>- bullet</code>, <code>☐ checklist</code>, <code>**bold**</code>, <code>&gt; note</code>, links auto-detected.</div>
          </div>
          <div className="modal-footer">
            <div/>
            <div className="modal-footer-right">
              <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={!title.trim()||!chapter.trim()}>{isNew?'Add Article':'Save Changes'}</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
// Extract a short clean excerpt from an article's markdown body.
function getKbExcerpt(body, n){
  n=n||160;
  const lines=String(body||'').split('\n');
  for(const raw of lines){
    const l=raw.trim();
    if(!l) continue;
    if(l[0]==='#'||l[0]==='>'||l[0]==='-'||l[0]==='☐') continue;
    const plain=l.replace(/\*\*(.+?)\*\*/g,'$1');
    return plain.length>n? plain.slice(0,n).trim()+'…' : plain;
  }
  return '';
}
// Unified Knowledge Base UI — Tools launchpad + Manual articles (same design language).
function KbLaunchpad({tools,articles,view,onView,selected,onSelect,onBack,isAdmin,onAddArticle,onEditArticle,onDeleteArticle,onDeleteTool,onTour,dark}) {
  // Accent options: Blue #2f6bf0/#7db0ff · Indigo #5b5bd6/#a6a6ff · Teal #0f9b8e/#67e8d5 · Violet #7c5cfc/#c4a6ff
  const accent='#5b5bd6', accentLight='#a6a6ff';
  // KB surface palette — the dark hero is fixed; the reading surfaces (page,
  // tiles, chips, note-boxes, reader card) swap between light and dark so the KB
  // matches the app theme. Per-category accent colours are untouched.
  const S = dark ? {
    pageBg:'#0d1117', pageText:'#e6edf3', card:'#161b22', cardBorder:'#2a3038', cardBorderSoft:'#232830',
    title:'#e6edf3', textDim:'#9aa4b2', textFaint:'#6e7681',
    chipBg:'#161b22', chipBorder:'#2a3038', chipText:'#9aa4b2',
    noteBg:'#2a2410', noteBorder:'#4a3f1a', noteText:'#e3c15c',
  } : {
    pageBg:'#f4f4f8', pageText:'#1c1a26', card:'#fff', cardBorder:'#ebeaf0', cardBorderSoft:'#f0eff4',
    title:'#1f1d2b', textDim:'#6b6878', textFaint:'#9c99a8',
    chipBg:'#fff', chipBorder:'#e6e5ec', chipText:'#5b5868',
    noteBg:'#fdf6e3', noteBorder:'#f5e6bd', noteText:'#8a5a00',
  };
  const hexA=(hex,a)=>{ const n=parseInt(hex.slice(1),16); return `rgba(${(n>>16)&255},${(n>>8)&255},${n&255},${a})`; };
  const accentRing=hexA(accent,.12);
  const CAT_COLORS={Research:'#2f6bf0',Data:'#0f9d58',CRM:'#1f6f6b',Outreach:'#7c3aed',Platform:'#5b5bd6',Finance:'#e0552f'};
  const CHAPTER_COLORS={
    '1 · Company Overview':'#5b5bd6',
    '2 · Services':'#0f9b8e',
    '3 · Sales Process':'#7c5cfc',
    '4 · Tools & Systems':'#2f6bf0',
    '5 · Commission':'#e0552f',
  };
  const [query,setQuery]=useState(''); const [cat,setCat]=useState('All');
  const isManual = view==='manual';
  const isLegend = view==='legend';
  const SG="Verdana,sans-serif";
  const scrollRef=useRef(null);
  // Reset filter + scroll when switching modes or opening/closing an article.
  useEffect(()=>{ setQuery(''); setCat('All'); if(scrollRef.current) scrollRef.current.scrollTop=0; },[view, selected && selected.id]);

  // ─── Article reader ─────────────────────────────────────────
  if(selected){
    const chapColor=CHAPTER_COLORS[selected.chapter]||accent;
    return (
      <div ref={scrollRef} style={{flex:1,minHeight:0,overflowY:'auto',fontFamily:"Verdana,system-ui,sans-serif",color:S.pageText,background:S.pageBg}}>
        <div style={{position:'relative',overflow:'hidden',background:'#15131f',color:'#fff',padding:'28px 0 60px'}}>
          <div style={{position:'absolute',width:560,height:380,borderRadius:'50%',top:-200,right:-80,background:`radial-gradient(circle, ${chapColor} 0%, transparent 70%)`,filter:'blur(80px)',opacity:.45,pointerEvents:'none'}}/>
          <div style={{position:'relative',maxWidth:840,margin:'0 auto',padding:'0 40px'}}>
            <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:22}}>
              <span className="kbl-back" onClick={onBack} style={{display:'inline-flex',alignItems:'center',gap:6,fontSize:13,fontWeight:600,color:'rgba(255,255,255,.7)',cursor:'pointer',userSelect:'none'}}>← Back to manual</span>
              {isAdmin && <div style={{display:'flex',gap:8}}>
                <button onClick={()=>onEditArticle&&onEditArticle(selected)} style={{padding:'7px 13px',borderRadius:8,fontSize:13,fontWeight:600,background:accent,color:'#fff',border:'none',cursor:'pointer'}}>✏️ Edit</button>
                <button onClick={()=>onDeleteArticle&&onDeleteArticle(selected.id)} style={{padding:'7px 13px',borderRadius:8,fontSize:13,fontWeight:600,background:'rgba(255,255,255,.1)',color:'rgba(255,255,255,.85)',border:'1px solid rgba(255,255,255,.18)',cursor:'pointer'}}>🗑 Delete</button>
              </div>}
            </div>
            <div style={{fontSize:11,fontWeight:700,letterSpacing:'.12em',color:accentLight,marginBottom:10}}>{selected.chapter.replace(/^\d+ · /,'').toUpperCase()}</div>
            <h1 style={{fontFamily:SG,fontWeight:700,fontSize:36,lineHeight:1.1,letterSpacing:'-.02em',margin:0,maxWidth:680}}>{selected.title}</h1>
          </div>
        </div>
        <div style={{maxWidth:840,margin:'-28px auto 80px',padding:'0 40px',position:'relative'}}>
          <div className="kb-article" style={{background:S.card,borderRadius:18,border:`1px solid ${S.cardBorder}`,padding:'44px 52px',boxShadow:dark?'0 18px 36px -18px rgba(0,0,0,.5)':'0 18px 36px -18px rgba(20,18,40,.18)','--accent':accent,'--border':S.cardBorder,'--bg':dark?'#1c2230':'#f7f7fd','--text':S.title,'--text-dim':S.textDim}}>
            {renderKbBody(selected.body)}
          </div>
        </div>
      </div>
    );
  }

  // ─── Legend view: what every metric on the dashboard means ──
  if(isLegend){
    // Rows mirror the LIVE definitions in HomeView (chipsOf / srcCats /
    // presenceStatus / the Potentials-Tagged hero). Keep in sync if those move.
    const Swatch=c=>(<span style={{flex:'0 0 auto',width:11,height:11,borderRadius:4,background:c,marginTop:5}}/>);
    const Row=({c,term,sub,def})=>(
      <div style={{display:'flex',gap:12,padding:'13px 0',borderTop:`1px solid ${S.cardBorderSoft}`}}>
        {Swatch(c)}
        <div style={{flex:1,minWidth:0}}>
          <div style={{display:'flex',alignItems:'baseline',gap:8,flexWrap:'wrap'}}>
            <span style={{fontFamily:SG,fontWeight:700,fontSize:14,color:S.title}}>{term}</span>
            {sub && <span style={{fontSize:11.5,fontWeight:600,color:S.textFaint}}>{sub}</span>}
          </div>
          <div style={{fontSize:13,lineHeight:1.55,color:S.textDim,marginTop:3}}>{def}</div>
        </div>
      </div>
    );
    const Group=({icon,title,intro,children})=>(
      <div style={{background:S.card,border:`1px solid ${S.cardBorder}`,borderRadius:18,padding:'22px 24px',breakInside:'avoid',marginBottom:18}}>
        <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:intro?6:2}}>
          <span style={{fontSize:18}}>{icon}</span>
          <span style={{fontFamily:SG,fontWeight:700,fontSize:17,color:S.title,letterSpacing:'-.01em'}}>{title}</span>
        </div>
        {intro && <div style={{fontSize:13,lineHeight:1.55,color:S.textDim,marginBottom:6}}>{intro}</div>}
        {children}
      </div>
    );
    // colors pulled from HomeView so the legend matches the live dots exactly
    const CO={blue:'#3B82F6',violet:'#8B5CF6',teal:'#14B8A6',good:'#22A559',warn:'#E8912D',bad:'#E0552F',dim:S.textFaint,
      pActive:'#22A559',pIdle:'#E6B800',pAway:'#E8912D'};
    return (
      <div ref={scrollRef} style={{flex:1,minHeight:0,overflowY:'auto',fontFamily:"Verdana,system-ui,sans-serif",color:S.pageText,background:S.pageBg}}>
        <div style={{position:'relative',overflow:'hidden',background:'#15131f',color:'#fff',padding:'40px 0 48px'}}>
          <div style={{position:'absolute',width:560,height:380,borderRadius:'50%',top:-160,right:-80,background:`radial-gradient(circle, ${accent} 0%, transparent 70%)`,filter:'blur(80px)',opacity:.5,pointerEvents:'none'}}/>
          <div style={{position:'relative',maxWidth:1040,margin:'0 auto',padding:'0 40px'}}>
            <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:34}}>
              <div style={{display:'flex',alignItems:'center',gap:11}}>
                <div style={{width:30,height:30,borderRadius:9,background:accent,display:'flex',alignItems:'center',justifyContent:'center'}}>
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
                </div>
                <span style={{fontFamily:SG,fontWeight:700,fontSize:17,color:'#fff'}}>Knowledge</span>
                <span style={{fontSize:11,fontWeight:700,letterSpacing:'.04em',color:accentLight,background:accentRing,padding:'3px 9px',borderRadius:999}}>ENFINITY</span>
              </div>
              <div style={{display:'inline-flex',background:'rgba(255,255,255,.08)',border:'1px solid rgba(255,255,255,.14)',borderRadius:10,padding:3,gap:2}}>
                <span onClick={()=>onView('tools')} style={{padding:'7px 14px',borderRadius:7,fontSize:13,fontWeight:600,background:'transparent',color:'rgba(255,255,255,.75)',cursor:'pointer',userSelect:'none'}}>🚀 Tools</span>
                <span onClick={()=>onView('manual')} style={{padding:'7px 14px',borderRadius:7,fontSize:13,fontWeight:600,background:'transparent',color:'rgba(255,255,255,.75)',cursor:'pointer',userSelect:'none'}}>📖 Manual</span>
                <span style={{padding:'7px 14px',borderRadius:7,fontSize:13,fontWeight:600,background:accent,color:'#fff',cursor:'pointer',userSelect:'none'}}>📊 Legend</span>
              </div>
            </div>
            <div style={{fontSize:11,fontWeight:700,letterSpacing:'.12em',color:accentLight,marginBottom:12}}>DASHBOARD LEGEND</div>
            <h1 style={{fontFamily:SG,fontWeight:700,fontSize:40,lineHeight:1.05,letterSpacing:'-.025em',margin:'0 0 14px',maxWidth:640}}>What every number on the board means.</h1>
            <p style={{fontSize:16,lineHeight:1.55,color:'rgba(255,255,255,.6)',margin:0,maxWidth:560}}>A plain-language key to the Home dashboard — presence, the KPI window, lead sources, the Potentials-Tagged card, and every per-campaign metric.</p>
          </div>
        </div>
        <div style={{maxWidth:1040,margin:'0 auto',padding:'28px 40px 80px'}}>
          <div style={{columnWidth:470,columnGap:18}}>

            <Group icon="🟢" title="Who's online" intro="Shows who's in the dashboard right now, and whether they're actually working or just left it open.">
              <Row c={CO.pActive} term="Active" def="Using the dashboard right now (clicked something in the last 3 minutes)."/>
              <Row c={CO.pIdle} term="Idle" sub="3m+" def="Hasn't clicked anything for 3 to 10 minutes — probably stepped away for a bit."/>
              <Row c={CO.pAway} term="Away" sub="10m+" def="No clicks for over 10 minutes. Still logged in, but not at their desk."/>
              <Row c={CO.dim} term="“active 24m ago”" def="How long ago that person last did something."/>
            </Group>

            <Group icon="🗓" title="Date & campaign picker" intro="Controls at the top that decide what the whole page is counting.">
              <Row c={accent} term="Daily · Weekly · Monthly" def="Pick how much time you're looking at — one day, the last 7 days, or the last 30. Every number on the page changes to match."/>
              <Row c={CO.dim} term="‹ ›  date  ·  Today" def="Move to a different day. “Today” jumps back to now."/>
              <Row c={accent} term="MSN · MCN · VIRALS (VVV)" def="The three campaigns. Each rep gets one card per campaign so you can see them separately."/>
            </Group>

            <Group icon="📥" title="Lead Sources" intro="Where the new leads came from. The % is each source's share for the days you picked; the ALL-TIME row is the same split for every lead ever.">
              <Row c={CO.blue} term="📄 Sheet import" def="Leads we uploaded from a spreadsheet."/>
              <Row c={CO.violet} term="🗂 Lead pools" def="Leads a rep grabbed from a shared pile that anyone on the team can claim from."/>
              <Row c={CO.teal} term="🔎 Scraper" def="Leads found by searching YouTube inside the dashboard."/>
              <Row c={CO.dim} term="Other" def="Everything else — usually leads someone added by hand."/>
            </Group>

            <Group icon="🏷️" title="Potentials Tagged" intro="The big dark card. Sums up how a rep did in the time you picked, plus what's still on their plate.">
              <Row c={CO.good} term="POTENTIALS TAGGED" def="How many leads the rep marked as “Potential” (a good lead worth chasing) in this time."/>
              <Row c={CO.good} term="+N vs prev" def="How that compares to the time before. Green means more than last time, red means fewer."/>
              <Row c={CO.good} term="Contacted · Pending · To work" def="A quick bar of their live leads: how many they've already messaged, still need to check, and still need to work."/>
              <Row c={CO.dim} term="Assigned · Imported · Sourced · Fresh" def="Four extra counts — same meaning as the campaign list below."/>
              <Row c={CO.dim} term="“39 tagged from 55 assigned · holding 84 Potential now”" def="A one-line recap: how many good leads they tagged, out of how many they were given, and how many good leads they're sitting on right now."/>
            </Group>

            <Group icon="📊" title="Each campaign's numbers" intro="The MSN / MCN / VIRALS cards. Every line counts one thing for that rep, in that campaign, during the time you picked.">
              <Row c={CO.dim} term="assigned" def="All the leads given to this rep — good or bad, including spreadsheet uploads nobody has looked at yet."/>
              <Row c={CO.blue} term="imported" def="Good leads that came from a list we already had (the rep didn't find them)."/>
              <Row c={CO.good} term="contacted" def="Leads the rep has reached out to."/>
              <Row c={CO.warn} term="pending" def="Leads still waiting to be checked — nobody has decided yet if they're good or not."/>
              <Row c={CO.dim} term="to work" def="Good leads the rep hasn't contacted yet — basically their to-do list."/>
              <Row c={CO.violet} term="sourced" def="Good leads the rep dug up brand-new — not handed to them on a list. Usually found through the Scraper, the AI Scraper, or by adding a creator they spotted themselves. It's the opposite of “imported” (imported = from a list we already had; sourced = the rep found it). This says HOW they got the lead — different from “fresh” below, which is about whether it's on Close yet."/>
              <Row c={CO.bad} term="fresh" def="Good leads not yet added to Close (our CRM) — still need to be pushed over. This is a to-do status (it disappears once pushed), unlike “sourced” which is a permanent fact about how the lead was found."/>
            </Group>

            <Group icon="🔎" title="Scraper page — toolbar" intro="The controls across the top of the Scraper (and most lead tables).">
              <Row c={accent} term="▶ Run Scraper" def="Sends your search words off to go find new matching creators on YouTube. Results drop into the list below."/>
              <Row c={CO.dim} term="Search query" def="The words the scraper looks for (a niche, keyword, or topic). Type here, then press Run Scraper."/>
              <Row c={CO.dim} term="Platform · Followers · Language · Status · Reps" def="Filters that shrink the list — show only a certain platform, follower size, language, status tag, or the leads owned by one rep."/>
              <Row c={accent} term="“165 leads”" def="How many rows the list is showing right now (after any filters)."/>
              <Row c={CO.dim} term="↓ CSV · PDF" def="Download the current list as a spreadsheet (CSV) or a PDF."/>
              <Row c={CO.dim} term="☑ Select all" def="Tick every row at once, so you can claim, assign, or delete them in bulk."/>
            </Group>

            <Group icon="⚙️" title="Row buttons (Actions column)" intro="The little icons at the end of each lead's row.">
              <Row c={CO.dim} term="✏ / 👁  Open" def="Open the lead — edit its details (✏) or view its full profile (👁)."/>
              <Row c={CO.violet} term="📝 Note" def="Add or read a private note on that lead. The button turns purple with a dot when a note already exists."/>
              <Row c={CO.blue} term="🕘 History" def="See who scraped and qualified the lead, and every change made to it over time."/>
              <Row c={CO.bad} term="🗑 Delete" def="Remove the lead from the dashboard and the shared database. It asks you to confirm first, and can't be undone."/>
            </Group>

            <div style={{background:S.noteBg,border:`1px solid ${S.noteBorder}`,borderRadius:14,padding:'14px 18px',fontSize:12.5,lineHeight:1.55,color:S.noteText,breakInside:'avoid'}}>
              💡 Tip: on the dashboard itself, you can hover your mouse over almost any label or button to see a short note like these. This page just gathers them all in one spot.
            </div>

          </div>
        </div>
      </div>
    );
  }

  // ─── List view (tools or manual) ───────────────────────────
  let chips, items;
  if(isManual){
    chips=['All',...Array.from(new Set((articles||[]).map(a=>a.chapter)))];
    const q=query.trim().toLowerCase();
    items=(articles||[]).filter(a=>cat==='All'||a.chapter===cat).filter(a=>!q||(a.title+' '+a.body).toLowerCase().includes(q));
  } else {
    chips=['All',...Array.from(new Set((tools||[]).map(t=>t.category)))];
    const q=query.trim().toLowerCase();
    items=(tools||[]).filter(t=>cat==='All'||t.category===cat).filter(t=>!q||(t.name+' '+t.tagline+' '+t.desc).toLowerCase().includes(q));
  }
  const heroEyebrow=isManual?'SALES OPERATIONS MANUAL':'TOOLS & SYSTEMS — LAUNCHPAD';
  const heroHeadline=isManual?'Everything you need to know, in one place.':'Everything the sales team runs on, one click away.';
  const heroSub=isManual?'The full Sales Operations Manual — company, services, the 18-step sales process, tools, and commissions.':'Search, filter, and jump straight into any platform in the stack.';
  const searchPh=isManual?'Search the manual…':'Search tools…';
  return (
    <div ref={scrollRef} style={{flex:1,minHeight:0,overflowY:'auto',fontFamily:"Verdana,system-ui,sans-serif",color:S.pageText,background:S.pageBg}}>
      <div style={{position:'relative',overflow:'hidden',background:'#15131f',color:'#fff',padding:'40px 0 48px'}}>
        <div style={{position:'absolute',width:560,height:380,borderRadius:'50%',top:-160,right:-80,background:`radial-gradient(circle, ${accent} 0%, transparent 70%)`,filter:'blur(80px)',opacity:.5,pointerEvents:'none'}}/>
        <div style={{position:'relative',maxWidth:1040,margin:'0 auto',padding:'0 40px'}}>
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:34}}>
            <div style={{display:'flex',alignItems:'center',gap:11}}>
              <div style={{width:30,height:30,borderRadius:9,background:accent,display:'flex',alignItems:'center',justifyContent:'center'}}>
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
              </div>
              <span style={{fontFamily:SG,fontWeight:700,fontSize:17,color:'#fff'}}>Knowledge</span>
              <span style={{fontSize:11,fontWeight:700,letterSpacing:'.04em',color:accentLight,background:accentRing,padding:'3px 9px',borderRadius:999}}>ENFINITY</span>
            </div>
            <div style={{display:'inline-flex',background:'rgba(255,255,255,.08)',border:'1px solid rgba(255,255,255,.14)',borderRadius:10,padding:3,gap:2}}>
              <span onClick={()=>onView('tools')} style={{padding:'7px 14px',borderRadius:7,fontSize:13,fontWeight:600,background:(!isManual&&!isLegend)?accent:'transparent',color:(!isManual&&!isLegend)?'#fff':'rgba(255,255,255,.75)',cursor:'pointer',userSelect:'none',transition:'all .15s'}}>🚀 Tools</span>
              <span onClick={()=>onView('manual')} style={{padding:'7px 14px',borderRadius:7,fontSize:13,fontWeight:600,background:isManual?accent:'transparent',color:isManual?'#fff':'rgba(255,255,255,.75)',cursor:'pointer',userSelect:'none',transition:'all .15s'}}>📖 Manual</span>
              <span onClick={()=>onView('legend')} style={{padding:'7px 14px',borderRadius:7,fontSize:13,fontWeight:600,background:isLegend?accent:'transparent',color:isLegend?'#fff':'rgba(255,255,255,.75)',cursor:'pointer',userSelect:'none',transition:'all .15s'}}>📊 Legend</span>
            </div>
          </div>
          <div style={{fontSize:11,fontWeight:700,letterSpacing:'.12em',color:accentLight,marginBottom:12}}>{heroEyebrow}</div>
          <h1 style={{fontFamily:SG,fontWeight:700,fontSize:40,lineHeight:1.05,letterSpacing:'-.025em',margin:'0 0 14px',maxWidth:620}}>{heroHeadline}</h1>
          <p style={{fontSize:16,lineHeight:1.55,color:'rgba(255,255,255,.6)',margin:'0 0 26px',maxWidth:540}}>{heroSub}</p>
          <div style={{display:'flex',gap:10,alignItems:'center',flexWrap:'wrap'}}>
            <div style={{position:'relative',flex:'1 1 320px',maxWidth:440}}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,.5)" strokeWidth="2.2" strokeLinecap="round" style={{position:'absolute',left:16,top:'50%',transform:'translateY(-50%)'}}><circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/></svg>
              <input className="kbl-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={searchPh} style={{width:'100%',padding:'13px 16px 13px 46px',fontFamily:'inherit',fontSize:15,color:'#fff',background:'rgba(255,255,255,.08)',border:'1px solid rgba(255,255,255,.14)',borderRadius:13,outline:'none'}}/>
            </div>
            {onTour && <button onClick={onTour} title="A quick, interactive walkthrough of how to navigate the dashboard" style={{display:'inline-flex',alignItems:'center',gap:7,padding:'13px 18px',borderRadius:13,fontSize:14,fontWeight:600,background:'rgba(255,255,255,.12)',color:'#fff',border:'1px solid rgba(255,255,255,.22)',cursor:'pointer',fontFamily:'inherit',whiteSpace:'nowrap'}}>🧭 Dashboard Tour</button>}
            {isManual && isAdmin && <button onClick={()=>onAddArticle&&onAddArticle()} title="Add a new article" style={{display:'inline-flex',alignItems:'center',gap:7,padding:'13px 18px',borderRadius:13,fontSize:14,fontWeight:600,background:accent,color:'#fff',border:'none',cursor:'pointer',boxShadow:`0 8px 22px -10px ${accent}`,fontFamily:'inherit',whiteSpace:'nowrap'}}>➕ Add Article</button>}
          </div>
        </div>
      </div>
      <div style={{maxWidth:1040,margin:'0 auto',padding:'28px 40px 80px'}}>
        <div style={{display:'flex',flexWrap:'wrap',gap:9,marginBottom:26}}>
          {chips.map(c=>{ const on=c===cat; const label = isManual && c!=='All' ? c.replace(/^\d+ · /,'') : c; return (
            <div key={c} className="kbl-chip" onClick={()=>setCat(c)} style={{padding:'8px 15px',borderRadius:999,fontSize:13,fontWeight:600,cursor:'pointer',color:on?'#fff':S.chipText,background:on?accent:S.chipBg,border:`1px solid ${on?accent:S.chipBorder}`}}>{label}</div>
          );})}
        </div>
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(300px,1fr))',gap:16}}>
          {isManual
            ? items.map((a,i)=>{ const cc=CHAPTER_COLORS[a.chapter]||accent; const m=a.chapter.match(/^(\d+)/); const initial=m?m[1]:(a.chapter[0]||'?'); const chapShort=a.chapter.replace(/^\d+ · /,''); return (
                <div key={a.id} className="kbl-tile" onClick={()=>onSelect(a.id)} style={{display:'flex',flexDirection:'column',cursor:'pointer',background:S.card,border:`1px solid ${S.cardBorder}`,borderRadius:18,padding:20,animationDelay:(i*0.04).toFixed(2)+'s',position:'relative'}}>
                  {isAdmin && <button onClick={e=>{e.stopPropagation(); onEditArticle&&onEditArticle(a);}} title="Edit article" style={{position:'absolute',top:12,right:46,width:28,height:28,borderRadius:8,border:`1px solid ${S.cardBorder}`,background:S.card,color:S.textDim,fontSize:13,cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',padding:0,zIndex:1}} className="kbl-tile-edit">✏️</button>}
                  {isAdmin && <button onClick={e=>{e.stopPropagation(); onDeleteArticle&&onDeleteArticle(a.id);}} title="Delete article" style={{position:'absolute',top:12,right:12,width:28,height:28,borderRadius:8,border:`1px solid ${S.cardBorder}`,background:S.card,color:'#c0453a',fontSize:13,cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',padding:0,zIndex:1}} className="kbl-tile-edit">🗑</button>}
                  <div style={{display:'flex',alignItems:'center',gap:12,marginBottom:13}}>
                    <div style={{flex:'0 0 46px',width:46,height:46,borderRadius:13,display:'flex',alignItems:'center',justifyContent:'center',fontFamily:SG,fontWeight:700,fontSize:18,color:'#fff',background:cc,boxShadow:`0 7px 16px -6px ${cc}`}}>{initial}</div>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontFamily:SG,fontWeight:700,fontSize:16,color:S.title,lineHeight:1.2}}>{a.title}</div>
                      <div style={{fontSize:12,fontWeight:600,color:cc,marginTop:2}}>{chapShort}</div>
                    </div>
                    <span style={{flex:'0 0 auto',width:30,height:30,borderRadius:9,background:hexA(cc,.12),display:'flex',alignItems:'center',justifyContent:'center',color:cc}}>
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
                    </span>
                  </div>
                  <p style={{fontSize:13.5,lineHeight:1.55,color:S.textDim,margin:'0 0 14px',flex:1}}>{getKbExcerpt(a.body)}</p>
                  <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',paddingTop:13,borderTop:`1px solid ${S.cardBorderSoft}`}}>
                    <span style={{fontSize:12,fontWeight:600,color:S.textFaint}}>Read article →</span>
                    <span style={{fontSize:10.5,fontWeight:700,letterSpacing:'.05em',padding:'3px 9px',borderRadius:999,color:cc,background:hexA(cc,.12)}}>Chapter {initial}</span>
                  </div>
                </div>
              );})
            : items.map((t,i)=>{ const cc=CAT_COLORS[t.category]||accent; return (
                <a key={t.name} className="kbl-tile" href={t.primaryHref} target="_blank" rel="noopener noreferrer" aria-label={'Open '+t.name} style={{position:'relative',display:'flex',flexDirection:'column',textDecoration:'none',background:S.card,border:`1px solid ${S.cardBorder}`,borderRadius:18,padding:20,animationDelay:(i*0.04).toFixed(2)+'s'}}>
                  <div style={{display:'flex',alignItems:'center',gap:12,marginBottom:13}}>
                    <div style={{flex:'0 0 46px',width:46,height:46,borderRadius:13,display:'flex',alignItems:'center',justifyContent:'center',fontFamily:SG,fontWeight:700,fontSize:18,color:'#fff',background:t.color,boxShadow:`0 7px 16px -6px ${t.color}`}}>{t.name[0].toUpperCase()}</div>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontFamily:SG,fontWeight:700,fontSize:16,color:S.title,lineHeight:1.2}}>{t.name}</div>
                      <div style={{fontSize:12,fontWeight:600,color:accent,marginTop:2}}>{t.tagline}</div>
                    </div>
                    <span style={{flex:'0 0 auto',width:30,height:30,borderRadius:9,background:accentRing,display:'flex',alignItems:'center',justifyContent:'center',color:accent}}>
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><line x1="7" y1="17" x2="17" y2="7"/><polyline points="7 7 17 7 17 17"/></svg>
                    </span>
                  </div>
                  <p style={{fontSize:13.5,lineHeight:1.55,color:S.textDim,margin:'0 0 14px',flex:1}}>{t.desc}</p>
                  {t.note && <div style={{display:'flex',alignItems:'flex-start',gap:7,fontSize:12,lineHeight:1.45,color:S.noteText,background:S.noteBg,border:`1px solid ${S.noteBorder}`,borderRadius:9,padding:'8px 11px',marginBottom:12}}><span>⚠️</span><span>{t.note}</span></div>}
                  <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,paddingTop:13,borderTop:`1px solid ${S.cardBorderSoft}`}}>
                    <span style={{fontSize:12,fontWeight:600,color:S.textFaint,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{t.domain}</span>
                    <span style={{display:'flex',alignItems:'center',gap:8,flex:'0 0 auto'}}>
                      {isAdmin && onDeleteTool && <button onClick={e=>{e.preventDefault(); e.stopPropagation(); onDeleteTool(t.name);}} title={`Remove ${t.name} from Tools`}
                        style={{width:26,height:26,borderRadius:7,border:`1px solid ${S.cardBorder}`,background:S.card,color:'#c0453a',fontSize:12,cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',padding:0}}>🗑</button>}
                      <span style={{fontSize:10.5,fontWeight:700,letterSpacing:'.05em',padding:'3px 9px',borderRadius:999,color:cc,background:hexA(cc,.12)}}>{t.category}</span>
                    </span>
                  </div>
                </a>
              );})}
        </div>
        {items.length===0 && <div style={{textAlign:'center',padding:'60px 20px',color:S.textFaint}}>
          <div style={{fontFamily:SG,fontWeight:700,fontSize:18,color:S.textDim,marginBottom:6}}>{isManual?'No articles found':'No tools found'}</div>
          <div style={{fontSize:14}}>Try a different search or filter.</div>
        </div>}
      </div>
    </div>
  );
}
function kbInline(s){
  const nodes=[]; let k=0, last=0; const re=/(\*\*(.+?)\*\*)|(https?:\/\/[^\s)]+)/g; let m;
  while((m=re.exec(s))){
    if(m.index>last) nodes.push(s.slice(last,m.index));
    if(m[1]) nodes.push(<strong key={k++}>{m[2]}</strong>);
    else if(m[3]) nodes.push(<a key={k++} href={m[3]} target="_blank" rel="noreferrer" style={{color:'var(--accent)',wordBreak:'break-all'}}>{m[3]}</a>);
    last=re.lastIndex;
  }
  if(last<s.length) nodes.push(s.slice(last));
  return nodes;
}
function renderKbBody(text){
  const lines=String(text||'').split('\n'); const out=[]; let ul=null; let k=0;
  const flush=()=>{ if(ul){ out.push(<ul key={'ul'+k++} style={{margin:'4px 0 10px',paddingLeft:20}}>{ul}</ul>); ul=null; } };
  lines.forEach(raw=>{
    const line=raw.replace(/ /g,' ').trim();
    if(!line){ flush(); return; }
    if(line.startsWith('### ')){ flush(); out.push(<h4 key={k++} style={{margin:'14px 0 4px',fontSize:14,fontWeight:700}}>{kbInline(line.slice(4))}</h4>); return; }
    if(line.startsWith('## ')){ flush(); out.push(<h3 key={k++} style={{margin:'20px 0 6px',fontSize:16.5,fontWeight:700,borderBottom:'1px solid var(--border)',paddingBottom:4}}>{kbInline(line.slice(3))}</h3>); return; }
    if(line.startsWith('> ')){ flush(); out.push(<div key={k++} style={{borderLeft:'3px solid var(--accent)',padding:'7px 11px',margin:'8px 0',background:'var(--bg)',borderRadius:6,fontSize:13}}>{kbInline(line.slice(2))}</div>); return; }
    if(line.startsWith('☐ ')){ flush(); out.push(<div key={k++} style={{margin:'2px 0',fontSize:13.5}}>▢ {kbInline(line.slice(2))}</div>); return; }
    if(line.startsWith('- ')){ ul=ul||[]; ul.push(<li key={k++} style={{margin:'3px 0',lineHeight:1.55}}>{kbInline(line.slice(2))}</li>); return; }
    flush(); out.push(<p key={k++} style={{margin:'7px 0',lineHeight:1.6}}>{kbInline(line)}</p>);
  });
  flush(); return out;
}
// Real guided tour: spotlights actual dashboard elements (tagged with data-tour)
// one at a time with an anchored tooltip. Sales-rep POV. Runs at App level so it
// can dim the whole screen and sit above everything.
function GuidedTour({onClose,onNav}){
  const steps=[
    {key:'sidebar', title:'Your navigation', body:<>Everything lives in this <b>sidebar</b> — grouped into Main, Lead Filters, Lead Pools and Campaigns. Let's walk through the parts you'll use daily.</>},
    {key:'nav-home', title:'Home', body:<><b>Home</b> is the team board. Click <b>your own name</b> there (or your avatar → <b>My Dashboard</b>) to open YOUR dashboard — your KPIs and leads.</>},
    {key:'nav-scraper', title:'Scraper', body:<>Search YouTube for new creators by keyword, platform, follower range and language. Results land in your queue and only show what <b>you</b> scraped.</>},
    {key:'scraper-run', tab:'scraper', title:'Run the Scraper', body:<>Type what you're after in the <b>search box</b>, set the <b>platform / followers / language</b> filters, then hit <b>▶ Run Scraper</b> to pull in fresh creators. Export the list any time with <b>↓ CSV</b> or <b>PDF</b>.</>},
    {key:'row-actions', tab:'scraper', title:'Row buttons', body:<>Every lead row ends with quick actions: <b>✏ open / edit</b>, <b>📝 note</b> (turns purple when a note exists), <b>🕘 history</b> (who scraped &amp; qualified it), and <b>🗑 delete</b>.</>},
    {key:'nav-lead-mgmt', title:'Lead Management', body:<>Your working list of leads not yet sorted into a status tab. Filter to yourself with the rep chips, then qualify or tidy.</>},
    {key:'grp-filters', title:'Lead Filters — your status tags', body:<>Your leads by stage: <b>Pending Qualification</b>, <b>NQ</b>, <b>Awaiting Potential</b>, <b>Contacted</b>, <b>For Recycle</b>, <b>Already Partner</b> — each with a live count. <b>For Recycle</b> is shared: grab a cooled-off lead first.</>},
    {key:'grp-pools', title:'Lead Pools', body:<><b>High Ticket</b>, <b>MSN</b> and <b>VIRALS</b> — pools of freshly-scraped, unclaimed creators split for the team. Open one, tick creators, and <b>Claim</b> — they become yours.</>},
    {key:'grp-campaigns', title:'Campaigns', body:<>Jump straight to leads in a specific campaign — each chip shows your count.</>},
    {key:'nav-knowledge', title:'Knowledge Base', body:<>The Sales Manual, the Tools launchpad — and this tour. Come back whenever you need a refresher.</>},
    {key:'tb-back', title:'Back button', body:<>Steps back to your previous view — like a browser back button, for the dashboard.</>},
    {key:'tb-search', title:'Search (Ctrl / ⌘ K)', body:<>Instantly jump to any lead or page — the fastest way to find a creator by name, email or URL.</>},
    {key:'tb-bell', title:'Alerts', body:<>Replies from creators and lead conflicts (someone else working your channel) show up here.</>},
    {key:'tb-profile', title:'Your profile', body:<>Open your profile, change your password, jump to your dashboard, toggle dark mode, or log out.</>},
    {key:null, title:"You're all set! 🚀", body:<>Daily flow: <b>claim from a Pool → qualify (Potential / NQ) → contact → push to Close</b>. Reopen this tour anytime from the <b>Knowledge Base</b>.</>},
  ];
  const [idx,setIdx]=useState(0);
  const [rect,setRect]=useState(null);
  const step=steps[idx]; const first=idx===0; const last=idx===steps.length-1;
  useEffect(()=>{
    let dead=false;
    // Some steps live on another page (e.g. the Scraper). Switch to it first,
    // then give the view a beat to mount before we measure the target.
    if(step.tab && onNav) onNav(step.tab);
    const measure=()=>{ if(dead) return;
      if(!step.key){ setRect(null); return; }
      const el=document.querySelector(`[data-tour="${step.key}"]`);
      if(el){ const r=el.getBoundingClientRect(); setRect({top:r.top,left:r.left,width:r.width,height:r.height}); }
      else setRect(null);
    };
    // First measure scrolls the target into view, then re-measures so the
    // spotlight lands on its final position; later measures just re-align.
    let first=true;
    const run=()=>{ if(dead) return;
      if(first && step.key){ const el=document.querySelector(`[data-tour="${step.key}"]`); if(el){ try{ el.scrollIntoView({block:'center',inline:'nearest'}); }catch(e){} } first=false; }
      measure();
    };
    const t=setTimeout(run, step.tab?340:70);
    window.addEventListener('resize',measure);
    window.addEventListener('scroll',measure,true);
    return ()=>{ dead=true; clearTimeout(t); window.removeEventListener('resize',measure); window.removeEventListener('scroll',measure,true); };
  },[idx]);
  const next=()=>{ if(last) onClose(); else setIdx(idx+1); };
  const pos=(()=>{ if(!rect) return null; const TW=330,m=14,vw=window.innerWidth,vh=window.innerHeight; let left,top;
    if(rect.left < vw*0.34){ left=Math.min(rect.left+rect.width+m, vw-TW-12); top=Math.max(12,Math.min(rect.top, vh-250)); }
    else { left=Math.min(Math.max(12, rect.left+rect.width/2-TW/2), vw-TW-12); top=rect.top+rect.height+m; if(top+240>vh) top=Math.max(12, rect.top-240); }
    return {left,top,width:TW};
  })();
  const tipStyle = pos ? {top:pos.top,left:pos.left,width:pos.width} : {top:'50%',left:'50%',transform:'translate(-50%,-50%)',width:360};
  return (<>
    <div style={{position:'fixed',inset:0,zIndex:99998}}/>{/* blocks app clicks during the tour */}
    {rect
      ? <div style={{position:'fixed',top:rect.top-6,left:rect.left-6,width:rect.width+12,height:rect.height+12,borderRadius:12,boxShadow:'0 0 0 9999px rgba(10,10,18,.62)',border:'2px solid var(--accent)',zIndex:99999,pointerEvents:'none',transition:'top .22s,left .22s,width .22s,height .22s'}}/>
      : <div style={{position:'fixed',inset:0,background:'rgba(10,10,18,.62)',zIndex:99999}}/>}
    <div style={{position:'fixed',zIndex:100000,...tipStyle,background:'var(--card)',border:'1px solid var(--border)',borderRadius:16,boxShadow:'0 24px 60px -12px rgba(0,0,0,.5)',padding:18}}>
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:8}}>
        <span style={{fontSize:11,fontWeight:800,letterSpacing:'.06em',color:'var(--accent)'}}>🧭 TOUR · {idx+1}/{steps.length}</span>
        <button className="btn btn-ghost btn-sm" onClick={onClose} style={{fontSize:12.5,padding:'2px 8px'}}>Skip ✕</button>
      </div>
      <div style={{fontFamily:"Verdana,sans-serif",fontSize:16.5,fontWeight:800,marginBottom:7,letterSpacing:'-.01em'}}>{step.title}</div>
      <div style={{fontSize:13,lineHeight:1.6,color:'var(--text-dim)'}}>{step.body}</div>
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginTop:16,gap:10}}>
        <div style={{display:'flex',gap:5,flexWrap:'wrap',maxWidth:160}}>{steps.map((_,k)=><span key={k} onClick={()=>setIdx(k)} style={{width:k===idx?16:6,height:6,borderRadius:999,background:k===idx?'var(--accent)':'var(--border)',cursor:'pointer'}}/>)}</div>
        <div style={{display:'flex',gap:7}}>
          {!first && <button className="btn btn-outline btn-sm" onClick={()=>setIdx(idx-1)}>‹ Back</button>}
          <button className="btn btn-primary btn-sm" onClick={next}>{last?'Done ✓':'Next ›'}</button>
        </div>
      </div>
    </div>
  </>);
}

function KnowledgeBaseView({articles,tools:toolsProp,isAdmin,onSave,onDelete,onDeleteTool,onStartTour,dark}){
  const tools=toolsProp||(typeof KB_TOOLS!=='undefined'?KB_TOOLS:[]);
  const [view,setView]=useState('tools');           // 'tools' | 'manual'
  const [selectedId,setSelectedId]=useState(null);
  const [editing,setEditing]=useState(null);        // null | 'new' | article object
  const selected = selectedId ? (articles||[]).find(a=>a.id===selectedId) : null;
  return <>
    <KbLaunchpad
      tools={tools} articles={articles||[]} dark={dark}
      view={view} onView={v=>{ setView(v); setSelectedId(null); }}
      selected={selected}
      onSelect={id=>setSelectedId(id)}
      onBack={()=>setSelectedId(null)}
      onTour={onStartTour}
      isAdmin={isAdmin}
      onAddArticle={()=>setEditing('new')}
      onEditArticle={a=>setEditing(a)}
      onDeleteArticle={id=>{ onDelete(id); setSelectedId(null); }}
      onDeleteTool={onDeleteTool}
    />
    {editing && <ArticleEditModal
      article={editing==='new'?null:editing}
      allArticles={articles||[]}
      onSave={a=>{ onSave(a); setEditing(null); if(editing==='new') setSelectedId(a.id); }}
      onClose={()=>setEditing(null)}
    />}
  </>;
}

// ─── HOME: LEAD PULSE ────────────────────────────────────────────────────
// Ported from the "Lead Pulse" design. One screen answering: how many leads
// came in, how many got tagged Potential, and what happened to them — for the
// team, per campaign, and per rep. Clicking a rep opens THEIR dashboard.
//
// Metric definitions (all scoped to the selected day/week/month):
//   imported   — leads ASSIGNED to the rep in the window (the inflow)
//   potentials — leads the rep TAGGED Potential in the window (history
//                'qualified' events, so it survives the lead moving on)
//   contacted  — leads the rep CONTACTED in the window (by last-contact date,
//                same basis as their own dashboard)
//   pending    — of the inflow, still awaiting qualification
//   fresh      — of the inflow, not yet on Close (leadOrigin 'Fresh')
//   to work    — currently Potential/HT and not yet contacted (live queue)
const HOME_PERIODS=[{id:'daily',label:'Daily'},{id:'weekly',label:'Weekly'},{id:'monthly',label:'Monthly'}];
const HOME_PERIOD_DAYS={daily:1,weekly:7,monthly:30};
// Fixed team order for the rep list (the "Team" sort). Anyone not listed falls
// to the end. Edit this to reorder the board.
const REP_ORDER=['Bert','Chase','Mikka','Rein','JC','Bella'];

// Seed quotas kept so the Customize → Sales Rep Quotas editor keeps working;
// the Lead Pulse board itself doesn't display quota targets.
function defaultQuotas(campaigns){
  const idOf=kw=>{const c=(campaigns||[]).find(x=>new RegExp(kw,'i').test(x.label||x.id));return c&&c.id;};
  const V=idOf('viral'),M=idOf('mcn'),S=idOf('msn');
  const mk=(v,m,s)=>{const o={};if(V)o[V]=v;if(M)o[M]=m;if(S)o[S]=s;return o;};
  return {
    main:   {daily:mk(5,3,15), weekly:mk(25,12,70), monthly:mk(90,40,260)},
    newHire:{daily:mk(2,1,6),  weekly:mk(10,5,30),  monthly:mk(40,18,110)},
    jc:     {daily:mk(3,2,8),  weekly:mk(14,8,40),  monthly:mk(55,26,150)},
  };
}
function mergeQuotas(def, stored){
  if(!stored||typeof stored!=='object') return def;
  const out={};
  ['main','newHire','jc'].forEach(tier=>{
    out[tier]={};
    ['daily','weekly','monthly'].forEach(per=>{
      out[tier][per]={...((def[tier]||{})[per]||{}), ...(((stored[tier]||{})[per])||{})};
    });
  });
  return out;
}

// Live "Who's online" presence — a COMPACT top-bar widget (avatar stack + count)
// that sits alongside the global search / bell, on every view. Clicking it opens a
// dropdown with the full detail (status + last-active + which screen each person is
// on). Reads the shared PresenceContext; renders nothing when nobody is online.
function WhosOnlineTopbar({config}){
  const presence = React.useContext(PresenceContext);
  const onlineUsers = presence.online || [];
  const [open,setOpen]=useState(false);
  if(!onlineUsers.length) return null;
  const shown=onlineUsers.slice(0,4);
  const HERO='var(--hero-bg)';
  return (
    <div className="bell-wrap">
      <button className="wo-btn" onClick={()=>setOpen(o=>!o)} aria-label="Who's online" aria-expanded={open}
        title={`${onlineUsers.length} on the dashboard right now`}>
        <span className="wo-live-dot"/>
        <span className="wo-stack">
          {shown.map((u,i)=>{ const s=presenceStatus(u); return (
            <span key={u.name} className="wo-ava" style={{zIndex:10-i}}>
              <RepAvatar rep={u.name} config={config} size={22} bgOverride={HERO}/>
              <span style={{position:'absolute',bottom:-1,right:-1,width:8,height:8,borderRadius:'50%',background:s.color,border:`2px solid ${HERO}`}}/>
            </span>
          );})}
        </span>
      </button>
      {open && <>
        <div className="bell-backdrop" onClick={()=>setOpen(false)}/>
        <div className="bell-dropdown" style={{width:300,maxHeight:400}}>
          <div className="bell-head">
            <span style={{display:'flex',alignItems:'center',gap:7}}>
              <span style={{width:9,height:9,borderRadius:999,background:'#22A559',boxShadow:'0 0 0 3px rgba(34,165,89,.18)'}}/>
              Who’s online · {onlineUsers.length}
            </span>
            <span style={{fontSize:10,color:'var(--text-light)',display:'inline-flex',gap:9}}>
              <span><span style={{color:'#22A559',fontWeight:800}}>●</span> Active</span>
              <span><span style={{color:'#E6B800',fontWeight:800}}>●</span> Idle</span>
              <span><span style={{color:'#E8912D',fontWeight:800}}>●</span> Away</span>
            </span>
          </div>
          <div style={{padding:6,overflowY:'auto',display:'flex',flexDirection:'column',gap:1}}>
            {onlineUsers.map(u=>{ const s=presenceStatus(u); return (
              <div key={u.name} style={{display:'flex',alignItems:'center',gap:10,padding:'7px 9px',borderRadius:10}}>
                <span style={{position:'relative',flexShrink:0}}>
                  <RepAvatar rep={u.name} config={config} size={30} bgOverride="var(--card)"/>
                  <span title={s.label} style={{position:'absolute',bottom:-1,right:-1,width:10,height:10,borderRadius:'50%',background:s.color,border:'2px solid var(--card)'}}/>
                </span>
                <div style={{lineHeight:1.3,minWidth:0}}>
                  <div style={{fontSize:13,fontWeight:700,color:'var(--text)'}}>{u.name}{u.name===presence.me && <span style={{fontSize:10,fontWeight:700,color:'var(--text-light)',marginLeft:5}}>(you)</span>}</div>
                  <div style={{fontSize:11,fontWeight:600,color:s.color,display:'flex',alignItems:'center',gap:5}}>
                    {s.label}{s.key!=='active' && <span style={{color:'var(--text-light)',fontWeight:500}}>· active {fmtAgo(s.idleMs)}</span>}
                  </div>
                  {u.activity && <div title={`Currently on: ${u.activity}`} style={{fontSize:10.5,fontWeight:600,color:'var(--text-dim)',marginTop:1,display:'flex',alignItems:'center',gap:4,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>
                    <span style={{fontSize:9,opacity:.8}}>📍</span>{u.activity}
                  </div>}
                </div>
              </div>
            );})}
          </div>
        </div>
      </>}
    </div>
  );
}

function HomeView({leads,config,currentUser,onOpenRep=null,onSaveConfig=null}) {
  const isAdmin = !!(currentUser && currentUser.role==='admin');
  const presence = React.useContext(PresenceContext);
  const onlineUsers = presence.online || [];
  // Non-admins only ever see THEIR own row.
  const lockedRep = (currentUser && currentUser.role!=='admin') ? currentUser.name : null;
  const SG="Verdana,sans-serif";
  const MONO="'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,monospace";

  const [period,setPeriod]=useState('daily');
  const [dayOffset,setDayOffset]=useState(0);      // ≤0 days from today
  // Custom date range (e.g. Jul 15 → Aug 15). When period==='custom' this drives
  // the whole window instead of the daily/weekly/monthly presets.
  const [range,setRange]=useState(null);           // {from,to} ISO strings, or null
  const [repMetric,setRepMetric]=useState('potentialNow');   // drives the rep bars
  // Which of the 4 live campaign metrics to show (Potential/Contacted/Imported/Fresh).
  const [metricsShown,setMetricsShown]=useState({potentialNow:true,contactedNow:true,impNow:true,freshNow:true});
  const [metricMenuOpen,setMetricMenuOpen]=useState(false);
  const [sortMode,setSortMode]=useState('team');
  const [detail,setDetail]=useState('');   // rep whose performance report is open
  const [heatSeries,setHeatSeries]=useState('contacted');   // sparkline + heatmap series
  const [heatMonthOffset,setHeatMonthOffset]=useState(0);   // month heatmap: 0=current, -1=prev…
  const [showContrib,setShowContrib]=useState(false);       // Lead Sources: reveal top contributors per source
  React.useEffect(()=>{ setHeatMonthOffset(0); },[detail]); // reset to current month each time a rep report opens

  const campDefs=(config.campaigns||[]).map(c=>({id:c.id,label:c.label,color:c.color,logo:c.logo||''}));
  const campIds=campDefs.map(c=>c.id);
  const campById={}; (config.campaigns||[]).forEach(c=>{ campById[c.id]=c; });
  const allReps=(config.salesReps||[]);
  const reps=lockedRep?allReps.filter(r=>r===lockedRep):allReps;

  // ── Window ────────────────────────────────────────────────
  const today=new Date(); today.setHours(0,0,0,0);
  const anchor=new Date(today); anchor.setDate(anchor.getDate()+dayOffset);
  const win=(endDate,days)=>{
    const to=ymdLocal(endDate);
    const f=new Date(endDate); f.setDate(f.getDate()-(days-1));
    return {from:ymdLocal(f), to};
  };
  // A custom range is only "live" once both ends are picked; otherwise fall back
  // to a 30-day window so the page never computes against an undefined preset.
  const isCustom = period==='custom' && range && range.from && range.to;
  let cur, prev, dayStr, atToday, DAYS;
  if(isCustom){
    // Tolerate the two inputs being picked in either order.
    const from = range.from<=range.to ? range.from : range.to;
    const to   = range.from<=range.to ? range.to   : range.from;
    cur = {from, to};
    DAYS = Math.round((new Date(to+'T00:00:00') - new Date(from+'T00:00:00'))/86400000)+1;
    const pe=new Date(from+'T00:00:00'); pe.setDate(pe.getDate()-1);          // prev = equal-length window immediately before
    const pf=new Date(pe); pf.setDate(pf.getDate()-(DAYS-1));
    prev = {from:ymdLocal(pf), to:ymdLocal(pe)};
    dayStr = to; atToday = true;
  } else {
    DAYS=HOME_PERIOD_DAYS[period]||1;
    cur=win(anchor,DAYS);
    const prevEnd=new Date(anchor); prevEnd.setDate(prevEnd.getDate()-DAYS);
    prev=win(prevEnd,DAYS);
    dayStr=ymdLocal(anchor);
    atToday=dayOffset>=0;
  }

  // ── One pass over every lead → per-rep, per-campaign buckets ──
  // `assigned` = everything that landed on the rep in the window (the raw intake,
  // including untouched bulk-sheet imports). `imported`/`fresh`/`sourced` count
  // QUALIFIED leads only — a rep who imports 2,000 raw rows from a sheet hasn't
  // sourced 2,000 fresh leads, and the board used to read as if they had.
  const EMPTY=()=>({assigned:0,imported:0,potentials:0,potentialNow:0,contacted:0,contactedNow:0,pending:0,fresh:0,toWork:0,sourced:0,impNow:0,freshNow:0});
  function buildStats(w){
    // Normalise through toYmd, NOT a raw slice: some leads store dateAssigned in
    // US "M/D/YY" form (e.g. "8/19/26"), which slice()+string-compare never
    // matches an ISO window — so a sheet-imported lead silently fell out of every
    // windowed KPI and read as 0 on Home even though it was clearly from today.
    const inW=d=>{ const s=toYmd(d); return !!s && s>=w.from && s<=w.to; };
    const byRep={}, byCamp={}, team=EMPTY();
    const bucket=(rep,camp)=>{ const r=byRep[rep]||(byRep[rep]={_all:EMPTY()}); return camp?(r[camp]||(r[camp]=EMPTY())):r._all; };
    campIds.forEach(c=>{ byCamp[c]=EMPTY(); });
    leads.forEach(l=>{
      const rep=l.assignedTo;
      const camps=(l.campaigns||[]).filter(c=>campIds.includes(c) && campaignCountsLead(campById[c],l));
      const assignedIn=inW(l.dateAssigned);
      const contactedIn=isDirectContacted(l) && inW(l.lastContactDate);
      const isPend=(l.tags||[]).includes('Pending Qualification');
      const isFreshOrigin=leadOrigin(l)==='Fresh';
      const workable=isWorkable(l) && !isContacted(l);
      const bump=(t,f,n)=>{ t[f]+=(n||1); };
      const applyAll=(fn)=>{
        if(rep){ fn(bucket(rep,null)); camps.forEach(c=>fn(bucket(rep,c))); }
        camps.forEach(c=>fn(byCamp[c]));
        fn(team);
      };
      const sourcedFresh=isSourcedFresh(l);
      const qualified=isQualifiedLead(l);
      if(assignedIn){
        applyAll(t=>bump(t,'assigned'));
        if(isPend) applyAll(t=>bump(t,'pending'));
        // Origin split of the rep's QUALIFIED leads: imported vs fresh.
        if(qualified){
          if(isFreshOrigin) applyAll(t=>bump(t,'fresh')); else applyAll(t=>bump(t,'imported'));
          if(sourcedFresh) applyAll(t=>bump(t,'sourced'));
        }
      }
      if(contactedIn) applyAll(t=>bump(t,'contacted'));
      if(workable){ if(rep){ bucket(rep,null).toWork++; camps.forEach(c=>bucket(rep,c).toWork++); } camps.forEach(c=>byCamp[c].toWork++); team.toWork++; }
      // What the rep is HOLDING right now — leads carrying the Potential tag today,
      // independent of the date window. This is the number they see in their own
      // Potential tab, so it's what "how many potentials do I have" has to mean on
      // the board. `potentials` below is a different question — how many they TAGGED
      // inside the window — and the two legitimately differ.
      if((l.tags||[]).includes('Potential')){
        if(rep){ bucket(rep,null).potentialNow++; camps.forEach(c=>bucket(rep,c).potentialNow++); }
        camps.forEach(c=>byCamp[c].potentialNow++); team.potentialNow++;
        // Split those live Potentials by Close status: Fresh = not yet on Close
        // (still to push), Imported = already on Close. impNow + freshNow === potentialNow.
        const nowFld = isFreshOrigin ? 'freshNow' : 'impNow';
        if(rep){ bucket(rep,null)[nowFld]++; camps.forEach(c=>bucket(rep,c)[nowFld]++); }
        camps.forEach(c=>byCamp[c][nowFld]++); team[nowFld]++;
      }
      // Contacted leads the rep is HOLDING right now (tagged Contacted), independent
      // of the window — the headline "Contacted" metric. `contacted` above stays the
      // window flow (contacted in this period, by last-contact date).
      if(isDirectContacted(l)){
        if(rep){ bucket(rep,null).contactedNow++; camps.forEach(c=>bucket(rep,c).contactedNow++); }
        camps.forEach(c=>byCamp[c].contactedNow++); team.contactedNow++;
      }
      // Potentials are credited to WHOEVER tagged it, from the lead's timeline.
      (l.history||[]).forEach(e=>{
        if(!e || e.type!=='qualified' || !e.actor || !inW(e.ts)) return;
        const b=byRep[e.actor]||(byRep[e.actor]={_all:EMPTY()});
        b._all.potentials++;
        camps.forEach(c=>{ (b[c]||(b[c]=EMPTY())).potentials++; byCamp[c].potentials++; });
        team.potentials++;
      });
    });
    return {byRep,byCamp,team};
  }
  const S=React.useMemo(()=>buildStats(cur),[leads,cur.from,cur.to,campIds.join()]);
  const P=React.useMemo(()=>buildStats(prev),[leads,prev.from,prev.to,campIds.join()]);
  const get=(st,rep,camp)=>{ const r=st.byRep[rep]; if(!r) return EMPTY(); return (camp?r[camp]:r._all)||EMPTY(); };

  // Potentials tagged per rep per DAY — one pass, then the report's 7-day
  // sparkline and month heatmap both read from it (no re-scanning per day).
  // Three per-rep-per-day series in one pass, so the sparkline and the month
  // heatmap can answer more than "how many did they tag":
  //   pot       — Potential tagged that day, credited from the lead's timeline
  //   contacted — leads whose last-contact date IS that day
  //   sr        — leads pushed to SmartReach that day (stamped by importToSmartReach)
  const dailySeries=React.useMemo(()=>{
    const pot={}, contacted={}, sr={};
    const bump=(m,rep,d)=>{ if(!rep||!d) return; (m[rep]||(m[rep]={}))[d]=((m[rep]||{})[d]||0)+1; };
    leads.forEach(l=>{
      (l.history||[]).forEach(e=>{
        if(e && e.type==='qualified' && e.actor) bump(pot, e.actor, String(e.ts||'').slice(0,10));
      });
      const lc=String(l.lastContactDate||'').slice(0,10);
      if(lc && l.assignedTo) bump(contacted, l.assignedTo, lc);
      const sa=String(l.smartReachAt||'').slice(0,10);
      if(sa && l.assignedTo) bump(sr, l.assignedTo, sa);
    });
    return {pot,contacted,sr};
  },[leads]);
  const dailyPot=dailySeries.pot;
  const potOn=(rep,ymd)=>((dailyPot[rep]||{})[ymd]||0);
  const HEAT_SERIES=[
    {id:'pot',       label:'Potentials', tip:'Leads this rep tagged Potential on that day, from the lead timeline'},
    {id:'contacted', label:'Contacted',  tip:'Leads whose last-contact date is that day — how many they actually worked'},
    {id:'sr',        label:'SmartReach', tip:'Leads pushed to SmartReach that day. Only counts sends made through the dashboard.'},
  ];

  // ── Palette ────────────────────────────────────────────────
  // C = for LIGHT surfaces (cards, campaign rows, chips). These are the real
  // dashboard tokens, so they follow dark mode instead of sitting at a fixed
  // muted hex the way the ported design's palette did.
  const C={ ink:'var(--hero-bg)', good:'var(--success)', warn:'var(--warn)', bad:'var(--danger)', blue:'var(--accent)', violet:'var(--purple)' };
  // H = the same roles ON THE DARK HERO. The hero stays dark in light mode too,
  // so it can't use the tokens directly — these are the dashboard's dark-mode
  // values, which is exactly what the tokens resolve to on a dark surface.
  const H={ good:'#3FB950', warn:'#D29922', bad:'#F85149', blue:'#a6a6ff', violet:'#A371F7',
            label:'rgba(255,255,255,.55)', faint:'rgba(255,255,255,.45)', neutral:'rgba(255,255,255,.62)',
            line:'rgba(255,255,255,.12)', track:'rgba(255,255,255,.10)', chip:'rgba(255,255,255,.09)' };
  // Translucent tint of a campaign colour (works on light + dark backgrounds).
  const tint=(hex,a)=>{ const h=String(hex||'').replace('#',''); if(h.length!==6) return 'var(--bg)';
    const n=parseInt(h,16); return `rgba(${(n>>16)&255},${(n>>8)&255},${n&255},${a})`; };
  const pct=(n,d)=>d>0?Math.round((n/d)*100):0;
  const fmt=n=>Number(n||0).toLocaleString();
  const deltaOf=(a,b)=>{ const d=a-b; return {v:d, label:(d>0?'+':'')+d, fg:d>0?C.good:(d<0?C.bad:'var(--text-light)')}; };

  // The 4 live "holding right now" metrics for the campaign cards + rep grid.
  // These match what a rep sees in their own tabs; impNow+freshNow === potentialNow.
  const CARD_METRICS=[
    {id:'potentialNow', label:'Potential', short:'POT',   fg:C.good,   tip:'Leads tagged Potential and held right now — matches the reps’ Potential tab. Not limited to the date window.'},
    {id:'contactedNow', label:'Contacted', short:'CONT',  fg:C.blue,   tip:'Leads tagged Contacted and held right now — matches the reps’ Contacted tab. Not limited to the date window.'},
    {id:'impNow',       label:'Imported',  short:'IMP',   fg:C.violet, tip:'Of the Potentials held right now, how many are already on Close (came from an imported list).'},
    {id:'freshNow',     label:'Fresh',     short:'FRESH', fg:C.bad,    tip:'Of the Potentials held right now, how many are not yet on Close — the still-to-push queue.'},
  ];
  const shownMetrics=CARD_METRICS.filter(m=>metricsShown[m.id]);
  const shown=shownMetrics.length?shownMetrics:CARD_METRICS;   // never render an empty card
  const repGtc='46px 1fr '+shown.map(()=>'34px').join(' ');    // rep mini-grid columns follow the shown metrics

  const periodTag = period==='daily'
    ? (dayOffset===0?'TODAY':anchor.toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'}).toUpperCase())
    : (period==='weekly'?'WEEK TO '+anchor.toLocaleDateString(undefined,{month:'short',day:'numeric'}).toUpperCase()
                        :'30 DAYS TO '+anchor.toLocaleDateString(undefined,{month:'short',day:'numeric'}).toUpperCase());

  // ── Team hero ─────────────────────────────────────────────
  // A logged-in rep sees their OWN numbers only (not the team's): the hero,
  // campaign cards and rep grid all read the rep's own buckets. Admins see the team.
  const repB  = lockedRep ? (S.byRep[lockedRep]||{}) : null;
  const repBP = lockedRep ? (P.byRep[lockedRep]||{}) : null;
  const T  = lockedRep ? (repB._all||EMPTY())  : S.team;
  const TP = lockedRep ? (repBP._all||EMPTY()) : P.team;
  const heroDelta=deltaOf(T.potentials,TP.potentials);
  // The hero is dark even in light mode, so the delta can't use the light tokens.
  const heroDeltaFg = heroDelta.v>0 ? H.good : heroDelta.v<0 ? H.bad : H.label;
  const heroSplit=[
    {label:'CONTACTED', value:T.contacted, dot:H.good},
    {label:'PENDING',   value:T.pending,   dot:H.warn},
    {label:'TO WORK',   value:T.toWork,    dot:H.neutral},
  ];
  const heroBase=Math.max(1,T.contacted+T.pending+T.toWork);

  // ── Rep rows ──────────────────────────────────────────────
  const orderIdx=n=>{ const i=REP_ORDER.indexOf(n); return i<0?REP_ORDER.length+1:i; };
  const metricLabel={potentialNow:'POTENTIALS',assigned:'ASSIGNED',contactedNow:'CONTACTED'}[repMetric];
  const metricTip={
    potentialNow:'Leads this rep is holding as Potential right now — the same number they see in their own Potential tab. Not limited to the selected window.',
    assigned:'Everything that landed on this rep inside the selected window.',
    contactedNow:'Leads this rep has contacted (tagged Contacted) that they are holding right now. Not limited to the selected window.',
  }[repMetric];
  const periodWord = isCustom ? 'in this range' : period==='daily' ? (dayOffset===0?'today':'that day') : period==='weekly' ? 'this week' : 'this month';
  let repRows=reps.map(rep=>{
    const a=get(S,rep,null);
    const camps=campDefs.map(c=>{ const o=get(S,rep,c.id); return {...c, o}; });
    const maxCamp=Math.max(1,...camps.map(c=>c.o[repMetric]));
    return {rep, a, camps, maxCamp, sortVal:a[repMetric],
      role:(getProfile(rep).title||'').trim()||((config.users||[]).find(u=>u.name===rep&&u.role==='leadgen')?'Lead gen':'Sales rep')};
  });
  repRows.sort((x,y)=> sortMode==='name' ? x.rep.localeCompare(y.rep)
                     : sortMode==='low'  ? (x.sortVal-y.sortVal)||orderIdx(x.rep)-orderIdx(y.rep)
                     : sortMode==='top'  ? (y.sortVal-x.sortVal)||orderIdx(x.rep)-orderIdx(y.rep)
                     : orderIdx(x.rep)-orderIdx(y.rep));

  const pill=(on)=>({padding:'6px 14px',borderRadius:999,fontSize:12,fontWeight:700,cursor:'pointer',border:'none',fontFamily:'inherit',
    background:on?'var(--card)':'transparent', color:on?'var(--text)':'var(--text-dim)', boxShadow:on?'0 1px 2px rgba(0,0,0,.08)':'none'});
  const track={display:'flex',gap:4,background:'var(--bg)',border:'1px solid var(--border)',borderRadius:999,padding:4};
  const card={background:'var(--card)',border:'1px solid var(--border)',borderRadius:20,boxShadow:'0 1px 2px rgba(19,19,24,.05)'};
  const chipsOf=o=>[
    {label:'assigned', value:o.assigned,  fg:'var(--text-dim)', tip:'Everything that landed on the rep in this window, qualified or not — the raw intake, including untouched bulk-sheet imports'},
    {label:'imported', value:o.imported,  fg:C.blue,  tip:'POTENTIAL leads that came from an existing/imported list rather than being sourced'},
    {label:'contacted',value:o.contacted, fg:C.good,  tip:'Leads contacted in this window (by last-contact date)'},
    {label:'pending',  value:o.pending,   fg:C.warn,  tip:'Of the inflow, still awaiting qualification'},
    {label:'to work',  value:o.toWork,    fg:'var(--text-dim)', tip:'Currently Potential/HT and not yet contacted'},
    {label:'sourced',  value:o.sourced,   fg:C.violet,tip:'POTENTIAL leads the rep SOURCED fresh — judged at discovery, so it stays counted after the lead is pushed to Close'},
    {label:'fresh',    value:o.fresh,     fg:C.bad,   tip:'POTENTIAL leads not yet on Close — the still-to-push queue (empties as leads are pushed)'},
  ];

  // Lead sources this window: Sheet import vs Dashboard-sourced (scoped to viewer).
  const srcWinLeads = leads.filter(l=>{
    if(lockedRep && l.assignedTo!==lockedRep) return false;
    const d=toYmd(l.dateAssigned)||toYmd(l.addedAt);
    return !!d && d>=cur.from && d<=cur.to;
  });
  const srcScope = lockedRep ? leads.filter(l=>l.assignedTo===lockedRep) : leads;
  // Count only leads that actually became PRODUCTIVE — Potential/HT (now or ever)
  // or Contacted — so each source reflects the quality leads it produced, not raw
  // intake volume. Otherwise a giant untouched bulk sheet import dwarfs the real
  // sourced/scraped work even though none of those rows were ever qualified.
  const isProductiveLead = l => isQualifiedLead(l) || isContacted(l);
  const srcCount=(list,k)=>list.filter(l=>leadSource(l)===k && isProductiveLead(l)).length;
  // Three headline categories the user cares about + a muted 'other' residual.
  const srcCats=[
    {key:'import', label:'📄 Sheet / manual', color:'#3B82F6', w:srcCount(srcWinLeads,'import'),  a:srcCount(srcScope,'import')},
    {key:'pool',   label:'🗂 Lead pools',   color:'#8B5CF6', w:srcCount(srcWinLeads,'pool'),    a:srcCount(srcScope,'pool')},
    {key:'scraper',label:'🔎 Scraper',      color:'#14B8A6', w:srcCount(srcWinLeads,'scraper'), a:srcCount(srcScope,'scraper')},
  ];
  const srcOther=srcCount(srcWinLeads,'other');
  const atOther=srcCount(srcScope,'other');
  const srcAll=srcCats.reduce((s,c)=>s+c.w,0)+srcOther;
  const atAll=srcCats.reduce((s,c)=>s+c.a,0)+atOther;
  // Top contributors for a source (by who scraped/sourced each lead) in the window.
  // Only CURRENT roster reps — excludes people who've left (e.g. Pen/Mica) whose old
  // leads still carry their scrapedBy, and the 'Make Scraper' bot. Shows everyone on
  // the roster who actually contributed (no fixed top-N cap), biggest first.
  const contribRoster=new Set(config.salesReps||[]);
  const topContributors=(list,k)=>{
    const m={};
    list.filter(l=>leadSource(l)===k && isProductiveLead(l)).forEach(l=>{ const who=(l.scrapedBy||'').trim(); if(!who||!contribRoster.has(who)) return; m[who]=(m[who]||0)+1; });
    return Object.entries(m).map(([name,count])=>({name,count})).sort((a,b)=>b.count-a.count);
  };

  return (
    <div className="home-content" style={{fontFamily:SG,color:'var(--text)',padding:'22px 24px 60px'}}>
      <div style={{width:'100%',maxWidth:1320,margin:'0 auto'}}>

        {/* ── Header: title + day nav + period ── */}
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:16,flexWrap:'wrap',marginBottom:20}}>
          <div>
            <h1 style={{fontFamily:SG,fontSize:22,fontWeight:800,letterSpacing:'-.02em',margin:0}}>KPI</h1>
            <div style={{fontSize:11.5,color:'var(--text-dim)',marginTop:2}}>{campDefs.map(c=>c.label).join(' · ')||'No campaigns'}</div>
          </div>
          <div style={{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}}>
            {period==='custom' ? (
              // From → To range picker (e.g. Jul 16 → Aug 20). Explicit From/To
              // labels because two bare native date boxes weren't obvious as a range.
              <div style={{display:'flex',alignItems:'center',gap:7,background:'var(--card)',border:'1px solid var(--border)',borderRadius:999,padding:'4px 12px'}}>
                <span style={{fontSize:9.5,fontWeight:800,letterSpacing:'.06em',color:'var(--text-light)'}}>FROM</span>
                <input type="date" value={(range&&range.from)||''} max={ymdLocal(today)} title="Start date"
                  onChange={e=>setRange(r=>({from:e.target.value, to:(r&&r.to)||e.target.value}))}
                  style={{border:0,outline:0,background:'transparent',fontFamily:MONO,fontSize:12.5,fontWeight:600,color:'var(--text)',width:124,cursor:'pointer'}}/>
                <span style={{color:'var(--text-dim)',fontSize:13,fontWeight:700}}>→</span>
                <span style={{fontSize:9.5,fontWeight:800,letterSpacing:'.06em',color:'var(--text-light)'}}>TO</span>
                <input type="date" value={(range&&range.to)||''} min={(range&&range.from)||''} max={ymdLocal(today)} title="End date"
                  onChange={e=>setRange(r=>({from:(r&&r.from)||e.target.value, to:e.target.value}))}
                  style={{border:0,outline:0,background:'transparent',fontFamily:MONO,fontSize:12.5,fontWeight:600,color:'var(--text)',width:124,cursor:'pointer'}}/>
              </div>
            ) : (
              <div style={{display:'flex',alignItems:'center',gap:6,background:'var(--card)',border:'1px solid var(--border)',borderRadius:999,padding:'4px 6px 4px 10px'}}>
                <button onClick={()=>setDayOffset(o=>o-1)} title="Previous"
                  style={{width:26,height:26,borderRadius:999,border:'none',background:'transparent',cursor:'pointer',color:'var(--text-dim)',fontSize:14,lineHeight:1}}>‹</button>
                <input type="date" value={dayStr} max={ymdLocal(today)}
                  onChange={e=>{ if(!e.target.value) return; const p=new Date(e.target.value+'T00:00:00'); setDayOffset(Math.min(0,Math.round((p-today)/86400000))); }}
                  style={{border:0,outline:0,background:'transparent',fontFamily:MONO,fontSize:12.5,fontWeight:600,color:'var(--text)',width:132,cursor:'pointer',textAlign:'center'}}/>
                <button onClick={()=>setDayOffset(o=>Math.min(0,o+1))} disabled={atToday} title="Next"
                  style={{width:26,height:26,borderRadius:999,border:'none',background:'transparent',cursor:atToday?'default':'pointer',color:'var(--text-dim)',fontSize:14,lineHeight:1,opacity:atToday?.35:1}}>›</button>
                <button onClick={()=>setDayOffset(0)} disabled={atToday}
                  style={{padding:'5px 12px',borderRadius:999,fontSize:11,fontWeight:700,cursor:atToday?'default':'pointer',border:'none',fontFamily:'inherit',
                    color:atToday?'var(--text-light)':'#fff', background:atToday?'var(--bg)':C.ink, opacity:atToday?.6:1}}>Today</button>
              </div>
            )}
            <div style={track}>
              {HOME_PERIODS.map(p=>(
                <button key={p.id} onClick={()=>setPeriod(p.id)} style={pill(period===p.id)}>{p.label}</button>
              ))}
              {/* Custom range — seeds a sensible last-30-days span on first entry. */}
              <button onClick={()=>{ setPeriod('custom'); setRange(r=>r||{from:win(anchor,30).from, to:ymdLocal(today)}); }} style={pill(period==='custom')} title="Pick a specific date range">Custom</button>
            </div>
            {/* Metrics dropdown — choose which of the 4 live metrics the campaign cards + rep grid show */}
            <div style={{position:'relative'}}>
              <button onClick={()=>setMetricMenuOpen(o=>!o)} title="Choose which metrics to show on the campaign cards and rep grid"
                style={{...pill(false),border:'1px solid var(--border)',display:'inline-flex',alignItems:'center',gap:7}}>
                📊 Metrics · {shown.length}/4 <span style={{fontSize:9}}>▾</span>
              </button>
              {metricMenuOpen && <>
                <div onClick={()=>setMetricMenuOpen(false)} style={{position:'fixed',inset:0,zIndex:40}}/>
                <div style={{position:'absolute',top:'calc(100% + 6px)',right:0,zIndex:41,background:'var(--card)',border:'1px solid var(--border)',borderRadius:12,boxShadow:'0 12px 30px -8px rgba(0,0,0,.35)',padding:8,minWidth:186}}>
                  <div style={{fontSize:9.5,fontWeight:700,letterSpacing:'.08em',color:'var(--text-light)',padding:'4px 8px 6px'}}>SHOW METRICS</div>
                  {CARD_METRICS.map(m=>{ const on=!!metricsShown[m.id]; return (
                    <label key={m.id} style={{display:'flex',alignItems:'center',gap:9,padding:'7px 8px',borderRadius:8,cursor:'pointer',fontSize:12.5,fontWeight:600}}>
                      <input type="checkbox" checked={on} onChange={()=>setMetricsShown(s=>({...s,[m.id]:!s[m.id]}))} style={{accentColor:m.fg,cursor:'pointer'}}/>
                      <span style={{width:8,height:8,borderRadius:999,background:m.fg}}/>
                      <span>{m.label}</span>
                    </label>
                  );})}
                </div>
              </>}
            </div>
          </div>
        </div>

        {/* ── Lead sources: sheet import · lead pools · scraper ── */}
        {atAll>0 && (
          <div style={{...card,padding:'16px 18px',marginBottom:16}}>
            <div style={{display:'flex',alignItems:'flex-end',justifyContent:'space-between',gap:16,flexWrap:'wrap'}}>
              <div>
                <div style={{fontSize:11,fontWeight:800,letterSpacing:'.06em',color:'var(--text-dim)'}}>LEAD SOURCES · {periodWord}</div>
                <div style={{fontSize:11.5,color:'var(--text-light)',marginTop:2}}>{srcAll>0 ? `${fmt(srcAll)} potential/contacted lead${srcAll!==1?'s':''} ${periodWord} — by where they came from` : `No potential/contacted leads ${periodWord}`}</div>
              </div>
              {srcAll>0 && <div style={{display:'flex',gap:22,flexWrap:'wrap'}}>
                {srcCats.map(c=>(
                  <div key={c.key} style={{textAlign:'right'}}>
                    <div style={{fontSize:26,fontWeight:800,fontFamily:MONO,lineHeight:1,color:c.color}}>{fmt(c.w)}</div>
                    <div style={{fontSize:11,fontWeight:700,color:'var(--text-dim)',marginTop:4,whiteSpace:'nowrap'}}>{c.label} <span style={{color:'var(--text-light)',fontWeight:600}}>· {Math.round(c.w/srcAll*100)}%</span></div>
                  </div>
                ))}
                {srcOther>0 && <div style={{textAlign:'right'}} title="Leads with no provenance signal (e.g. loaded straight from Close)">
                  <div style={{fontSize:26,fontWeight:800,fontFamily:MONO,lineHeight:1,color:'var(--text-dim)'}}>{fmt(srcOther)}</div>
                  <div style={{fontSize:11,fontWeight:700,color:'var(--text-light)',marginTop:4}}>Other</div>
                </div>}
              </div>}
            </div>
            {srcAll>0 && <div style={{display:'flex',height:8,borderRadius:999,overflow:'hidden',background:'var(--bg)',gap:2,marginTop:14}}>
              {srcCats.map(c=><div key={c.key} style={{background:c.color,width:pct(c.w,srcAll)+'%'}} title={`${c.label}: ${c.w}`}/>)}
              <div style={{background:'var(--border)',width:pct(srcOther,srcAll)+'%'}} title={`Other: ${srcOther}`}/>
            </div>}
            {/* Top contributors per source — admin-only, opt-in reveal. Ranks reps by
                who scraped/sourced each lead in the window. */}
            {isAdmin && srcAll>0 && (
              <button onClick={()=>setShowContrib(v=>!v)}
                style={{display:'inline-flex',alignItems:'center',gap:6,marginTop:12,background:'none',border:'none',padding:0,cursor:'pointer',fontFamily:'inherit',fontSize:11.5,fontWeight:700,color:'var(--accent)'}}>
                <span style={{fontSize:9,transform:showContrib?'rotate(90deg)':'none',transition:'transform .18s',display:'inline-block'}}>▶</span>
                {showContrib?'Hide top contributors':'Top contributors'}
              </button>
            )}
            {isAdmin && srcAll>0 && showContrib && (
              <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:14,marginTop:12}}>
                {srcCats.map(c=>{
                  const top=topContributors(srcWinLeads,c.key);
                  return (
                    <div key={c.key} style={{background:'var(--bg)',border:'1px solid var(--border)',borderRadius:12,padding:'11px 13px'}}>
                      <div style={{fontSize:10.5,fontWeight:800,letterSpacing:'.04em',color:c.color,marginBottom:8,textTransform:'uppercase'}}>{c.label.replace(/^[^ ]+ /,'')} <span style={{color:'var(--text-light)',fontWeight:700}}>· {fmt(c.w)}</span></div>
                      {top.length ? top.map((t,i)=>(
                        <div key={t.name} style={{display:'flex',alignItems:'center',gap:8,marginTop:i?7:0}}>
                          <span style={{fontSize:10,fontWeight:800,color:i===0?c.color:'var(--text-light)',width:12,textAlign:'center',fontVariantNumeric:'tabular-nums'}}>{i+1}</span>
                          <RepAvatar rep={t.name} config={config} size={20}/>
                          <span style={{fontSize:12.5,fontWeight:i===0?800:600,color:'var(--text)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{t.name}</span>
                          <span style={{marginLeft:'auto',fontSize:12.5,fontWeight:800,fontVariantNumeric:'tabular-nums',color:'var(--text-dim)'}}>{fmt(t.count)}</span>
                        </div>
                      )) : <div style={{fontSize:11.5,color:'var(--text-light)'}}>No leads {periodWord}</div>}
                    </div>
                  );
                })}
              </div>
            )}
            {/* all-time total across every current lead */}
            <div style={{marginTop:srcAll>0?14:10,paddingTop:12,borderTop:'1px solid var(--border)',fontSize:11.5,color:'var(--text-light)',display:'flex',gap:16,flexWrap:'wrap',alignItems:'center'}}>
              <span style={{fontWeight:800,letterSpacing:'.05em',color:'var(--text-dim)',fontSize:10.5}}>ALL-TIME</span>
              {srcCats.map(c=><span key={c.key}><b style={{color:c.color}}>{fmt(c.a)}</b> {c.label.replace(/^[^ ]+ /,'')}</span>)}
              {atOther>0 && <span><b style={{color:'var(--text-dim)'}}>{fmt(atOther)}</b> other</span>}
              <span style={{marginLeft:'auto',color:'var(--text-light)'}}>{fmt(atAll)} total potential/contacted</span>
            </div>
          </div>
        )}

        {/* ── Campaign cards ── (the team "Potentials tagged" hero card was removed
            2026-10-20 at the user's request; the campaign cards now take the full row) */}
        <div style={{display:'grid',gridTemplateColumns:'minmax(0,1fr)',gap:16,marginBottom:16}} className="lp-top">
          {/* campaign cards */}
          <div style={{display:'grid',gridTemplateColumns:`repeat(${Math.max(1,Math.min(4,campDefs.length))}, minmax(0,1fr))`,gap:16}} className="lp-camps">
            {campDefs.map(c=>{
              const o=(lockedRep?repB[c.id]:S.byCamp[c.id])||EMPTY(), po=(lockedRep?repBP[c.id]:P.byCamp[c.id])||EMPTY();
              const d=deltaOf(o.potentials,po.potentials);
              const base=Math.max(1,o.contacted+o.pending+o.toWork);
              return (
                <div key={c.id} style={{...card,padding:'18px 18px 16px',display:'flex',flexDirection:'column',justifyContent:'space-between'}}>
                  <div>
                    <div style={{display:'inline-flex',alignItems:'center',gap:8,padding:c.logo?'4px 12px 4px 6px':'5px 11px 5px 8px',borderRadius:999,background:tint(c.color,.12)}}>
                      {c.logo
                        ? <img src={c.logo} alt={c.label} style={{width:18,height:18,borderRadius:5,objectFit:'contain',display:'block'}}/>
                        : <span style={{width:8,height:8,borderRadius:999,background:c.color}}/>}
                      <span style={{fontSize:10.5,fontWeight:800,letterSpacing:'.04em',color:c.color}}>{c.label}</span>
                    </div>
                    <div style={{fontFamily:SG,fontSize:34,fontWeight:800,letterSpacing:'-.035em',lineHeight:1,marginTop:14,fontVariantNumeric:'tabular-nums'}}>{fmt(o.potentials)}</div>
                    <div style={{marginTop:5}}>
                      <div style={{fontSize:10.5,fontWeight:700,letterSpacing:'.07em',color:'var(--text-dim)'}} title={`Tagged Potential in ${c.label} inside this window. The team is holding ${fmt(o.potentialNow)} Potential lead(s) in this campaign right now.`}>POTENTIALS TAGGED</div>
                      <div style={{fontSize:10,fontWeight:700,fontFamily:MONO,color:d.fg,marginTop:3}}>{d.label} vs prev</div>
                    </div>
                  </div>
                  <div style={{marginTop:16}}>
                    <div style={{display:'flex',height:7,borderRadius:999,overflow:'hidden',background:'var(--bg)',gap:2}}>
                      <div style={{background:C.good,width:pct(o.contacted,base)+'%'}}/>
                      <div style={{background:C.warn,width:pct(o.pending,base)+'%'}}/>
                      <div style={{background:'var(--border)',width:pct(o.toWork,base)+'%'}}/>
                    </div>
                    <div style={{display:'flex',flexDirection:'column',marginTop:10}}>
                      {shown.map(m=>(
                        <div key={m.id} title={m.tip||''} style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,padding:'5px 0',borderTop:'1px solid var(--border)'}}>
                          <span style={{display:'flex',alignItems:'center',gap:7}}>
                            <span style={{width:6,height:6,borderRadius:999,background:m.fg}}/>
                            <span style={{fontSize:10.5,fontWeight:600,color:'var(--text-dim)'}}>{m.label}</span>
                          </span>
                          <span style={{fontSize:12.5,fontWeight:700,fontFamily:MONO,color:m.fg}}>{fmt(o[m.id])}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}
            {campDefs.length===0 && <div style={{...card,padding:20,color:'var(--text-dim)'}}>No campaigns configured.</div>}
          </div>
        </div>

        {/* Rep comparison grid — admins only. A rep's own Home shows just their
            hero + campaign cards above; the single-card grid was redundant. */}
        {!lockedRep && <React.Fragment>
        {/* ── Rep controls ── */}
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:14,flexWrap:'wrap',margin:'26px 0 12px'}}>
          <div>
            <div style={{fontFamily:SG,fontSize:16,fontWeight:800,letterSpacing:'-.02em'}}>Reps · {repRows.length}</div>
            <div style={{fontSize:11.5,color:'var(--text-dim)',marginTop:2}}>
              {repMetric==='potentialNow'
                ? `Potential leads each rep is holding right now · +N ${periodWord} is what they tagged in the window`
                : repMetric==='contactedNow'
                ? `Contacted leads each rep is holding right now (not limited to ${periodWord})`
                : `Showing ${metricLabel.toLowerCase()} in this window`} · click a rep to open their dashboard
            </div>
          </div>
          <div style={{display:'flex',alignItems:'center',gap:9,flexWrap:'wrap'}}>
            <span style={{fontSize:9.5,fontWeight:700,letterSpacing:'.1em',color:'var(--text-light)'}}>BAR</span>
            <div style={track}>
              {[{id:'potentialNow',label:'Potentials'},{id:'assigned',label:'Assigned'},{id:'contactedNow',label:'Contacted'}].map(m=>(
                <button key={m.id} onClick={()=>setRepMetric(m.id)} style={pill(repMetric===m.id)}>{m.label}</button>
              ))}
            </div>
            <span style={{width:1,height:16,background:'var(--border)',margin:'0 3px'}}/>
            <span style={{fontSize:9.5,fontWeight:700,letterSpacing:'.1em',color:'var(--text-light)'}}>SORT</span>
            <div style={track}>
              {[{id:'team',label:'Team'},{id:'top',label:'Top'},{id:'low',label:'Low'},{id:'name',label:'A–Z'}].map(s=>(
                <button key={s.id} onClick={()=>setSortMode(s.id)} style={pill(sortMode===s.id)}>{s.label}</button>
              ))}
            </div>
          </div>
        </div>

        {/* ── Rep cards — whole card opens that rep's dashboard ── */}
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(300px,1fr))',gap:16}}>
          {repRows.length===0 && <div style={{...card,padding:20,color:'var(--text-dim)'}}>No sales reps configured.</div>}
          {repRows.map(r=>{
            const canOpen=!!onOpenRep;
            const rc=(config.repColors||{})[r.rep]||'#5b5bd6';
            return (
              <div key={r.rep} className="lp-rep" onClick={()=>setDetail(r.rep)}
                title={`See ${r.rep}'s performance report`}
                style={{...card,padding:'18px 20px 16px',cursor:'pointer'}}>
                <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12}}>
                  {/* The PROFILE is the dashboard shortcut; the rest of the card
                      opens the performance report. */}
                  <div className="lp-profile" onClick={canOpen?e=>{e.stopPropagation();onOpenRep(r.rep);}:undefined}
                    title={canOpen?`Go to ${r.rep}'s dashboard`:undefined}
                    style={{display:'flex',alignItems:'center',gap:11,minWidth:0,cursor:canOpen?'pointer':'default',borderRadius:12,padding:'4px 8px 4px 4px',margin:'-4px 0 -4px -4px'}}>
                    <RepAvatar rep={r.rep} config={config} size={38}/>
                    <div style={{minWidth:0}}>
                      <div style={{fontSize:14,fontWeight:800,letterSpacing:'-.015em',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{r.rep}</div>
                      <div style={{fontSize:11,color:'var(--text-dim)',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{r.role}</div>
                    </div>
                  </div>
                  <div style={{textAlign:'right',flexShrink:0}}>
                    <div style={{fontFamily:SG,fontSize:24,fontWeight:800,letterSpacing:'-.03em',lineHeight:1,fontVariantNumeric:'tabular-nums'}}
                      title={metricTip}>{fmt(r.a[repMetric])}</div>
                    <div style={{fontSize:9,fontWeight:700,letterSpacing:'.08em',color:'var(--text-dim)',marginTop:3}}>{metricLabel}</div>
                    {repMetric==='potentialNow' && (
                      <div style={{fontSize:9.5,color:'var(--text-light)',marginTop:3,whiteSpace:'nowrap'}}
                        title={`${r.rep} tagged ${fmt(r.a.potentials)} lead(s) Potential in this window`}>
                        +{fmt(r.a.potentials)} {periodWord}
                      </div>
                    )}
                  </div>
                </div>

                <div style={{display:'flex',flexDirection:'column',gap:7,margin:'16px 0 14px'}}>
                  {/* CONT is the leads this rep actually contacted in that campaign
                      for the selected day — the day's worked potentials. */}
                  <div style={{display:'grid',gridTemplateColumns:repGtc,gap:6,fontSize:8,fontWeight:700,letterSpacing:'.08em',color:'var(--text-light)'}}>
                    <span/><span/>
                    {shown.map(m=><span key={m.id} style={{textAlign:'right'}} title={m.tip}>{m.short}</span>)}
                  </div>
                  {r.camps.map(c=>{
                    const v=c.o[repMetric];
                    return (
                      <div key={c.id} style={{display:'grid',gridTemplateColumns:repGtc,gap:6,alignItems:'center'}}
                        title={`${c.label} · holding ${fmt(c.o.potentialNow)} Potential now (${fmt(c.o.impNow)} imported / ${fmt(c.o.freshNow)} fresh) · contacted ${fmt(c.o.contactedNow)} now · tagged ${fmt(c.o.potentials)} ${periodWord}`}>
                        <span style={{fontSize:9.5,fontWeight:800,letterSpacing:'.05em',color:c.color,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{c.label}</span>
                        <span style={{height:6,borderRadius:999,background:'var(--bg)',overflow:'hidden',display:'block'}}>
                          <span style={{display:'block',height:'100%',borderRadius:999,background:c.color,width:Math.max(2,pct(v,r.maxCamp))+'%'}}/>
                        </span>
                        {shown.map(m=><span key={m.id} style={{textAlign:'right',fontSize:11.5,fontWeight:700,fontFamily:MONO,color:c.o[m.id]?m.fg:'var(--text-light)'}}>{fmt(c.o[m.id])}</span>)}
                      </div>
                    );
                  })}
                </div>

                <div style={{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:6,paddingTop:12,borderTop:'1px solid var(--border)'}}>
                  {shown.map(m=>(
                    <div key={m.id} title={m.tip||''} style={{display:'flex',alignItems:'baseline',justifyContent:'space-between',gap:6,padding:'4px 9px',borderRadius:9,background:'var(--bg)'}}>
                      <span style={{fontSize:9.5,fontWeight:600,color:'var(--text-dim)'}}>{m.label}</span>
                      <span style={{fontSize:10.5,fontWeight:700,fontFamily:MONO,color:m.fg}}>{fmt(r.a[m.id])}</span>
                    </div>
                  ))}
                </div>

                <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,marginTop:11,fontSize:11,fontWeight:600,color:'var(--text-dim)'}}>
                  {canOpen ? <span style={{fontSize:10.5,color:'var(--text-light)'}}>Tap the name for their dashboard</span> : <span/>}
                  <span style={{display:'flex',alignItems:'center',gap:5}}>View details <span style={{fontSize:13}}>›</span></span>
                </div>
              </div>
            );
          })}
        </div>
        </React.Fragment>}

        <div style={{marginTop:20,fontSize:10.5,fontFamily:MONO,color:'var(--text-light)'}}>
          {cur.from===cur.to?cur.from:`${cur.from} → ${cur.to}`} · Potential / Contacted / Imported / Fresh = what each rep is HOLDING right now (matches their tabs), not limited to this window · Imported + Fresh = Potential, split by Close status · the big campaign number (“potentials tagged”) is still activity inside the window
        </div>
      </div>

      {/* ── Performance report (slide-over) ── */}
      {detail && (()=>{
        const a=get(S,detail,null), pa=get(P,detail,null);
        const d=deltaOf(a.potentials,pa.potentials);
        const isLG=(config.users||[]).some(u=>u.name===detail&&u.role==='leadgen');
        const role=(getProfile(detail).title||'').trim()||(isLG?'Lead gen':'Sales rep');
        const tiles=[
          {label:'POTENTIALS NOW',value:a.potentialNow, fg:'var(--text)', tip:'Potential leads this rep is holding right now — the same number they see in their own Potential tab. Not limited to the selected window.'},
          {label:'ASSIGNED',  value:a.assigned,  fg:'var(--text-dim)', tip:'Everything that landed on this rep in the window, qualified or not — the raw intake, including untouched bulk-sheet imports'},
          {label:'IMPORTED',  value:a.imported,  fg:C.blue,   tip:'POTENTIAL leads that came from an existing/imported list rather than being sourced'},
          {label:'SOURCED',   value:a.sourced,   fg:C.violet, tip:'POTENTIAL leads sourced fresh by this rep — judged at discovery, so pushing to Close keeps the credit'},
          {label:'FRESH',     value:a.fresh,     fg:C.bad,    tip:'POTENTIAL leads not yet on Close — still to push'},
          {label:'TAGGED',    value:a.potentials,fg:'var(--text)', tip:'How many leads this rep tagged Potential INSIDE the selected window — the activity number, not the holdings'},
          {label:'CONTACTED', value:a.contacted, fg:C.good,   tip:'Contacted in this window (by last-contact date)'},
          {label:'TO WORK',   value:a.toWork,    fg:'var(--text-dim)', tip:'Currently Potential/HT and not yet contacted'},
        ];
        // The sparkline and heatmap read whichever series is selected, so the same
        // calendar can answer "how many did they tag / contact / send" per day.
        const onDay=(ymd)=>(((dailySeries[heatSeries]||{})[detail]||{})[ymd]||0);
        const seriesMeta=HEAT_SERIES.find(s=>s.id===heatSeries)||HEAT_SERIES[0];
        // last 7 days ending on the anchor day
        const hist=[]; for(let i=6;i>=0;i--){ const dt=new Date(anchor); dt.setDate(dt.getDate()-i); const k=ymdLocal(dt);
          hist.push({key:k, v:onDay(k), lab:dt.toLocaleDateString(undefined,{weekday:'narrow'})}); }
        const hmax=Math.max(1,...hist.map(h=>h.v));
        const avg=Math.round(hist.reduce((n,h)=>n+h.v,0)/7);
        // month heatmap — navigable month (heatMonthOffset from today's month); the
        // selected-day highlight still follows the board anchor.
        const hm=new Date(today.getFullYear(),today.getMonth()+heatMonthOffset,1);
        const first=new Date(hm.getFullYear(),hm.getMonth(),1);
        const daysIn=new Date(hm.getFullYear(),hm.getMonth()+1,0).getDate();
        const cells=[]; for(let b=0;b<first.getDay();b++) cells.push(null);
        let cmax=1; for(let n=1;n<=daysIn;n++){ const k=ymdLocal(new Date(hm.getFullYear(),hm.getMonth(),n)); cmax=Math.max(cmax,onDay(k)); }
        for(let n=1;n<=daysIn;n++){ const dt=new Date(hm.getFullYear(),hm.getMonth(),n); const k=ymdLocal(dt);
          cells.push({n, key:k, v:onDay(k), future:k>ymdLocal(today), sel:k===ymdLocal(anchor)}); }
        return (
          <div style={{position:'fixed',inset:0,zIndex:60}}>
            <div onClick={()=>setDetail('')} style={{position:'absolute',inset:0,background:'rgba(19,19,24,.4)'}}/>
            <div style={{position:'absolute',top:0,right:0,bottom:0,width:520,maxWidth:'96vw',background:'var(--bg)',overflowY:'auto',boxShadow:'-12px 0 40px rgba(0,0,0,.18)'}}>
              {/* header */}
              <div style={{background:C.ink,color:'#fff',padding:'20px 22px',display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,position:'sticky',top:0,zIndex:1}}>
                <div style={{display:'flex',alignItems:'center',gap:12,minWidth:0}}>
                  <RepAvatar rep={detail} config={config} size={42}/>
                  <div style={{minWidth:0}}>
                    <div style={{fontFamily:SG,fontSize:18,fontWeight:800,letterSpacing:'-.02em'}}>{detail}</div>
                    <div style={{fontSize:11.5,color:H.label}}>{role} · {periodTag}</div>
                  </div>
                </div>
                <div style={{display:'flex',alignItems:'center',gap:8}}>
                  {onOpenRep && allReps.includes(detail) && (
                    <button onClick={()=>{const w=detail;setDetail('');onOpenRep(w);}}
                      style={{border:'1px solid rgba(255,255,255,.22)',background:'rgba(255,255,255,.1)',color:'#fff',borderRadius:9,padding:'7px 12px',fontSize:12,fontWeight:700,cursor:'pointer',fontFamily:'inherit',whiteSpace:'nowrap'}}>
                      Dashboard →</button>
                  )}
                  <button onClick={()=>setDetail('')} title="Close"
                    style={{width:30,height:30,borderRadius:9,border:'1px solid rgba(255,255,255,.18)',background:'transparent',color:H.neutral,fontSize:14,cursor:'pointer',lineHeight:1}}>✕</button>
                </div>
              </div>

              <div style={{padding:'18px 22px 40px'}}>
                {/* headline + delta */}
                <div style={{display:'flex',alignItems:'flex-end',gap:10,marginBottom:14}}>
                  <div style={{fontFamily:SG,fontSize:34,fontWeight:800,letterSpacing:'-.03em',lineHeight:1,fontVariantNumeric:'tabular-nums'}}>{fmt(a.potentials)}</div>
                  <div style={{fontSize:11.5,color:'var(--text-dim)',marginBottom:3}}>potentials tagged · <span style={{color:d.fg,fontWeight:700}}>{d.label} vs prev</span></div>
                </div>

                {/* tiles */}
                <div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:8}}>
                  {tiles.map(t=>(
                    <div key={t.label} title={t.tip||''} style={{...card,padding:'11px 12px'}}>
                      <div style={{fontFamily:MONO,fontSize:18,fontWeight:700,color:t.fg,fontVariantNumeric:'tabular-nums'}}>{fmt(t.value)}</div>
                      <div style={{fontSize:9.5,fontWeight:700,letterSpacing:'.07em',color:'var(--text-light)',marginTop:3}}>{t.label}</div>
                    </div>
                  ))}
                </div>

                {/* by campaign */}
                <div style={{fontSize:10,fontWeight:800,letterSpacing:'.1em',color:'var(--text-light)',margin:'22px 0 9px'}}>BY CAMPAIGN</div>
                <div style={{display:'flex',flexDirection:'column',gap:9}}>
                  {campDefs.map(c=>{
                    const o=get(S,detail,c.id); const base=Math.max(1,o.contacted+o.pending+o.toWork);
                    return (
                      <div key={c.id} style={{...card,padding:'13px 14px'}}>
                        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,marginBottom:10}}>
                          <span style={{display:'flex',alignItems:'center',gap:7}}>
                            <span style={{width:8,height:8,borderRadius:999,background:c.color}}/>
                            <span style={{fontSize:11.5,fontWeight:800,letterSpacing:'.04em',color:c.color}}>{c.label}</span>
                          </span>
                          {/* Deliberately NOT a percentage: tagged-in-window and
                              assigned-in-window are different populations, so a rep
                              working a backlog produced readings like "160%". */}
                          <span style={{fontSize:10.5,color:'var(--text-dim)'}}
                            title={`Tagged ${fmt(o.potentials)} Potential ${periodWord}; ${fmt(o.assigned)} lead(s) were assigned to them in the same window. A rep working through a backlog can tag more than they were given.`}>
                            {fmt(o.potentials)} tagged · {fmt(o.assigned)} assigned
                          </span>
                        </div>
                        <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:8,marginBottom:9}}>
                          {[{l:'POT NOW',v:o.potentialNow,fg:'var(--text)'},{l:'ASSIGNED',v:o.assigned,fg:'var(--text-dim)'},{l:'IMPORTED',v:o.imported,fg:C.blue},{l:'FRESH',v:o.fresh,fg:C.bad}].map(x=>(
                            <div key={x.l}>
                              <div style={{fontSize:9,fontWeight:700,letterSpacing:'.07em',color:'var(--text-light)'}}>{x.l}</div>
                              <div style={{fontFamily:MONO,fontSize:14,fontWeight:700,color:x.fg,marginTop:2}}>{fmt(x.v)}</div>
                            </div>
                          ))}
                        </div>
                        <div style={{display:'flex',height:6,borderRadius:999,overflow:'hidden',background:'var(--bg)',gap:2}}>
                          <div style={{background:C.good,width:pct(o.contacted,base)+'%'}}/>
                          <div style={{background:C.warn,width:pct(o.pending,base)+'%'}}/>
                          <div style={{background:'var(--border)',width:pct(o.toWork,base)+'%'}}/>
                        </div>
                        <div style={{display:'flex',gap:14,marginTop:8,fontSize:10.5,color:'var(--text-dim)'}}>
                          <span>cont <b style={{fontFamily:MONO,color:C.good}}>{fmt(o.contacted)}</b></span>
                          <span>pend <b style={{fontFamily:MONO,color:C.warn}}>{fmt(o.pending)}</b></span>
                          <span>to work <b style={{fontFamily:MONO,color:'var(--text)'}}>{fmt(o.toWork)}</b></span>
                        </div>
                      </div>
                    );
                  })}
                  {campDefs.length===0 && <div style={{...card,padding:14,color:'var(--text-dim)',fontSize:12}}>No campaigns configured.</div>}
                </div>

                {/* last 7 days — switchable series, so the same calendar can be
                    read back as tagged / contacted / sent to SmartReach per day */}
                <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,flexWrap:'wrap',margin:'22px 0 9px'}}>
                  <div style={track}>
                    {HEAT_SERIES.map(s=>(
                      <button key={s.id} onClick={()=>setHeatSeries(s.id)} style={{...pill(heatSeries===s.id),fontSize:11,padding:'5px 11px'}} title={s.tip}>{s.label}</button>
                    ))}
                  </div>
                  <span style={{fontSize:10.5,color:'var(--text-dim)',fontFamily:MONO}}>avg {avg}/day</span>
                </div>
                <div style={{fontSize:10,fontWeight:800,letterSpacing:'.1em',color:'var(--text-light)',marginBottom:7}}>
                  {seriesMeta.label.toUpperCase()} · LAST 7 DAYS
                </div>
                <div style={{...card,padding:'14px 14px 10px',display:'flex',alignItems:'flex-end',justifyContent:'space-between',gap:6,height:118}}>
                  {hist.map(h=>(
                    <div key={h.key} style={{flex:1,display:'flex',flexDirection:'column',alignItems:'center',gap:5,height:'100%',justifyContent:'flex-end'}} title={`${h.key}: ${h.v}`}>
                      <span style={{fontSize:10,fontFamily:MONO,color:'var(--text-dim)'}}>{h.v}</span>
                      <span style={{width:'100%',maxWidth:26,borderRadius:6,background:h.key===ymdLocal(anchor)?C.ink:'var(--border)',
                        height:Math.max(4,Math.round((h.v/hmax)*62))+'px',display:'block'}}/>
                      <span style={{fontSize:9.5,color:'var(--text-light)'}}>{h.lab}</span>
                    </div>
                  ))}
                </div>

                {/* month heatmap */}
                <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,margin:'22px 0 9px'}}>
                  <span style={{display:'flex',alignItems:'center',gap:6}}>
                    <button onClick={()=>setHeatMonthOffset(m=>m-1)} title="Previous month"
                      style={{border:'1px solid var(--border)',background:'var(--card)',color:'var(--text)',borderRadius:6,width:22,height:22,fontSize:14,lineHeight:1,cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',padding:0}}>‹</button>
                    <span style={{fontSize:10,fontWeight:800,letterSpacing:'.1em',color:'var(--text-light)',minWidth:150,textAlign:'center'}}>
                      {hm.toLocaleDateString(undefined,{month:'long',year:'numeric'}).toUpperCase()} · {seriesMeta.label.toUpperCase()}
                    </span>
                    <button onClick={()=>setHeatMonthOffset(m=>Math.min(0,m+1))} disabled={heatMonthOffset>=0} title="Next month"
                      style={{border:'1px solid var(--border)',background:'var(--card)',color:heatMonthOffset>=0?'var(--text-light)':'var(--text)',borderRadius:6,width:22,height:22,fontSize:14,lineHeight:1,cursor:heatMonthOffset>=0?'default':'pointer',opacity:heatMonthOffset>=0?.45:1,display:'flex',alignItems:'center',justifyContent:'center',padding:0}}>›</button>
                  </span>
                  <span style={{fontSize:10.5,color:'var(--text-dim)',fontFamily:MONO}}
                    title={`Total ${seriesMeta.label.toLowerCase()} for ${detail} in the shown month`}>
                    {fmt(cells.reduce((n,c)=>n+(c&&!c.future?c.v:0),0))} this month
                  </span>
                </div>
                <div style={{...card,padding:'12px 14px'}}>
                  <div style={{display:'grid',gridTemplateColumns:'repeat(7,1fr)',gap:4,marginBottom:5}}>
                    {['S','M','T','W','T','F','S'].map((w,i)=>(
                      <div key={i} style={{textAlign:'center',fontSize:9,fontWeight:700,color:'var(--text-light)'}}>{w}</div>
                    ))}
                  </div>
                  <div style={{display:'grid',gridTemplateColumns:'repeat(7,1fr)',gap:4}}>
                    {cells.map((c,i)=> c===null
                      ? <div key={'b'+i}/>
                      : <div key={c.key} onClick={c.future?undefined:()=>{ const off=Math.round((new Date(c.key+'T00:00:00')-today)/86400000); setDayOffset(Math.min(0,off)); }}
                          title={c.future?'':`${c.key} · ${c.v} ${seriesMeta.label.toLowerCase()}`}
                          style={{aspectRatio:'1',borderRadius:8,display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:1,
                            cursor:c.future?'default':'pointer',
                            border:`1px solid ${c.sel?C.ink:'var(--border)'}`,
                            background:c.sel?C.ink:(c.future?'transparent':(c.v>0?tint(C.good,Math.min(.42,.1+(c.v/cmax)*.4)):'var(--bg)')),
                            color:c.sel?'#fff':(c.future?'var(--text-light)':'var(--text)'),opacity:c.future?.45:1}}>
                          <span style={{fontSize:10,fontWeight:700}}>{c.n}</span>
                          <span style={{fontSize:8.5,fontFamily:MONO,opacity:.75}}>{c.future?'·':c.v}</span>
                        </div>
                    )}
                  </div>
                  <div style={{fontSize:10,color:'var(--text-light)',marginTop:9}}>Tap a day to load it into the board.</div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

// ─── REP AVATAR COMPONENT ────────────────────────────────
// ── User profiles (photo + title/email/birthday) ───────────
// Stored per-browser in localStorage (like passwords — no backend to sync).
// profiles = { <name>: { photo, title, email, birthday } }.
// ── Supabase client (shared backend) ───────────────────────
// Publishable key is browser-safe (gated by RLS). null if the CDN/config is
// missing — everything then falls back to localStorage so the app still works.
var SB=(function(){
  try{
    if(typeof window!=='undefined' && window.supabase && typeof DEFAULT_CONFIG!=='undefined' && DEFAULT_CONFIG.supabaseUrl && DEFAULT_CONFIG.supabaseKey){
      return window.supabase.createClient(DEFAULT_CONFIG.supabaseUrl, DEFAULT_CONFIG.supabaseKey);
    }
  }catch(e){}
  return null;
})();

// ── Error reporting ───────────────────────────────────────
// Captures client-side failures — uncaught errors, unhandled promise
// rejections, React render crashes, and explicit reports from key operations —
// into Supabase's error_logs so admins can pinpoint what's broken, for whom,
// and where. Best-effort, deduped, and never throws itself.
var ERR_USER=null;              // set by <App/> so a report knows who hit it
var _errSeen={};                // "context|message" -> last-sent ms (dedupe)
function reportError(context, err){
  try{
    var msg = err==null ? 'unknown'
      : (err.message || (typeof err==='string' ? err : (err.toString && err.toString())) || 'unknown');
    var k = String(context)+'|'+msg, now = Date.now();
    if(_errSeen[k] && now-_errSeen[k] < 15000) return;   // don't spam the same error
    _errSeen[k]=now;
    try{ console.warn('[error]', context, err); }catch(e){}
    if(!SB) return;
    SB.from('error_logs').insert({
      context:   String(context||'').slice(0,160),
      message:   String(msg).slice(0,600),
      stack:     (err && err.stack ? String(err.stack) : '').slice(0,3000),
      url:       (typeof location!=='undefined' ? String(location.href) : '').slice(0,400),
      user_name: (ERR_USER && ERR_USER.name) || null,
      role:      (ERR_USER && ERR_USER.role) || null,
      user_agent:(typeof navigator!=='undefined' ? String(navigator.userAgent) : '').slice(0,400),
    }).then(function(){}, function(){});
  }catch(e){}
}
if(typeof window!=='undefined'){
  window.addEventListener('error', function(e){ reportError('window.error', (e && e.error) || (e && e.message) || 'error'); });
  window.addEventListener('unhandledrejection', function(e){ reportError('unhandledrejection', (e && e.reason) || 'rejection'); });
}
// React error boundary — turns a component crash into a "reload" panel (never a
// blank page) and reports it, so one broken screen can't take down the app.
class ErrorBoundary extends React.Component {
  constructor(props){ super(props); this.state={hasError:false, msg:''}; }
  static getDerivedStateFromError(err){ return {hasError:true, msg:(err && err.message) || 'Something went wrong'}; }
  componentDidCatch(err, info){ reportError('render:'+(this.props.name||'app'), err); }
  render(){
    if(!this.state.hasError) return this.props.children;
    var box={maxWidth:440,textAlign:'center',background:'#fff',border:'1px solid #ebeaf0',borderRadius:18,padding:'36px 32px',boxShadow:'0 18px 40px -18px rgba(20,18,40,.22)'};
    return React.createElement('div',{style:{minHeight:'100vh',display:'flex',alignItems:'center',justifyContent:'center',padding:24,fontFamily:"Verdana,system-ui,sans-serif",background:'#f4f4f8'}},
      React.createElement('div',{style:box},
        React.createElement('div',{style:{fontSize:40,marginBottom:10}},'⚠️'),
        React.createElement('div',{style:{fontFamily:"Verdana,sans-serif",fontWeight:700,fontSize:20,color:'#1f1d2b',marginBottom:8}},'Something went wrong'),
        React.createElement('div',{style:{fontSize:13.5,color:'#6b6878',lineHeight:1.55,marginBottom:6}},'This screen hit an error and couldn’t load. It’s been reported to the team automatically.'),
        React.createElement('div',{style:{fontSize:11.5,color:'#9c99a8',marginBottom:20,wordBreak:'break-word'}}, this.state.msg),
        React.createElement('button',{onClick:function(){ try{ location.reload(); }catch(e){} }, style:{padding:'11px 22px',fontSize:14,fontWeight:700,color:'#fff',background:'#5b5bd6',border:'none',borderRadius:12,cursor:'pointer'}},'↻ Reload dashboard')
      )
    );
  }
}

function loadProfiles(){ try{ return JSON.parse(localStorage.getItem('profiles')||'{}')||{}; }catch(e){ return {}; } }
// Profiles loaded from Supabase (shared across the team), filled on app start.
var PROFILE_CACHE={};
function loadProfilesFromSupabase(){
  if(!SB) return Promise.resolve();
  return SB.from('profiles').select('*').then(({data,error})=>{
    if(error||!data) return;
    const map={};
    data.forEach(r=>{ map[r.name]={ role:r.role, title:r.title||'', email:r.email||'', birthday:r.birthday||'', photo:r.photo_url||'', color:r.color||'', links:Array.isArray(r.links)?r.links:[] }; });
    PROFILE_CACHE=map;
  }).catch(()=>{});
}
// Merge: config.js shared defaults < this browser's localStorage < Supabase
// (the team-wide source of truth, once loaded).
function getProfile(name){
  const shared=(typeof DEFAULT_CONFIG!=='undefined' && DEFAULT_CONFIG.profiles && DEFAULT_CONFIG.profiles[name]) || {};
  return { ...shared, ...(loadProfiles()[name]||{}), ...(PROFILE_CACHE[name]||{}) };
}
function fmtDuration(secs){ secs=Math.max(0,Math.round(secs||0)); const h=Math.floor(secs/3600), m=Math.floor((secs%3600)/60); return h?(h+'h '+m+'m'):(m+'m'); }
function fmtBirthday(b){
  const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(b||''); if(!m) return b||'';
  const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return `${months[+m[2]-1]} ${+m[3]}, ${m[1]}`;
}
// Days until a 'YYYY-MM-DD' birthday's next occurrence (0 = today). null if unset/bad.
function daysUntilBirthday(bday, now){
  if(!bday) return null;
  const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(bday); if(!m) return null;
  const today=now||new Date();
  const t=new Date(today.getFullYear(),today.getMonth(),today.getDate());
  let next=new Date(today.getFullYear(),+m[2]-1,+m[3]);
  if(next<t) next=new Date(today.getFullYear()+1,+m[2]-1,+m[3]);
  return Math.round((next-t)/86400000);
}
function saveProfileData(name,data){
  // 1) localStorage (offline cache), 2) in-memory cache, 3) Supabase (shared).
  const all=loadProfiles(); all[name]={...(all[name]||{}),...data};
  try{ localStorage.setItem('profiles',JSON.stringify(all)); }catch(e){}
  PROFILE_CACHE[name]={...(PROFILE_CACHE[name]||{}),...data};
  if(SB){
    const row={ name, updated_at:new Date().toISOString() };
    if('title' in data) row.title=data.title;
    if('email' in data) row.email=data.email;
    if('birthday' in data) row.birthday=data.birthday||null;
    if('photo' in data) row.photo_url=data.photo;
    if('color' in data) row.color=data.color;
    if('role' in data) row.role=data.role;
    if('links' in data) row.links=data.links;
    try{ SB.from('profiles').upsert(row,{onConflict:'name'}).then(({error})=>{ if(error) console.warn('[profiles] save failed',error.message); }); }catch(e){}
  }
}

// ── Leads persistence (Supabase) ───────────────────────────
// The whole lead object round-trips as JSONB. Upserts are safe (idempotent);
// deletes are explicit (only from delL) to avoid any accidental mass-delete.
function leadToRow(l){
  return { id:String(l.id), lead_key:leadKey(l), assigned_to:l.assignedTo||null, data:l, updated_at:new Date().toISOString() };
}
function loadLeadsFromSupabase(){
  if(!SB) return Promise.resolve(null);
  // Paginate past PostgREST's ~1000-row cap so no leads are ever silently
  // dropped. (Interim: still loads all into memory; server-side paging via the
  // leads_page RPC is the scale path once the UI migrates to it.)
  // Returns {items, versions}: the lead objects plus a {id: version} map used as
  // the base for optimistic-concurrency writes (sync_leads rejects stale versions).
  async function all(){
    // Collect by id (a Map) so the SAME lead can never end up in the array twice.
    // Without a stable sort, offset pagination is unstable: when rows are UPDATED
    // mid-pull they shift between pages, so some come back twice and others are
    // skipped — that silently duplicated ~2k leads in memory AND dropped others
    // (reps saw phantom "duplicates" and a lower-than-real count). `.order('id')`
    // (id is immutable) makes pagination stable; the Map is the belt-and-suspenders.
    const PAGE=1000, byId=new Map(); let from=0, cursor='';
    for(let i=0;i<1000;i++){   // hard safety cap = 1,000,000 rows
      // Archived leads are excluded from the active set (kept small = fast at
      // scale). They live on and are fetched on demand in the Archive view.
      // updated_at is returned so the 30s poll can fetch ONLY rows changed since,
      // instead of re-downloading the whole table each time (the egress + the
      // "everyone re-pulls at once" spike). Every write bumps updated_at (the
      // bump_lead_version trigger), so it's a reliable cursor.
      const {data,error}=await SB.from('leads').select('id,data,version,updated_at').eq('archived',false).order('id',{ascending:true}).range(from,from+PAGE-1);
      if(error||!data){ if(i===0){ reportError('loadLeads', error||'no data'); return null; } break; }
      data.forEach(r=>{ if(r.data){ byId.set(String(r.id),{data:r.data,version:r.version}); if(r.updated_at&&r.updated_at>cursor) cursor=r.updated_at; } });
      if(data.length<PAGE) break;
      from+=PAGE;
    }
    const out=[], versions={};
    byId.forEach((v,id)=>{ out.push(v.data); versions[id]=v.version; });
    return {items:out, versions, cursor:cursor||null};
  }
  return all().catch(e=>{ reportError('loadLeads', e); return null; });
}
// Incremental load: only the active leads changed since `cursor` (an updated_at ISO
// string). Same {items, versions, cursor} shape. Powers the cheap 30s poll — a full
// re-pull only runs as an occasional backstop / on focus.
function loadLeadsSince(cursor){
  if(!SB||!cursor) return Promise.resolve(null);
  async function go(){
    // Same by-id Map + stable secondary sort (id) as the full load, so an
    // incremental batch never returns the same lead twice.
    const PAGE=1000, byId=new Map(); let from=0, maxU=cursor;
    for(let i=0;i<200;i++){
      const {data,error}=await SB.from('leads').select('id,data,version,updated_at').eq('archived',false).gt('updated_at',cursor).order('updated_at',{ascending:true}).order('id',{ascending:true}).range(from,from+PAGE-1);
      if(error||!data){ if(i===0) return null; break; }
      data.forEach(r=>{ if(r.data){ byId.set(String(r.id),{data:r.data,version:r.version}); if(r.updated_at&&r.updated_at>maxU) maxU=r.updated_at; } });
      if(data.length<PAGE) break;
      from+=PAGE;
    }
    const out=[], versions={};
    byId.forEach((v,id)=>{ out.push(v.data); versions[id]=v.version; });
    return {items:out, versions, cursor:maxU};
  }
  return go().catch(()=>null);
}
// Archiving = a recoverable soft-remove. archived=true drops a lead from the
// active load (and thus from every view + the 15s live-sync); restore flips it
// back. Only the Archive view and these helpers ever touch the flag.
function archiveLeadsInSupabase(ids){
  if(!SB||!ids||!ids.length) return Promise.resolve(false);
  return SB.from('leads').update({archived:true,updated_at:new Date().toISOString()}).in('id',ids.map(String)).then(({error})=>{ if(error) console.warn('[leads] archive failed',error.message); return !error; }).catch(()=>false);
}
function unarchiveLeadsInSupabase(ids){
  if(!SB||!ids||!ids.length) return Promise.resolve(false);
  return SB.from('leads').update({archived:false,updated_at:new Date().toISOString()}).in('id',ids.map(String)).then(({error})=>{ if(error) console.warn('[leads] unarchive failed',error.message); return !error; }).catch(()=>false);
}
function loadArchivedFromSupabase(){
  if(!SB) return Promise.resolve(null);
  async function all(){
    const PAGE=1000, out=[]; let from=0;
    for(let i=0;i<1000;i++){
      const {data,error}=await SB.from('leads').select('id,data').eq('archived',true).range(from,from+PAGE-1);
      if(error||!data){ if(i===0) return null; break; }
      out.push(...data.map(r=>r.data).filter(Boolean));
      if(data.length<PAGE) break;
      from+=PAGE;
    }
    return out;
  }
  return all().catch(()=>null);
}
// Just the channel keys of archived leads (not the full objects) — cheap payload
// used to keep the scraper/import dedup aware of archived channels.
function loadArchivedKeysFromSupabase(){
  if(!SB) return Promise.resolve(null);
  async function all(){
    const PAGE=1000, out=[]; let from=0;
    for(let i=0;i<1000;i++){
      const {data,error}=await SB.from('leads').select('lead_key').eq('archived',true).range(from,from+PAGE-1);
      if(error||!data){ if(i===0) return null; break; }
      out.push(...data.map(r=>r.lead_key).filter(Boolean));
      if(data.length<PAGE) break;
      from+=PAGE;
    }
    return out;
  }
  return all().catch(()=>null);
}
function upsertLeadsToSupabase(arr){
  if(!SB||!arr||!arr.length) return Promise.resolve({ok:true});
  try{ return SB.from('leads').upsert(arr.map(leadToRow),{onConflict:'id'}).then(({error})=>{ if(error) console.warn('[leads] upsert failed',error.message); return {ok:!error,error}; }); }
  catch(e){ return Promise.resolve({ok:false,error:e}); }
}
// Optimistic-concurrency write: sends each changed lead WITH the version it was
// based on. The sync_leads RPC writes it only if the DB still holds that version;
// otherwise the lead is REJECTED and its current DB row is returned, so a stale
// tab can't overwrite newer work (the Contacted→Potential clobber). Returns
// {ok, accepted:[{id,version}], rejected:[{id,data,version,reason}]}.
// reason: 'stale'      — the row moved on while we were writing (merge + retry)
//         'regression' — the server refused a write that would blank a worked
//                        lead (adopt the server row, never retry).
function syncLeadsToSupabase(arr, versions){
  if(!SB||!arr||!arr.length) return Promise.resolve({ok:true,accepted:[],rejected:[]});
  const v=versions||{};
  const rows=arr.map(l=>{ const id=String(l.id); const bv=v[id];
    return { id, lead_key:leadKey(l), assigned_to:l.assignedTo||null, data:l,
             base_version:(bv==null?null:String(bv)) }; });
  try{
    return SB.rpc('sync_leads',{rows}).then(({data,error})=>{
      if(error){ console.warn('[leads] sync_leads failed',error.message); return {ok:false,error,accepted:[],rejected:[]}; }
      return { ok:true, accepted:(data&&data.accepted)||[], rejected:(data&&data.rejected)||[] };
    });
  }catch(e){ return Promise.resolve({ok:false,error:e,accepted:[],rejected:[]}); }
}
function deleteLeadFromSupabase(id){
  if(!SB||id==null) return;
  try{ SB.from('leads').delete().eq('id',String(id)).then(()=>{}); }catch(e){}
}
function deleteLeadsFromSupabase(ids){
  if(!SB||!ids||!ids.length) return;
  const all=ids.map(String);
  // Chunk the delete so a large batch (e.g. a one-click de-dupe of thousands)
  // doesn't build a request URL past the length limit and 414.
  for(let i=0;i<all.length;i+=200){
    const chunk=all.slice(i,i+200);
    try{ SB.from('leads').delete().in('id',chunk).then(()=>{}); }catch(e){}
  }
}
function clearAllLeadsFromSupabase(){
  if(!SB) return Promise.resolve();
  try{ return SB.from('leads').delete().neq('id','__never__').then(()=>{}); }catch(e){ return Promise.resolve(); }
}
// ── Leaves (Supabase + optional Google-Sheet mirror) ───────
function loadLeavesFromSupabase(){
  if(!SB) return Promise.resolve([]);
  return SB.from('leaves').select('*').order('created_at',{ascending:false}).then(({data,error})=>(error||!data)?[]:data).catch(()=>[]);
}
function loadSessionsFromSupabase(){
  if(!SB) return Promise.resolve([]);
  return SB.from('sessions').select('*').order('login_at',{ascending:false}).limit(1000).then(({data,error})=>(error||!data)?[]:data).catch(()=>[]);
}
function loadKbFromSupabase(){
  if(!SB) return Promise.resolve([]);
  return SB.from('kb_links').select('*').order('created_at',{ascending:true}).then(({data,error})=>(error||!data)?[]:data).catch(()=>[]);
}
// Knowledge-base ARTICLES — Supabase source of truth, seeded from config.KB_ARTICLES on first run.
function loadOrSeedKbArticles(){
  if(!SB) return Promise.resolve(typeof KB_ARTICLES!=='undefined'?KB_ARTICLES:[]);
  return SB.from('kb_articles').select('*').order('sort_order',{ascending:true}).then(({data,error})=>{
    if(error||!data) return typeof KB_ARTICLES!=='undefined'?KB_ARTICLES:[];
    if(data.length>0) return data;
    const seed=typeof KB_ARTICLES!=='undefined'?KB_ARTICLES:[];
    if(!seed.length) return [];
    const rows=seed.map((a,i)=>({id:a.id,chapter:a.chapter,title:a.title,body:a.body,sort_order:i,updated_at:new Date().toISOString()}));
    return SB.from('kb_articles').upsert(rows,{onConflict:'id'}).then(()=>seed).catch(()=>seed);
  }).catch(()=>typeof KB_ARTICLES!=='undefined'?KB_ARTICLES:[]);
}
function upsertKbArticleToSupabase(a){
  if(!SB) return Promise.resolve({ok:true});
  const row={id:a.id,chapter:a.chapter,title:a.title,body:a.body,sort_order:a.sort_order||0,updated_at:new Date().toISOString()};
  return SB.from('kb_articles').upsert(row,{onConflict:'id'}).then(({error})=>({ok:!error,error}));
}
function deleteKbArticleFromSupabase(id){
  if(!SB) return Promise.resolve({ok:true});
  return SB.from('kb_articles').delete().eq('id',String(id)).then(({error})=>({ok:!error,error}));
}

// ── Dashboard config (sales reps, status tags, tabs, campaigns…) ──────────
// Persisted so Customize changes by an admin stick across reloads AND apply to
// every teammate's browser — not just the admin's in-memory session.
// Merge a saved config over the code defaults: arrays/scalars (salesReps,
// statusTags, users, campaigns, webhooks) take the saved value; the nested
// toggle maps deep-merge so NEW tabs/columns/features added in code still appear.
function mergeConfig(base, over){
  if(!over || typeof over!=='object') return base;
  return {
    ...base, ...over,
    tabs:{...(base.tabs||{}), ...(over.tabs||{})},
    columns:{...(base.columns||{}), ...(over.columns||{})},
    features:{...(base.features||{}), ...(over.features||{})},
  };
}
function loadAppConfigFromSupabase(){
  if(!SB) return Promise.resolve(null);
  return SB.from('app_config').select('data').eq('id',1).maybeSingle()
    .then(({data,error})=>(error||!data)?null:(data.data||null)).catch(()=>null);
}
function saveAppConfigToSupabase(cfg){
  if(!SB) return Promise.resolve({ok:true});
  return SB.from('app_config').upsert({id:1,data:cfg,updated_at:new Date().toISOString()},{onConflict:'id'})
    .then(({error})=>({ok:!error,error}));
}

// ── Per-rep YouTube API keys (shared across all browsers) ─────────────────
// Stored in Supabase so a key set by the admin in Customize is visible to the
// rep on THEIR machine. Without this, keys lived only in the admin's in-memory
// React state and never reached anyone else.
function loadRepApiKeysFromSupabase(){
  if(!SB) return Promise.resolve({});
  return SB.from('rep_api_keys').select('rep_name,api_key').then(({data,error})=>{
    if(error||!data) return {};
    const map={}; data.forEach(r=>{ if(r.api_key) map[r.rep_name]=r.api_key; }); return map;
  }).catch(()=>({}));
}
function saveRepApiKeysToSupabase(keys){
  if(!SB) return Promise.resolve({ok:true});
  const rows=Object.keys(keys||{}).map(name=>({rep_name:name,api_key:String(keys[name]||''),updated_at:new Date().toISOString()}));
  if(!rows.length) return Promise.resolve({ok:true});
  return SB.from('rep_api_keys').upsert(rows,{onConflict:'rep_name'}).then(({error})=>({ok:!error,error}));
}

// ── Shared YouTube API key POOL (rotation) ────────────────────────────────
// The whole team draws from these keys. The yt-scrape Edge Function tries them in
// order and, when one hits YouTube's daily quota (403), marks it exhausted until
// the next midnight Pacific and rotates to the next — so one rep maxing a key
// doesn't stop everyone. This replaces the old per-rep key buckets.
function loadApiPool(){
  if(!SB) return Promise.resolve([]);
  return SB.from('youtube_api_keys')
    .select('id,label,api_key,active,sort_order,exhausted_until,last_status,last_used_at')
    .order('sort_order',{ascending:true}).order('id',{ascending:true})
    .then(({data,error})=> (error||!data)?[]:data).catch(()=>[]);
}
function addApiPoolKey(label,apiKey,sortOrder){
  if(!SB) return Promise.resolve({ok:false});
  const row={label:String(label||'').trim(),api_key:String(apiKey||'').trim()};
  if(Number.isFinite(sortOrder)) row.sort_order=sortOrder;
  return SB.from('youtube_api_keys').insert(row)
    .then(({error})=>({ok:!error,error})).catch(e=>({ok:false,error:e}));
}
function updateApiPoolKey(id,patch){
  if(!SB) return Promise.resolve({ok:false});
  return SB.from('youtube_api_keys').update({...patch,updated_at:new Date().toISOString()}).eq('id',id)
    .then(({error})=>({ok:!error,error})).catch(e=>({ok:false,error:e}));
}
function deleteApiPoolKey(id){
  if(!SB) return Promise.resolve({ok:false});
  return SB.from('youtube_api_keys').delete().eq('id',id)
    .then(({error})=>({ok:!error,error})).catch(e=>({ok:false,error:e}));
}

// ── Per-rep CLOSE API keys (write-only; server-read only) ─────────────────
// Close keys grant full CRM access, so the browser can WRITE them but never
// read them back. The status view returns only whether each rep has one set;
// the close-push Edge Function reads the actual keys server-side (service role).
// Writes/reads go through the rep-close-key Edge Function (service role) so the
// sensitive keys never need a browser-readable RLS policy on the table.
function repCloseKeyFn(payload){
  try{
    const base=(typeof DEFAULT_CONFIG!=='undefined'&&DEFAULT_CONFIG.supabaseUrl)||'';
    if(!base) return Promise.resolve(null);
    return fetch(base+'/functions/v1/rep-close-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}).then(r=>r.json()).catch(()=>null);
  }catch(e){ return Promise.resolve(null); }
}
function loadRepCloseKeyStatusFromSupabase(){
  return repCloseKeyFn({action:'status'}).then(res=>{
    const m={}; if(res&&res.ok&&Array.isArray(res.status)) res.status.forEach(r=>{ m[r.rep_name]=!!r.has_key; }); return m;
  });
}
function saveRepCloseKey(repName,apiKey){
  return repCloseKeyFn({action:'set',rep:repName,apiKey:String(apiKey||'')}).then(res=>({ok:!!(res&&res.ok)}));
}

// ── Replies / interest feed (🔔) ──────────────────────────
// One per reply from SmartReach (prospect replied / category) or Close (inbound
// email). Scoped to a rep so each person sees only their own.
var REPLY_SENTIMENTS={
  'Interested':     {cls:'rs-int'},
  'Neutral':        {cls:'rs-neu'},
  'Not interested': {cls:'rs-not'},
  'Reply':          {cls:'rs-rep'},
};
function inferSentiment(cat){
  if(!cat) return 'Reply';
  const lc=String(cat).toLowerCase();
  if(/not\s*interest|unsubscrib|opt.?out|bad\s*fit|do\s*not|negative/.test(lc)) return 'Not interested';
  if(/interest|meeting|positive|warm|hot|qualified|book/.test(lc)) return 'Interested';
  return 'Neutral';
}
function replyKey(r){ return (r.source||'')+'|'+((r.email||r.name||'')+'').toLowerCase()+'|'+(r.when||''); }
function normalizeReply(x,i){
  x=x||{};
  const name=x.name||[x.first_name,x.last_name].filter(Boolean).join(' ').trim()||x.channelName||x.email||'(unknown)';
  return {
    id: x.id!=null?String(x.id):('r'+i+'_'+((x.email||name)+'').toLowerCase()),
    rep: x.rep||x.owner||x.assignedTo||'',
    source: x.source || (x.prospect_category!=null||x.owner_id!=null||x.owner_uuid!=null ? 'SmartReach' : 'Close'),
    name, email: x.email||'',
    sentiment: x.sentiment || inferSentiment(x.prospect_category||x.category),
    snippet: x.snippet||x.body||x.message||'',
    when: x.when||x.updated_at||x.last_contacted_at||x.date||'',
    campaign: x.campaign||x.list||'',
    leadId: x.leadId||x.lead_id||''   // Close lead id → deep link into Close
  };
}
function fmtReplyWhen(w){ if(!w) return ''; const d=new Date(w); return isNaN(d.getTime())?'':d.toLocaleDateString(undefined,{month:'short',day:'numeric'}); }
// Full date + time of day (e.g. "Dec 17, 2026, 3:42 PM") — used on the SmartReach-send
// bell alert so admins see the EXACT moment a rep dumped/imported their leads to SR.
function fmtExactWhen(w){ if(!w) return ''; const d=new Date(w); return isNaN(d.getTime())?'':d.toLocaleString(undefined,{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'}); }
function repliesSeenSet(name){ try{ return new Set(JSON.parse(localStorage.getItem('repliesSeen_'+name)||'[]')); }catch(e){ return new Set(); } }
function markRepliesSeen(name,ids){ try{ const s=repliesSeenSet(name); ids.forEach(id=>s.add(id)); localStorage.setItem('repliesSeen_'+name,JSON.stringify([...s])); }catch(e){} }
// Same seen-tracking for duplicate conflicts, so "Chase is also working X" only
// pings once. The id encodes the channel AND who holds it, so a NEW rep picking
// it up is a new alert rather than a silent no-op.
function dupSeenSet(name){ try{ return new Set(JSON.parse(localStorage.getItem('dupSeen_'+name)||'[]')); }catch(e){ return new Set(); } }
function markDupSeen(name,ids){ try{ const s=dupSeenSet(name); ids.forEach(id=>s.add(id)); localStorage.setItem('dupSeen_'+name,JSON.stringify([...s])); }catch(e){} }
// Per-admin "seen" tracking for the SmartReach-send alerts in the 🔔 bell.
function srSeenSet(name){ try{ return new Set(JSON.parse(localStorage.getItem('srSeen_'+name)||'[]')); }catch(e){ return new Set(); } }
function markSrSeen(name,ids){ try{ const s=srSeenSet(name); ids.forEach(id=>s.add(id)); localStorage.setItem('srSeen_'+name,JSON.stringify([...s])); }catch(e){} }

// Animated avatars — a fun alternative to uploading a photo. Stored in the
// profile's `photo` field as the string "anim:<id>" (no DB change needed). Each
// is a self-contained inline SVG animated with CSS classes in styles.css, drawn
// in white over the rep's colour so it reads on the avatar circle.
const AVATAR_STYLES=[
  {id:'pulse',  label:'Pulse'},
  {id:'orbit',  label:'Orbit'},
  {id:'comet',  label:'Comet'},
  {id:'wobble', label:'Wobble'},
  {id:'blink',  label:'Blinky'},
  {id:'bars',   label:'Waves'},
];
const isAnimAvatar=v=>typeof v==='string' && v.indexOf('anim:')===0;
const animAvatarId=v=>isAnimAvatar(v) ? v.slice(5) : '';
// Emoji avatars — a big centred emoji over the rep's colour. Stored in the same
// `photo` field as "emoji:<char>" (no DB change). Curated into groups for the picker.
const EMOJI_AVATARS={
  Animals:['🦊','🐱','🐶','🦁','🐯','🐼','🐻','🐨','🐸','🐵','🦉','🦅','🦄','🐺','🐷','🐮','🐔','🐧','🦋','🐝','🐢','🐙','🦈','🐬','🐳','🦖','🐲','🦥','🦦','🦔','🐰','🐹'],
  Faces:['😎','😀','🤓','🥳','😺','👻','🤖','👽','🎃','💀','🤠','🦸','🥷','🧙','🧠'],
  Fun:['🚀','🔥','⭐','🌟','💎','🍀','🎯','🏆','⚡','🌈','🎸','🎮','🍕','☕','⚽','🎨'],
};
const isEmojiAvatar=v=>typeof v==='string' && v.indexOf('emoji:')===0;
const emojiAvatarChar=v=>isEmojiAvatar(v) ? v.slice(6) : '';
// Illustrated character avatars. Two flavours:
//  • Bundled ("lib:av-NN") — pre-rendered SVGs served from /avatars/ (offline, no
//    external calls). BUNDLED_AVATARS lists the files that ship in the repo.
//  • Generated ("dicebear:<style>:<seed>") — rendered live by DiceBear's free CDN
//    (allowed by the img-src 'https:' CSP). Only used if a rep picks "generate mine".
const BUNDLED_AVATARS=Array.from({length:36},(_,i)=>'av-'+String(i+1).padStart(2,'0'));
const DICEBEAR_STYLES=[
  {id:'adventurer',label:'Adventurer'},{id:'notionists',label:'Notionists'},{id:'micah',label:'Micah'},
  {id:'personas',label:'Personas'},{id:'big-smile',label:'Big Smile'},{id:'lorelei',label:'Lorelei'},
  {id:'avataaars',label:'Avataaars'},{id:'fun-emoji',label:'Fun Emoji'},
];
const dicebearUrl=(style,seed)=>'https://api.dicebear.com/9.x/'+encodeURIComponent(style)+'/svg?seed='+encodeURIComponent(seed||'');
// Resolve any avatar-carrying `photo` value to an <img> src, or null when it's a
// non-image avatar (animated / emoji / initial). Uploaded photos pass through.
function avatarImgSrc(photo){
  if(!photo||typeof photo!=='string') return null;
  if(isAnimAvatar(photo)||isEmojiAvatar(photo)) return null;
  if(photo.indexOf('lib:')===0) return '/avatars/'+photo.slice(4)+'.svg';
  if(photo.indexOf('dicebear:')===0){ const rest=photo.slice(9); const i=rest.indexOf(':'); return dicebearUrl(i<0?rest:rest.slice(0,i), i<0?'':rest.slice(i+1)); }
  return photo;
}
function AnimatedAvatar({styleId,size=36}){
  const W='rgba(255,255,255,.95)';
  const svg=(children)=>(<svg width={size} height={size} viewBox="0 0 100 100" style={{display:'block'}} aria-hidden="true">{children}</svg>);
  switch(styleId){
    case 'orbit': return svg(<>
      <circle cx="50" cy="50" r="27" fill="none" stroke="rgba(255,255,255,.32)" strokeWidth="3"/>
      <circle cx="50" cy="50" r="9" fill={W}/>
      <g className="av-rot" style={{transformBox:'view-box',transformOrigin:'50px 50px'}}><circle cx="50" cy="21" r="7" fill="#fff"/></g>
    </>);
    case 'comet': return svg(<g className="av-rot" style={{transformBox:'view-box',transformOrigin:'50px 50px'}}>
      <path d="M50 50 L50 12 A38 38 0 0 1 84 42 Z" fill="rgba(255,255,255,.9)"/>
      <circle cx="50" cy="50" r="7" fill="#fff"/>
    </g>);
    case 'wobble': return svg(<rect className="av-wobble" x="28" y="28" width="44" height="44" rx="13" fill={W} style={{transformBox:'fill-box',transformOrigin:'center'}}/>);
    case 'blink': return svg(<g fill="#fff">
      <rect className="av-eye" x="31" y="37" width="10" height="15" rx="5" style={{transformBox:'fill-box',transformOrigin:'center'}}/>
      <rect className="av-eye" x="59" y="37" width="10" height="15" rx="5" style={{transformBox:'fill-box',transformOrigin:'center'}}/>
      <path d="M34 61 Q50 75 66 61" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round"/>
    </g>);
    case 'bars': return svg(<g fill="#fff">
      <rect className="av-bar" x="29" y="30" width="11" height="40" rx="4" style={{transformBox:'fill-box',transformOrigin:'center bottom'}}/>
      <rect className="av-bar av-bar2" x="45" y="30" width="11" height="40" rx="4" style={{transformBox:'fill-box',transformOrigin:'center bottom'}}/>
      <rect className="av-bar av-bar3" x="61" y="30" width="11" height="40" rx="4" style={{transformBox:'fill-box',transformOrigin:'center bottom'}}/>
    </g>);
    default: /* pulse */ return svg(<>
      <circle cx="50" cy="50" r="15" fill={W}/>
      <circle className="av-ring" cx="50" cy="50" r="15" fill="none" stroke="#fff" strokeWidth="4" style={{transformBox:'fill-box',transformOrigin:'center'}}/>
      <circle className="av-ring av-ring2" cx="50" cy="50" r="15" fill="none" stroke="#fff" strokeWidth="4" style={{transformBox:'fill-box',transformOrigin:'center'}}/>
    </>);
  }
}
function RepAvatar({rep,config,size=36,online=false,bgOverride=null}) {
  const color=(config.repColors||{})[rep]||'#6366F1';
  const emoji=(config.repEmojis||{})[rep]||'';
  // A photo uploaded via Edit Profile (localStorage) wins over a config photo.
  const photo=getProfile(rep).photo || (config.repPhotos||{})[rep] || '';
  const anim=isAnimAvatar(photo);
  const emojiAv=isEmojiAvatar(photo);
  const imgSrc=avatarImgSrc(photo);   // uploaded photo, bundled 'lib:' or generated 'dicebear:' → a URL; else null
  const fontSize=emoji?Math.round(size*.48):Math.round(size*.38);
  const dotSize=Math.max(6,Math.round(size*.28));
  const borderColor=bgOverride||'var(--bg)';
  return(
    <div className="rep-avatar" style={{width:size,height:size,background:imgSrc?'transparent':color,color:'white',fontSize,flexShrink:0}}>
      {imgSrc
        ? <img src={imgSrc} alt={rep}/>
        : anim
          ? <AnimatedAvatar styleId={animAvatarId(photo)} size={size}/>
          : emojiAv
            ? <span style={{fontSize:Math.round(size*.58),lineHeight:1}}>{emojiAvatarChar(photo)}</span>
            : (emoji||rep[0].toUpperCase())}
      {online&&<div className="rep-online-dot" style={{width:dotSize,height:dotSize,bottom:-1,right:-1,border:`${Math.max(1,Math.round(dotSize*.22))}px solid ${borderColor}`}}/>}
    </div>
  );
}

// A rep picker that shows each person's avatar beside their name. A native
// <select> can't render images next to options, so this is a small custom
// dropdown that mirrors the select's value/onChange contract. Special values:
// '' = none/unassigned placeholder, '__unassign__' = explicit unassign action.
function RepSelect({value, onChange, reps, config, allowUnassign=true, placeholder='— none —'}){
  const [open,setOpen]=useState(false);
  const ref=useRef(null);
  useEffect(()=>{ const h=e=>{ if(ref.current && !ref.current.contains(e.target)) setOpen(false); }; document.addEventListener('mousedown',h); return ()=>document.removeEventListener('mousedown',h); },[]);
  const AV=18;
  const row=active=>({display:'flex',alignItems:'center',gap:8,padding:'5px 8px',borderRadius:7,cursor:'pointer',fontSize:12.5,color:'var(--text)',background:active?'var(--bg)':'transparent',whiteSpace:'nowrap'});
  const isRep = value && value!=='__unassign__';
  const label = value==='__unassign__' ? '✕ Unassign' : (value||placeholder);
  return (
    <div ref={ref} style={{position:'relative',display:'inline-block'}}>
      <button type="button" onClick={()=>setOpen(o=>!o)} title="Assign to rep"
        style={{display:'inline-flex',alignItems:'center',gap:6,background:'var(--card)',border:'1px solid var(--border)',borderRadius:7,padding:'3px 8px',height:30,fontSize:12,fontFamily:'inherit',color:'var(--text)',cursor:'pointer',minWidth:128}}>
        {isRep && <RepAvatar rep={value} config={config} size={AV}/>}
        <span style={{flex:1,textAlign:'left',color:value?'var(--text)':'var(--text-dim)',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{label}</span>
        <span style={{color:'var(--text-dim)',fontSize:9}}>▾</span>
      </button>
      {open && (
        <div style={{position:'absolute',top:'calc(100% + 4px)',left:0,minWidth:172,maxHeight:300,overflowY:'auto',background:'var(--card)',border:'1px solid var(--border)',borderRadius:10,boxShadow:'0 14px 34px -10px rgba(0,0,0,.28)',padding:5,zIndex:70}}>
          <div onClick={()=>{onChange('');setOpen(false);}} style={row(value==='')}>
            <span style={{width:AV,height:AV,borderRadius:'50%',border:'1px dashed var(--border)',flexShrink:0}}/>
            <span style={{color:'var(--text-dim)'}}>{placeholder}</span>
          </div>
          {(reps||[]).map(r=>(
            <div key={r} onClick={()=>{onChange(r);setOpen(false);}} style={row(value===r)}>
              <RepAvatar rep={r} config={config} size={AV}/>
              <span>{r}</span>
            </div>
          ))}
          {allowUnassign && <div onClick={()=>{onChange('__unassign__');setOpen(false);}} style={{...row(value==='__unassign__'),color:'var(--danger)'}}>
            <span style={{width:AV,textAlign:'center',flexShrink:0,color:'var(--danger)'}}>✕</span><span>Unassign</span>
          </div>}
        </div>
      )}
    </div>
  );
}

// ─── REP DASHBOARD VIEW ───────────────────────────────────
// ─── MY CLOSE LEADS ───────────────────────────────────────
// Scoped view of the real Close org: leads Assigned To this rep, paginated.
// We never bulk-load the ~628k-lead org — only this rep's slice, on demand.
function MyCloseLeads({rep,config,onClose}){
  const [leads,setLeads]=useState([]);
  const [total,setTotal]=useState(0);
  const [skip,setSkip]=useState(0);
  const [loading,setLoading]=useState(false);
  const [err,setErr]=useState('');
  const [loaded,setLoaded]=useState(false);
  const wh=(config.closeMineWebhook||'').trim();
  function load(nextSkip){
    if(!wh){ setErr('Close view isn’t configured (closeMineWebhook).'); setLoaded(true); return; }
    setLoading(true); setErr('');
    fetch(wh,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({rep,skip:nextSkip||0})})
      .then(r=>r.json())
      .then(resp=>{ if(resp&&resp.ok===false) throw new Error(resp.error||'request failed');
        setTotal(resp.total||0); setSkip(nextSkip||0);
        setLeads(prev=> nextSkip ? prev.concat(resp.leads||[]) : (resp.leads||[])); })
      .catch(e=>setErr(String(e.message||e)))
      .finally(()=>{ setLoading(false); setLoaded(true); });
  }
  useEffect(()=>{ load(0); },[]);
  const hasMore=leads.length<total;
  const th={textAlign:'left',padding:'8px 10px',borderBottom:'2px solid var(--border)',fontWeight:600,position:'sticky',top:0,background:'var(--card)',fontSize:12};
  const td={padding:'7px 10px',borderBottom:'1px solid var(--border)',verticalAlign:'top'};
  return (
    <div className="modal-overlay" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div className="modal" style={{maxWidth:940,width:'94%',maxHeight:'86vh',display:'flex',flexDirection:'column'}}>
        <div className="modal-header">
          <div>
            <h2>{rep}'s Close Leads</h2>
            <p style={{color:'var(--text-dim)',fontSize:13,marginTop:3}}>Leads in Close assigned to {rep}{total?` · ${total} total`:''}</p>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} style={{fontSize:16,padding:'4px 8px'}}>✕</button>
        </div>
        <div style={{overflow:'auto',flex:1,margin:'4px 0'}}>
          {err && <div style={{padding:16,color:'#DE350B',fontSize:13}}>⚠ {err}</div>}
          {!err && loaded && !leads.length && !loading && (
            <div style={{padding:'32px 24px',textAlign:'center',color:'var(--text-dim)',fontSize:13,lineHeight:1.6}}>
              No Close leads assigned to {rep} yet.<br/>Leads {rep} imports to Close from the dashboard show up here.
            </div>
          )}
          {leads.length>0 && (
            <table style={{width:'100%',borderCollapse:'collapse',fontSize:13}}>
              <thead><tr><th style={th}>Channel</th><th style={th}>Followers</th><th style={th}>Niche</th><th style={th}>Status</th><th style={th}>Assigned</th><th style={th}></th></tr></thead>
              <tbody>
                {leads.map(l=>(
                  <tr key={l.id}>
                    <td style={td}>{l.channelName||l.name||'—'}{l.url?<a href={l.url} target="_blank" rel="noreferrer" title={l.url} style={{marginLeft:6,fontSize:11,textDecoration:'none'}}>↗</a>:null}</td>
                    <td style={td}>{l.followers||'—'}</td>
                    <td style={td}>{l.niche||'—'}</td>
                    <td style={td}>{l.status||'—'}</td>
                    <td style={td}>{l.assignedOn||'—'}</td>
                    <td style={td}>{l.closeUrl?<a href={l.closeUrl} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm" style={{fontSize:11}}>Open ↗</a>:null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {loading && !leads.length && <div style={{padding:24,textAlign:'center',color:'var(--text-dim)'}}>Loading…</div>}
        </div>
        <div className="modal-footer">
          <span style={{fontSize:11,color:'var(--text-dim)'}}>{leads.length} of {total} loaded</span>
          <div className="modal-footer-right">
            {hasMore && <button className="btn btn-outline btn-sm" disabled={loading} onClick={()=>load(skip+50)}>{loading?'Loading…':'Load more'}</button>}
            <button className="btn btn-primary btn-sm" disabled={loading} onClick={()=>load(0)}>↻ Refresh</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── ADD LEAD (manual single-lead entry) ──────────────────
// A rep pastes channel info from YouTube/etc. and it's added under their name.
function AddLeadModal({rep,config,onAdd,onClose}) {
  const [name,setName]=useState('');
  const [url,setUrl]=useState('');
  const [platform,setPlatform]=useState((typeof PLATFORMS!=='undefined'&&PLATFORMS[0])||'YouTube');
  const [niche,setNiche]=useState('');
  const [followers,setFollowers]=useState('');
  const [emails,setEmails]=useState('');
  const [channelId,setChannelId]=useState('');
  const [looking,setLooking]=useState(false);
  const [lookMsg,setLookMsg]=useState('');
  const [onClose_,setOnClose_]=useState(false);   // is this channel already in Close?
  const [saving,setSaving]=useState(false);        // add-in-progress (may do a live Close check)
  const ytWh=(config.ytLookupWebhook||'').trim();
  const checkWh=(config.closeCheckWebhook||'').trim();
  const lastLookedRef=useRef('');   // last URL we kicked a lookup for (dedup auto-fetch)
  const lookDebRef=useRef(null);    // debounce timer for auto-fetch while typing
  // Resolve a pasted/typed YouTube URL -> auto-pull channel name + subs + id (exact,
  // via the Data API — allowApi), and flag if it's already in Close.
  function lookup(override){
    const u=(typeof override==='string'?override:url).trim(); if(!u){ setLookMsg('Paste a YouTube channel URL first'); return; }
    if(!ytWh){ return; }
    lastLookedRef.current=u;
    setLooking(true); setLookMsg(''); setOnClose_(false);
    fetch(ytWh,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:u,allowApi:true})})
      .then(r=>r.json()).then(d=>{
        if(d&&d.ok&&(d.name||d.subs)){
          if(d.name) setName(d.name); if(d.subs) setFollowers(d.subs);
          if(d.url){ setUrl(d.url); lastLookedRef.current=d.url; } if(d.channelId) setChannelId(d.channelId);
          setPlatform('YouTube');
          setLookMsg(`✓ Pulled “${d.name||'channel'}”${d.subs?` · ${d.subs} subs`:''}`);
          // Non-blocking Close duplicate check
          if(checkWh){ fetch(checkWh,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({deep:true,leads:[{key:0,channelId:d.channelId,url:d.url||u,emails:emails.split(/[,;\s]+/),name:d.name||name}]})})
            .then(r=>r.json()).then(c=>{ if(c&&(c.existing||[]).length) setOnClose_(true); }).catch(()=>{}); }
        } else if(d&&d.notFound){ setLookMsg("That channel URL doesn’t resolve — check the link or fill it in manually"); }
        else { setLookMsg("Couldn’t read that channel — fill it in manually"); }
      })
      .catch(()=>setLookMsg("Lookup failed — fill it in manually"))
      .finally(()=>setLooking(false));
  }
  // Auto-fetch: fire a lookup once the field holds a channel reference we haven't
  // already resolved (used on blur + debounced typing; paste calls lookup directly).
  function maybeLookup(v){
    const u=(typeof v==='string'?v:url).trim();
    if(!u || looking || u===lastLookedRef.current) return;
    if(!/youtu\.?be|youtube\.com|^@|^UC[\w-]{10,}/i.test(u)) return;
    lookup(u);
  }
  async function submit(e){ e.preventDefault(); const n=name.trim(); if(!n||saving) return;
    setSaving(true);
    try{
      // onAdd may run a live Close last-contact check before warning, so await it.
      const res=await onAdd({
        id: Date.now()+Math.floor(Math.random()*1e6),
        channelName:n, url:url.trim(), channelId, platform, niche:niche.trim(), followers:followers.trim(),
        emails: emails.split(/[,;\s]+/).map(x=>x.trim()).filter(Boolean),
        tags:[], campaigns:[], assignedTo:rep, dateAssigned:new Date().toISOString().split('T')[0],
        lastContactDate:null, channels:[n], addedAt:new Date().toISOString(), source:'manual',
        scrapedBy: rep || null,   // manually added under this rep — they sourced it
        history: [histEvent(rep,'scraped',{via:'added manually'})],
      });
      // Keep the form open if the add was blocked or the rep cancelled a warning.
      if(res!==false) onClose();
    } finally { setSaving(false); }
  }
  return (
    <div className="modal-overlay" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div className="modal" style={{maxWidth:480}}>
        <div className="modal-header">
          <div><h2>➕ Add Lead</h2><p style={{color:'var(--text-dim)',fontSize:13,marginTop:3}}>Manually add a lead under <b>{rep}</b></p></div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} style={{fontSize:16,padding:'4px 8px'}}>✕</button>
        </div>
        <form onSubmit={submit} style={{display:'flex',flexDirection:'column',gap:12}}>
          <div className="form-group"><label className="form-label">Channel URL <span style={{fontWeight:400,color:'var(--text-light)'}}>— paste or type, auto‑fills</span></label>
            <input value={url}
              onChange={e=>{ const v=e.target.value; setUrl(v); if(lookDebRef.current) clearTimeout(lookDebRef.current); lookDebRef.current=setTimeout(()=>maybeLookup(v),700); }}
              onBlur={()=>{ if(lookDebRef.current) clearTimeout(lookDebRef.current); maybeLookup(url); }}
              onPaste={e=>{ try{ const v=((e.clipboardData||window.clipboardData).getData('text')||'').trim(); if(/youtu\.?be|youtube\.com|^@|^UC/i.test(v)){ setUrl(v); if(lookDebRef.current) clearTimeout(lookDebRef.current); setTimeout(()=>lookup(v),0); } }catch(err){} }}
              placeholder="https://youtube.com/@… or /channel/UC…" style={{width:'100%'}}/>
            {(looking||lookMsg) && <div style={{fontSize:12,marginTop:5,color:looking?'var(--text-dim)':(lookMsg[0]==='✓'?'var(--success,#00875A)':'var(--text-dim)')}}>{looking?'🔍 Looking up channel…':lookMsg}</div>}
            {onClose_ && <div style={{fontSize:12,marginTop:6,background:'#FFF4E5',color:'#B45309',padding:'6px 9px',borderRadius:6,lineHeight:1.45}}>⚠ This channel is already in your <b>Close database</b>. You can still add it (e.g. a recycle lead) — just flagging it.</div>}
          </div>
          <div className="form-group"><label className="form-label">Channel Name *</label>
            <input value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. Bites with Lily"/></div>
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12}}>
            <div className="form-group"><label className="form-label">Platform</label>
              <select value={platform} onChange={e=>setPlatform(e.target.value)} style={{width:'100%'}}>{(typeof PLATFORMS!=='undefined'?PLATFORMS:['YouTube']).map(p=><option key={p}>{p}</option>)}</select></div>
            <div className="form-group"><label className="form-label">Followers / Subs</label>
              <input value={followers} onChange={e=>setFollowers(e.target.value)} placeholder="e.g. 120K"/></div>
          </div>
          <div className="form-group"><label className="form-label">Niche / Category</label>
            <input value={niche} onChange={e=>setNiche(e.target.value)} placeholder="e.g. Cooking"/></div>
          <div className="form-group"><label className="form-label">Email(s)</label>
            <input value={emails} onChange={e=>setEmails(e.target.value)} placeholder="comma or space separated"/></div>
          <div className="modal-footer"><div/><div className="modal-footer-right">
            <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={!name.trim()||saving}>{saving?'Checking…':'Add Lead'}</button>
          </div></div>
        </form>
      </div>
    </div>
  );
}

function RepDashboard({rep,leads,config,onEdit,onDelete,onBulkDelete,onBulkAssign,onValidateEmails,onCheckClose,onBack,canBack=false,onImportClose,onImportSmartReach,onAddLead,isLeadgen}) {
  function importToClose(r,ls){
    if(onImportClose) onImportClose(r,ls);
  }
  function importToSmartReach(r,ls,campId,campLabel){
    if(onImportSmartReach) onImportSmartReach(r,ls,campId,campLabel);
  }
  // SmartReach campaign picker: per-rep static list from config (July 3 setup).
  const srCampaignOpts = (config.smartReachCampaigns&&config.smartReachCampaigns[rep])||[];
  // myLeads = everything assigned to the rep (drives the stat cards & counts).
  // activeLeads = the rep's work queue shown in the table. A lead that has
  // "landed" in a dedicated status tab — Pending Qualification, Contacted, or
  // For Recycle — leaves this queue and is worked from that tab instead, so the
  // rep dashboard only holds leads still needing triage (Potential/HT/untagged).
  const myLeads = leads.filter(l=>l.assignedTo===rep);
  const activeLeads = myLeads.filter(l=>!hasTabStatusTag(l));
  const campColorMap={};
  (config.campaigns||[]).forEach(c=>campColorMap[c.id]=c.color);
  // The rep's lead count = only Potential + HT (their workable pipeline). Pending
  // Qualification / Contacted / For Recycle are assigned to them but NOT counted
  // here — they have their own tabs. (totalAssigned kept for reference/tooltips.)
  const totalAssigned=myLeads.length;
  const total=myLeads.filter(isWorkable).length;
  const active=total;
  const potentialLeads=myLeads.filter(l=>l.tags.includes('Potential'));   // campaign-ready set
  const potential=potentialLeads.length;
  // Only FRESH workable leads (not yet on Close) get pushed — Imported ones are
  // already in Close, so re-sending would duplicate them. WORKABLE = Potential OR
  // HT, so a high-ticket rep (e.g. Rein) can import their fresh HT leads too, not
  // just Potential-tagged ones.
  const freshPotential=myLeads.filter(l=>isWorkable(l) && isFresh(l));
  const fresh=freshPotential.length;
  // SmartReach gets EVERY emailable lead under the rep (any status, fresh or
  // imported) — unlike Close, which only takes Fresh leads. SmartReach dedupes
  // prospects by email on its side, so re-sends don't duplicate.
  const [srCsvCampaign,setSrCsvCampaign]=useState('');   // SmartReach CSV campaign filter ('' = all campaigns)
  // ── Dashboard "viewing day" ────────────────────────────────────────────────
  // The rep dashboard is scoped to ONE assignment day at a time (default = TODAY)
  // so reps work a clean daily batch instead of one big mixed list. '' = All dates.
  // A lead "belongs" to its assignment day (leadDayStr = dateAssigned, mixed formats
  // normalised). This day drives the leads table, the Contacted count, and the
  // SmartReach export together, so everything the rep sees stays in sync.
  const todayStr=ymdLocal(new Date());
  const [quotaDay,setQuotaDay]=useState(todayStr);   // YYYY-MM-DD, or '' for All dates
  const isDayView=!!quotaDay;
  const dayMatch=l=>leadDayStr(l)===quotaDay;
  // SmartReach CSV = the rep's workable (Potential/HT) leads with an email, scoped to
  // the campaign filter AND the viewing day (All dates → every day).
  const smartReachBase=myLeads.filter(l=>(l.emails||[]).length>0 && isWorkable(l) && !isSrBlockedEmail(l));   // ZeroBounce-invalid emails never go to SmartReach
  const smartReachByCamp=srCsvCampaign?smartReachBase.filter(l=>(l.campaigns||[]).includes(srCsvCampaign)):smartReachBase;
  const smartReachLeads=isDayView?smartReachByCamp.filter(dayMatch):smartReachByCamp;
  const srCount=smartReachLeads.length;
  const contacted=myLeads.filter(l=>isContacted(l)).length;
  const ht=myLeads.filter(l=>l.tags.includes('HT')).length;
  // Lead-gen credit: leads this person qualified and handed off to the sales team.
  // qualifiedBy survives the reassignment, so a lead-gen's performance is measured
  // by how many qualified leads they SOURCED, not by what's currently assigned to
  // them (which the auto-assign empties out).
  const handedOff=leads.filter(l=>l.qualifiedBy===rep);
  const handedOffCount=handedOff.length;
  const feats=config.features||{};

  // Daily quota tracker: for the selected day, how many open (still Potential,
  // not yet Contacted) leads the rep has per campaign. Because status is
  // single-select, a lead tagged Contacted loses its Potential tag and drops
  // out of these counts — so the day's potentials clear as she works them.
  const [showClose,setShowClose]=useState(false);
  const [showAdd,setShowAdd]=useState(false);
  // The leads TABLE, scoped to the viewing day (All dates → the full working set).
  const tableLeads=isDayView?activeLeads.filter(dayMatch):activeLeads;
  // "Contacted" count = leads the rep freshly tagged "Contacted" ON the viewing day
  // (by lastContactDate, not assignment day; excludes imported "Recently Contacted").
  // All dates → every direct-contacted lead.
  const dayContacted=isDayView
    ? myLeads.filter(l=>isDirectContacted(l) && String(l.lastContactDate||'').slice(0,10)===quotaDay).length
    : myLeads.filter(isDirectContacted).length;
  // ── Metric strip scope ─────────────────────────────────────
  // The strip must describe WHAT THE REP IS LOOKING AT. It used to mix scopes:
  // Total/Potential/HT/Fresh were all-time while the table (and Contacted) were
  // scoped to the viewing day — so JC saw "High Ticket 40" above a filtered table
  // showing 36, because 4 of those HT leads were assigned on a different day.
  // Now every tile follows the viewing day, and "All dates" restores the full totals.
  const scopedLeads=isDayView?myLeads.filter(dayMatch):myLeads;
  const sTotal=scopedLeads.filter(isWorkable).length;
  const sPotentialLeads=scopedLeads.filter(l=>l.tags.includes('Potential'));
  const sPotential=sPotentialLeads.length;
  const sFresh=scopedLeads.filter(l=>isWorkable(l)&&isFresh(l)).length;
  const sHt=scopedLeads.filter(l=>l.tags.includes('HT')).length;
  const scopeNote=isDayView?(quotaDay===todayStr?'today':quotaDay):'all dates';
  // Open (uncontacted) potentials per campaign, same scope as the tiles above.
  const openPotential=(campId)=>{ const c=(config.campaigns||[]).find(x=>x.id===campId)||{id:campId}; return sPotentialLeads.filter(l=>!isContacted(l)&&countsInCampaign(l,c)).length; };
  const openTotalAll=sPotentialLeads.filter(l=>!isContacted(l)).length;

  const repColor=(config.repColors||{})[rep]||'#5b5bd6';
  // ── Redesigned rep header (compact dark top zone) ──
  const SG="Verdana,sans-serif";
  const [menuOpen,setMenuOpen]=useState(false);
  const menuRef=useRef(null);
  useEffect(()=>{
    if(!menuOpen) return;
    const onDoc=e=>{ if(menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false); };
    const onKey=e=>{ if(e.key==='Escape') setMenuOpen(false); };
    document.addEventListener('mousedown',onDoc); document.addEventListener('keydown',onKey);
    return ()=>{ document.removeEventListener('mousedown',onDoc); document.removeEventListener('keydown',onKey); };
  },[menuOpen]);
  // One row in the Actions dropdown (light popover). Closes the menu on click.
  function menuRow(icon,label,onClick,opts){
    const o=opts||{}; const disabled=!!o.disabled;
    return (
      <button key={label} disabled={disabled}
        onClick={()=>{ if(disabled) return; if(onClick) onClick(); setMenuOpen(false); }}
        onMouseEnter={e=>{ if(!disabled) e.currentTarget.style.background='#2a2a34'; }}
        onMouseLeave={e=>{ e.currentTarget.style.background='transparent'; }}
        style={{display:'flex',alignItems:'center',gap:10,width:'100%',textAlign:'left',padding:'9px 11px',borderRadius:8,background:'transparent',border:'none',fontSize:13,fontFamily:'inherit',color:disabled?'#6b6b76':(o.danger?'#f87171':'#f4f4f5'),cursor:disabled?'not-allowed':'pointer'}}>
        <span style={{width:16,textAlign:'center',flexShrink:0}}>{icon}</span>{label}
      </button>
    );
  }
  // Horizontal metric strip (replaces the old two stat-card rows). Fixed rep
  // metrics, then one tile per campaign (open potentials), plus a lead-gen
  // "handed off" tally when relevant. All numbers reuse the counts computed above.
  // Every tile is scoped to the viewing day (scopeNote says which), so the strip
  // always agrees with the table underneath it. Tooltips carry the all-time figure.
  const stripMetrics=[
    {label:'Total',chip:'#818cf8',val:'#c7d2fe',value:sTotal,title:`Workable leads (Potential + High Ticket) for ${scopeNote} — ${total} all dates, out of ${totalAssigned} ever assigned incl. pending/contacted`},
    {label:'Potential',chip:'#34d399',val:'#a7f3d0',value:sPotential,title:`Potential leads for ${scopeNote} — ${potential} all dates`},
    {label:'Fresh',chip:'#a1a1aa',val:'#e4e4e7',value:sFresh,title:`Fresh Potential/HT leads not yet on Close (the import queue) for ${scopeNote} — ${fresh} all dates`},
    {label:!isDayView?'Contacted (all)':(quotaDay===todayStr?'Contacted (today)':'Contacted (that day)'),chip:'#e4e4e7',val:'#ffffff',value:dayContacted,title:'Contacted count for the viewing day (or all dates)'},
    {label:'High Ticket',chip:'#fb923c',val:'#fed7aa',value:sHt,title:`High Ticket leads for ${scopeNote} — ${ht} all dates`},
    ...(config.campaigns||[]).map(c=>({label:c.label,chip:c.color,val:c.color,value:openPotential(c.id),title:`${rep}'s open (uncontacted) Potential leads in ${c.label}`})),
  ];
  // Handed Off is a lifetime credit (it follows qualifiedBy across reassignment),
  // so it is deliberately NOT day-scoped and doesn't carry the scope caption.
  if(isLeadgen||handedOffCount>0) stripMetrics.push({label:'Handed Off',chip:'#a78bfa',val:'#ddd6fe',value:handedOffCount,scoped:false,title:`Leads ${rep} qualified & handed to the sales team — all time, credited to ${rep} even after reassignment`});
  const srFilename=`${rep}${srCsvCampaign?'_'+srCsvCampaign.replace(/[^\w]+/g,''):''}${isDayView?'_'+quotaDay:''}_smartreach.csv`;
  // The rep header now lives INSIDE the LeadsTable toolbar (one single line):
  //   [← Back] = toolbarStart (left, replaces the table search),
  //   [Close search · date · Add · Actions] = toolbarEnd (right).
  // Only shown when there's a previous view to return to; goes to that view (not always Home).
  const backBtn = canBack ? (
    <button className="btn btn-outline btn-sm" onClick={onBack} title="Back to your previous page"
      style={{display:'flex',alignItems:'center',gap:6}}>
      <span style={{fontSize:14,lineHeight:0}}>←</span> Back
    </button>
  ) : null;
  const repActions = (
    <>
      {!isLeadgen && (config.closeSearchWebhook||'').trim() && <MiniCloseSearch config={config}/>}
      <input type="date" value={quotaDay} max={todayStr} onChange={e=>setQuotaDay(e.target.value)}
        title="Pick a day to see only the leads assigned that day"
        style={{border:`1px solid ${isDayView?'var(--accent)':'var(--border)'}`,borderRadius:10,padding:'6px 10px',fontSize:12.5,color:'var(--text)',background:'var(--card)',fontFamily:'inherit',cursor:'pointer'}}/>
      <button className={quotaDay===todayStr?'btn btn-primary btn-sm':'btn btn-outline btn-sm'} onClick={()=>setQuotaDay(todayStr)}>Today</button>
      <button className={!isDayView?'btn btn-primary btn-sm':'btn btn-outline btn-sm'} onClick={()=>setQuotaDay('')} title="Show every day's leads">All dates</button>
      <div className="toolbar-sep"/>
      <button className="btn btn-primary btn-sm" onClick={()=>setShowAdd(true)} title={`Manually add a lead under ${rep}`}>+ Add Lead</button>
      <div style={{position:'relative'}} ref={menuRef}>
        <button className="btn btn-outline btn-sm" onClick={()=>setMenuOpen(o=>!o)} aria-label="More actions" aria-expanded={menuOpen}>
          Actions <span style={{fontSize:11,color:'var(--text-dim)'}}>▾</span>
        </button>
        {menuOpen && (
          <div style={{position:'absolute',top:'calc(100% + 8px)',right:0,background:'#1b1b23',border:'1px solid #2f2f3a',borderRadius:12,boxShadow:'0 16px 40px -12px rgba(0,0,0,.5)',padding:6,minWidth:214,zIndex:60,display:'flex',flexDirection:'column',gap:1}}>
            {!isLeadgen && menuRow('⬆',`Send ${fresh} to Close.io`,()=>{ if(!window.confirm(`Send ${fresh} fresh lead${fresh!==1?'s':''} to Close?\n\nThis pushes ${fresh!==1?'them':'it'} into the Close CRM and marks ${fresh!==1?'them':'it'} as Imported.`)) return; importToClose(rep,freshPotential); },{disabled:!fresh})}
            {onValidateEmails && menuRow('✅',`Validate emails (${tableLeads.filter(l=>(l.emails&&l.emails.length)||l.email).length})`,()=>onValidateEmails(tableLeads))}
            {onCheckClose && menuRow('☁',`Check Close status (${tableLeads.filter(l=>(l.tags||[]).includes('Potential')||(l.tags||[]).includes('HT')||(l.tags||[]).includes('High-Ticket')).length})`,()=>onCheckClose(tableLeads))}
            {feats.exportCSV && menuRow('⬇','Export CSV',()=>exportCSV(myLeads,`${rep}_leads.csv`))}
            {feats.exportPDF && menuRow('🖨','Export PDF',()=>exportPDF(rep))}
          </div>
        )}
      </div>
    </>
  );
  return (
    <div style={{display:'flex',flexDirection:'column',flex:1,overflow:'hidden'}}>
      <LeadsTable
        leads={tableLeads} onEdit={onEdit} onDelete={onDelete} onBulkDelete={onBulkDelete} onBulkAssign={onBulkAssign}
        showAssigned showCampaign showOrigin hideRepFilter config={config} feats={feats} campColorMap={campColorMap}
        hideSearch toolbarStart={backBtn} toolbarEnd={repActions}
        /* SmartReach API auto-send (re-enabled 2026-07-28). owner_id is set to the
           rep on the edge function, so a NEW prospect is owned correctly. Known
           SmartReach limitation: a re-push of an email that already exists keeps
           its FIRST owner (the assign_owner API is 403-gated for our plan). */
        smartReachSend={isLeadgen?null:{ campaigns: srCampaignOpts, onSend:(ls,cid,clabel)=>importToSmartReach(rep,ls,cid,clabel) }}
        closeSend={isLeadgen?null:{ onSend:(ls)=>importToClose(rep,ls) }}
        hideExport
        filename={`${rep}_leads`} printTitle={`${rep}'s Lead Report`}
      />
      {showClose && <MyCloseLeads rep={rep} config={config} onClose={()=>setShowClose(false)}/>}
      {showAdd && <AddLeadModal rep={rep} config={config} onAdd={onAddLead} onClose={()=>setShowAdd(false)}/>}
    </div>
  );
}

// ─── REP SELECT SCREEN ────────────────────────────────────
function RepSelectScreen({leads,config,activeRep,onSelect}) {
  return (
    <div className="rep-select-screen">
      <div className="rep-select-title">
        <h2>Select Your Profile</h2>
        <p>Choose your name to log in and manage your assigned leads</p>
      </div>
      <div className="rep-grid">
        {(config.salesReps||[]).map(r=>{
          const active=leads.filter(l=>l.assignedTo===r&&isWorkable(l)).length;
          const total=leads.filter(l=>l.assignedTo===r).length;
          const isOnline=activeRep===r;
          const color=(config.repColors||{})[r]||'#6366F1';
          return (
            <div key={r} className={`rep-card-btn${isOnline?' rep-card-online':''}`} onClick={()=>onSelect(r)}
              style={isOnline?{borderColor:color,boxShadow:`0 0 0 3px ${color}30`}:{}}>
              <RepAvatar rep={r} config={config} size={64} online={isOnline} bgOverride="var(--card)"/>
              <div className="rep-name">{r}</div>
              <div className="rep-leads">{active} active · {total} total</div>
              {isOnline&&<div style={{fontSize:10,fontWeight:700,color,marginTop:2}}>● Currently logged in</div>}
            </div>
          );
        })}
      </div>
      <button className="btn btn-ghost btn-sm" onClick={()=>onSelect(activeRep)}>← Back</button>
    </div>
  );
}

// ─── CONTACTED VIEW ──────────────────────────────────────
// Editable "Last Contacted" cell — click the date to correct it (e.g. to match
// what Close shows) so the recycle clock counts from the right day.
function EditableContactDate({lead,effective,onCommit}){
  const cur = effective ? ymdLocal(effective.date) : '';
  const [editing,setEditing]=useState(false);
  const [val,setVal]=useState(cur);
  useEffect(()=>{ if(!editing) setVal(cur); },[cur,editing]);
  const todayStr=ymdLocal(new Date());
  function commit(){ setEditing(false); const v=(val||'').trim(); if(v && v!==cur) onCommit(v); }
  if(editing){
    return <input type="date" value={val} max={todayStr} autoFocus
      onChange={e=>setVal(e.target.value)} onBlur={commit}
      onKeyDown={e=>{ if(e.key==='Enter') commit(); if(e.key==='Escape'){ setVal(cur); setEditing(false); } }}
      style={{fontSize:12,padding:'2px 4px',border:'1px solid var(--accent)',borderRadius:4,background:'var(--card)',color:'var(--text)'}}/>;
  }
  return (
    <span onClick={()=>setEditing(true)} title="Click to correct the last-contacted date"
      style={{cursor:'pointer',borderBottom:'1px dashed var(--text-light)',paddingBottom:1,whiteSpace:'nowrap'}}>
      {effective ? ymdLocal(effective.date) : <span style={{color:'var(--accent)'}}>+ set date</span>}
      {effective && effective.manual ? <span style={{fontSize:10,color:'var(--warn)',marginLeft:5}} title="Manually corrected">· manual</span>
        : effective && effective.fromClose ? <span style={{fontSize:10,color:'var(--accent)',marginLeft:5}} title="Most recent email/call from Close">· Close</span> : null}
      <span style={{fontSize:10,color:'var(--text-light)',marginLeft:4}}>✎</span>
    </span>
  );
}
// Per-row "Re-potential" control for the Contacted tab. Collapsed to a single
// button; clicking ARMS an inline confirm with a native <select> of reps (so the
// menu is never clipped by the scrolling table). Pre-selects the lead's current
// rep, so the default is "send it back to the same rep". Confirm → onConfirm(rep).
function RePotentialAction({reps, defaultRep, onConfirm}){
  const [armed,setArmed]=useState(false);
  const [rep,setRep]=useState(defaultRep||'');
  useEffect(()=>{ if(armed) setRep(defaultRep||''); },[armed]);
  const opts=[...new Set([...(reps||[]), defaultRep].filter(Boolean))];
  if(!armed) return <button className="btn btn-ghost btn-xs" title="Re-potential — tag this lead Potential and move it back into a rep's active queue, even before it's due to recycle" onClick={()=>setArmed(true)}>⚡ Re-potential</button>;
  return (
    <span style={{display:'inline-flex',alignItems:'center',gap:5}} onClick={e=>e.stopPropagation()}>
      <select value={rep} onChange={e=>setRep(e.target.value)} title="Assign the re-potentialed lead to this rep"
        style={{padding:'4px 6px',border:'1px solid var(--border)',borderRadius:6,fontSize:11.5,background:'var(--card)',color:'var(--text)',maxWidth:116,fontFamily:'inherit'}}>
        <option value="">— pick rep —</option>
        {opts.map(r=><option key={r} value={r}>{r}</option>)}
      </select>
      <button className="btn btn-primary btn-xs" disabled={!rep} title="Confirm — tag Potential & assign" onClick={()=>{ if(rep){ onConfirm(rep); setArmed(false); } }}>✓ Potential</button>
      <button className="btn btn-ghost btn-xs" title="Cancel" onClick={()=>setArmed(false)}>✕</button>
    </span>
  );
}
function ContactedView({leads,onSave,onDelete,onBulkDelete,onBulkAssign,onRePotential,currentUser,isAdmin,config,campColorMap,addToast}) {
  const contacted=leads.filter(l=>isContacted(l) && !isEmailParked(l));   // dead emails live in Invalid Emails
  const today=new Date();
  // Pull each pushed lead's most recent CONTACT date from Close so the recycle
  // clock counts from the LAST touch, not the first-contacted date.
  const [closeContacts,setCloseContacts]=useState({});
  const closeIds=contacted.map(l=>l.closeLeadId).filter(Boolean);
  const closeIdsKey=[...new Set(closeIds)].sort().join(',');
  useEffect(()=>{
    if(!closeIdsKey) return;
    const base=(config.supabaseUrl||'').trim(); if(!base) return;
    fetch(base+'/functions/v1/close-last-contact',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({leadIds:closeIdsKey.split(',')})})
      .then(r=>r.json()).then(res=>{ if(!res||!res.ok) return; const c=res.contacts||{}; const st=res.statuses||{}; const wonMap=res.won||{}; setCloseContacts(c);
        // AUTO-FILL: persist Close's last-email/activity date onto the lead when the
        // rep never set one manually. Without this the date only showed here — the
        // recycle clock in other views + the server recycle job read l.lastContactDate,
        // which stayed empty, so leads that reps forgot to date never recycled on time.
        // Only writes on a real change (converges); capped per pass so a big Contacted
        // list backfills gradually across visits instead of one giant write burst.
        if(onSave){ let wrote=0; const CAP=300;
          for(const l of contacted){ if(wrote>=CAP) break;
            if(!l.closeLeadId) continue;
            // WON in Close → it's a signed partner; tag Partner so it leaves Contacted
            // and never ages into recycle. Takes priority over the date backfill.
            if((wonMap[l.closeLeadId]===true || isWonCloseStatus(st[l.closeLeadId])) && !(l.tags||[]).includes('Partner')){
              onSave({...l, tags:[...(l.tags||[]).filter(t=>t!=='For Recycle'&&t!=='Contacted'), 'Partner']}); wrote++; continue;
            }
            // One combined write: persist the Close status (for the rejected badge)
            // and, unless the rep set the date manually, the last-contact date.
            const patch={};
            const cs=st[l.closeLeadId]||'';
            if(cs && cs!==(l.closeStatus||'')) patch.closeStatus=cs;
            if(!l.contactDateManual){
              const raw=c[l.closeLeadId]; const d=raw?toLocalDay(raw):null;
              if(d){ const ymd=ymdLocal(d); const curD=l.lastContactDate?toLocalDay(l.lastContactDate):null; const cur=curD?ymdLocal(curD):'';
                if(ymd && ymd!==cur){ patch.lastContactDate=ymd; patch.contactDateManual=false; } }
            }
            if(Object.keys(patch).length){ onSave({...l, ...patch}); wrote++; }
          }
        }
      }).catch(()=>{});
  },[closeIdsKey]);
  // Effective "last contact" = the most recent of Close's last touch and the
  // manually-logged date. Returns {date, fromClose}.
  function effectiveContact(l){
    // A manually-corrected date is AUTHORITATIVE — reps set it when Close and the
    // dashboard disagree, so it overrides the auto-pulled Close date entirely.
    if(l.contactDateManual && l.lastContactDate){ const d=toLocalDay(l.lastContactDate); return d?{date:d, fromClose:false, manual:true}:null; }
    let best=null, fromClose=false;
    const cc=l.closeLeadId&&closeContacts[l.closeLeadId];
    if(cc){ const d=toLocalDay(cc); if(d){ best=d; fromClose=true; } }
    if(l.lastContactDate){ const d=toLocalDay(l.lastContactDate); if(d && (!best||d>best)){ best=d; fromClose=false; } }
    return best?{date:best,fromClose}:null;
  }
  function recycleInfo(l){
    const e=effectiveContact(l);
    if(!e) return null;
    const diff=dayDiff(e.date, today);   // whole calendar days, timezone-safe
    if(diff==null) return null;
    const threshold=recycleThresholdDays(l);
    const left=threshold-diff;
    const nd=threshold>=90?14:7, nw=threshold>=90?30:14;
    return{threshold,diff,left,color:left<=nd?'var(--danger)':left<=nw?'var(--warn)':'var(--success)'};
  }
  // Manual reset: stamp today's contact date (works for any lead, incl. ones not in Close).
  function logContact(l){ if(onSave){ onSave({...l,lastContactDate:ymdLocal(today),contactDateManual:false}); if(addToast) addToast(`Logged a contact for "${l.channelName}" — recycle clock reset`,'success'); } }
  // Rep manually corrects the last-contacted date (e.g. to match Close). Marks it
  // as a manual override so it drives the recycle clock instead of the Close date.
  function setContactDate(l,dateStr){ if(onSave && dateStr){ onSave({...l,lastContactDate:dateStr,contactDateManual:true}); if(addToast) addToast(`Last-contacted date set to ${dateStr} for "${l.channelName}"`,'success'); } }
  // Deep-link to the lead's page in Close (only leads with a resolved Close id).
  const closeUrl=id=>closeLeadUrl({closeLeadId:id});

  // Backfill the Close lead id for contacted leads that ARE in Close but don't
  // have it stored (imported outside the dashboard, matched by email, etc.).
  // close-check now returns the matched id (channel-id first, then email); we
  // persist it so the lead gets the ☁ Close link AND an accurate recycle date.
  const [closeChecked,setCloseChecked]=useState(()=>new Set());
  const triedCloseRef=useRef(new Set());
  const needResolve=contacted.filter(l=>!l.closeLeadId && (l.channelId||l.url||(l.emails||[]).length));
  const needResolveKey=needResolve.map(l=>l.id).join(',');
  useEffect(()=>{
    const wh=(config.closeCheckWebhook||'').trim(); if(!wh) return;
    const toTry=needResolve.filter(l=>!triedCloseRef.current.has(l.id));
    if(!toTry.length) return;
    toTry.forEach(l=>triedCloseRef.current.add(l.id));
    const batch=toTry.slice(0,200);   // protect Close from big bursts
    const markChecked=()=>setCloseChecked(prev=>{ const n=new Set(prev); batch.forEach(l=>n.add(String(l.id))); return n; });
    fetch(wh,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({leads:batch.map(l=>({key:l.id,channelId:l.channelId,url:l.url,emails:l.emails}))})})
      .then(r=>r.json())
      .then(resp=>{
        const ids=(resp&&resp.ids)||{};
        Object.keys(ids).forEach(key=>{
          const id=ids[key]; const lead=contacted.find(l=>String(l.id)===String(key));
          if(lead && id && !lead.closeLeadId && onSave) onSave({...lead,closeLeadId:id});
        });
        markChecked();
      })
      .catch(()=>markChecked());
  },[needResolveKey]);

  // Column-header sort + filter, same UX as the main lead table (ColHeader).
  const [sortCol,setSortCol]=useState('');
  const [sortDir,setSortDir]=useState('asc');
  const [colFilter,setColFilter]=useState({});
  const [openFilterCol,setOpenFilterCol]=useState(null);
  const [histLead,setHistLead]=useState(null);
  // Free-text search + pagination: Contacted grew to thousands of rows and used to
  // render ALL of them with no search box, freezing the tab. Now it filters + pages.
  const [search,setSearch]=useState('');
  const [page,setPage]=useState(1);
  const PAGE_SIZE=50;
  useEffect(()=>{ setPage(1); },[search, colFilter.campaign, colFilter.assignedTo, colFilter.emails]);
  function handleSort(col,dir){ setSortCol(col); setSortDir(dir||'asc'); }
  const colHeaderProps={sortCol,sortDir,onSort:handleSort,leads:contacted,colFilter,setColFilter,openFilterCol,setOpenFilterCol,config};
  const rows=contacted.filter(l=>{
    if(search){ const s=search.toLowerCase(); const hay=[l.channelName,l.niche,l.platform,l.url,l.channelId,l.handle,l.assignedTo,...(l.emails||[])].map(v=>String(v==null?'':v).toLowerCase()); if(!hay.some(h=>h.includes(s))) return false; }
    if(colFilter.campaign){ if(colFilter.campaign==='None'){ if((l.campaigns||[]).length>0) return false; } else if(!(l.campaigns||[]).includes(colFilter.campaign)) return false; }
    if(colFilter.assignedTo){ if(colFilter.assignedTo==='Unassigned'){ if(l.assignedTo) return false; } else if(l.assignedTo!==colFilter.assignedTo) return false; }
    if(colFilter.emails){ const n=(l.emails||[]).filter(Boolean).length; if(colFilter.emails==='No email' ? n>0 : n===0) return false; }
    if(colFilter.followers){ const b=FOLLOWER_BUCKETS.find(x=>x.label===colFilter.followers); if(b && !b.test(parseFollowers(l.followers))) return false; }
    return true;
  }).sort((a,b)=>{
    if(!sortCol) return 0;
    const dir=sortDir==='asc'?1:-1;
    if(sortCol==='channelName') return dir*String(a.channelName||'').localeCompare(String(b.channelName||''));
    if(sortCol==='assignedTo') return dir*String(a.assignedTo||'').localeCompare(String(b.assignedTo||''));
    if(sortCol==='campaign') return dir*(a.campaigns||[]).join(',').localeCompare((b.campaigns||[]).join(','));
    if(sortCol==='followers'){ const fa=parseInt(String(a.followers).replace(/[^0-9]/g,''))||0, fb=parseInt(String(b.followers).replace(/[^0-9]/g,''))||0; return dir*(fa-fb); }
    if(sortCol==='lastContact'){ const da=effectiveContact(a),db=effectiveContact(b); return dir*((da?da.date.getTime():0)-(db?db.date.getTime():0)); }
    if(sortCol==='daysSince'){ const ra=recycleInfo(a),rb=recycleInfo(b); return dir*((ra?ra.diff:-1)-(rb?rb.diff:-1)); }
    if(sortCol==='recycleIn'){ const ra=recycleInfo(a),rb=recycleInfo(b); return dir*((ra?ra.left:99999)-(rb?rb.left:99999)); }
    if(sortCol==='emails'){ const ea=(a.emails||[]).filter(Boolean)[0]||'', eb=(b.emails||[]).filter(Boolean)[0]||''; if(!ea&&eb) return 1; if(ea&&!eb) return -1; return dir*ea.localeCompare(eb); }
    return 0;
  });
  const totalPages=Math.max(1, Math.ceil(rows.length/PAGE_SIZE));
  const curPage=Math.min(page, totalPages);
  const pageRows=rows.slice((curPage-1)*PAGE_SIZE, curPage*PAGE_SIZE);
  return (
    <div style={{display:'flex',flexDirection:'column',flex:1,overflow:'auto'}}>
      <div style={{padding:'16px 24px',borderBottom:'1px solid var(--border)',background:'var(--card)',display:'flex',gap:12,flexShrink:0}}>
        <div className="stat-card accent" style={{flex:1}}><div className="stat-label">Total Contacted</div><div className="stat-value">{contacted.length}</div></div>
        <div className="stat-card green" style={{flex:1}}><div className="stat-label">VIRALS (30-day recycle)</div><div className="stat-value">{contacted.filter(l=>l.campaigns.includes('VIRALS')||l.campaigns.includes('VVV')).length}</div></div>
        <div className="stat-card orange" style={{flex:1}}><div className="stat-label">MSN (90-day recycle)</div><div className="stat-value">{contacted.filter(l=>l.campaigns.includes('MSN')).length}</div></div>
        <div className="stat-card" style={{flex:1}}><div className="stat-label">Recycle Soon (&lt;14d)</div><div className="stat-value" style={{color:'var(--danger)'}}>{contacted.filter(l=>{const r=recycleInfo(l);return r&&r.left<=14&&r.left>0;}).length}</div></div>
      </div>
      <div style={{padding:'10px 24px',borderBottom:'1px solid var(--border)',display:'flex',alignItems:'center',gap:12,flexShrink:0}}>
        <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search channels, niches, platforms…"
          style={{padding:'7px 12px',border:'1px solid var(--border)',borderRadius:8,fontSize:13,minWidth:280,outline:'none',background:'var(--card)',color:'var(--text)'}}/>
        <span style={{fontSize:12.5,color:'var(--text-dim)'}}>
          {(()=>{const f=!!(search||colFilter.campaign||colFilter.assignedTo||colFilter.emails);return `${rows.length} contacted lead${rows.length!==1?'s':''}${f?' (filtered)':''}`;})()}
        </span>
        <div style={{flex:1}}/>
        {(config.closeSearchWebhook||'').trim() && <MiniCloseSearch config={config}/>}
        <button className="btn btn-outline btn-sm" title="Download the leads shown below (filtered set if a filter is on, otherwise all contacted) as a CSV for back-tracking"
          onClick={()=>{
            if(!rows.length){ addToast&&addToast('No contacted leads to export','info'); return; }
            const filtered=!!(colFilter.campaign||colFilter.assignedTo||colFilter.emails);
            exportCSV(rows, `contacted_leads_${ymdLocal(today)}${filtered?'_filtered':''}.csv`);
            addToast&&addToast(`Exported ${rows.length} contacted lead(s) as CSV`,'success');
          }}>⬇ Download CSV</button>
      </div>
      <table className="leads-table">
        <thead><tr>
          <ColHeader col="channelName" label="Channel" {...colHeaderProps}/>
          <ColHeader col="followers" label="Followers" {...colHeaderProps}/>
          <ColHeader col="emails" label="Email" {...colHeaderProps}/>
          <ColHeader col="campaign" label="Campaign" {...colHeaderProps}/>
          <ColHeader col="assignedTo" label="Assigned To" {...colHeaderProps}/>
          <ColHeader col="lastContact" label="Last Contacted" {...colHeaderProps}/>
          <ColHeader col="daysSince" label="Days Since Contact" {...colHeaderProps}/>
          <ColHeader col="recycleIn" label="Recycle In" {...colHeaderProps}/>
          <th>Actions</th>
        </tr></thead>
        <tbody>
          {rows.length===0&&<tr><td colSpan={9} style={{textAlign:'center',padding:32,color:'var(--text-dim)'}}>{contacted.length===0?'No contacted leads yet':'No contacted leads match the filters'}</td></tr>}
          {pageRows.map(l=>{
            const r=recycleInfo(l);
            const e=effectiveContact(l);
            const email=(l.emails||[])[0];
            const cUrl=closeUrl(l.closeLeadId);
            return(
              <tr key={l.id} className={getRowClass(l)}>
                <td>
                  {l.url
                    ? <a href={l.url} target="_blank" rel="noopener noreferrer" style={{fontWeight:600,fontSize:13,color:'var(--accent)',textDecoration:'none'}} title={`Open ${l.channelName} on ${l.platform}`}>{l.channelName}</a>
                    : <div style={{fontWeight:600,fontSize:13}}>{l.channelName}</div>}
                  <div style={{fontSize:11,color:'var(--text-dim)'}}>{PLATFORM_ICON[l.platform]} {l.platform}{l.niche?` · ${l.niche}`:''}</div>
                </td>
                <td><span className="followers-val">{l.followers||'—'}</span></td>
                <td style={{maxWidth:180}}>{email
                  ? <a href={`mailto:${email}`} style={{fontSize:11.5,color:'var(--accent)',textDecoration:'none',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',display:'block'}} title={email}>{email}</a>
                  : <span style={{color:'var(--text-light)',fontSize:11}}>—</span>}</td>
                <td>{l.campaigns.length?l.campaigns.map(c=><span key={c} style={{color:campColorMap[c]||'var(--accent)',fontWeight:700,fontSize:12,marginRight:8}}>{c}</span>):<span style={{color:'var(--text-dim)'}}>—</span>}</td>
                <td>{l.assignedTo||<span style={{color:'var(--text-dim)'}}>—</span>}</td>
                <td><EditableContactDate lead={l} effective={e} onCommit={v=>setContactDate(l,v)}/></td>
                <td>{r?<span style={{fontWeight:600,color:r.diff>0?'var(--text-dim)':'var(--text)'}}>{r.diff} day{r.diff!==1?'s':''}</span>:<span style={{color:'var(--text-dim)'}}>—</span>}</td>
                <td>{r?<span style={{fontWeight:700,color:r.color}}>{r.left<=0?'⚠ Ready to Recycle':`${r.left}d`}</span>:<span style={{color:'var(--text-dim)'}}>—</span>}</td>
                <td>
                  <div style={{display:'flex',gap:6,alignItems:'center',whiteSpace:'nowrap'}}>
                    {cUrl
                      ? <a href={cUrl} target="_blank" rel="noopener noreferrer" className="btn btn-outline btn-xs" title="Open this lead in Close.io to see the full record, emails & activity">☁ Close</a>
                      : (!l.closeLeadId && (l.channelId||l.url||(l.emails||[]).length) && !closeChecked.has(String(l.id)))
                        ? <span style={{fontSize:10.5,color:'var(--text-light)'}} title="Looking this lead up in Close…">checking Close…</span>
                        : <span style={{fontSize:10.5,color:'var(--text-light)'}} title="Not found in Close">not in Close</span>}
                    <button className="btn btn-ghost btn-xs" title="Log a contact today — resets the recycle clock" onClick={()=>logContact(l)}>✓ Log contact</button>
                    {onRePotential && isAdmin && <RePotentialAction reps={config.salesReps||[]} defaultRep={l.assignedTo||''} onConfirm={rep=>onRePotential([l.id],rep)}/>}
                    <button className="btn-icon" onClick={()=>setHistLead(l)} title={humanScraper(l)?`History — scraped by ${humanScraper(l)}`:'History — who scraped & qualified this lead'}>🕘</button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {totalPages>1 && <div style={{display:'flex',justifyContent:'center',alignItems:'center',gap:14,padding:'14px',flexShrink:0}}>
        <button className="btn btn-outline btn-sm" disabled={curPage<=1} onClick={()=>setPage(curPage-1)}>← Prev</button>
        <span style={{fontSize:12.5,color:'var(--text-dim)'}}>Page {curPage} of {totalPages} · {rows.length} lead{rows.length!==1?'s':''}</span>
        <button className="btn btn-outline btn-sm" disabled={curPage>=totalPages} onClick={()=>setPage(curPage+1)}>Next →</button>
      </div>}
      {histLead&&<LeadHistoryModal lead={leads.find(l=>l.id===histLead.id)||histLead} onClose={()=>setHistLead(null)}/>}
    </div>
  );
}

// ─── GOOGLE SHEETS: fetch a worksheet BY TAB NAME ─────────
// Used by the Agency import: addresses a tab by name (not gid) via the gviz
// JSONP endpoint (the same CORS-free mechanism the main importer uses), so a
// sheet tab can be matched to an agency folder of the same name.
function gsExtractId(raw){ const m=String(raw||'').match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/); return m?m[1]:null; }
function gsJsonp(id, selector){
  return new Promise((resolve,reject)=>{
    const cb='__gsx_'+Date.now()+'_'+Math.floor(Math.random()*1e6);
    const s=document.createElement('script');
    s.src=`https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:json;responseHandler:${cb}&${selector}`;
    const timer=setTimeout(()=>{cleanup();reject(new Error('Timeout'));},12000);
    function cleanup(){ try{delete window[cb];}catch(e){} s.remove(); clearTimeout(timer); }
    window[cb]=data=>{cleanup();resolve(data);};
    s.onerror=()=>{cleanup();reject(new Error('Network/script error'));};
    document.head.appendChild(s);
  });
}
function gsFetchTableByName(id, sheetName){
  return gsJsonp(id, 'headers=1&sheet='+encodeURIComponent(sheetName)).then(data=>{
    if(!data) throw new Error('No response');
    if(data.status==='error') throw new Error('No tab named "'+sheetName+'"');
    if(!data.table) throw new Error('No table');
    const headers=(data.table.cols||[]).map(c=>(c.label||c.id||'').trim());
    const rows=(data.table.rows||[]).map(r=>(r.c||[]).map(cell=>{ if(!cell||cell.v==null) return ''; if(cell.f!=null) return String(cell.f); return String(cell.v).trim(); }));
    return {headers, rows};
  });
}
// Column auto-map + row→lead builder, mirroring the main Sheets importer's
// conventions so agency tabs ingest identically (keep these two in sync).
function gsAutoMap(headers){
  const ALIASES={
    channelName:['channel name','channel','name','creator','creator name','handle'],
    url:['url','channel url','profile url','youtube url','youtube link'],
    platform:['platform','social','network'],
    niche:['niche','category','topic','industry','vertical'],
    followers:['followers','subscribers','subs','audience','reach','follower count'],
    emails:['email','emails','email address','contact email'],
    tags:['tags','tag','status','label','stage'],
    campaigns:['services','service','campaign','campaigns'],
    assignedTo:['assigned to','assigned','sales rep','lg scraper','scraper','rep','owner','agent'],
    dateAssigned:['date of dump','date assigned','dump date','date'],
    imported:['imported','is imported','import status'],
  };
  const r={};
  (headers||[]).forEach((h,i)=>{ const low=String(h).toLowerCase().trim(); for(const[field,aliases]of Object.entries(ALIASES)){ if(!r[field]&&aliases.some(a=>low.includes(a))) r[field]=String(i); } });
  return r;
}
function gsRowsToLeads(rows, mapping, idBase, defaultRep){
  const today=new Date().toISOString().split('T')[0];
  const get=(row,key)=>mapping[key]!==undefined?String(row[parseInt(mapping[key])]||'').trim():'';
  return (rows||[]).filter(r=>r.some(c=>String(c).trim())).map((row,i)=>{
    const emails=get(row,'emails').split(/[;,]/).map(e=>e.trim()).filter(Boolean);
    const tags=[...new Set(get(row,'tags').split(/[;,]/).map(canonTag).filter(Boolean))];
    const campaigns=get(row,'campaigns').split(/[;,]/).map(c=>c.trim()).filter(Boolean);
    const name=get(row,'channelName')||`Row ${i+1}`;
    const rep=get(row,'assignedTo')||defaultRep||null;
    const dateRaw=get(row,'dateAssigned');
    const impRaw=get(row,'imported').trim().toLowerCase();
    const imported=['yes','y','true','1'].includes(impRaw)?true:['no','n','false','0'].includes(impRaw)?false:undefined;
    let addedAt=new Date().toISOString();
    if(dateRaw){ const t=new Date(dateRaw).getTime(); if(!isNaN(t)) addedAt=new Date(t).toISOString(); }
    return{id:(idBase||Date.now())+i,channelName:name,url:get(row,'url'),platform:get(row,'platform')||'YouTube',niche:get(row,'niche'),followers:get(row,'followers'),emails,tags,campaigns,assignedTo:rep,dateAssigned:(dateRaw||(rep?today:null)),lastContactDate:null,channels:[name],imported,addedAt,agency:get(row,'agency')||null};
  });
}

// ─── GOOGLE SHEETS IMPORT ────────────────────────────────
function GoogleImportView({onImport,addToast}) {
  const [url,setUrl]=useState('');
  const [loading,setLoading]=useState(false);
  const [preview,setPreview]=useState(null);
  const [mapping,setMapping]=useState({});

  const FIELDS=[
    {key:'channelName',label:'Channel Name',required:true},
    {key:'url',label:'Channel URL'},
    {key:'platform',label:'Platform'},
    {key:'niche',label:'Niche'},
    {key:'followers',label:'Followers'},
    {key:'emails',label:'Email(s)'},
    {key:'tags',label:'Tags / Status'},
    {key:'campaigns',label:'Campaign / Services'},
    {key:'assignedTo',label:'Assigned To / Scraper'},
    {key:'dateAssigned',label:'Date (of Dump)'},
    {key:'imported',label:'Imported (Yes/No)'},
  ];

  function extractSheetId(raw){const m=raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);return m?m[1]:null;}
  function extractGid(raw){const m=raw.match(/[?&#]gid=(\d+)/);return m?m[1]:'0';}

  async function fetchDirectCSV(id,gid){
    const csvUrl=`https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`;
    const res=await fetch(csvUrl,{mode:'cors'});
    if(!res.ok) throw new Error('HTTP '+res.status);
    return await res.text();
  }

  async function fetchViaCorsProxy(id,gid){
    const csvUrl=encodeURIComponent(`https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`);
    const res=await fetch(`https://corsproxy.io/?${csvUrl}`);
    if(!res.ok) throw new Error('Proxy HTTP '+res.status);
    return await res.text();
  }

  async function fetchViaAllOrigins(id,gid){
    const csvUrl=encodeURIComponent(`https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`);
    const res=await fetch(`https://api.allorigins.win/raw?url=${csvUrl}`);
    if(!res.ok) throw new Error('AllOrigins HTTP '+res.status);
    return await res.text();
  }

  function fetchViaJsonp(id,gid){
    return new Promise((resolve,reject)=>{
      const cb='__gs_'+Date.now();
      const s=document.createElement('script');
      s.src=`https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:json;responseHandler:${cb}&gid=${gid}`;
      const timer=setTimeout(()=>{cleanup();reject(new Error('Timeout'));},12000);
      function cleanup(){try{delete window[cb];}catch(e){}s.remove();clearTimeout(timer);}
      window[cb]=data=>{cleanup();resolve(data);};
      s.onerror=()=>{cleanup();reject(new Error('Script error'));};
      document.head.appendChild(s);
    });
  }

  async function fetchViaGviz(id,gid){
    const data=await fetchViaJsonp(id,gid);
    if(!data||!data.table) throw new Error('No table');
    const cols=data.table.cols.map(c=>(c.label||c.id||'').trim());
    const rows=(data.table.rows||[]).map(r=>(r.c||[]).map((cell,i)=>{
      if(!cell||cell.v==null) return '';
      if(cell.f) return cell.f;
      return String(cell.v).trim();
    }));
    const esc=v=>`"${String(v).replace(/"/g,'""')}"`;
    return [cols.map(esc).join(','),...rows.map(r=>r.map(esc).join(','))].join('\n');
  }

  function parseCSV(text){
    const lines=text.split('\n').filter(l=>l.trim());
    function parseLine(line){
      const out=[];let cur='',q=false;
      for(let i=0;i<line.length;i++){
        if(line[i]==='"'){q=!q;}
        else if(line[i]===','&&!q){out.push(cur.trim());cur='';}
        else cur+=line[i];
      }
      out.push(cur.trim());return out;
    }
    return{headers:parseLine(lines[0]),rows:lines.slice(1).map(parseLine)};
  }

  function autoMap(headers){
    const ALIASES={
      channelName:['channel name','channel','name','creator','creator name','handle'],
      url:['url','channel url','profile url','youtube url','youtube link'],
      platform:['platform','social','network'],
      niche:['niche','category','topic','industry','vertical'],
      followers:['followers','subscribers','subs','audience','reach','follower count'],
      emails:['email','emails','email address','contact email'],
      tags:['tags','tag','status','label','stage'],
      campaigns:['services','service','campaign','campaigns'],
      assignedTo:['assigned to','assigned','sales rep','lg scraper','scraper','rep','owner','agent'],
      dateAssigned:['date of dump','date assigned','dump date','date'],
      imported:['imported','is imported','import status'],
      agency:['agency','agency name','partner','partner agency'],
    };
    const r={};
    headers.forEach((h,i)=>{
      const low=h.toLowerCase().trim();
      for(const[field,aliases]of Object.entries(ALIASES)){
        if(!r[field]&&aliases.some(a=>low.includes(a))) r[field]=String(i);
      }
    });
    return r;
  }

  async function fetchSheet(){
    const id=extractSheetId(url.trim());
    if(!id){addToast('Paste a valid Google Sheets URL','error');return;}
    const gid=extractGid(url.trim());
    setLoading(true);
    let text=null;
    const errors=[];
    const strategies=[
      {name:'Direct CSV',  fn:()=>fetchDirectCSV(id,gid)},
      {name:'JSONP/gviz',  fn:()=>fetchViaGviz(id,gid)},
      {name:'AllOrigins',  fn:()=>fetchViaAllOrigins(id,gid)},
      {name:'CORS Proxy',  fn:()=>fetchViaCorsProxy(id,gid)},
    ];
    for(const s of strategies){
      try{text=await s.fn();break;}
      catch(e){errors.push(`${s.name}: ${e.message}`);}
    }
    if(!text){
      console.error('All fetch strategies failed:',errors);
      // Detect the most common failure (private sheet → 401/403/redirect to login) and
      // give a clear, actionable message instead of the generic "could not load".
      const allErr=errors.join(' · ');
      const isPrivate = /HTTP (401|403|429)|signin|Sign in|loginredirect|Empty body/i.test(allErr);
      const msg = isPrivate
        ? 'Sheet is private. In Google Sheets: File → Share → Anyone with the link → Viewer. Then try again.'
        : `Could not load sheet (${errors.length} attempts failed). First error: ${errors[0]||'unknown'}. Check that the URL is correct and the sheet is shared "Anyone with link can view".`;
      addToast(msg,'error');
      setLoading(false);return;
    }
    try{
      const{headers,rows}=parseCSV(text);
      if(!headers.length) throw new Error('Sheet appears empty');
      const m=autoMap(headers);
      setMapping(m);
      setPreview({headers,rows,previewRows:rows.slice(0,5)});
      addToast(`Fetched ${rows.length} rows — confirm column mapping below`,'success');
    }catch(e){
      addToast(`Parsed sheet but got an error: ${e.message}`,'error');
    }
    setLoading(false);
  }

  function doImport(){
    if(!preview)return;
    const today=new Date().toISOString().split('T')[0];
    const get=(row,key)=>mapping[key]!==undefined?(row[parseInt(mapping[key])]||'').trim():'';
    const imported=preview.rows
      .filter(r=>r.some(c=>c.trim()))
      .map((row,i)=>{
        const emails=get(row,'emails').split(/[;,]/).map(e=>e.trim()).filter(Boolean);
        const tags=[...new Set(get(row,'tags').split(/[;,]/).map(canonTag).filter(Boolean))];
        const campaigns=get(row,'campaigns').split(/[;,]/).map(c=>c.trim()).filter(Boolean);
        const name=get(row,'channelName')||`Row ${i+1}`;
        const rep=get(row,'assignedTo')||null;
        const dateRaw=get(row,'dateAssigned');
        const impRaw=get(row,'imported').trim().toLowerCase();
        const imported = ['yes','y','true','1'].includes(impRaw) ? true
                       : ['no','n','false','0'].includes(impRaw) ? false : undefined;
        // Stamp when this lead entered the dashboard. Prefer the sheet's own date
        // (so a historically-captured lead sorts before a fresh scrape); fall
        // back to the import time when the sheet has no usable date.
        let addedAt=new Date().toISOString();
        if(dateRaw){ const t=new Date(dateRaw).getTime(); if(!isNaN(t)) addedAt=new Date(t).toISOString(); }
        return{id:Date.now()+i,channelName:name,url:get(row,'url'),platform:get(row,'platform')||'YouTube',niche:get(row,'niche'),followers:get(row,'followers'),emails,tags,campaigns,assignedTo:rep,dateAssigned:(dateRaw||(rep?today:null)),lastContactDate:null,channels:[name],imported,addedAt,agency:get(row,'agency')||null};
      });
    onImport(imported);
    addToast(`✓ ${imported.length} leads imported`,'success');
    setPreview(null);setUrl('');
  }

  return(
    <div style={{display:'flex',flexDirection:'column',flex:1,overflow:'auto',padding:'24px'}}>
      <div className="card" style={{maxWidth:780,marginBottom:20}}>
        <div style={{fontWeight:700,fontSize:15,marginBottom:4}}>Import from Google Sheets</div>
        <div style={{fontSize:12,color:'var(--text-dim)',marginBottom:16}}>
          Paste your Google Sheets URL. The sheet must be shared as <strong>"Anyone with the link can view"</strong> or published to the web (File → Share → Publish to web → CSV).
        </div>
        <div style={{display:'flex',gap:10}}>
          <input value={url} onChange={e=>setUrl(e.target.value)} onKeyDown={e=>e.key==='Enter'&&fetchSheet()} placeholder="https://docs.google.com/spreadsheets/d/..." style={{flex:1}}/>
          <button className="btn btn-primary" onClick={fetchSheet} disabled={loading||!url.trim()}>
            {loading?'⏳ Fetching...':'⬇ Load Sheet'}
          </button>
        </div>
        <div style={{marginTop:12,fontSize:11,color:'var(--text-dim)'}}>
          <strong>How to share:</strong> Open your sheet → File → Share → Share with others → Change to "Anyone with the link" → Viewer → Done
        </div>
      </div>

      {preview&&(
        <>
          <div className="card" style={{maxWidth:780,marginBottom:20}}>
            <div style={{fontWeight:700,fontSize:14,marginBottom:12}}>Column Mapping <span style={{fontWeight:400,fontSize:11,color:'var(--text-dim)'}}>— auto-detected from your headers, adjust if needed</span></div>
            <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:10}}>
              {FIELDS.map(f=>(
                <div key={f.key} style={{display:'flex',alignItems:'center',gap:8}}>
                  <div style={{width:120,fontSize:12,color:'var(--text-dim)',flexShrink:0}}>{f.label}{f.required&&<span style={{color:'var(--danger)'}}> *</span>}</div>
                  <select value={mapping[f.key]||''} onChange={e=>setMapping(m=>({...m,[f.key]:e.target.value}))} style={{flex:1,fontSize:12}}>
                    <option value="">— skip —</option>
                    {preview.headers.map((h,i)=><option key={i} value={String(i)}>{h}</option>)}
                  </select>
                </div>
              ))}
            </div>
          </div>

          <div className="card" style={{maxWidth:780,marginBottom:20}}>
            <div style={{fontWeight:700,fontSize:14,marginBottom:12}}>Preview <span style={{fontWeight:400,fontSize:11,color:'var(--text-dim)'}}>— first 5 rows of {preview.rows.length} total</span></div>
            <div style={{overflowX:'auto'}}>
              <table className="leads-table" style={{fontSize:11}}>
                <thead><tr>{preview.headers.map((h,i)=><th key={i}>{h}</th>)}</tr></thead>
                <tbody>{preview.previewRows.map((row,i)=><tr key={i}>{row.map((cell,j)=><td key={j} style={{maxWidth:140,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{cell||<span style={{color:'var(--text-dim)'}}>—</span>}</td>)}</tr>)}</tbody>
              </table>
            </div>
          </div>

          <div style={{maxWidth:780,display:'flex',gap:10,alignItems:'center'}}>
            <button className="btn btn-primary" onClick={doImport}>⬆ Import {preview.rows.length} Leads</button>
            <button className="btn btn-ghost" onClick={()=>{setPreview(null);setUrl('');}}>Cancel</button>
            <span style={{fontSize:11,color:'var(--text-dim)'}}>Existing leads will not be duplicated — imports are additive.</span>
          </div>
        </>
      )}

      {!preview&&(
        <div className="card" style={{maxWidth:780}}>
          <div style={{fontWeight:600,fontSize:13,marginBottom:10,color:'var(--text-dim)'}}>Expected sheet columns (column names are flexible)</div>
          <table style={{width:'100%',fontSize:12,borderCollapse:'collapse'}}>
            <thead><tr style={{borderBottom:'1px solid var(--border)'}}>
              <th style={{textAlign:'left',padding:'6px 8px',color:'var(--text-dim)',fontWeight:600}}>Field</th>
              <th style={{textAlign:'left',padding:'6px 8px',color:'var(--text-dim)',fontWeight:600}}>Recognized Column Names</th>
            </tr></thead>
            <tbody>
              {[
                ['Channel Name*','Channel Name, Name, Creator, Handle'],
                ['Channel URL','URL, Link, Channel URL, YouTube URL'],
                ['Platform','Platform, Social, Network'],
                ['Niche','Niche, Category, Topic, Industry, Vertical'],
                ['Followers','Followers, Subscribers, Subs, Audience'],
                ['Email(s)','Email, Emails, Contact Email (comma/semicolon for multiple)'],
                ['Tags','Tags, Status, Label, Stage'],
                ['Assigned To','Assigned To, Rep, Sales Rep, Owner'],
              ].map(([f,a])=>(
                <tr key={f} style={{borderBottom:'1px solid var(--border-light)'}}>
                  <td style={{padding:'7px 8px',fontWeight:500}}>{f}</td>
                  <td style={{padding:'7px 8px',color:'var(--text-dim)'}}>{a}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─── PROFILE SIDE PANEL ───────────────────────────────────
// Gleemo-style right drawer. Stats marked "~" are cosmetic placeholders
// (engagement / growth / audience) until real metrics are wired in.
function ProfilePanel({lead,config,campColorMap,onClose,onSave,onDelete,addToast}) {
  const [form,setForm]=useState({...lead,tags:[...(lead.tags||[])],campaigns:[...(lead.campaigns||[])]});
  useEffect(()=>{ setForm({...lead,tags:[...(lead.tags||[])],campaigns:[...(lead.campaigns||[])]}); },[lead.id]);
  function upd(k,v){ setForm(f=>({...f,[k]:v})); }
  function toggleTag(t){ setForm(f=>({...f,tags:f.tags.includes(t)?[]:[t]})); }
  function toggleCamp(c){ setForm(f=>({...f,campaigns:f.campaigns.includes(c)?f.campaigns.filter(x=>x!==c):[...f.campaigns,c]})); }
  function save(){
    const patch={...form};
    // Replacing the URL means the rep is fixing a link — clear the "bad link" flag
    // so a corrected URL doesn't keep showing the stale badge.
    if((patch.url||'')!==(lead.url||'')) patch.urlBroken=false;
    onSave(patch); addToast('Profile saved','success'); onClose();
  }

  const followersN=parseFollowers(lead.followers);
  const er=pseudoStat(lead.channelName,0.4,6.5).toFixed(1);
  const growth=pseudoStat(lead.url||lead.channelName,-2,8).toFixed(1);
  const bars=Array.from({length:18},(_,i)=>pseudoStat((lead.channelName||'')+i,8,100));
  const peakIdx=bars.indexOf(Math.max(...bars));

  return (
    <>
      <div className="drawer-overlay" onClick={onClose}/>
      <div className="profile-panel">
        <div className="profile-panel-head">
          <div style={{display:'flex',alignItems:'center',gap:10}}>
            <div className="thumb" style={{width:42,height:42,fontSize:16}}>{avatarLetter(lead.channelName)}</div>
            <div>
              <div style={{display:'flex',alignItems:'center',gap:8}}>
                <span style={{fontWeight:700,fontSize:15}}>{lead.channelName}</span>
                <span className="platform-badge">{PLATFORM_ICON[lead.platform]} {lead.platform}</span>
              </div>
              {lead.url && <a href={lead.url} target="_blank" rel="noopener noreferrer" className="profile-handle">{lead.url.replace(/https?:\/\/(www\.)?/,'')}</a>}
            </div>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} style={{fontSize:16,padding:'4px 8px'}}>✕</button>
        </div>

        <div className="profile-panel-body">
          <div className="profile-stats">
            <div><div className="ps-val">{fmtFollowers(followersN)||'—'}</div><div className="ps-lab">Followers</div></div>
            <div><div className="ps-val">{er}%<span className="ps-approx">~</span></div><div className="ps-lab">Engagement</div></div>
            <div><div className="ps-val">{growth}%<span className="ps-approx">~</span></div><div className="ps-lab">Growth</div></div>
          </div>

          <div className="profile-section">
            <div className="profile-section-title">Basic Information</div>
            <div className="profile-kv"><span>Niche</span><b>{lead.niche||'—'}</b></div>
            <div className="profile-kv"><span>Email</span><b>{lead.emails && lead.emails[0] ? lead.emails[0] : '—'}</b></div>
            <div className="profile-kv" style={{alignItems:'center'}}><span>Link</span>
              <div style={{display:'flex',alignItems:'center',gap:6,flex:1,minWidth:0}}>
                <input value={form.url||''} onChange={e=>upd('url',e.target.value)} placeholder="youtube.com/@handle" style={{flex:1,minWidth:0,fontSize:12}}/>
                {form.url && <a href={form.url} target="_blank" rel="noopener noreferrer" title="Open link" style={{flexShrink:0,textDecoration:'none'}}>↗</a>}
              </div>
            </div>
            {lead.urlBroken && <div className="profile-kv"><span></span><span className="url-broken-badge" style={{fontSize:11}}>⚠ flagged bad link — replace the URL above &amp; save to clear</span></div>}
            <div className="profile-kv"><span>Origin</span>
              {leadOrigin(lead)==='Fresh'?<span className="origin-badge fresh">● Fresh</span>:<span className="origin-badge imported">↻ Imported</span>}
            </div>
          </div>

          <div className="profile-section">
            <div className="profile-section-title">Engagement Distribution <span className="ps-approx">~ sample</span></div>
            <div className="eng-chart">
              {bars.map((h,i)=><div key={i} className="eng-bar" style={{height:`${h}%`,background:i===peakIdx?'var(--accent)':'var(--border)'}}/>)}
            </div>
            <div className="eng-axis"><span>Low</span><span>median</span><span>High</span></div>
          </div>

          <div className="profile-section">
            <div className="profile-section-title">Status Tags</div>
            <div className="tag-grid">
              {statusOptions(config).map(t=>{
                const on=form.tags.includes(t); const c=TAG_COLORS[t]||{bg:'#F0F2F5',color:'#68737D'};
                return <button key={t} type="button" className={`tag-btn${on?' on':''}`} style={on?{background:c.bg,color:c.color,borderColor:c.color}:{}} onClick={()=>toggleTag(t)}>{t==='HT'?'⚡ HT':t}</button>;
              })}
            </div>
          </div>

          <div className="profile-section">
            <div className="profile-section-title">Campaign</div>
            <div className="tag-grid">
              {(config.campaigns||[]).map(c=>{
                const on=form.campaigns.includes(c.id);
                return <button key={c.id} type="button" className={`tag-btn${on?' on':''}`} style={on?{background:c.color,color:'#fff',borderColor:c.color}:{}} onClick={()=>toggleCamp(c.id)}>● {c.label}</button>;
              })}
            </div>
          </div>

          <div className="profile-section">
            <div className="profile-section-title">Assign to Rep</div>
            <select value={form.assignedTo||''} onChange={e=>{upd('assignedTo',e.target.value||null);if(e.target.value&&!form.dateAssigned)upd('dateAssigned',new Date().toISOString().split('T')[0]);}} style={{width:'100%'}}>
              <option value="">— Unassigned —</option>
              {(config.salesReps||[]).map(r=><option key={r}>{r}</option>)}
            </select>
          </div>
        </div>

        <div className="profile-panel-foot">
          {onDelete && <button className="btn btn-danger btn-sm" onClick={()=>{if(window.confirm(`Delete "${lead.channelName}"?`)){onDelete(lead.id);onClose();}}}>🗑 Delete</button>}
          <button className="btn btn-ghost" style={{marginLeft:'auto'}} onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={save}>★ Save</button>
        </div>
      </div>
    </>
  );
}

// ─── INFLUENCER DISCOVERY (was Scraper) ───────────────────
const DISCOVERY_PLACEHOLDERS={
  gender:['All','Female','Male'],
  age:['All','0-18','19-25','26-35','36-45','46+'],
  location:['All','America','Europe','Asia','Worldwide'],
  language:['All','English','Spanish','French','Other'],
  er:['Any','>0.5%','>1%','>3%','>5%'],
  growth:['Any','1m / >5%','1m / >20%'],
  lastPost:['Any','7 days','30 days','3 months','6 months'],
  mediaCount:['Any','1-100','100-500','500+'],
  accountType:['Any','Regular','Business','Creator'],
  verified:['Any','Verified','Not verified'],
  sponsorship:['Any','Has sponsored posts','No sponsored posts'],
  contact:['Any','Email','Email + YouTube'],
};
const INTEREST_OPTIONS=['Activewear','Art & Design','Beauty & Cosmetics','Business & Careers','Camera & Photography','Cars & Motorbikes','Finance','Fitness','Food & Drink','Gaming','Healthcare','Music','Travel'];

function DiscoveryView({leads,onSave,onDelete,onBulkDelete,onBulkAssign,onResults,addToast,config}) {
  const feats=config.features||{};
  const campColorMap={}; (config.campaigns||[]).forEach(c=>campColorMap[c.id]=c.color);
  const PLAT_TABS=['All',...PLATFORMS,'Amazon'];
  const [searching,setSearching]=useState(false);

  // Functional filters
  const [platTab,setPlatTab]=useState('All');
  const [keyword,setKeyword]=useState('');
  const [minF,setMinF]=useState('');
  const [maxF,setMaxF]=useState('');
  const [interest,setInterest]=useState('All');
  const [sortBy,setSortBy]=useState('relevance');
  // Cosmetic placeholder filters (UI only)
  const [ph,setPh]=useState({gender:'All',age:'All',location:'All',language:'All',er:'Any',growth:'Any',lastPost:'Any',mediaCount:'Any',accountType:'Any',verified:'Any',sponsorship:'Any',contact:'Any',audGender:'All',audAge:'All',audLocation:'All',audLanguage:'All'});
  function setP(k,v){ setPh(p=>({...p,[k]:v})); }
  const [profileLead,setProfileLead]=useState(null);

  function reset(){ setPlatTab('All');setKeyword('');setMinF('');setMaxF('');setInterest('All');setSortBy('relevance');
    setPh({gender:'All',age:'All',location:'All',language:'All',er:'Any',growth:'Any',lastPost:'Any',mediaCount:'Any',accountType:'Any',verified:'Any',sponsorship:'Any',contact:'Any',audGender:'All',audAge:'All',audLocation:'All',audLanguage:'All'});
    addToast('Filters reset','info');
  }

  // Builds the search payload sent to the Make webhook (see make-scenario/README.md).
  function buildPayload(){
    return {
      platform: platTab,
      keyword: keyword.trim(),
      interest: interest==='All'?'':interest,
      minFollowers: minF?parseFollowers(minF):null,
      maxFollowers: maxF?parseFollowers(maxF):null,
      gender: ph.gender, age: ph.age, location: ph.location, language: ph.language,
      engagementRate: ph.er, growthRate: ph.growth, lastPost: ph.lastPost, mediaCount: ph.mediaCount,
      accountType: ph.accountType, verified: ph.verified, sponsorship: ph.sponsorship, contact: ph.contact,
      audience: { gender: ph.audGender, age: ph.audAge, location: ph.audLocation, language: ph.audLanguage },
      sortBy, limit: 25,
    };
  }

  function findInfluencers(){
    const wh=(config.scrapeWebhook||'').trim();
    // No real webhook configured yet → just report local mock matches.
    if(!wh || wh.includes('your-') || wh.includes('webhook-id')){
      addToast(`${pool.length} influencer(s) match your filters (connect a scraper webhook to fetch live)`,'info');
      return;
    }
    setSearching(true);
    addToast('Searching influencers via scraper…','info');
    fetch(wh,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(buildPayload())})
      .then(r=>{ if(!r.ok) throw new Error('HTTP '+r.status); return r.json(); })
      .then(data=>{
        const items=Array.isArray(data)?data:(data.results||data.items||data.data||[]);
        const mapped=items.map((it,i)=>mapDiscoveryResult(it,platTab==='All'?null:platTab,i));
        if(onResults) onResults(mapped);
        addToast(`✓ ${mapped.length} influencer(s) fetched from scraper`,'success');
      })
      .catch(e=>addToast(`Search failed: ${e.message}`,'error'))
      .finally(()=>setSearching(false));
  }

  // The discovery queue = leads not yet worked (no status tag), like the old scraper queue.
  let pool=leads.filter(l=>!hasStatusTag(l));
  if(platTab!=='All' && platTab!=='Amazon') pool=pool.filter(l=>l.platform===platTab);
  if(keyword.trim()){ const k=keyword.toLowerCase(); pool=pool.filter(l=>[l.channelName,l.niche,l.platform,l.url,l.channelId,l.handle,...(l.emails||[])].some(v=>String(v==null?'':v).toLowerCase().includes(k))); }
  if(interest!=='All') pool=pool.filter(l=>(l.niche||'').toLowerCase().includes(interest.toLowerCase()));
  const minN=parseFollowers(minF), maxN=parseFollowers(maxF);
  if(minF) pool=pool.filter(l=>parseFollowers(l.followers)>=minN);
  if(maxF) pool=pool.filter(l=>parseFollowers(l.followers)<=maxN);
  if(sortBy==='followers') pool=[...pool].sort((a,b)=>parseFollowers(b.followers)-parseFollowers(a.followers));
  if(sortBy==='name') pool=[...pool].sort((a,b)=>(a.channelName||'').localeCompare(b.channelName||''));

  const credit=Math.min(pool.length,300);

  function Field({label,hint,children}){
    return <div className="disc-field"><label className="form-label">{label}{hint&&<span className="disc-hint" title={hint}>ⓘ</span>}</label>{children}</div>;
  }
  function PHSelect({k,opts}){ return <select value={ph[k]} onChange={e=>setP(k,e.target.value)}>{opts.map(o=><option key={o}>{o}</option>)}</select>; }

  return (
    <div className="discovery" style={{display:'flex',flexDirection:'column',flex:1,overflow:'auto'}}>
      <div className="disc-head">
        <div>
          <h2 style={{margin:0,fontSize:18}}>Influencer Discovery</h2>
          <p style={{fontSize:12,color:'var(--text-dim)',margin:'2px 0 0'}}>Discover & filter influencers across Instagram, YouTube, TikTok, and Amazon.</p>
        </div>
        <div className="disc-credit">Search Credit: <b>{credit}/300</b></div>
      </div>

      {/* Platform tabs */}
      <div className="disc-tabs">
        {PLAT_TABS.map(p=>(
          <button key={p} className={`disc-tab${platTab===p?' active':''}`} onClick={()=>setPlatTab(p)}>
            {p==='All'?'◎ All':`${PLATFORM_ICON[p]||'🛒'} ${p}`}
          </button>
        ))}
      </div>

      {/* Filter panel */}
      <div className="disc-panel">
        <div className="disc-group-label">Influencer</div>
        <div className="disc-grid">
          <Field label="Gender"><PHSelect k="gender" opts={DISCOVERY_PLACEHOLDERS.gender}/></Field>
          <Field label="Age"><PHSelect k="age" opts={DISCOVERY_PLACEHOLDERS.age}/></Field>
          <Field label="Location"><PHSelect k="location" opts={DISCOVERY_PLACEHOLDERS.location}/></Field>
          <Field label="Language"><PHSelect k="language" opts={DISCOVERY_PLACEHOLDERS.language}/></Field>
          <Field label="Interest"><select value={interest} onChange={e=>setInterest(e.target.value)}><option>All</option>{INTEREST_OPTIONS.map(o=><option key={o}>{o}</option>)}</select></Field>
          <Field label="Followers">
            <div style={{display:'flex',gap:6,alignItems:'center'}}>
              <input value={minF} onChange={e=>setMinF(e.target.value)} placeholder="min (1K)" style={{width:'100%'}}/>
              <span style={{color:'var(--text-light)'}}>–</span>
              <input value={maxF} onChange={e=>setMaxF(e.target.value)} placeholder="max (1M)" style={{width:'100%'}}/>
            </div>
          </Field>
        </div>

        <div className="disc-group-label">Engagement <span className="disc-soon">placeholder</span></div>
        <div className="disc-grid">
          <Field label="Engagement Rate"><PHSelect k="er" opts={DISCOVERY_PLACEHOLDERS.er}/></Field>
          <Field label="Growth Rate"><PHSelect k="growth" opts={DISCOVERY_PLACEHOLDERS.growth}/></Field>
          <Field label="Last Post"><PHSelect k="lastPost" opts={DISCOVERY_PLACEHOLDERS.lastPost}/></Field>
          <Field label="Media Count"><PHSelect k="mediaCount" opts={DISCOVERY_PLACEHOLDERS.mediaCount}/></Field>
        </div>

        <div className="disc-group-label">Account <span className="disc-soon">placeholder</span></div>
        <div className="disc-grid">
          <Field label="Account Type"><PHSelect k="accountType" opts={DISCOVERY_PLACEHOLDERS.accountType}/></Field>
          <Field label="Verified Status"><PHSelect k="verified" opts={DISCOVERY_PLACEHOLDERS.verified}/></Field>
          <Field label="Sponsorship"><PHSelect k="sponsorship" opts={DISCOVERY_PLACEHOLDERS.sponsorship}/></Field>
          <Field label="Contact Information"><PHSelect k="contact" opts={DISCOVERY_PLACEHOLDERS.contact}/></Field>
        </div>

        <div className="disc-group-label">Audience <span className="disc-soon">placeholder</span></div>
        <div className="disc-grid">
          <Field label="Gender"><select value={ph.audGender} onChange={e=>setP('audGender',e.target.value)}>{DISCOVERY_PLACEHOLDERS.gender.map(o=><option key={o}>{o}</option>)}</select></Field>
          <Field label="Age"><select value={ph.audAge} onChange={e=>setP('audAge',e.target.value)}>{DISCOVERY_PLACEHOLDERS.age.map(o=><option key={o}>{o}</option>)}</select></Field>
          <Field label="Location"><select value={ph.audLocation} onChange={e=>setP('audLocation',e.target.value)}>{DISCOVERY_PLACEHOLDERS.location.map(o=><option key={o}>{o}</option>)}</select></Field>
          <Field label="Language"><select value={ph.audLanguage} onChange={e=>setP('audLanguage',e.target.value)}>{DISCOVERY_PLACEHOLDERS.language.map(o=><option key={o}>{o}</option>)}</select></Field>
        </div>

        <div className="disc-footer-row">
          <div className="disc-keyword">
            <span style={{fontSize:12,color:'var(--text-dim)',fontWeight:600}}>Keyword</span>
            <input value={keyword} onChange={e=>setKeyword(e.target.value)} placeholder="Search name or niche..."/>
          </div>
          <div className="disc-field" style={{minWidth:150}}>
            <span style={{fontSize:12,color:'var(--text-dim)',fontWeight:600}}>Sort By</span>
            <select value={sortBy} onChange={e=>setSortBy(e.target.value)}>
              <option value="relevance">Relevance</option>
              <option value="followers">Followers (high→low)</option>
              <option value="name">Name (A→Z)</option>
            </select>
          </div>
          <div style={{marginLeft:'auto',display:'flex',gap:8,alignItems:'flex-end'}}>
            <button className="btn btn-ghost" onClick={reset} disabled={searching}>Reset Filters</button>
            <button className="btn btn-primary" onClick={findInfluencers} disabled={searching}>{searching?'⏳ Searching…':'🔎 Find Influencer'}</button>
          </div>
        </div>
      </div>

      <div className="disc-results-label">{pool.length} profile{pool.length!==1?'s':''}</div>
      <LeadsTable leads={pool} onEdit={onSave} onDelete={onDelete} onBulkDelete={onBulkDelete} onBulkAssign={onBulkAssign}
        showAssigned showCampaign showOrigin onRowOpen={setProfileLead} embedded
        config={config} feats={feats} campColorMap={campColorMap} filename="discovery" printTitle="Influencer Discovery"/>

      {profileLead && <ProfilePanel lead={profileLead} config={config} campColorMap={campColorMap}
        onClose={()=>setProfileLead(null)} onSave={onSave} onDelete={onDelete} addToast={addToast}/>}
    </div>
  );
}

// ─── SCRAPER VIEW (restored) ──────────────────────────────
// Simple scraper queue. "Run Scraper" POSTs to the Make/Apify webhook
// (config.scrapeWebhook) and ingests results; falls back to a notice if
// no webhook is configured. The richer DiscoveryView above is kept dormant.
const SCRAPER_LANGUAGES=['All','English','Spanish','Portuguese','French','German','Italian','Dutch','Russian','Polish','Turkish','Arabic','Hindi','Indonesian','Japanese','Korean','Chinese','Thai','Vietnamese','Filipino','Ukrainian','Romanian','Swedish','Other'];
// Dashboard language name → YouTube `relevanceLanguage` code ('' = no preference).
const LANG_CODES={ All:'', English:'en', Spanish:'es', Portuguese:'pt', French:'fr', German:'de', Italian:'it', Dutch:'nl', Russian:'ru', Polish:'pl', Turkish:'tr', Arabic:'ar', Hindi:'hi', Indonesian:'id', Japanese:'ja', Korean:'ko', Chinese:'zh', Thai:'th', Vietnamese:'vi', Filipino:'tl', Ukrainian:'uk', Romanian:'ro', Swedish:'sv', Other:'' };
// Pair each language with a representative `regionCode` (market) — relevanceLanguage
// alone is only a soft bias, so adding the region makes results stay in-language.
// Tunable: e.g. Spanish→MX (largest Spanish YT), Portuguese→BR, English→US.
const REGION_CODES={ All:'', English:'US', Spanish:'MX', Portuguese:'BR', French:'FR', German:'DE', Italian:'IT', Dutch:'NL', Russian:'RU', Polish:'PL', Turkish:'TR', Arabic:'SA', Hindi:'IN', Indonesian:'ID', Japanese:'JP', Korean:'KR', Chinese:'TW', Thai:'TH', Vietnamese:'VN', Filipino:'PH', Ukrainian:'UA', Romanian:'RO', Swedish:'SE', Other:'' };
// Follower BRACKETS (a range, not a minimum) — picking "1K – 10K" keeps only
// channels inside that band, so a selection stays on its tier.
const FOLLOWER_BRACKETS=[
  { v:'',     label:'Any followers', min:0,       max:Infinity },
  { v:'1K',   label:'1K – 10K',      min:1000,    max:10000 },
  { v:'10K',  label:'10K – 50K',     min:10000,   max:50000 },
  { v:'50K',  label:'50K – 100K',    min:50000,   max:100000 },
  { v:'100K', label:'100K – 500K',   min:100000,  max:500000 },
  { v:'500K', label:'500K – 1M',     min:500000,  max:1000000 },
  { v:'1M',   label:'1M+',           min:1000000, max:Infinity },
];

// TikTok / Instagram scraping (ADMIN BETA, 2026-10-16). yt-scrape only knows
// YouTube, so these go to the separate `social-scrape` Edge Function (Apify):
// start a run, then poll until it finishes (TikTok runs take ~1-2 min). Results
// come back already filtered (India/PK/BD, kids, inactive 180d+, follower range,
// and accounts that aren't actually about the searched niche), best `want` first,
// shaped for mapDiscoveryResult. Only admins are offered these platforms.
const SOCIAL_PLATFORMS=['TikTok','Instagram'];
const SOCIAL_RESULTS=25;   // results per TikTok/IG search (social-scrape MAX_WANT is 25)
async function runSocialScrape(platform, keyword, {want=SOCIAL_RESULTS, minFollowers=0, maxFollowers=0}={}){
  const url=DEFAULT_CONFIG.supabaseUrl+'/functions/v1/social-scrape';
  const key=DEFAULT_CONFIG.supabaseKey;
  const call=async(body)=>{
    const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',apikey:key,Authorization:'Bearer '+key},body:JSON.stringify({platform:platform.toLowerCase(),keyword,want,minFollowers,maxFollowers,...body})});
    const j=await r.json().catch(()=>({}));
    if(!r.ok || j.error) throw new Error(j.error||('HTTP '+r.status));
    return j;
  };
  const {runId}=await call({action:'start',keyword});
  for(let i=0;i<90;i++){                      // ~6 min ceiling (a follower range runs 3 searches)
    await new Promise(res=>setTimeout(res,4000));
    const j=await call({action:'poll',runId});
    if(j.status==='done') return {results:j.results||[], stats:j.stats||{}};
  }
  throw new Error(platform+' scrape is taking too long — try again in a minute');
}

function ScraperView({leads,onSave,onDelete,onBulkDelete,onArchive,onBulkAssign,onResults,addToast,config,currentUser}) {
  const [platform,setPlatform]=useState('All');
  const isAdmin=isAdminUser(currentUser);
  const [minF,setMinF]=useState('10K');
  // Remember the chosen language across reloads so it "sticks".
  const [language,setLanguage]=useState(()=>{ try{ return localStorage.getItem('srLanguage')||'All'; }catch(e){ return 'All'; } });
  useEffect(()=>{ try{ localStorage.setItem('srLanguage',language); }catch(e){} },[language]);
  const [keyword,setKeyword]=useState('');
  const [loading,setLoading]=useState(false);
  const feats=config.features||{};
  const campColorMap={};
  (config.campaigns||[]).forEach(c=>campColorMap[c.id]=c.color);

  async function scrape(){
    const wh=(config.scrapeWebhook||'').trim();
    const isSocial=SOCIAL_PLATFORMS.includes(platform);
    if(isSocial && !isAdmin){ addToast('TikTok / Instagram scraping is in admin beta','info'); return; }
    if(!isSocial && (!wh || wh.includes('your-') || wh.includes('webhook-id'))){
      addToast('No scraper webhook set — add it in ⚙ Customize → Scraper Webhook','info');
      return;
    }
    const kw=keyword.trim();
    const relevanceLanguage=LANG_CODES[language]||'';
    // Pagination memory: continue from where this keyword+language left off so
    // each run returns fresh channels (stored per browser).
    const pageKey='srPage2_'+kw.toLowerCase()+'|'+relevanceLanguage;
    let pageToken=''; try{ pageToken=localStorage.getItem(pageKey)||''; }catch(e){}
    // Pre-build the optional query fragment so Make just appends it (no fragile
    // conditional logic in the scenario). Empty when first page / all languages.
    const regionCode=REGION_CODES[language]||'';
    // Base query fragment (no publishedAfter / order=date — for type=channel
    // searches publishedAfter filters on the channel's CREATION date, which
    // restricted results to brand-new tiny channels; default relevance ordering
    // surfaces established channels). Language stays in-language via region.
    const baseExtra = relevanceLanguage
      ? ('&relevanceLanguage='+relevanceLanguage + (regionCode?'&regionCode='+regionCode:''))
      : '';
    // Keys now come from the SHARED pool in Supabase (youtube_api_keys). The
    // yt-scrape Edge Function loads the pool and rotates through the keys itself,
    // marking any that hit quota as exhausted until the daily reset. We send a
    // blank apiKey so every rep draws from that one rotating pool.
    const apiKey='';

    const br=FOLLOWER_BRACKETS.find(b=>b.v===minF)||FOLLOWER_BRACKETS[0];
    const isAnyBracket = !br.v;
    // STRICT bracket: keep only channels whose subs fall inside the chosen band.
    // (Previously we widened DOWN one tier, which let below-range channels through —
    // reps asked for the bracket to stick exactly, e.g. 10K–50K means 10K–50K.)
    const effMin = br.min;
    const rangeLabel = isAnyBracket ? '' : (fmtFollowers(effMin)+' – '+(br.max===Infinity?'∞':fmtFollowers(br.max)));
    // YouTube search can't filter by subscriber count, so we fetch channels and
    // bucket them client-side. One 50-channel page rarely holds enough matches
    // for a narrow bracket, so KEEP PAGING until we've collected TARGET in-bracket
    // channels or hit MAX_PAGES. "Any followers" needs only one page.
    const TARGET = 24;
    const MAX_PAGES = isAnyBracket ? 1 : 5;
    const buckets={kept:[],unknown:[],below:[],above:[]};
    let lastToken=pageToken, pagesFetched=0, totalItems=0, warned=false, socialStats=null;
    // Bucket each channel: in-bracket / unknown subs / below / above. Unknown
    // and out-of-band are dropped for a specific bracket; everything passes
    // for "Any followers".
    const bucketize=(mapped)=>mapped.forEach(l=>{ const f=parseFollowers(l.followers); if(isAnyBracket){ buckets.kept.push(l); return; } if(!f){ buckets.unknown.push(l); return; } if(f<effMin){ buckets.below.push(l); } else if(f>=br.max){ buckets.above.push(l); } else { buckets.kept.push(l); } });

    setLoading(true);
    addToast(isSocial?`Running ${platform} scraper (beta) — this can take ${isAnyBracket?'1–2':'2–4'} minutes…`:'Running scraper…','info');
    try{
      if(isSocial){
        // One Apify run, no paging (the actors have no cursor). The function
        // applies the follower bracket and the niche check itself and returns
        // the best SOCIAL_RESULTS accounts.
        const {results,stats}=await runSocialScrape(platform, kw, { want:SOCIAL_RESULTS,
          minFollowers:isAnyBracket?0:effMin, maxFollowers:(isAnyBracket||br.max===Infinity)?0:br.max });
        totalItems=results.length; pagesFetched=1; socialStats=stats;
        bucketize(results.map((it,i)=>mapDiscoveryResult(it,platform,i)));
      }
      else for(let page=0; page<MAX_PAGES; page++){
        let extraQuery=baseExtra;
        if(lastToken) extraQuery+='&pageToken='+encodeURIComponent(lastToken);
        const payload={ type:'search', platform, keyword:kw, interest:'', language, relevanceLanguage, pageToken:lastToken, extraQuery, apiKey, minFollowers:parseFollowers(minF), maxFollowers:null, limit:50 };
        const r=await fetch(wh,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
        const text=await r.text();
        if(!r.ok){
          // Surface YouTube quota errors with the clean message from the Edge Function.
          let parsed=null; try{ parsed=JSON.parse(text); }catch(e){}
          if(parsed && parsed.quotaExceeded){ throw new Error(parsed.error||'YouTube API quota exceeded'); }
          if(parsed && parsed.error){ throw new Error(String(parsed.error).slice(0,300)); }
          throw new Error('HTTP '+r.status+(text&&text.trim()?' — '+text.replace(/\s+/g,' ').slice(0,140):''));
        }
        const nextToken=r.headers.get('X-Next-Page-Token')||'';
        const warning=r.headers.get('X-Scrape-Warning')||'';
        if(warning && !warned){ addToast('⚠ '+warning,'info'); warned=true; }
        if(!text || !text.trim()){
          if(page===0) addToast('Scraper returned an empty response — in n8n set Respond to Webhook → "Respond With: All Incoming Items" and connect it after Get dataset items','error');
          lastToken=nextToken; break;
        }
        let data;
        try{ data=JSON.parse(text); }
        catch(err){
          if(page===0){
            if(text.trim().toLowerCase()==='accepted') addToast('Make returned its default "Accepted" — add an Array Aggregator before the Webhook Response and have it return the JSON array (Content-Type: application/json)','error');
            else addToast('Scraper response was not valid JSON (got: '+text.slice(0,60)+'…)','error');
          }
          lastToken=nextToken; break;
        }
        const items=Array.isArray(data)?data:(data.results||data.items||data.data||[]);
        totalItems+=items.length;
        // yt-scrape only ever returns YouTube channels — label them YouTube no
        // matter what the dropdown says (it used to stamp the selected platform,
        // so picking "Instagram" mislabelled YouTube channels).
        bucketize(items.map((it,i)=>mapDiscoveryResult(it,'YouTube',page*50+i)));
        lastToken=nextToken; pagesFetched++;
        if(buckets.kept.length>=TARGET) break;   // enough matches collected
        if(!nextToken) break;                     // no more pages from YouTube
      }
    }catch(e){
      setLoading(false);
      const cors=(e&&e.message||'').toLowerCase().includes('failed to fetch');
      addToast(cors
        ? 'Scrape blocked (CORS): the response is missing Access-Control-Allow-Origin. Make → add header key "Access-Control-Allow-Origin" = "*" in the Webhook Response module. n8n → set the Webhook node "Allowed Origins" to *.'
        : `Scrape failed: ${e.message}`,'error');
      reportError(cors?'scrape:CORS':'scrape', e);
      return;
    }
    // Save the cursor so the next run continues deeper (fresh channels). Clear
    // when YouTube has no more pages so an identical search restarts from the top.
    if(!isSocial){ try{ if(lastToken) localStorage.setItem(pageKey,lastToken); else localStorage.removeItem(pageKey); }catch(e){} }

    const kept = buckets.kept;
    const skipped = buckets.unknown.length + buckets.below.length + buckets.above.length;
    const skipParts=[];
    if(buckets.unknown.length) skipParts.push(`${buckets.unknown.length} unknown subs`);
    if(buckets.below.length)   skipParts.push(`${buckets.below.length} below ${fmtFollowers(effMin)}`);
    if(buckets.above.length)   skipParts.push(`${buckets.above.length} above ${br.max===Infinity?br.label:fmtFollowers(br.max)}`);
    try{ console.log('[Enfinity scraper] pages:',pagesFetched,'items:',totalItems,'| kept:',kept.length,'| dropped:',skipParts,'| sample below:',buckets.below[0]?.channelName,buckets.below[0]?.followers,'| sample above:',buckets.above[0]?.channelName,buckets.above[0]?.followers); }catch(e){}

    // Flag channels already in the Close CRM. We KEEP them in the results (so
    // reps still see them) and tag them "Existing Leads" instead of dropping.
    const checkWh=(config.closeCheckWebhook||'').trim();
    const finish=(results,inClose)=>{
      if(onResults) onResults(results);
      const skipDetail = skipParts.length ? skipParts.join(', ') : `outside ${br.label}`;
      const closeNote = inClose ? ` · ${inClose} already in Close (tagged)` : '';
      const extra=(skipped?` · ${skipDetail}`:'')+closeNote;
      let emptyMsg;
      if(skipped && buckets.unknown.length===skipped) emptyMsg=`All ${skipped} channels came back with unknown subscriber counts (channels.list isn't enriching). Check your API key's Application Restrictions in Google Cloud Console — set them to "None" for server-side use.`;
      else if(skipped) emptyMsg=`No matches for ${br.label} across ${pagesFetched} page(s) (${skipDetail}). Try a wider bracket, a different keyword, or run again to page deeper.`;
      else emptyMsg='Scraper ran but returned 0 profiles';
      // TikTok/IG filter server-side, so say what the function dropped and why.
      let socialNote='';
      if(socialStats && results.length<SOCIAL_RESULTS){
        const s=socialStats, why=[];
        if(s.alreadyLeads) why.push(`${s.alreadyLeads} already leads`);
        if(s.outOfRange) why.push(`${s.outOfRange} outside ${br.label}`);
        if(s.offNiche)   why.push(`${s.offNiche} not about "${kw}"`);
        if(s.stale)      why.push(`${s.stale} inactive`);
        if(s.excluded)   why.push(`${s.excluded} excluded (region/kids)`);
        socialNote=` · of ${s.found||0} ${platform} accounts found: ${why.join(', ')||'none matched'}`;
        if(!results.length) emptyMsg=`No ${platform} accounts matched${socialNote.replace(' · ',' — ')}. Try a wider follower range or a broader keyword.`;
      }
      // social-scrape reuses saved searches (see its CREDIT SAVERS note) — say so.
      if(socialStats && socialStats.paidRuns===0) socialNote+=' · from saved results, no Apify credit used';
      const okMsg = `✓ ${results.length} lead(s) scraped`+(rangeLabel?` (${rangeLabel})`:'')+extra+socialNote;
      addToast(results.length ? okMsg : emptyMsg,'success');
    };
    if(checkWh && kept.length){
      try{
        const cr=await fetch(checkWh,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({deep:true,leads:kept.map((l,i)=>({key:i,channelId:l.channelId,url:l.url,emails:l.emails,name:l.channelName}))})});
        const resp=await cr.json();
        const ex=new Set((resp&&resp.existing)||[]);
        // Flag the in-Close channels (badge under the channel name) rather than dropping or tagging them.
        const tagged=kept.map((l,i)=> ex.has(i) ? {...l, inClose:true} : l);
        finish(tagged, ex.size);
      }catch(e){ finish(kept,0); }
    } else { finish(kept,0); }
    setLoading(false);
  }

  const runBtn=(
    <button className="btn btn-primary btn-sm" data-tour="scraper-run" onClick={scrape} disabled={loading} title="Run the scraper for the selected filters">
      {loading?'⏳ Scraping…':'▶ Run Scraper'}
    </button>
  );
  // YouTube API keys live in a shared Supabase pool (Customize → Shared YouTube
  // API Key Pool). Reps never see a key prompt — the yt-scrape Edge Function loads
  // the pool and rotates through the keys itself when one hits its daily quota.
  const scraperFilters=(
    <>
      <select value={platform} onChange={e=>setPlatform(e.target.value)} title="Platform">
        <option value="All">All Platforms</option>
        {/* TikTok / Instagram are admin beta — reps see YouTube only. */}
        {PLATFORMS.filter(p=>isAdmin || !SOCIAL_PLATFORMS.includes(p)).map(p=><option key={p} value={p}>{p}{SOCIAL_PLATFORMS.includes(p)?' (beta)':''}</option>)}
      </select>
      <select value={minF} onChange={e=>setMinF(e.target.value)} title="Follower bracket">
        {FOLLOWER_BRACKETS.map(b=><option key={b.v||'any'} value={b.v}>{b.label}</option>)}
      </select>
      <select value={language} onChange={e=>setLanguage(e.target.value)} title="Language">
        {SCRAPER_LANGUAGES.map(l=><option key={l} value={l}>{l==='All'?'All Languages':l}</option>)}
      </select>
    </>
  );

  // A rep sees only the channels THEY scraped AND that haven't been handed to
  // another rep; admins see the whole queue. (Without the assignedTo guard, a
  // channel a rep scraped but that was assigned to someone else kept showing on
  // the scraper of the person who scraped it — e.g. Bella's scrapes assigned to
  // Mikka were still appearing on Bella's Scraper.)
  const myName=currentUser&&currentUser.name;
  const seeAll=isAdminUser(currentUser);
  const queue=leads.filter(l=>!hasAnyStatusTag(l,config) && leadOrigin(l)!=='Imported' && (seeAll || (l.scrapedBy===myName && (!l.assignedTo || l.assignedTo===myName))));
  return (
    <div style={{display:'flex',flexDirection:'column',flex:1,minHeight:0}}>
      {(config.closeSearchWebhook||'').trim() && (
        <div style={{display:'flex',justifyContent:'flex-end',alignItems:'center',gap:8,padding:'8px 14px 0'}} className="no-print">
          <span style={{fontSize:11,fontWeight:600,color:'var(--text-dim)'}}>Check before scraping:</span>
          <MiniCloseSearch config={config}/>
        </div>
      )}
      <LeadsTable leads={queue} onEdit={onSave} onDelete={onDelete} onBulkDelete={onBulkDelete} onArchive={onArchive} onBulkAssign={onBulkAssign}
        showAssigned showCampaign showOrigin toolbarStart={runBtn} toolbarAfterSearch={scraperFilters} hideRepFilter={!seeAll}
        searchValue={keyword} onSearchChange={setKeyword} searchFilters={false} searchPlaceholder="Search query (sent to scraper)…"
        config={config} feats={feats} campColorMap={campColorMap} filename="scraper_queue" printTitle="Scraper Queue"/>
    </div>
  );
}

// ─── DUPLICATES VIEW ──────────────────────────────────────
// Surfaces channels that exist in more than one lead record — e.g. when two
// reps import the same channel from their own sheets. Each group lists every
// copy with its rep, so an admin can reassign or remove the extras.
// ─── EMAIL ERRORS (SmartReach invalid emails → ZeroBounce re-check) ─────────
// Prospects SmartReach flagged as an invalid email in its campaign "Errors" tab
// (not bounced), synced nightly by the smartreach-email-errors edge fn into
// smartreach_email_errors and matched to their dashboard lead. Admins see all;
// a rep sees the rows on their leads (or, for emails with no dashboard lead, the
// rows from their own SmartReach campaign — "BELLA | ADCE" → Bella).
// "Re-check" runs the chosen emails through ZeroBounce (1 credit each; the fn
// skips anything checked in the last 30 days) and stamps the matched leads'
// emailStatus so the usual ⚠ Invalid / Catch-all badge shows on them too.
const EMAIL_ERR_FN = '/functions/v1/smartreach-email-errors';
function emailErrVisible(row, isAdmin, me){
  if(isAdmin) return true;
  if(!me) return false;
  if(row.rep) return row.rep===me;
  const owner=String(row.campaign_name||'').split('|')[0].trim().toLowerCase();
  return !!owner && owner===String(me).toLowerCase();
}
const EMAIL_ERR_RESULTS={
  'valid':      {label:'✓ Valid',     bg:'var(--success-light,#E3FCEF)', fg:'var(--success,#006644)', tip:'ZeroBounce says this address works — worth "Mark as valid and force send" in SmartReach (5 per day).'},
  'invalid':    {label:'✗ Invalid',   bg:'var(--danger-light,#FFEBE6)',  fg:'var(--danger,#DE350B)',  tip:"Confirmed bad — find the creator's correct email."},
  'catch-all':  {label:'Catch-all',   bg:'var(--warn-light,#FFF4E5)',    fg:'var(--warn,#B25E00)',    tip:"The domain accepts everything, so the mailbox can't be confirmed — send at your own risk."},
  'unknown':    {label:'Unknown',     bg:'var(--bg)',                    fg:'var(--text-dim)',        tip:"ZeroBounce couldn't tell — try again later."},
  'not checked':{label:'Not checked', bg:'var(--bg)',                    fg:'var(--text-light)',      tip:'Not re-checked with ZeroBounce yet.'},
};
function EmailErrorsView({rows,syncState,onReload,isAdmin,currentUser,addToast,onStampEmailStatus}){
  const me=currentUser&&currentUser.name;
  const [repF,setRepF]=useState('');
  const [resF,setResF]=useState('');
  const [q,setQ]=useState('');
  const [sel,setSel]=useState(()=>new Set());   // row keys — an email can be in several campaigns
  const rk=r=>r.email+'|'+r.campaign_id;
  const [busy,setBusy]=useState('');
  const visible=(rows||[]).filter(r=>emailErrVisible(r,isAdmin,me));
  const resultOf=r=>r.zb_status||'not checked';
  const needle=q.trim().toLowerCase();
  const shown=visible.filter(r=>(!repF || (r.rep||'(no lead)')===repF) && (!resF || resultOf(r)===resF)
    && (!needle || [r.email,r.prospect_name,r.lead_name,r.campaign_name].some(v=>String(v||'').toLowerCase().includes(needle))));
  const reps=[...new Set(visible.map(r=>r.rep||'(no lead)'))].sort();
  const count=k=>visible.filter(r=>resultOf(r)===k).length;
  const unchecked=shown.filter(r=>!r.zb_status);
  const base=(DEFAULT_CONFIG.supabaseUrl||'').replace(/\/+$/,'');
  const call=body=>fetch(base+EMAIL_ERR_FN,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}).then(r=>r.json());

  async function refresh(){
    if(busy) return; setBusy('sync');
    try{
      let res=await call({action:'sync',force:true});
      for(let i=0;i<20 && res && res.ok && !res.done;i++){
        addToast(`Syncing SmartReach… ${res.progress||''}`,'info');
        res=await call({action:'sync'});
      }
      if(!res||!res.ok) throw new Error((res&&res.error)||'sync failed');
      addToast(`✓ SmartReach synced — ${res.flagged??0} invalid-email prospects across ${res.campaigns??'?'} campaigns`,'success');
      onReload();
    }catch(e){ addToast('SmartReach sync failed: '+e.message,'error'); }
    finally{ setBusy(''); }
  }
  async function revalidate(list){
    const emails=[...new Set(list.map(r=>r.email))];
    if(!emails.length){ addToast('Nothing to re-check','info'); return; }
    if(!window.confirm(`Re-check ${emails.length} email${emails.length===1?'':'s'} with ZeroBounce?\n\nUses up to ${emails.length} ZeroBounce credit${emails.length===1?'':'s'} (emails checked in the last 30 days are skipped; large lists run in batches of 150). Results also flag the matching leads' emails.`)) return;
    setBusy('zb');
    // Batches of ZB_BATCH, one after another — the edge fn checks at most 200 per
    // call, and one huge request is slow and fragile. Results stamp as they arrive.
    const ZB_BATCH=150;
    const map={}; let checked=0, skipped=0, credits=null, failed='';
    try{
      for(let i=0;i<emails.length;i+=ZB_BATCH){
        if(emails.length>ZB_BATCH) addToast(`ZeroBounce: checking ${Math.min(i+ZB_BATCH,emails.length)} of ${emails.length}…`,'info');
        const res=await call({action:'revalidate',emails:emails.slice(i,i+ZB_BATCH)});
        if(!res||!res.ok){ failed=(res&&res.error)||'re-check failed'; break; }
        Object.assign(map,res.results||{}); checked+=res.checked||0; skipped+=res.skippedRecent||0;
        if(res.credits!=null) credits=res.credits;
        onStampEmailStatus(res.results||{});
      }
      const vals=Object.values(map);
      const valid=vals.filter(v=>v.status==='valid').length, invalid=vals.filter(v=>v.status==='invalid').length;
      if(failed && !vals.length) throw new Error(failed);
      addToast(`ZeroBounce: ${checked} checked — ${valid} valid, ${invalid} invalid`
        +(skipped?` · ${skipped} skipped (checked recently)`:'')
        +(credits!=null?` · ${credits} credits left`:'')
        +(failed?` · stopped early: ${failed} — click again to finish`:''), (failed||(invalid&&!valid))?'error':'success');
      setSel(new Set()); onReload();
    }catch(e){ addToast('ZeroBounce re-check failed: '+e.message,'error'); }
    finally{ setBusy(''); }
  }
  const toggle=key=>setSel(s=>{ const n=new Set(s); n.has(key)?n.delete(key):n.add(key); return n; });
  const selRows=shown.filter(r=>sel.has(rk(r)));
  const selEmails=new Set(selRows.map(r=>r.email)).size;
  // Copy the ticked rows' emails — or, with nothing ticked, every email the current
  // filters show — one per line, each email once (it can sit in several campaigns).
  async function copyEmails(){
    const list=[...new Set((selRows.length?selRows:shown).map(r=>r.email))];
    if(!list.length){ addToast('No emails to copy','info'); return; }
    const text=list.join(String.fromCharCode(10));   // one email per line
    let ok=false;
    try{ await navigator.clipboard.writeText(text); ok=true; }
    catch(e){
      try{ const ta=document.createElement('textarea'); ta.value=text; ta.style.position='fixed'; ta.style.opacity='0';
        document.body.appendChild(ta); ta.select(); ok=document.execCommand('copy'); document.body.removeChild(ta); }catch(e2){}
    }
    addToast(ok?`📋 Copied ${list.length} email${list.length===1?'':'s'}${selRows.length?' (selected)':' (all shown)'}`:'Copy failed — your browser blocked clipboard access', ok?'success':'error');
  }
  const allSel=shown.length>0 && shown.every(r=>sel.has(rk(r)));
  const resBadge=r=>{
    const k=resultOf(r);
    const m=EMAIL_ERR_RESULTS[k]||{label:k.replace(/_/g,' '),bg:'var(--danger-light,#FFEBE6)',fg:'var(--danger,#DE350B)',tip:'ZeroBounce: '+k};
    return <span title={m.tip+(r.zb_sub?` (${String(r.zb_sub).replace(/_/g,' ')})`:'')}
      style={{fontSize:11,fontWeight:700,padding:'2px 8px',borderRadius:20,background:m.bg,color:m.fg,border:'1px solid var(--border)',whiteSpace:'nowrap'}}>{m.label}</span>;
  };
  const synced=syncState&&syncState.finished_at ? fmtHistTime(syncState.finished_at) : 'not yet';
  const uncheckedEmails=new Set(unchecked.map(r=>r.email)).size;

  return (
    <div className="home-content">
      <div style={{display:'flex',gap:12,flexWrap:'wrap',marginBottom:4}}>
        <div className="stat-card red"><div className="stat-label">SmartReach email errors</div><div className="stat-value">{visible.length}</div><div className="stat-sub">invalid, not bounced</div></div>
        <div className="stat-card"><div className="stat-label">Not checked</div><div className="stat-value">{count('not checked')}</div><div className="stat-sub">ZeroBounce pending</div></div>
        <div className="stat-card green"><div className="stat-label">Valid after re-check</div><div className="stat-value">{count('valid')}</div><div className="stat-sub">force-send candidates</div></div>
        <div className="stat-card orange"><div className="stat-label">Confirmed invalid</div><div className="stat-value">{count('invalid')}</div><div className="stat-sub">need a new email</div></div>
      </div>
      <div style={{padding:'10px 14px',borderRadius:10,background:'var(--warn-light,#FFF4E5)',color:'var(--warn,#B25E00)',fontSize:13,fontWeight:500}}>
        These are the prospects on your SmartReach campaigns' <b>Errors</b> tab. Re-check them with ZeroBounce: <b>Valid</b> ones are safe to "Mark as valid and force send" in SmartReach (it allows 5 a day); <b>Invalid</b> ones need the creator's correct email.
      </div>
      <div className="card">
        <div className="card-header" style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}}>
          <input value={q} onChange={e=>setQ(e.target.value)} placeholder="Search email, name, campaign…" style={{minWidth:220}}/>
          {isAdmin && <select value={repF} onChange={e=>setRepF(e.target.value)}><option value="">All reps</option>{reps.map(r=><option key={r} value={r}>{r}</option>)}</select>}
          <select value={resF} onChange={e=>setResF(e.target.value)}>
            <option value="">All results</option>
            {Object.keys(EMAIL_ERR_RESULTS).map(k=><option key={k} value={k}>{EMAIL_ERR_RESULTS[k].label.replace(/^[✓✗] /,'')}</option>)}
          </select>
          <span style={{fontSize:11.5,color:'var(--text-light)'}}>Synced from SmartReach: {synced}</span>
          <div style={{marginLeft:'auto',display:'flex',gap:8,flexWrap:'wrap'}}>
            <button className="btn btn-outline btn-sm" disabled={!shown.length} onClick={copyEmails}
              title={(selRows.length?'Copy the selected emails':'Copy every email the current filters show')+' — each email once, even if it is in several campaigns'}>
              {(()=>{ const rows=selRows.length?selRows:shown; const n=new Set(rows.map(r=>r.email)).size;
                return `📋 Copy ${n} email${n===1?'':'s'}`+(rows.length!==n?` (${rows.length} rows)`:''); })()}</button>
            {isAdmin && <button className="btn btn-outline btn-sm" disabled={!!busy} onClick={refresh}>{busy==='sync'?'⏳ Syncing…':'↻ Refresh from SmartReach'}</button>}
            {selRows.length>0
              ? <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={()=>revalidate(selRows)}>{busy==='zb'?'⏳ Checking…':`✓ Re-check selected (${selEmails})`}</button>
              : <button className="btn btn-primary btn-sm" disabled={!!busy||!uncheckedEmails} onClick={()=>revalidate(unchecked)}>{busy==='zb'?'⏳ Checking…':`✓ Re-check not-checked (${uncheckedEmails})`}</button>}
          </div>
        </div>
        <div className="card-body" style={{padding:0,overflowX:'auto'}}>
          {!shown.length ? (
            <div style={{textAlign:'center',padding:'36px 16px',color:'var(--text-dim)'}}>{visible.length?'No rows match these filters.':'No SmartReach email errors on your leads 🎉'}</div>
          ) : (
          <table className="kpi-table">
            <thead><tr>
              <th style={{width:28}}><input type="checkbox" checked={allSel} onChange={()=>setSel(allSel?new Set():new Set(shown.map(rk)))}/></th>
              <th>Email</th><th>SmartReach name</th><th>Campaign</th><th>Dashboard lead</th><th>Rep</th><th>ZeroBounce</th><th>Checked</th>
            </tr></thead>
            <tbody>
              {shown.map(r=>(
                <tr key={r.email+'|'+r.campaign_id}>
                  <td><input type="checkbox" checked={sel.has(rk(r))} onChange={()=>toggle(rk(r))}/></td>
                  <td style={{fontFamily:'ui-monospace,monospace',fontSize:12.5}}>{r.email}</td>
                  <td>{r.prospect_name||'—'}</td>
                  <td style={{whiteSpace:'nowrap'}}>{r.campaign_name||'—'}</td>
                  <td>{r.lead_name ? (r.lead_url ? <a href={r.lead_url} target="_blank" rel="noopener noreferrer">{r.lead_name}</a> : r.lead_name)
                    : <span style={{color:'var(--text-light)'}} title="No dashboard lead has this email">not on the dashboard</span>}</td>
                  <td>{r.rep||<span style={{color:'var(--text-light)'}}>—</span>}</td>
                  <td>{resBadge(r)}</td>
                  <td style={{whiteSpace:'nowrap',fontSize:12,color:'var(--text-dim)'}}>{r.zb_checked_at?fmtHistDate(r.zb_checked_at):'—'}</td>
                </tr>
              ))}
            </tbody>
          </table>)}
        </div>
      </div>
    </div>
  );
}

function DuplicatesView({groups,config,isAdmin,onSave,onDelete,onBulkDelete,addToast}) {
  const reps=config.salesReps||[];
  const crossRep=groups.filter(g=>g.kind!=='email' && g.reps.length>=2).length;
  const totalRecords=groups.filter(g=>g.kind!=='email').reduce((s,g)=>s+g.leads.length,0);
  const [confirmClear,setConfirmClear]=React.useState(false);

  // Score a record so the MOST-worked copy is the one we KEEP — a de-dupe must
  // never silently drop a contacted / partner / qualified lead in favour of a raw
  // duplicate. Ties fall to the earliest-added record (the original).
  const workScore=(l)=>{
    let s=0;
    if(isPartnerLead(l)) s+=32;
    if(isWonLead(l)) s+=40;
    if(isContacted(l)) s+=16;
    if(isQualifiedLead(l) || (l.tags||[]).some(t=>/potential|high[\s-]*ticket|\bHT\b/i.test(String(t)))) s+=8;
    if(hasStatusTag(l)) s+=4;
    if((l.campaigns||[]).length) s+=2;
    if(l.assignedTo) s+=1;
    if(l.inClose) s+=1;
    return s;
  };
  // Every EXTRA copy across all groups: keep the top-ranked record per channel,
  // mark the rest for removal. Memoised so it only recomputes when groups change.
  // Bulk-remove only ever targets CHANNEL duplicates (true same-channel repeats).
  // EMAIL-duplicate groups are DIFFERENT channels that share an email — deleting one
  // would lose a real lead (the fix is usually correcting the wrong email), so they
  // are flagged but never auto-removed. Reps resolve them per-row.
  const emailGroups=groups.filter(g=>g.kind==='email');
  const channelGroups=groups.filter(g=>g.kind!=='email');
  // Corruption guard (2026-08-31 incident): a "duplicate" whose copies share the
  // SAME id is one lead loaded twice into memory, not two records — deleting the
  // "extra" deletes the real row. Count ids seen more than once; if any exist the
  // in-memory view is untrustworthy and the bulk remove is disabled.
  const loadedTwice=React.useMemo(()=>{
    const seen=new Set(), twice=new Set();
    channelGroups.forEach(g=>g.leads.forEach(l=>{ const k=String(l.id); if(seen.has(k)) twice.add(k); else seen.add(k); }));
    return twice.size;
  },[groups]);
  const removePairs=React.useMemo(()=>{
    const pairs=[];
    channelGroups.forEach(g=>{
      const ranked=[...g.leads].sort((a,b)=> (workScore(b)-workScore(a)) || ((leadAddedMs(a)||Infinity)-(leadAddedMs(b)||Infinity)));
      const keepId=String(ranked[0].id);
      ranked.slice(1).forEach(l=>{ if(String(l.id)!==keepId) pairs.push({id:String(l.id),keepId}); });   // keep ranked[0], remove the rest
    });
    return pairs;
  },[groups]);
  const removeIds=removePairs.map(p=>p.id);
  React.useEffect(()=>{ setConfirmClear(false); },[groups]);   // reset the confirm if the list changes
  function clearAllDuplicates(){ if(onBulkDelete && removePairs.length && !loadedTwice) onBulkDelete(removePairs); setConfirmClear(false); }

  if(groups.length===0){
    return (
      <div className="home-content">
        <div className="card"><div className="card-body" style={{textAlign:'center',padding:'48px 24px',color:'var(--text-dim)'}}>
          <div style={{fontSize:34,marginBottom:8}}>✓</div>
          <div style={{fontWeight:700,fontSize:16,color:'var(--text)'}}>No duplicate leads</div>
          <div style={{marginTop:4}}>No channel is currently held by more than one sales rep.</div>
        </div></div>
      </div>
    );
  }

  function reassign(l,rep){ if(onSave) onSave({...l,assignedTo:rep||null}); }
  function remove(l){ if(onDelete) onDelete(l.id); if(addToast) addToast(`Removed duplicate of "${l.channelName}"`,'success'); }

  return (
    <div className="home-content">
      <div style={{display:'flex',gap:12,flexWrap:'wrap',marginBottom:4}}>
        <div className="stat-card red"><div className="stat-label">Duplicate Channels</div><div className="stat-value">{channelGroups.length}</div><div className="stat-sub">{totalRecords} lead records</div></div>
        <div className="stat-card orange"><div className="stat-label">Cross-Rep Conflicts</div><div className="stat-value">{crossRep}</div><div className="stat-sub">held by 2+ reps</div></div>
        {emailGroups.length>0 && <div className="stat-card orange"><div className="stat-label">Same-Email Conflicts</div><div className="stat-value">{emailGroups.length}</div><div className="stat-sub">same email · same campaign</div></div>}
      </div>
      <div style={{padding:'10px 14px',borderRadius:10,background:'var(--warn-light,#FFF4E5)',color:'var(--warn,#B25E00)',fontSize:13,fontWeight:500}}>
        ⚠ These channels appear under more than one record. Reassign them to a single rep or remove the extras so two reps don't work the same lead.{emailGroups.length>0 && ' Same-email groups are different channels sharing one email in a campaign — SmartReach merges them into one prospect, so fix the wrong email (don’t delete the channel).'}
      </div>

      {/* Admin one-click de-dupe: keep the most-complete record of each channel and
          remove all the extra copies in a single action. Undoable from History. */}
      {isAdmin && loadedTwice>0 && (
        <div style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap',padding:'12px 14px',borderRadius:10,
          background:'var(--warn-light,#FFF4E5)',border:'1px solid var(--warn,#B25E00)',color:'var(--warn,#B25E00)',fontSize:13,fontWeight:600}}>
          <span style={{fontSize:15,lineHeight:1}}>⚠</span>
          <span>{loadedTwice} lead{loadedTwice===1?' is':'s are'} loaded twice in this tab, so some of these "duplicates" aren't real. Bulk remove is turned off — reload the page (Ctrl+Shift+R) and check again.</span>
        </div>
      )}
      {isAdmin && removeIds.length>0 && !loadedTwice && (
        <div style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap',padding:'12px 14px',borderRadius:10,
          background:'var(--danger-light,#FFEBE6)',border:'1px solid var(--danger,#DE350B)'}}>
          <span style={{fontSize:15,lineHeight:1}}>🧹</span>
          <span style={{fontSize:13,fontWeight:600,color:'var(--danger,#DE350B)'}}>
            {removeIds.length} extra cop{removeIds.length===1?'y':'ies'} across {channelGroups.length} channel{channelGroups.length===1?'':'s'} can be cleared — the most complete record of each is kept.{emailGroups.length>0 && ' (Same-email conflicts are left for you to fix by hand.)'}
          </span>
          {!confirmClear
            ? <button onClick={()=>setConfirmClear(true)}
                style={{marginLeft:'auto',border:'none',borderRadius:8,padding:'8px 16px',fontWeight:700,fontSize:12.5,
                  cursor:'pointer',fontFamily:'inherit',background:'var(--danger,#DE350B)',color:'#fff'}}>
                Remove all duplicates
              </button>
            : <span style={{marginLeft:'auto',display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
                <span style={{fontSize:12.5,fontWeight:600,color:'var(--danger,#DE350B)'}}>Remove {removeIds.length} cop{removeIds.length===1?'y':'ies'}? You can undo from History.</span>
                <button onClick={clearAllDuplicates}
                  style={{border:'none',borderRadius:8,padding:'8px 16px',fontWeight:700,fontSize:12.5,cursor:'pointer',fontFamily:'inherit',background:'var(--danger,#DE350B)',color:'#fff'}}>
                  Confirm remove
                </button>
                <button onClick={()=>setConfirmClear(false)}
                  style={{border:'1px solid var(--border)',borderRadius:8,padding:'8px 14px',fontWeight:600,fontSize:12.5,cursor:'pointer',fontFamily:'inherit',background:'var(--card,#fff)',color:'var(--text)'}}>
                  Cancel
                </button>
              </span>}
        </div>
      )}

      {groups.map(g=>{
        const head=g.leads[0];
        const conflict=g.reps.length>=2;
        // Earliest-added record first, so the rep/import that got this channel
        // first is at the top. Leads with no known time sort last.
        const ordered=[...g.leads].sort((a,b)=>(leadAddedMs(a)||Infinity)-(leadAddedMs(b)||Infinity));
        const firstId=(ordered[0] && leadAddedMs(ordered[0])) ? ordered[0].id : null;
        return (
          <div className="card" key={g.key} style={{borderLeft:`3px solid ${conflict?'var(--danger,#DE350B)':'var(--warn,#FF8B00)'}`}}>
            <div className="card-header" style={{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}}>
              {g.kind==='email' ? (
                <div className="card-title" style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}}>
                  <span style={{width:26,height:26,borderRadius:'50%',background:'var(--warn-light,#FFF4E5)',color:'var(--warn,#B25E00)',display:'flex',alignItems:'center',justifyContent:'center',fontSize:14,flexShrink:0}}>✉</span>
                  <span style={{fontFamily:'ui-monospace,monospace'}}>{g.email}</span>
                  <span style={{fontSize:12,fontWeight:500,color:'var(--text-dim)'}}>· {g.leads.length} different channels, one owner</span>
                  <span title="Same email + same owner + same campaign — SmartReach merges these into ONE prospect. Fix the wrong email (don't delete the channel)."
                    style={{fontSize:11,fontWeight:700,color:'var(--warn,#B25E00)',background:'var(--warn-light,#FFF4E5)',border:'1px solid var(--warn,#FF8B00)',padding:'2px 8px',borderRadius:20,fontFamily:'ui-monospace,monospace'}}>
                    same email · {g.campaign}
                  </span>
                </div>
              ) : (
                <div className="card-title" style={{display:'flex',alignItems:'center',gap:8}}>
                  {head.thumbnail
                    ? <img src={head.thumbnail} alt="" style={{width:26,height:26,borderRadius:'50%',objectFit:'cover'}}/>
                    : <div style={{width:26,height:26,borderRadius:'50%',background:'var(--accent-light)',color:'var(--accent)',display:'flex',alignItems:'center',justifyContent:'center',fontSize:12,fontWeight:700}}>{avatarLetter(head.channelName)}</div>}
                  {head.channelName}
                  <span style={{fontSize:12,fontWeight:500,color:'var(--text-dim)'}}>{PLATFORM_ICON[head.platform]||''} {head.platform} · {head.followers||'—'} followers</span>
                  {/* WHY these records are grouped — the shared identity. Records can
                      look unrelated (different URLs, different emails) while still
                      being the same channel: YouTube's channel ID is the truth. */}
                  <span title="These records share this identity — they are the same channel even if their URLs or emails differ"
                    style={{fontSize:11,fontWeight:600,color:'var(--text-light)',background:'var(--bg)',border:'1px solid var(--border)',padding:'2px 8px',borderRadius:20,fontFamily:'ui-monospace,monospace'}}>
                    {/^uc[\w-]{20,}$/i.test(g.key)?`same channel ID · ${g.key.slice(0,12)}…`:(/^https?:/i.test(g.key)?'same URL':'same channel name')}
                  </span>
                </div>
              )}
              <div style={{marginLeft:'auto',display:'flex',gap:6,alignItems:'center'}}>
                {g.kind==='email'
                  ? <span style={{fontSize:11,fontWeight:700,color:'var(--warn,#B25E00)',background:'var(--warn-light,#FFF4E5)',padding:'3px 8px',borderRadius:20}}>✉ {g.leads.length} channels</span>
                  : conflict
                  ? <span style={{fontSize:11,fontWeight:700,color:'var(--danger,#DE350B)',background:'var(--danger-light,#FFEBE6)',padding:'3px 8px',borderRadius:20}}>⚠ {g.reps.length} reps</span>
                  : <span style={{fontSize:11,fontWeight:700,color:'var(--warn,#B25E00)',background:'var(--warn-light,#FFF4E5)',padding:'3px 8px',borderRadius:20}}>{g.leads.length} copies</span>}
              </div>
            </div>
            <div className="card-body" style={{padding:0,overflowX:'auto'}}>
              <table className="kpi-table">
                <thead><tr>
                  <th>Assigned To</th><th>Status</th><th>Campaign</th><th>Origin</th><th>Added</th><th>Date Assigned</th><th>Email(s)</th><th className="no-print">Action</th>
                </tr></thead>
                <tbody>
                  {ordered.map(l=>(
                    <tr key={l.id}>
                      <td>
                        <select value={l.assignedTo||''} onChange={e=>reassign(l,e.target.value)} style={{minWidth:120}}>
                          <option value="">Unassigned</option>
                          {reps.map(r=><option key={r} value={r}>{r}</option>)}
                        </select>
                      </td>
                      <td>{(l.tags||[]).length?l.tags.map(t=><TagBadge key={t} tag={t}/>):<span style={{color:'var(--text-dim)'}}>—</span>}</td>
                      <td>{(l.campaigns||[]).join(', ')||'—'}</td>
                      <td>{leadOrigin(l)}</td>
                      <td style={{whiteSpace:'nowrap',fontSize:12}}>
                        {l.id===firstId && <span title="Earliest record for this channel" style={{marginRight:6,fontSize:11,fontWeight:700,color:'var(--success,#006644)',background:'var(--success-light,#E3FCEF)',padding:'2px 6px',borderRadius:20}}>🥇 First</span>}
                        {fmtAddedAt(l)}
                      </td>
                      <td>{l.dateAssigned||'—'}</td>
                      <td style={{fontSize:12}}>{(l.emails||[]).join(', ')||'—'}</td>
                      <td className="no-print"><button className="btn btn-ghost btn-xs" title="Remove this duplicate record" onClick={()=>remove(l)}>🗑 Remove</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ─── CAMPAIGN VIEW ────────────────────────────────────────
function CampaignView({campaign,campColor,leads,onSave,onBulkAssign,addToast,config,isAdmin=true,currentUser=null}) {
  // A campaign tab holds only the campaign's ACTIVE leads (Potential / untagged).
  // Once a lead lands in a dedicated status tab — Pending Qualification, Contacted
  // (incl. Recently Contacted), or For Recycle — it's worked from that tab and
  // leaves the campaign list so the two don't show the same lead twice.
  //
  // Scoped like Pending Qualification and Already Partner: a rep sees only their
  // own leads here, admins see the whole team's. Without this a rep opening MSN
  // was looking at everyone's book.
  const mine=isAdmin?leads:leads.filter(l=>!!currentUser && l.assignedTo===currentUser.name);
  const inCampaign=mine.filter(l=>countsInCampaign(l,campaign));
  // Default = the workable "to-contact" queue (Potential/HT) so a rep's daily list
  // stays clean. The toggle reveals EVERY status in the campaign (incl. Contacted /
  // Partner) so the FULL book is visible in one place — a rep's 43 Potential reading
  // as their whole MSN book (really ~90 incl. contacted) kept looking like "missing".
  const [showAll,setShowAll]=useState(false);
  const workable=inCampaign.filter(isWorkable);
  const filtered=showAll?inCampaign:workable;
  const [repFilter,setRepFilter]=useState('');
  const display=(isAdmin&&repFilter)?filtered.filter(l=>l.assignedTo===repFilter):filtered;
  // How many non-workable (Contacted/Partner/…) leads the toggle would reveal, scoped
  // to the selected rep so the "+N" reads as that rep's hidden leads, not the team's.
  const scopeAll=(isAdmin&&repFilter)?inCampaign.filter(l=>l.assignedTo===repFilter):inCampaign;
  const scopeWork=(isAdmin&&repFilter)?workable.filter(l=>l.assignedTo===repFilter):workable;
  const otherCount=scopeAll.length-scopeWork.length;
  const feats=config.features||{};
  const campColorMap={};
  (config.campaigns||[]).forEach(c=>campColorMap[c.id]=c.color);

  function doExportCSV(){exportCSV(display,`${campaign.id}${repFilter?'_'+repFilter:''}_leads.csv`);addToast(`Exported ${display.length} leads as CSV`,'success');}
  function doExportPDF(){exportPDF();addToast('Printing PDF...','info');}

  return (
    <div style={{display:'flex',flexDirection:'column',flex:1,overflow:'hidden'}}>
      <div style={{background:'var(--card)',borderBottom:'1px solid var(--border)',padding:'10px 20px',display:'flex',gap:8,alignItems:'center',flexWrap:'wrap',flexShrink:0}}>
        <div style={{display:'flex',gap:6,alignItems:'center'}}>
          {isAdmin ? <>
            <button className={`btn btn-sm ${!repFilter?'btn-primary':'btn-outline'}`} onClick={()=>setRepFilter('')}>All ({filtered.length})</button>
            {(config.salesReps||[]).map(r=>{const cnt=filtered.filter(l=>l.assignedTo===r).length;return(
              <button key={r} className={`btn btn-sm ${repFilter===r?'btn-primary':'btn-outline'}`} onClick={()=>setRepFilter(f=>f===r?'':r)}>
                {r} ({cnt})
              </button>
            );})}
          </> : (
            <span className="count-label">{filtered.length} of your {campaign.label} lead{filtered.length!==1?'s':''}</span>
          )}
          {otherCount>0 && (
            <button className={`btn btn-sm ${showAll?'btn-primary':'btn-outline'}`} onClick={()=>setShowAll(s=>!s)}
              title={showAll?'Back to just the to-contact (Potential/HT) queue':'Also show Contacted / Partner / other statuses in this campaign'}>
              {showAll?'✓ All statuses':`Show all statuses (+${otherCount})`}
            </button>
          )}
        </div>
        <div style={{marginLeft:'auto',display:'flex',gap:6}}>
          {feats.exportCSV && <button className="btn btn-outline btn-sm" onClick={doExportCSV}>⬇ CSV</button>}
          {feats.exportPDF && <button className="btn btn-outline btn-sm" onClick={doExportPDF}>🖨 PDF</button>}
        </div>
      </div>
      <LeadsTable leads={display} onEdit={onSave} onBulkAssign={onBulkAssign} showAssigned showCampaign showOrigin hideRepFilter={!isAdmin} config={config} feats={feats} campColorMap={campColorMap} filename={`${campaign.id}_leads`} printTitle={`${campaign.label} Campaign Report`}/>
    </div>
  );
}

// ─── LEAD MGMT VIEW ───────────────────────────────────────
function LeadMgmtView({leads,onSave,onDelete,onBulkDelete,onArchive,onBulkAssign,onClearAll,onAutoAssignJC,onVerifyUrls,addToast,config,jcPlan=null,soloRep=null}) {
  const [repView,setRepView]=useState('');
  const [jcPrev,setJcPrev]=useState(false);
  const [jcShowLeads,setJcShowLeads]=useState({});   // per-rep expanded lead list in the preview
  const [jcManualOpen,setJcManualOpen]=useState(false);
  const [jcUseManual,setJcUseManual]=useState(false);       // follow the manual numbers on auto-assign
  const [jcManual,setJcManual]=useState({HT:{},MSN:{},VIRALS:{}});   // {cat:{rep:count}}
  const JC_REPS=['Rein','Chase','Mikka','Bella','Layla'];
  const JC_CATS=[{key:'HT',label:'High-Ticket'},{key:'MSN',label:'MSN'},{key:'VIRALS',label:'VIRALS'}];
  const feats=config.features||{};
  const campColorMap={};
  (config.campaigns||[]).forEach(c=>campColorMap[c.id]=c.color);
  // Solo mode (a rep viewing only their own leads): no per-rep filter buttons.
  const all=soloRep?[]:(config.salesReps||[]);
  // Lead Management = the working pool of leads NOT yet sorted into a dedicated
  // status tab (Pending Qualification / Contacted / For Recycle). Once tagged,
  // they live in that tab instead of cluttering this list.
  const pool=leads.filter(l=>!hasTabStatusTag(l));
  // "Unassigned" now lives in its own shared tab under Lead Filters (visible to
  // everyone), so it's no longer a filter button here.
  const display=repView?pool.filter(l=>l.assignedTo===repView):pool;
  // Category pools (available counts) — independent of the allocation, so we read
  // them from a rules dry-run. Used by the manual grid + the "rule defaults" fill.
  const jcCats = jcPlan ? jcPlan(null) : null;
  const jcAvail = { HT:jcCats?jcCats.ht.length:0, MSN:jcCats?jcCats.msn.length:0, VIRALS:jcCats?jcCats.virals.length:0 };
  const jcOnLeave = new Set(jcCats?jcCats.excludedOnLeave:[]);
  const jcManualActive = jcUseManual && jcManualOpen;
  const jcPreviewPlan = (jcPrev && jcPlan) ? jcPlan(jcManualActive?jcManual:null) : null;   // dry-run for the preview panel
  const setJcCell=(cat,rep,val)=>{ const n=val===''?'':Math.max(0,parseInt(val,10)||0); setJcManual(m=>({...m,[cat]:{...(m[cat]||{}),[rep]:n}})); };
  const jcFillDefaults=()=>{ if(!jcPlan) return; const p=jcPlan(null); const m={HT:{},MSN:{},VIRALS:{}};
    JC_REPS.forEach(rep=>{ const b=(p.perRep||{})[rep]||{}; m.HT[rep]=b.HT||0; m.MSN[rep]=b.MSN||0; m.VIRALS[rep]=b.VIRALS||0; }); setJcManual(m); };
  const jcColTotal=rep=>JC_CATS.reduce((s,c)=>s+(parseInt((jcManual[c.key]||{})[rep],10)||0),0);
  const jcRowTotal=cat=>JC_REPS.reduce((s,rep)=>s+(parseInt((jcManual[cat]||{})[rep],10)||0),0);

  return (
    <div style={{display:'flex',flexDirection:'column',flex:1,overflow:'hidden'}}>
      <div style={{background:'var(--card)',borderBottom:'1px solid var(--border)',padding:'12px 20px',display:'flex',gap:8,alignItems:'center',flexWrap:'wrap',flexShrink:0}} className="no-print">
        <button className={`btn btn-sm ${repView===''?'btn-primary':'btn-outline'}`} onClick={()=>setRepView('')}>{soloRep?`My leads (${pool.length})`:`All (${pool.length})`}</button>
        {all.map(r=>{const cnt=pool.filter(l=>l.assignedTo===r).length;return(
          <button key={r} className={`btn btn-sm ${repView===r?'btn-primary':'btn-outline'}`} onClick={()=>setRepView(v=>v===r?'':r)}>
            <div style={{width:16,height:16,borderRadius:'50%',background:'var(--accent)',color:'white',display:'inline-flex',alignItems:'center',justifyContent:'center',fontSize:9,fontWeight:700,marginRight:4}}>{r[0]}</div>
            {r} ({cnt})
          </button>
        );})}
        {onAutoAssignJC && (()=>{ const jcN=leads.filter(l=>l.assignedTo==='JC' && ((l.tags||[]).includes('Potential')||(l.tags||[]).includes('HT'))).length; return (<>
          <button className="btn btn-sm btn-primary" style={{marginLeft:8}} disabled={!jcN}
            title={jcManualActive?"Distribute JC's leads by YOUR manual numbers below":"Distribute JC's Potential leads — all High-Ticket + 20 MSN → Rein · the rest (remaining MSN + VIRALS) → Chase / Mikka (fresh & imported balanced)"}
            onClick={()=>onAutoAssignJC(jcManualActive?jcManual:null)}>⚡ Auto-assign JC's leads{jcN?` (${jcN})`:''}{jcManualActive?' · manual':''}</button>
          {jcPlan && <button className="btn btn-sm btn-outline" onClick={()=>setJcPrev(v=>!v)}
            title="See exactly how JC's leads would be split — before assigning">{jcPrev?'▾':'▸'} 🔍 Preview split</button>}
          {jcPlan && <button className="btn btn-sm btn-outline" onClick={()=>setJcManualOpen(o=>{ const nx=!o; if(nx && jcRowTotal('HT')+jcRowTotal('MSN')+jcRowTotal('VIRALS')===0) jcFillDefaults(); return nx; })}
            title="Set the exact number of leads per campaign that each rep should get">{jcManualOpen?'▾':'▸'} 🎚 Manual numbers</button>}
        </>); })()}
        {onVerifyUrls && (()=>{ const bad=leads.filter(l=>l.urlBroken).length; return (
          <button className="btn btn-sm btn-outline" style={{marginLeft:8}} onClick={onVerifyUrls}
            title="Check every YouTube URL still resolves; fills missing follower counts and flags broken links (⚠ bad link)">🔗 Verify URLs{bad?` · ⚠ ${bad} broken`:''}</button>
        ); })()}
        {onClearAll && leads.length>0 && <button className="btn btn-sm" style={{marginLeft:'auto',background:'#DE350B',color:'#fff',borderColor:'#DE350B'}}
          onClick={()=>{ const ans=window.prompt(`⚠ DANGER: this permanently deletes ALL ${leads.length} lead(s) from the shared database — for EVERY rep — and cannot be undone.\n\nTo confirm, type DELETE (in capitals) below:`); if(ans==null) return; if(ans.trim()==='DELETE') onClearAll(); else addToast('Clear All cancelled — you must type DELETE exactly to confirm','info'); }}
          title="Permanently delete every lead">🗑 Clear ALL leads</button>}
      </div>
      {onAutoAssignJC && jcManualOpen && jcPlan && (
        <div style={{background:'var(--bg)',borderBottom:'1px solid var(--border)',padding:'13px 20px',fontSize:12.5,flexShrink:0}} className="no-print">
          <div style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap',marginBottom:10}}>
            <span style={{fontWeight:800,fontSize:13}}>🎚 Manual split — leads per campaign, per rep</span>
            <label style={{display:'inline-flex',alignItems:'center',gap:6,fontSize:12,fontWeight:700,color:jcUseManual?'var(--accent)':'var(--text-dim)',cursor:'pointer'}}>
              <input type="checkbox" checked={jcUseManual} onChange={e=>setJcUseManual(e.target.checked)} style={{cursor:'pointer'}}/>
              Follow these numbers when I auto-assign
            </label>
            <button className="btn btn-ghost btn-xs" style={{fontSize:11}} onClick={jcFillDefaults} title="Fill with the standard rule split (all HT + 20 MSN → Rein, rest → Chase/Mikka)">↺ Rule defaults</button>
            <button className="btn btn-ghost btn-xs" style={{fontSize:11}} onClick={()=>setJcManual({HT:{},MSN:{},VIRALS:{}})}>Clear</button>
          </div>
          <div style={{overflowX:'auto'}}>
            <table style={{borderCollapse:'collapse',fontSize:12.5}}>
              <thead><tr>
                <th style={{textAlign:'left',padding:'4px 10px',color:'var(--text-dim)',fontWeight:700}}>Campaign</th>
                <th style={{textAlign:'right',padding:'4px 10px',color:'var(--text-light)',fontWeight:600}}>available</th>
                {JC_REPS.map(rep=>(
                  <th key={rep} style={{padding:'4px 10px',textAlign:'center',color:jcOnLeave.has(rep)?'var(--text-light)':'var(--text)',fontWeight:700}}>
                    {rep}{jcOnLeave.has(rep)&&<span title="On leave today — excluded" style={{marginLeft:4}}>⛱</span>}
                  </th>
                ))}
                <th style={{textAlign:'right',padding:'4px 10px',color:'var(--text-light)',fontWeight:600}}>assigned</th>
              </tr></thead>
              <tbody>
                {JC_CATS.map(cat=>{ const rowT=jcRowTotal(cat.key); const over=rowT>jcAvail[cat.key]; return (
                  <tr key={cat.key} style={{borderTop:'1px solid var(--border)'}}>
                    <td style={{padding:'6px 10px',fontWeight:700}}>{cat.label}</td>
                    <td style={{padding:'6px 10px',textAlign:'right',fontFamily:"'IBM Plex Mono',monospace",color:'var(--text-dim)'}}>{jcAvail[cat.key]}</td>
                    {JC_REPS.map(rep=>(
                      <td key={rep} style={{padding:'4px 10px',textAlign:'center'}}>
                        <input type="number" min="0" disabled={jcOnLeave.has(rep)} value={(jcManual[cat.key]||{})[rep]??''}
                          onChange={e=>setJcCell(cat.key,rep,e.target.value)} placeholder="0"
                          style={{width:56,padding:'4px 6px',textAlign:'center',border:'1px solid var(--border)',borderRadius:7,background:jcOnLeave.has(rep)?'var(--bg)':'var(--card)',color:'var(--text)',fontFamily:"'IBM Plex Mono',monospace",opacity:jcOnLeave.has(rep)?.4:1}}/>
                      </td>
                    ))}
                    {(()=>{ const under=Math.max(0,jcAvail[cat.key]-rowT); return (
                    <td style={{padding:'6px 10px',textAlign:'right',fontFamily:"'IBM Plex Mono',monospace",fontWeight:700,color:over?'var(--danger)':'var(--text)'}}
                      title={over?`Over by ${rowT-jcAvail[cat.key]} — only ${jcAvail[cat.key]} available, extras will be skipped`:(under>0?`${under} ${cat.label} lead(s) not allocated — they'll STAY with JC`:'all allocated')}>
                      {rowT}{over?' ⚠':(under>0?<span style={{color:'#C77700',fontWeight:600,fontSize:11}}> · {under} left</span>:'')}
                    </td>
                    );})()}
                  </tr>
                );})}
                <tr style={{borderTop:'2px solid var(--border)'}}>
                  <td style={{padding:'6px 10px',fontWeight:700,color:'var(--text-dim)'}}>Per rep</td>
                  <td/>
                  {JC_REPS.map(rep=><td key={rep} style={{padding:'6px 10px',textAlign:'center',fontFamily:"'IBM Plex Mono',monospace",fontWeight:700}}>{jcColTotal(rep)}</td>)}
                  <td style={{padding:'6px 10px',textAlign:'right',fontFamily:"'IBM Plex Mono',monospace",fontWeight:800,color:'var(--accent)'}}>{JC_REPS.reduce((s,r)=>s+jcColTotal(r),0)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          {(()=>{ const totalAvail=JC_CATS.reduce((s,c)=>s+jcAvail[c.key],0);
            if(totalAvail===0) return null;   // nothing to distribute — skip the summary
            const totalAssigned=JC_CATS.reduce((s,c)=>s+Math.min(jcRowTotal(c.key),jcAvail[c.key]),0);
            const stay=totalAvail-totalAssigned;
            return (
            <div style={{fontSize:12,fontWeight:700,marginTop:9,display:'inline-flex',alignItems:'center',gap:8,padding:'6px 11px',borderRadius:8,background:stay>0?'#FFF4E5':'#E3FCEF',color:stay>0?'#8a5a00':'#006644'}}>
              {stay>0 ? `⚠ ${totalAssigned} of JC's ${totalAvail} leads would be assigned — ${stay} stay with JC (not covered by these numbers). Raise the “left” rows or click ⟳ Rule defaults to distribute all.`
                      : `✓ All ${totalAvail} of JC's leads are covered by these numbers.`}
            </div>
            );})()}
          <div style={{fontSize:11,color:'var(--text-light)',marginTop:8}}>
            {jcUseManual ? 'Auto-assign will follow these exact numbers.' : 'Tick “Follow these numbers” above to make auto-assign use them (otherwise the rule split applies).'} Fresh &amp; imported stay balanced within each rep's take; anything above “available” is skipped. Turn on 🔍 Preview split to see the resulting names.
          </div>
        </div>
      )}
      {jcPreviewPlan && (
        <div style={{background:'var(--bg)',borderBottom:'1px solid var(--border)',padding:'13px 20px',fontSize:12.5,flexShrink:0,maxHeight:'46vh',overflowY:'auto'}} className="no-print">
          {jcPreviewPlan.targets.length===0
            ? <span style={{color:'var(--text-dim)'}}>⚠ JC has <b>no Potential or HT leads</b> to distribute yet — tag his leads Potential/HT first, and this preview will fill in.</span>
            : (()=>{ const P=jcPreviewPlan; const CATC={HT:'#E0A400',MSN:'var(--accent)',VIRALS:'#E0552F'};
                const order=['Rein','Chase','Mikka'].filter(r=>P.perRep[r]).concat(Object.keys(P.perRep).filter(r=>!['Rein','Chase','Mikka'].includes(r)).sort());
                return (
              <div style={{display:'flex',flexDirection:'column',gap:11}}>
                <div style={{fontWeight:800,fontSize:13}}>Preview — <span style={{color:'var(--accent)'}}>{P.moved.length}</span> of JC's {P.targets.length} workable lead{P.targets.length!==1?'s':''} <span style={{fontWeight:600,color:'var(--text-light)'}}>(Potential + HT)</span> would be assigned:</div>
                {P.excludedOnLeave && P.excludedOnLeave.length>0 && (
                  <div style={{display:'inline-flex',alignItems:'center',gap:7,alignSelf:'flex-start',padding:'5px 11px',borderRadius:8,background:'#FFF4E5',color:'#8a5a00',fontSize:12,fontWeight:600}}>
                    ⛱ On leave today — skipped: {P.excludedOnLeave.join(', ')} <span style={{fontWeight:500,color:'#a97b2e'}}>(their share went to whoever's available)</span>
                  </div>
                )}
                {P.manual
                  ? <div style={{display:'inline-flex',alignItems:'center',gap:7,alignSelf:'flex-start',padding:'5px 11px',borderRadius:8,background:'var(--accent-light,#EEF)',color:'var(--accent)',fontSize:12,fontWeight:700}}>🎚 Following your manual numbers — {P.ht.length} HT · {P.msn.length} MSN · {P.virals.length} VIRALS available</div>
                  : <div style={{display:'flex',gap:16,flexWrap:'wrap',fontSize:12}}>
                      <span>🎯 <b>{P.ht.length}</b> High-Ticket → <b>{P.HT_REP||P.REST_REPS.join(' / ')||'—'}</b></span>
                      {P.HT_REP && <span>📊 <b>{P.reinMsn.length}</b> MSN → <b>{P.HT_REP}</b> <span style={{color:'var(--text-light)'}}>(cap {P.MSN_TO_REIN})</span></span>}
                      <span>📊 <b>{P.msnRest.length}</b> MSN + 🔥 <b>{P.virals.length}</b> VIRALS → <b>{P.REST_REPS.join(' / ')||'—'}</b></span>
                    </div>}
                <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(210px,1fr))',gap:10}}>
                  {order.length===0
                    ? <span style={{color:'var(--text-dim)'}}>Nobody — no eligible target reps (Rein / Chase / Mikka).</span>
                    : order.map(r=>{ const b=P.perRep[r]; const open=!!jcShowLeads[r]; return (
                      <div key={r} style={{background:'var(--card)',border:'1px solid var(--border)',borderRadius:12,padding:'11px 13px'}}>
                        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8}}>
                          <span style={{fontWeight:800,fontSize:13}}>{r}</span>
                          <span style={{color:'var(--accent)',fontWeight:800,fontSize:15}}>+{b.total}</span>
                        </div>
                        <div style={{display:'flex',gap:6,flexWrap:'wrap',marginTop:8}}>
                          {['HT','MSN','VIRALS'].filter(c=>b[c]>0).map(c=>(
                            <span key={c} style={{display:'inline-flex',alignItems:'center',gap:5,padding:'2px 8px',borderRadius:999,background:'var(--bg)',border:'1px solid var(--border)',fontSize:11}}>
                              <span style={{width:7,height:7,borderRadius:999,background:CATC[c]}}/><b>{b[c]}</b>&nbsp;{c}
                            </span>
                          ))}
                        </div>
                        <button className="btn btn-ghost btn-xs" style={{marginTop:8,padding:'2px 6px',fontSize:11}} onClick={()=>setJcShowLeads(s=>({...s,[r]:!s[r]}))}>
                          {open?'▾ hide':'▸ show'} {b.total} lead{b.total!==1?'s':''}
                        </button>
                        {open && (
                          <div style={{marginTop:8,maxHeight:180,overflowY:'auto',display:'flex',flexDirection:'column',gap:4,borderTop:'1px solid var(--border)',paddingTop:8}}>
                            {b.leads.map(l=>(
                              <div key={l.id} style={{display:'flex',alignItems:'center',gap:7,fontSize:11.5}}>
                                <span style={{width:6,height:6,borderRadius:999,background:CATC[l.cat],flexShrink:0}}/>
                                <span style={{flex:1,minWidth:0,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}} title={l.name}>{l.name}</span>
                                <span style={{fontSize:9.5,fontWeight:700,color:'var(--text-light)'}}>{l.cat}</span>
                                <span style={{fontSize:9.5,color:l.origin==='Fresh'?'#E0552F':'var(--accent)'}}>{l.origin==='Fresh'?'Fresh':'Imp'}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );})}
                </div>
                <div style={{fontSize:11,color:'var(--text-light)'}}>All HT + first {P.MSN_TO_REIN} MSN → Rein; the rest splits Chase / Mikka. Fresh &amp; imported are balanced within each split. Nothing moves until you click “Auto-assign JC's leads”.</div>
              </div>
            );})()}
        </div>
      )}
      <LeadsTable leads={display} onEdit={onSave} onDelete={onDelete} onBulkDelete={onBulkDelete} onArchive={onArchive} onBulkAssign={onBulkAssign} showAssigned showCampaign showOrigin config={config} feats={feats} campColorMap={campColorMap} filename="lead_management" printTitle="Lead Management Report"/>
    </div>
  );
}

// Admin-only browser for archived leads. These are excluded from the active load
// (that's what keeps the dashboard fast at scale), so we fetch them on demand
// here. Restore flips a lead back to active and re-adds it to the live pool.
function ArchiveView({loadArchived,onRestore,config,campColorMap,addToast}) {
  const [rows,setRows]=useState(null);      // null = loading, [] = loaded empty
  const [err,setErr]=useState(false);
  const [search,setSearch]=useState('');
  const [sel,setSel]=useState([]);
  const [reloadTick,setReloadTick]=useState(0);
  useEffect(()=>{
    let stop=false; setRows(null); setErr(false); setSel([]);
    loadArchived().then(r=>{ if(stop) return; if(!Array.isArray(r)){ setErr(true); setRows([]); } else setRows(r); })
      .catch(()=>{ if(!stop){ setErr(true); setRows([]); } });
    return ()=>{ stop=true; };
  },[reloadTick]);

  const s=search.trim().toLowerCase();
  const filtered=(rows||[]).filter(l=>!s || [l.channelName,l.niche,l.platform,l.url,l.channelId,l.handle,l.assignedTo,...(l.emails||[])].some(v=>String(v==null?'':v).toLowerCase().includes(s)));
  const allSel=filtered.length>0 && filtered.every(l=>sel.includes(l.id));
  function toggleAll(){ setSel(allSel?[]:filtered.map(l=>l.id)); }
  function toggleOne(id){ setSel(x=>x.includes(id)?x.filter(i=>i!==id):[...x,id]); }
  function restore(ids){
    const set=new Set(ids); const objs=(rows||[]).filter(l=>set.has(l.id));
    if(!objs.length) return;
    onRestore(objs);
    setRows(rs=>(rs||[]).filter(l=>!set.has(l.id)));
    setSel(x=>x.filter(i=>!set.has(i)));
  }

  return (
    <div style={{display:'flex',flexDirection:'column',flex:1,overflow:'hidden'}}>
      <div className="toolbar no-print">
        <div className="search-field">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
          <input placeholder="Search archived channels, niches, reps..." value={search} onChange={e=>setSearch(e.target.value)}/>
        </div>
        <span className="count-label no-print">{rows==null?'Loading…':`${filtered.length} archived`}{sel.length>0&&` · ${sel.length} selected`}</span>
        <button className="btn btn-outline btn-sm no-print" style={{marginLeft:'auto'}} onClick={()=>setReloadTick(t=>t+1)} title="Reload the archive">↻ Refresh</button>
      </div>

      {sel.length>0&&(
        <div className="bulk-panel no-print">
          <span style={{fontWeight:700,color:'var(--accent)',fontSize:13,whiteSpace:'nowrap'}}>✓ {sel.length} selected</span>
          <div className="toolbar-sep"/>
          <button className="btn btn-primary btn-sm" onClick={()=>restore(sel)} title="Restore the selected leads to the active dashboard">♻ Restore {sel.length}</button>
          <button className="btn btn-ghost btn-sm" onClick={()=>setSel([])}>✕ Clear</button>
        </div>
      )}

      <div className="table-container">
        {rows==null
          ? <div className="empty"><div className="empty-icon">⏳</div><h3>Loading archive…</h3></div>
          : filtered.length===0
            ? <div className="empty"><div className="empty-icon">🗄</div><h3>{err?'Could not load the archive':(s?'No archived leads match your search':'Nothing archived yet')}</h3><p>{err?'Please try Refresh.':(s?'Try a different search.':'Archived leads move here and stay out of the active dashboard until restored.')}</p></div>
            : (
            <table>
              <thead>
                <tr>
                  <th style={{width:40}}><input type="checkbox" checked={allSel} onChange={toggleAll}/></th>
                  <th>Channel</th>
                  <th>Platform</th>
                  <th>Followers</th>
                  <th>Tags</th>
                  <th>Assigned To</th>
                  <th style={{width:90}} className="no-print">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(lead=>(
                  <tr key={lead.id} className={sel.includes(lead.id)?'row-selected':''}>
                    <td><input type="checkbox" checked={sel.includes(lead.id)} onChange={()=>toggleOne(lead.id)}/></td>
                    <td>
                      <div className="channel-name">{lead.channelName}</div>
                      {lead.niche && <div className="channel-sub">{lead.niche}</div>}
                    </td>
                    <td><span className="platform-badge">{PLATFORM_ICON[lead.platform]} {lead.platform}</span></td>
                    <td><span className="followers-val">{lead.followers}</span></td>
                    <td>{(lead.tags||[]).length? (lead.tags||[]).map(t=><span key={t} className="tag" style={{marginRight:4}}>{t}</span>) : <span style={{color:'var(--text-light)',fontSize:11}}>—</span>}</td>
                    <td>{lead.assignedTo? <span style={{fontWeight:600}}>{lead.assignedTo}</span> : <span style={{color:'var(--text-light)',fontSize:11}}>Unassigned</span>}</td>
                    <td className="no-print"><button className="btn btn-outline btn-sm" onClick={()=>restore([lead.id])} title="Restore this lead to the active dashboard">♻ Restore</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
    </div>
  );
}

// ─── VERSION HISTORY / RESTORE POINTS (admin) ─────────────
// Google-Sheets-style version history for the lead database. A snapshot is taken
// automatically every 2 hours, and anyone can take one by hand before a risky
// bulk action. Point 1 is a full snapshot; every point after it stores only the
// leads that changed, so a day of history costs a few hundred KB, not 10MB.
//
// Restoring is safe by construction: it takes a snapshot of NOW first (so the
// restore itself can be undone), and leads created after the chosen point are
// archived rather than deleted.
function RestorePointsView({addToast,currentUser}) {
  const [points,setPoints]=useState(null);   // null = loading
  const [tick,setTick]=useState(0);
  const [sel,setSel]=useState(null);
  const [preview,setPreview]=useState(null); // null = loading, false = failed
  const [busy,setBusy]=useState('');
  const [confirmText,setConfirmText]=useState('');

  useEffect(()=>{
    if(!SB){ setPoints([]); return; }
    let stop=false; setPoints(null);
    SB.from('restore_points').select('*').order('created_at',{ascending:false}).limit(120)
      .then(({data,error})=>{ if(!stop) setPoints(error?[]:(data||[])); }, ()=>{ if(!stop) setPoints([]); });
    return ()=>{ stop=true; };
  },[tick]);

  useEffect(()=>{
    if(!SB||!sel){ setPreview(null); return; }
    let stop=false; setPreview(null); setConfirmText('');
    SB.rpc('preview_restore_point',{p_id:sel.id}).then(({data,error})=>{
      if(stop) return;
      setPreview(error?false:((data&&data[0])||false));
    }, ()=>{ if(!stop) setPreview(false); });
    return ()=>{ stop=true; };
  },[sel&&sel.id]);

  function takePoint(){
    if(!SB) return;
    const label=window.prompt('Name this restore point — something you’ll recognise later, e.g. "Before bulk re-tagging MSN".','Manual restore point');
    if(label===null) return;
    setBusy('create');
    SB.rpc('create_restore_point',{p_label:label,p_by:(currentUser&&currentUser.name)||'admin',p_kind:'manual'})
      .then(({error})=>{
        setBusy('');
        if(error){ if(addToast) addToast('Could not create restore point: '+error.message,'error'); reportError('createRestorePoint',error); return; }
        if(addToast) addToast('Restore point saved','success');
        setTick(t=>t+1);
      },(e)=>{ setBusy(''); if(addToast) addToast('Could not create restore point','error'); reportError('createRestorePoint',e); });
  }

  function doRestore(){
    if(!SB||!sel) return;
    setBusy('restore');
    SB.rpc('restore_to_point',{p_id:sel.id,p_by:(currentUser&&currentUser.name)||'admin'})
      .then(({data,error})=>{
        setBusy('');
        if(error){ if(addToast) addToast('Restore failed: '+error.message,'error'); reportError('restoreToPoint',error); return; }
        const r=(data&&data[0])||{};
        if(addToast) addToast(`Restored — ${r.reverted||0} reverted, ${r.returned||0} brought back, ${r.archived_new||0} archived. Reloading…`,'success');
        setTimeout(()=>window.location.reload(),1800);
      },(e)=>{ setBusy(''); if(addToast) addToast('Restore failed','error'); reportError('restoreToPoint',e); });
  }

  const KIND={
    auto:     {label:'Automatic', color:'var(--text-dim)'},
    manual:   {label:'Saved by hand', color:'var(--primary)'},
    'pre-restore':{label:'Before a restore', color:'#DE350B'},
  };
  const fmtTime=t=>{ try{ return new Date(t).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}); }catch(e){ return ''; } };
  const dayLabel=t=>{
    try{
      const d=new Date(t), today=new Date(), y=new Date(Date.now()-864e5);
      if(ymdLocal(d)===ymdLocal(today)) return 'Today';
      if(ymdLocal(d)===ymdLocal(y)) return 'Yesterday';
      return d.toLocaleDateString([],{weekday:'long',month:'short',day:'numeric'});
    }catch(e){ return ''; }
  };

  // Group by calendar day, the way Sheets does.
  const groups=[];
  (points||[]).forEach(p=>{
    const d=dayLabel(p.created_at);
    if(!groups.length||groups[groups.length-1].day!==d) groups.push({day:d,items:[]});
    groups[groups.length-1].items.push(p);
  });

  const nothingToDo=preview&&!preview.will_revert&&!preview.will_return&&!preview.will_remove;
  const needsTyped=preview&&((preview.will_revert||0)+(preview.will_return||0)+(preview.will_remove||0))>200;

  return (
    <div style={{display:'flex',flexDirection:'column',flex:1,overflow:'hidden'}}>
      <div className="toolbar no-print">
        <span className="count-label">{points==null?'Loading…':`${points.length} restore point${points.length!==1?'s':''}`}</span>
        <div style={{marginLeft:'auto',display:'flex',gap:8}}>
          <button className="btn btn-outline btn-sm" onClick={()=>setTick(t=>t+1)}>&#8635; Refresh</button>
          <button className="btn btn-primary btn-sm" disabled={busy==='create'} onClick={takePoint}>
            {busy==='create'?'Saving…':'📌 Save a restore point now'}
          </button>
        </div>
      </div>

      <div style={{display:'flex',flex:1,overflow:'hidden'}}>
        {/* Left: the timeline */}
        <div style={{width:340,flexShrink:0,borderRight:'1px solid var(--border)',overflowY:'auto',background:'var(--card)'}}>
          {points==null && <div style={{padding:'28px 16px',textAlign:'center',color:'var(--text-dim)',fontSize:13}}>Loading…</div>}
          {points&&points.length===0 && (
            <div style={{padding:'28px 16px',textAlign:'center',color:'var(--text-dim)',fontSize:13}}>
              No restore points yet. One is taken automatically every 2 hours.
            </div>
          )}
          {groups.map(g=>(
            <div key={g.day}>
              <div style={{padding:'10px 14px 6px',fontSize:11,fontWeight:700,letterSpacing:'.04em',textTransform:'uppercase',color:'var(--text-light)',position:'sticky',top:0,background:'var(--card)',zIndex:1}}>{g.day}</div>
              {g.items.map(p=>{
                const k=KIND[p.kind]||KIND.auto;
                const on=sel&&sel.id===p.id;
                return (
                  <div key={p.id} onClick={()=>setSel(p)}
                    style={{padding:'9px 14px',cursor:'pointer',borderLeft:'3px solid '+(on?'var(--primary)':'transparent'),
                            background:on?'var(--bg)':'transparent'}}>
                    <div style={{display:'flex',alignItems:'baseline',gap:8}}>
                      <span style={{fontSize:13,fontWeight:on?700:600,color:'var(--text)'}}>{fmtTime(p.created_at)}</span>
                      <span style={{fontSize:10.5,color:k.color,fontWeight:600}}>{k.label}</span>
                      <span style={{marginLeft:'auto',fontSize:10.5,color:'var(--text-light)',fontVariantNumeric:'tabular-nums'}}>{(p.lead_count||0).toLocaleString()}</span>
                    </div>
                    <div style={{fontSize:11.5,color:'var(--text-dim)',marginTop:2,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>
                      {p.label}{p.created_by?' · '+p.created_by:''}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        {/* Right: what restoring this point would do */}
        <div style={{flex:1,overflowY:'auto',padding:'22px 26px'}}>
          {!sel && (
            <div style={{maxWidth:560,color:'var(--text-dim)',fontSize:13,lineHeight:1.7}}>
              <div style={{fontSize:16,fontWeight:700,color:'var(--text)',marginBottom:10}}>Version history</div>
              <p>Every lead in the database is snapshotted automatically every 2 hours. Pick a point on the left to see exactly what restoring it would change before anything happens.</p>
              <p style={{marginTop:12}}>Restoring is reversible: the dashboard saves a snapshot of the current state first, and any lead added after the chosen point is archived rather than deleted.</p>
              <p style={{marginTop:12}}>Take a point by hand before anything risky &mdash; a bulk re-tag, a big import, a mass assignment.</p>
            </div>
          )}
          {sel && (
            <div style={{maxWidth:640}}>
              <div style={{fontSize:17,fontWeight:700,color:'var(--text)'}}>{sel.label}</div>
              <div style={{fontSize:12,color:'var(--text-dim)',marginTop:4}}>
                {(()=>{ try{ return new Date(sel.created_at).toLocaleString([],{dateStyle:'full',timeStyle:'short'}); }catch(e){ return sel.created_at; } })()}
                {sel.created_by?' · saved by '+sel.created_by:''} · {(sel.lead_count||0).toLocaleString()} leads
              </div>

              {preview===null && <div style={{marginTop:22,fontSize:13,color:'var(--text-dim)'}}>Comparing with the database…</div>}
              {preview===false && <div style={{marginTop:22,fontSize:13,color:'var(--danger)'}}>Couldn’t compare this point with the current database.</div>}
              {preview && (
                <>
                  <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(130px,1fr))',gap:10,marginTop:20}}>
                    {[
                      {n:preview.will_revert, l:'reverted',  d:'edited since this point',      c:'#DE9B0B'},
                      {n:preview.will_return, l:'brought back', d:'deleted since this point',  c:'var(--primary)'},
                      {n:preview.will_remove, l:'archived',  d:'added after this point',       c:'#DE350B'},
                      {n:preview.unchanged,   l:'untouched', d:'identical already',            c:'var(--text-light)'},
                    ].map(s=>(
                      <div key={s.l} style={{border:'1px solid var(--border)',borderRadius:8,padding:'12px 14px',background:'var(--card)'}}>
                        <div style={{fontSize:22,fontWeight:800,color:s.c,fontVariantNumeric:'tabular-nums',lineHeight:1.1}}>{(s.n||0).toLocaleString()}</div>
                        <div style={{fontSize:12,fontWeight:700,color:'var(--text)',marginTop:3}}>{s.l}</div>
                        <div style={{fontSize:10.5,color:'var(--text-light)',marginTop:1}}>{s.d}</div>
                      </div>
                    ))}
                  </div>

                  {nothingToDo ? (
                    <div style={{marginTop:22,fontSize:13,color:'var(--text-dim)'}}>
                      The database already matches this point exactly &mdash; there is nothing to restore.
                    </div>
                  ) : (
                    <div style={{marginTop:22,border:'1px solid var(--border)',borderRadius:8,padding:'16px 18px',background:'var(--card)'}}>
                      <div style={{fontSize:13,fontWeight:700,color:'var(--text)'}}>Restore the database to this point</div>
                      <div style={{fontSize:12,color:'var(--text-dim)',marginTop:6,lineHeight:1.6}}>
                        A snapshot of the current state is saved first, so this can be undone. Leads added after this point are archived, never deleted. Everyone’s browser will pick up the change on the next sync.
                      </div>
                      {needsTyped && (
                        <div style={{marginTop:12}}>
                          <div style={{fontSize:11.5,color:'var(--text-dim)',marginBottom:5}}>This affects more than 200 leads. Type <b>RESTORE</b> to confirm.</div>
                          <input type="text" style={{width:180}} value={confirmText} onChange={e=>setConfirmText(e.target.value)} placeholder="RESTORE"/>
                        </div>
                      )}
                      <button className="btn btn-sm" style={{marginTop:14,background:'#DE350B',color:'#fff',borderColor:'#DE350B'}}
                        disabled={busy==='restore'||(needsTyped&&confirmText.trim().toUpperCase()!=='RESTORE')}
                        onClick={doRestore}>
                        {busy==='restore'?'Restoring…':'↺ Restore to this point'}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── ERROR LOG (admin) ────────────────────────────────────
// Shows client errors captured by reportError() so admins can pinpoint what's
// failing live — the function/context, the message, who hit it, and where.
// ─── AI SCRAPER (BETA) ────────────────────────────────────
// Admin-only pilot. Reads AI lead-qualification SUGGESTIONS from
// public.ai_qualifications (written by the `qualify-leads` edge function, which
// runs unassigned leads through Claude against the pool rules). Nothing here
// edits real leads — admins eyeball the AI's calls and mark Agree/Disagree so we
// can judge whether the agent is trustworthy before wiring it into the pipeline.
function AiScraperView({addToast}){
  const [rows,setRows]=useState(null);   // null = loading
  const [tick,setTick]=useState(0);
  const [running,setRunning]=useState(false);
  const [guidelines,setGuidelines]=useState('');   // admin custom guidelines (ai_settings)
  const [gLoaded,setGLoaded]=useState('');          // last-saved value, for dirty check
  const [savingG,setSavingG]=useState(false);
  const [showG,setShowG]=useState(false);
  const [vision,setVision]=useState(true);   // let the AI look at video thumbnails
  const [searchQ,setSearchQ]=useState('');
  const [searching,setSearching]=useState(false);
  useEffect(()=>{
    if(!SB){ setRows([]); return; }
    let stop=false; setRows(null);
    SB.from('ai_qualifications').select('*').order('created_at',{ascending:false}).limit(200)
      .then(({data,error})=>{ if(!stop) setRows(error?[]:(data||[])); }, ()=>{ if(!stop) setRows([]); });
    SB.from('ai_settings').select('custom_guidelines').eq('id',1).maybeSingle()
      .then(({data})=>{ if(!stop){ const g=(data&&data.custom_guidelines)||''; setGuidelines(g); setGLoaded(g); } }, ()=>{});
    return ()=>{ stop=true; };
  },[tick]);

  function saveGuidelines(){
    if(!SB) return;
    setSavingG(true);
    SB.from('ai_settings').upsert({id:1,custom_guidelines:guidelines,updated_at:new Date().toISOString()},{onConflict:'id'})
      .then(({error})=>{ setSavingG(false); if(error){ addToast&&addToast('Save failed','error'); } else { setGLoaded(guidelines); addToast&&addToast('Custom guidelines saved — the AI applies them on the next run','success'); } }, ()=>{ setSavingG(false); addToast&&addToast('Save failed','error'); });
  }
  function saveNote(id,current){
    if(!SB) return;
    const note=window.prompt('Comment on this lead — the AI learns from your notes and applies them as guidelines on future runs:', current||'');
    if(note===null) return; // cancelled
    const val=note.trim();
    SB.from('ai_qualifications').update({reviewer_note:val||null}).eq('id',id)
      .then(({error})=>{ if(error){ addToast&&addToast('Save failed','error'); return; } setRows(rs=>(rs||[]).map(r=>r.id===id?{...r,reviewer_note:val||null}:r)); addToast&&addToast(val?'Comment saved':'Comment cleared','success'); }, ()=>{ addToast&&addToast('Save failed','error'); });
  }

  function runBatch(){
    const cfg=(typeof DEFAULT_CONFIG!=='undefined')?DEFAULT_CONFIG:{};
    if(!cfg.supabaseUrl||!cfg.supabaseKey){ addToast&&addToast('Supabase not configured','error'); return; }
    setRunning(true);
    fetch(cfg.supabaseUrl+'/functions/v1/qualify-leads',{method:'POST',headers:{apikey:cfg.supabaseKey,Authorization:'Bearer '+cfg.supabaseKey,'Content-Type':'application/json'},body:JSON.stringify({limit:5,vision})})
      .then(r=>r.json()).then(j=>{
        setRunning(false);
        if(j&&j.ok){ addToast&&addToast(`AI qualified ${j.qualified} lead${j.qualified!==1?'s':''}`+(j.errors?` · ${j.errors} error${j.errors!==1?'s':''}`:''), j.qualified?'success':'info'); setTick(t=>t+1); }
        else { addToast&&addToast((j&&j.error)||'AI run failed','error'); }
      }).catch(e=>{ setRunning(false); addToast&&addToast('AI run failed: '+e.message,'error'); });
  }
  function clearAll(){
    if(!SB || !window.confirm('Clear ALL AI results from this tab? This only removes the AI suggestions — your leads are untouched.')) return;
    SB.from('ai_qualifications').delete().neq('lead_id','__never__')
      .then(({error})=>{ if(error){ addToast&&addToast('Clear failed','error'); return; } setRows([]); addToast&&addToast('AI results cleared','success'); }, ()=>{ addToast&&addToast('Clear failed','error'); });
  }
  function runSearch(){
    const cfg=(typeof DEFAULT_CONFIG!=='undefined')?DEFAULT_CONFIG:{};
    const q=searchQ.trim();
    if(!q){ addToast&&addToast('Type what to search for','error'); return; }
    if(!cfg.supabaseUrl||!cfg.supabaseKey){ addToast&&addToast('Supabase not configured','error'); return; }
    setSearching(true);
    fetch(cfg.supabaseUrl+'/functions/v1/qualify-leads',{method:'POST',headers:{apikey:cfg.supabaseKey,Authorization:'Bearer '+cfg.supabaseKey,'Content-Type':'application/json'},body:JSON.stringify({searchPrompt:q,searchLimit:8,vision})})
      .then(r=>r.json()).then(j=>{
        setSearching(false);
        if(j&&j.ok){
          if(j.qualified){ addToast&&addToast(`Found & qualified ${j.qualified} NEW channel${j.qualified!==1?'s':''}`+(j.dedup_removed?` · skipped ${j.dedup_removed} already in your database`:'')+(j.errors?` · ${j.errors} error${j.errors!==1?'s':''}`:''),'success'); }
          else { addToast&&addToast(j.note||'No new channels found','info'); }
          setTick(t=>t+1);
        }
        else { addToast&&addToast((j&&j.error)||'Search failed','error'); }
      }).catch(e=>{ setSearching(false); addToast&&addToast('Search failed: '+e.message,'error'); });
  }

  function review(id,verdict){
    if(!SB) return;
    SB.from('ai_qualifications').update({reviewed:true,review_verdict:verdict,reviewed_at:new Date().toISOString()}).eq('id',id)
      .then(()=>{ setRows(rs=>(rs||[]).map(r=>r.id===id?{...r,reviewed:true,review_verdict:verdict}:r)); }, ()=>{ addToast&&addToast('Save failed','error'); });
  }

  const pick=(s,keys)=>{ for(const k of keys){ if(s&&s[k]!=null&&s[k]!=='') return s[k]; } return null; };
  const vColor=v=> v==='qualified'?{bg:'#E3F5E9',fg:'#1E7B45'}: v==='not_qualified'?{bg:'#FCE8E6',fg:'#C0453A'}:{bg:'#FEF4E5',fg:'#B26A00'};
  const reviewed=(rows||[]).filter(r=>r.reviewed);
  const agreed=reviewed.filter(r=>r.review_verdict==='agree').length;
  const agreePct=reviewed.length?Math.round(agreed/reviewed.length*100):null;

  return (
    <div style={{display:'flex',flexDirection:'column',flex:1,overflow:'hidden'}}>
      <div style={{padding:'14px 20px',borderBottom:'1px solid var(--card-border)',background:'var(--card)'}}>
        <div style={{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}}>
          <span style={{fontSize:16,fontWeight:700}}>🤖 AI Scraper</span>
          <span style={{fontSize:10,fontWeight:800,letterSpacing:.5,color:'#B26A00',background:'#FEF4E5',padding:'3px 8px',borderRadius:20}}>BETA</span>
          <span style={{fontSize:12.5,color:'var(--text-dim)'}}>Claude qualifies unassigned leads against your Knowledge Base rules. Suggestions only — nothing is tagged, moved, or archived automatically.</span>
          <button onClick={()=>setShowG(s=>!s)} className="btn btn-outline btn-sm" style={{marginLeft:'auto',fontSize:12}}>{showG?'▾':'▸'} 🧭 Custom Guidelines{guidelines.trim()&&!showG?' •':''}</button>
        </div>
        <div style={{display:'flex',gap:8,marginTop:12}}>
          <input value={searchQ} onChange={e=>setSearchQ(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')runSearch();}}
            placeholder="🔎 Describe channels to find on YouTube — e.g. “active satisfying cleaning compilation channels”"
            style={{flex:1,fontFamily:'inherit',fontSize:13.5,padding:'10px 14px',borderRadius:10,border:'1px solid var(--card-border)',background:'var(--bg)',color:'var(--text)'}}/>
          <button className="btn btn-sm" disabled={searching||!searchQ.trim()} style={{background:'var(--accent)',color:'#fff',borderColor:'var(--accent)',whiteSpace:'nowrap'}} onClick={runSearch}>{searching?'⏳ Searching YouTube…':'Search & qualify'}</button>
        </div>
        {showG && <div style={{marginTop:12}}>
          <div style={{fontSize:12,color:'var(--text-dim)',marginBottom:6}}>House rules the AI applies <b>on top of</b> your Knowledge Base, every run. Example: <i>“Reject channels averaging under 5 minutes. Pakistan is OK for MSN. Prefer 20k+ views/video.”</i> Your per-lead comments below are also fed to the AI as it learns.</div>
          <textarea value={guidelines} onChange={e=>setGuidelines(e.target.value)} placeholder="Type standing guidelines for the AI here…" rows={4}
            style={{width:'100%',boxSizing:'border-box',fontFamily:'inherit',fontSize:13,padding:'10px 12px',borderRadius:10,border:'1px solid var(--card-border)',background:'var(--bg)',color:'var(--text)',resize:'vertical'}}/>
          <div style={{display:'flex',gap:8,alignItems:'center',marginTop:8}}>
            <button className="btn btn-sm" disabled={savingG||guidelines===gLoaded} style={{background:'var(--accent)',color:'#fff',borderColor:'var(--accent)'}} onClick={saveGuidelines}>{savingG?'Saving…':'💾 Save guidelines'}</button>
            {guidelines!==gLoaded && <span style={{fontSize:11,color:'#B26A00'}}>Unsaved changes</span>}
          </div>
        </div>}
      </div>
      <div className="toolbar no-print">
        <span className="count-label">{rows==null?'Loading…':`${rows.length} qualified`}{agreePct!=null?` · ${agreePct}% agreement (${agreed}/${reviewed.length})`:''}</span>
        <div style={{marginLeft:'auto',display:'flex',gap:8,alignItems:'center'}}>
          <label title="Let the AI look at each channel's recent video thumbnails to verify content type & quality (slightly slower/costlier)" style={{display:'flex',alignItems:'center',gap:6,fontSize:12.5,color:'var(--text-dim)',cursor:'pointer',userSelect:'none'}}>
            <input type="checkbox" checked={vision} onChange={e=>setVision(e.target.checked)} style={{cursor:'pointer'}}/>👁 Look at videos
          </label>
          <button className="btn btn-outline btn-sm" onClick={()=>setTick(t=>t+1)}>↻ Refresh</button>
          <button className="btn btn-outline btn-sm" disabled={!(rows&&rows.length)} onClick={clearAll} style={{color:'#C0453A',borderColor:'#e6bcb7'}}>🗑 Clear</button>
          <button className="btn btn-sm" disabled={running} style={{background:'var(--accent)',color:'#fff',borderColor:'var(--accent)'}} onClick={runBatch}>{running?'⏳ Running…':'▶ Run AI on 5 leads'}</button>
        </div>
      </div>
      <div className="table-container">
        {rows==null
          ? <div className="empty"><div className="empty-icon">⏳</div><h3>Loading…</h3></div>
          : rows.length===0
            ? <div className="empty"><div className="empty-icon">🤖</div><h3>No AI results yet</h3><p>Click “Run AI on 5 leads” and Claude will qualify a small batch of unassigned leads. Its verdicts show up here for you to grade — agree or disagree — so we can see how well it does before trusting it.</p></div>
            : (
            <table>
              <thead><tr>
                <th>Channel</th>
                <th style={{width:90}}>Followers</th>
                <th style={{width:80}}>Country</th>
                <th style={{width:55}}>Email</th>
                <th style={{width:110}}>AI Verdict</th>
                <th style={{width:90}}>Pool</th>
                <th style={{width:60}}>Conf.</th>
                <th>Reason</th>
                <th style={{width:150}}>Your call</th>
              </tr></thead>
              <tbody>
                {rows.map(r=>{ const s=r.lead_snapshot||{}; const c=vColor(r.verdict); const name=pick(s,['name','channelName','channelTitle','title'])||r.lead_id; const url=pick(s,['url','channelUrl','link']); const email=pick(s,['email']); return (
                  <tr key={r.id}>
                    <td style={{fontSize:12.5,fontWeight:600,maxWidth:220}}>{String(r.lead_id).startsWith('search_')&&<span title="Found via prompt search" style={{fontSize:10,marginRight:5,color:'var(--accent)'}}>🔎</span>}{url?<a href={url} target="_blank" rel="noreferrer" style={{color:'inherit'}}>{name}</a>:name}</td>
                    <td style={{fontSize:12}}>{pick(s,['followers','subscribers','subs'])||'—'}</td>
                    <td style={{fontSize:12}}>{pick(s,['country'])||'—'}</td>
                    <td style={{textAlign:'center'}}>{email?<span title={email} style={{color:'#1E7B45',fontWeight:700}}>✓</span>:<span style={{color:'var(--text-light)'}}>—</span>}</td>
                    <td><span style={{fontSize:11,fontWeight:700,background:c.bg,color:c.fg,padding:'3px 8px',borderRadius:20,whiteSpace:'nowrap'}}>{r.verdict}</span></td>
                    <td style={{fontSize:12}}>{r.suggested_pool&&r.suggested_pool!=='none'?r.suggested_pool:<span style={{color:'var(--text-light)'}}>—</span>}</td>
                    <td style={{fontSize:12,fontWeight:600}}>{r.confidence!=null?r.confidence+'%':'—'}</td>
                    <td style={{fontSize:12,color:'var(--text-dim)',maxWidth:300}}>
                      {r.reason}
                      {r.reviewer_note && <div style={{marginTop:6,fontSize:11.5,color:'var(--accent)',background:'var(--accent-light)',borderRadius:8,padding:'5px 8px',lineHeight:1.4}}>📝 <b>Your note:</b> {r.reviewer_note}</div>}
                    </td>
                    <td>
                      {r.reviewed
                        ? <span style={{fontSize:11,fontWeight:700,color:r.review_verdict==='agree'?'#1E7B45':'#C0453A'}}>{r.review_verdict==='agree'?'✓ Agreed':'✗ Disagreed'}<button onClick={()=>review(r.id,r.review_verdict==='agree'?'disagree':'agree')} title="Flip your call" style={{marginLeft:6,fontSize:11,border:'none',background:'none',cursor:'pointer',color:'var(--text-light)'}}>↺</button></span>
                        : <div style={{display:'flex',gap:6}}>
                            <button onClick={()=>review(r.id,'agree')} className="btn btn-sm" style={{background:'#1E7B45',color:'#fff',borderColor:'#1E7B45',padding:'4px 9px',fontSize:11}}>Agree</button>
                            <button onClick={()=>review(r.id,'disagree')} className="btn btn-sm btn-outline" style={{padding:'4px 9px',fontSize:11}}>Disagree</button>
                          </div>}
                      <button onClick={()=>saveNote(r.id,r.reviewer_note)} title="Comment — the AI learns from your notes" className="btn btn-sm btn-outline" style={{marginTop:6,padding:'3px 8px',fontSize:11,display:'block'}}>💬 {r.reviewer_note?'Edit note':'Comment'}</button>
                    </td>
                  </tr>
                ); })}
              </tbody>
            </table>
          )}
      </div>
    </div>
  );
}

function ErrorLogView({addToast}) {
  const [rows,setRows]=useState(null);      // null = loading
  const [tick,setTick]=useState(0);
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    if(!SB){ setRows([]); return; }
    let stop=false; setRows(null);
    SB.from('error_logs').select('*').order('created_at',{ascending:false}).limit(300)
      .then(({data,error})=>{ if(!stop) setRows(error?[]:(data||[])); }, ()=>{ if(!stop) setRows([]); });
    return ()=>{ stop=true; };
  },[tick]);
  function clearAll(){
    if(!SB || !window.confirm('Clear ALL error reports? This cannot be undone.')) return;
    setBusy(true);
    SB.from('error_logs').delete().gte('id',0).then(()=>{ setBusy(false); setTick(t=>t+1); if(addToast) addToast('Error log cleared','success'); }, ()=>{ setBusy(false); });
  }
  const fmt=t=>{ try{ return new Date(t).toLocaleString('en-CA',{hour12:false}).replace(',',''); }catch(e){ return t||''; } };
  return (
    <div style={{display:'flex',flexDirection:'column',flex:1,overflow:'hidden'}}>
      <div className="toolbar no-print">
        <span className="count-label">{rows==null?'Loading…':`${rows.length} report${rows.length!==1?'s':''}`}</span>
        <div style={{marginLeft:'auto',display:'flex',gap:8}}>
          <button className="btn btn-outline btn-sm" onClick={()=>setTick(t=>t+1)}>↻ Refresh</button>
          <button className="btn btn-sm" disabled={busy||!(rows&&rows.length)} style={{background:'#DE350B',color:'#fff',borderColor:'#DE350B'}} onClick={clearAll}>🗑 Clear all</button>
        </div>
      </div>
      <div className="table-container">
        {rows==null
          ? <div className="empty"><div className="empty-icon">⏳</div><h3>Loading…</h3></div>
          : rows.length===0
            ? <div className="empty"><div className="empty-icon">✅</div><h3>No errors reported</h3><p>When something breaks in the dashboard it’ll show up here — the function, the message, who hit it, and the page.</p></div>
            : (
            <table>
              <thead><tr>
                <th style={{width:150}}>When</th>
                <th style={{width:130}}>User</th>
                <th style={{width:150}}>Where</th>
                <th>Error</th>
              </tr></thead>
              <tbody>
                {rows.map(r=>(
                  <tr key={r.id}>
                    <td style={{fontSize:11,color:'var(--text-dim)',whiteSpace:'nowrap'}}>{fmt(r.created_at)}</td>
                    <td style={{fontSize:12}}>{r.user_name||<span style={{color:'var(--text-light)'}}>—</span>}{r.role?<span style={{fontSize:10,color:'var(--text-light)',marginLeft:4}}>{r.role}</span>:null}</td>
                    <td style={{fontSize:11}}><span className="tag" style={{background:'var(--bg)'}}>{r.context||'—'}</span></td>
                    <td style={{fontSize:12}}>
                      <div style={{fontWeight:600,color:'var(--danger)',wordBreak:'break-word'}}>{r.message}</div>
                      {r.url && <div style={{fontSize:10.5,color:'var(--text-light)',marginTop:2,wordBreak:'break-all'}}>{String(r.url).replace(/https?:\/\/[^/]+/,'')||r.url}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
    </div>
  );
}

// ─── FOR RECYCLE ──────────────────────────────────────────
// A shared pool, not a per-rep list. `recycle_due_leads()` runs hourly in the
// database and moves any contacted lead past its window (MSN/MCN 90 days,
// everything else 30) into here, unassigned — so whoever gets to it first picks
// it up. Picking up re-tags the lead Potential and drops it into that rep's
// queue, which is the whole point: a lead that went cold gets another run.
function RecycleView({leads,onEdit,onDelete,onBulkDelete,onArchive,onBulkAssign,onClaim,onAutoDistribute,isAdmin,shareRep=null,breakdownReps=null,config,campColorMap}) {
  const today=ymdLocal(new Date());
  // Pull the Close status for every recycle lead that's in Close and drop the ones
  // already WON (Distributor Partner / Closed Won / Customer …) — a signed partner
  // must never be re-worked. They're also re-tagged Partner so they move to Already
  // Partner for good and don't age back into recycle.
  const [wonIds,setWonIds]=useState(()=>new Set());
  const [staleIds,setStaleIds]=useState(()=>new Set());   // Close shows a recent contact → NOT due
  const closeIdsKey=[...new Set(leads.map(l=>l.closeLeadId).filter(Boolean))].sort().join(',');
  useEffect(()=>{
    if(!closeIdsKey) return;
    const base=(config.supabaseUrl||'').trim(); if(!base) return;
    fetch(base+'/functions/v1/close-last-contact',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({leadIds:closeIdsKey.split(',')})})
      .then(r=>r.json()).then(res=>{ if(!res||!res.ok) return; const wonMap=res.won||{}; const st=res.statuses||{}; const contacts=res.contacts||{};
        const isWon=l=>!!l.closeLeadId && (wonMap[l.closeLeadId]===true || isWonCloseStatus(st[l.closeLeadId]));
        // STRICT rule: if Close's real last contact falls inside the lead's recycle
        // window (30d, or 90d MSN/MCN) the lead is still being worked in Close, so
        // recycling it would double-contact. Returns the YYYY-MM-DD to sync, or null.
        const closeRecent=l=>{ const d=l.closeLeadId?contacts[l.closeLeadId]:''; if(!d) return null; const days=(Date.now()-new Date(d).getTime())/86400000; return days < recycleThresholdDays(l) ? String(d).slice(0,10) : null; };
        const won=new Set(), stale=new Set();
        leads.forEach(l=>{ if(isWon(l)) won.add(l.id); else if(closeRecent(l)) stale.add(l.id); });
        setWonIds(won); setStaleIds(stale);
        if(onEdit){ let n=0; for(const l of leads){ if(n>=200) break;
          if(isWon(l) && !(l.tags||[]).includes('Partner')){
            onEdit({...l, tags:[...(l.tags||[]).filter(t=>t!=='For Recycle'&&t!=='Contacted'), 'Partner']}); n++; continue;
          }
          const cd=isWon(l)?null:closeRecent(l);
          if(cd){ // sync Close's date + pull it out of recycle (back to Contacted)
            onEdit({...l, tags:[...new Set([...(l.tags||[]).filter(t=>t!=='For Recycle'),'Contacted'])], lastContactDate:cd, contactDateManual:false}); n++; continue;
          }
          // Backfill the Close status so the "rejected in Close" badge shows here too.
          const cs=l.closeLeadId?(st[l.closeLeadId]||''):''; if(cs && cs!==(l.closeStatus||'')){ onEdit({...l, closeStatus:cs}); n++; }
        } }
      }).catch(()=>{});
  },[closeIdsKey]);
  const hiddenWon=leads.filter(l=>wonIds.has(l.id)).length;
  const hiddenStale=leads.filter(l=>staleIds.has(l.id)).length;
  // Never show a lead that's won in Close OR was contacted again within its recycle window.
  const shownLeads=leads.filter(l=>!wonIds.has(l.id) && !staleIds.has(l.id));
  const freeAgents=shownLeads.filter(l=>!l.assignedTo).length;
  const releasedToday=shownLeads.filter(l=>l.recycledAt===today).length;
  const msn=shownLeads.filter(l=>{const c=(l.campaigns||[]).join(' ').toUpperCase();return c.includes('MSN')||c.includes('MCN');}).length;
  return (
    <div style={{display:'flex',flexDirection:'column',flex:1,overflow:'hidden'}}>
      <div style={{padding:'14px 24px 0',flexShrink:0}}>
        <div style={{display:'flex',gap:10,alignItems:'stretch',flexWrap:'wrap'}}>
          <div className="stat-card orange" style={{flex:1,minWidth:150}}>
            <div className="stat-label">Waiting to be picked up</div>
            <div className="stat-value">{freeAgents}</div>
          </div>
          <div className="stat-card" style={{flex:1,minWidth:150}}>
            <div className="stat-label">Released today</div>
            <div className="stat-value">{releasedToday}</div>
          </div>
          <div className="stat-card" style={{flex:1,minWidth:150}}>
            <div className="stat-label">MSN / MCN (90-day)</div>
            <div className="stat-value">{msn}</div>
          </div>
          <div className="stat-card green" style={{flex:1,minWidth:150}}>
            <div className="stat-label">Other campaigns (30-day)</div>
            <div className="stat-value">{shownLeads.length-msn}</div>
          </div>
        </div>
        <div style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap',margin:'11px 2px 0'}}>
          <div style={{fontSize:12,color:'var(--text-dim)',lineHeight:1.6,flex:1,minWidth:260}}>
            {isAdmin
              ? <>These leads finished their recycle period and were released back to the team &mdash; nobody owns them. Select the ones you want and hit <b>♻ Pick up &amp; re-qualify</b>, or auto-split the whole pool.</>
              : <>Your share of the recycle pool &mdash; aged leads split evenly across the team, and never the ones you last worked. Select the ones you want and hit <b>♻ Pick up &amp; re-qualify</b> to add them to your queue.</>}
          </div>
          {onAutoDistribute && shownLeads.length>0 && (
            <button className="btn btn-sm" style={{background:'#3F7D74',color:'#fff',borderColor:'#3F7D74',whiteSpace:'nowrap'}}
              onClick={onAutoDistribute}
              title="Split every recycle lead evenly across the sales team — each lead goes to a rep OTHER than the one who last worked it, and is re-tagged Potential">⚡ Auto-distribute {shownLeads.length} evenly</button>
          )}
        </div>
        {/* Admin monitoring: how the recycle pool currently divides per rep (each lead
            assigned to a rep OTHER than its last handler). */}
        {isAdmin && shareRep && shownLeads.length>0 && (()=>{
          const m={}; (breakdownReps||[]).forEach(r=>m[r]=0);
          shownLeads.forEach(l=>{ const r=shareRep(l); if(r) m[r]=(m[r]||0)+1; });
          const rows=Object.entries(m).map(([name,count])=>({name,count})).sort((a,b)=>b.count-a.count);
          return (
            <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',margin:'11px 2px 0'}}>
              <span style={{fontSize:10.5,fontWeight:800,letterSpacing:'.06em',color:'var(--text-dim)',textTransform:'uppercase'}}>Divided per rep</span>
              {rows.map(r=>(
                <span key={r.name} title={`${r.name}: ${r.count} recycle lead${r.count!==1?'s':''} in their share`}
                  style={{display:'inline-flex',alignItems:'center',gap:7,padding:'4px 11px 4px 5px',borderRadius:999,border:'1px solid var(--border)',background:'var(--card)',fontSize:12,fontWeight:600}}>
                  <RepAvatar rep={r.name} config={config} size={18} bgOverride="var(--card)"/>
                  {r.name}<span style={{fontWeight:800,fontVariantNumeric:'tabular-nums',color:'var(--text-dim)'}}>{r.count}</span>
                </span>
              ))}
            </div>
          );
        })()}
        {(hiddenWon>0||hiddenStale>0) && (
          <div style={{margin:'10px 2px 0',padding:'8px 12px',borderRadius:9,background:'#E3FCEF',color:'#006644',fontSize:12,fontWeight:600}}>
            ✓ {hiddenWon+hiddenStale} lead{(hiddenWon+hiddenStale)!==1?'s':''} kept out of recycling (checked against Close){hiddenWon>0?` · ${hiddenWon} already Won/Partner`:''}{hiddenStale>0?` · ${hiddenStale} contacted again recently — synced & un-recycled to avoid double-contact`:''}.
          </div>
        )}
      </div>
      <LeadsTable leads={shownLeads} onEdit={onEdit} onDelete={onDelete} onBulkDelete={onBulkDelete}
        onArchive={onArchive} onBulkAssign={onBulkAssign} onClaim={onClaim}
        claimLabel="♻ Pick up & re-qualify"
        claimTitle="Assign these to you and tag them Potential — they move straight into your queue"
        showAssigned showCampaign showOrigin hideRepFilter={!isAdmin}
        config={config} feats={config.features||{}} campColorMap={campColorMap}
        filename="recycle_leads" printTitle="For Recycle Leads"/>
    </div>
  );
}

// ─── HISTORY VIEW ─────────────────────────────────────────
// Google-Sheets-style activity timeline for the whole dashboard. Consecutive
// actions by the same person collapse into one session (Sheets does the same),
// so a rep adding 40 leads reads as one entry you can expand — not 120 lines of
// noise. Restore points are woven into the same timeline, so when you spot a bad
// change you can see straight away which snapshot sits just before it.
const HIST_SESSION_GAP_MS = 15*60*1000;   // a quiet gap this long starts a new session

// Stable per-person dot colour. Falls back to a hash so a new teammate still
// gets a consistent colour before anyone sets one on their profile.
const HIST_DOT_FALLBACK=['#0B8A6B','#5b5bd6','#C2703D','#B0398F','#2F7AC4','#8A6D0B','#6B5BC4','#C24545'];
function histDotColor(name){
  const p=getProfile(name)||{};
  if(p.color) return p.color;
  let h=0; for(let i=0;i<String(name||'').length;i++) h=(h*31+String(name).charCodeAt(i))|0;
  return HIST_DOT_FALLBACK[Math.abs(h)%HIST_DOT_FALLBACK.length];
}

// Coarse action type, derived from the icon the logger already stamps plus a few
// text cues. Used only for filtering — nothing depends on getting it exactly right.
function histKind(e){
  const t=String(e&&e.text||'').toLowerCase(), i=String(e&&e.icon||'');
  if(i==='🗑'||/deleted/.test(t)) return 'delete';
  if(i==='➕'||i==='+'||/added|imported|scraped/.test(t)) return 'add';
  if(i==='☁'||/close|smartreach|pushed|sent to/.test(t)) return 'send';
  if(/assigned|reassign/.test(t)) return 'assign';
  if(i==='🗄'||/archiv/.test(t)) return 'archive';
  return 'edit';
}
const HIST_KINDS=[
  {id:'all',    label:'Everything'},
  {id:'edit',   label:'Edits & tags'},
  {id:'add',    label:'Added / imported'},
  {id:'assign', label:'Assignments'},
  {id:'send',   label:'Sent to Close / SmartReach'},
  {id:'archive',label:'Archived'},
  {id:'delete', label:'Deleted'},
];

function HistoryView({history,addToast,feats,onRestore,onOpenRestorePoints,isAdmin}) {
  const [who,setWho]=useState('all');
  const [kind,setKind]=useState('all');
  const [q,setQ]=useState('');
  const [day,setDay]=useState('');
  const [open,setOpen]=useState({});          // sessionKey -> expanded?
  const [points,setPoints]=useState([]);      // restore points, woven into the timeline

  useEffect(()=>{
    if(!SB||!isAdmin) return;
    let stop=false;
    SB.from('restore_points').select('id,label,kind,created_at,lead_count').order('created_at',{ascending:false}).limit(80)
      .then(({data,error})=>{ if(!stop&&!error) setPoints(data||[]); },()=>{});
    return ()=>{ stop=true; };
  },[isAdmin]);

  const people=React.useMemo(()=>{
    const s=new Set(); (history||[]).forEach(e=>{ if(e.actor) s.add(e.actor); });
    return [...s].sort();
  },[history]);

  const filtered=React.useMemo(()=>{
    const needle=q.trim().toLowerCase();
    return (history||[]).filter(e=>{
      if(who!=='all' && e.actor!==who) return false;
      if(kind!=='all' && histKind(e)!==kind) return false;
      if(day && String(e.time||'').slice(0,10)!==day) return false;
      if(needle && !String(e.text||'').toLowerCase().includes(needle)) return false;
      return true;
    });
  },[history,who,kind,q,day]);

  // Group into per-person sessions, then per calendar day. `history` already
  // arrives newest-first, so a session runs backwards from its newest event.
  const days=React.useMemo(()=>{
    const out=[]; let curDay=null, cur=null;
    const dayOf=e=>String(e.time||'').slice(0,10);
    filtered.forEach(e=>{
      const d=dayOf(e), t=e.ts?Date.parse(e.ts):Date.parse(String(e.time||'').replace(' ','T'));
      if(!curDay || curDay.day!==d){ curDay={day:d,sessions:[]}; out.push(curDay); cur=null; }
      const breaks=!cur || cur.actor!==(e.actor||'') || !(isFinite(t)&&isFinite(cur.oldest)) || (cur.oldest-t)>HIST_SESSION_GAP_MS;
      if(breaks){ cur={key:e.id,actor:e.actor||'',newest:t,oldest:t,items:[]}; curDay.sessions.push(cur); }
      cur.items.push(e);
      if(isFinite(t)) cur.oldest=t;
    });
    return out;
  },[filtered]);

  const fmtClock=v=>{ try{ const d=new Date(v); return isNaN(d)?'':d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}); }catch(e){ return ''; } };
  const dayHeading=d=>{
    try{
      const today=ymdLocal(new Date()), y=ymdLocal(new Date(Date.now()-864e5));
      if(d===today) return 'Today';
      if(d===y) return 'Yesterday';
      const dt=new Date(d+'T00:00:00');
      return isNaN(dt)?d:dt.toLocaleDateString([],{weekday:'long',month:'long',day:'numeric'});
    }catch(e){ return d; }
  };
  const undoMeta=e=>{
    const t=e.restoreType||(e.restore&&e.restore.type);
    return {
      revert:  {label:'↩ Undo', tip:'Put the lead(s) back to how they were before this change. Any lead someone has edited since is skipped, not overwritten.'},
      unimport:{label:'↩ Undo import', tip:'Remove the lead(s) this import added.'},
      undelete:{label:'↩ Restore', tip:'Re-add the deleted lead(s).'},
      unarchive:{label:'↩ Unarchive', tip:'Return the archived lead(s) to the active dashboard.'},
    }[t]||{label:'↩ Undo', tip:'Undo this action'};
  };

  function EventRow({e,inset}){
    return (
      <div className="history-item" style={inset?{paddingLeft:34}:null}>
        <div className="history-icon-wrap">{e.icon}</div>
        <div className="history-text">{e.text}{e.actor?<span style={{color:'var(--text-dim)',fontWeight:600}}> · {e.actor}</span>:''}</div>
        <div style={{display:'flex',flexDirection:'column',alignItems:'flex-end',gap:6,flexShrink:0}}>
          <div className="history-time">{e.ts?fmtClock(e.ts):e.time}</div>
          {e.restorable && <button className="btn btn-ghost btn-xs" title={undoMeta(e).tip} onClick={()=>onRestore&&onRestore(e)}>{undoMeta(e).label}</button>}
        </div>
      </div>
    );
  }

  const total=(history||[]).length;
  const anyFilter=who!=='all'||kind!=='all'||q.trim()||day;

  return (
    <div style={{display:'flex',flexDirection:'column',flex:1,overflow:'hidden'}}>
      <div className="toolbar no-print" style={{flexWrap:'wrap',gap:8}}>
        <span className="count-label">
          {filtered.length===total?`${total} action${total!==1?'s':''}`:`${filtered.length} of ${total}`}
        </span>
        <input type="search" style={{width:210}} placeholder="Search actions…" value={q} onChange={e=>setQ(e.target.value)}/>
        <select style={{width:150}} value={who} onChange={e=>setWho(e.target.value)}>
          <option value="all">Everyone</option>
          {people.map(p=><option key={p} value={p}>{p}</option>)}
        </select>
        <select style={{width:200}} value={kind} onChange={e=>setKind(e.target.value)}>
          {HIST_KINDS.map(k=><option key={k.id} value={k.id}>{k.label}</option>)}
        </select>
        <input type="date" style={{width:150}} value={day} onChange={e=>setDay(e.target.value)}/>
        {anyFilter && <button className="btn btn-ghost btn-sm" onClick={()=>{setWho('all');setKind('all');setQ('');setDay('');}}>Clear</button>}
        {isAdmin && onOpenRestorePoints && (
          <button className="btn btn-outline btn-sm" style={{marginLeft:'auto'}} onClick={onOpenRestorePoints}>🕘 Version History</button>
        )}
      </div>

      <div className="history-list" style={{flex:1,overflowY:'auto'}}>
        {total===0 && (
          <div style={{padding:'40px 24px',textAlign:'center',color:'var(--text-dim)'}}>
            <div style={{fontSize:15,fontWeight:600,color:'var(--text)'}}>No activity recorded yet</div>
            <div style={{fontSize:13,marginTop:6}}>Scraping, imports, edits, assignments, sends and deletes across the team will show up here.</div>
          </div>
        )}
        {total>0 && filtered.length===0 && (
          <div style={{padding:'40px 24px',textAlign:'center',color:'var(--text-dim)'}}>
            <div style={{fontSize:15,fontWeight:600,color:'var(--text)'}}>Nothing matches those filters</div>
            <div style={{fontSize:13,marginTop:6}}>Try clearing the search or widening the date.</div>
          </div>
        )}

        {days.map((d,di)=>(
          <div key={d.day||di}>
            <div style={{padding:'14px 18px 6px',fontSize:11,fontWeight:700,letterSpacing:'.05em',textTransform:'uppercase',color:'var(--text-light)'}}>{dayHeading(d.day)}</div>
            {d.sessions.map((s,si)=>{
              // Restore points that fall inside this session's window, so a bad
              // change and the snapshot that predates it sit side by side.
              const marks=points.filter(p=>{
                const t=Date.parse(p.created_at);
                return isFinite(t) && t<=s.newest && t>s.oldest-1;
              });
              const single=s.items.length===1;
              const isOpen=!!open[s.key] || single;
              const newestFirst=di===0&&si===0;
              return (
                <div key={s.key}>
                  {single ? <EventRow e={s.items[0]}/> : (
                    <>
                      <div onClick={()=>setOpen(o=>({...o,[s.key]:!o[s.key]}))}
                        style={{display:'flex',alignItems:'center',gap:10,padding:'10px 18px',cursor:'pointer',
                                background:isOpen?'var(--card)':'transparent',borderRadius:8}}>
                        <span style={{fontSize:11,color:'var(--text-dim)',width:12,flexShrink:0,transform:isOpen?'rotate(90deg)':'none',transition:'transform .12s'}}>▶</span>
                        <span style={{fontSize:13,fontWeight:700,color:'var(--text)',flexShrink:0}}>{fmtClock(s.newest)}</span>
                        <span style={{width:7,height:7,borderRadius:'50%',background:histDotColor(s.actor),flexShrink:0}}/>
                        <span style={{fontSize:12.5,color:'var(--text-dim)'}}>{s.actor||'System'}</span>
                        <span style={{fontSize:11.5,color:'var(--text-light)'}}>· {s.items.length} actions</span>
                        {newestFirst && <span style={{fontSize:10.5,fontWeight:700,color:'var(--primary)',marginLeft:2}}>MOST RECENT</span>}
                        <span style={{marginLeft:'auto',fontSize:11,color:'var(--text-light)'}}>
                          {fmtClock(s.oldest)}–{fmtClock(s.newest)}
                        </span>
                      </div>
                      {isOpen && s.items.map(e=><EventRow key={e.id} e={e} inset/>)}
                    </>
                  )}
                  {marks.map(p=>(
                    <div key={'rp'+p.id} style={{display:'flex',alignItems:'center',gap:9,padding:'7px 18px 7px 34px',fontSize:11.5,color:'var(--text-dim)'}}>
                      <span style={{flex:'0 0 auto'}}>🕘</span>
                      <span style={{fontWeight:600,color:'var(--text)'}}>{fmtClock(p.created_at)}</span>
                      <span>snapshot &mdash; {p.label}</span>
                      <span style={{color:'var(--text-light)'}}>({(p.lead_count||0).toLocaleString()} leads)</span>
                      {onOpenRestorePoints && (
                        <button className="btn btn-ghost btn-xs" style={{marginLeft:4}} onClick={onOpenRestorePoints}
                          title="Open Version History to preview and restore this snapshot">Restore to here</button>
                      )}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── SETTINGS DRAWER ──────────────────────────────────────
function SettingsDrawer({config,onConfig,onClose,addToast}) {
  const [local,setLocal]=useState(()=>JSON.parse(JSON.stringify(config)));
  const [newRep,setNewRep]=useState('');
  const [newTag,setNewTag]=useState('');
  const [newCamp,setNewCamp]=useState({label:'',color:'#1366D6'});
  // Per-rep Close API keys are write-only: we hold typed drafts locally and only
  // know (from the status view) whether each rep already has one set.
  const [closeKeyDrafts,setCloseKeyDrafts]=useState({});
  const [closeKeyStatus,setCloseKeyStatus]=useState({});
  useEffect(()=>{ loadRepCloseKeyStatusFromSupabase().then(setCloseKeyStatus); },[]);
  // Shared YouTube API key pool — live rows from Supabase, managed immediately
  // (not through the Save button, since exhaustion status is live data).
  const [apiPool,setApiPool]=useState([]);
  const [poolDraft,setPoolDraft]=useState({label:'',api_key:''});
  const [poolBusy,setPoolBusy]=useState(false);
  const refreshPool=()=>loadApiPool().then(setApiPool);
  useEffect(()=>{ refreshPool(); },[]);
  async function poolAdd(){
    const k=(poolDraft.api_key||'').trim();
    if(!k){ addToast('Paste a YouTube API key first','error'); return; }
    if(apiPool.some(p=>p.api_key===k)){ addToast('That key is already in the pool','info'); return; }
    setPoolBusy(true);
    // Order a new key by the number in its label ("Profile 4" → 4); if the label
    // has no number, append it after the current keys so it never jumps the queue.
    const label=poolDraft.label||('Key '+(apiPool.length+1));
    const numMatch=label.match(/\d+/);
    const maxOrder=apiPool.reduce((m,p)=>Math.max(m,p.sort_order||0),0);
    const sortOrder=numMatch?parseInt(numMatch[0],10):(maxOrder+1);
    const res=await addApiPoolKey(label,k,sortOrder);
    setPoolBusy(false);
    if(res.ok){ setPoolDraft({label:'',api_key:''}); refreshPool(); addToast('API key added to the pool','success'); }
    else addToast('Could not add key'+(res.error&&res.error.message?': '+res.error.message:''),'error');
  }
  async function poolRemove(id){ const r=await deleteApiPoolKey(id); if(r.ok){ refreshPool(); addToast('Key removed from pool','info'); } else addToast('Could not remove key','error'); }
  async function poolToggle(id,active){ await updateApiPoolKey(id,{active:!active}); refreshPool(); }
  async function poolReset(id){ await updateApiPoolKey(id,{exhausted_until:null,last_status:null,last_error:null}); refreshPool(); addToast('Key marked available','success'); }
  function set(path,val){setLocal(prev=>{const n=JSON.parse(JSON.stringify(prev));const parts=path.split('.');let o=n;for(let i=0;i<parts.length-1;i++)o=o[parts[i]];o[parts[parts.length-1]]=val;return n;});}
  const [newRepRole,setNewRepRole]=useState('employee');
  function addRep(){
    const n=newRep.trim(); if(!n||local.salesReps.includes(n)) return;
    setLocal(l=>{
      const users=Array.isArray(l.users)?l.users:[];
      // Add to salesReps AND create a login user with the chosen role and a
      // default password 'Enfinity26' so the rep can log in immediately.
      // Admins can reset their password via the Reset Teammate's Password tool.
      const hasUser = users.some(u=>u.name===n);
      const nextUsers = hasUser ? users : [...users, { name:n, role:newRepRole, password:'Enfinity26' }];
      return { ...l, salesReps:[...l.salesReps, n], users: nextUsers };
    });
    setNewRep(''); setNewRepRole('employee');
  }
  function remRep(r){
    setLocal(l=>{
      const users=Array.isArray(l.users)?l.users:[];
      return { ...l, salesReps:l.salesReps.filter(x=>x!==r), users: users.filter(u=>u.name!==r) };
    });
  }
  function editRep(i,v){
    setLocal(l=>{
      const oldName=l.salesReps[i]; const a=[...l.salesReps]; a[i]=v;
      const users=Array.isArray(l.users)?l.users:[];
      // Rename the matching user too (if one exists) so login still works.
      const nextUsers = users.map(u=>u.name===oldName?{...u,name:v}:u);
      return { ...l, salesReps:a, users: nextUsers };
    });
  }
  function addTag(){const n=newTag.trim();if(!n||local.statusTags.includes(n))return;setLocal(l=>({...l,statusTags:[...l.statusTags,n]}));setNewTag('');}
  function remTag(t){setLocal(l=>({...l,statusTags:l.statusTags.filter(x=>x!==t)}));}
  function addCamp(){const lab=newCamp.label.trim().toUpperCase();if(!lab)return;setLocal(l=>({...l,campaigns:[...l.campaigns,{id:lab,label:lab,color:newCamp.color}]}));setNewCamp({label:'',color:'#1366D6'});}
  function remCamp(id){setLocal(l=>({...l,campaigns:l.campaigns.filter(c=>c.id!==id)}));}
  function updCampColor(id,col){setLocal(l=>({...l,campaigns:l.campaigns.map(c=>c.id===id?{...c,color:col}:c)}));}
  // Which platforms a campaign counts ('' = all). See campaignCountsLead().
  const CAMP_PLATFORM_OPTS=[{v:'',label:'All platforms',list:null},{v:'social',label:'TikTok + Instagram only',list:['TikTok','Instagram']},{v:'yt',label:'YouTube only',list:['YouTube']}];
  const campPlatformVal=c=>{ const p=(c.platforms||[]).slice().sort().join(','); return p==='Instagram,TikTok'?'social':p==='YouTube'?'yt':''; };
  function updCampPlatforms(id,v){ const o=CAMP_PLATFORM_OPTS.find(x=>x.v===v); setLocal(l=>({...l,campaigns:l.campaigns.map(c=>{ if(c.id!==id) return c; const n={...c}; if(o&&o.list) n.platforms=o.list; else delete n.platforms; return n; })})); }
  // ── Sales-rep quota editor ──────────────────────────────────
  // Quotas drive the Home Performance-KPI board (contacted target per tier per
  // campaign). Seeded off the CURRENT (loaded) campaigns so ids always match.
  const [qPeriod,setQPeriod]=useState('monthly');
  const localQuotas=mergeQuotas(defaultQuotas(local.campaigns||[]), local.quotas);
  const localNewHires=(local.newHires&&local.newHires.length?local.newHires:['Bella','Mica']);
  function editQuota(tier,camp,raw){
    const v=raw===''?0:Math.max(0,Number(raw)||0);
    setLocal(l=>{
      const base=mergeQuotas(defaultQuotas(l.campaigns||[]), l.quotas);
      base[tier]={...base[tier],[qPeriod]:{...(base[tier][qPeriod]||{}),[camp]:v}};
      return {...l, quotas:base, newHires:localNewHires};
    });
  }
  function toggleNewHire(name){
    setLocal(l=>{ const cur=(l.newHires&&l.newHires.length?l.newHires:['Bella','Mica']);
      const next=cur.includes(name)?cur.filter(n=>n!==name):[...cur,name];
      return {...l, newHires:next}; });
  }
  const QUOTA_TIERS=[{key:'main',label:'Main quota'},{key:'newHire',label:`New-hire · ${localNewHires.join(' · ')}`},{key:'jc',label:'JC quota'}];
  function apply(){
    onConfig(local);
    // Make sure every listed account has a real login credential. Adding a rep
    // only writes app_config.users; the actual login check reads app_credentials
    // (bcrypt), so without this a new account's default password never worked.
    // ensure_credential is insert-if-missing — it never overwrites an existing
    // password — so calling it for every user on save both provisions brand-new
    // accounts (default 'Enfinity26') and self-heals any account missing a login.
    try{ if(typeof SB!=='undefined' && SB){ (local.users||[]).forEach(u=>{ if(u&&u.name){ SB.rpc('ensure_credential',{p_name:u.name,p_role:u.role||'employee'}); } }); } }catch(e){}
    // Persist any typed Close keys (write-only; blank = leave the existing one).
    let savedCloseKeys=0;
    Object.keys(closeKeyDrafts).forEach(rep=>{ const v=(closeKeyDrafts[rep]||'').trim(); if(v){ saveRepCloseKey(rep,v); savedCloseKeys++; } });
    addToast(savedCloseKeys?`Settings saved · ${savedCloseKeys} Close key(s) updated`:'Settings saved','success');
    onClose();
  }
  function reset(){setLocal(JSON.parse(JSON.stringify(DEFAULT_CONFIG)));}

  const TAB_META={home:{label:'Home',icon:'🏠'},scraper:{label:'Scraper',icon:'🔍'},history:{label:'History',icon:'📋'},'lead-mgmt':{label:'Lead Management',icon:'👥'},'google-import':{label:'Google Sheets Import',icon:'📊'},agency:{label:'Agency',icon:'🏢'},'close-data':{label:'Close Leads Data',icon:'☁️'},pending:{label:'Pending Qualification',icon:'⏳'},nq:{label:'NQ (Not Qualified)',icon:'⊘'},awaiting:{label:'Awaiting Potential',icon:'⌛'},contacted:{label:'Contacted Leads',icon:'✉️'},recycle:{label:'For Recycle',icon:'♻️'},msn:{label:'MSN Tab',icon:'🔵'},vvv:{label:'VVV Tab',icon:'🟣'}};
  const COL_META={thumbnail:'Thumbnail',channelName:'Channel Name',url:'URL',platform:'Platform',niche:'Niche',followers:'Followers',emails:'Email(s)',tags:'Status Tags',campaign:'Campaign',assignedTo:'Assigned To',dateAssigned:'Date Assigned'};
  const FEAT_META={bulkAssign:{label:'Bulk Assign'},exportCSV:{label:'Export CSV'},exportPDF:{label:'Export PDF'},dailyRefresh:{label:'Daily Auto-Refresh'},colorHighlights:{label:'Campaign Color Rows'},webhookTrigger:{label:'n8n Webhook'},historyRestore:{label:'History Restore'},emailValidation:{label:'Email Validation (future)'}};

  return (
    <>
      <div className="drawer-overlay" onClick={onClose}/>
      <div className="drawer">
        <div className="drawer-header">
          <h2>⚙️ Dashboard Customizer</h2>
          <button className="btn-icon" onClick={onClose}>✕</button>
        </div>
        <div className="drawer-body">
          <div className="drawer-section">
            <div className="drawer-section-title">Navigation Tabs <span style={{fontSize:9,opacity:.6}}>Show / Hide</span></div>
            {Object.entries(TAB_META).map(([id,m])=>(
              <div className="toggle-row" key={id}>
                <div className="toggle-label">{m.icon} {m.label}</div>
                <Toggle checked={!!local.tabs[id]} onChange={v=>set(`tabs.${id}`,v)}/>
              </div>
            ))}
          </div>
          <div className="drawer-section">
            <div className="drawer-section-title">Table Columns</div>
            {Object.entries(COL_META).map(([id,label])=>(
              <div className="toggle-row" key={id}>
                <div className="toggle-label">{label}</div>
                <Toggle checked={!!local.columns[id]} onChange={v=>set(`columns.${id}`,v)}/>
              </div>
            ))}
          </div>
          <div className="drawer-section">
            <div className="drawer-section-title">Features</div>
            {Object.entries(FEAT_META).map(([id,m])=>(
              <div className="toggle-row" key={id}>
                <div className="toggle-label">{m.label}</div>
                <Toggle checked={!!local.features[id]} onChange={v=>set(`features.${id}`,v)}/>
              </div>
            ))}
          </div>
          <div className="drawer-section">
            <div className="drawer-section-title">Webhook URLs</div>
            <div className="edit-list">
              <div>
                <div style={{fontSize:11,color:'var(--text-dim)',marginBottom:4}}>Scraper Webhook (n8n)</div>
                <input value={local.scrapeWebhook||''} onChange={e=>setLocal(l=>({...l,scrapeWebhook:e.target.value}))} placeholder="https://app.n8n.cloud/webhook/..." style={{width:'100%'}}/>
              </div>
              <div>
                <div style={{fontSize:11,color:'var(--text-dim)',marginBottom:4}}>Close — Save Webhook (push leads → Close)</div>
                <input value={local.closeWebhook||''} onChange={e=>setLocal(l=>({...l,closeWebhook:e.target.value}))} placeholder="https://app.n8n.cloud/webhook/..." style={{width:'100%'}}/>
              </div>
              <div>
                <div style={{fontSize:11,color:'var(--text-dim)',marginBottom:4}}>Close — Load Webhook (pull leads ← Close)</div>
                <input value={local.closeLoadWebhook||''} onChange={e=>setLocal(l=>({...l,closeLoadWebhook:e.target.value}))} placeholder="https://app.n8n.cloud/webhook/..." style={{width:'100%'}}/>
              </div>
              <div>
                <div style={{fontSize:11,color:'var(--text-dim)',marginBottom:4}}>SmartReach Webhook (send prospects → SmartReach)</div>
                <input value={local.smartreachWebhook||''} onChange={e=>setLocal(l=>({...l,smartreachWebhook:e.target.value}))} placeholder="https://hook.eu1.make.com/..." style={{width:'100%'}}/>
              </div>
              <div>
                <div style={{fontSize:11,color:'var(--text-dim)',marginBottom:4}}>Leave Applications Sheet (approved leaves → Google Sheet)</div>
                <input value={local.leaveAppsWebhook||''} onChange={e=>setLocal(l=>({...l,leaveAppsWebhook:e.target.value}))} placeholder="https://script.google.com/macros/s/…/exec" style={{width:'100%'}}/>
              </div>
            </div>
          </div>
          <div className="drawer-section">
            <div className="drawer-section-title">Campaigns</div>
            <div className="edit-list">
              {local.campaigns.map(c=>(
                <div className="edit-row" key={c.id}>
                  <input type="color" className="color-swatch" value={c.color} onChange={e=>updCampColor(c.id,e.target.value)}/>
                  <input value={c.label} readOnly style={{color:'var(--text-dim)',flex:1}}/>
                  <select value={campPlatformVal(c)} onChange={e=>updCampPlatforms(c.id,e.target.value)} title="Which platforms this campaign counts" style={{fontSize:11.5,maxWidth:150}}>
                    {CAMP_PLATFORM_OPTS.map(o=><option key={o.v} value={o.v}>{o.label}</option>)}
                  </select>
                  <button className="btn btn-danger btn-xs" onClick={()=>remCamp(c.id)}>✕</button>
                </div>
              ))}
              <div className="edit-row">
                <input type="color" className="color-swatch" value={newCamp.color} onChange={e=>setNewCamp(n=>({...n,color:e.target.value}))}/>
                <input placeholder="Campaign name..." value={newCamp.label} onChange={e=>setNewCamp(n=>({...n,label:e.target.value}))} onKeyDown={e=>e.key==='Enter'&&addCamp()} style={{flex:1}}/>
                <button className="btn btn-outline btn-xs" onClick={addCamp}>+ Add</button>
              </div>
            </div>
          </div>
          <div className="drawer-section">
            <div className="drawer-section-title">Sales Rep Quotas <span style={{fontSize:9,opacity:.6}}>Home KPI targets</span></div>
            <div style={{fontSize:11,color:'var(--text-dim)',marginBottom:10,lineHeight:1.5}}>
              Contacted-lead targets that drive the Home “Performance KPI” board. Set them per period and campaign.
            </div>
            {/* period sub-toggle */}
            <div style={{display:'inline-flex',background:'var(--bg)',border:'1px solid var(--border)',borderRadius:9,padding:3,gap:2,marginBottom:12}}>
              {['daily','weekly','monthly'].map(p=>(
                <button key={p} onClick={()=>setQPeriod(p)}
                  style={{border:'none',cursor:'pointer',fontFamily:'inherit',fontSize:12,fontWeight:600,padding:'5px 12px',borderRadius:7,textTransform:'capitalize',
                    background:qPeriod===p?'var(--text)':'transparent',color:qPeriod===p?'var(--card)':'var(--text-dim)'}}>{p}</button>
              ))}
            </div>
            <div style={{display:'flex',flexDirection:'column',gap:10}}>
              {QUOTA_TIERS.map(t=>{
                const qset=(localQuotas[t.key]||{})[qPeriod]||{};
                return (
                  <div key={t.key} style={{background:'var(--card)',border:'1px solid var(--border)',borderRadius:12,padding:'11px 13px'}}>
                    <div style={{fontSize:11,fontWeight:700,textTransform:'uppercase',letterSpacing:'.04em',color:'var(--text-dim)',marginBottom:9}}>{t.label}</div>
                    <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
                      {(local.campaigns||[]).map(c=>(
                        <label key={c.id} style={{display:'inline-flex',alignItems:'center',gap:8,background:'var(--bg)',border:'1px solid var(--border)',borderRadius:9,padding:'5px 7px 5px 10px'}}>
                          <span style={{display:'inline-flex',alignItems:'center',gap:6,fontSize:12,fontWeight:700,color:'var(--text-dim)'}}>
                            <span style={{width:8,height:8,borderRadius:'50%',background:c.color}}/>{c.label}
                          </span>
                          <input type="number" min="0" value={qset[c.id]!=null?qset[c.id]:0}
                            onChange={e=>editQuota(t.key,c.id,e.target.value)}
                            style={{width:60,border:'1px solid var(--border)',background:'var(--card)',borderRadius:6,padding:'5px 7px',fontFamily:"'IBM Plex Mono',monospace",fontSize:13,fontWeight:600,color:'var(--text)',textAlign:'right'}}/>
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
            <div style={{fontSize:11,fontWeight:700,textTransform:'uppercase',letterSpacing:'.04em',color:'var(--text-dim)',margin:'14px 0 8px'}}>Who counts as a new hire</div>
            <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>
              {(local.salesReps||[]).map(r=>{ const on=localNewHires.includes(r);
                return (
                  <button key={r} onClick={()=>toggleNewHire(r)}
                    style={{cursor:'pointer',fontFamily:'inherit',fontSize:12,fontWeight:600,padding:'5px 11px',borderRadius:99,border:'1px solid '+(on?'transparent':'var(--border)'),
                      background:on?'var(--accent)':'transparent',color:on?'#fff':'var(--text-dim)'}}>{on?'✓ ':''}{r}</button>
                );
              })}
            </div>
          </div>
          <div className="drawer-section">
            <div className="drawer-section-title">Sales Reps</div>
            <div className="edit-list">
              {local.salesReps.map((r,i)=>{
                const user=(local.users||[]).find(u=>u.name===r);
                const role=user?user.role:'employee';
                return (
                  <div className="edit-row" key={i}>
                    <input value={r} onChange={e=>editRep(i,e.target.value)} style={{flex:1}}/>
                    <select value={role} onChange={e=>{ const v=e.target.value; setLocal(l=>({...l,users:(l.users||[]).map(u=>u.name===r?{...u,role:v}:u)})); }} style={{fontSize:11,padding:'5px 7px'}}>
                      <option value="employee">Sales</option>
                      <option value="leadgen">Leadgen</option>
                      <option value="admin">Admin</option>
                    </select>
                    <button className="btn btn-danger btn-xs" onClick={()=>remRep(r)}>✕</button>
                  </div>
                );
              })}
              <div className="edit-row">
                <input placeholder="Add sales rep..." value={newRep} onChange={e=>setNewRep(e.target.value)} onKeyDown={e=>e.key==='Enter'&&addRep()} style={{flex:1}}/>
                <select value={newRepRole} onChange={e=>setNewRepRole(e.target.value)} style={{fontSize:11,padding:'5px 7px'}} title="Role">
                  <option value="employee">Sales</option>
                  <option value="leadgen">Leadgen</option>
                  <option value="admin">Admin</option>
                </select>
                <button className="btn btn-outline btn-xs" onClick={addRep}>+ Add</button>
              </div>
              <div style={{fontSize:10.5,color:'var(--text-light)',marginTop:8,lineHeight:1.5}}>New reps get the default password <b>Enfinity26</b> — they can change it after first login, or an admin can use “Reset Teammate's Password”.</div>
            </div>
          </div>
          <div className="drawer-section">
            <div className="drawer-section-title">Rep Avatars <span style={{fontSize:9,opacity:.6}}>Photo · Color · Emoji</span></div>
            <div style={{display:'flex',flexDirection:'column',gap:12}}>
              {local.salesReps.map(r=>{
                const color=(local.repColors||{})[r]||'#6366F1';
                const emoji=(local.repEmojis||{})[r]||'';
                const photo=(local.repPhotos||{})[r]||'';
                function setPhoto(val){setLocal(l=>({...l,repPhotos:{...(l.repPhotos||{}),[r]:val}}));}
                function handleFile(e){
                  const file=e.target.files[0];if(!file)return;
                  const reader=new FileReader();
                  reader.onload=ev=>setPhoto(ev.target.result);
                  reader.readAsDataURL(file);
                }
                return(
                  <div key={r} style={{background:'var(--bg)',borderRadius:'var(--radius)',padding:'10px 12px',display:'flex',gap:12,alignItems:'center'}}>
                    <div style={{width:44,height:44,borderRadius:'50%',overflow:'hidden',flexShrink:0,background:color,display:'flex',alignItems:'center',justifyContent:'center',color:'white',fontWeight:700,fontSize:18,border:'2px solid var(--border)'}}>
                      {photo?<img src={photo} style={{width:'100%',height:'100%',objectFit:'cover'}}/>:(emoji||r[0].toUpperCase())}
                    </div>
                    <div style={{flex:1,display:'flex',flexDirection:'column',gap:6}}>
                      <div style={{fontWeight:600,fontSize:13}}>{r}</div>
                      <div style={{display:'flex',gap:6,alignItems:'center',flexWrap:'wrap'}}>
                        <input type="color" className="color-swatch" value={color} title="Avatar color"
                          onChange={e=>setLocal(l=>({...l,repColors:{...(l.repColors||{}),[r]:e.target.value}}))}/>
                        <input value={emoji} onChange={e=>setLocal(l=>({...l,repEmojis:{...(l.repEmojis||{}),[r]:e.target.value}}))}
                          placeholder="emoji" style={{width:72,textAlign:'center',fontSize:15,padding:'4px 6px'}}/>
                        <label style={{cursor:'pointer',fontSize:11,padding:'5px 10px',borderRadius:'var(--radius)',border:'1px solid var(--border)',background:'var(--card)',color:'var(--text-dim)',whiteSpace:'nowrap'}}>
                          Upload photo
                          <input type="file" accept="image/*" style={{display:'none'}} onChange={handleFile}/>
                        </label>
                        {photo&&<button className="btn btn-danger btn-xs" onClick={()=>setPhoto('')}>Remove</button>}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="drawer-section">
            <div className="drawer-section-title">Shared YouTube API Key Pool <span style={{fontSize:9,opacity:.6}}>Scraper quota · auto-rotates</span></div>
            <div style={{fontSize:11,color:'var(--text-dim)',marginBottom:10,lineHeight:1.5}}>
              The whole team shares these keys. Each Google Cloud project allows <b>~100 YouTube searches/day</b> (the “Search queries per day” cap — that's the real limit, not the 10k unit budget), roughly <b>20 scraper runs</b>. When one key hits that cap the scraper <b>automatically rotates to the next</b>; a maxed key comes back at <b>midnight Pacific</b>. Add 2–3 keys from <b>different Google projects</b> for uninterrupted scraping.
              <div style={{marginTop:6}}>
                <a href="https://console.cloud.google.com" target="_blank" rel="noreferrer" style={{color:'var(--accent)'}}>console.cloud.google.com</a> → new project → enable “YouTube Data API v3” → Credentials → Create API key → paste below.
              </div>
            </div>
            <div className="edit-list">
              {apiPool.length===0 && (
                <div style={{fontSize:11.5,color:'var(--text-light)',padding:'6px 2px'}}>No pooled keys yet — the scraper uses the shared fallback key. Add your keys below.</div>
              )}
              {apiPool.map(k=>{
                const exhausted = k.exhausted_until && Date.parse(k.exhausted_until) > Date.now();
                const mask = k.api_key ? (k.api_key.slice(0,6)+'…'+k.api_key.slice(-4)) : '';
                const statusLabel = !k.active ? 'paused'
                  : exhausted ? ('maxed · back '+new Date(k.exhausted_until).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}))
                  : 'active';
                const statusColor = !k.active ? 'var(--text-light)' : exhausted ? 'var(--warn)' : 'var(--success)';
                return (
                  <div className="edit-row" key={k.id} style={{alignItems:'center',gap:8}}>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:12,fontWeight:600,color:'var(--text)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{k.label||('Key #'+k.id)}</div>
                      <div style={{fontSize:10.5,fontFamily:'monospace',color:'var(--text-light)'}}>{mask}</div>
                    </div>
                    <span style={{fontSize:10,fontWeight:600,whiteSpace:'nowrap',color:statusColor}} title={exhausted?('Quota maxed — resets '+new Date(k.exhausted_until).toLocaleString()):(k.active?'Available':'Paused')}>● {statusLabel}</span>
                    {exhausted && <button className="btn btn-ghost btn-xs" onClick={()=>poolReset(k.id)} title="Mark available now (only if you know quota reset)">reset</button>}
                    <button className="btn btn-ghost btn-xs" onClick={()=>poolToggle(k.id,k.active)} title={k.active?'Pause this key':'Resume this key'}>{k.active?'pause':'resume'}</button>
                    <button className="btn btn-ghost btn-xs" onClick={()=>poolRemove(k.id)} title="Remove from pool" style={{color:'var(--danger)'}}>✕</button>
                  </div>
                );
              })}
            </div>
            <div className="edit-row" style={{marginTop:8,gap:6}}>
              <input value={poolDraft.label} onChange={e=>setPoolDraft(d=>({...d,label:e.target.value}))} placeholder="Label (e.g. Profile 1)" style={{width:132,fontSize:11.5}}/>
              <input value={poolDraft.api_key} onChange={e=>setPoolDraft(d=>({...d,api_key:e.target.value}))} placeholder="AIza…   paste YouTube Data API key" style={{flex:1,fontFamily:'monospace',fontSize:11.5}}/>
              <button className="btn btn-primary btn-sm" onClick={poolAdd} disabled={poolBusy||!poolDraft.api_key.trim()}>{poolBusy?'…':'+ Add'}</button>
            </div>
          </div>
          <div className="drawer-section">
            <div className="drawer-section-title">Per-Rep Close API Keys <span style={{fontSize:9,opacity:.6}}>Import attribution</span></div>
            <div style={{fontSize:11,color:'var(--text-dim)',marginBottom:10,lineHeight:1.5}}>
              Paste each rep's <b>Close</b> API key so the leads they import show <b>them</b> as the creator in Close (not the shared account). Keys are <b>write-only</b> — stored securely and never shown again; leave blank to keep the current one. Blank = imports use the shared key.
              <div style={{marginTop:6}}>Get it from the rep's Close login → <b>Settings → API Keys → New API Key</b>.</div>
            </div>
            <div className="edit-list">
              {local.salesReps.map(r=>{
                const set=!!closeKeyStatus[r];
                return (
                  <div className="edit-row" key={r}>
                    <div style={{width:88,fontSize:12,fontWeight:600,color:'var(--text)',flexShrink:0}}>{r}</div>
                    <input type="password" autoComplete="new-password" value={closeKeyDrafts[r]||''} onChange={e=>setCloseKeyDrafts(d=>({...d,[r]:e.target.value}))} placeholder={set?'•••••• set · type to replace':'api_…   paste Close API key'} style={{flex:1,fontFamily:'monospace',fontSize:11.5}}/>
                    <span style={{fontSize:10,color:set?'var(--success)':'var(--text-light)',whiteSpace:'nowrap'}} title={set?'This rep has their own Close key':'Uses the shared Close key'}>{set?'✓ set':'shared'}</span>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="drawer-section">
            <div className="drawer-section-title">Status Tags</div>
            <div className="edit-list">
              {local.statusTags.map((t,i)=>(
                <div className="edit-row" key={i}>
                  <input value={t} readOnly style={{flex:1,color:'var(--text-dim)'}}/>
                  <button className="btn btn-danger btn-xs" onClick={()=>remTag(t)}>✕</button>
                </div>
              ))}
              <div className="edit-row">
                <input placeholder="Add tag..." value={newTag} onChange={e=>setNewTag(e.target.value)} onKeyDown={e=>e.key==='Enter'&&addTag()} style={{flex:1}}/>
                <button className="btn btn-outline btn-xs" onClick={addTag}>+ Add</button>
              </div>
            </div>
          </div>
        </div>
        <div className="drawer-footer">
          <button className="btn btn-ghost btn-sm" onClick={reset}>↺ Reset</button>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary btn-sm" style={{marginLeft:'auto'}} onClick={apply}>✓ Apply Changes</button>
        </div>
      </div>
    </>
  );
}

// ─── LOGIN SCREEN ─────────────────────────────────────────
// Profile-picker login landing (design handoff). Pick your name → password
// overlay. Auth is unchanged: effectivePassword() check → onLogin(user).
// Shown when the app is opened via an emailed reset link (?reset=<token>).
function ResetPasswordScreen({token,onDone}) {
  const [pw,setPw]=useState(''); const [confirm,setConfirm]=useState('');
  const [status,setStatus]=useState('idle'); const [err,setErr]=useState('');
  function submit(e){
    e&&e.preventDefault();
    if(pw.length<4){ setErr('Password must be at least 4 characters.'); return; }
    if(pw!==confirm){ setErr('Passwords do not match.'); return; }
    if(!SB){ setErr('Reset isn’t available right now.'); return; }
    setStatus('loading'); setErr('');
    SB.rpc('reset_password_with_token',{p_token:token,p_new:pw})
      .then(({data,error})=>{ if(!error && data===true) setStatus('done'); else { setStatus('idle'); setErr('This reset link is invalid or has expired.'); } })
      .catch(()=>{ setStatus('idle'); setErr('Something went wrong — please try again.'); });
  }
  return (
    <div className="lg-root">
      <div className="lg-right" style={{flex:1}}>
        <div className="lg-right-inner" style={{maxWidth:400,margin:'auto'}}>
          <div className="lg-modal" style={{boxShadow:'0 18px 44px -18px rgba(20,18,40,.25)'}}>
            {status==='done' ? (
              <div className="lg-success">
                <div className="lg-check"><svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg></div>
                <div className="lg-suc-t">Password updated</div>
                <div className="lg-suc-s">You can now sign in with your new password.</div>
                <button className="lg-signin" style={{marginTop:18}} onClick={onDone}>Go to sign in</button>
              </div>
            ) : (
              <form onSubmit={submit}>
                <div className="lg-m-name">Set a new password</div>
                <div className="lg-m-as" style={{marginBottom:16}}>Choose a new password for your account.</div>
                <input type="password" className="lg-pw" placeholder="New password" value={pw} onChange={e=>{setPw(e.target.value);setErr('');}} disabled={status==='loading'} autoFocus/>
                <input type="password" className="lg-pw" style={{marginTop:10}} placeholder="Confirm new password" value={confirm} onChange={e=>{setConfirm(e.target.value);setErr('');}} disabled={status==='loading'}/>
                {err && <div className="lg-err">{err}</div>}
                <button type="submit" className="lg-signin" disabled={status==='loading'}>{status==='loading' ? <span className="lg-spin"/> : 'Update password'}</button>
                <button type="button" className="lg-backbtn" onClick={onDone}>← Back to sign in</button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function LoginScreen({config,onLogin}) {
  const users=config.users||[];
  const repColors=config.repColors||{};
  const colorFor=u=>repColors[u.name]||'#6366f1';
  const initial=u=>(u.name||'?')[0].toUpperCase();

  const [query,setQuery]=useState('');
  const [selected,setSelected]=useState(null);
  const [pw,setPw]=useState('');
  const [err,setErr]=useState('');
  const [status,setStatus]=useState('idle');   // idle | loading | success
  const [note,setNote]=useState('');
  const [forgot,setForgot]=useState(false);     // forgot-password mode in the overlay
  const [fEmail,setFEmail]=useState('');
  const [fSending,setFSending]=useState(false);
  const [fMsg,setFMsg]=useState('');
  const pwRef=useRef(null);
  function sendReset(){
    const email=(fEmail||'').trim();
    if(!email){ setFMsg('Enter your email address.'); return; }
    setFSending(true); setFMsg('');
    const done=()=>{ setFSending(false); setFMsg('If that email is on file, a reset link is on its way — check your inbox.'); };
    if(SB){ SB.functions.invoke('request-password-reset',{body:{email}}).then(done).catch(done); }
    else { setFSending(false); setFMsg('Password reset isn’t available right now — ask an admin.'); }
  }

  const q=query.trim().toLowerCase();
  const match=u=>!q||(u.name||'').toLowerCase().includes(q);
  const admins=users.filter(u=>u.role==='admin'&&match(u));
  const members=users.filter(u=>u.role!=='admin'&&match(u));
  const noResults=admins.length===0&&members.length===0;

  function pick(u){ setSelected(u); setPw(''); setErr(''); setStatus('idle'); setForgot(false); setFMsg(''); setTimeout(()=>pwRef.current&&pwRef.current.focus(),60); }
  function back(){ setSelected(null); setPw(''); setErr(''); setStatus('idle'); setForgot(false); setFMsg(''); }
  function submit(e){
    e&&e.preventDefault();
    if(!selected||status!=='idle') return;
    setStatus('loading');
    const ok=(role)=>{ setStatus('success'); setTimeout(()=>onLogin({name:selected.name, role:role||selected.role}),850); };
    const bad=()=>{ setStatus('idle'); setErr('Incorrect password'); setPw(''); };
    // Offline fallback — ONLY when the server can't be reached. A definitive
    // "no match" from verify_login MUST reject; otherwise the old config-default
    // password keeps working after someone changes their password server-side
    // (the "two passwords" bug).
    const fallback=()=>{ if(pw===effectivePassword(selected)) ok(selected.role); else bad(); };
    if(SB){
      // Primary: server-side hashed verification (verify_login RPC).
      SB.rpc('verify_login',{p_name:selected.name,p_password:pw})
        .then(({data,error})=>{
          if(error) return fallback();                      // server errored → offline fallback
          if(data && data.length) return ok(data[0].role);  // server match → in
          return bad();                                     // server ran, no match → reject
        })
        .catch(fallback);                                   // couldn't reach server → offline fallback
    } else { fallback(); }
  }
  useEffect(()=>{
    if(!selected) return;
    const h=e=>{ if(e.key==='Escape'&&status==='idle') back(); };
    window.addEventListener('keydown',h);
    return ()=>window.removeEventListener('keydown',h);
  },[selected,status]);

  const Section=({label,list})=> !list.length ? null : (
    <>
      <div className="lg-section-head"><span className="lg-section-label">{label} · {list.length}</span><span className="lg-section-rule"/></div>
      <div className="lg-grid">
        {list.map(u=>(
          <div key={u.name} className="lg-card" tabIndex={0} role="button"
            onClick={()=>pick(u)} onKeyDown={e=>{if(e.key==='Enter')pick(u);}}>
            <div className="lg-avatar" style={{background:avatarImgSrc(getProfile(u.name).photo)?'transparent':colorFor(u),boxShadow:`0 6px 16px -6px ${colorFor(u)}`}}>
              {(()=>{ const p=getProfile(u.name).photo; const src=avatarImgSrc(p);
                return src ? <img src={src} alt={u.name}/>
                  : isAnimAvatar(p) ? <AnimatedAvatar styleId={animAvatarId(p)} size={54}/>
                  : isEmojiAvatar(p) ? <span style={{fontSize:30,lineHeight:1}}>{emojiAvatarChar(p)}</span>
                  : initial(u); })()}
            </div>
            <div className="lg-card-name">{u.name}</div>
          </div>
        ))}
      </div>
    </>
  );

  return (
    <div className="lg-root">
      <div className="lg-left">
        <div className="lg-glow lg-glow1"/><div className="lg-glow lg-glow2"/>
        <div className="lg-brand-top"><span className="lg-wordmark">Enfinity</span></div>
        <div className="lg-brand-mid">
          <span className="lg-pill"><span className="lg-pill-dot"/>Lead Management</span>
          <h1 className="lg-hero">Welcome back.</h1>
          <p className="lg-subcopy">Pick your profile to jump straight back into your pipeline, deals, and daily numbers.</p>
        </div>
        <div className="lg-brand-foot">
          <span>© 2026 Enfinity, Inc.</span>
          <span className="lg-secured"><span className="lg-foot-dot"/>Secured workspace</span>
        </div>
      </div>

      <div className="lg-right">
        <div className="lg-right-inner">
          <h2 className="lg-r-head">Select your profile</h2>
          <p className="lg-r-sub">Tap your name to sign in to the dashboard.</p>
          <div className="lg-search">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#9c99a8" strokeWidth="2.2" strokeLinecap="round"><circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/></svg>
            <input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search for your name…"/>
          </div>
          {noResults ? (
            <div className="lg-empty"><div className="lg-empty-t">No profile found</div><div className="lg-empty-s">Try a different name or ask an admin to add you.</div></div>
          ) : (
            <>
              <Section label="ADMINISTRATORS" list={admins}/>
              <Section label="TEAM MEMBERS" list={members}/>
            </>
          )}
          <div className="lg-foot-row">
            <span>Not on the list?</span>
            <button className="lg-sso" onClick={()=>setNote('SSO isn’t set up yet — pick your profile above to sign in.')}>Sign in with SSO →</button>
          </div>
          {note && <div className="lg-note">{note}</div>}
        </div>
      </div>

      {selected && (
        <div className="lg-ov" onClick={e=>{ if(e.target.classList.contains('lg-ov')&&status==='idle') back(); }}>
          <div className="lg-modal">
            {status==='success' ? (
              <div className="lg-success">
                <div className="lg-check"><svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg></div>
                <div className="lg-suc-t">You're in, {selected.name}</div>
                <div className="lg-suc-s">Taking you to your dashboard…</div>
              </div>
            ) : forgot ? (
              <div style={{display:'flex',flexDirection:'column',alignItems:'center'}}>
                <div className="lg-m-avatar" style={{background:colorFor(selected)}}>{initial(selected)}</div>
                <div className="lg-m-name">Forgot password?</div>
                <div className="lg-m-as" style={{marginBottom:18,lineHeight:1.55,maxWidth:300}}>Ask any admin to reset it for you — it's instant from <b>Settings → 🛠 Reset Teammate's Password</b>. They'll give you a new password you can change afterwards.</div>
                <button type="button" className="lg-signin" onClick={()=>{setForgot(false);setFMsg('');}}>Got it</button>
              </div>
            ) : (
              <form onSubmit={submit}>
                <div className="lg-m-avatar" style={{background:avatarImgSrc(getProfile(selected.name).photo)?'transparent':colorFor(selected)}}>
                  {(()=>{ const p=getProfile(selected.name).photo; const src=avatarImgSrc(p);
                    return src ? <img src={src} alt={selected.name}/>
                      : isAnimAvatar(p) ? <AnimatedAvatar styleId={animAvatarId(p)} size={64}/>
                      : isEmojiAvatar(p) ? <span style={{fontSize:38,lineHeight:1}}>{emojiAvatarChar(p)}</span>
                      : initial(selected); })()}
                </div>
                <div className="lg-m-as">Signing in as</div>
                <div className="lg-m-name">{selected.name}</div>
                <span className={`lg-badge ${selected.role==='admin'?'admin':(selected.role==='leadgen'?'leadgen':'sales')}`}>{selected.role==='admin'?'ADMIN':(selected.role==='leadgen'?'LEADGEN':'SALES')}</span>
                <input ref={pwRef} type="password" className="lg-pw" placeholder="Enter your password" value={pw}
                  onChange={e=>{setPw(e.target.value);setErr('');}} disabled={status==='loading'} autoFocus/>
                {err && <div className="lg-err">{err}</div>}
                <button type="submit" className="lg-signin" disabled={status==='loading'}>{status==='loading' ? <span className="lg-spin"/> : 'Sign in'}</button>
                <button type="button" className="lg-forgot-link" onClick={()=>{ setForgot(true); setFEmail(getProfile(selected.name).email||''); setFMsg(''); setErr(''); }}>Forgot password?</button>
                <button type="button" className="lg-backbtn" onClick={back}>← Back to profiles</button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── CHANGE PASSWORD MODAL ────────────────────────────────
// Admin tool: reset a locked-out teammate's password. Authorized by the admin
// re-entering their OWN password (verified server-side in admin_set_password).
function AdminResetModal({admin,config,onClose,addToast}) {
  const users=config.users||[];
  const [target,setTarget]=useState('');
  const [newPw,setNewPw]=useState('');
  const [adminPw,setAdminPw]=useState('');
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');
  function gen(){ const s='abcdefghjkmnpqrstuvwxyz23456789'; let p=''; for(let i=0;i<10;i++) p+=s[Math.floor(Math.random()*s.length)]; setNewPw(p); setErr(''); }
  function submit(e){
    e&&e.preventDefault();
    if(!target){ setErr('Pick a teammate.'); return; }
    if(newPw.length<4){ setErr('New password must be at least 4 characters.'); return; }
    if(!adminPw){ setErr('Enter your admin password to confirm.'); return; }
    if(!SB){ setErr('Reset isn’t available right now.'); return; }
    setBusy(true); setErr('');
    SB.rpc('admin_set_password',{p_admin:admin.name,p_admin_pw:adminPw,p_target:target,p_new:newPw}).then(({data,error})=>{
      setBusy(false);
      if(!error && data===true){ addToast(`Password reset for ${target}`,'success'); onClose(); }
      else { setErr('Reset failed — check your admin password.'); }
    }).catch(()=>{ setBusy(false); setErr('Something went wrong — try again.'); });
  }
  return (
    <div className="modal-overlay" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div className="modal" style={{maxWidth:440}}>
        <div className="modal-header">
          <div><h2>Reset a teammate's password</h2><p style={{color:'var(--text-dim)',fontSize:13,marginTop:3}}>For someone who's locked out — no email needed.</p></div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} style={{fontSize:16,padding:'4px 8px'}}>✕</button>
        </div>
        <form onSubmit={submit} style={{display:'flex',flexDirection:'column',gap:12}}>
          <div className="form-group"><label className="form-label">Teammate</label>
            <select value={target} onChange={e=>{setTarget(e.target.value);setErr('');}}>
              <option value="">— select —</option>
              {users.filter(u=>u.name!==admin.name).map(u=><option key={u.name} value={u.name}>{u.name} ({u.role})</option>)}
            </select></div>
          <div className="form-group"><label className="form-label">New password</label>
            <div style={{display:'flex',gap:6}}>
              <input value={newPw} onChange={e=>{setNewPw(e.target.value);setErr('');}} placeholder="new password" style={{flex:1}}/>
              <button type="button" className="btn btn-outline btn-sm" onClick={gen}>🎲 Generate</button>
            </div></div>
          <div className="form-group"><label className="form-label">Your admin password</label>
            <input type="password" value={adminPw} onChange={e=>{setAdminPw(e.target.value);setErr('');}} placeholder="confirm it's you"/></div>
          {err && <div className="login-err" style={{textAlign:'left'}}>{err}</div>}
          <div style={{fontSize:11,color:'var(--text-light)',lineHeight:1.5,background:'var(--bg)',padding:'8px 10px',borderRadius:'var(--radius)'}}>
            ⓘ Share the new password with {target||'them'} privately. They can change it themselves later via 🔑 Change Password.
          </div>
          <div className="modal-footer"><div/><div className="modal-footer-right">
            <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy?'Resetting…':'Reset password'}</button>
          </div></div>
        </form>
      </div>
    </div>
  );
}

function ChangePasswordModal({user,onClose,addToast}) {
  const [cur,setCur]=useState('');
  const [next,setNext]=useState('');
  const [confirm,setConfirm]=useState('');
  const [err,setErr]=useState('');
  const hasOverride=(()=>{try{return localStorage.getItem(pwKey(user.name))!=null;}catch(e){return false;}})();

  function submit(e){
    e&&e.preventDefault();
    if(next.length<4){ setErr('New password must be at least 4 characters'); return; }
    if(next!==confirm){ setErr('New passwords do not match'); return; }
    // Local fallback (per-device) if Supabase is unavailable.
    const localSave=()=>{
      if(cur!==effectivePassword(user)){ setErr('Current password is incorrect'); return; }
      try{ localStorage.setItem(pwKey(user.name),next); }catch(e){ setErr('Could not save password'); return; }
      addToast('Password updated on this device','success'); onClose();
    };
    if(SB){
      SB.rpc('set_password',{p_name:user.name,p_old:cur,p_new:next}).then(({data,error})=>{
        if(!error && data===true){ try{localStorage.removeItem(pwKey(user.name));}catch(e){} addToast('Password updated — use it on all your devices','success'); onClose(); }
        else if(!error && data===false){ setErr('Current password is incorrect'); }
        else { localSave(); }
      }).catch(localSave);
      return;
    }
    localSave();
  }
  function resetToDefault(){
    try{ localStorage.removeItem(pwKey(user.name)); }catch(e){}
    addToast('Password reset to the default from config.js','info');
    onClose();
  }

  return (
    <div className="modal-overlay" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div className="modal" style={{maxWidth:420}}>
        <div className="modal-header">
          <div>
            <h2>Change Password</h2>
            <p style={{color:'var(--text-dim)',fontSize:13,marginTop:3}}>{user.name} · {user.role}</p>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} style={{fontSize:16,padding:'4px 8px'}}>✕</button>
        </div>
        <form onSubmit={submit} style={{display:'flex',flexDirection:'column',gap:12}}>
          <div className="form-group"><label className="form-label">Current Password</label>
            <input type="password" value={cur} onChange={e=>{setCur(e.target.value);setErr('');}} autoFocus/></div>
          <div className="form-group"><label className="form-label">New Password</label>
            <input type="password" value={next} onChange={e=>{setNext(e.target.value);setErr('');}}/></div>
          <div className="form-group"><label className="form-label">Confirm New Password</label>
            <input type="password" value={confirm} onChange={e=>{setConfirm(e.target.value);setErr('');}}/></div>
          {err && <div className="login-err" style={{textAlign:'left'}}>{err}</div>}
          <div style={{fontSize:11,color:'var(--text-light)',lineHeight:1.5,background:'var(--bg)',padding:'8px 10px',borderRadius:'var(--radius)'}}>
            ⓘ Your new password <b>syncs across all your devices</b> — it's saved securely on the server, so you'll use it everywhere you sign in. (If the server is briefly unreachable, it saves to this device as a fallback.)
          </div>
          <div className="modal-footer">
            <div>{hasOverride && <button type="button" className="btn btn-ghost btn-sm" onClick={resetToDefault}>↺ Reset to default</button>}</div>
            <div className="modal-footer-right">
              <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn btn-primary">Save Password</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── EDIT PROFILE MODAL ───────────────────────────────────
// Photo + title/email/birthday for a user. Photo is resized to a 240px square
// JPEG and stored (with the other fields) per-browser in localStorage.
function ProfileModal({user,config,onClose,addToast}) {
  const name=user.name;
  const ex=getProfile(name);
  const color=(config.repColors||{})[name]||'#6366F1';
  const [photo,setPhoto]=useState(ex.photo||'');
  // Seed for the "generate your own" character avatars — starts from the current
  // one if it's a dicebear avatar, else the rep's name. Shuffle picks a new face.
  const [dbSeed,setDbSeed]=useState(()=>{ const p=ex.photo||''; if(p.indexOf('dicebear:')===0){ const r=p.slice(9); const i=r.indexOf(':'); return i<0?name:r.slice(i+1); } return name; });
  const [title,setTitle]=useState(ex.title||'');
  const [email,setEmail]=useState(ex.email||'');
  const [birthday,setBirthday]=useState(ex.birthday||'');
  const [links,setLinks]=useState(Array.isArray(ex.links)?ex.links:[]);
  const fileRef=useRef(null);
  const LINK_PRESETS=['Instagram','TikTok','YouTube','LinkedIn','X / Twitter','Facebook','Website','Calendly'];
  function addLink(label){ setLinks(ls=>[...ls,{label:label||'',url:''}]); }
  function updLink(i,k,v){ setLinks(ls=>ls.map((l,j)=>j===i?{...l,[k]:v}:l)); }
  function delLink(i){ setLinks(ls=>ls.filter((_,j)=>j!==i)); }

  function onFile(e){
    const f=e.target.files&&e.target.files[0]; if(e.target) e.target.value='';
    if(!f) return;
    if(!/^image\//.test(f.type)){ addToast('Please choose an image file','error'); return; }
    const reader=new FileReader();
    reader.onload=()=>{
      const img=new Image();
      img.onload=()=>{
        // center-crop to a square and downscale to 240px to keep localStorage small
        const S=240, c=document.createElement('canvas'); c.width=S; c.height=S;
        const ctx=c.getContext('2d');
        const m=Math.min(img.width,img.height), sx=(img.width-m)/2, sy=(img.height-m)/2;
        ctx.drawImage(img,sx,sy,m,m,0,0,S,S);
        try{ setPhoto(c.toDataURL('image/jpeg',0.82)); }catch(err){ addToast('Could not process that image','error'); }
      };
      img.onerror=()=>addToast('Could not load that image','error');
      img.src=reader.result;
    };
    reader.readAsDataURL(f);
  }
  function save(e){
    e&&e.preventDefault();
    const cleanLinks=links.map(l=>({label:(l.label||'').trim(),url:(l.url||'').trim()}))
      .filter(l=>l.url)
      .map(l=>({label:l.label||l.url.replace(/^https?:\/\//,'').split('/')[0], url:/^https?:\/\//i.test(l.url)?l.url:'https://'+l.url}));
    saveProfileData(name,{photo,title:title.trim(),email:email.trim(),birthday,links:cleanLinks});
    addToast('Profile saved','success');
    onClose();
  }

  return (
    <div className="modal-overlay" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div className="modal" style={{maxWidth:440}}>
        <div className="modal-header">
          <div>
            <h2>Edit Profile</h2>
            <p style={{color:'var(--text-dim)',fontSize:13,marginTop:3}}>{name} · {user.role}</p>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} style={{fontSize:16,padding:'4px 8px'}}>✕</button>
        </div>
        <form onSubmit={save} style={{display:'flex',flexDirection:'column',gap:14}}>
          <div style={{display:'flex',alignItems:'center',gap:16}}>
            <div className="rep-avatar" style={{width:72,height:72,background:avatarImgSrc(photo)?'transparent':color,color:'#fff',fontSize:28,flexShrink:0}}>
              {(()=>{ const src=avatarImgSrc(photo); return src ? <img src={src} alt={name}/>
                : isAnimAvatar(photo) ? <AnimatedAvatar styleId={animAvatarId(photo)} size={72}/>
                : isEmojiAvatar(photo) ? <span style={{fontSize:42,lineHeight:1}}>{emojiAvatarChar(photo)}</span>
                : name[0].toUpperCase(); })()}
            </div>
            <div style={{display:'flex',flexDirection:'column',gap:8}}>
              <input ref={fileRef} type="file" accept="image/*" style={{display:'none'}} onChange={onFile}/>
              <button type="button" className="btn btn-outline btn-sm" onClick={()=>fileRef.current&&fileRef.current.click()}>📷 {(photo&&!isAnimAvatar(photo))?'Change photo':'Upload photo'}</button>
              {photo && <button type="button" className="btn btn-ghost btn-sm" onClick={()=>setPhoto('')}>Remove {isAnimAvatar(photo)?'avatar':'photo'}</button>}
            </div>
          </div>
          <div className="form-group">
            <label className="form-label">No photo? Pick an animated avatar</label>
            <div style={{display:'flex',gap:10,flexWrap:'wrap'}}>
              {AVATAR_STYLES.map(a=>{ const on=photo===('anim:'+a.id); return (
                <button key={a.id} type="button" title={a.label} onClick={()=>setPhoto(on?'':'anim:'+a.id)}
                  style={{display:'flex',flexDirection:'column',alignItems:'center',gap:4,padding:'6px 4px 4px',border:`2px solid ${on?color:'var(--border)'}`,borderRadius:12,background:on?'var(--bg)':'transparent',cursor:'pointer',width:64}}>
                  <div className="rep-avatar" style={{width:40,height:40,background:color}}><AnimatedAvatar styleId={a.id} size={40}/></div>
                  <span style={{fontSize:10,fontWeight:600,color:on?color:'var(--text-dim)'}}>{a.label}</span>
                </button>
              );})}
            </div>
            <div style={{fontSize:11,color:'var(--text-light)',marginTop:6}}>They animate live on your avatar everywhere. Uploading a photo replaces the animated one.</div>
          </div>
          <div className="form-group">
            <label className="form-label">…or an emoji avatar <span style={{fontWeight:400,color:'var(--text-light)'}}>— animals, faces &amp; more</span></label>
            <div style={{display:'flex',flexDirection:'column',gap:8,maxHeight:190,overflowY:'auto',border:'1px solid var(--border)',borderRadius:10,padding:'8px 10px'}}>
              {Object.keys(EMOJI_AVATARS).map(grp=>(
                <div key={grp}>
                  <div style={{fontSize:10,fontWeight:700,letterSpacing:'.06em',color:'var(--text-light)',margin:'2px 0 5px'}}>{grp.toUpperCase()}</div>
                  <div style={{display:'flex',flexWrap:'wrap',gap:5}}>
                    {EMOJI_AVATARS[grp].map(em=>{ const on=photo===('emoji:'+em); return (
                      <button key={em} type="button" onClick={()=>setPhoto(on?'':'emoji:'+em)} title={em}
                        style={{width:34,height:34,fontSize:19,lineHeight:1,display:'flex',alignItems:'center',justifyContent:'center',borderRadius:9,cursor:'pointer',background:on?color:'var(--bg)',border:`2px solid ${on?color:'var(--border)'}`}}>{em}</button>
                    );})}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="form-group">
            <label className="form-label">…or a character avatar <span style={{fontWeight:400,color:'var(--text-light)'}}>— illustrated, offline</span></label>
            <div style={{display:'flex',flexWrap:'wrap',gap:7,maxHeight:190,overflowY:'auto',border:'1px solid var(--border)',borderRadius:10,padding:'8px 10px'}}>
              {BUNDLED_AVATARS.map(id=>{ const on=photo===('lib:'+id); return (
                <button key={id} type="button" onClick={()=>setPhoto(on?'':'lib:'+id)} title="Character avatar"
                  style={{width:46,height:46,padding:0,borderRadius:'50%',overflow:'hidden',cursor:'pointer',background:'var(--bg)',border:`2px solid ${on?color:'var(--border)'}`,flexShrink:0}}>
                  <img src={'/avatars/'+id+'.svg'} alt="" style={{width:'100%',height:'100%',objectFit:'cover',display:'block'}}/>
                </button>
              );})}
            </div>
          </div>
          <div className="form-group">
            <label className="form-label" style={{display:'flex',alignItems:'center',justifyContent:'space-between'}}>
              <span>…or generate your own <span style={{fontWeight:400,color:'var(--text-light)'}}>— a unique face</span></span>
              <button type="button" className="btn btn-ghost btn-xs" style={{fontSize:11}} onClick={()=>setDbSeed(name+'-'+Math.random().toString(36).slice(2,8))}>🎲 New look</button>
            </label>
            <div style={{display:'flex',flexWrap:'wrap',gap:9}}>
              {DICEBEAR_STYLES.map(st=>{ const val='dicebear:'+st.id+':'+dbSeed; const on=photo===val; return (
                <button key={st.id} type="button" title={st.label} onClick={()=>setPhoto(on?'':val)}
                  style={{display:'flex',flexDirection:'column',alignItems:'center',gap:3,padding:'5px 4px 3px',border:`2px solid ${on?color:'var(--border)'}`,borderRadius:12,background:on?'var(--bg)':'transparent',cursor:'pointer',width:60}}>
                  <div style={{width:44,height:44,borderRadius:'50%',overflow:'hidden',background:'var(--bg)'}}>
                    <img src={dicebearUrl(st.id,dbSeed)} alt="" style={{width:'100%',height:'100%',objectFit:'cover',display:'block'}}/>
                  </div>
                  <span style={{fontSize:9,fontWeight:600,color:on?color:'var(--text-dim)',whiteSpace:'nowrap'}}>{st.label}</span>
                </button>
              );})}
            </div>
            <div style={{fontSize:11,color:'var(--text-light)',marginTop:6}}>Generated avatars load from DiceBear (dicebear.com, CC BY 4.0). The bundled ones above work offline.</div>
          </div>
          <div className="form-group"><label className="form-label">Title</label>
            <input value={title} onChange={e=>setTitle(e.target.value)} placeholder="e.g. Senior Sales Rep" autoFocus/></div>
          <div className="form-group"><label className="form-label">Email</label>
            <input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="name@enfinity.co"/></div>
          <div className="form-group"><label className="form-label">Birthday</label>
            <input type="date" value={birthday} onChange={e=>setBirthday(e.target.value)}/></div>
          <div className="form-group">
            <label className="form-label">Links &amp; Socials <span style={{fontWeight:400,color:'var(--text-light)'}}>— quick shortcuts</span></label>
            {links.map((l,i)=>(
              <div key={i} style={{display:'flex',gap:6,marginBottom:6}}>
                <input value={l.label} onChange={e=>updLink(i,'label',e.target.value)} placeholder="Label" style={{flex:'0 0 34%'}}/>
                <input value={l.url} onChange={e=>updLink(i,'url',e.target.value)} placeholder="https://…" style={{flex:1}}/>
                <button type="button" className="btn btn-ghost btn-sm" onClick={()=>delLink(i)} title="Remove link">✕</button>
              </div>
            ))}
            <div style={{display:'flex',flexWrap:'wrap',gap:6,marginTop:4}}>
              {LINK_PRESETS.map(p=><button type="button" key={p} className="btn btn-outline btn-sm" style={{fontSize:11,padding:'3px 8px'}} onClick={()=>addLink(p)}>+ {p}</button>)}
            </div>
          </div>
          <div style={{fontSize:11,color:'var(--text-light)',lineHeight:1.5,background:'var(--bg)',padding:'8px 10px',borderRadius:'var(--radius)'}}>
            ⓘ Saved to your <b>team profile</b> (shared across devices). Title, email, birthday &amp; links show on your profile card.
          </div>
          <div className="modal-footer">
            <div/>
            <div className="modal-footer-right">
              <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn btn-primary">Save Profile</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── GLOBAL SEARCH (command palette) ──────────────────────
function GlobalSearch({leads,config,isAdmin,currentUser,dupIndex,onClose,onNavigate,onOpenRep,onOpenLead,onOpenSettings,onOpenChangePw,onToggleDark,onLogout}) {
  const [q,setQ]=useState('');
  // Same rule the rest of the app uses: an admin sees everything, a rep sees
  // their own leads plus anything unclaimed (the pools they work from). Applied
  // to archived hits too, which arrive straight from the database.
  const me=(currentUser&&currentUser.name)||'';
  const canSee=l=>isAdmin || !l.assignedTo || l.assignedTo===me || l.scrapedBy===me;
  const inputRef=useRef(null);
  useEffect(()=>{
    inputRef.current&&inputRef.current.focus();
    function key(e){ if(e.key==='Escape') onClose(); }
    document.addEventListener('keydown',key);
    return()=>document.removeEventListener('keydown',key);
  },[]);
  const ql=q.trim().toLowerCase();
  const match=s=>String(s||'').toLowerCase().includes(ql);

  // Pages
  const PAGE_DEFS=[
    {id:'home',label:'Home',icon:'⊟'},{id:'scraper',label:'Scraper',icon:'◎'},
    {id:'history',label:'History',icon:'◷'},
    {id:'lead-mgmt',label:'Lead Management',icon:'◉'},{id:'google-import',label:'Google Sheets Import',icon:'◫'},
    {id:'agency',label:'Agency Folders',icon:'▦'},
    {id:'pending',label:'Pending Qualification',icon:'◔'},
    {id:'awaiting',label:'Awaiting Potential',icon:'⌛'},
    {id:'contacted',label:'Contacted Leads',icon:'✉'},{id:'recycle',label:'For Recycle',icon:'↻'},
  ].filter(p=>(config.tabs||{})[p.id]).filter(p=>p.id!=='lead-mgmt'||canSeeLeadMgmt(currentUser,isAdmin));   // Lead Management: admins + allow-listed reps
  if((config.tabs||{}).pools!==false){
    PAGE_DEFS.push({id:'pool-highticket',label:'High Ticket Pool',icon:'⚡'},{id:'pool-msn',label:'MSN Pool',icon:'📰'},{id:'pool-virals',label:'VIRALS Pool',icon:'🔥'});
  }
  (config.campaigns||[]).forEach(c=>PAGE_DEFS.push({id:c.id.toLowerCase(),label:`${c.label} Campaign`,icon:'●'}));
  const pages=PAGE_DEFS.filter(p=>!ql||match(p.label)).map(p=>({...p,kind:'Pages',run:()=>{onNavigate(p.id);onClose();}}));

  const reps=(config.salesReps||[]).filter(r=>!ql||match(r)).map(r=>({label:`${r}'s Dashboard`,icon:'👤',kind:'Sales Reps',run:()=>{onOpenRep(r);onClose();}}));

  // Search EVERYTHING on the lead, not just name/niche/platform/email — a URL, a
  // channel id, a note, a campaign, a tag or the rep's name are all things people
  // actually paste into search. `leads` is already scoped to what this account is
  // allowed to see, so widening the fields never widens visibility.
  const leadMatch=l=>match(l.channelName)||match(l.niche)||match(l.platform)||(l.emails||[]).some(match)
    ||match(l.url)||match(l.channelId)||match(l.note)||match(l.assignedTo)||match(l.scrapedBy)
    ||match(l.agency)||match(l.followers)||(l.campaigns||[]).some(match)||(l.tags||[]).some(match)
    ||(l.channels||[]).some(match);
  const liveHits=!ql?[]:leads.filter(l=>canSee(l)&&leadMatch(l)).slice(0,8);

  // Archived leads live only in the database, so they can't be matched in memory.
  // Without this, searching for a lead someone archived returns "no matches" and
  // looks like the lead is gone.
  const [archHits,setArchHits]=useState([]);
  useEffect(()=>{
    if(!SB || ql.length<2){ setArchHits([]); return; }
    let stop=false;
    const t=setTimeout(()=>{
      const like=`%${ql.replace(/[%,()]/g,' ')}%`;
      SB.from('leads').select('id,data').eq('archived',true)
        .or(`data->>channelName.ilike.${like},data->>url.ilike.${like},data->>niche.ilike.${like}`)
        .limit(5)
        .then(({data,error})=>{
          if(stop||error||!Array.isArray(data)) return;
          setArchHits(data.map(r=>r.data).filter(Boolean).map(d=>({...d,archived:true})).filter(canSee));
        },()=>{});
    },250);
    return()=>{ stop=true; clearTimeout(t); };
  },[ql]);

  const leadHits=[...liveHits,...archHits].slice(0,10)
    .map(l=>({label:l.channelName,lead:l,kind:'Leads',run:()=>{onOpenLead(l);onClose();}}));

  const ACTION_DEFS=[
    ...(isAdmin?[{label:'Open Customize / Settings',icon:'⚙',run:()=>{onOpenSettings();onClose();}}]:[]),
    {label:'Change Password',icon:'🔑',run:()=>{onOpenChangePw();onClose();}},
    {label:'Toggle Dark Mode',icon:'🌙',run:()=>{onToggleDark();onClose();}},
    {label:'Logout',icon:'⎋',run:()=>{onLogout();onClose();}},
  ];
  const actions=ACTION_DEFS.filter(a=>!ql||match(a.label)).map(a=>({...a,kind:'Actions'}));

  const groups=[['Leads',leadHits],['Pages',pages],['Sales Reps',reps],['Actions',actions]].filter(([,arr])=>arr.length);
  const flat=groups.flatMap(([,arr])=>arr);

  function onKeyDown(e){ if(e.key==='Enter'&&flat.length){ e.preventDefault(); flat[0].run(); } }

  return (
    <div className="cmdk-overlay" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div className="cmdk">
        <div className="cmdk-input-row">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
          <input ref={inputRef} value={q} onChange={e=>setQ(e.target.value)} onKeyDown={onKeyDown}
            placeholder="Search pages, leads, reps, settings…"/>
          <span className="cmdk-esc">ESC</span>
        </div>
        <div className="cmdk-results">
          {flat.length===0 && <div className="cmdk-empty">No matches{ql?` for “${q}”`:''}</div>}
          {groups.map(([name,arr])=>(
            <div key={name} className="cmdk-group">
              <div className="cmdk-group-label">{name}</div>
              {arr.map((it,i)=>{
                const active=flat[0]===it;
                if(it.lead){
                  const l=it.lead;
                  const loc=leadLocation(l,config);
                  const dups=(dupIndex&&dupIndex[leadKey(l)])||null;
                  const dupCount=dups?dups.length:0;
                  const emails=(l.emails||[]).filter(Boolean);
                  const camps=(l.campaigns||[]).filter(Boolean);
                  const chUrl=channelUrl(l), clUrl=closeLeadUrl(l);
                  return (
                    <div key={i} className={`cmdk-item cmdk-lead${active?' cmdk-active':''}`} onClick={it.run}>
                      <div className="cmdk-lead-av">{avatarLetter(l.channelName)}</div>
                      <div className="cmdk-lead-main">
                        <div className="cmdk-lead-name">{l.channelName}
                          <span className="cmdk-lead-plat">{PLATFORM_ICON[l.platform]||''} {l.platform}</span>
                          {l.archived && <span className="cmdk-loc cmdk-loc-arch">🗄 Archived</span>}
                        </div>
                        {/* WHERE IT LIVES comes first — the point of a search hit is
                            knowing which tab to open to work the lead. */}
                        <div className="cmdk-lead-where">
                          <span className="cmdk-loc">📍 {loc.label}</span>
                          <span>{l.assignedTo?('@'+l.assignedTo):'Unassigned'}</span>
                          {l.scrapedBy && l.scrapedBy!==l.assignedTo && <span>· sourced by {l.scrapedBy}</span>}
                          {dupCount>1 && <span className="cmdk-loc cmdk-loc-dup">⧉ {dupCount} copies</span>}
                        </div>
                        <div className="cmdk-lead-meta">
                          {l.niche||'—'} · {l.followers||'—'} followers
                          {leadOrigin(l)==='Fresh'?' · Fresh':' · Imported'}
                          {isInClose(l)?' · on Close':''}
                          {l.dateAssigned?` · assigned ${l.dateAssigned}`:''}
                          {l.lastContactDate?` · last contact ${l.lastContactDate}`:''}
                        </div>
                        <div className="cmdk-lead-meta">
                          {emails.length?`✉ ${emails.slice(0,2).join(', ')}${emails.length>2?` +${emails.length-2}`:''}`:'✉ no email'}
                          {isAdmin && leadNeedsQA(l,config) ? ` · QA: ${leadQA(l)}` : ''}
                        </div>
                        {(l.tags||[]).length+camps.length>0 && <div className="cmdk-lead-tags">
                          {l.tags.slice(0,4).map(t=>{ const c=TAG_COLORS[t]||{bg:'#F0F2F5',color:'#68737D'}; return <span key={t} style={{background:c.bg,color:c.color}}>{t==='HT'?'⚡ HT':t}</span>; })}
                          {camps.slice(0,3).map(c=>{ const cd=(config.campaigns||[]).find(x=>x.id===c); return <span key={'c'+c} style={{background:'var(--bg)',color:cd?cd.color:'var(--text-dim)'}}>◆ {cd?cd.label:c}</span>; })}
                        </div>}
                        {l.note && <div className="cmdk-lead-note">📝 {String(l.note).slice(0,110)}{String(l.note).length>110?'…':''}</div>}
                      </div>
                      <div className="cmdk-lead-actions">
                        <span className="cmdk-kind">Open ↵</span>
                        <div className="cmdk-links">
                          {chUrl && <a className="cmdk-goto" href={chUrl} target="_blank" rel="noreferrer"
                            title={chUrl} onClick={e=>e.stopPropagation()}>
                            {PLATFORM_ICON[l.platform]||'▶'} Channel ↗</a>}
                          {clUrl
                            ? <a className="cmdk-goto cmdk-goto-close" href={clUrl} target="_blank" rel="noreferrer"
                                title="Open this lead in Close.io" onClick={e=>e.stopPropagation()}>☁ Close ↗</a>
                            : isInClose(l) && <span className="cmdk-goto cmdk-goto-off"
                                title="This channel is on Close, but its Close id hasn't been resolved yet — open the Contacted tab and the dashboard will backfill it.">☁ on Close</span>}
                        </div>
                        {!l.archived && <button type="button" className="cmdk-goto"
                          title={`Open ${loc.label} to work this lead`}
                          onClick={e=>{e.stopPropagation();onNavigate(loc.tab);onClose();}}>Go to {loc.label} →</button>}
                      </div>
                    </div>
                  );
                }
                return (
                  <div key={i} className={`cmdk-item${active?' cmdk-active':''}`} onClick={it.run}>
                    <span className="cmdk-icon">{it.icon}</span>
                    <span className="cmdk-label">{it.label}{it.sub&&<span className="cmdk-sub"> — {it.sub}</span>}</span>
                    <span className="cmdk-kind">{it.kind}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div className="cmdk-foot"><b>Enter</b> to open first result · <b>Esc</b> to close</div>
      </div>
    </div>
  );
}

// ─── AGENCY VIEW ──────────────────────────────────────────
// Per-rep "agency folders": when a rep closes an agency, they create a folder
// named after it and drop the relevant leads in. Folders are owned by the
// logged-in user (admins see everyone's). Membership is stored by stable
// leadKey, and the whole set is persisted to localStorage, so folders survive
// reloads even though the in-memory leads do not.
function AgencyView({agencies,setAgencies,leads,config,currentUser,isAdmin,addToast,onImportSheet}) {
  const myName=currentUser?currentUser.name:'';
  const [newName,setNewName]=useState('');
  const [sheetUrl,setSheetUrl]=useState('');
  const [importing,setImporting]=useState(false);
  const visible=isAdmin?agencies:agencies.filter(a=>a.owner===myName);

  // Fetch + parse the sheet tab named exactly like a folder. Throws if the tab
  // is missing/empty so callers can report it.
  async function fetchFolderLeads(id, f, idBase){
    const {headers,rows}=await gsFetchTableByName(id, f.name);
    const data=(rows||[]).filter(r=>r.some(c=>String(c).trim()));
    if(!headers.length || !data.length) throw new Error('empty tab');
    const defaultRep=(config.salesReps||[]).includes(f.owner)?f.owner:null;
    const newLeads=gsRowsToLeads(data, gsAutoMap(headers), idBase||Date.now(), defaultRep);
    if(!newLeads.length) throw new Error('no leads');
    return newLeads;
  }

  // Bulk import: every visible folder pulls its matching tab. Tabs with no
  // matching folder are ignored; folders with no matching tab are reported.
  async function importFromSheets(){
    const id=gsExtractId(sheetUrl.trim());
    if(!id){ addToast('Paste a valid Google Sheets URL','error'); return; }
    if(!visible.length){ addToast('Create an agency folder first, then import','info'); return; }
    setImporting(true);
    let added=0, matched=0, idx=0; const misses=[];
    for(const f of visible){
      try{
        const newLeads=await fetchFolderLeads(id, f, Date.now()+(idx++)*100000);
        if(onImportSheet) onImportSheet(f.id, newLeads);
        added+=newLeads.length; matched++;
      }catch(e){ misses.push(f.name); }
    }
    setImporting(false);
    if(matched) addToast(`Imported ${added} lead(s) into ${matched} folder(s)${misses.length?` · no matching tab: ${misses.join(', ')}`:''}`,'success');
    else addToast(`No matching tabs found. Name a sheet tab exactly like a folder${misses.length?` (tried: ${misses.join(', ')})`:''}.`,'error');
  }

  // Import a single folder's tab (the per-folder button).
  async function importOneFolder(f){
    const id=gsExtractId(sheetUrl.trim());
    if(!id){ addToast('Paste a Google Sheets URL in the import box above first','error'); return; }
    setImporting(true);
    try{
      const newLeads=await fetchFolderLeads(id, f);
      if(onImportSheet) onImportSheet(f.id, newLeads);
      addToast(`Imported ${newLeads.length} lead(s) into "${f.name}"`,'success');
    }catch(e){ addToast(`No matching tab "${f.name}" found in that sheet`,'error'); }
    finally{ setImporting(false); }
  }

  function createFolder(){
    const n=newName.trim();
    if(!n){ addToast('Enter an agency name','error'); return; }
    if(agencies.some(a=>a.owner===myName && (a.name||'').toLowerCase()===n.toLowerCase())){ addToast('You already have a folder with that name','error'); return; }
    const id='ag_'+Date.now()+'_'+Math.floor(Math.random()*1e6);
    setAgencies(a=>[...a,{id,name:n,owner:myName,leadKeys:[],createdAt:new Date().toISOString()}]);
    setNewName(''); addToast(`Agency folder "${n}" created`,'success');
  }
  function updateFolder(id,patch){ setAgencies(a=>a.map(f=>f.id===id?{...f,...patch}:f)); }
  function deleteFolder(id){ const f=agencies.find(x=>x.id===id); setAgencies(a=>a.filter(x=>x.id!==id)); if(f) addToast(`Deleted agency "${f.name}"`,'error'); }

  return (
    <div className="home-content">
      <div className="card">
        <div className="card-header"><div className="card-title">🏢 Agency Folders</div></div>
        <div className="card-body" style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
          <input value={newName} onChange={e=>setNewName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')createFolder();}}
            placeholder="New agency name (e.g. Acme Media)"
            style={{padding:'7px 10px',border:'1px solid var(--border)',borderRadius:8,fontSize:13,background:'var(--bg)',color:'var(--text)',minWidth:240}}/>
          <button className="btn btn-primary btn-sm" onClick={createFolder}>＋ Add Agency Folder</button>
          <span style={{fontSize:12,color:'var(--text-dim)',marginLeft:'auto'}}>
            {isAdmin?'Admin view — showing every rep’s agencies':`Signed in as ${myName} — these folders are yours`}
          </span>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><div className="card-title">📥 Bulk Import from Google Sheets</div></div>
        <div className="card-body" style={{display:'flex',flexDirection:'column',gap:8}}>
          <div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
            <input value={sheetUrl} onChange={e=>setSheetUrl(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!importing)importFromSheets();}}
              placeholder="Paste a public Google Sheets URL"
              style={{padding:'7px 10px',border:'1px solid var(--border)',borderRadius:8,fontSize:13,background:'var(--bg)',color:'var(--text)',flex:1,minWidth:260}}/>
            <button className="btn btn-primary btn-sm" disabled={importing} onClick={importFromSheets}>{importing?'Importing…':'⇪ Import by Tab Name'}</button>
          </div>
          <div style={{fontSize:12,color:'var(--text-dim)'}}>
            Name each tab in the sheet exactly like one of your agency folders below. Every tab whose name
            matches a folder is imported straight into that folder. (Tab names must match the folder name — spaces and capitalization included.)
            The sheet must be shared as “Anyone with the link can view.”
          </div>
        </div>
      </div>

      {visible.length===0 &&
        <div className="card"><div className="card-body" style={{textAlign:'center',color:'var(--text-dim)',padding:'40px 24px'}}>
          <div style={{fontSize:30,marginBottom:6}}>🏢</div>
          <div style={{fontWeight:700,color:'var(--text)'}}>No agency folders yet</div>
          <div style={{marginTop:4}}>Closed an agency? Add a folder above and drop its leads in.</div>
        </div></div>}
      {visible.map(f=>(
        <AgencyFolder key={f.id} folder={f} leads={leads} config={config} isAdmin={isAdmin}
          canEdit={isAdmin||f.owner===myName} onUpdate={updateFolder} onDelete={deleteFolder} addToast={addToast}
          onImportTab={()=>importOneFolder(f)} importing={importing} sheetReady={!!sheetUrl.trim()}/>
      ))}
    </div>
  );
}

function AgencyFolder({folder,leads,config,isAdmin,canEdit,onUpdate,onDelete,addToast,onImportTab,importing,sheetReady}) {
  const [open,setOpen]=useState(false);   // collapsed by default — click the header to open
  const [renaming,setRenaming]=useState(false);
  const [nameDraft,setNameDraft]=useState(folder.name);
  const [pick,setPick]=useState('');
  const campColorMap={}; (config.campaigns||[]).forEach(c=>campColorMap[c.id]=c.color);
  const keys=folder.leadKeys||[];
  const members=leads.filter(l=>leadKey(l) && keys.includes(leadKey(l)));
  // Candidate leads to add: the owner's own leads not already in the folder
  // (falls back to all leads for an admin whose name isn't a sales rep).
  const ownerLeads=leads.filter(l=>leadKey(l) && !keys.includes(leadKey(l)) && l.assignedTo===folder.owner);
  const candidates=(ownerLeads.length||!isAdmin)?ownerLeads:leads.filter(l=>leadKey(l) && !keys.includes(leadKey(l)));

  function addLead(){ if(!pick||keys.includes(pick)) return; onUpdate(folder.id,{leadKeys:[...keys,pick]}); setPick(''); addToast('Lead added to agency','success'); }
  function removeLead(l){ onUpdate(folder.id,{leadKeys:keys.filter(k=>k!==leadKey(l))}); }
  function saveName(){ const n=nameDraft.trim(); if(!n){ setNameDraft(folder.name); setRenaming(false); return; } onUpdate(folder.id,{name:n}); setRenaming(false); }

  return (
    <div className="card" style={{borderLeft:'3px solid var(--accent)'}}>
      <div className="card-header" style={{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}}>
        <div className="card-title" style={{display:'flex',alignItems:'center',gap:8,cursor:renaming?'default':'pointer',userSelect:'none'}}
          onClick={()=>{ if(!renaming) setOpen(o=>!o); }}
          title={renaming?undefined:(open?'Click to collapse':'Click to open folder')}>
          <span style={{fontSize:11,color:'var(--text-dim)',width:10,display:'inline-block',transition:'transform .15s',transform:open?'rotate(90deg)':'none'}}>▶</span>
          <span>{open?'📂':'🗂'}</span>
          {renaming
            ? <input value={nameDraft} autoFocus onClick={e=>e.stopPropagation()} onChange={e=>setNameDraft(e.target.value)}
                onKeyDown={e=>{if(e.key==='Enter')saveName();if(e.key==='Escape'){setNameDraft(folder.name);setRenaming(false);}}}
                style={{padding:'4px 8px',border:'1px solid var(--border)',borderRadius:6,fontSize:14,background:'var(--bg)',color:'var(--text)'}}/>
            : <span>{folder.name}</span>}
          <span style={{fontSize:11,fontWeight:500,color:'var(--text-dim)'}}>· {members.length} lead{members.length!==1?'s':''}</span>
          {isAdmin && <span style={{fontSize:10,fontWeight:700,color:'var(--accent)',background:'var(--accent-light)',padding:'2px 7px',borderRadius:20}}>@{folder.owner}</span>}
        </div>
        {canEdit && <div style={{marginLeft:'auto',display:'flex',gap:6}}>
          <button className="btn btn-outline btn-xs" disabled={importing||!sheetReady}
            title={sheetReady?`Import the sheet tab named "${folder.name}" into this folder`:'Paste a Google Sheets URL in the import box above first'}
            onClick={onImportTab}>⇪ Import tab</button>
          {renaming
            ? <button className="btn btn-primary btn-xs" onClick={saveName}>Save</button>
            : <button className="btn btn-ghost btn-xs" onClick={()=>{setNameDraft(folder.name);setRenaming(true);}}>✎ Rename</button>}
          <button className="btn btn-ghost btn-xs" title="Delete this agency folder" onClick={()=>onDelete(folder.id)}>🗑 Delete</button>
        </div>}
      </div>
      {open && <div className="card-body" style={{padding:0,overflowX:'auto'}}>
        {canEdit && <div style={{display:'flex',gap:8,alignItems:'center',padding:'10px 14px',borderBottom:'1px solid var(--border)',flexWrap:'wrap'}}>
          <select value={pick} onChange={e=>setPick(e.target.value)}
            style={{padding:'6px 8px',border:'1px solid var(--border)',borderRadius:8,fontSize:12,background:'var(--bg)',color:'var(--text)',minWidth:220,maxWidth:360}}>
            <option value="">{candidates.length?'Select a lead to add…':'No leads available to add'}</option>
            {candidates.map(l=><option key={leadKey(l)} value={leadKey(l)}>{l.channelName}{l.assignedTo?` · @${l.assignedTo}`:''}{(l.campaigns||[]).length?` · ${l.campaigns.join('/')}`:''}</option>)}
          </select>
          <button className="btn btn-outline btn-sm" disabled={!pick} onClick={addLead}>＋ Add Lead</button>
        </div>}
        <table className="kpi-table">
          <thead><tr>
            <th>Channel</th><th>Platform</th><th>Status</th><th>Campaign</th><th>Assigned</th><th>Email(s)</th>{canEdit&&<th className="no-print">Action</th>}
          </tr></thead>
          <tbody>
            {members.length===0 && <tr><td colSpan={canEdit?7:6} style={{textAlign:'center',padding:24,color:'var(--text-dim)'}}>No leads in this agency yet.</td></tr>}
            {members.map(l=>(
              <tr key={l.id}>
                <td style={{fontWeight:600}}>{l.channelName}</td>
                <td style={{whiteSpace:'nowrap'}}>{PLATFORM_ICON[l.platform]||''} {l.platform}</td>
                <td>{(l.tags||[]).length?l.tags.map(t=><TagBadge key={t} tag={t}/>):<span style={{color:'var(--text-dim)'}}>—</span>}</td>
                <td style={{whiteSpace:'nowrap'}}>{(l.campaigns||[]).map(c=><span key={c} style={{color:campColorMap[c]||'var(--accent)',fontWeight:700,marginRight:4}}>● {c}</span>)}{(l.campaigns||[]).length?'':'—'}</td>
                <td>{l.assignedTo||<span style={{color:'var(--text-dim)'}}>—</span>}</td>
                <td style={{fontSize:12}}>{(l.emails||[]).join(', ')||'—'}</td>
                {canEdit&&<td className="no-print"><button className="btn btn-ghost btn-xs" title="Remove from this agency" onClick={()=>removeLead(l)}>✕ Remove</button></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
    </div>
  );
}

// ─── APP ──────────────────────────────────────────────────
function App() {
  const [tab,setTab]=useState('home');
  const [leads,setLeads]=useState(SAMPLE_LEADS);
  const [leadsReady,setLeadsReady]=useState(false);   // Supabase leads loaded
  const supabaseHadLeadsRef=useRef(false);
  const leadsSyncRef=useRef({});                       // {id: JSON} last synced
  // PERF: memoize stableStringify per lead OBJECT. Leads are immutable (every edit
  // makes a new object via {...l}), so a given reference always serializes the same.
  // Without this, the persist diff (every add/edit) AND the 30s cross-user poll each
  // re-stringified ALL ~50k leads — the main cause of "adding a lead is laggy". Keyed
  // by object identity in a WeakMap, so unchanged leads are a cache hit (instant) and
  // only the handful that actually changed get serialized; stale entries auto-GC.
  const leadStrCacheRef=useRef(typeof WeakMap!=='undefined'?new WeakMap():null);
  const sstr=(l)=>{ const c=leadStrCacheRef.current; if(!c||!l||typeof l!=='object') return stableStringify(l); let s=c.get(l); if(s===undefined){ s=stableStringify(l); c.set(l,s); } return s; };
  const leadVersionsRef=useRef({});                    // {id: DB version} — base for optimistic-concurrency writes
  const leadsCursorRef=useRef(null);                   // max updated_at seen — the 30s poll fetches only rows changed AFTER this (incremental), so it stops re-downloading the whole table every tick
  const [syncRetryTick,setSyncRetryTick]=useState(0);  // bumped to re-attempt a save that failed on the network/RPC
  const saveFailingRef=useRef(false);                  // true while a lead save is failing (so we can guard reloads)
  const saveFailToastRef=useRef(0);                    // throttles the "couldn't save" toast
  // {id: ms} when each lead was last changed locally. The 15s poll compares this
  // against the moment its OWN fetch started: if a lead was edited while that
  // fetch was in flight, the response is stale for that lead and must not win.
  // Without this, tagging Pending→Potential could be silently reverted (and the
  // revert then written back), because the lead is already marked "synced" by the
  // time the stale response lands.
  const writeStampRef=useRef({});
  const [importWarn,setImportWarn]=useState(null);   // rows an import flagged as recently contacted
  // Lightweight set of ARCHIVED channel keys (leadKey strings only — not the
  // full objects, so it stays cheap at scale). Lets the scraper + imports still
  // skip channels that were archived, so archived leads don't silently resurface
  // as "fresh" just because they're no longer in the active in-memory set.
  const archivedKeysRef=useRef(new Set());
  const [history,setHistory]=useState(SAMPLE_HISTORY);
  const [toasts,setToasts]=useState([]);
  const toastSeqRef=useRef(0);   // guarantees a unique id per toast (Date.now() collided)
  const [config,setConfig]=useState(DEFAULT_CONFIG);
  const [showSettings,setShowSettings]=useState(false);
  const [activeRep,setActiveRep]=useState(()=>localStorage.getItem('activeRep')||null);
  const [showRepSelect,setShowRepSelect]=useState(false);
  // ── Back navigation: remember where you were so a Back button can return to the
  // most recent view. Tracks the full nav state (tab + active rep + rep-select).
  const navStack=useRef([]);
  const lastNav=useRef({tab,activeRep,showRepSelect});
  const backingRef=useRef(false);
  const [canBack,setCanBack]=useState(false);
  const [tourOpen,setTourOpen]=useState(false);
  useEffect(()=>{
    const cur={tab,activeRep,showRepSelect};
    const p=lastNav.current;
    if(p.tab!==cur.tab || p.activeRep!==cur.activeRep || p.showRepSelect!==cur.showRepSelect){
      // Record the view we just LEFT (unless this change was itself a Back).
      if(!backingRef.current){ navStack.current.push(p); if(navStack.current.length>60) navStack.current.shift(); }
      backingRef.current=false; lastNav.current=cur; setCanBack(navStack.current.length>0);
    }
  },[tab,activeRep,showRepSelect]);
  function goBack(){
    if(!navStack.current.length) return;
    const prev=navStack.current.pop();
    backingRef.current=true;   // so the effect above doesn't re-record this as a forward nav
    setShowRepSelect(prev.showRepSelect); setActiveRep(prev.activeRep); setTab(prev.tab);
    setCanBack(navStack.current.length>0);
  }
  const [darkMode,setDarkMode]=useState(()=>localStorage.getItem('darkMode')==='true');
  const [currentUser,setCurrentUser]=useState(()=>{ try{return JSON.parse(localStorage.getItem('currentUser')||'null');}catch(e){return null;} });
  // Stamp error reports with who's signed in.
  useEffect(()=>{ ERR_USER = currentUser||null; },[currentUser]);
  // ── Live presence ──────────────────────────────────────────
  // Heartbeat every 25s (proves the tab is open) + track real activity
  // (mouse/keyboard) so we can tell Active vs Idle vs Away. Poll the shared
  // `presence` table every 15s to render who's online and toast new logins.
  const [onlineUsers,setOnlineUsers]=useState([]);
  // What screen the current user is on — written into the heartbeat so Who's-online
  // can show it. A ref (not state) so the heartbeat reads the latest without
  // re-subscribing; beatRef lets the nav effect push an immediate update on move.
  const activityRef=useRef('Home');
  const beatRef=useRef(()=>{});
  useEffect(()=>{
    if(!SB || !currentUser){ setOnlineUsers([]); return; }
    const me=currentUser.name, role=currentUser.role||'';
    let lastActive=Date.now();
    const bump=()=>{ lastActive=Date.now(); };
    const acts=['mousemove','mousedown','keydown','scroll','touchstart'];
    acts.forEach(ev=>window.addEventListener(ev,bump,{passive:true}));
    const beat=()=>{ try{ SB.from('presence').upsert({name:me,role,last_seen:new Date().toISOString(),last_active:new Date(lastActive).toISOString(),activity:activityRef.current||'',updated_at:new Date().toISOString()},{onConflict:'name'}).then(()=>{},()=>{}); }catch(e){} };
    beatRef.current=beat;
    beat();
    const hb=setInterval(beat,25000);
    const seen={cur:null};   // null until first poll, so we don't toast everyone on load
    const poll=()=>{ try{ SB.from('presence').select('name,role,last_seen,last_active,activity').then(({data,error})=>{
      if(error||!data) return;
      const now=Date.now();
      const online=data.filter(u=> now-new Date(u.last_seen).getTime() < 90000)
                       .sort((a,b)=> a.name===me?-1 : (b.name===me?1 : String(a.name).localeCompare(String(b.name))));
      const names=new Set(online.map(u=>u.name));
      if(seen.cur){ online.forEach(u=>{ if(u.name!==me && !seen.cur.has(u.name)) addToast(`🟢 ${u.name} just logged in`,'info'); }); }
      seen.cur=names;
      setOnlineUsers(online);
    },()=>{}); }catch(e){} };
    poll();
    const pl=setInterval(poll,15000);
    // Best-effort: on tab close, push last_seen into the past so we drop off fast.
    const bye=()=>{ try{ SB.from('presence').update({last_seen:new Date(Date.now()-3600000).toISOString()}).eq('name',me).then(()=>{},()=>{}); }catch(e){} };
    window.addEventListener('beforeunload',bye);
    return ()=>{ clearInterval(hb); clearInterval(pl); acts.forEach(ev=>window.removeEventListener(ev,bump)); window.removeEventListener('beforeunload',bye); };
  },[currentUser]);
  // Keep the presence "activity" fresh: recompute the screen label whenever the
  // user navigates and push it right away (don't wait up to 25s for the next beat).
  useEffect(()=>{
    activityRef.current = viewLabel(tab, activeRep, showRepSelect, config);
    if(beatRef.current) beatRef.current();
  },[tab, activeRep, showRepSelect, config&&config.campaigns]);
  // Agency folders (per-rep). Persisted to localStorage — membership is by
  // stable leadKey, so folders survive reloads even though leads are in-memory.
  const [agencies,setAgencies]=useState(()=>{ try{return JSON.parse(localStorage.getItem('agencies')||'[]');}catch(e){return [];} });
  const [showChangePw,setShowChangePw]=useState(false);
  const [showProfile,setShowProfile]=useState(false);
  const [showAdminReset,setShowAdminReset]=useState(false);
  const [profileTick,setProfileTick]=useState(0);  // bumped once Supabase profiles load
  const [replies,setReplies]=useState(()=>(typeof SAMPLE_REPLIES!=='undefined'?SAMPLE_REPLIES:[]).map(normalizeReply));
  const [showBell,setShowBell]=useState(false);
  const [repliesLoading,setRepliesLoading]=useState(false);
  const [bellScope,setBellScope]=useState('mine'); // admins can flip to 'all' to see everyone's
  const [bellRange,setBellRange]=useState('recent'); // 'recent' = latest few; '7d' = full last-7-days history
  // SmartReach-send alerts for ADMINS: every time a rep pushes leads to SmartReach
  // it's logged to activity_log ("SmartReach: N → campaign (rep)"); admins poll
  // those so it shows on the 🔔 bell. Reps don't need this, so it stays empty for them.
  const [srSends,setSrSends]=useState([]);
  const [navCollapsed,setNavCollapsed]=useState(()=>{ try{ return localStorage.getItem('navCollapsed')!=='0'; }catch(e){ return true; } });
  useEffect(()=>{ try{ localStorage.setItem('navCollapsed',navCollapsed?'1':'0'); }catch(e){} },[navCollapsed]);
  const [leaves,setLeaves]=useState([]);
  // SmartReach invalid-email prospects (Email Errors tab) + last sync state.
  const [autoEmailVer,setAutoEmailVer]=useState(0);   // bumps when AUTO_EMAIL_STATUS reloads
  useEffect(()=>{
    if(!SB) return;
    SB.from('email_validations').select('email,status,sub,checked_at').neq('status','valid').limit(20000)
      .then(({data,error})=>{ if(error||!data) return; const m={}; data.forEach(r=>{ m[String(r.email).toLowerCase()]={status:String(r.status).toLowerCase(),sub:String(r.sub||'').toLowerCase(),checked_at:r.checked_at}; }); AUTO_EMAIL_STATUS=m; setAutoEmailVer(v=>v+1); })
      .catch(()=>{});
    SB.from('blocked_emails').select('email').limit(50000)
      .then(({data,error})=>{ if(error||!data) return; BLOCKED_EMAILS=new Set(data.map(r=>String(r.email).toLowerCase())); }).catch(()=>{});
  },[]);
  const [emailErrRows,setEmailErrRows]=useState([]);
  const [emailErrSync,setEmailErrSync]=useState(null);
  const [wonSync,setWonSync]=useState(null);
  const [wonBusy,setWonBusy]=useState(false);
  const loadEmailErrors=React.useCallback(()=>{
    if(!SB) return;
    SB.from('smartreach_email_errors').select('*').eq('still_flagged',true).order('rep',{ascending:true}).limit(5000)
      .then(({data,error})=>{ if(!error&&data) setEmailErrRows(data); }).catch(()=>{});
    SB.from('smartreach_sync_state').select('status,finished_at,flagged').eq('id',1).maybeSingle()
      .then(({data})=>{ if(data) setEmailErrSync(data); }).catch(()=>{});
    SB.from('won_sync_state').select('finished_at,won_opps,matched,status').eq('id',1).maybeSingle()
      .then(({data})=>{ if(data) setWonSync(data); }).catch(()=>{});
  },[]);
  useEffect(()=>{ loadEmailErrors(); },[loadEmailErrors]);
  // Load leaves on mount, then re-poll every 60s so the admin's pending-leave
  // badge picks up newly-submitted requests without a page reload. The server is
  // source of truth, so this safely reconciles any optimistic local updates.
  useEffect(()=>{ if(!SB) return; loadLeavesFromSupabase().then(setLeaves);
    const t=setInterval(()=>loadLeavesFromSupabase().then(setLeaves),60000);
    return ()=>clearInterval(t); },[]);
  const [sessions,setSessions]=useState([]);
  const sessionIdRef=useRef(null);
  useEffect(()=>{ if(SB) loadSessionsFromSupabase().then(setSessions); },[]);
  const [kb,setKb]=useState([]);
  useEffect(()=>{ if(SB) loadKbFromSupabase().then(setKb); },[]);
  function addKb(link){
    if(!SB){ addToast('Backend unavailable','error'); return; }
    const row={ title:(link.title||'').trim(), description:(link.description||'').trim(), url:(link.url||'').trim(), category:(link.category||'General').trim()||'General' };
    if(!row.title||!row.url) return;
    if(!/^https?:\/\//i.test(row.url)) row.url='https://'+row.url;
    SB.from('kb_links').insert(row).select().then(({data,error})=>{ if(error){ addToast('Could not add link: '+error.message,'error'); return; } const saved=(data&&data[0])||row; setKb(k=>[...k,saved]); addToast('Knowledge base link added','success'); });
  }
  function deleteKb(item){
    if(!SB) return; if(!window.confirm(`Remove “${item.title}” from the knowledge base?`)) return;
    SB.from('kb_links').delete().eq('id',item.id).then(({error})=>{ if(error){ addToast('Delete failed','error'); return; } setKb(k=>k.filter(x=>x.id!==item.id)); addToast('Link removed','info'); });
  }
  // Knowledge-base ARTICLES (live in Supabase; admins can edit/add/delete).
  const [kbArticles,setKbArticles]=useState([]);
  useEffect(()=>{ loadOrSeedKbArticles().then(setKbArticles); },[]);
  function saveArticle(a){
    if(!isAdmin){ addToast('Only admins can edit articles','error'); return; }
    const isNew=!kbArticles.some(x=>x.id===a.id);
    const row={ ...a, sort_order: isNew?kbArticles.length:(kbArticles.find(x=>x.id===a.id)||{}).sort_order||0 };
    setKbArticles(arr=> isNew ? [...arr, row] : arr.map(x=>x.id===a.id?{...x,...row}:x));
    upsertKbArticleToSupabase(row).then(r=>{ if(!r.ok) addToast('Save failed','error'); else addToast(isNew?'Article added':'Article saved','success'); });
  }
  function deleteArticle(id){
    if(!isAdmin){ addToast('Only admins can delete articles','error'); return; }
    const a=kbArticles.find(x=>x.id===id); if(!a) return;
    if(!window.confirm(`Delete the article “${a.title}”? This cannot be undone.`)) return;
    setKbArticles(arr=>arr.filter(x=>x.id!==id));
    deleteKbArticleFromSupabase(id).then(r=>{ if(!r.ok) addToast('Delete failed','error'); else addToast('Article deleted','info'); });
  }
  // Remove a tool from the KB launchpad. Tools live in config.kbTools (an
  // app_config override, seeded from the KB_TOOLS constant on first delete), so
  // the removal persists for the whole team through the normal config save.
  function deleteKbTool(name){
    if(!isAdmin){ addToast('Only admins can remove tools','error'); return; }
    const current=config.kbTools||(typeof KB_TOOLS!=='undefined'?KB_TOOLS:[]);
    const tool=current.find(t=>t.name===name); if(!tool) return;
    if(!window.confirm(`Remove “${name}” from the Tools launchpad? You can ask an admin to add it back later.`)) return;
    const next=current.filter(t=>t.name!==name);
    applyConfig({...config, kbTools:next});
    addToast(`“${name}” removed from Tools`,'info');
  }
  // Auto attendance: a login session is created when a user signs in (resumed on
  // reload within 30 min), last_seen is heartbeat-updated while the tab is open,
  // and logout_at is set on sign-out / tab close. No manual buttons.
  useEffect(()=>{
    if(!SB || !currentUser) return;
    let cancelled=false; const KEY='sessionInfo';
    const nowIso=()=>new Date().toISOString();
    function startNew(){
      SB.from('sessions').insert({name:currentUser.name,login_at:nowIso(),last_seen:nowIso()}).select().then(({data})=>{
        if(cancelled) return; const s=data&&data[0]; if(!s) return;
        sessionIdRef.current=s.id;
        try{ localStorage.setItem(KEY,JSON.stringify({id:s.id,name:currentUser.name,login_at:s.login_at,lastBeat:Date.now()})); }catch(e){}
        setSessions(a=>[s,...a.filter(x=>x.id!==s.id)]);
        postLeaveSheet({kind:'session',id:s.id,name:currentUser.name,login_at:s.login_at,logout_at:'',duration:''});
      });
    }
    let info=null; try{ info=JSON.parse(localStorage.getItem(KEY)||'null'); }catch(e){}
    if(info&&info.id&&info.name===currentUser.name&&(Date.now()-(info.lastBeat||0))<30*60*1000){ sessionIdRef.current=info.id; }
    else { startNew(); }
    const beat=setInterval(()=>{ const id=sessionIdRef.current; if(!id) return; const ls=nowIso();
      SB.from('sessions').update({last_seen:ls}).eq('id',id).then(()=>{});
      setSessions(a=>a.map(x=>x.id===id?{...x,last_seen:ls}:x));
      try{ const i=JSON.parse(localStorage.getItem(KEY)||'null')||{}; i.lastBeat=Date.now(); localStorage.setItem(KEY,JSON.stringify(i)); }catch(e){}
    },60000);
    function onUnload(){ const id=sessionIdRef.current; if(!id) return; try{ const i=JSON.parse(localStorage.getItem(KEY)||'null')||{}; const dur=i.login_at?fmtDuration((Date.now()-new Date(i.login_at).getTime())/1000):''; const wh=(config.leavesWebhook||'').trim(); if(wh&&navigator.sendBeacon) navigator.sendBeacon(wh,new Blob([JSON.stringify({kind:'session',id,name:currentUser.name,login_at:i.login_at||'',logout_at:nowIso(),duration:dur})],{type:'text/plain'})); }catch(e){} }
    window.addEventListener('beforeunload',onUnload);
    return ()=>{ cancelled=true; clearInterval(beat); window.removeEventListener('beforeunload',onUnload); };
  },[currentUser && currentUser.name]);
  function endSession(){
    try{
      const info=JSON.parse(localStorage.getItem('sessionInfo')||'null'); const id=sessionIdRef.current||(info&&info.id);
      if(id){ const ts=new Date().toISOString(); const dur=info&&info.login_at?fmtDuration((Date.now()-new Date(info.login_at).getTime())/1000):'';
        if(SB) SB.from('sessions').update({logout_at:ts,last_seen:ts}).eq('id',id).then(()=>{});
        setSessions(a=>a.map(x=>x.id===id?{...x,logout_at:ts,last_seen:ts}:x));
        postLeaveSheet({kind:'session',id,name:(info&&info.name)||(currentUser&&currentUser.name),login_at:(info&&info.login_at)||'',logout_at:ts,duration:dur});
      }
      localStorage.removeItem('sessionInfo'); sessionIdRef.current=null;
    }catch(e){}
  }
  const [showSearch,setShowSearch]=useState(false);
  const [searchLead,setSearchLead]=useState(null);
  const [closeSyncing,setCloseSyncing]=useState(false);
  const closeLoadedRef=useRef(false);
  const isAdmin=isAdminUser(currentUser);

  // Unseen-error badge for admins: poll the count of error_logs newer than the
  // last time this admin opened the Error Log, and clear it when they view it.
  const [errUnseen,setErrUnseen]=useState(0);
  useEffect(()=>{
    if(!SB || !isAdmin) return;
    let stop=false;
    function check(){
      let since=''; try{ since=localStorage.getItem('errLogSeen')||''; }catch(e){}
      let q=SB.from('error_logs').select('id',{count:'exact',head:true});
      if(since) q=q.gt('created_at',since);
      q.then(({count})=>{ if(!stop) setErrUnseen(count||0); }, ()=>{});
    }
    check();
    const iv=setInterval(check,60000);
    return ()=>{ stop=true; clearInterval(iv); };
  },[isAdmin]);
  useEffect(()=>{
    if(tab==='errors'){ try{ localStorage.setItem('errLogSeen',new Date().toISOString()); }catch(e){} setErrUnseen(0); }
  },[tab]);

  function login(u){ setCurrentUser(u); localStorage.setItem('currentUser',JSON.stringify(u)); addToast(`Welcome, ${u.name}`,'success'); }
  function logout(){ endSession(); setCurrentUser(null); localStorage.removeItem('currentUser'); setActiveRep(null); setTab('home'); }

  useEffect(()=>{
    function key(e){
      if((e.metaKey||e.ctrlKey)&&(e.key==='k'||e.key==='K')){ e.preventDefault(); setShowSearch(s=>!s); }
    }
    document.addEventListener('keydown',key);
    return()=>document.removeEventListener('keydown',key);
  },[]);

  useEffect(()=>{
    document.documentElement.setAttribute('data-dark', darkMode ? 'true' : '');
    if(!darkMode) document.documentElement.removeAttribute('data-dark');
    localStorage.setItem('darkMode',darkMode);
  },[darkMode]);

  useEffect(()=>{
    if(activeRep) localStorage.setItem('activeRep',activeRep);
    else localStorage.removeItem('activeRep');
  },[activeRep]);

  useEffect(()=>{ try{localStorage.setItem('agencies',JSON.stringify(agencies));}catch(e){} },[agencies]);

  // Dedup: an identical toast already on screen isn't stacked again — a bulk
  // action that hits the same message N times (e.g. "Only Mikka or an admin can
  // edit this lead" for each non-owned lead) shows it once, not a wall of toasts.
  function addToast(msg,type='info',ms=6000){const id=++toastSeqRef.current;setToasts(t=> t.some(x=>x.msg===msg && x.type===type) ? t : [...t,{id,msg,type}]);
    // Two-phase dismiss: after `ms` visible, flag it `exiting` so the CSS slide-out
    // animation plays, then remove it from the array once that animation finishes.
    setTimeout(()=>setToasts(t=>t.map(x=>x.id===id?{...x,exiting:true}:x)),ms);
    setTimeout(()=>setToasts(t=>t.filter(x=>x.id!==id)),ms+440);}
  function saveL(upd){
    const old=leads.find(l=>l.id===upd.id);
    // Employees may only edit leads that are unassigned or assigned to themselves.
    if(!isAdmin && old && old.assignedTo && old.assignedTo!==currentUser.name){
      addToast(`Only ${old.assignedTo} or an admin can edit this lead`,'error');
      return;
    }
    let updated={...upd};
    // A changed email invalidates the old ZeroBounce result (the auto-check table is
    // keyed by email, so the new address starts clean too).
    if(old && (old.emails||[]).join(',').toLowerCase()!==(updated.emails||[]).join(',').toLowerCase()
       && (updated.emailStatus===old.emailStatus)){ delete updated.emailStatus; delete updated.emailSub; delete updated.emailCheckedAt; }
    // Any lead with a rep must carry a dateAssigned, else it's invisible to the
    // date-based Home KPIs. Stamp today if a rep is set but the date is missing.
    if(updated.assignedTo && !updated.dateAssigned) updated.dateAssigned=ymdLocal(new Date());
    // The FIRST teammate a lead lands with is its scraper — they claimed and
    // qualified it into the pipeline (pool leads from the Make automation
    // included). Only fills a missing human scraper, so it's never overwritten
    // on reassignment: JC scrapes → handed to Mikka → still reads JC.
    if(updated.assignedTo && !humanScraper(updated)) updated.scrapedBy=updated.assignedTo;
    let stampedContact=false, requalified=false;
    if(old&&!old.tags.includes('Contacted')&&upd.tags.includes('Contacted')){
      updated.lastContactDate=ymdLocal(new Date());
      stampedContact=true;
    }
    // Qualifying a recycled lead (For Recycle → Potential): it's an already-worked
    // (Imported) lead, and re-engaging resets its recycle clock for the next cycle.
    if(old&&old.tags.includes('For Recycle')&&upd.tags.includes('Potential')){
      updated.imported=true;
      updated.lastContactDate=ymdLocal(new Date());
      requalified=true;
    }
    // Record what actually changed on the lead's own timeline (who + exactly when).
    const evs=diffHistory(old, updated, (currentUser&&currentUser.name)||'');
    if(evs.length) updated.history=pushHist(updated, evs);
    setLeads(ls=>ls.map(l=>l.id===updated.id?updated:l));
    // A QA-only change writes nothing to the shared activity log. That log feeds
    // the History tab, which reps can read — and QA is an admin-only marker, so
    // even a bare "Lead X updated" line would leak that we are reviewing them.
    // It still persists on the lead itself, so the marker survives normally.
    const QA_ONLY=['qaStatus','qaBy','qaAt'];
    const onlyQAChanged = !!old && !evs.length &&
      Object.keys({...old,...updated}).every(k=>QA_ONLY.includes(k) || stableStringify(old[k])===stableStringify(updated[k]));
    if(!onlyQAChanged) queueEditLog({old,updated,evs,stampedContact,requalified});
  }
  // A bulk action (the Apply bar) calls saveL once per selected lead, all in the
  // SAME tick. Logging each one separately meant a 12-lead tag wrote 12 history
  // rows — and Undo on any of them reverted exactly ONE lead, which reads as
  // "undo doesn't work". So same-tick edits are collected and flushed as ONE
  // entry whose undo payload covers every lead in the action.
  const editBatchRef=useRef(null);
  function queueEditLog(item){
    if(editBatchRef.current){ editBatchRef.current.push(item); return; }
    const batch=[item]; editBatchRef.current=batch;
    setTimeout(()=>{ editBatchRef.current=null; flushEditLog(batch); },0);
  }
  function flushEditLog(items){
    if(!items.length) return;
    // Only leads that actually changed are undoable — no-op saves get no payload.
    const changed=items.filter(i=>i.old && i.evs.length);
    const undo = changed.length
      ? {type:'revert', before:changed.map(i=>undoSnap(i.old)), after:changed.map(i=>undoSnap(i.updated))}
      : null;
    if(items.length===1){
      const i=items[0];
      logH('✏️',`Lead "${i.updated.channelName}" updated${i.evs.length?' — '+i.evs.map(histSentence).join('; '):''}`,undo);
    }else{
      // One line for the whole action: what changed (from the first changed lead,
      // since a bulk apply sets the same thing on all) + who it hit.
      const what=(changed[0]&&changed[0].evs.map(histSentence).join('; '))||'';
      const names=items.map(i=>i.updated.channelName).filter(Boolean);
      const list=names.length<=4?` (${names.join(', ')})`:` (${names.slice(0,3).join(', ')} +${names.length-3} more)`;
      logH('✏️',`Bulk: ${items.length} leads updated${what?' — '+what:''}${list}`,undo);
    }
    // Coalesced toasts — one summary instead of one per lead, so a 12-lead tag
    // doesn't stack a dozen overlapping toasts.
    const stamped=items.filter(i=>i.stampedContact), requal=items.filter(i=>i.requalified);
    if(stamped.length===1) addToast(`"${stamped[0].updated.channelName}" marked Contacted — date recorded`,'success');
    else if(stamped.length>1) addToast(`${stamped.length} leads marked Contacted — dates recorded`,'success');
    if(requal.length===1) addToast(`"${requal[0].updated.channelName}" re-qualified as Potential — recycle clock reset`,'success');
    else if(requal.length>1) addToast(`${requal.length} leads re-qualified as Potential — recycle clocks reset`,'success');
  }
  // A lead "belongs" to a rep if they scraped it or it's assigned to them.
  function ownsLead(l){ return !!l && (l.assignedTo===currentUser.name || l.scrapedBy===currentUser.name); }
  function delL(id){
    const l=leads.find(x=>x.id===id);
    // Reps may delete their OWN leads; admins may delete anything.
    if(!isAdmin && !ownsLead(l)){ addToast('You can only delete your own leads','error'); return; }
    setLeads(ls=>ls.filter(x=>x.id!==id));deleteLeadFromSupabase(id);logH('🗑',`Lead "${l?.channelName}" deleted`,l?{type:'undelete',leads:[l]}:null);addToast(`"${l?.channelName}" deleted`,'error');
  }
  function logH(icon,text,restore){
    const actor=(currentUser&&currentUser.name)||'';
    const localId=Date.now()+'_'+Math.floor(Math.random()*1e6);
    // `ts` is the raw ISO timestamp — the History timeline groups on it, so a
    // pre-formatted display string alone isn't enough.
    setHistory(h=>[{id:localId,icon,text,actor,ts:new Date().toISOString(),time:new Date().toLocaleString('en-CA',{hour12:false}).replace(',',''),restorable:!!restore,restore:restore||null},...h]);
    // Persist to the shared activity log, INCLUDING the undo payload — so undo
    // survives a reload and works for teammates, not just this browser session.
    // Capture the row id back onto the entry: without it, undoing an in-session
    // entry couldn't clear the stored payload, and the spent entry would offer
    // Undo again after a reload. Fire-and-forget so it never blocks the UI.
    //
    // CAP: an undelete/unarchive payload carries WHOLE leads, so "Clear ALL
    // leads" would try to store megabytes in one row (and every History load
    // would drag it down). Past the cap we keep the payload in memory only —
    // undo still works in this session, it just doesn't survive a reload — and
    // we say so rather than pretending the entry is undoable forever.
    let stored=restore||null, tooBig=false;
    try{ if(stored && JSON.stringify(stored).length>PAYLOAD_CAP_BYTES){ stored=null; tooBig=true; } }catch(e){ stored=null; }
    const dbText=text+(tooBig?' · (undo available this session only — too large to store)':'');
    try{ if(SB) SB.from('activity_log').insert({actor,icon,text:dbText,payload:stored}).select('id').then(res=>{
      const dbId=res&&res.data&&res.data[0]&&res.data[0].id;
      if(dbId) setHistory(h=>h.map(x=>x.id===localId?{...x,dbId}:x));
    },()=>{}); }catch(e){}
  }
  // Snapshot only the fields undo needs — not whole leads — so the log stays small.
  function undoSnap(l){
    return {id:l.id, channelName:l.channelName, tags:[...(l.tags||[])], campaigns:[...(l.campaigns||[])],
      assignedTo:l.assignedTo||null, dateAssigned:l.dateAssigned||null,
      lastContactDate:l.lastContactDate||null, contactDateManual:!!l.contactDateManual, note:l.note||''};
  }
  // Undo a delete recorded in history: re-add the removed lead(s) to the pool and
  // re-persist them to Supabase (dedup by id). Only "undelete" entries carry a
  // restore payload, so only those show a Restore button.
  // Mark an entry as used, in memory AND in the shared log, so it can't be undone
  // twice and teammates see it's spent.
  function markUndone(entry,suffix){
    setHistory(h=>h.map(x=>x.id===entry.id?{...x,restorable:false,restore:null,text:x.text+suffix}:x));
    try{
      if(SB && entry.dbId) SB.from('activity_log').update({payload:null,text:(entry.text||'')+suffix}).eq('id',entry.dbId).then(()=>{},()=>{});
    }catch(e){}
  }
  // Entries loaded from the shared log carry only a has_payload flag, so pull the
  // actual undo data on demand, then run the real undo.
  function restoreHistory(entry){
    if(!entry) return;
    if(!entry.restore && entry.dbId && SB){
      SB.from('activity_log').select('payload').eq('id',entry.dbId).limit(1)
        .then(({data})=>{
          const p=data&&data[0]&&data[0].payload;
          if(!p){ addToast('This action can no longer be undone','info'); setHistory(h=>h.map(x=>x.id===entry.id?{...x,restorable:false}:x)); return; }
          doRestore({...entry, restore:p});
        }, ()=>addToast('Couldn’t load the undo data','error'));
      return;
    }
    doRestore(entry);
  }
  function doRestore(entry){
    if(!entry||!entry.restore) return;
    const t=entry.restore.type;

    // ── Undo a lead CHANGE (tags / campaign / assignment / dates / note) ──
    // Only reverts leads that STILL match what this action set. If someone has
    // touched a lead since, undoing would silently wipe their newer work, so
    // those are skipped and reported rather than clobbered.
    if(t==='revert'){
      const before=(entry.restore.before||[]).filter(Boolean);
      const after={}; (entry.restore.after||[]).forEach(a=>{ if(a&&a.id!=null) after[String(a.id)]=a; });
      if(!before.length){ addToast('Nothing to undo','info'); return; }
      const cmp=o=>JSON.stringify({tags:[...(o.tags||[])].sort(),campaigns:[...(o.campaigns||[])].sort(),
        assignedTo:o.assignedTo||null,lastContactDate:o.lastContactDate||null,note:o.note||''});
      const byId={}; leads.forEach(l=>byId[String(l.id)]=l);
      const ok=[], changedSince=[], gone=[];
      before.forEach(b=>{
        const cur=byId[String(b.id)];
        if(!cur){ gone.push(b); return; }
        const exp=after[String(b.id)];
        if(exp && cmp(cur)!==cmp(exp)){ changedSince.push(cur); return; }   // someone edited it after this action
        ok.push(b);
      });
      if(!ok.length){
        addToast(changedSince.length
          ? `Can't undo — ${changedSince.length} lead(s) changed since this action`
          : `Can't undo — the lead(s) no longer exist`,'error');
        return;
      }
      const me=(currentUser&&currentUser.name)||'';
      const okById={}; ok.forEach(b=>okById[String(b.id)]=b);
      setLeads(ls=>ls.map(l=>{
        const b=okById[String(l.id)]; if(!b) return l;
        const next={...l, tags:[...(b.tags||[])], campaigns:[...(b.campaigns||[])],
          assignedTo:b.assignedTo||null, dateAssigned:b.dateAssigned||null,
          lastContactDate:b.lastContactDate||null, contactDateManual:!!b.contactDateManual, note:b.note||''};
        next.history=pushHist(l,[histEvent(me,'tag',{from:(l.tags||[]).join(', '),to:(b.tags||[]).join(', '),via:'undo'})]);
        return next;
      }));
      const skipped=changedSince.length+gone.length;
      markUndone(entry,` · ↩ undone${skipped?` (${skipped} skipped)`:''}`);
      logH('↩',`Undo: "${entry.text}" — ${ok.length} lead(s) reverted${skipped?` · ${skipped} skipped (changed since)`:''}`);
      addToast(`↩ Undid ${ok.length} lead change(s)${skipped?` · ${skipped} skipped — changed since`:''}`, skipped?'info':'success');
      return;
    }

    // ── Undo an IMPORT / scrape: remove the rows it added ──
    if(t==='unimport'){
      const ids=(entry.restore.ids||[]).map(String);
      const set=new Set(ids);
      const present=leads.filter(l=>set.has(String(l.id)));
      if(!present.length){ addToast('Those leads are already gone','info'); markUndone(entry,' · ↩ already gone'); return; }
      setLeads(ls=>ls.filter(l=>!set.has(String(l.id))));
      deleteLeadsFromSupabase(present.map(l=>l.id));
      markUndone(entry,' · ↩ undone');
      logH('↩',`Undo: removed ${present.length} imported lead(s)`,{type:'undelete',leads:present});
      addToast(`↩ Removed ${present.length} imported lead(s)`,'info');
      return;
    }

    // ── Undelete / unarchive (original behaviour) ──
    if(t!=='undelete'&&t!=='unarchive') return;
    const toRestore=(entry.restore.leads||[]).filter(Boolean);
    if(!toRestore.length){ addToast('Nothing to restore','info'); return; }
    setLeads(existing=>{ const have=new Set(existing.map(l=>String(l.id))); const add=toRestore.filter(l=>!have.has(String(l.id))); return [...add,...existing]; });
    // Undelete re-inserts rows; unarchive just flips the flag back to active.
    if(t==='unarchive'){ unarchiveLeadsInSupabase(toRestore.map(l=>l.id)); }
    else { try{ upsertLeadsToSupabase(toRestore); }catch(e){} }
    markUndone(entry,(t==='unarchive'?' · ↩ unarchived':' · ↩ restored'));
    addToast(`✓ Restored ${toRestore.length} lead(s)`,'success');
  }
  // Archiving: soft-remove selected leads from the active dashboard (recoverable
  // via History → Restore, or the Archive view). Reps may archive only their own.
  function archiveLeads(ids){
    if(!ids||!ids.length) return;
    let target=ids;
    if(!isAdmin){ const mine=new Set(leads.filter(ownsLead).map(l=>l.id)); target=ids.filter(id=>mine.has(id)); }
    if(!target.length){ addToast('You can only archive your own leads','error'); return; }
    const set=new Set(target); const archived=leads.filter(l=>set.has(l.id));
    setLeads(ls=>ls.filter(l=>!set.has(l.id)));
    archived.forEach(l=>{ const k=leadKey(l); if(k) archivedKeysRef.current.add(k); });
    archiveLeadsInSupabase(target);
    logH('🗄',`Archived ${target.length} lead(s)`,{type:'unarchive',leads:archived});
    addToast(`🗄 ${target.length} lead(s) archived`+(target.length<ids.length?` · ${ids.length-target.length} skipped (not yours)`:''),'info');
  }
  // Restore archived leads from the Archive view: flip them active + re-add to
  // the in-memory pool so they reappear immediately in Lead Management.
  function restoreArchived(leadObjs){
    const arr=(leadObjs||[]).filter(Boolean);
    if(!arr.length) return;
    setLeads(existing=>{ const have=new Set(existing.map(l=>String(l.id))); const add=arr.filter(l=>!have.has(String(l.id))); return [...add,...existing]; });
    arr.forEach(l=>{ const k=leadKey(l); if(k) archivedKeysRef.current.delete(k); });
    unarchiveLeadsInSupabase(arr.map(l=>l.id));
    logH('♻',`Restored ${arr.length} lead(s) from Archive`);
    addToast(`♻ Restored ${arr.length} lead(s) from Archive`,'success');
  }
  // Covers pool claims and bulk reassignment. Same rule as saveL: the first
  // teammate a lead lands with becomes its permanent scraper; an existing human
  // scraper is never overwritten, so only "Assigned To" changes after that.
  function bulkAssign(ids,rep){
    const me=(currentUser&&currentUser.name)||'';
    const idSet=new Set(ids.map(String));
    const before=leads.filter(l=>idSet.has(String(l.id))).map(undoSnap);
    const after=before.map(b=>({...b, assignedTo:rep||null, dateAssigned:ymdLocal(new Date())}));
    setLeads(ls=>ls.map(l=>{
      if(!ids.includes(l.id)) return l;
      const firstScrape=!humanScraper(l) && !!rep;
      const evs=[];
      if(firstScrape) evs.push(histEvent(rep,'scraped',{via:'pool claim'}));
      if((l.assignedTo||'')!==(rep||'')) evs.push(histEvent(me,'assigned',{from:l.assignedTo||'',to:rep||'',via:'bulk'}));
      const next={...l,assignedTo:rep,dateAssigned:ymdLocal(new Date()),scrapedBy:humanScraper(l)||rep||l.scrapedBy||null};
      next.history=pushHist(l,evs);
      return next;
    }));
    addToast(`${ids.length} leads assigned to ${rep}`,'success');
    logH('✅',`Bulk: ${ids.length} leads → ${rep}`, before.length?{type:'revert',before,after}:null);
  }
  // ZeroBounce email validation. Validates every email on the given leads via the
  // zerobounce-validate edge function (key stays server-side), then stamps each lead
  // with `emailStatus` (valid/invalid/catch-all/…) + `emailCheckedAt` so the table
  // can badge invalid ones. One credit per unique email — we confirm the count first.
  // Stamp ZeroBounce results ({email:{status,sub}}) onto the leads holding those
  // emails — same rule as validateEmails: a lead's status is its primary email's.
  function stampEmailStatus(map){
    const nowIso=new Date().toISOString();
    setLeads(ls=>ls.map(l=>{
      const es=((l.emails&&l.emails.length)?l.emails:[l.email]).map(e=>String(e||'').trim().toLowerCase()).filter(e=>e.includes('@'));
      const primary=es.find(e=>map[e]); if(!primary) return l;
      return {...l, emailStatus:map[primary].status, emailSub:map[primary].sub||'', emailCheckedAt:nowIso};
    }));
  }
  function validateEmails(targetLeads){
    if(!SB){ addToast('Not connected','error'); return; }
    const withEmail=(targetLeads||[]).filter(l=>l && ((l.emails&&l.emails.length)||l.email));
    const emails=[...new Set(withEmail.flatMap(l=>((l.emails&&l.emails.length)?l.emails:[l.email]).map(e=>String(e||'').trim().toLowerCase()).filter(e=>e.includes('@'))))];
    if(!emails.length){ addToast('No emails to validate','info'); return; }
    if(!window.confirm(`Validate ${emails.length} email${emails.length===1?'':'s'} via ZeroBounce?\n\nThis uses ${emails.length} ZeroBounce credit${emails.length===1?'':'s'} and flags any invalid addresses on the affected leads.`)) return;
    addToast(`Validating ${emails.length} email${emails.length===1?'':'s'} via ZeroBounce…`,'info');
    SB.functions.invoke('zerobounce-validate',{body:{emails}}).then(({data,error})=>{
      const res=data||{};
      if(error||!res.ok){ addToast('ZeroBounce validation failed'+((res&&res.error)?`: ${res.error}`:''),'error'); return; }
      const map=res.results||{};
      const nowIso=new Date().toISOString();
      let invalid=0, updated=0;
      setLeads(ls=>ls.map(l=>{
        const es=((l.emails&&l.emails.length)?l.emails:[l.email]).map(e=>String(e||'').trim().toLowerCase()).filter(e=>e.includes('@'));
        if(!es.length) return l;
        const statuses=es.map(e=>map[e]&&map[e].status).filter(Boolean);
        if(!statuses.length) return l;
        // Lead's status = its primary email's result (falls back to the first known).
        const primary=es.find(e=>map[e])||es[0];
        const st=(map[primary]&&map[primary].status)||statuses[0];
        const sub=(map[primary]&&map[primary].sub)||'';
        updated++; if(st==='invalid') invalid++;
        return {...l, emailStatus:st, emailSub:sub, emailCheckedAt:nowIso};
      }));
      const creditNote=(res.credits!=null)?` · ${res.credits} credits left`:'';
      addToast(`Validated ${updated} lead${updated===1?'':'s'} — ${invalid} invalid email${invalid===1?'':'s'} flagged${creditNote}`, invalid?'error':'success');
      logH('✅',`ZeroBounce: validated ${updated} lead(s), ${invalid} invalid`);
    }).catch(()=>addToast('ZeroBounce validation failed','error'));
  }
  // Check the rep's Potential leads against Close: resolve each in Close and read its
  // lead status + opportunity (won/lost). WON → move to Already Partner; a
  // rejected/not-interested/lost status → stamp closeStatus (the red Close badge shows
  // on the row) and, on confirm, move to NQ so dead leads leave the working queue.
  // Non-destructive first (records status + backfills closeLeadId); the MOVES are
  // opt-in via a confirm and undoable from History.
  function checkCloseStatus(targetLeads){
    if(!SB){ addToast('Not connected','error'); return; }
    const base=(config.supabaseUrl||'').trim();
    const work=(targetLeads||[]).filter(l=>l && ((l.tags||[]).includes('Potential')||(l.tags||[]).includes('HT')||(l.tags||[]).includes('High-Ticket')));
    if(!work.length){ addToast('No Potential leads to check','info'); return; }
    const payload=work.map(l=>({id:l.id, closeLeadId:l.closeLeadId||'', channelName:l.channelName||'', url:l.url||'', email:(l.emails&&l.emails[0])||''}));
    addToast(`Checking ${work.length} lead${work.length===1?'':'s'} against Close…`,'info');
    SB.functions.invoke('close-status-check',{body:{leads:payload}}).then(({data,error})=>{
      const res=data||{};
      if(error||!res.ok){ addToast('Close status check failed'+((res&&res.error)?`: ${res.error}`:''),'error'); return; }
      const map=res.results||{};
      const nowIso=new Date().toISOString();
      // Classify from the returned signals using the shared helpers.
      const classify=r=>{
        if(!r||!r.found) return 'none';
        const won = r.oppWon || isWonCloseStatus(r.status);
        if(won) return 'won';
        const rej = isRejectedCloseStatus(r.status) || (r.oppLost && !r.oppActive && !r.oppWon);
        return rej ? 'rejected' : 'open';
      };
      // Tally + decide moves off the checked set (`work` holds the leads as checked).
      const toMove=[]; let won=0, rej=0, open=0, notfound=0; const wonNames=[], rejNames=[];
      work.forEach(l=>{ const r=map[String(l.id)]; if(!r||!r.found){ notfound++; return; }
        const k=classify(r);
        if(k==='won'){ won++; if(wonNames.length<4) wonNames.push(l.channelName); toMove.push({id:l.id,to:'Partner'}); }
        else if(k==='rejected'){ rej++; if(rejNames.length<4) rejNames.push(l.channelName); toMove.push({id:l.id,to:'NQ'}); }
        else open++;
      });
      // Pass 1 (non-destructive): record Close status + backfill closeLeadId so the
      // row's Close badge reflects reality even for leads we don't move.
      setLeads(ls=>ls.map(l=>{
        const r=map[String(l.id)]; if(!r||!r.found) return l;
        const patch={closeCheckedAt:nowIso};
        if(r.closeLeadId && !l.closeLeadId) patch.closeLeadId=r.closeLeadId;
        const cs=r.status||r.oppLabel||''; if(cs && cs!==(l.closeStatus||'')) patch.closeStatus=cs;
        return {...l,...patch};
      }));
      if(!toMove.length){ addToast(`Checked ${work.length-notfound} in Close — none Won or rejected${notfound?` · ${notfound} not found`:''}`,'success'); return; }
      // Pass 2 (opt-in): move Won → Already Partner and rejected/not-interested → NQ.
      const msg=`Close check on ${work.length-notfound} lead(s):\n\n`+
        `• ${won} WON${wonNames.length?` (${wonNames.join(', ')}${won>4?'…':''})`:''} → Already Partner\n`+
        `• ${rej} not-interested / rejected / lost${rejNames.length?` (${rejNames.join(', ')}${rej>4?'…':''})`:''} → NQ\n`+
        `• ${open} still open (left as-is)${notfound?`\n• ${notfound} not found in Close`:''}\n\n`+
        `Apply these moves out of Potential? (Undoable from History)`;
      if(!window.confirm(msg)){ addToast(`Recorded Close status on ${work.length-notfound} lead(s) — no moves applied`,'info'); return; }
      const moveMap={}; toMove.forEach(m=>moveMap[String(m.id)]=m.to);
      const before=[], after=[];
      setLeads(ls=>ls.map(l=>{
        const to=moveMap[String(l.id)]; if(!to) return l;
        before.push(undoSnap(l));
        const keep=(l.tags||[]).filter(t=>!['Potential','HT','High-Ticket','Contacted','For Recycle','Awaiting Potential','NQ','Partner'].includes(t));
        const next={...l, tags:[...keep, to]};
        after.push(undoSnap(next));
        return next;
      }));
      addToast(`Moved ${won} → Already Partner, ${rej} → NQ from Close status`, 'success');
      logH('☁',`Close status check: ${won} → Already Partner, ${rej} → NQ (of ${work.length-notfound} checked)`, before.length?{type:'revert',before,after}:null);
    }).catch(()=>addToast('Close status check failed','error'));
  }
  // Admin: pull Close's WON opportunities and tag the matching dashboard leads
  // 'Won' (loops the sync in batches until done), then reload so the Won tab fills.
  function syncWon(){
    if(!SB){ addToast('Not connected','error'); return; }
    if(!isAdmin){ addToast('Admins only','error'); return; }
    if(wonBusy) return;
    if(!window.confirm('Sync Won from Close?\n\nThis scans every won opportunity in Close and tags the matching dashboard leads as Won, so they leave recycling and the Potential queue. It runs in a few batches and can take a few minutes.\n\nContinue?')) return;
    setWonBusy(true);
    addToast('Syncing Won from Close… this can take a few minutes','info',12000);
    let totalTagged=0, calls=0;
    const step=(skip)=>SB.functions.invoke('close-won-sync',{body:{apply:true,skip}}).then(({data,error})=>{
      const res=data||{};
      if(error||!res.ok){ setWonBusy(false); addToast('Won sync failed'+((res&&res.error)?`: ${res.error}`:''),'error'); return; }
      totalTagged+=res.tagged||0; calls++;
      if(!res.done && res.nextSkip!=null && calls<12){ addToast(`Won sync… ${totalTagged} tagged so far`,'info',8000); return step(res.nextSkip); }
      SB.from('won_sync_state').select('finished_at,won_opps,matched,status').eq('id',1).maybeSingle().then(({data})=>{ if(data) setWonSync(data); }).catch(()=>{});
      loadLeadsFromSupabase().then(r=>{ if(r&&r.items&&r.items.length) setLeads(r.items); });
      setWonBusy(false);
      addToast(`Won sync complete — ${totalTagged} lead${totalTagged===1?'':'s'} tagged Won`,'success');
      logH('🏆',`Won sync from Close: ${totalTagged} lead(s) tagged Won`);
    }).catch(()=>{ setWonBusy(false); addToast('Won sync failed','error'); });
    step(0);
  }
  // Pick up recycled leads. A lead that aged out of Contacted is unassigned and
  // sits in For Recycle for anyone to take — this claims the selected ones under
  // the current user AND re-qualifies them as Potential in one step, so they go
  // straight back into that rep's working queue. The contact clock is cleared so
  // the lead reads as fresh-to-contact rather than "contacted 91 days ago".
  function claimRecycled(ids){
    const me=(currentUser&&currentUser.name)||'';
    if(!me){ addToast('Sign in to pick up a lead','error'); return; }
    const idSet=new Set(ids.map(String));
    const before=leads.filter(l=>idSet.has(String(l.id))).map(undoSnap);
    const today=ymdLocal(new Date());
    setLeads(ls=>ls.map(l=>{
      if(!idSet.has(String(l.id))) return l;
      const tags=[...(l.tags||[]).filter(t=>t!=='For Recycle'&&t!=='Contacted'&&t!=='Pending Qualification')];
      if(!tags.includes('Potential')) tags.push('Potential');
      const evs=[histEvent(me,'assigned',{from:l.assignedTo||'',to:me,via:'recycle pick-up'}),
                 histEvent(me,'qualified',{from:'For Recycle',to:'Potential',via:'recycle pick-up'})];
      return {...l, assignedTo:me, dateAssigned:today, tags,
        lastContactDate:null, contactDateManual:false,
        scrapedBy:humanScraper(l)||l.scrapedBy||null,
        history:pushHist(l,evs)};
    }));
    const after=before.map(b=>({...b, assignedTo:me, dateAssigned:today,
      tags:[...(b.tags||[]).filter(t=>t!=='For Recycle'&&t!=='Contacted'&&t!=='Pending Qualification'),'Potential'],
      lastContactDate:null}));
    addToast(`♻ ${ids.length} lead(s) picked up and tagged Potential — they're in your queue now`,'success');
    logH('♻️',`Recycle pick-up: ${ids.length} lead(s) → ${me}, re-tagged Potential`, before.length?{type:'revert',before,after}:null);
  }
  // Re-potential a CONTACTED lead ON DEMAND — pull an important contacted lead back
  // into a rep's active Potential queue BEFORE it's due for recycling, and (re)tag it
  // to a sales rep. Mirrors the recycle pick-up tag logic, but works from the
  // Contacted tab for any lead regardless of its recycle clock.
  function rePotentialContacted(ids, rep){
    const target=(rep||'').trim();
    if(!target){ addToast('Pick a sales rep to re-potential to','error'); return; }
    const idSet=new Set(ids.map(String));
    const before=leads.filter(l=>idSet.has(String(l.id))).map(undoSnap);
    if(!before.length) return;
    const me=(currentUser&&currentUser.name)||'System';
    const today=ymdLocal(new Date());
    // Drop every "contacted" tag (incl. "Recently Contacted"), plus recycle/pending
    // staging tags, so the lead leaves Contacted. Keep HT/campaign/other tags. Then
    // add Potential so it lands back in the rep's working queue.
    const stripTag=t=>{ const s=String(t); if(/contacted/i.test(s) && !/\bnot[\s-]*contacted/i.test(s)) return true; return ['For Recycle','Pending Qualification','Awaiting Potential','NQ'].includes(t); };
    const retag=l=>{ const tags=(l.tags||[]).filter(t=>!stripTag(t)); if(!tags.includes('Potential')) tags.push('Potential'); return tags; };
    setLeads(ls=>ls.map(l=>{
      if(!idSet.has(String(l.id))) return l;
      const evs=[histEvent(me,'assigned',{from:l.assignedTo||'',to:target,via:'re-potential from Contacted'}),
                 histEvent(me,'qualified',{from:'Contacted',to:'Potential',via:'re-potential from Contacted'})];
      return {...l, assignedTo:target, dateAssigned:today, tags:retag(l),
        lastContactDate:null, contactDateManual:false,
        history:pushHist(l,evs)};
    }));
    const after=before.map(b=>({...b, assignedTo:target, dateAssigned:today, tags:retag(b), lastContactDate:null, contactDateManual:false}));
    addToast(`⚡ ${ids.length} lead(s) re-potentialed → ${target}'s active queue`,'success');
    logH('⚡',`Re-potential from Contacted: ${ids.length} lead(s) → ${target}`, before.length?{type:'revert',before,after}:null);
  }
  // Auto-distribute the WHOLE recycle pool evenly across the sales reps, giving each
  // lead to a rep OTHER than the one who last worked it (recycledFrom) — a fresh set
  // of eyes. Uses least-loaded-eligible so the split stays even. Skips on-leave reps.
  function autoDistributeRecycle(){
    const recycle=leads.filter(l=>(l.tags||[]).includes('For Recycle') && !l.archived && !isEmailParked(l));
    if(!recycle.length){ addToast('No leads in the recycle pool to distribute','info'); return; }
    const onLeave=repsOnLeave(leaves);
    // The MSN/VVV sales reps who work recycle leads = employee-role users (not JC the
    // lead-gen, not the admins). Minus anyone on leave today.
    const targets=(config.salesReps||[]).filter(r=>{ const u=(config.users||[]).find(x=>x.name===r); return u && u.role==='employee' && !onLeave.has(r); });
    if(!targets.length){ addToast('No available sales reps to distribute to','info'); return; }
    const counts={}; targets.forEach(r=>counts[r]=0);
    const map={}, tally={};
    for(const l of recycle){
      const from=l.recycledFrom||l.assignedTo||'';
      let pool=targets.filter(r=>r!==from); if(!pool.length) pool=targets.slice();   // only the last handler is a target → allow it
      pool.sort((a,b)=>counts[a]-counts[b]);
      const rep=pool[0]; map[l.id]=rep; counts[rep]++; tally[rep]=(tally[rep]||0)+1;
    }
    const summary=`Distribute ${recycle.length} recycle lead(s) evenly across the sales team?\n\n`
      + `Each lead goes to a rep OTHER than the one who last worked it, and is re-tagged Potential (contact clock reset).\n\n`
      + `Result: ${Object.keys(tally).sort().map(r=>`${r} +${tally[r]}`).join(' · ')}`;
    if(!window.confirm(summary)) return;
    const me=(currentUser&&currentUser.name)||'';
    const today=ymdLocal(new Date());
    const moved=recycle.filter(l=>map[l.id]);
    const before=moved.map(undoSnap);
    setLeads(ls=>ls.map(l=>{ const rep=map[l.id]; if(!rep) return l;
      const tags=[...(l.tags||[]).filter(t=>t!=='For Recycle'&&t!=='Contacted'&&t!=='Pending Qualification')];
      if(!tags.includes('Potential')) tags.push('Potential');
      const evs=[histEvent(me,'assigned',{from:l.assignedTo||'',to:rep,via:'recycle auto-distribute'}),
                 histEvent(me,'qualified',{from:'For Recycle',to:'Potential',via:'recycle auto-distribute'})];
      return {...l, assignedTo:rep, dateAssigned:today, tags, lastContactDate:null, contactDateManual:false,
        scrapedBy:humanScraper(l)||l.scrapedBy||null, history:pushHist(l,evs)};
    }));
    const after=before.map(b=>({...b, assignedTo:map[b.id], dateAssigned:today,
      tags:[...(b.tags||[]).filter(t=>t!=='For Recycle'&&t!=='Contacted'&&t!=='Pending Qualification'),'Potential'], lastContactDate:null}));
    addToast(`♻ Distributed ${moved.length} recycle lead(s) → ${Object.keys(tally).sort().map(r=>`${r} ${tally[r]}`).join(' · ')}`,'success');
    logH('♻️',`Recycle auto-distribute: ${moved.length} lead(s) evenly across ${targets.join('/')} (each avoided its last handler)`,{type:'revert',before,after});
  }

  // Distribute lead-gen JC's QUALIFIED (Potential-tagged) leads to the sales team by
  // category:
  //   • High-Ticket → Rein
  //   • MSN (+ anything not HT/VIRALS) → split evenly across Chase / Rein / Mikka
  //   • VIRALS → split evenly across Chase / Mikka
  // Fresh and imported are round-robined SEPARATELY within each split so every rep
  // gets an even mix of both. Only Potential-tagged JC leads are moved.
  // JC's distributable (workable) leads = Potential OR High-Ticket. HT is its own
  // tag, separate from Potential (JC's 140 = 100 Potential + 40 HT), so both must
  // be included or the HT leads never route to Rein.
  function jcPotentialLeads(){ return leads.filter(l=>l.assignedTo==='JC' && ((l.tags||[]).includes('Potential')||(l.tags||[]).includes('HT'))); }
  // Pure dry-run of the JC distribution — used BOTH for the preview (before you
  // click) and the real assignment, so the two can never disagree.
  const JC_MSN_TO_REIN = 20;   // Rein's fixed MSN allocation on top of all High-Ticket
  function jcAssignPlan(manual){
    const valid=new Set((config.salesReps||[]).concat((config.users||[]).map(u=>u.name)));
    // Skip anyone on an approved leave that covers today — don't hand leads to a
    // rep who's out of office. Their share falls through to whoever's available.
    const onLeave = repsOnLeave(leaves);
    const avail = r => valid.has(r) && !onLeave.has(r);
    const HT_REP = avail('Rein') ? 'Rein' : null;
    const REST_REPS = ['Chase','Mikka'].filter(avail);    // the rest splits between whoever's available
    const excludedOnLeave = ['Rein','Chase','Mikka','Bella','Layla'].filter(r=>valid.has(r) && onLeave.has(r));
    const targets = jcPotentialLeads();
    // Match the dashboard's High-Ticket count exactly: the 'HT' tag (with the
    // High-Ticket pool as a fallback). NOT follower-based — that over-counted.
    const isHT = l => (l.tags||[]).includes('HT') || l.pool==='highticket';
    const isVirals = l => l.pool==='virals' || (l.campaigns||[]).some(c=>/viral/i.test(String(c)));
    const catOf = l => isHT(l)?'HT':(isVirals(l)?'VIRALS':'MSN');
    const ht = targets.filter(isHT);
    const rest = targets.filter(l=>!isHT(l));
    const virals = rest.filter(isVirals);
    const msn = rest.filter(l=>!isVirals(l));             // MSN + anything else
    const map={}; const tally={};
    const inc=(r,l)=>{ if(!r) return; map[l.id]=r; tally[r]=(tally[r]||0)+1; };
    // fresh & imported balanced independently across a rep list
    const spread=(list,reps)=>{ if(!reps.length) return;
      const fr=list.filter(l=>leadOrigin(l)==='Fresh'), im=list.filter(l=>leadOrigin(l)!=='Fresh');
      let a=0; fr.forEach(l=>inc(reps[a++%reps.length],l));
      let b=0; im.forEach(l=>inc(reps[b++%reps.length],l));
    };
    let reinMsn=[], msnRest=msn;
    if(manual){
      // MANUAL MODE — assign exactly the numbers the admin entered per category per
      // rep (origin-balanced within each rep's take), skipping anyone on leave. Any
      // leads beyond the entered totals simply stay with JC.
      const takeFor=(pool, alloc)=>{ const remaining=[...pool];
        Object.keys(alloc||{}).forEach(rep=>{ if(!avail(rep)) return;
          let need=Math.max(0, Math.min(parseInt(alloc[rep],10)||0, remaining.length)); if(!need) return;
          const fr=remaining.filter(l=>leadOrigin(l)==='Fresh'), im=remaining.filter(l=>leadOrigin(l)!=='Fresh');
          const picked=[]; let fi=0,ii=0;
          while(picked.length<need){ if(fi<fr.length&&picked.length<need)picked.push(fr[fi++]); if(ii<im.length&&picked.length<need)picked.push(im[ii++]); if(fi>=fr.length&&ii>=im.length)break; }
          const taken=new Set(picked.map(l=>l.id)); picked.forEach(l=>inc(rep,l));
          for(let k=remaining.length-1;k>=0;k--){ if(taken.has(remaining[k].id)) remaining.splice(k,1); }
        });
      };
      takeFor(ht, manual.HT); takeFor(msn, manual.MSN); takeFor(virals, manual.VIRALS);
    } else {
      // 1) All High-Ticket → Rein — unless Rein is on leave, then split among the
      //    available rest reps so the HT leads still get worked.
      if(HT_REP) ht.forEach(l=>inc(HT_REP,l)); else spread(ht, REST_REPS);
      // 2) The first JC_MSN_TO_REIN MSN → Rein, kept origin-balanced so Rein's share
      //    isn't all one type; the remaining MSN fall through to Chase/Mikka.
      if(HT_REP && msn.length){
        const fr=msn.filter(l=>leadOrigin(l)==='Fresh'), im=msn.filter(l=>leadOrigin(l)!=='Fresh');
        const want=Math.min(JC_MSN_TO_REIN, msn.length); let fi=0,ii=0;
        while(reinMsn.length<want){
          if(fi<fr.length && reinMsn.length<want) reinMsn.push(fr[fi++]);
          if(ii<im.length && reinMsn.length<want) reinMsn.push(im[ii++]);
          if(fi>=fr.length && ii>=im.length) break;
        }
        const taken=new Set(reinMsn.map(l=>l.id));
        msnRest=msn.filter(l=>!taken.has(l.id));
        reinMsn.forEach(l=>inc('Rein',l));
      }
      // 3) Remaining MSN + all VIRALS → split between Chase and Mikka.
      spread(msnRest, REST_REPS);
      spread(virals, REST_REPS);
    }
    const moved = targets.filter(l=>map[l.id]);
    // Per-rep breakdown for the preview: counts by category + the actual leads.
    const perRep={};
    targets.forEach(l=>{ const r=map[l.id]; if(!r) return; const cat=catOf(l);
      const b=perRep[r]||(perRep[r]={HT:0,MSN:0,VIRALS:0,total:0,leads:[]});
      b[cat]++; b.total++; b.leads.push({id:l.id, name:l.channelName||l.name||l.url||'(unnamed)', cat, origin:leadOrigin(l)});
    });
    return {targets, ht, msn, virals, reinMsn, msnRest, map, tally, moved, perRep, HT_REP, REST_REPS, MSN_TO_REIN:JC_MSN_TO_REIN, excludedOnLeave, manual:!!manual};
  }
  function autoAssignJC(manual){
    const plan=jcAssignPlan(manual);
    const {targets, ht, msn, reinMsn, msnRest, virals, map, tally, moved, HT_REP, REST_REPS, MSN_TO_REIN, excludedOnLeave}=plan;
    if(!targets.length){ addToast("No Potential or HT leads under JC to distribute — tag his leads Potential/HT first.",'info'); return; }
    if(!moved.length){ addToast(manual?'Your manual numbers assign 0 leads — enter some counts first.':'No target reps available to distribute to (all of Rein / Chase / Mikka are on leave or missing)','info'); return; }
    const htTarget = HT_REP || (REST_REPS.join(' / ')||'(none)');
    const aCt=pool=>pool.filter(l=>map[l.id]).length;
    const summary = manual
      ? `Distribute ${moved.length} of JC's Potential/HT lead(s) by your MANUAL numbers?\n\n`
        + (excludedOnLeave.length ? `⛱ On leave today — skipped: ${excludedOnLeave.join(', ')}\n\n` : '')
        + `• ${aCt(ht)} High-Ticket · ${aCt(msn)} MSN · ${aCt(virals)} VIRALS assigned\n\n`
        + `Result: ${Object.keys(tally).sort().map(r=>`${r} +${tally[r]}`).join(' · ')||'nobody'}`
      : `Distribute ${moved.length} of JC's Potential/HT lead(s)?\n\n`
        + (excludedOnLeave.length ? `⛱ On leave today — skipped: ${excludedOnLeave.join(', ')}\n\n` : '')
        + `• ${ht.filter(l=>map[l.id]).length} High-Ticket → ${htTarget}\n`
        + (HT_REP ? `• ${reinMsn.filter(l=>map[l.id]).length} MSN → ${HT_REP} (cap ${MSN_TO_REIN})\n` : '')
        + `• ${msnRest.filter(l=>map[l.id]).length} MSN → ${REST_REPS.join(' / ')||'(none)'}\n`
        + `• ${virals.filter(l=>map[l.id]).length} VIRALS → ${REST_REPS.join(' / ')||'(none)'}\n\n`
        + `Fresh & imported are balanced within each split.\nResult: ${Object.keys(tally).sort().map(r=>`${r} +${tally[r]}`).join(' · ')}`;
    if(!window.confirm(summary)) return;
    // Credit JC (the lead-gen who qualified it) via qualifiedBy so his KPI survives
    // the handoff; assignment date resets to the handoff day.
    const today=new Date().toISOString().split('T')[0];
    const me=(currentUser&&currentUser.name)||'';
    const before=moved.map(undoSnap);
    const after=moved.map(l=>({...undoSnap(l), assignedTo:map[l.id], dateAssigned:today}));
    setLeads(ls=>ls.map(l=> map[l.id] ? {...l,assignedTo:map[l.id],dateAssigned:today,qualifiedBy:l.qualifiedBy||l.assignedTo,handedOffAt:today,
      history:pushHist(l,[histEvent(me,'assigned',{from:l.assignedTo||'',to:map[l.id],via:'auto-assign JC'})])} : l));
    addToast(`Distributed JC's Potential leads → ${Object.keys(tally).sort().map(r=>`${r} ${tally[r]}`).join(' · ')}`,'success');
    logH('⚡',`Auto-assigned ${moved.length} JC leads — ${manual?'manual numbers':`HT + ${MSN_TO_REIN} MSN → Rein · rest → Chase/Mikka`} · ${Object.keys(tally).sort().map(r=>`${r} ${tally[r]}`).join(' · ')}`,{type:'revert',before,after});
  }
  function bulkDelete(ids){
    if(!ids||!ids.length) return;
    // Non-admins can only bulk-delete leads they own; skip the rest.
    let target=ids;
    if(!isAdmin){ const mine=new Set(leads.filter(ownsLead).map(l=>l.id)); target=ids.filter(id=>mine.has(id)); }
    if(!target.length){ addToast('You can only delete your own leads','error'); return; }
    const set=new Set(target); const deleted=leads.filter(l=>set.has(l.id)); setLeads(ls=>ls.filter(l=>!set.has(l.id))); deleteLeadsFromSupabase(target); logH('🗑',`Bulk: ${target.length} lead(s) deleted`,{type:'undelete',leads:deleted});
    addToast(`${target.length} lead(s) deleted`+(target.length<ids.length?` · ${ids.length-target.length} skipped (not yours)`:''),'error');
  }
  // Admin one-click de-dupe (Duplicates tab): remove every EXTRA copy of a
  // duplicated channel, keeping the single most-complete record (the keeper is
  // chosen in DuplicatesView by workScore — a contacted/partner/qualified copy is
  // never dropped in favour of a raw one). Fully undoable: the removed records ride
  // along as an 'undelete' payload in History, so an admin can restore them.
  //
  // Takes [{id, keepId}] pairs. Three guards stop a repeat of the 2026-08-31 mass
  // delete (4,162 real leads removed because a corrupted in-memory list held each
  // lead twice under the same id):
  //  1. refuse outright if the in-memory list has any repeated id;
  //  2. drop any pair where the copy IS the keeper (same id);
  //  3. ask the DB first — only delete a copy when both it and its keeper exist as
  //     separate rows. If that check fails for any reason, delete nothing.
  async function removeDuplicateExtras(pairs){
    if(!isAdmin){ addToast('Only admins can bulk-remove duplicates','error'); return; }
    if(!pairs||!pairs.length) return;
    const memIds=leads.map(l=>String(l.id));
    if(new Set(memIds).size!==memIds.length){
      addToast(`Not removed: ${memIds.length-new Set(memIds).size} lead(s) are loaded twice in this tab. Reload the page (Ctrl+Shift+R) and try again.`,'error');
      return;
    }
    const inMem=new Set(memIds);
    let todo=pairs.map(p=>({id:String(p.id),keepId:String(p.keepId)}))
      .filter(p=>p.id!==p.keepId && inMem.has(p.id) && inMem.has(p.keepId));
    if(!todo.length) return;
    let inDb;
    try{
      if(!SB) throw new Error('offline');
      const ask=[...new Set(todo.flatMap(p=>[p.id,p.keepId]))]; inDb=new Set();
      for(let i=0;i<ask.length;i+=200){
        const {data,error}=await SB.from('leads').select('id').in('id',ask.slice(i,i+200));
        if(error||!data) throw error||new Error('no data');
        data.forEach(r=>inDb.add(String(r.id)));
      }
    }catch(e){ addToast("Not removed: couldn't confirm the duplicates with the database. Nothing was deleted — try again in a minute.",'error'); return; }
    const skipped=todo.filter(p=>!(inDb.has(p.id)&&inDb.has(p.keepId))).length;
    todo=todo.filter(p=>inDb.has(p.id)&&inDb.has(p.keepId));
    if(!todo.length){ addToast(`Nothing removed — none of the ${skipped} cop${skipped===1?'y':'ies'} could be confirmed in the database.`,'error'); return; }
    const set=new Set(todo.map(p=>p.id)); const deleted=leads.filter(l=>set.has(String(l.id)));
    setLeads(ls=>ls.filter(l=>!set.has(String(l.id)))); deleteLeadsFromSupabase(deleted.map(l=>l.id));
    logH('🧹',`Removed ${deleted.length} duplicate cop${deleted.length===1?'y':'ies'} — kept 1 record per channel`,{type:'undelete',leads:deleted});
    addToast(`Removed ${deleted.length} duplicate cop${deleted.length===1?'y':'ies'} — kept 1 per channel`+(skipped?` · ${skipped} skipped (not confirmed in database)`:''),'success');
  }
  // Auto-flag leads that already exist in the real Close DB. Runs in the
  // background after an import or manual add (the scraper already drops Close
  // dupes up-front). Matches are tagged "Existing Leads" so a rep SEES that the
  // lead is already in Close instead of unknowingly re-working it. Matches by
  // YouTube channel id / email via the close-check Edge Function.
  function checkAndTagFromClose(leadsToCheck, sourceLabel){
    const checkWh=(config.closeCheckWebhook||'').trim();
    const checkable=(leadsToCheck||[]).filter(l=>l && (l.channelId||l.url||(Array.isArray(l.emails)&&l.emails.length)));
    if(!checkWh || !checkable.length) return;
    const CAP=400;                                  // protect Close from huge bursts
    const batch=checkable.slice(0,CAP);
    addToast(`Checking ${batch.length}${checkable.length>CAP?' of '+checkable.length:''} ${sourceLabel} lead(s) against Close…`,'info');
    fetch(checkWh,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({deep:true,leads:batch.map((l,i)=>({key:i,channelId:l.channelId,url:l.url,emails:l.emails,name:l.channelName}))})})
      .then(r=>r.json())
      .then(resp=>{
        if(!resp||resp.ok===false) return;
        const ex=new Set(resp.existing||[]);
        const matchedKeys=new Set(batch.filter((l,i)=>ex.has(i)).map(leadKey).filter(Boolean));
        if(!matchedKeys.size){ addToast(`✓ None of the ${sourceLabel} lead(s) are in Close — all fresh`,'success'); return; }
        // Mark them as already-in-Close via a FLAG (not a tag) — this shows as a
        // badge under the channel name and sets origin=Imported, while the lead
        // keeps its real status tag (e.g. Potential).
        setLeads(existing=>existing.map(l=> (matchedKeys.has(leadKey(l)) && !l.inClose)
          ? {...l,inClose:true,history:pushHist(l,[histEvent('System','origin',{to:'Imported',via:'already in Close'})])} : l));
        logH('☁',`Close dedup: ${matchedKeys.size} ${sourceLabel} lead(s) already in Close — marked Imported`);
        addToast(`⚠ ${matchedKeys.size} ${sourceLabel} lead(s) already in Close — marked Imported (shown under the channel name)`,'info');
      })
      .catch(()=>{});
  }
  async function addLead(lead){
    const bare=leadKey(lead);
    if(bare && archivedKeysRef.current.has(bare)){ addToast(`🗄 "${lead.channelName}" is in your Archive — restore it instead of re-adding`,'info'); return false; }
    // Block a genuine ACTIVE duplicate (same channel + rep, not yet contacted).
    // A Contacted / For-Recycle copy is NOT a block — re-adding it is a recycle.
    const activeDup = bare && leads.some(l=>leadKey(l)===bare && (l.assignedTo||'')===(lead.assignedTo||'') && !isContacted(l) && !(l.tags||[]).includes('For Recycle'));
    if(activeDup){ addToast(`"${lead.channelName}" is already in ${lead.assignedTo}'s list`,'info'); return false; }
    // Same channel actively held by ANOTHER teammate (not yet contacted): say who
    // added it first and confirm, so two reps don't unknowingly work the same
    // lead. (A contacted/recycle copy is handled by the recycle flow below.)
    const othersActive = bare ? leads.filter(l=>leadKey(l)===bare && (l.assignedTo||'')!==(lead.assignedTo||'') && !isContacted(l) && !(l.tags||[]).includes('For Recycle')) : [];
    if(othersActive.length){
      const first=othersActive.slice().sort((a,b)=>String(a.addedAt||a.dateAssigned||'').localeCompare(String(b.addedAt||b.dateAssigned||'')))[0];
      const who=humanScraper(first)||first.assignedTo||'another teammate';
      const when=String(first.addedAt||first.dateAssigned||'').slice(0,10);
      const holder=first.assignedTo&&first.assignedTo!==who?` and is now assigned to ${first.assignedTo}`:(first.assignedTo?` and is assigned to ${first.assignedTo}`:'');
      const ok=window.confirm(`⚠ Already added\n\n"${lead.channelName}" was already added${when?` on ${when}`:''} by ${who}${holder}.\n\nAdding it again means two reps would be working the same channel. Add anyway?`);
      if(!ok) return false;
    }

    if(bare){
      // Same channel already Contacted / For Recycle. Re-adding it RECYCLES the rep's
      // OWN existing entry IN PLACE: it stays the same lead but its recycle clock is
      // reset (lastContactDate = today) and its details are refreshed from what was
      // just entered — no duplicate is created. If it isn't due for recycling yet, we
      // warn first so they can decide. Another rep's entry is left untouched.
      const contactedAll=leads.filter(l=>leadKey(l)===bare && (isContacted(l)||(l.tags||[]).includes('For Recycle')));
      if(contactedAll.length){
        const mine=contactedAll.filter(l=>(l.assignedTo||'')===(lead.assignedTo||''));
        let best=null;
        const consider=(d,l,fromClose)=>{ if(d && !isNaN(d) && (!best||d>best.date)) best={date:d,lead:l,fromClose}; };
        contactedAll.forEach(l=>{ if(l.lastContactDate) consider(new Date(l.lastContactDate),l,false); });
        // Pull the LIVE last-contact from Close so the day-count reflects the most
        // recent email even if it wasn't logged here.
        const closeIds=[...new Set(contactedAll.map(l=>l.closeLeadId).filter(Boolean))];
        if(closeIds.length){
          const base=(config.supabaseUrl||'').trim();
          if(base){ try{
            const res=await fetch(base+'/functions/v1/close-last-contact',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({leadIds:closeIds})}).then(r=>r.json());
            if(res&&res.ok&&res.contacts){ contactedAll.forEach(l=>{ const cd=l.closeLeadId&&res.contacts[l.closeLeadId]; if(cd) consider(new Date(cd),l,true); }); }
          }catch(e){} }
        }
        let due=contactedAll.some(l=>(l.tags||[]).includes('For Recycle'));
        let days=null,left=null;
        if(best){ days=Math.floor((Date.now()-best.date)/86400000); const thr=recycleThresholdDays(best.lead); left=thr-days; if(days>=thr) due=true; }
        if(!due){
          const who=best?(best.lead.assignedTo||'another rep'):'a rep';
          const camp=best?((best.lead.campaigns||[]).join(', ')||'no campaign'):'';
          const src=best&&best.fromClose?' (last email from Close)':'';
          const detail=best
            ? `was contacted by ${who} on ${best.date.toISOString().split('T')[0]}${src} — ${days} day${days!==1?'s':''} ago (${camp}).\n\nIt isn't due for recycling for another ${left} day${left!==1?'s':''}.`
            : `is already marked Contacted by ${who}.`;
          const action=mine.length ? 'Reset its recycle clock and update its details anyway?' : 'Add it anyway?';
          const ok=window.confirm(`⚠ Previously contacted\n\n"${lead.channelName}" ${detail}\n\n${action}`);
          if(!ok) return false;
        }
        if(mine.length){
          // Recycle IN PLACE: reset the clock + refresh details on the rep's existing
          // entry (a blank field keeps the old value); consolidate extra same-rep copies.
          const target = (best && mine.some(l=>l.id===best.lead.id)) ? best.lead : mine[0];
          const today=ymdLocal(new Date());
          const merged={ ...target,
            channelName: (lead.channelName||'').trim()||target.channelName,
            url: (lead.url||'').trim()||target.url,
            channelId: lead.channelId||target.channelId,
            platform: lead.platform||target.platform,
            niche: (lead.niche||'').trim()||target.niche,
            followers: (lead.followers||'').trim()||target.followers,
            emails: (lead.emails&&lead.emails.length)?lead.emails:target.emails,
            tags: [...(target.tags||[]).filter(t=>t!=='For Recycle'&&t!=='Contacted'),'Contacted'],
            lastContactDate: today,
            history: pushHist(target,[histEvent((currentUser&&currentUser.name)||'','recycle',{from:(target.tags||[]).join(', '),to:'Contacted'})]),
          };
          const dropIds=new Set(mine.filter(l=>l.id!==target.id).map(l=>l.id));
          setLeads(ls=>ls.map(l=>l.id===target.id?merged:l).filter(l=>!dropIds.has(l.id)));
          dropIds.forEach(id=>deleteLeadFromSupabase(id));
          logH('♻',`Recycled "${merged.channelName}" — recycle clock reset + details updated → ${merged.assignedTo}`);
          addToast(`♻ "${merged.channelName}" recycled — recycle clock reset and details updated`,'success');
          return true;
        }
        // Only OTHER reps have contacted it → fall through to a normal cross-rep add.
      }
    }

    setLeads(ls=>[lead,...ls]);
    logH('➕',`Lead added manually: ${lead.channelName} → ${lead.assignedTo}`);
    addToast(`✓ "${lead.channelName}" added to ${lead.assignedTo}`,'success');
    checkAndTagFromClose([lead],'manually-added');
    return true;
  }
  // ── Import guard actions ──
  // Tag the flagged rows so nobody emails them by accident. They still import —
  // nothing is silently dropped.
  function importWarnKeepTag(){
    const ids=new Set((importWarn||[]).map(w=>String(w.id)));
    const me=(currentUser&&currentUser.name)||'';
    setLeads(ls=>ls.map(l=>{
      if(!ids.has(String(l.id))) return l;
      if((l.tags||[]).includes('Recently Contacted')) return l;
      const tags=[...(l.tags||[]),'Recently Contacted'];
      return {...l, tags, history:pushHist(l,[histEvent(me,'tag',{from:(l.tags||[]).join(', '),to:'Recently Contacted',via:'import guard'})])};
    }));
    logH('⏳',`Import guard: tagged ${ids.size} recently-contacted lead(s)`);
    addToast(`⏳ ${ids.size} lead(s) tagged "Recently Contacted"`,'info');
    setImportWarn(null);
  }
  function importWarnRemove(){
    const ids=(importWarn||[]).map(w=>w.id);
    const set=new Set(ids.map(String));
    const removed=leads.filter(l=>set.has(String(l.id)));
    setLeads(ls=>ls.filter(l=>!set.has(String(l.id))));
    deleteLeadsFromSupabase(ids);
    logH('🗑',`Import guard: removed ${ids.length} recently-contacted lead(s) from the import`,{type:'undelete',leads:removed});
    addToast(`🗑 ${ids.length} recently-contacted lead(s) removed from the import`,'info');
    setImportWarn(null);
  }
  function clearAllLeads(){ const n=leads.length; const snapshot=[...leads]; setLeads([]); leadsSyncRef.current={}; leadVersionsRef.current={}; clearAllLeadsFromSupabase(); logH('🗑',`Cleared ALL leads (${n})`,{type:'undelete',leads:snapshot}); addToast(`Cleared all ${n} lead(s)`,'error'); }
  // Fire-and-forget mirror to the leaves Google Sheet. Uses no-cors + text/plain
  // so it works with a Google Apps Script web app (which can't answer CORS
  // preflight); the body is still a JSON string the script parses. Works with
  // Make/Zapier too. Supabase is the source of truth, so we don't read the reply.
  function postLeaveSheet(payload){ const wh=(config.leavesWebhook||'').trim(); if(!wh) return; try{ fetch(wh,{method:'POST',mode:'no-cors',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(payload)}).catch(()=>{}); }catch(e){} }
  // Append ONE approved leave to the "LEAVE APPLICATIONS" Google Sheet, shaped to
  // its exact columns. Fires only when a leave is approved. The receiving Apps
  // Script (leave-applications.gs) formats dates + timestamp and appends the row.
  function postLeaveApplication(l){
    const wh=(config.leaveAppsWebhook||'').trim(); if(!wh || !l) return;
    const prof=getProfile(l.name)||{};
    // Sheet's leave-type wording differs slightly from our short labels.
    const typeMap={Sick:'Sick leave',Vacation:'Vacation',Personal:'Personal leave',Emergency:'Emergency leave',Unpaid:'Unpaid leave',Other:'Other'};
    const days=Number(l.days)||0;
    const payload={
      target:'leave-applications',
      email:        prof.email || '',
      name:         l.name || '',
      type:         typeMap[l.type] || l.type || '',
      start_date:   l.start_date || '',      // YYYY-MM-DD → the script reformats
      end_date:     l.end_date || l.start_date || '',
      duration:     days>1 ? (days+' days') : 'Full day',
      reason:       l.reason || '',
      additional_email: '',
      approval:     l.status || 'Approved',
      notified:     '',
    };
    try{ fetch(wh,{method:'POST',mode:'no-cors',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(payload)}).catch(()=>{}); }catch(e){}
  }
  function fileLeave(form){
    if(!SB){ addToast('Backend unavailable — cannot file leave','error'); return; }
    const row={ name:currentUser.name, type:form.type, start_date:form.start||null, end_date:form.end||null, days:form.days||null, reason:form.reason||'', status:'Pending' };
    SB.from('leaves').insert(row).select().then(({data,error})=>{
      if(error){ addToast('Could not file leave: '+error.message,'error'); return; }
      const saved=(data&&data[0])||row;
      setLeaves(ls=>[saved,...ls]); addToast('Leave request filed','success'); logH('🌴',`Leave filed: ${row.type} ${row.start_date||''}→${row.end_date||''}`);
      postLeaveSheet({ event:'filed', ...saved });
    });
  }
  function deleteLeave(l){
    if(!SB) return;
    if(!window.confirm(`Delete ${l.name}'s ${l.type} leave request (${l.start_date||''}${l.end_date&&l.end_date!==l.start_date?'→'+l.end_date:''})?\n\nThis cannot be undone.`)) return;
    SB.from('leaves').delete().eq('id',l.id).then(({error})=>{
      if(error){ addToast('Delete failed: '+error.message,'error'); return; }
      setLeaves(ls=>ls.filter(x=>x.id!==l.id)); addToast('Leave request deleted','info'); logH('🌴',`Leave deleted (${l.name})`);
      // mirror to the sheet: mark that row Deleted (upsert by id keeps the record)
      postLeaveSheet({ event:'deleted', id:l.id, name:l.name, type:l.type, start_date:l.start_date, end_date:l.end_date, days:l.days, reason:l.reason, status:'Deleted', decided_by:currentUser.name, decided_at:new Date().toISOString() });
    });
  }
  function decideLeave(id,status){
    if(!SB) return;
    const patch={ status, decided_by:currentUser.name, decided_at:new Date().toISOString(), note:'' };
    SB.from('leaves').update(patch).eq('id',id).select().then(({data,error})=>{
      if(error){ addToast('Update failed: '+error.message,'error'); return; }
      const saved=(data&&data[0])||null;
      setLeaves(ls=>ls.map(l=>l.id===id?{...l,...patch}:l)); addToast(`Leave ${status.toLowerCase()}`,status==='Approved'?'success':'info');
      logH('🌴',`Leave ${status.toLowerCase()} by ${currentUser.name}`);
      postLeaveSheet({ event:'decision', ...(saved||{id,...patch}) });
      // On APPROVAL, mirror the record into the LEAVE APPLICATIONS sheet.
      if(status==='Approved'){ const rec=saved||leaves.find(x=>x.id===id); if(rec) postLeaveApplication({...rec,...patch}); }
    });
  }
  function applyConfig(cfg){
    setConfig(cfg);
    if(!cfg.tabs[tab])setTab('home');
    // Persist the whole config to Supabase so Customize changes (sales reps,
    // status tags, tabs, campaigns…) stick across reloads and reach every
    // teammate — not just this admin's session.
    try{ saveAppConfigToSupabase(cfg).then(r=>{ if(!r||r.ok===false) addToast('Saved locally, but the cloud sync failed — check connection','error'); }); }catch(e){}
    // Per-rep YouTube API keys also go to their dedicated table.
    try{ saveRepApiKeysToSupabase(cfg.repApiKeys||{}); }catch(e){}
  }
  function importLeads(newLeads){
    // Canonicalize imported campaign values to the configured campaign ids (e.g.
    // "Virals" -> "VIRALS (VVV)") and de-dupe, so leads don't end up double-tagged.
    newLeads=(newLeads||[]).map(l=>({...l, campaigns:[...new Set((l.campaigns||[]).map(c=>canonCampaign(c, config.campaigns||[])).filter(Boolean))]}));
    // Dedupe per (channel + rep): skip a lead only if the SAME rep already has
    // that channel. The same channel under a DIFFERENT rep is kept on purpose,
    // so the Duplicates tab can flag that two reps are working the same lead.
    const seen=new Set(leads.map(l=>leadKey(l)+'|'+(l.assignedTo||'')));
    const arch=archivedKeysRef.current;
    const importerName=(currentUser&&currentUser.name)||'';
    const fresh=[]; let skippedArch=0;
    newLeads.forEach(l=>{
      const bare=leadKey(l);
      if(bare && arch.has(bare)){ skippedArch++; return; }  // archived channel — don't resurface
      const k=bare+'|'+(l.assignedTo||'');
      if(bare && seen.has(k)) return;     // same channel already under this rep
      seen.add(k);
      // Keep any scraper the sheet already declares; otherwise credit whoever ran
      // the import, so every lead carries a source record instead of a blank.
      const who=l.scrapedBy||importerName||'';
      // A sheet can carry a status (e.g. Potential) — the lead is then BORN
      // tagged, so no later edit ever fires a diff. Record that arriving status
      // too, otherwise the timeline shows only "scraped" and "Qualified by"
      // reads "No record" on a lead that is plainly tagged Potential.
      const evs=[histEvent(who,'scraped',{via:'sheet import'})];
      const arrivingTags=(l.tags||[]).filter(Boolean);
      if(arrivingTags.includes('Potential')) evs.push(histEvent(who,'qualified',{to:'Potential',via:'sheet import'}));
      else if(arrivingTags.length) evs.push(histEvent(who,'tag',{to:arrivingTags.join(', '),via:'sheet import'}));
      fresh.push({...l,source:'import',scrapedBy:who||null,
        history:pushHist(l,evs)});
    });
    const skipped=newLeads.length-fresh.length-skippedArch;
    setLeads(existing=>[...existing,...fresh]);
    // Guard: which of these did a teammate contact recently, still inside the
    // recycle window? Computed against the leads that existed BEFORE this import,
    // so the fresh rows can't match themselves. Runs after the rows land, so it
    // can never block or lose an import.
    (function(){
      const warn=[];
      fresh.forEach(l=>{
        const key=leadKey(l); if(!key) return;
        const recs=leads.filter(x=>leadKey(x)===key).map(x=>({id:x.id, rep:x.assignedTo||'',
          contacted:isContacted(x)||(x.tags||[]).includes('For Recycle'),
          lastContact:x.lastContactDate||'', threshold:recycleThresholdDays(x)}));
        const w=contactWarnFor(l, recs);
        if(w) warn.push({id:l.id, channelName:l.channelName, rep:w.rep, days:w.days, left:w.left});
      });
      if(warn.length){
        setImportWarn(warn);
        logH('⏳',`Import guard: ${warn.length} imported lead(s) were recently contacted and aren't due for recycling`);
      }
    })();
    logH('📊',`Google Sheets import: ${fresh.length} lead(s) added${skipped>0?` · ${skipped} same-rep duplicate(s) skipped`:''}${skippedArch>0?` · ${skippedArch} in archive skipped`:''}`,
      fresh.length?{type:'unimport', ids:fresh.map(l=>l.id)}:null);
    if(skippedArch>0) addToast(`🗄 ${skippedArch} imported channel(s) are in your Archive — skipped`,'info');
    autoFileAgencies(newLeads);   // any rows with an "agency" column drop into that Agency folder
    setTab('lead-mgmt');
    checkAndTagFromClose(newLeads,'imported');   // flag any that already exist in Close
    verifyUrls(fresh);            // verify each URL works + auto-fetch follower counts; flag broken links
  }
  // Verify + enrich leads by their channel URL via yt-lookup (keyless HTML scrape,
  // no API quota). For each lead with a URL: if it resolves, fill in followers +
  // channelId (+ name if the row had none) and clear any broken flag; if the URL
  // 404s / the channel doesn't exist, mark urlBroken so a reps sees a "bad link"
  // badge. Throttled (4 concurrent) so it doesn't hammer YouTube.
  async function verifyUrls(list){
    const wh=(config.ytLookupWebhook||'').trim();
    if(!wh || !Array.isArray(list) || !list.length) return;
    const targets=list.filter(l=>l.url && /youtu\.?be/i.test(l.url));
    if(!targets.length){ addToast('No YouTube URLs to verify','info'); return; }
    addToast(`Verifying ${targets.length} channel URL(s)…`,'info');
    let good=0, broken=0; const CONC=4;
    for(let i=0;i<targets.length;i+=CONC){
      const batch=targets.slice(i,i+CONC);
      await Promise.all(batch.map(async l=>{
        try{
          const r=await fetch(wh,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:l.url})});
          const j=await r.json().catch(()=>({}));
          if(!j || j.ok===false) return;   // lookup itself failed — leave the lead as-is
          const subs=String(j.subs||'').trim(), cid=String(j.channelId||'').trim(), nm=String(j.name||'').trim();
          // Only flag BROKEN when the lookup explicitly says the channel doesn't
          // exist (a real 404). An empty response is NOT proof the link is bad —
          // it happens for @handle / custom (/c/, /user/) URLs the lookup can't
          // resolve and when the API is rate-limited/quota'd — so those stay as-is
          // (and any earlier false "broken" flag gets cleared by the else branch).
          const dead = j.notFound === true;
          // Only record when the bad-link verdict actually FLIPS, so a repeat
          // sweep doesn't stack an identical entry on every lead each time.
          const actor=(currentUser&&currentUser.name)||'System';
          if(dead){
            broken++;
            setLeads(ls=>ls.map(x=>x.id===l.id?{...x, urlBroken:true,
              history: x.urlBroken ? x.history : pushHist(x,[histEvent(actor,'link',{to:'broken',via:'URL verify'})])}:x));
          } else {
            good++;
            setLeads(ls=>ls.map(x=>x.id===l.id?{...x,
              followers: String(x.followers||'').trim()?x.followers:(subs||x.followers),
              channelId: x.channelId||cid,
              channelName: (nm && (!x.channelName || /^Row \d+$/.test(x.channelName)))?nm:x.channelName,
              urlBroken: false,
              history: x.urlBroken ? pushHist(x,[histEvent(actor,'link',{to:'working',via:'URL verify'})]) : x.history,
            }:x));
          }
        }catch(e){}
      }));
    }
    addToast(`✓ URLs verified — ${good} working${broken?` · ⚠ ${broken} broken (flagged "bad link")`:''}`, broken?'info':'success');
  }

  // Agency Sheets import: add the parsed leads to the global pool (deduped per
  // channel+rep, like a normal import) AND attach them to the agency folder by
  // leadKey — including leads that already existed, so the folder is complete.
  function importAgencyLeads(folderId,parsedLeads){
    const arr=Array.isArray(parsedLeads)?parsedLeads:[];
    setLeads(existing=>{
      const seen=new Set(existing.map(l=>leadKey(l)+'|'+(l.assignedTo||'')));
      const arch=archivedKeysRef.current;
      const fresh=[];
      const importerName=(currentUser&&currentUser.name)||'';
      arr.forEach(l=>{ const bare=leadKey(l); if(bare&&arch.has(bare)) return; const k=bare+'|'+(l.assignedTo||''); if(bare&&seen.has(k)) return; seen.add(k);
        const who=l.scrapedBy||importerName||'';
        fresh.push({...l,source:'import',scrapedBy:who||null,history:pushHist(l,[histEvent(who,'scraped',{via:'agency import'})])}); });
      return [...existing,...fresh];
    });
    const keys=[...new Set(arr.map(leadKey).filter(Boolean))];
    setAgencies(a=>a.map(f=>f.id===folderId?{...f,leadKeys:[...new Set([...(f.leadKeys||[]),...keys])]}:f));
    logH('🏢',`Agency import: ${arr.length} lead(s) added to a folder`);
    checkAndTagFromClose(arr,'agency-imported');   // flag any that already exist in Close
    return keys.length;
  }

  function addDiscovered(items){
    const arr=Array.isArray(items)?items:[];
    const myName=(currentUser&&currentUser.name)||'';
    // Skip any scraped channel already in the dashboard — Pending, Contacted,
    // For Recycle, assigned, anywhere. Matched by normalised channel id so a
    // URL-only Pending lead still matches a scraped channelId.
    const seen=new Set(leads.map(leadKey).filter(Boolean));
    const arch=archivedKeysRef.current;
    const fresh=[]; let skipped=0, skippedArch=0, skippedBad=0;
    // Never re-scrape an email that's in the Invalid Emails tab (tagged Invalid or
    // ZeroBounce-dead) — plus the server's blocked_emails list.
    const bad=new Set(BLOCKED_EMAILS);
    leads.forEach(l=>{ if(inInvalidTab(l)) leadEmailsLc(l).forEach(e=>bad.add(e)); });
    arr.forEach(l=>{
      if(leadEmailsLc(l).some(e=>bad.has(e))){ skippedBad++; return; }
      const k=leadKey(l);
      if(k && arch.has(k)){ skippedArch++; return; }  // deliberately archived — don't resurface
      if(k && seen.has(k)){ skipped++; return; }   // already in your leads
      if(k) seen.add(k);
      // Stamp who scraped it + open its timeline with that fact.
      const who=l.scrapedBy||myName;
      fresh.push({...l, scrapedBy: who, source:'scraper', history: pushHist(l,[histEvent(who,'scraped',{via:'scraper'})])});
    });
    if(fresh.length) setLeads(existing=>{
      // Re-dedupe vs the LATEST existing (live-sync could have changed it).
      const cur=new Set(existing.map(leadKey).filter(Boolean));
      const add=fresh.filter(l=>{ const k=leadKey(l); if(k&&cur.has(k)) return false; if(k)cur.add(k); return true; });
      return [...add,...existing];   // newest first (top of the list)
    });
    logH('🔎',`Discovery: ${fresh.length} new channel(s) added${skipped>0?` · ${skipped} already in your leads`:''}${skippedArch>0?` · ${skippedArch} in archive`:''}${(skipped||skippedArch)?' — skipped':''}`);
    if(skipped>0) addToast(`⏭ ${skipped} channel(s) already in your leads (Pending/Contacted/etc.) — skipped`,'info');
    if(skippedArch>0) addToast(`🗄 ${skippedArch} channel(s) are in your Archive — skipped (restore them to work again)`,'info');
    if(skippedBad>0){ addToast(`⛔ ${skippedBad} channel(s) skipped — their email is in Invalid Emails`,'info'); logH('⛔',`Discovery: ${skippedBad} channel(s) with an invalid email skipped`); }
  }

  // Normalize a lead object coming back from Close (via n8n) into the shape
  // the dashboard expects, so missing fields don't crash the UI.
  function normalizeLead(x,i){
    x=x||{};
    // Tolerant of both dashboard-shaped leads and RAW Close lead objects
    // (name, contacts[].emails[].email, status_label, our pipe-text description).
    const meta=parseCloseDescription(x.description);
    // Close custom fields come back keyed as `custom.<id>`; getCf reads ours.
    const cf=(config.closeFields)||{};
    const getCf=(k)=> cf[k] ? x['custom.'+cf[k]] : undefined;
    const closeId = x.closeLeadId || x.close_id || (typeof x.id==='string' && /^lead_/.test(x.id) ? x.id : null);
    let emails = Array.isArray(x.emails)?x.emails:(x.email?[x.email]:[]);
    if(!emails.length && Array.isArray(x.contacts))
      emails = x.contacts.flatMap(c=>(c&&c.emails||[]).map(e=>e&&e.email).filter(Boolean));
    let tags = Array.isArray(x.tags)?x.tags:[];
    if(!tags.length){ const st=getCf('status')||meta.status||x.status_label; if(st){ const t=canonTag(st); if(t) tags=[t]; } }
    let campaigns = Array.isArray(x.campaigns)?x.campaigns:[];
    if(!campaigns.length){ const c=getCf('campaign')||meta.campaign; if(c) campaigns = String(c).split(/[;,/]/).map(s=>s.trim()).filter(Boolean); }
    return {
      id: (typeof x.id==='number') ? x.id : (Date.now()+Math.floor(Math.random()*1e6)+i),
      closeLeadId: closeId,
      channelName: x.channelName || x.name || x.display_name || ('lead_'+(i+1)),
      url: x.url || meta.url || '', platform: x.platform || getCf('platform') || meta.platform || 'YouTube', niche: x.niche || getCf('niche') || meta.niche || '',
      followers: x.followers || getCf('followers') || meta.followers || '', emails,
      thumbnail: x.thumbnail || '', channelId: x.channelId || '',
      tags, campaigns,
      // Dates are normalised to YYYY-MM-DD here — a sheet's "7/14/26" would
      // otherwise never match any date window and the lead would drop out of
      // Home, the KPIs and the rep dashboard's day view.
      assignedTo: x.assignedTo || getCf('rep') || meta.rep || null, dateAssigned: toYmd(x.dateAssigned || getCf('assigned') || meta.assigned || '') || null,
      lastContactDate: toYmd(x.lastContactDate||'') || null, contactDateManual: x.contactDateManual || false,
      scrapedBy: x.scrapedBy || null,   // permanent record of who originally sourced it — must survive normalization
      history: Array.isArray(x.history) ? x.history : [],   // append-only per-lead timeline — must survive normalization too
      qualifiedBy: x.qualifiedBy || null, handedOffAt: x.handedOffAt || null, inClose: x.inClose || false, urlBroken: x.urlBroken || false, channels: Array.isArray(x.channels)?x.channels:[],
      links: Array.isArray(x.links)?x.links:[],
      addedAt: x.addedAt || null,
      agency: x.agency || null,
      // Who worked the lead before it aged out into For Recycle. The recycle job
      // unassigns the lead so anyone can pick it up; this keeps the attribution.
      recycledFrom: x.recycledFrom || null, recycledAt: x.recycledAt || null,
      // The lead's current Close status_label, backfilled from Close in the
      // Contacted/Recycle views. Powers the "rejected in Close" badge.
      closeStatus: x.closeStatus || null,
      // Set on an archived duplicate that was folded into the record a rep works,
      // so the merge stays traceable (and undoable) from the Archive tab.
      mergedInto: x.mergedInto || null, mergedAt: x.mergedAt || null,
      // Admin QA review. Unset reads as "Awaiting", so nothing needs backfilling.
      qaStatus: x.qaStatus==='Done QA' ? 'Done QA' : null, qaBy: x.qaBy || null, qaAt: x.qaAt || null,
      // Per-lead SmartReach push record — makes the daily send count measurable.
      smartReachAt: x.smartReachAt || null, smartReachCampaign: x.smartReachCampaign || null,
      source: x.source,
    };
  }

  // Auto-file leads that carry an `agency` name into the matching Agency-tab
  // folder (one per rep+agency), creating the folder if needed. Drives the
  // Google-Form workflow: rep bulk-imports an agency's roster → lands in Close
  // with the agency name → on load it appears under that agency's folder.
  function autoFileAgencies(ls){
    const groups={};
    (ls||[]).forEach(l=>{
      const ag=String(l.agency||'').trim(); if(!ag) return;
      const k=leadKey(l); if(!k) return;
      const owner=l.assignedTo||'';
      const id=owner+'|||'+ag.toLowerCase();
      (groups[id]=groups[id]||{name:ag,owner,keys:new Set()}).keys.add(k);
    });
    const list=Object.values(groups);
    if(!list.length) return;
    setAgencies(prev=>{
      let next=[...prev];
      list.forEach(g=>{
        let folder=next.find(f=>f.owner===g.owner && String(f.name||'').toLowerCase()===g.name.toLowerCase());
        if(!folder){
          folder={id:'ag_'+Date.now()+'_'+Math.floor(Math.random()*1e6),name:g.name,owner:g.owner,leadKeys:[],createdAt:new Date().toISOString(),source:'google-form'};
          next=[...next,folder];
        }
        const merged=[...new Set([...(folder.leadKeys||[]),...g.keys])];
        next=next.map(f=>f.id===folder.id?{...f,leadKeys:merged}:f);
      });
      return next;
    });
  }

  // Pull replies/interest from the SmartReach + Close feeds (when wired) and
  // merge into the 🔔 panel. No-op (with a hint) until the webhooks are set.
  // Pull the rep's replies (Close incoming emails + SmartReach) from the single
  // `replies` Edge Function. Employees get their own feed; admins get everyone's.
  function loadReplies(opts){
    opts=opts||{};
    const wh=(config.repliesWebhook||'').trim();
    if(!wh || wh.includes('your-')){ if(!opts.silent) addToast('Replies feed isn’t connected yet','info'); return; }
    setRepliesLoading(true);
    const who=(isAdmin && bellScope==='all') ? 'all' : ((currentUser&&currentUser.name)||''); // own account, unless an admin opts into 'all'
    fetch(wh,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({rep:who})})
      .then(r=>r.ok?r.json():null)
      .then(d=>{
        const arr=d?(Array.isArray(d)?d:(d.replies||d.data||[])):[];
        const seen={}, uniq=[];
        arr.map(normalizeReply).forEach(r=>{ const k=replyKey(r); if(!seen[k]){seen[k]=1;uniq.push(r);} });
        setReplies(uniq);
        if(!opts.silent) addToast(`Loaded ${uniq.length} repl${uniq.length===1?'y':'ies'}`,'success');
      })
      .catch(()=>{ if(!opts.silent) addToast('Couldn’t load replies','error'); })
      .finally(()=>setRepliesLoading(false));
  }
  // Auto-load on login + refresh every 2 min so reps are notified without clicking.
  useEffect(()=>{
    if(!currentUser || !(config.repliesWebhook||'').trim()) return;
    loadReplies({silent:true});
    const t=setInterval(()=>loadReplies({silent:true}), 120000);
    return ()=>clearInterval(t);
  },[currentUser && currentUser.name, bellScope]);
  // Admins-only: poll activity_log for SmartReach sends so the bell alerts them
  // whenever a rep pushes leads to SmartReach. Success lines start "SmartReach: "
  // (failures read "SmartReach send failed…", excluded by the ':' after the word).
  useEffect(()=>{
    if(!SB || !isAdmin){ setSrSends([]); return; }
    let stop=false;
    // Pull the last 7 days (cap 300) so the bell can show a full week of SmartReach
    // history, not just the newest handful. The default view still shows only the
    // recent few; the "7 days" toggle reveals the rest.
    const since=new Date(Date.now()-7*864e5).toISOString();
    const load=()=>{ try{ SB.from('activity_log').select('id,created_at,actor,text').ilike('text','SmartReach:%').gte('created_at',since).order('created_at',{ascending:false}).limit(300)
      .then(({data})=>{ if(stop||!Array.isArray(data)) return; setSrSends(data.map(r=>({id:'sr_'+r.id, rep:r.actor||'', text:r.text||'', when:r.created_at}))); },()=>{}); }catch(e){} };
    load();
    const t=setInterval(load, 120000);
    return ()=>{ stop=true; clearInterval(t); };
  },[isAdmin]);

  function loadFromClose(opts){
    opts=opts||{};
    const wh=(config.closeLoadWebhook||'').trim();
    if(!wh || wh.includes('your-')){ if(!opts.silent) addToast('Set the Close Load Webhook in ⚙ Customize','info'); return; }
    setCloseSyncing(true);
    if(!opts.silent) addToast('Loading leads from Close…','info');
    fetch(wh,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})
      .then(r=>{ if(!r.ok) throw new Error('HTTP '+r.status); return r.text(); })
      .then(text=>{
        if(!text || !text.trim()){ if(!opts.silent) addToast('Close returned no leads','info'); return; }
        let data; try{ data=JSON.parse(text); }catch(e){ addToast('Close load: response was not JSON','error'); return; }
        const arr=Array.isArray(data)?data:(data.leads||data.results||data.data||[]);
        const loaded=arr.map(normalizeLead).map(l=>({...l,fromClose:true}));  // tag for the Close Leads Data tab
        setLeads(loaded);
        autoFileAgencies(loaded);
        const agencyCount=loaded.filter(l=>l.agency).length;
        if(agencyCount) logH('🏢',`Auto-filed ${agencyCount} agency lead(s) into Agency folders`);
        logH('☁️',`Loaded ${loaded.length} lead(s) from Close`);
        if(!opts.silent) addToast(`✓ Loaded ${loaded.length} lead(s) from Close`,'success');
      })
      .catch(e=>{ if(!opts.silent) addToast('Close load failed: '+e.message,'error'); reportError('loadFromClose', e); })
      .finally(()=>setCloseSyncing(false));
  }

  function saveToClose(){
    const wh=(config.closeWebhook||'').trim();
    if(!wh || wh.includes('your-')){ addToast('Set the Close Save Webhook in ⚙ Customize','info'); return; }
    if(!leads.length){ addToast('No leads to save','info'); return; }
    setCloseSyncing(true);
    addToast(`Saving ${leads.length} lead(s) to Close…`,'info');
    fetch(wh,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'close.create', rep:null, leads:leads.map(toCloseLeadItem)})})
      .then(r=>{ if(!r.ok) throw new Error('HTTP '+r.status); return r.text(); })
      .then(text=>{
        // Optional: Close returns [{id, closeLeadId}] so we can update without duplicating next time.
        let data=null; try{ data=text&&text.trim()?JSON.parse(text):null; }catch(e){}
        const idMap=Array.isArray(data)?data:(data&&Array.isArray(data.saved)?data.saved:null);
        if(idMap){
          const byId={}; idMap.forEach(m=>{ if(m && m.id!=null) byId[m.id]=m.closeLeadId||m.close_id; });
          setLeads(ls=>ls.map(l=>byId[l.id]?{...l,closeLeadId:byId[l.id]}:l));
        }
        logH('☁️',`Saved ${leads.length} lead(s) to Close`);
        addToast(`✓ Saved ${leads.length} lead(s) to Close`,'success');
      })
      .catch(e=>{ addToast('Close save failed: '+e.message,'error'); reportError('closeSave', e); })
      .finally(()=>setCloseSyncing(false));
  }

  // Load shared LEADS from Supabase once on start (the team source of truth).
  useEffect(()=>{
    loadLeadsFromSupabase().then(res=>{
      const loaded=res&&res.items;
      if(loaded && loaded.length){
        supabaseHadLeadsRef.current=true;
        const snap={}; loaded.forEach(l=>snap[String(l.id)]=sstr(l));
        leadsSyncRef.current=snap;
        leadVersionsRef.current=(res&&res.versions)||{};
        setLeads(loaded);
      }
      // Seed the incremental-poll cursor with the newest updated_at from this full
      // load, so the very first poll fetches only rows changed since page-open.
      if(res&&res.cursor) leadsCursorRef.current=res.cursor;
      setLeadsReady(true);
    });
    // Load the archived channel keys so scraper/import dedup stays archive-aware.
    loadArchivedKeysFromSupabase().then(keys=>{ if(Array.isArray(keys)) archivedKeysRef.current=new Set(keys); });
    // Load the shared, persisted activity history (team-wide) so the History tab
    // shows real activity instead of an empty in-memory list.
    // Undo now survives a reload (the payload used to be session-only, which
    // quietly made every reloaded entry dead). We deliberately DON'T pull the
    // payloads here — only the has_payload flag — so 200 rows of undo data don't
    // ride along on every page load. The payload is fetched when Undo is clicked.
    // 800, not 200: the History tab now groups actions into sessions and is the
    // thing you use to work out WHAT to restore, so it has to reach back past a
    // single busy morning. Payloads are still excluded, so the rows stay light.
    try{ if(SB) SB.from('activity_log').select('id,created_at,actor,icon,text,has_payload,payload_type').order('created_at',{ascending:false}).limit(800)
      .then(({data})=>{ if(Array.isArray(data)&&data.length) setHistory(data.map(r=>({id:'db_'+r.id, icon:r.icon||'•', text:r.text||'', actor:r.actor||'', ts:r.created_at, time:new Date(r.created_at).toLocaleString('en-CA',{hour12:false}).replace(',',''), restorable:!!r.has_payload, restoreType:r.payload_type||null, restore:null, dbId:r.id}))); }, ()=>{}); }catch(e){}
  },[]);

  // Persist lead changes to Supabase (debounced, upsert-only — deletes go through
  // delL). Diffs against the last-synced snapshot so only changed leads are sent.
  useEffect(()=>{
    if(!SB || !leadsReady) return;
    const h=setTimeout(()=>{
      const prev=leadsSyncRef.current, snap={}, changed=[];
      leads.forEach(l=>{ const k=String(l.id), j=sstr(l); snap[k]=j; if(prev[k]!==j) changed.push(l); });
      // Stamp every locally-changed lead BEFORE the write goes out, so any poll
      // whose fetch is already in flight knows its answer is stale for this lead.
      const now=Date.now(); changed.forEach(l=>{ writeStampRef.current[String(l.id)]=now; });
      if(changed.length){
        // Mark leads as synced ONLY AFTER the write CONFIRMS. Until then they stay
        // "dirty", so the 15s refresh poll can't read stale rows mid-write and
        // revert a just-made edit. On failure we leave the snapshot old so it retries.
        syncLeadsToSupabase(changed, leadVersionsRef.current).then(res=>{
          if(!res || !res.ok){
            // Network/RPC failure (e.g. the server is overloaded). DON'T drop the
            // edit: the snapshot isn't advanced, so these leads stay "dirty" and
            // will re-send. The effect only re-runs on a leads change otherwise, so
            // ACTIVELY retry after a short delay — a failed save must never just sit
            // unsent — and tell the rep (throttled) so they know it isn't saved yet.
            saveFailingRef.current=true;
            const t=Date.now();
            if(t - saveFailToastRef.current > 20000){ saveFailToastRef.current=t; addToast('Couldn’t save your last change yet — the server may be busy. Keeping it and retrying…','error'); }
            setTimeout(()=>setSyncRetryTick(x=>x+1), 5000);
            return;
          }
          saveFailingRef.current=false;   // a save got through — clear the failing flag
          // Accepted writes: advance our known version so the next edit isn't rejected.
          (res.accepted||[]).forEach(a=>{ leadVersionsRef.current[String(a.id)]=a.version; });
          // Rejected = the row moved on while we were writing. DON'T throw the rep's
          // edit away — that is what made tags "revert": a background no-op write
          // bumps the version, our save is rejected, and the rep's tagging is
          // replaced by the older server row. Instead re-apply just the fields THEY
          // changed on top of the server's newer row and push once more.
          if(res.rejected && res.rejected.length){
            const byId={}, merged={};
            res.rejected.forEach(r=>{
              const id=String(r.id); byId[id]=r;
              leadVersionsRef.current[id]=r.version;          // write against the fresh version
              if(r.data) snap[id]=sstr(r.data);      // provisional; corrected below if we merge
            });
            setLeads(cur=>cur.map(l=>{
              const id=String(l.id), r=byId[id];
              if(!r || !r.data) return l;
              // reason:'regression' — the server refused this write because it would
              // have reset a worked lead back to blank (no tags, no owner, no new
              // history). That is never a real edit, so take the server's row flat
              // and do NOT retry: re-applying our fields would just re-push the blank.
              // 'owner' / 'tags' — the server refused a write that changed the owner
              // or the tags without recording anything, i.e. a stale copy rather than
              // an edit. Take theirs and NEVER retry: re-applying our fields would
              // just re-push the stale value and restart the ping-pong.
              if(r.reason==='regression' || r.reason==='owner' || r.reason==='tags') return r.data;
              let base=null; try{ base=JSON.parse(prev[id]||'null'); }catch(e){}
              const m=mergeLeadEdit(r.data, l, base);
              if(m!==r.data){ merged[id]=m; return m; }        // our edit survived — keep + re-push
              return r.data;                                   // we changed nothing → take theirs
            }));
            const retry=Object.values(merged);
            if(retry.length){
              // Leave these OUT of the synced snapshot so they stay dirty until the
              // retry confirms; the poll therefore can't overwrite them meanwhile.
              retry.forEach(m=>{ delete snap[String(m.id)]; writeStampRef.current[String(m.id)]=Date.now(); });
              syncLeadsToSupabase(retry, leadVersionsRef.current).then(r2=>{
                if(!r2 || !r2.ok) return;
                (r2.accepted||[]).forEach(a=>{ leadVersionsRef.current[String(a.id)]=a.version; });
                // Give up after ONE retry so we can never loop; say so honestly.
                // CRITICAL: adopt the server's row for anything still rejected.
                // Leaving it dirty was not a no-op — the poll skips dirty leads
                // (it keeps the local copy), so the lead never converged and the
                // debounce re-pushed it forever. That is the ping-pong that drove
                // JC's leads to version 50 and kept pulling them back off Rein.
                if(r2.rejected && r2.rejected.length){
                  const take={};
                  r2.rejected.forEach(r=>{ if(r&&r.data){ const id=String(r.id);
                    take[id]=r.data;
                    leadVersionsRef.current[id]=r.version;
                    leadsSyncRef.current[id]=sstr(r.data);   // clean → poll may adopt again
                    delete writeStampRef.current[id];
                  }});
                  if(Object.keys(take).length) setLeads(cur=>cur.map(l=>take[String(l.id)]||l));
                  addToast(`${r2.rejected.length} edit(s) couldn't be saved — someone else changed those leads first. Showing their version; please re-check.`,'error');
                  reportError('syncRetryRejected', new Error(r2.rejected.length+' lead(s) still rejected after merge'));
                }
              });
            }
            const blanked=res.rejected.filter(r=>r.reason==='regression').length;
            const flipped=res.rejected.filter(r=>r.reason==='owner').length;
            if(blanked>0){
              addToast(`${blanked} lead(s) were about to be reset to blank — the server blocked it and kept the saved version`,'error');
              reportError('syncGuardRegression', new Error(blanked+' lead(s) blocked from being reset to blank'));
            }
            if(flipped>0){
              addToast(`${flipped} lead(s) were about to be moved back to their old owner — the server blocked it and kept the current one`,'error');
              reportError('syncGuardOwner', new Error(flipped+' lead(s) blocked from an unrecorded owner change'));
            }
            const retagged=res.rejected.filter(r=>r.reason==='tags').length;
            if(retagged>0){
              addToast(`${retagged} lead(s) were about to have their tags rolled back — the server blocked it and kept the saved tags`,'error');
              reportError('syncGuardTags', new Error(retagged+' lead(s) blocked from an unrecorded tag change'));
            }
            const blocked=blanked+flipped+retagged;
            const adopted=res.rejected.length-retry.length-blocked;
            if(adopted>0) addToast(`${adopted} lead(s) were updated by someone else — refreshed to the latest`,'info');
          }
          leadsSyncRef.current=snap;
        });
      } else {
        leadsSyncRef.current=snap;
      }
    }, 1000);
    return ()=>clearTimeout(h);
  },[leads,leadsReady,syncRetryTick]);

  // Last-resort data-loss guard: if a save is actively failing AND there are still
  // unsynced changes, warn before the tab unloads — a reload would drop the edit
  // that hasn't reached the server yet. Only fires during a real failure, so it
  // never nags on a normal (fast) save.
  useEffect(()=>{
    const onBeforeUnload=(e)=>{
      if(!saveFailingRef.current) return;
      const s=leadsSyncRef.current||{};
      const dirty=(leads||[]).some(l=>sstr(l)!==(s[String(l.id)]||'~none~'));
      if(dirty){ e.preventDefault(); e.returnValue=''; return ''; }
    };
    window.addEventListener('beforeunload',onBeforeUnload);
    return ()=>window.removeEventListener('beforeunload',onBeforeUnload);
  },[leads]);

  // Live cross-user sync: every 30s (only while the tab is visible) pull the shared leads table and merge, so one
  // rep's additions/edits (and cross-rep DUPLICATES) show up for everyone without
  // a manual reload. Local unsaved edits are preserved; leads another rep deleted
  // are dropped. Returns the SAME array reference when nothing changed (no churn).
  useEffect(()=>{
    if(!SB || !leadsReady) return;
    let stop=false, tick=0;
    // Merge a batch of remote rows into local state. isFull=true means `remote` is
    // the COMPLETE active set, so a local lead missing from it was archived/deleted
    // elsewhere and should drop (with the dirty/unsynced guards). isFull=false (the
    // incremental poll) only updates/adds — a lead's absence just means "unchanged".
    const applyRemote=(remote, remoteVersions, fetchStartedAt, isFull)=>{
      const remoteById={}; remote.forEach(l=>remoteById[String(l.id)]=l);
      setLeads(local=>{
        const synced=leadsSyncRef.current||{};
        const localIds=new Set(local.map(l=>String(l.id)));
        const out=[];
        local.forEach(l=>{
          const id=String(l.id), r=remoteById[id];
          const dirty=sstr(l)!==synced[id];         // local edit not yet pushed
          // Edited while this fetch was in flight → the response predates the edit
          // and can't be trusted for this lead (this guarded Pending→Potential reverts).
          const staleForThisLead=(writeStampRef.current[id]||0)>=fetchStartedAt;
          if(r===undefined){
            // Incremental batch: unchanged → always keep. Full batch: gone from the
            // active set (archived/deleted) → drop, unless it's a local/unsaved edit.
            if(!isFull || !(id in synced) || dirty || staleForThisLead) out.push(l);
          }
          // Adopting the shared row: track its version AND mark it synced. Skipping
          // the synced-snapshot update made the next debounce treat every adopted row
          // as a local edit and re-push it — two tabs then ping-pong forever, churning
          // versions and REJECTING reps' real tags (the "tag keeps reverting" storm).
          else { const take=(dirty||staleForThisLead)?l:r; out.push(take); if(take===r){ leadVersionsRef.current[id]=remoteVersions[id]; leadsSyncRef.current[id]=sstr(r); } }
        });
        remote.forEach(l=>{ const id=String(l.id); if(!localIds.has(id)){ out.push(l); leadVersionsRef.current[id]=remoteVersions[id]; leadsSyncRef.current[id]=sstr(l); } });   // new from other reps → track version + mark synced
        // SELF-HEAL: never let the same id sit in the array twice. If `local` was
        // already corrupted (a lead duplicated + another evicted — the phantom-
        // "duplicates" + undercount bug from unstable pagination), collapse the
        // duplicates here so open tabs recover on the next sync without a reload.
        // A fullSync also re-adds any evicted lead (it's in remote, not in localIds).
        if(new Set(out.map(l=>String(l.id))).size !== out.length){
          const seen=new Set(), ded=[];
          for(const l of out){ const id=String(l.id); if(!seen.has(id)){ seen.add(id); ded.push(l); } }
          return ded;
        }
        if(out.length===local.length){
          const lm={}; local.forEach(l=>lm[String(l.id)]=sstr(l));
          if(out.every(l=>lm[String(l.id)]===sstr(l))) return local;  // no change → no churn
        }
        return out;
      });
    };
    // FULL sync: pull the entire active table and merge — authoritative, so it also
    // drops archived/deleted leads and re-seeds the incremental cursor. Runs on focus
    // and every 5 min as a backstop; the frequent 30s poll below is incremental.
    let lastFullAt=Date.now();   // the initial load counts as a full pull
    const fullSync=()=>{
      if(stop || (typeof document!=='undefined' && document.hidden)) return;
      lastFullAt=Date.now();
      const fetchStartedAt=lastFullAt;
      loadLeadsFromSupabase().then(res=>{
        if(stop || !res || !Array.isArray(res.items)) return;
        if(res.cursor) leadsCursorRef.current=res.cursor;
        applyRemote(res.items, res.versions||{}, fetchStartedAt, true);
      }).catch(()=>{});
    };
    // INCREMENTAL poll (every 30s): fetch ONLY rows changed since the cursor — the
    // cheap common case that replaces re-downloading the whole ~21MB table each tick
    // (that mass re-pull, team-wide at once, was the load spike). Archives/deletes and
    // any boundary miss are reconciled by fullSync (≤5 min, or instantly on focus).
    const incSync=()=>{
      if(stop || (typeof document!=='undefined' && document.hidden)) return;
      // Every ~2min refresh the archived-keys set too, so an archive done by another
      // admin propagates (keeps re-scrapes of it skipped everywhere).
      if((tick++ %4)===0){ loadArchivedKeysFromSupabase().then(keys=>{ if(!stop && Array.isArray(keys)) archivedKeysRef.current=new Set(keys); }); }
      const cursor=leadsCursorRef.current;
      if(!cursor){ fullSync(); return; }   // no cursor yet → establish one with a full pull
      const fetchStartedAt=Date.now();
      loadLeadsSince(cursor).then(res=>{
        if(stop || !res || !Array.isArray(res.items)) return;
        if(res.cursor) leadsCursorRef.current=res.cursor;
        if(res.items.length) applyRemote(res.items, res.versions||{}, fetchStartedAt, false);
      }).catch(()=>{});
    };
    const ivInc=setInterval(incSync, 30000);
    const ivFull=setInterval(fullSync, 300000);   // 5-min authoritative backstop
    // Refresh-on-focus: a tab that was backgrounded holds stale leads. Do a CHEAP
    // incremental sync (only rows changed since the cursor) on every focus — a FULL
    // re-pull of all active leads on every tab switch was the main source of
    // slowness once the active set grew large (23k+). Only fall back to a full pull
    // after a long absence (>5 min) so archives/deletes are still reconciled.
    const onVisible=()=>{
      if(document.visibilityState!=='visible') return;
      if(Date.now()-lastFullAt>300000) fullSync(); else incSync();
    };
    document.addEventListener('visibilitychange',onVisible);
    window.addEventListener('focus',onVisible);
    return ()=>{ stop=true; clearInterval(ivInc); clearInterval(ivFull); document.removeEventListener('visibilitychange',onVisible); window.removeEventListener('focus',onVisible); };
  },[leadsReady]);

  // New-build detection: if the deployed page changes (a new deploy), this tab is
  // running old code — surface a Reload banner so nobody unknowingly stays on a
  // stale build (pre-fix builds could still clobber). When a newer build is known
  // and the tab is hidden with nothing unsaved, reload quietly so it's fresh on
  // return. Uses the page's etag — no build step or extra file required.
  const [updateAvailable,setUpdateAvailable]=useState(false);
  const updateAvailableRef=useRef(false); updateAvailableRef.current=updateAvailable;
  const leadsLiveRef=useRef(leads); leadsLiveRef.current=leads;
  useEffect(()=>{
    let stop=false, baseline=null, lastActive=Date.now();
    const bump=()=>{ lastActive=Date.now(); };
    const acts=['mousemove','mousedown','keydown','scroll','touchstart'];
    acts.forEach(ev=>window.addEventListener(ev,bump,{passive:true}));
    const tag=()=>fetch(location.pathname+'?_v='+Date.now(),{method:'HEAD',cache:'no-store'})
      .then(r=> r.headers.get('etag')||r.headers.get('last-modified')||r.headers.get('content-length')).catch(()=>null);
    const check=()=>{ if(stop) return; tag().then(t=>{ if(stop||!t) return; if(baseline==null){ baseline=t; return; } if(t!==baseline) setUpdateAvailable(true); }); };
    check();  // establishes the baseline
    const iv=setInterval(check,180000);   // re-check every 3 min
    const hasUnsaved=()=>{ const s=leadsSyncRef.current||{}; return (leadsLiveRef.current||[]).some(l=>sstr(l)!==(s[String(l.id)]||'~none~')); };
    // Once a new build is live, keep EVERY tab in sync without needing a click:
    // reload as soon as it's safe — the tab is backgrounded OR the user has been
    // idle ~90s — but NEVER mid-edit (skips while there are unsaved lead changes).
    // Idle times differ per person, so reloads stagger naturally (no stampede).
    const idle=setInterval(()=>{
      if(stop||!updateAvailableRef.current||hasUnsaved()) return;
      if(document.visibilityState!=='visible' || (Date.now()-lastActive)>90000){ try{ location.reload(); }catch(e){} }
    },15000);
    const onVis=()=>{
      if(document.visibilityState==='visible'){ check(); }
      else if(updateAvailableRef.current && !hasUnsaved()){ try{ location.reload(); }catch(e){} }  // reload quietly while away
    };
    document.addEventListener('visibilitychange',onVis);
    window.addEventListener('focus',onVis);
    return ()=>{ stop=true; clearInterval(iv); clearInterval(idle); acts.forEach(ev=>window.removeEventListener(ev,bump)); document.removeEventListener('visibilitychange',onVis); window.removeEventListener('focus',onVis); };
  },[]);

  // Auto-load from Close after login ONLY if Supabase had no leads yet (first-time
  // setup); otherwise Supabase is the source and we don't overwrite it.
  useEffect(()=>{
    if(currentUser && leadsReady && !supabaseHadLeadsRef.current && !closeLoadedRef.current){
      const wh=(config.closeLoadWebhook||'').trim();
      if(wh && !wh.includes('your-')){ closeLoadedRef.current=true; loadFromClose({silent:true}); }
    }
  },[currentUser,leadsReady]);

  // Load shared profiles from Supabase once on start, then re-render so avatars
  // / titles / birthdays reflect the team-wide data.
  useEffect(()=>{ loadProfilesFromSupabase().then(()=>setProfileTick(t=>t+1)); },[]);
  // Load the team's saved dashboard config (sales reps, status tags, tabs,
  // campaigns…) so an admin's Customize changes apply on every browser, not
  // just where they were made. Merged over the code defaults.
  useEffect(()=>{ loadAppConfigFromSupabase().then(saved=>{ if(saved) setConfig(c=>mergeConfig(c,saved)); }); },[]);
  // Per-rep YouTube API keys are shared via Supabase — merge them into config on
  // load so a rep on their own browser picks up the key the admin set for them.
  useEffect(()=>{ loadRepApiKeysFromSupabase().then(map=>{ if(map&&Object.keys(map).length) setConfig(c=>({...c,repApiKeys:{...(c.repApiKeys||{}),...map}})); }); },[]);

  function importToClose(rep,repLeads){
    const CLOSE_WEBHOOK=(config.closeWebhook||'').trim();
    if(!CLOSE_WEBHOOK || CLOSE_WEBHOOK.includes('your-')){ addToast('Set the Close Save Webhook in ⚙ Customize first','info'); return; }
    if(!repLeads || !repLeads.length){ addToast(`No leads to send for ${rep}`,'info'); return; }
    // Confirmation guard — sending creates real records in Close, so a single
    // stray click shouldn't fire it. Show exactly what will go and require a yes.
    const preview=repLeads.slice(0,6).map(l=>'• '+(l.channelName||'(unnamed)')).join('\n');
    const more=repLeads.length>6?`\n…and ${repLeads.length-6} more`:'';
    if(!window.confirm(`Send ${repLeads.length} lead(s) to Close.io for ${rep}?\n\n${preview}${more}\n\n⚠ This CREATES them as leads in your Close CRM. Only continue if you're ready to import — otherwise cancel.`)) return;
    // Plain field shape for the Close push Edge Function (it builds the Close
    // body + custom fields server-side). Status is NOT sent — reps set it in
    // Close manually. The function returns each lead's Close id so we can store
    // closeLeadId → a future push UPDATES in place instead of duplicating.
    const payload={ rep, leads:repLeads.map(l=>({
      closeLeadId: l.closeLeadId||null,
      name: l.channelName||'',
      url: l.url||'',
      platform: l.platform||'',
      niche: l.niche||'',
      followers: l.followers||'',
      campaign: (l.campaigns||[]).join(', '),
      assignedTo: l.assignedTo||'',
      dateAssigned: l.dateAssigned||'',
      email: (l.emails||[])[0]||'',
    })) };
    const orderedIds=repLeads.map(l=>l.id);
    setCloseSyncing(true);
    addToast(`Sending ${repLeads.length} lead(s) to Close.io for ${rep}…`,'info');
    fetch(CLOSE_WEBHOOK,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
      .then(r=>{ if(!r.ok) throw new Error('HTTP '+r.status); return r.json(); })
      .then(resp=>{
        const results=(resp&&resp.results)||[];
        const failed=results.filter(r=>r && r.ok===false).length;
        // Mark Imported + store each lead's Close id (matched by order) so a
        // re-push updates in place rather than creating a duplicate.
        const me=(currentUser&&currentUser.name)||'';
        setLeads(ls=>ls.map(l=>{ const idx=orderedIds.indexOf(l.id); if(idx<0) return l; const r=results[idx];
          if(r && r.ok===false) return l;   // failed pushes don't get a timeline entry
          return {...l, importedToClose:true, closeLeadId:(r&&r.id)||l.closeLeadId||null,
            history:pushHist(l,[histEvent(me,'close',{to:'sent'})])}; }));
        addToast(failed?`Sent ${repLeads.length-failed}/${repLeads.length} to Close.io (${failed} failed) for ${rep}`:`✓ ${repLeads.length} lead(s) sent to Close.io for ${rep}`, failed?'info':'success');
        logH('⬆',`Close.io import: ${repLeads.length-failed} lead(s) for ${rep}`);
      })
      .catch(e=>{ addToast(`Close.io import failed for ${rep}: ${e.message}`,'error'); logH('⬆',`Close.io import failed for ${rep}`); reportError('importToClose:'+rep, e); })
      .finally(()=>setCloseSyncing(false));
  }

  // Send the rep's SELECTED leads (name + email) to a SmartReach CAMPAIGN she
  // picked. Make creates each prospect then assigns it to that campaign.
  function importToSmartReach(rep,repLeads,campaignId,campaignLabel){
    const wh=(config.smartreachWebhook||'').trim();
    if(!wh || wh.includes('your-')){ addToast('Set the SmartReach Webhook in ⚙ Customize first','info'); return; }
    const withEmail=(repLeads||[]).filter(l=>(l.emails||[]).length>0);
    const emailable=withEmail.filter(l=>!isSrBlockedEmail(l));   // safety net: never send ZeroBounce-invalid emails
    if(withEmail.length>emailable.length) addToast(`⛔ ${withEmail.length-emailable.length} lead(s) with an invalid / do-not-mail email were not sent to SmartReach`,'info');
    if(!emailable.length){ addToast(`No selected leads have a sendable email for ${rep}`,'info'); return; }
    if(!campaignId){ addToast('Pick a SmartReach campaign first','info'); return; }
    const dest=campaignLabel||('campaign '+campaignId);
    // The smartreach-add Edge Function takes {rep, campaign_id (cmp_…), leads},
    // creates/updates the prospects, and assigns them to the campaign. It returns
    // {ok, created, assigned, errors}. SmartReach dedupes by email so re-sends
    // don't duplicate.
    const payload={ rep, campaign_id:String(campaignId), leads:emailable.map(l=>toSmartReachItem(l,campaignId)) };
    addToast(`Sending ${emailable.length} prospect(s) to SmartReach → ${dest}…`,'info');
    fetch(wh,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
      .then(r=>{ if(!r.ok) throw new Error('HTTP '+r.status); return r.json(); })
      .then(resp=>{
        const created=(resp&&typeof resp.created==='number')?resp.created:null;
        const assigned=(resp&&typeof resp.assigned==='number')?resp.assigned:null;
        const skipped=(resp&&Array.isArray(resp.skipped))?resp.skipped:[];
        const rejected=skipped.filter(s=>/rejected by smartreach/i.test(String(s.reason||'')));
        const noEmail=skipped.filter(s=>/no email|invalid email/i.test(String(s.reason||'')));
        // SmartReach refused to CREATE the prospects and nothing landed — almost always
        // the account's 50,000-prospect cap (its generic "contact support" error). Make
        // that unmistakable and actionable instead of a silent skip / false success.
        const cmsg=(resp&&resp.lastCreateError)?JSON.stringify(resp.lastCreateError).toLowerCase():JSON.stringify(rejected).toLowerCase();
        const accountFull = (created===0) && (rejected.length>0 || !!(resp&&resp.lastCreateError))
          && /contact support|create.?update prospect|limit|quota|maximum|exceed|full/i.test(cmsg);
        if(accountFull){
          addToast(`⛔ SmartReach won't accept new prospects — the account is at its 50,000 limit. Free up space or upgrade the plan in SmartReach, then resend. (0 of ${emailable.length} added.)`,'error',13000);
          logH('✉',`SmartReach BLOCKED for ${rep} — account at 50k prospect limit (0 of ${emailable.length})`);
          reportError('importToSmartReach:limit:'+rep, new Error('SmartReach prospect limit (50k) — '+cmsg.slice(0,200)));
          return;
        }
        if(resp && resp.ok===false){
          // Surface the REAL reason for any other hard failure.
          const detail=resp.error||(Array.isArray(resp.errors)&&resp.errors.length?('SmartReach: '+JSON.stringify(resp.errors).slice(0,400)):(resp&&resp.lastCreateError?('SmartReach: '+JSON.stringify(resp.lastCreateError).slice(0,300)):'SmartReach error'));
          throw new Error(detail);
        }
        // Report the ACTUAL number that landed — never fall back to the selected count.
        const n = assigned!=null ? assigned : (created!=null?created:emailable.length);
        if(noEmail.length){ const names=noEmail.slice(0,3).map(s=>s.name||s.email||'?').join(', '); addToast(`⚠ ${noEmail.length} lead(s) skipped — no valid email: ${names}${noEmail.length>3?'…':''}`,'info'); }
        if(rejected.length){ addToast(`⚠ ${rejected.length} lead(s) rejected by SmartReach (bad address or account full)`,'info'); }
        if(n>0){
          addToast(`✓ ${n} prospect(s) added to SmartReach → ${dest}`,'success'); logH('✉',`SmartReach: ${n} → ${dest} (${rep})`);
          // Stamp each lead so the send is countable per rep per DAY (only when some actually sent).
          const sent=new Set(emailable.map(l=>String(l.id)));
          const day=ymdLocal(new Date());
          setLeads(ls=>ls.map(l=>{
            if(!sent.has(String(l.id))) return l;
            return {...l, smartReachAt:day, smartReachCampaign:dest,
              history:pushHist(l,[histEvent(rep,'smartreach',{to:dest})])};
          }));
        } else {
          addToast(`⚠ 0 prospects reached SmartReach → ${dest} — nothing was added.`,'info',9000);
        }
      })
      .catch(e=>{ addToast(`SmartReach send failed for ${rep}: ${e.message}`,'error'); logH('✉',`SmartReach send failed for ${rep}`); reportError('importToSmartReach:'+rep, e); });
  }

  // Auto-recycle now lives in the DATABASE (`recycle_due_leads()`, run hourly by
  // pg_cron) instead of here. The old client-side version only ran while someone
  // had a tab open — so leads sat in Contacted through a quiet weekend — and it
  // rewrote lead objects from browser state, which is the write pattern that
  // caused version churn. The 30s poll picks the moved leads up like any other
  // remote change. This effect just tells the current user when it happened.
  const recycleSeenRef=useRef(null);
  useEffect(()=>{
    if(!leadsReady) return;
    const now=ymdLocal(new Date());
    const fresh=leads.filter(l=>(l.tags||[]).includes('For Recycle') && l.recycledAt===now).map(l=>l.id);
    if(recycleSeenRef.current===null){ recycleSeenRef.current=new Set(fresh); return; }
    const seen=recycleSeenRef.current;
    const added=fresh.filter(id=>!seen.has(id));
    if(added.length){
      added.forEach(id=>seen.add(id));
      addToast(`♻ ${added.length} lead(s) reached their recycle period — now up for grabs in For Recycle`,'info');
    }
  },[leads,leadsReady]);

  const campColorMap={};
  (config.campaigns||[]).forEach(c=>campColorMap[c.id]=c.color);

  const vLeads = leads;

  // Duplicate detection: group leads by channel identity (channelId>url>name);
  // a group is a duplicate when the same channel exists in 2+ lead records.
  // These are surfaced in the Duplicates tab so two reps don't unknowingly work
  // the same lead. Cross-rep conflicts (2+ distinct reps) are sorted to the top.
  // PERF: these derive from the full leads set (O(n) grouping + a sort). They must
  // NOT recompute on every render — a tab switch is a render, and re-scanning all
  // ~3k+ leads ~15× per tab switch was the source of the "laggy tab switch" lag.
  // Memoized on `leads` (+ user where the result is user-scoped) so they only
  // recompute when leads actually change.
  const meName=currentUser&&currentUser.name;
  const dupGroups=React.useMemo(()=>{
    // (1) CHANNEL duplicates — the same YouTube channel on 2+ records.
    const byKey={};
    leads.forEach(l=>{ const k=leadKey(l); if(!k) return; (byKey[k]=byKey[k]||[]).push(l); });
    const chan=Object.keys(byKey).map(k=>{
      const ls=byKey[k];
      return {key:k, kind:'channel', leads:ls, reps:[...new Set(ls.map(l=>l.assignedTo).filter(Boolean))]};
    }).filter(g=>g.leads.length>1);
    // (2) EMAIL duplicates (policy 2026-09-11) — the SAME email, SAME owner, SAME
    // campaign collide in one SmartReach send (SmartReach dedupes prospects by email,
    // so two such leads become one prospect: the "44 of 45" case). The same email
    // across DIFFERENT campaigns is fine and NOT flagged. Only across DIFFERENT
    // channels (a same-channel repeat is already a channel dup above).
    const byEmail={};
    leads.forEach(l=>{ const owner=l.assignedTo; if(!owner || l.archived) return;
      const emails=[...new Set((l.emails||[]).map(e=>String(e||'').trim().toLowerCase()).filter(e=>e.includes('@')))];
      const camps=(l.campaigns||[]).map(String);
      if(!emails.length || !camps.length) return;
      emails.forEach(em=>camps.forEach(c=>{ const k='email|'+owner+'|'+c+'|'+em; (byEmail[k]=byEmail[k]||[]).push(l); }));
    });
    const emailG=Object.keys(byEmail).map(k=>{ const ls=[...new Set(byEmail[k])]; const p=k.split('|');
      return {key:k, kind:'email', owner:p[1], campaign:p[2], email:p[3], leads:ls, reps:[...new Set(ls.map(l=>l.assignedTo).filter(Boolean))]};
    }).filter(g=>g.leads.length>1 && new Set(g.leads.map(leadKey)).size>1);   // 2+ DISTINCT channels
    return chan.concat(emailG)
      .sort((a,b)=>(b.reps.length-a.reps.length)||(b.leads.length-a.leads.length));
  },[leads]);
  // Reps see duplicate groups that involve THEIR leads (so they're notified when
  // a channel they have is also worked by another rep); admins see all groups.
  const myDupGroups = React.useMemo(()=> (isAdmin || !currentUser) ? dupGroups : dupGroups.filter(g=>g.leads.some(l=>l.assignedTo===meName || l.scrapedBy===meName)), [dupGroups, isAdmin, meName]);
  // Flat lookup (leadKey -> records) so every lead row, in any rep/lead-gen/campaign/
  // pool tab, can show an inline "also worked elsewhere" flag. Built from the same
  // global set as dupGroups, so detection is identical everywhere.
  // lastContact + threshold ride along so a row can also warn that a teammate
  // contacted this same channel recently and it isn't due for recycling yet.
  const dupIndex=React.useMemo(()=>{ const idx={}; dupGroups.filter(g=>g.kind!=='email').forEach(g=>{ idx[g.key]=g.leads.map(l=>({id:l.id, rep:l.assignedTo||'', contacted:isContacted(l)||(l.tags||[]).includes('For Recycle'), lastContact:l.lastContactDate||'', threshold:recycleThresholdDays(l)})); }); return idx; },[dupGroups]);
  // Lead ids that are in an EMAIL-duplicate group (same email·owner·campaign) — used
  // to badge those rows so a rep spots the conflict before a SmartReach send merges them.
  const emailDupIds=React.useMemo(()=>{ const s=new Set(); dupGroups.forEach(g=>{ if(g.kind==='email') g.leads.forEach(l=>s.add(String(l.id))); }); return s; },[dupGroups]);
  const dupCtxValue=React.useMemo(()=>({dupIndex, emailDupIds}),[dupIndex, emailDupIds]);

  // Cross-rep lead conflicts worth actively telling someone about: the same
  // channel held by 2+ DIFFERENT teammates. A rep only hears about channels they
  // hold ("Chase is also working X"); admins see every conflict. Same-rep copies
  // are excluded — that's just a tidy-up, not a conflict.
  const dupAlerts=React.useMemo(()=>{
    if(!currentUser) return [];
    const out=[];
    dupGroups.forEach(g=>{
      const reps=[...new Set(g.leads.map(l=>l.assignedTo).filter(Boolean))];
      if(reps.length<2) return;
      if(!isAdmin && !reps.includes(meName)) return;
      const others=reps.filter(r=>r!==meName);
      if(!isAdmin && !others.length) return;
      const own=g.leads.find(l=>l.assignedTo===meName);
      out.push({
        id:'dup_'+g.key+'_'+reps.slice().sort().join('_'),
        channel:((own||g.leads[0])||{}).channelName||'(unnamed)',
        who:isAdmin?reps:others,
      });
    });
    return out;
  },[dupGroups, isAdmin, meName]);

  const recentCutoff=new Date();recentCutoff.setDate(recentCutoff.getDate()-7);
  // A lead is "Pending Qualification" if it carries that status tag, OR it's the
  // original workflow case: assigned to a rep but not triaged AT ALL — no status
  // and no campaign. A lead the rep has already tagged (Potential / HT /
  // Contacted / For Recycle) is triaged by definition, so a missing campaign must
  // not drag it back into Pending — that made a just-tagged lead look like the
  // tag never stuck, and showed Contacted leads in two tabs at once.
  // NQ leads are explicitly excluded — a lead the rep rejected is Not Qualified,
  // never Pending, so it can't sit in both tabs.
  // A contacted lead has landed in the Contacted tab and must leave Pending, even
  // if it still literally carries the 'Pending Qualification' tag. isContacted
  // also catches the imported "Recently Contacted" Close status, which is NOT in
  // STATUS_TAGS — so hasStatusTag missed it and the lead stuck in Pending, which
  // is exactly the "tagged Recently Contacted but didn't move to Contacted" bug.
  const isPendingLead = l => !(l.tags||[]).includes('NQ') && !(l.tags||[]).includes('Awaiting Potential') && !isContacted(l) && (
    (l.tags||[]).includes('Pending Qualification') ||
    (l.assignedTo && (l.campaigns||[]).length===0 && !hasStatusTag(l)));
  // Non-admins only see their OWN leads on scoped tabs (e.g. Pending); admins see all.
  const canSeeLead = l => isAdmin || (currentUser && l.assignedTo===currentUser.name);
  // Unassigned = a scraped lead nobody has taken. Mirrors the old Lead-Management
  // "Unassigned" view exactly: no owner, not yet in a dedicated status tab
  // (Pending/Contacted/NQ/Awaiting/Recycle/Partner), and not a pool candidate.
  // Unclaimed lead that belongs to no one yet (no owner, no status tag, not a
  // scraper-pool candidate).
  const isUnassignedLead = l => l && !l.assignedTo && !l.archived && !hasTabStatusTag(l) && !(l.pool && (l.campaigns||[]).length===0);
  // The Unassigned tab is now DIVIDED by who scraped it (each lead's scrapedBy is a
  // permanent record set from its 'scraped' history event): a rep sees only the
  // leads THEY scraped; admins see the whole pile and can filter by scraper. No lead
  // data changes — whoever sourced it simply gets first claim on their own.
  const myUnassignedLeads=React.useMemo(()=>{
    const all=vLeads.filter(l=>isUnassignedLead(l));
    return isAdmin ? all : all.filter(l=>l.scrapedBy===meName);
  },[leads, isAdmin, meName]);
  // Admin-only monitoring: how many unassigned leads each rep scraped but hasn't
  // cleared yet, biggest backlog first.
  const unassignedByScraper=React.useMemo(()=>{
    const m={};
    vLeads.filter(l=>isUnassignedLead(l)).forEach(l=>{ const s=(l.scrapedBy||'').trim()||'—'; m[s]=(m[s]||0)+1; });
    return Object.entries(m).map(([name,count])=>({name,count})).sort((a,b)=>b.count-a.count);
  },[leads]);
  // For Recycle is now divided EVENLY across the sales reps (employees, minus the
  // Demo account) — each aged lead deterministically falls to one rep, always a rep
  // OTHER than the one who last worked it (recycledFrom), so nobody gets their own
  // lead back. Stable per lead (channel-key hash). Admins + non-employees see the
  // whole pool. Mirrors the pool split, plus the last-handler exclusion.
  const recycleReps=(config.users||[]).filter(u=>u.role==='employee' && u.name!=='Demo account').map(u=>u.name);
  const recycleShareRep=(l)=>{
    const last=((l.recycledFrom||l.assignedTo)||'').trim();
    let pool=recycleReps.filter(r=>r!==last);
    if(!pool.length) pool=recycleReps.slice();
    if(!pool.length) return null;
    const k=leadKey(l)||String(l.id||'');
    return pool[strHash32(k)%pool.length];
  };
  const myRecycleLeads=React.useMemo(()=>{
    const all=vLeads.filter(l=>(l.tags||[]).includes('For Recycle') && !isEmailParked(l));
    if(isAdmin || !recycleReps.includes(meName)) return all;
    return all.filter(l=>recycleShareRep(l)===meName);
  },[leads, isAdmin, meName, autoEmailVer]);
  const counts=React.useMemo(()=>{
    const rc=new Date(); rc.setDate(rc.getDate()-7);   // matches the Recent-tab cutoff
    return {
      potential:vLeads.filter(l=>l.tags.includes('Potential')).length,
      pending:vLeads.filter(l=>isPendingLead(l)&&canSeeLead(l)).length,
      nq:vLeads.filter(l=>(l.tags||[]).includes('NQ')&&canSeeLead(l)).length,
      invalidemails:vLeads.filter(l=>inInvalidTab(l)&&canSeeLead(l)).length,
      awaiting:vLeads.filter(l=>(l.tags||[]).includes('Awaiting Potential')&&canSeeLead(l)).length,
      contacted:vLeads.filter(l=>isContacted(l)&&!isEmailParked(l)).length,
      recycle:myRecycleLeads.length,
      recent:vLeads.filter(l=>l.assignedTo&&l.dateAssigned&&new Date(l.dateAssigned)>=rc).length,
      duplicates:myDupGroups.length,
      partner:vLeads.filter(l=>isPartnerLead(l)&&canSeeLead(l)).length,
      won:vLeads.filter(l=>isWonLead(l)&&canSeeLead(l)).length,
      unassigned:myUnassignedLeads.length,
    };
  },[leads, isAdmin, meName, myDupGroups, myUnassignedLeads, myRecycleLeads, autoEmailVer]);

  // ── Lead Pools ── the Make scraper feeds these buckets 24/7 with unclaimed
  // candidates; any rep/lead-gen picks one, "Claims" it (→ assigned to them),
  // then qualifies + tags it via the normal Pending Qualification flow.
  const POOLS=[
    {id:'highticket',label:'High Ticket',icon:'⚡',color:'#E3A008'},
    {id:'msn',label:'MSN',icon:'📰',color:'#1366D6'},
    {id:'virals',label:'VIRALS',icon:'🔥',color:'#6554C0'},
    // TikTok + Instagram, filled twice a day by the social-pool-fill edge fn
    // (MSN niches, 100K–1M followers). Admin-only while in beta.
    {id:'cs',label:'CS',icon:'📱',color:'#DB2777'},
  ];
  // A pool candidate = scraper-routed to a bucket and not yet claimed by anyone.
  // A lead sits in its pool only while it's an untouched candidate: not claimed
  // by a rep AND not yet sorted into a campaign. Giving it a campaign moves it
  // out into that campaign tab; removing the campaign returns it to the pool.
  const poolLeads = pid => vLeads.filter(l=>l.pool===pid && !l.assignedTo && (l.campaigns||[]).length===0);
  // An UNCLAIMED Make-scraper candidate (routed to a pool, nobody has claimed it,
  // no campaign yet) lives ONLY in its pool tab. It is hidden from the Scraper
  // tool, Previously Scraped, and Lead Management so reps aren't confused about
  // where leads come from — they must open the pool tab, claim a candidate under
  // their name and qualify it, which pulls it into the normal flow. Anything left
  // unclaimed just stays in the pool while the Make scraper keeps topping it up.
  const isPoolCandidate = l => !!l.pool && !l.assignedTo && (l.campaigns||[]).length===0;
  const nonPoolLeads = React.useMemo(()=>vLeads.filter(l=>!isPoolCandidate(l)),[leads]);
  // MSN + VIRALS pool candidates are split evenly across the three sales reps so
  // each works a distinct, non-overlapping slice. The split is deterministic by
  // channel key (a lead always falls to the same rep, stable across reloads).
  // Admins see the whole pool; a user outside the trio sees it unfiltered.
  // The sales-floor reps who split the MSN/VIRALS pool — every 'employee' (so
  // Bella/Mica and future hires are included automatically, same as Chase/etc),
  // EXCEPT the Demo account (tutorial/testing only — it must never hold real leads).
  const POOL_REPS=(config.users||[]).filter(u=>u.role==='employee' && u.name!=='Demo account').map(u=>u.name);
  // Per-pool rep lists. High Ticket is JC ONLY (not split among the floor reps).
  // VIRALS is ALSO worked by JC (on top of High Ticket), so it splits across the
  // employees + JC; MSN stays the employees only.
  const poolRepsFor = pid => pid==='highticket' ? ['JC'] : ((pid==='virals' && !POOL_REPS.includes('JC')) ? POOL_REPS.concat(['JC']) : POOL_REPS);
  const poolShareRep = (l, reps) => { reps=(reps&&reps.length)?reps:POOL_REPS; if(!reps.length) return null; const k=leadKey(l)||String(l.id||''); return reps[strHash32(k)%reps.length]; };
  // JC works ONLY the High Ticket pool; the three reps (+ everyone else) work
  // MSN/VIRALS and never see High Ticket. Admins see every pool for oversight.
  const isJC = !!(currentUser && currentUser.name==='JC');
  const canSeeHighTicket = isAdmin || isJC;
  // Pool leads as the current user should see them: MSN/VIRALS sliced to the
  // trio member; other pools unchanged.
  const poolTabLeads = pid => {
    const ls=poolLeads(pid);
    const reps=poolRepsFor(pid);
    if((pid==='msn'||pid==='virals') && currentUser && reps.includes(currentUser.name))
      return ls.filter(l=>poolShareRep(l, reps)===currentUser.name);
    return ls;
  };
  // Already-CLAIMED leads from a pool (assigned or campaign-tagged) — surfaced only
  // when a rep searches the pool tab, so a search can find a lead that already left
  // the unclaimed queue. Admins see all of them; a rep sees only their own.
  const poolClaimedLeads = pid => vLeads.filter(l=>l.pool===pid && (l.assignedTo || (l.campaigns||[]).length>0)
    && (isAdmin || (currentUser && l.assignedTo===currentUser.name)));
  // High Ticket = admins + JC. MSN = reps + admins, NOT JC. VIRALS = everyone
  // (admins, the reps, AND JC — JC now shares the VIRALS split too).
  // Admin-only monitoring: how the pool's unclaimed candidates split per rep (same
  // deterministic slice each rep actually works), biggest pile first.
  const poolBreakdown = pid => {
    const reps=poolRepsFor(pid); const m={};
    poolLeads(pid).forEach(l=>{ const r=poolShareRep(l,reps)||'—'; m[r]=(m[r]||0)+1; });
    return Object.entries(m).map(([name,count])=>({name,count})).sort((a,b)=>b.count-a.count);
  };
  const poolVisibleToUser = pid => pid==='highticket' ? canSeeHighTicket : pid==='cs' ? isAdmin : (pid==='virals' ? true : (isAdmin || !isJC));
  const visiblePools = POOLS.filter(p=>poolVisibleToUser(p.id));

  const pendingLeaveCount = leaves.filter(l=>l && l.status==='Pending').length;   // for the admin Leaves nav badge
  const NAV_MAIN=[
    {id:'home',icon:'⊟',label:'Home'},
    {id:'scraper',icon:'◎',label:'Scraper'},
    {id:'ai-scraper',icon:'🤖',label:'AI Scraper'},
    {id:'history',icon:'◷',label:'History'},
    {id:'lead-mgmt',icon:'◉',label:'Lead Management'},
    {id:'google-import',icon:'◫',label:'Google Sheets'},
    {id:'agency',icon:'▦',label:'Agency'},
    {id:'leaves',icon:'🌴',label:'Leaves'},
    {id:'knowledge',icon:'📚',label:'Knowledge Base'},
    {id:'attendance',icon:'⏱',label:'Attendance'},
    {id:'archive',icon:'🗄',label:'Archive'},
    {id:'restore',icon:'🕘',label:'Version History'},
    {id:'errors',icon:'🐞',label:'Error Log'},
  ];
  const NAV_FILTER=[
    {id:'unassigned',icon:'📥',label:'Unassigned',count:counts.unassigned,cls:'blue'},
    {id:'pending',icon:'◔',label:'Pending Qualification',count:counts.pending,cls:'orange'},
    {id:'awaiting',icon:'⌛',label:'Awaiting Potential',count:counts.awaiting,cls:'amber'},
    {id:'contacted',icon:'✉',label:'Contacted',count:counts.contacted,cls:'blue'},
    {id:'recycle',icon:'↻',label:'For Recycle',count:counts.recycle,cls:'orange'},
    {id:'partner',icon:'🤝',label:'Already Partner',count:counts.partner,cls:'green'},
    {id:'won',icon:'🏆',label:'Won',count:counts.won,cls:'green'},
    {id:'duplicates',icon:'⧉',label:'Duplicates',count:counts.duplicates,cls:'red'},
    {id:'invalidemails',icon:'✉',label:'Invalid Emails',count:counts.invalidemails,cls:'red'},
    {id:'emailerrors',icon:'⚠',label:'Email Errors',count:emailErrRows.filter(r=>emailErrVisible(r,isAdmin,meName)&&r.zb_status!=='valid').length,cls:'red'},
  ];

  function renderMain(){
    if(showRepSelect) return <RepSelectScreen leads={vLeads} config={config} activeRep={activeRep} onSelect={r=>{if(r){setActiveRep(r);setTab('rep-home');}setShowRepSelect(false);}}/>;
    if(tab==='rep-home'&&activeRep) return <RepDashboard rep={activeRep} leads={vLeads} config={config} onEdit={saveL} onDelete={delL} onBulkDelete={bulkDelete} onBulkAssign={bulkAssign} onValidateEmails={validateEmails} onCheckClose={checkCloseStatus} onBack={canBack?goBack:(()=>setTab('home'))} canBack={canBack} onImportClose={importToClose} onImportSmartReach={importToSmartReach} onAddLead={addLead} isLeadgen={!!(currentUser&&currentUser.role==='leadgen')}/>;
    if(tab==='home') return <HomeView leads={vLeads} config={config} currentUser={currentUser} onOpenRep={r=>{setShowRepSelect(false);setActiveRep(r);setTab('rep-home');}} onSaveConfig={applyConfig}/>;
    if(tab==='leaves') return <LeavesView leaves={leaves} currentUser={currentUser} isAdmin={isAdmin} onFile={fileLeave} onDecide={decideLeave} onDelete={deleteLeave}/>;
    if(tab==='knowledge') return <KnowledgeBaseView articles={kbArticles} tools={config.kbTools||(typeof KB_TOOLS!=='undefined'?KB_TOOLS:[])} isAdmin={isAdmin} onSave={saveArticle} onDelete={deleteArticle} onDeleteTool={deleteKbTool} onStartTour={()=>{ setTab('knowledge'); setShowRepSelect(false); setTourOpen(true); }} dark={darkMode}/>;
    if(tab==='attendance') return isAdmin ? <AttendanceView sessions={sessions} config={config}/> : <HomeView leads={vLeads} config={config} currentUser={currentUser} onOpenRep={r=>{setShowRepSelect(false);setActiveRep(r);setTab('rep-home');}} onSaveConfig={applyConfig}/>;
    if(tab==='scraper') return <ScraperView leads={nonPoolLeads} onSave={saveL} onDelete={delL} onBulkDelete={bulkDelete} onArchive={archiveLeads} onBulkAssign={bulkAssign} onResults={addDiscovered} addToast={addToast} config={config} currentUser={currentUser}/>;
    if(tab==='history') return <HistoryView history={history} addToast={addToast} feats={config.features||{}} onRestore={restoreHistory} isAdmin={isAdmin} onOpenRestorePoints={isAdmin?(()=>setTab('restore')):null}/>;
    if(tab==='prev-scraped') return <LeadsTable leads={nonPoolLeads} onEdit={saveL} onDelete={delL} onBulkDelete={bulkDelete} onArchive={archiveLeads} onBulkAssign={bulkAssign} showAssigned showCampaign showOrigin config={config} feats={config.features||{}} campColorMap={campColorMap} filename="all_leads" printTitle="All Scraped Leads"/>;
    // Lead Management: admins get the full cross-team view; allow-listed reps
    // (e.g. Mikka) get a SOLO view scoped to only their own leads — no admin
    // actions (Clear All / Verify URLs / JC auto-assign), no other reps' leads.
    // Everyone else can't reach it (nav hides it); fall back to Home if they try.
    if(tab==='lead-mgmt'){
      if(isAdmin) return <LeadMgmtView leads={nonPoolLeads} onSave={saveL} onDelete={delL} onBulkDelete={bulkDelete} onArchive={archiveLeads} onBulkAssign={bulkAssign} onClearAll={clearAllLeads} onAutoAssignJC={autoAssignJC} jcPlan={jcAssignPlan} onVerifyUrls={()=>verifyUrls(nonPoolLeads)} addToast={addToast} config={config}/>;
      if(canSeeLeadMgmt(currentUser,false)){ const meLeads=nonPoolLeads.filter(l=>l.assignedTo===currentUser.name); return <LeadMgmtView leads={meLeads} soloRep={currentUser.name} onSave={saveL} onDelete={delL} onBulkDelete={bulkDelete} onArchive={archiveLeads} onBulkAssign={bulkAssign} onClearAll={null} onAutoAssignJC={null} jcPlan={null} onVerifyUrls={null} addToast={addToast} config={config}/>; }
      return <HomeView leads={vLeads} config={config} currentUser={currentUser} onOpenRep={r=>{setShowRepSelect(false);setActiveRep(r);setTab('rep-home');}} onSaveConfig={applyConfig}/>;
    }
    // Unassigned — a SHARED board of scraped leads nobody has claimed. Everyone
    // sees the same list and can "Claim to me" (→ assigns it to them, moving it
    // into their own queue to qualify), same claim flow as the pools.
    if(tab==='unassigned') return <LeadsTable key="tab-unassigned" leads={myUnassignedLeads} onEdit={saveL} onDelete={delL} onBulkDelete={bulkDelete} onArchive={archiveLeads} onBulkAssign={bulkAssign} onClaim={ids=>{ if(!currentUser) return; bulkAssign(ids, currentUser.name); }} claimLabel="⚡ Claim to me" claimTitle="Assign the selected leads to you and move them into your queue" showAssigned showCampaign showOrigin hideRepFilter={!isAdmin} repFilterField="scrapedBy" repBreakdown={isAdmin?unassignedByScraper:null} breakdownField="scrapedBy" config={config} feats={config.features||{}} campColorMap={campColorMap} filename="unassigned_leads" printTitle="Unassigned Leads"/>;
    if(tab==='pending') return <LeadsTable leads={vLeads.filter(l=>isPendingLead(l)&&canSeeLead(l))} onEdit={saveL} onDelete={delL} onBulkDelete={bulkDelete} onArchive={archiveLeads} onBulkAssign={bulkAssign} showAssigned showCampaign showOrigin hideRepFilter={!isAdmin} config={config} feats={config.features||{}} campColorMap={campColorMap} filename="pending_qualification" printTitle="Pending Qualification"/>;
    // NQ (Not Qualified): rep-scoped like Pending — reps see only their own.
    if(tab==='invalidemails') return <InvalidEmailsView leads={vLeads.filter(l=>(emailStatusOf(l)||isInvalidTagged(l))&&canSeeLead(l))}
      tableProps={{onEdit:saveL,onDelete:delL,onBulkDelete:bulkDelete,onArchive:archiveLeads,onBulkAssign:bulkAssign,showAssigned:true,showCampaign:true,showOrigin:true,hideRepFilter:!isAdmin,config,feats:config.features||{},campColorMap,filename:'invalid_email_leads',printTitle:'Invalid Emails'}}/>;
    if(tab==='nq') return <LeadsTable leads={vLeads.filter(l=>(l.tags||[]).includes('NQ')&&canSeeLead(l))} onEdit={saveL} onDelete={delL} onBulkDelete={bulkDelete} onArchive={archiveLeads} onBulkAssign={bulkAssign} showAssigned showCampaign showOrigin hideRepFilter={!isAdmin} config={config} feats={config.features||{}} campColorMap={campColorMap} filename="nq_leads" printTitle="Not Qualified (NQ)"/>;
    if(tab==='awaiting') return <LeadsTable leads={vLeads.filter(l=>(l.tags||[]).includes('Awaiting Potential')&&canSeeLead(l))} onEdit={saveL} onDelete={delL} onBulkDelete={bulkDelete} onArchive={archiveLeads} onBulkAssign={bulkAssign} showAssigned showCampaign showOrigin hideRepFilter={!isAdmin} config={config} feats={config.features||{}} campColorMap={campColorMap} filename="awaiting_potential" printTitle="Awaiting Potential"/>;
    if(tab==='contacted') return <ContactedView leads={vLeads} onSave={saveL} onDelete={delL} onBulkDelete={bulkDelete} onBulkAssign={bulkAssign} onRePotential={rePotentialContacted} currentUser={currentUser} isAdmin={isAdmin} config={config} campColorMap={campColorMap} addToast={addToast}/>;
    // For Recycle is a SHARED POOL, not a per-rep list: a lead that ages out of
    // Contacted is unassigned, so everyone sees the same board and whoever gets
    // there first picks it up. "Pick up & re-qualify" claims it AND tags it
    // Potential in one step so it lands straight in that rep's queue.
    if(tab==='recycle') return <RecycleView leads={myRecycleLeads} onEdit={saveL} onDelete={delL} onBulkDelete={bulkDelete} onArchive={archiveLeads} onBulkAssign={bulkAssign} onClaim={claimRecycled} onAutoDistribute={isAdmin?autoDistributeRecycle:null} isAdmin={isAdmin} shareRep={recycleShareRep} breakdownReps={recycleReps} config={config} campColorMap={campColorMap}/>;
    // Already Partner: the lead is won and out of the pipeline. Reps see their
    // own, admins see everyone's — same scoping as Pending.
    if(tab==='partner') return <LeadsTable leads={vLeads.filter(l=>isPartnerLead(l)&&canSeeLead(l))} onEdit={saveL} onDelete={delL} onBulkDelete={bulkDelete} onArchive={archiveLeads} onBulkAssign={bulkAssign} showAssigned showCampaign showOrigin hideRepFilter={!isAdmin} config={config} feats={config.features||{}} campColorMap={campColorMap} filename="already_partner" printTitle="Already Partner"/>;
    if(tab==='won') return <WonView leads={vLeads.filter(l=>isWonLead(l)&&canSeeLead(l))} isAdmin={isAdmin} syncState={wonSync} onSync={syncWon} busy={wonBusy} onEdit={saveL} onDelete={delL} onBulkDelete={bulkDelete} onArchive={archiveLeads} onBulkAssign={bulkAssign} hideRepFilter={!isAdmin} config={config} campColorMap={campColorMap}/>;
    if(tab==='recent') return <LeadsTable leads={vLeads.filter(l=>l.assignedTo&&l.dateAssigned&&new Date(l.dateAssigned)>=recentCutoff)} onEdit={saveL} onDelete={delL} onBulkDelete={bulkDelete} onArchive={archiveLeads} onBulkAssign={bulkAssign} showAssigned showCampaign showOrigin config={config} feats={config.features||{}} campColorMap={campColorMap} filename="recent_leads" printTitle="Recently Assigned Leads"/>;
    if(tab==='emailerrors') return <EmailErrorsView rows={emailErrRows} syncState={emailErrSync} onReload={loadEmailErrors} isAdmin={isAdmin} currentUser={currentUser} addToast={addToast} onStampEmailStatus={stampEmailStatus}/>;
    if(tab==='duplicates') return <DuplicatesView groups={myDupGroups} config={config} isAdmin={isAdmin} onSave={saveL} onDelete={delL} onBulkDelete={removeDuplicateExtras} addToast={addToast}/>;
    if(tab==='archive') return isAdmin ? <ArchiveView loadArchived={loadArchivedFromSupabase} onRestore={restoreArchived} config={config} campColorMap={campColorMap} addToast={addToast}/> : <HomeView leads={vLeads} config={config} currentUser={currentUser} onOpenRep={r=>{setShowRepSelect(false);setActiveRep(r);setTab('rep-home');}} onSaveConfig={applyConfig}/>;
    if(tab==='restore') return isAdmin ? <RestorePointsView addToast={addToast} currentUser={currentUser}/> : <HomeView leads={vLeads} config={config} currentUser={currentUser} onOpenRep={r=>{setShowRepSelect(false);setActiveRep(r);setTab('rep-home');}} onSaveConfig={applyConfig}/>;
    if(tab==='errors') return isAdmin ? <ErrorLogView addToast={addToast}/> : <HomeView leads={vLeads} config={config} currentUser={currentUser} onOpenRep={r=>{setShowRepSelect(false);setActiveRep(r);setTab('rep-home');}} onSaveConfig={applyConfig}/>;
    if(tab==='ai-scraper') return isAdmin ? <AiScraperView addToast={addToast}/> : <HomeView leads={vLeads} config={config} currentUser={currentUser} onOpenRep={r=>{setShowRepSelect(false);setActiveRep(r);setTab('rep-home');}} onSaveConfig={applyConfig}/>;
    if(tab==='google-import') return <GoogleImportView onImport={importLeads} addToast={addToast}/>;
    if(tab==='agency') return <AgencyView agencies={agencies} setAgencies={setAgencies} leads={vLeads} config={config} currentUser={currentUser} isAdmin={isAdmin} addToast={addToast} onImportSheet={importAgencyLeads}/>;
    if(tab==='close-data') return <CloseSearchView config={config}/>;
    if(tab && tab.startsWith('pool-')){
      const pid=tab.slice(5);
      const pool=POOLS.find(p=>p.id===pid);
      // High Ticket is JC-only; JC in turn only works High Ticket. Bounce to Home
      // anyone who reaches a pool they shouldn't see.
      if(!poolVisibleToUser(pid)) return <HomeView leads={vLeads} config={config} currentUser={currentUser} onOpenRep={r=>{setShowRepSelect(false);setActiveRep(r);setTab('rep-home');}} onSaveConfig={applyConfig}/>;
      if(pool) return <LeadsTable key={"tab-pool-"+pid} leads={poolTabLeads(pid)} searchAlsoLeads={poolClaimedLeads(pid)} onEdit={saveL} onDelete={delL} onBulkDelete={bulkDelete} onArchive={archiveLeads} onBulkAssign={bulkAssign} onClaim={ids=>{ if(!currentUser) return; bulkAssign(ids, currentUser.name); }} showAssigned showOrigin showCampaign hideRepFilter={!isAdmin} repBreakdown={isAdmin?poolBreakdown(pid):null} config={config} feats={config.features||{}} campColorMap={campColorMap} filename={`pool_${pid}`} printTitle={`${pool.label} Pool`}/>;
    }
    const camp=(config.campaigns||[]).find(c=>c.id.toLowerCase()===tab);
    if(camp) return <CampaignView campaign={camp} campColor={camp.color} leads={vLeads} onSave={saveL} onBulkAssign={bulkAssign} addToast={addToast} config={config} isAdmin={isAdmin} currentUser={currentUser}/>;
    return null;
  }

  const PAGE_TITLE={home:'Home',scraper:'Scraper',history:'History','prev-scraped':'Previously Scraped Leads','lead-mgmt':'Lead Management','google-import':'Google Sheets Import',agency:'Agency Folders','close-data':'Close Leads Data',pending:'Pending Qualification',nq:'Not Qualified (NQ)',awaiting:'Awaiting Potential',contacted:'Contacted Leads',recycle:'For Recycle',partner:'Already Partner',won:'Won',recent:'Recently Assigned',duplicates:'Duplicate Leads',emailerrors:'SmartReach Email Errors',invalidemails:'Invalid Emails',archive:'Archive',restore:'Version History',errors:'Error Log','pool-highticket':'High Ticket Pool','pool-msn':'MSN Pool','pool-virals':'VIRALS Pool',...Object.fromEntries((config.campaigns||[]).map(c=>[c.id.toLowerCase(),`${c.label} Campaign`]))};

  // "New build available" banner — rendered on login AND inside the app, so even a
  // logged-out stale tab is told to reload.
  const updateBanner = updateAvailable ? (
    <div style={{position:'fixed',top:0,left:0,right:0,zIndex:9999,background:'#4f46e5',color:'#fff',display:'flex',alignItems:'center',justifyContent:'center',gap:14,padding:'9px 16px',fontSize:13.5,fontWeight:600,boxShadow:'0 2px 12px rgba(0,0,0,.25)',fontFamily:'inherit'}}>
      <span>🔄 A new version of the dashboard is available.</span>
      <button onClick={()=>{ try{ location.reload(); }catch(e){} }} style={{background:'#fff',color:'#4f46e5',border:'none',borderRadius:8,padding:'6px 15px',fontWeight:700,fontSize:13,cursor:'pointer',fontFamily:'inherit'}}>Reload now</button>
    </div>
  ) : null;

  // Duplicate-leads banner — a rep is told, on every screen, that a channel they
  // hold is also on someone else's list. There is no dismiss: it clears itself
  // only when the duplicates are actually settled (reassigned or the extra record
  // removed), which is the point — a dismissable warning gets dismissed and two
  // reps keep emailing the same creator.
  //
  // Admins are excluded on purpose: they see EVERY duplicate group in the team, so
  // the banner would be permanently stuck for them. They have the Duplicates tab
  // and its sidebar count instead.
  const dupBanner = (!isAdmin && myDupGroups.length>0) ? (()=>{
    const n=myDupGroups.length;
    const crossRep=myDupGroups.filter(g=>g.reps.length>1).length;
    const onTab=tab==='duplicates'&&!showRepSelect;
    return (
      <div className="dup-banner" style={{flexShrink:0,display:'flex',alignItems:'center',gap:12,flexWrap:'wrap',
        padding:'10px 20px',fontSize:13,fontWeight:600,fontFamily:'inherit',
        marginTop:updateAvailable?40:0}}>
        <span style={{fontSize:15,lineHeight:1}}>⧉</span>
        <span>
          {crossRep>0
            ? <>You have <b>{crossRep}</b> lead{crossRep!==1?'s':''} another rep is also working{n>crossRep?<> (and {n-crossRep} more duplicate record{n-crossRep!==1?'s':''} of your own)</>:''} — settle {crossRep===1?'it':'them'} so you don’t double-contact the creator.</>
            : <>You have <b>{n}</b> duplicate lead record{n!==1?'s':''} — the same channel is on your list more than once.</>}
        </span>
        {!onTab && (
          <button onClick={()=>{ setShowRepSelect(false); setTab('duplicates'); }}
            className="dup-banner-btn"
            style={{marginLeft:'auto',border:'none',borderRadius:8,
              padding:'6px 14px',fontWeight:700,fontSize:12.5,cursor:'pointer',fontFamily:'inherit'}}>
            Review duplicates →
          </button>
        )}
        {onTab && <span style={{marginLeft:'auto',fontSize:11.5,fontWeight:600,opacity:.8}}>This clears once none of your leads are duplicated.</span>}
      </div>
    );
  })() : null;

  // Memoised so the provider doesn't hand a new object to every consumer on
  // each render (LeadsTable memoises off it).
  const adminCtxValue=React.useMemo(()=>({isAdmin, name:(currentUser&&currentUser.name)||''}),[isAdmin,currentUser&&currentUser.name]);
  const presenceValue=React.useMemo(()=>({online:onlineUsers, me:(currentUser&&currentUser.name)||''}),[onlineUsers,currentUser&&currentUser.name]);

  // Gate the entire app behind login.
  const resetToken=(()=>{ try{ return new URLSearchParams(window.location.search).get('reset'); }catch(e){ return null; } })();
  if(resetToken) return <ResetPasswordScreen token={resetToken} onDone={()=>{ try{ window.history.replaceState({},'',window.location.pathname); }catch(e){}; window.location.reload(); }}/>;
  if(!currentUser) return <>{updateBanner}<LoginScreen config={config} onLogin={login}/></>;

  return (
    <DupContext.Provider value={dupCtxValue}>
    <AdminContext.Provider value={adminCtxValue}>
    <PresenceContext.Provider value={presenceValue}>
    <div id="root" style={{display:'flex',flexDirection:'column',height:'100vh'}}>
      {updateBanner}
      {dupBanner}
      {/* TOPBAR */}
      <div className="topbar">
        <div className="topbar-brand">
          <div>
            <div>Enfinity</div>
            <div className="tagline">Lead Management</div>
          </div>
        </div>
        <button className="topbar-icon-btn" data-tour="tb-back" onClick={goBack} disabled={!canBack}
          title="Back to your previous view" aria-label="Back"
          style={{marginLeft:10,opacity:canBack?1:.35,cursor:canBack?'pointer':'default'}}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
        </button>
        <div style={{flex:1}}/>
        <div className="topbar-right">
          <WhosOnlineTopbar config={config}/>
          <button className="topbar-icon-btn" data-tour="tb-search" onClick={()=>setShowSearch(true)} title="Search dashboard (Ctrl/⌘ + K)" aria-label="Search dashboard">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
          </button>
          {(()=>{
            const allMode = isAdmin && bellScope==='all';
            const myReplies = allMode ? replies : replies.filter(r=>(r.rep||'')===currentUser.name);
            const seen = repliesSeenSet(currentUser.name);
            const dseen = dupSeenSet(currentUser.name);
            const srseen = srSeenSet(currentUser.name);
            const unread = myReplies.filter(r=>!seen.has(r.id)).length
                         + dupAlerts.filter(a=>!dseen.has(a.id)).length
                         + srSends.filter(s=>!srseen.has(s.id)).length;
            return (
              <div className="bell-wrap" data-tour="tb-bell">
                <button className="btn btn-outline btn-sm bell-btn" title="Replies, interest & lead conflicts"
                  onClick={()=>{ if(!showBell){ markRepliesSeen(currentUser.name, myReplies.map(r=>r.id)); markDupSeen(currentUser.name, dupAlerts.map(a=>a.id)); markSrSeen(currentUser.name, srSends.map(s=>s.id)); } setShowBell(s=>!s); }}>
                  🔔{unread>0 && <span className="bell-badge">{unread>9?'9+':unread}</span>}
                </button>
                {showBell && <>
                  <div className="bell-backdrop" onClick={()=>setShowBell(false)}/>
                  <div className="bell-dropdown">
                    <div className="bell-head">
                      <span>🔔 Replies &amp; Alerts · {allMode?'all reps':currentUser.name}</span>
                      <div style={{display:'flex',gap:6,alignItems:'center'}}>
                        {isAdmin && <button className="btn btn-ghost btn-xs" onClick={()=>setBellScope(s=>s==='all'?'mine':'all')} title="Switch between your messages and everyone's">{allMode?'👤 Mine':'👥 All reps'}</button>}
                        {isAdmin && <button className={`btn btn-xs ${bellRange==='7d'?'btn-primary':'btn-ghost'}`} onClick={()=>setBellRange(r=>r==='7d'?'recent':'7d')} title="Show the full last-7-days history of SmartReach sends">{bellRange==='7d'?'🕔 7 days ✓':'🕔 7 days'}</button>}
                        <button className="btn btn-ghost btn-xs" onClick={()=>loadReplies()} disabled={repliesLoading}>{repliesLoading?'…':'⟳ Check'}</button>
                      </div>
                    </div>
                    <div className="bell-list">
                      {/* Lead conflicts first — someone else working your channel is
                          time-sensitive in a way an old reply isn't. */}
                      {dupAlerts.slice(0,20).map(a=>(
                        <div key={a.id} className={`bell-item${dseen.has(a.id)?'':' unread'}`}>
                          <div className="bell-item-top">
                            <span className="rs-chip" style={{background:'#FEE2E2',color:'#B42318'}}>⚠ Duplicate</span>
                            <span className="bell-src">lead conflict</span>
                          </div>
                          <div className="bell-name">
                            <b>{a.who.join(', ')}</b> {a.who.length>1?'are':'is'} also working <b>{a.channel}</b>
                          </div>
                          <div className="bell-snip">Same channel in {a.who.length+(isAdmin?0:1)} reps’ lists — agree who keeps it before either of you emails the creator.</div>
                          <span className="bell-open" style={{cursor:'pointer'}} onClick={()=>{ setShowBell(false); setTab('duplicates'); }}>Open Duplicates ↗</span>
                        </div>
                      ))}
                      {/* SmartReach sends — admins get told whenever a rep pushes leads to SR.
                          The "7 days" toggle expands from the recent few to the full week. */}
                      {isAdmin && bellRange==='7d' && srSends.length>0 && (
                        <div className="bell-daydivider" style={{padding:'6px 14px',fontSize:11,fontWeight:700,letterSpacing:.3,textTransform:'uppercase',color:'var(--text-dim)'}}>
                          SmartReach — last 7 days ({srSends.length})
                        </div>
                      )}
                      {srSends.slice(0, bellRange==='7d'?300:20).map(s=>{
                        const m=/^SmartReach:\s*(\d+)\s*→\s*(.+?)\s*\(([^)]+)\)\s*$/.exec(s.text)||[];
                        const cnt=m[1], dest=m[2], who=m[3]||s.rep||'A rep';
                        return (
                          <div key={s.id} className={`bell-item${srseen.has(s.id)?'':' unread'}`}>
                            <div className="bell-item-top">
                              <span className="rs-chip" style={{background:'#DCFCE7',color:'#166534'}}>📤 Sent to SmartReach</span>
                              <span className="bell-when">{fmtReplyWhen(s.when)}</span>
                            </div>
                            <div className="bell-name"><b>{who}</b> sent <b>{cnt||'some'}</b> lead{cnt==='1'?'':'s'} to SmartReach{dest?` → ${dest}`:''}</div>
                            <div className="bell-sr-exact" style={{fontSize:11,color:'var(--text-dim)',marginTop:3}}>🕒 {fmtExactWhen(s.when)}</div>
                          </div>
                        );
                      })}
                      {myReplies.length===0 && dupAlerts.length===0 && srSends.length===0
                        ? <div className="bell-empty"><div style={{fontSize:24,marginBottom:6}}>🔔</div>Nothing new.<div className="bell-empty-sub">You'll be notified here when a prospect replies or shows interest — and when another rep starts working a channel you already have.</div></div>
                        : myReplies.slice(0,40).map(r=>(
                          <div key={r.id} className={`bell-item${seen.has(r.id)?'':' unread'}`}>
                            <div className="bell-item-top">
                              <span className={`rs-chip ${(REPLY_SENTIMENTS[r.sentiment]||{}).cls||'rs-rep'}`}>{r.sentiment}</span>
                              <span className="bell-src">{r.source==='Close'?'☁ Close':'✉ SmartReach'}</span>
                              {allMode && r.rep && <span className="bell-rep">{r.rep}</span>}
                              <span className="bell-when">{fmtReplyWhen(r.when)}</span>
                            </div>
                            <div className="bell-name">{r.name}{r.email?` · ${r.email}`:''}</div>
                            {r.snippet && <div className="bell-snip">{r.snippet.slice(0,140)}</div>}
                            {r.campaign && <div className="bell-camp">▸ {r.campaign}</div>}
                            {r.source==='Close'
                              ? <a className="bell-open" href={r.leadId?`https://app.close.com/lead/${r.leadId}/`:'https://app.close.com/'} target="_blank" rel="noreferrer">Open in Close ↗</a>
                              : <a className="bell-open" href="https://app.smartreach.io/" target="_blank" rel="noreferrer">Open in SmartReach ↗</a>}
                          </div>
                        ))}
                    </div>
                  </div>
                </>}
              </div>
            );
          })()}
          <div className="profile-pill-wrap" data-tour="tb-profile">
            <div className="topbar-user-pill" role="button" tabIndex={0} style={{cursor:'pointer'}}
              title="Open my dashboard"
              onClick={()=>{setShowRepSelect(false);setActiveRep(currentUser.name);setTab('rep-home');}}
              onKeyDown={e=>{if(e.key==='Enter'){setShowRepSelect(false);setActiveRep(currentUser.name);setTab('rep-home');}}}>
              <RepAvatar rep={currentUser.name} config={config} size={26} online bgOverride="var(--card)"/>
              <div className="topbar-rep-name">{currentUser.name}</div>
              {isAdmin && <span className="role-chip">ADMIN</span>}
              {currentUser.role==='leadgen' && <span className="role-chip leadgen">LEADGEN</span>}
            </div>
            {(()=>{ const pr=getProfile(currentUser.name); const d=daysUntilBirthday(pr.birthday); return (
              <div className="profile-hovercard">
                <div className="phc-head">
                  <RepAvatar rep={currentUser.name} config={config} size={44} bgOverride="var(--card)"/>
                  <div>
                    <div className="phc-name">{currentUser.name}</div>
                    <div className="phc-role">{currentUser.role==='admin'?'ADMIN':(currentUser.role==='leadgen'?'LEADGEN':'SALES')}{pr.title?` · ${pr.title}`:''}</div>
                  </div>
                </div>
                {pr.email && <div className="phc-row"><span>✉</span>{pr.email}</div>}
                {pr.birthday && <div className="phc-row"><span>🎂</span>{fmtBirthday(pr.birthday)}{d===0?' · today!':(d!=null&&d<=30?` · in ${d}d`:'')}</div>}
                {(pr.links||[]).length>0 && <div className="phc-links">{pr.links.map((l,i)=><a key={i} className="phc-link" href={l.url} target="_blank" rel="noreferrer" title={l.url}>🔗 {l.label||l.url}</a>)}</div>}
                <div className="phc-actions">
                  <div className="phc-action" onClick={()=>{setShowRepSelect(false);setActiveRep(currentUser.name);setTab('rep-home');}}><span>📊</span>My Dashboard</div>
                  <div className="phc-action" onClick={()=>setShowProfile(true)}><span>✎</span>Edit Profile</div>
                  <div className="phc-action" onClick={()=>setShowChangePw(true)}><span>🔑</span>Change Password</div>
                  <div className="phc-action danger" onClick={logout}><span>⎋</span>Logout</div>
                </div>
              </div>
            ); })()}
          </div>
          <button className={`btn btn-outline btn-sm dark-mode-btn`} onClick={()=>setDarkMode(d=>!d)} title="Toggle dark mode" style={{fontSize:16,padding:'6px 10px'}}>
            {darkMode ? '☀' : '🌙'}
          </button>
          {isAdmin && <button className="btn btn-outline btn-sm" onClick={()=>setShowSettings(true)}>⚙ Customize</button>}
          {/* Logout lives in the profile hovercard (and ⌘K search) — no duplicate button here. */}
        </div>
      </div>

      <div className="app-body">
        {/* SIDEBAR */}
        {navCollapsed && <div className="sidebar-spacer"/>}
        <nav className={`sidebar${navCollapsed?' collapsed':''}`} data-tour="sidebar">
          <div className="sidebar-collapse-toggle" onClick={()=>setNavCollapsed(c=>!c)} title={navCollapsed?'Pin sidebar open':'Collapse to icons'}>
            <span className="sct-icon">{navCollapsed?'»':'«'}</span><span className="sct-label">Collapse</span>
          </div>
          <div className="sidebar-section-label">Main</div>
          {NAV_MAIN.filter(n=>n.id==='lead-mgmt' ? canSeeLeadMgmt(currentUser,isAdmin) : ((n.id==='attendance'||n.id==='archive'||n.id==='restore'||n.id==='errors'||n.id==='ai-scraper')?isAdmin:((n.id==='leaves'||n.id==='knowledge')?config.tabs[n.id]!==false:config.tabs[n.id]))).map(n=>(
            <div key={n.id} data-tour={'nav-'+n.id} title={n.label} className={`nav-item ${tab===n.id&&!showRepSelect?'active':''}`} onClick={()=>{setShowRepSelect(false);setTab(n.id);}}>
              <span className="nav-icon">{n.icon}</span>{n.label}
              {n.id==='errors' && errUnseen>0 && <span className="nav-badge red">{errUnseen>99?'99+':errUnseen}</span>}
              {n.id==='leaves' && isAdmin && pendingLeaveCount>0 && <span className="nav-badge amber" title={`${pendingLeaveCount} leave request${pendingLeaveCount>1?'s':''} awaiting your approval`}>{pendingLeaveCount>99?'99+':pendingLeaveCount}</span>}
              {n.id==='ai-scraper' && <span className="nav-badge amber">BETA</span>}
            </div>
          ))}
          <div className="nav-divider"/>
          <div className="sidebar-section-label" data-tour="grp-filters">Lead Filters</div>
          {NAV_FILTER.filter(n=>(n.id==='unassigned'||n.id==='emailerrors'||n.id==='invalidemails'||n.id==='won') ? config.tabs[n.id]!==false : config.tabs[n.id]).map(n=>(
            <div key={n.id} title={n.label} className={`nav-item ${tab===n.id&&!showRepSelect?'active':''}`} onClick={()=>{setShowRepSelect(false);setTab(n.id);}}>
              <span className="nav-icon">{n.icon}</span>{n.label}
              <span className={`nav-badge ${n.cls}`}>{n.count}</span>
            </div>
          ))}
          {config.tabs.pools!==false && <>
            <div className="nav-divider"/>
            <div className="sidebar-section-label" data-tour="grp-pools">Lead Pools</div>
            {visiblePools.map(p=>{
              const cnt=poolTabLeads(p.id).length;
              return(
                <div key={p.id} title={`${p.label} — unclaimed scraped candidates`} className={`nav-item ${tab==='pool-'+p.id&&!showRepSelect?'active':''}`} onClick={()=>{setShowRepSelect(false);setTab('pool-'+p.id);}}>
                  <span className="nav-icon" style={{color:p.color}}>{p.icon}</span>{p.label}
                  <span className="nav-badge">{cnt}</span>
                </div>
              );
            })}
          </>}
          {(config.campaigns||[]).length>0 && <>
            <div className="nav-divider"/>
            <div className="sidebar-section-label" data-tour="grp-campaigns">Campaigns</div>
            {(config.campaigns||[]).map(c=>{
              const id=c.id.toLowerCase();
              // Scoped like every other lead tab: a rep's badge counts THEIR
              // leads in that campaign, admins see the whole team's.
              const cnt=vLeads.filter(l=>countsInCampaign(l,c) && isWorkable(l) && canSeeLead(l)).length;
              return(
                <div key={id} title={c.label} className={`nav-item ${tab===id&&!showRepSelect?'active':''}`} onClick={()=>{setShowRepSelect(false);setTab(id);}}>
                  {c.logo
                    ? <span className="nav-icon" style={{display:'inline-flex'}}><img src={c.logo} alt="" style={{width:16,height:16,borderRadius:4,objectFit:'contain',display:'block'}}/></span>
                    : <span className="nav-icon" style={{color:c.color}}>●</span>}{c.label}
                  <span className="nav-badge">{cnt}</span>
                </div>
              );
            })}
          </>}
          {/* The per-rep shortcuts that used to live here are now the rep cards on
              Home — one place that shows their numbers AND opens their dashboard.
              A rep reaches their OWN dashboard via the topbar profile button. */}
          <div style={{flex:1}}/>
          <div className="sidebar-footer">
            {/* Change Password + Logout live under the topbar profile menu now. */}
            {isAdmin && <div className="nav-item settings" title="Settings & Customize" onClick={()=>setShowSettings(true)}>
              <span className="nav-icon">⚙</span>Settings &amp; Customize
            </div>}
            {isAdmin && <div className="nav-item settings" title="Reset Teammate's Password" onClick={()=>setShowAdminReset(true)}>
              <span className="nav-icon">🛠</span>Reset Teammate's Password
            </div>}
          </div>
        </nav>

        {/* MAIN */}
        <div className="main">
          {!showRepSelect && !activeRep && tab!=='knowledge' && (
            <div className="main-header">
              <div>
                <h2>{PAGE_TITLE[tab]||tab}</h2>
              </div>
              <div className="main-header-right">
                {tab==='scraper' && <button className="btn btn-ghost btn-sm" onClick={()=>addToast('Manual refresh triggered','info')}>🔄 Refresh All</button>}
              </div>
            </div>
          )}
          {renderMain()}
        </div>
      </div>

      <Toast toasts={toasts}/>
      {showSettings && <SettingsDrawer config={config} onConfig={applyConfig} onClose={()=>setShowSettings(false)} addToast={addToast}/>}
      {showChangePw && <ChangePasswordModal user={currentUser} onClose={()=>setShowChangePw(false)} addToast={addToast}/>}
      {showAdminReset && isAdmin && <AdminResetModal admin={currentUser} config={config} onClose={()=>setShowAdminReset(false)} addToast={addToast}/>}
      {showProfile && <ProfileModal user={currentUser} config={config} onClose={()=>setShowProfile(false)} addToast={addToast}/>}
      {showSearch && <GlobalSearch leads={canSeeHighTicket?leads:leads.filter(l=>!(l.pool==='highticket'&&isPoolCandidate(l)))} config={config} isAdmin={isAdmin} currentUser={currentUser} dupIndex={dupIndex}
        onClose={()=>setShowSearch(false)}
        onNavigate={id=>{setShowRepSelect(false);setTab(id);}}
        onOpenRep={r=>{setShowRepSelect(false);setActiveRep(r);setTab('rep-home');}}
        onOpenLead={l=>setSearchLead(l)}
        onOpenSettings={()=>setShowSettings(true)}
        onOpenChangePw={()=>setShowChangePw(true)}
        onToggleDark={()=>setDarkMode(d=>!d)}
        onLogout={logout}/>}
      {searchLead && <LeadModal lead={searchLead} config={config} onClose={()=>setSearchLead(null)} onSave={saveL} onDelete={delL}/>}
      {importWarn && importWarn.length>0 && <ImportWarnModal items={importWarn}
        onKeepTag={importWarnKeepTag} onRemove={importWarnRemove}
        onKeepAll={()=>{ addToast(`${importWarn.length} recently-contacted lead(s) kept as-is`,'info'); setImportWarn(null); }}
        onClose={()=>setImportWarn(null)}/>}
      {tourOpen && <GuidedTour onClose={()=>setTourOpen(false)} onNav={t=>{ setShowRepSelect(false); setTab(t); }}/>}
    </div>
    </PresenceContext.Provider>
    </AdminContext.Provider>
    </DupContext.Provider>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(ErrorBoundary,{name:'root'},React.createElement(App)));
