import pandas as pd, numpy as np
raw=pd.read_csv('data/cohorts_raw.csv'); FV=30
raw['net']=raw.contribution_profit_30d+FV*raw.repeat_users_30d
mw=raw.groupby(['market_id','cohort_week']).agg(net=('net','sum'),cp=('contribution_profit_30d','sum'),ads=('perf_ad_spend','sum')).reset_index()
paid=raw[raw.acquisition_channel=='Paid Ads'].groupby(['market_id','cohort_week']).agg(pnet=('net','sum'),psu=('signups','sum'),pads=('perf_ad_spend','sum'),pact=('activated_users_14d','sum')).reset_index()
mw=mw.merge(paid)
for m,g in mw.groupby('market_id'):
    # residual sd of paid net value (pre-ads) after controlling for spend (linear)
    pre=g.pnet+g.pads
    b=np.polyfit(np.log(g.pads),np.log(pre.clip(lower=1)),1); res=np.log(pre)-np.polyval(b,np.log(g.pads))
    print(m,'weekly paid value pre-ads mean %.0f, resid CV %.3f; total net sd %.0f mean %.0f; paid act/wk %.0f'%(pre.mean(),res.std(),g.net.std(),g.net.mean(),g.pact.mean()))
# Geo test MDE: K clusters per market, half treated, 4 test weeks, DiD with 8 pre weeks.
# cluster-week value noise CV assumed = market CV * sqrt(K) (independent noise) -> conservative
for K in [10,20]:
    cv_m=0.10; cv_c=cv_m*np.sqrt(K); n_arm=4*K/2; weeks=4
    # var of DiD estimate of log value: 2 arms * cv^2/(n*weeks) * (1+1/2) pre-period of 8 weeks
    se=np.sqrt(2*cv_c**2/(n_arm*weeks)*(1+weeks/8))
    print(f'K={K} clusters/market: total {4*K}, MDE on paid pre-ad value (80% power, 5% 2-sided) = {2.8*se*100:.1f}%')
# expected effect of -35% spend: value falls by 1-0.65^beta (beta~0.6) adjusted for act-rate gain
print('expected paid volume drop at -35%% spend: %.1f%%'%(100*(1-0.65**0.6)))
# user-level discount arm: paid act rate 15% vs 30%, and CP/su diff ~1 EUR, sd per user assumed 25
z=2.8; print('n per arm to detect 1 EUR CP/signup diff (sd 25): %.0f'%(2*(z*25/1)**2))
print('paid signups per week all markets ~%.0f'%(raw[raw.acquisition_channel=="Paid Ads"].signups.sum()/26))
