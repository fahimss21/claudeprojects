const fs=require('fs'); const C=require('./core.js');
const p=C.parseCSV(fs.readFileSync(process.argv[2]||'data/cohorts_raw.csv','utf8'));
const lb=+(process.argv[3]||26);
const res=C.analyse(p,{lookback:lb});
console.log('latest',res.checks.latest,'excluded',res.checks.excluded.length);
for (const c of res.checks.checks) console.log(c.level.padEnd(5),c.name,'|',c.detail);
for (const r of res.recs){
  const s=r.tc?r.tc.stats.map(s=>`${Math.round(s.tier*100)}:${s.mean.toFixed(2)}${s.t===Infinity?'*':'(t'+s.t.toFixed(1)+')'}`).join(' '):'';
  console.log(r.market,r.channel.padEnd(8),'tier',r.tier,r.status.padEnd(9),s,'| gain/wk',Math.round(r.gainPerWeek),'|',r.reasons.join(' '));
  if (r.budget) console.log('    budget',r.budget.status,'planned',Math.round(r.budget.planned),'target',Math.round(r.budget.target),r.budget.action,'outside',r.budget.outside,'chg',(r.budget.change*100||0).toFixed(0)+'%','gain',Math.round(r.budget.gain||0),
     'marg',(r.budget.opt?.marginal||0).toFixed(2),'beta',r.budget.model?.ll.b.toFixed(2),'r2',r.budget.model?.ll.r2.toFixed(2),'tier@planned',r.budget.tierAtPlanned,'beFV',(r.budget.breakEvenFv||0).toFixed(0),r.budget.reason||'');
}
