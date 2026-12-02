// core.js — all calculations for the weekly planner. Pure functions, no DOM.
// The page inlines this file; node tests load it with require().
const REQ = ['cohort_week','market_id','acquisition_channel','discount_depth_pct','perf_ad_spend','signups',
  'activation_spend','activated_users_14d','repeat_users_30d','gmv_30d','contribution_profit_30d','cp_margin_30d_pct'];
const NUM = REQ.slice(3);
const TIERS = [0.15,0.30,0.45,0.60];
const DEFAULTS = {lookback:12, fv:30, minWeeks:6, tCrit:2, basketTol:0.15};

const mean = a => a.length ? a.reduce((s,x)=>s+x,0)/a.length : NaN;
const sd = a => { if (a.length<2) return NaN; const m=mean(a); return Math.sqrt(a.reduce((s,x)=>s+(x-m)**2,0)/(a.length-1)); };
const median = a => { const b=[...a].sort((x,y)=>x-y), n=b.length; return n? (n%2? b[(n-1)/2] : (b[n/2-1]+b[n/2])/2) : NaN; };
const sum = a => a.reduce((s,x)=>s+x,0);
const tierKey = t => Math.round(t*100);           // 0.3 -> 30
const isPaid = ch => /paid/i.test(ch);

function parseCSV(text){
  const lines = text.replace(/\r/g,'').split('\n').filter(l=>l.trim().length);
  if (!lines.length) return {error:'The file is empty.'};
  const split = l => { const out=[]; let cur='', q=false;
    for (const c of l){ if (c==='"') q=!q; else if (c===',' && !q){ out.push(cur); cur=''; } else cur+=c; }
    out.push(cur); return out.map(s=>s.trim()); };
  const head = split(lines[0]).map(h=>h.toLowerCase());
  const missing = REQ.filter(c=>!head.includes(c));
  if (missing.length) return {error:'Missing columns: '+missing.join(', ')};
  const idx = Object.fromEntries(REQ.map(c=>[c,head.indexOf(c)]));
  const rows = lines.slice(1).map((l,i)=>{ const v=split(l), r={line:i+2, issues:[]};
    for (const c of REQ) r[c]=v[idx[c]] ?? '';
    for (const c of NUM){ const x=Number(String(r[c]).replace(/[€\s]/g,'')); if (r[c]==='' || !isFinite(x)) { r.issues.push(`${c} is blank or not a number`); r[c]=NaN; } else r[c]=x; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.cohort_week)) r.issues.push('cohort_week is not YYYY-MM-DD');
    r.discount_depth_pct = Math.round(r.discount_depth_pct*100)/100;
    return r; }).filter(r=>r.cohort_week!=='' || r.market_id!=='');
  return {rows};
}

// ---------- data checks ----------
function runChecks(rows, opt){
  const o = {...DEFAULTS, ...opt}; const checks=[]; const add=(level,name,detail,market=null)=>checks.push({level,name,detail,market});
  const seen = new Map();
  for (const r of rows){
    const k=[r.cohort_week,r.market_id,r.acquisition_channel,r.discount_depth_pct].join('|');
    if (seen.has(k)) r.issues.push('duplicate of line '+seen.get(k)); else seen.set(k,r.line);
    if (!TIERS.some(t=>Math.abs(t-r.discount_depth_pct)<1e-6)) r.issues.push('unknown discount tier '+r.discount_depth_pct);
    if (!r.issues.length){
      if (r.activated_users_14d>r.signups) r.issues.push('more activated users than signups');
      if (r.repeat_users_30d>r.activated_users_14d) r.issues.push('more repeat users than activated users');
      if (Math.min(r.signups,r.activated_users_14d,r.repeat_users_30d,r.activation_spend,r.perf_ad_spend,r.gmv_30d)<0) r.issues.push('negative value');
      if (!isPaid(r.acquisition_channel) && r.perf_ad_spend>0) r.issues.push('organic row carries ad spend');
      if (r.signups===0 || r.activated_users_14d===0 || r.gmv_30d===0) r.issues.push('zero signups, activations or GMV');
      else if (Math.abs(r.contribution_profit_30d/r.gmv_30d*100 - r.cp_margin_30d_pct)>0.1) r.issues.push('cp_margin_30d_pct does not equal profit / GMV');
    }
  }
  // discount label check: discount cost per activated user / depth = implied first basket; should be stable per market x tier
  const ok = rows.filter(r=>!r.issues.length);
  const groups = groupBy(ok, r=>r.market_id+'|'+r.discount_depth_pct);
  for (const g of groups.values()){
    const med = median(g.map(r=>r.activation_spend/r.activated_users_14d/r.discount_depth_pct));
    for (const r of g){ const dev = r.activation_spend/r.activated_users_14d/r.discount_depth_pct/med-1;
      if (Math.abs(dev)>o.basketTol) { r.issues.push('discount tier label looks wrong (discount cost per activated user fits another tier)'); r.devs=(r.devs||[]).concat(dev); } }
  }
  // take rate: (profit + ads + discount) / GMV should be stable per market
  const byMkt = groupBy(rows.filter(r=>!r.issues.length), r=>r.market_id);
  for (const [m,g] of byMkt){ const tr=g.map(r=>(r.contribution_profit_30d+r.perf_ad_spend+r.activation_spend)/r.gmv_30d), med=median(tr);
    g.forEach((r,i)=>{ if (Math.abs(tr[i]-med)>0.045) r.issues.push('profit does not fit the usual formula (profit + ads + discount vs GMV moved >4.5pp)'); }); }
  const excluded = rows.filter(r=>r.issues.length);
  const weeks = [...new Set(rows.map(r=>r.cohort_week))].filter(Boolean).sort();
  const markets = [...new Set(rows.map(r=>r.market_id))].filter(Boolean).sort();
  const latest = weeks[weeks.length-1];
  // gaps in weekly sequence
  for (let i=1;i<weeks.length;i++){ const d=(new Date(weeks[i])-new Date(weeks[i-1]))/864e5; if (d!==7) add('warn','Missing week',`Gap between ${weeks[i-1]} and ${weeks[i]} (${d} days).`); }
  // completeness per market-week
  for (const m of markets){
    const mw = rows.filter(r=>r.market_id===m);
    const lw = mw.filter(r=>r.cohort_week===latest);
    if (!lw.length) add('fail','Latest week missing',`${m} has no rows for ${latest}.`,m);
    else if (lw.length<8) add('warn','Incomplete latest week',`${m} has ${lw.length} of 8 rows for ${latest}.`,m);
    const bad = lw.filter(r=>r.issues.length);
    if (bad.length) add('fail','Latest week has bad rows',`${m}: ${bad.length} row(s) in ${latest} fail checks, so no new call for this market until fixed.`,m);
    // CPA identical across tiers within market-week (ad spend is allocated by signups)
    const pw = groupBy(mw.filter(r=>isPaid(r.acquisition_channel)&&!r.issues.length), r=>r.cohort_week);
    let unequal=0; for (const g of pw.values()){ const c=g.map(r=>r.perf_ad_spend/r.signups); if (Math.max(...c)-Math.min(...c)>0.05) unequal++; }
    if (unequal) add('warn','Ad cost differs by discount tier',`${m}: in ${unequal} week(s) cost per paid signup differs between tiers. Ad spend may no longer be split by signups — read the paid tier results with care.`,m);
  }
  // latest-week outliers in activation rate (z>3 vs lookback)
  for (const g of groupBy(rows.filter(r=>!r.issues.length), r=>r.market_id+'|'+r.acquisition_channel+'|'+r.discount_depth_pct).values()){
    const hist=g.filter(r=>r.cohort_week<latest).slice(-o.lookback).map(r=>r.activated_users_14d/r.signups), cur=g.find(r=>r.cohort_week===latest);
    if (cur && hist.length>=6){ const z=(cur.activated_users_14d/cur.signups-mean(hist))/sd(hist);
      if (Math.abs(z)>3) add('warn','Unusual latest week',`${cur.market_id} ${cur.acquisition_channel} ${tierKey(cur.discount_depth_pct)}%: 14-day activation ${(cur.activated_users_14d/cur.signups*100).toFixed(1)}% is ${z.toFixed(1)} SD from its recent average.`,cur.market_id); }
  }
  if (excluded.length) { const by=groupBy(excluded,r=>r.market_id+' · '+tierKey(r.discount_depth_pct)+'% tier · '+r.issues[0]);
    for (const [k,g] of by) { const ws=[...new Set(g.map(r=>r.cohort_week))].sort(); add(g.some(r=>r.cohort_week===latest)?'fail':'warn','Rows excluded',`${g.length} row(s), ${ws.length} week(s) ${ws[0]} to ${ws[ws.length-1]}: ${k}.`, g[0].market_id); } }
  return {checks, excluded, weeks, markets, latest};
}

function groupBy(a,f){ const m=new Map(); for (const x of a){ const k=f(x); if(!m.has(k)) m.set(k,[]); m.get(k).push(x);} return m; }

// ---------- economics ----------
// value of a row = 30-day contribution profit (already net of discount and ads) + fv x repeat users
const rowValue = (r,fv)=> r.contribution_profit_30d + fv*r.repeat_users_30d;

function tierCompare(rows, fv, o){
  // rows: one market x channel, clean, within window. Paired by week.
  const weeks=[...new Set(rows.map(r=>r.cohort_week))].sort();
  const per = {}; for (const t of TIERS) per[t]={};
  for (const r of rows) per[r.discount_depth_pct][r.cohort_week]=rowValue(r,fv)/r.signups;
  const stats = TIERS.map(t=>{ const v=Object.values(per[t]); const g=rows.filter(r=>r.discount_depth_pct===t);
    const S=sum(g.map(r=>r.signups)), A=sum(g.map(r=>r.activated_users_14d));
    return {tier:t, n:v.length, mean:mean(v), se:sd(v)/Math.sqrt(v.length), act:A/S, rep:sum(g.map(r=>r.repeat_users_30d))/A,
      discPerAct:sum(g.map(r=>r.activation_spend))/A, signups:S}; }).filter(s=>s.n>0);
  const best = stats.reduce((a,b)=>b.mean>a.mean?b:a);
  for (const s of stats){ if (s===best){ s.diff=0; s.t=Infinity; continue; }
    const d=weeks.filter(w=>per[best.tier][w]!==undefined && per[s.tier][w]!==undefined).map(w=>per[best.tier][w]-per[s.tier][w]);
    s.diff=mean(d); s.t=s.diff/(sd(d)/Math.sqrt(d.length)); s.pairs=d.length; }
  const others=stats.filter(s=>s!==best); const runner=others.reduce((a,b)=>b.mean>a.mean?b:a, others[0]);
  return {stats, best, runner, weeks:weeks.length};
}

function fitLogLog(xs,ys){ const lx=xs.map(Math.log), ly=ys.map(Math.log), mx=mean(lx), my=mean(ly);
  const b=sum(lx.map((x,i)=>(x-mx)*(ly[i]-my)))/sum(lx.map(x=>(x-mx)**2)), a=my-b*mx;
  const r2=1-sum(ly.map((y,i)=>(y-a-b*lx[i])**2))/sum(ly.map(y=>(y-my)**2)); return {a,b,r2}; }
function fitLin(xs,ys){ const mx=mean(xs), my=mean(ys), b=sum(xs.map((x,i)=>(x-mx)*(ys[i]-my)))/sum(xs.map(x=>(x-mx)**2)); return {a:my-b*mx,b}; }

// Paid ads response model for one market (window rows, all paid rows incl. clean only for tier fits)
function adModel(allPaid, cleanPaid, fv){
  const wk = groupBy(allPaid.filter(r=>isFinite(r.perf_ad_spend)&&isFinite(r.signups)), r=>r.cohort_week);
  const W=[...wk.keys()].sort().map(w=>({week:w, ads:sum(wk.get(w).map(r=>r.perf_ad_spend)), su:sum(wk.get(w).map(r=>r.signups))}));
  if (W.length<4) return null;
  const ll=fitLogLog(W.map(x=>x.ads), W.map(x=>x.su));
  const adsBy=Object.fromEntries(W.map(x=>[x.week,x.ads]));
  const tiers={};
  for (const t of TIERS){ const g=cleanPaid.filter(r=>r.discount_depth_pct===t); if (g.length<4) continue;
    const lin=fitLin(g.map(r=>adsBy[r.cohort_week]), g.map(r=>r.activated_users_14d/r.signups));
    const A=sum(g.map(r=>r.activated_users_14d));
    // value per activated user BEFORE ads (ads are added back; they are charged once at market level)
    tiers[t]={...lin, vpa:(sum(g.map(r=>r.contribution_profit_30d+r.perf_ad_spend))+fv*sum(g.map(r=>r.repeat_users_30d)))/A}; }
  const lo=Math.min(...W.map(x=>x.ads)), hi=Math.max(...W.map(x=>x.ads));
  const cv=sd(W.map(x=>x.ads))/mean(W.map(x=>x.ads));
  const at = S => { const su=Math.exp(ll.a)*S**ll.b; let best=null;
    for (const [t,m] of Object.entries(tiers)){ const act=Math.max(0.01,Math.min(0.99,m.a+m.b*S)); const v=act*m.vpa; if(!best||v>best.v) best={tier:+t,v,act}; }
    return {S, su, tier:best.tier, valuePerSu:best.v, profit:su*best.v-S}; };
  return {weeks:W, ll, tiers, lo, hi, cv, at};
}

function optimiseSpend(model, planned){
  const grid=[]; for (let i=0;i<=120;i++) grid.push(model.lo+(model.hi-model.lo)*i/120);
  const pts=grid.map(model.at); const best=pts.reduce((a,b)=>b.profit>a.profit?b:a);
  const p=model.at(planned), h=Math.max(500,planned*0.02);
  const marginal=(model.at(planned+h).profit-model.at(planned-h).profit)/(2*h);   // profit change per extra EUR of ads
  return {pts, best, planned:p, marginal, atEdge: best.S<=model.lo+1e-6 ? 'low' : best.S>=model.hi-1e-6 ? 'high' : null};
}

// ---------- recommendations ----------
function analyse(parsed, opt){
  const o={...DEFAULTS, ...opt};
  const rows=parsed.rows; const chk=runChecks(rows,o);
  const window=chk.weeks.slice(-o.lookback); const inWin=r=>window.includes(r.cohort_week);
  const clean=rows.filter(r=>!r.issues.length && inWin(r));
  const out=[];
  for (const m of chk.markets){
    const marketFail = chk.checks.some(c=>c.market===m && c.level==='fail');
    const channels=[...new Set(rows.filter(r=>r.market_id===m).map(r=>r.acquisition_channel))].sort();
    for (const ch of channels){
      const g=clean.filter(r=>r.market_id===m && r.acquisition_channel===ch);
      const rec={market:m, channel:ch, paid:isPaid(ch), reasons:[]};
      const latestRows=rows.filter(r=>r.market_id===m && r.acquisition_channel===ch && r.cohort_week===chk.latest && !r.issues.length);
      const S=sum(latestRows.map(r=>r.signups));
      rec.currentValuePerSu = S ? sum(latestRows.map(r=>rowValue(r,o.fv)))/S : NaN;    // latest-week mix
      rec.weeklySignups = mean([...groupBy(g,r=>r.cohort_week).values()].map(x=>sum(x.map(r=>r.signups))));
      if (!g.length){ rec.status='none'; rec.reasons.push('No clean rows in the window.'); out.push(rec); continue; }
      const tc=tierCompare(g,o.fv,o); rec.tc=tc;
      const lowFv=tierCompare(g,0,o).best.tier, highFv=tierCompare(g,o.fv*2,o).best.tier;
      const half=Math.floor(tc.weeks/2), ws=[...new Set(g.map(r=>r.cohort_week))].sort();
      const first=tierCompare(g.filter(r=>ws.slice(0,half).includes(r.cohort_week)),o.fv,o).best.tier;
      const second=tierCompare(g.filter(r=>ws.slice(half).includes(r.cohort_week)),o.fv,o).best.tier;
      const thin = tc.stats.filter(s=>s.n<o.minWeeks);
      rec.tier=tc.best.tier; rec.robust={lowFv,highFv,first,second};
      rec.gainPerWeek = (tc.best.mean - rec.currentValuePerSu)*rec.weeklySignups;
      if (marketFail){ rec.status='none'; rec.reasons.push('Data problem in the latest week for this market (see Data health).'); }
      else if (tc.weeks<o.minWeeks || thin.length){ rec.status='none'; rec.reasons.push(`Too few clean weeks (${thin.length? thin.map(s=>tierKey(s.tier)+'%: '+s.n).join(', ') : tc.weeks}; need ${o.minWeeks}).`); }
      else if (tc.runner.t>=o.tCrit && lowFv===tc.best.tier && highFv===tc.best.tier && first===second){ rec.status='supported'; }
      else { rec.status='validate';
        if (tc.runner.t<o.tCrit) rec.reasons.push(`${tierKey(tc.best.tier)}% and ${tierKey(tc.runner.tier)}% are within noise (t = ${tc.runner.t.toFixed(1)}).`);
        if (lowFv!==tc.best.tier || highFv!==tc.best.tier) rec.reasons.push(`Winner depends on the future-value assumption (€0 → ${tierKey(lowFv)}%, €${o.fv*2} → ${tierKey(highFv)}%).`);
        if (first!==second) rec.reasons.push(`Winner changed within the window (${tierKey(first)}% earlier, ${tierKey(second)}% recently).`); }
      if (rec.paid){
        const allPaid=rows.filter(r=>r.market_id===m && isPaid(r.acquisition_channel) && inWin(r) && !r.issues.some(i=>/blank|duplicate|YYYY/.test(i)));
        const model=adModel(allPaid, g, o.fv);
        const planned = o.planned?.[m] ?? sum(rows.filter(r=>r.market_id===m && isPaid(r.acquisition_channel) && r.cohort_week===chk.latest).map(r=>r.perf_ad_spend));
        rec.budget={planned};
        if (!model){ rec.budget.status='none'; rec.budget.reason='Fewer than 4 weeks of paid data.'; }
        else { rec.budget.model=model;
          const opt2=optimiseSpend(model, planned); rec.budget.opt=opt2;
          rec.budget.tierAtPlanned=opt2.planned.tier;
          if (model.cv<0.1){ rec.budget.status='none'; rec.budget.reason='Weekly ad spend barely varied, so its effect cannot be estimated.'; }
          else if (model.ll.r2<0.3 || model.ll.b<=0.05 || model.ll.b>1.5){ rec.budget.status='none'; rec.budget.reason=`Spend → signups relationship is unstable (elasticity ${model.ll.b.toFixed(2)}, R² ${model.ll.r2.toFixed(2)}).`; }
          else if (marketFail){ rec.budget.status='none'; rec.budget.reason='Data problem in the latest week for this market.'; }
          else { rec.budget.status='validate';   // spend was never randomised: always a scenario
            // target: model optimum inside the tested range; if the optimum sits at the low edge and the last euro loses money,
            // propose one tested step down (-20%), flagged as outside the observed range
            let target=opt2.best.S, outside=false;
            if (opt2.marginal<0 && target>=planned*0.95){ target=planned*0.8; outside=target<model.lo; }
            if (opt2.marginal>0 && target<=planned*1.05 && opt2.atEdge==='high'){ target=planned*1.1; outside=target>model.hi; }
            const tp=model.at(target);
            rec.budget.target=target; rec.budget.outside=outside; rec.budget.change=(target-planned)/planned;
            rec.budget.gain=tp.profit-opt2.planned.profit; rec.budget.tierAtTarget=tp.tier;
            rec.budget.action = Math.abs(rec.budget.change)<0.05 ? 'maintain' : rec.budget.change<0 ? 'cut' : 'increase';
            rec.budget.breakEvenFv=breakEven(allPaid,g,planned,o); }
          if (rec.budget.tierAtPlanned!==rec.tier && rec.status==='supported'){ rec.status='validate';
            rec.reasons.push(`At next week's planned spend (€${Math.round(planned).toLocaleString('en')}) the spend model favours ${tierKey(rec.budget.tierAtPlanned)}% instead.`); }
        }
      }
      out.push(rec);
    }
  }
  return {checks:chk, recs:out, window, opt:o};
}

// future value per repeat user at which the last euro of ads breaks even (bisection)
function breakEven(allPaid,g,planned,o){
  const f=fv=>{ const m=adModel(allPaid,g,fv); return optimiseSpend(m,planned).marginal; };
  let lo=0, hi=400; if (f(lo)>=0) return 0; if (f(hi)<0) return Infinity;
  for (let i=0;i<40;i++){ const mid=(lo+hi)/2; if (f(mid)<0) lo=mid; else hi=mid; } return (lo+hi)/2;
}

if (typeof module!=='undefined') module.exports={parseCSV,runChecks,analyse,tierCompare,adModel,optimiseSpend,DEFAULTS,TIERS};
