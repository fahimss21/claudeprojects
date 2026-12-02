"""Core analysis for the Bolt delivery growth take-home.
Run: python3 analysis.py  -> prints tables, writes outputs/*.csv"""
import pandas as pd, numpy as np, os
pd.set_option('display.width',250); pd.set_option('display.max_columns',40); pd.set_option('display.max_rows',300)
os.makedirs('outputs',exist_ok=True)
K=['cohort_week','market_id','acquisition_channel','discount_depth_pct']
FUTURE_CP_PER_REPEATER=30.0   # EUR of contribution after day 30 per repeat user (assumption; sensitivity 0/30/60)

df=pd.read_csv('data/cohorts_raw.csv')
# ---------- 1. checks ----------
df['dpa']=df.activation_spend/df.activated_users_14d
df['basket']=df.dpa/df.discount_depth_pct
med=df.groupby(['market_id','discount_depth_pct']).basket.transform('median')
df['flag_tier_mismatch']=(abs(df.basket/med-1)>0.15)
print('flagged rows:',df.flag_tier_mismatch.sum()); print(df[df.flag_tier_mismatch].groupby(['market_id','discount_depth_pct']).cohort_week.agg(['min','max','count']))
clean=df[~df.flag_tier_mismatch].copy()
clean.to_csv('outputs/cohorts_clean.csv',index=False)
# take rate (CP before discount & ads as share of GMV)
clean['take_rate']=(clean.contribution_profit_30d+clean.perf_ad_spend+clean.activation_spend)/clean.gmv_30d
take=clean.groupby('market_id').take_rate.mean(); print('take rate by market\n',take.round(4))

# ---------- 2. tier economics ----------
def econ(g,fv=FUTURE_CP_PER_REPEATER):
    s=g.signups.sum(); a=g.activated_users_14d.sum(); r=g.repeat_users_30d.sum()
    cp=g.contribution_profit_30d.sum(); ads=g.perf_ad_spend.sum()
    return pd.Series({'weeks':g.cohort_week.nunique(),'signups':s,'act_rate':a/s,'rep_rate_of_act':r/a,'rep_per_signup':r/s,
      'disc_per_act':g.activation_spend.sum()/a,'gmv_per_act':g.gmv_30d.sum()/a,'cpa_signup':ads/s,
      'cp30_pre_ads_per_su':(cp+ads)/s,'cp30_per_su':cp/s,'net_ltv_per_su':(cp+fv*r)/s,
      'cost_per_activated':(ads+g.activation_spend.sum())/a})
tiers=clean.groupby(['market_id','acquisition_channel','discount_depth_pct']).apply(econ)
print(tiers.round(3)); tiers.to_csv('outputs/tier_economics.csv')

# ---------- 3. paired weekly tier comparisons ----------
def paired(metric):
    rows=[]
    for (m,ch),g in clean.groupby(['market_id','acquisition_channel']):
        g=g.assign(v=metric(g))
        pv=g.pivot(index='cohort_week',columns='discount_depth_pct',values='v')
        means=pv.mean(); best=means.idxmax()
        for t in pv.columns:
            d=(pv[best]-pv[t]).dropna()
            rows.append(dict(market=m,channel=ch,tier=t,mean=means[t],best=best,diff_vs_best=d.mean(),
                se=d.std(ddof=1)/np.sqrt(len(d)) if t!=best else np.nan,n=len(d)))
    out=pd.DataFrame(rows); out['t']=out.diff_vs_best/out.se; return out
fv=FUTURE_CP_PER_REPEATER
p30=paired(lambda g:g.contribution_profit_30d/g.signups)
pltv=paired(lambda g:(g.contribution_profit_30d+fv*g.repeat_users_30d)/g.signups)
print('\n30d CP per signup, paired by week'); print(p30.round(2))
print('\nLTV(30+fv) per signup, paired'); print(pltv.round(2))
p30.to_csv('outputs/paired_cp30.csv',index=False); pltv.to_csv('outputs/paired_ltv.csv',index=False)

# ---------- 4. ad spend response ----------
paid=clean[clean.acquisition_channel=='Paid Ads']
mw=df[df.acquisition_channel=='Paid Ads'].groupby(['market_id','cohort_week']).agg(ads=('perf_ad_spend','sum'),su=('signups','sum')).reset_index()
resp=[]
for m,g in mw.groupby('market_id'):
    b,a=np.polyfit(np.log(g.ads),np.log(g.su),1)
    cpa=g.ads.sum()/g.su.sum()
    resp.append(dict(market=m,elasticity=b,avg_weekly_ads=g.ads.mean(),avg_cpa=cpa,marginal_cpa_at_avg=cpa/b,
                     corr_ads_cpa=g.ads.corr(g.ads/g.su),last4_ads=g.sort_values('cohort_week').ads.tail(4).mean()))
resp=pd.DataFrame(resp); print('\nad response'); print(resp.round(3)); resp.to_csv('outputs/ad_response.csv',index=False)

# paid activation rate vs market ad spend, per tier (slope per +EUR10k)
p=paid.join(mw.set_index(['market_id','cohort_week']).ads,on=['market_id','cohort_week'])
p['act']=p.activated_users_14d/p.signups
sl=[]
for (m,t),g in p.groupby(['market_id','discount_depth_pct']):
    b,a=np.polyfit(g.ads/1e4,g.act,1); sl.append(dict(market=m,tier=t,act_at_avg=g.act.mean(),slope_per_10k=b,corr=g.ads.corr(g.act)))
sl=pd.DataFrame(sl); print('\npaid act-rate sensitivity to ad spend'); print(sl.round(3)); sl.to_csv('outputs/act_vs_ads.csv',index=False)
# organic: does discount add activation? pp per tier
org=tiers.xs('Organic',level=1)[['act_rate','rep_rate_of_act','disc_per_act','cp30_per_su','net_ltv_per_su']]
# incremental cost per incremental activation going 15->30 etc (organic & paid)
inc=[]
for (m,ch),g in tiers.groupby(level=[0,1]):
    g=g.droplevel([0,1])
    for lo,hi in [(0.15,0.30),(0.30,0.45),(0.45,0.60)]:
        dact=g.act_rate[hi]-g.act_rate[lo]
        dcost=g.disc_per_act[hi]*g.act_rate[hi]-g.disc_per_act[lo]*g.act_rate[lo]   # discount cost per signup
        inc.append(dict(market=m,channel=ch,step=f'{int(lo*100)}->{int(hi*100)}',d_act_pp=dact*100,d_disc_cost_per_su=dcost,
                        cost_per_incr_activation=dcost/dact if dact>0.002 else np.nan,d_rep_rate_pp=(g.rep_rate_of_act[hi]-g.rep_rate_of_act[lo])*100))
inc=pd.DataFrame(inc); print('\nincremental activation economics'); print(inc.round(2)); inc.to_csv('outputs/incremental.csv',index=False)

# ---------- 5. weekly totals ----------
w=df.groupby('cohort_week').agg(ads=('perf_ad_spend','sum'),disc=('activation_spend','sum'),cp=('contribution_profit_30d','sum'),su=('signups','sum'))
print('\ncorr weekly ads vs total CP: %.2f'%w.ads.corr(w.cp))
tot=df.groupby('acquisition_channel')[['perf_ad_spend','activation_spend','signups','activated_users_14d','contribution_profit_30d','gmv_30d']].sum()
print(tot); print('paid share of signups %.1f%%'%(100*tot.signups['Paid Ads']/tot.signups.sum()))
