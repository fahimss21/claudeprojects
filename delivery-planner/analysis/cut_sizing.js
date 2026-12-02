const fs=require('fs'),C=require('./tool/core.js');
const p=C.parseCSV(fs.readFileSync('data/cohorts_raw.csv','utf8'));
for (const fv of [0,30]){ let tot={spend0:0,spend1:0,su0:0,su1:0,act0:0,act1:0,gain:0};
 for (const m of ['Market_A','Market_B','Market_C','Market_D']){
  const res=C.analyse(p,{lookback:26,fv}); const r=res.recs.find(x=>x.market===m&&x.paid);
  const md=r.budget.model; const avg=md.weeks.reduce((a,w)=>a+w.ads,0)/md.weeks.length;
  const a=md.at(avg), b=md.at(md.lo);
  const actA=a.su*(md.tiers[a.tier].a+md.tiers[a.tier].b*avg), actB=b.su*(md.tiers[b.tier].a+md.tiers[b.tier].b*md.lo);
  tot.spend0+=avg; tot.spend1+=md.lo; tot.su0+=a.su; tot.su1+=b.su; tot.act0+=actA; tot.act1+=actB; tot.gain+=b.profit-a.profit;
  console.log(fv,m,'avg',Math.round(avg),'->',Math.round(md.lo),'tier',a.tier,'->',b.tier,'gain',Math.round(b.profit-a.profit));
 }
 console.log(fv,JSON.stringify(Object.fromEntries(Object.entries(tot).map(([k,v])=>[k,Math.round(v)]))));
}
