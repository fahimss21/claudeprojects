import pandas as pd, numpy as np
pd.set_option('display.width',250); pd.set_option('display.max_columns',40)
df=pd.read_csv('outputs/cohorts_clean.csv'); raw=pd.read_csv('data/cohorts_raw.csv')
FV=30.0
take=((df.contribution_profit_30d+df.perf_ad_spend+df.activation_spend)/df.gmv_30d).groupby(df.market_id).mean()
paid=df[df.acquisition_channel=='Paid Ads'].copy()
mw=raw[raw.acquisition_channel=='Paid Ads'].groupby(['market_id','cohort_week']).agg(ads=('perf_ad_spend','sum'),su=('signups','sum'))
paid=paid.join(mw.ads,on=['market_id','cohort_week'])
paid['act']=paid.activated_users_14d/paid.signups; paid['rep']=paid.repeat_users_30d/paid.activated_users_14d
paid['gpa']=paid.gmv_30d/paid.activated_users_14d
print('does repeat rate or GMV/act move with ad spend? (corr)')
print(paid.groupby(['market_id','discount_depth_pct']).apply(lambda g: pd.Series({'rep':g.ads.corr(g.rep),'gpa':g.ads.corr(g.gpa)})).round(2).unstack())
# linear act model R2
for (m,t),g in paid.groupby(['market_id','discount_depth_pct']):
    b,a=np.polyfit(g.ads,g.act,1); r2=np.corrcoef(g.ads,g.act)[0,1]**2
# loglog residual sd
for m,g in mw.reset_index().groupby('market_id'):
    b,a=np.polyfit(np.log(g.ads),np.log(g.su),1); res=np.log(g.su)-(a+b*np.log(g.ads)); 
    print(m,'beta %.2f resid sd %.3f R2 %.2f'%(b,res.std(),np.corrcoef(np.log(g.ads),np.log(g.su))[0,1]**2))

# ---- baseline per week ----
W=df.cohort_week.nunique()
def val(g,fv): return (g.contribution_profit_30d.sum()+fv*g.repeat_users_30d.sum())
base30=raw.contribution_profit_30d.sum()/26; baseL=(raw.contribution_profit_30d.sum()+FV*raw.repeat_users_30d.sum())/26
print('\nBaseline weekly CP30 %.0f, with LTV %.0f; weekly ads %.0f, discounts %.0f'%(base30,baseL,raw.perf_ad_spend.sum()/26,raw.activation_spend.sum()/26))
# Scenario A: organic all at 15% (per-signup economics of the 15% tier applied to all organic signups)
t=pd.read_csv('outputs/tier_economics.csv')
org=t[t.acquisition_channel=='Organic']; o_su=raw[raw.acquisition_channel=='Organic'].groupby('market_id').signups.sum()/26
gainA30=gainAL=0
for m in o_su.index:
    g=org[org.market_id==m].set_index('discount_depth_pct')
    cur30=raw[(raw.market_id==m)&(raw.acquisition_channel=='Organic')].contribution_profit_30d.sum()/26
    curL=val(raw[(raw.market_id==m)&(raw.acquisition_channel=='Organic')],FV)/26
    new30=o_su[m]*g.cp30_per_su[0.15]; newL=o_su[m]*g.net_ltv_per_su[0.15]
    gainA30+=new30-cur30; gainAL+=newL-curL
    print(m,'organic: CP30 %.0f -> %.0f | disc saving %.0f/wk | activations change %.0f/wk'%(cur30,new30,
       raw[(raw.market_id==m)&(raw.acquisition_channel=='Organic')].activation_spend.sum()/26 - o_su[m]*g.act_rate[0.15]*g.disc_per_act[0.15],
       o_su[m]*g.act_rate[0.15]-raw[(raw.market_id==m)&(raw.acquisition_channel=='Organic')].activated_users_14d.sum()/26))
print('Scenario A gain/wk: CP30 %.0f, LTV %.0f'%(gainA30,gainAL))
# Scenario B: paid at best LTV tier (same spend)
pdt=t[t.acquisition_channel=='Paid Ads']; gainB30=gainBL=0
for m in o_su.index:
    g=pdt[pdt.market_id==m].set_index('discount_depth_pct'); best=g.net_ltv_per_su.idxmax()
    s=raw[(raw.market_id==m)&(raw.acquisition_channel=='Paid Ads')]; su=s.signups.sum()/26
    d30=su*g.cp30_per_su[best]-s.contribution_profit_30d.sum()/26; dL=su*g.net_ltv_per_su[best]-val(s,FV)/26
    gainB30+=d30; gainBL+=dL; print(m,'paid best tier',best,'gain CP30 %.0f LTV %.0f'%(d30,dL))
print('Scenario B gain/wk: CP30 %.0f, LTV %.0f'%(gainB30,gainBL))
# Scenario C: paid spend cut, model: su=c*S^b ; act_t(S) linear; value per act constant per tier
print('\nSpend response (paid, LTV value, best tier re-optimised at each spend level)')
for m in o_su.index:
    g=mw.loc[m].reset_index(); b,a=np.polyfit(np.log(g.ads),np.log(g.su),1)
    pm=paid[paid.market_id==m]; tiers={}
    for tt,gt in pm.groupby('discount_depth_pct'):
        sl,ic=np.polyfit(gt.ads,gt.act,1)
        A=gt.activated_users_14d.sum()
        vpa=(take[m]*gt.gmv_30d.sum()-gt.activation_spend.sum()+FV*gt.repeat_users_30d.sum())/A
        vpa30=(take[m]*gt.gmv_30d.sum()-gt.activation_spend.sum())/A
        tiers[tt]=(sl,ic,vpa,vpa30)
    def profit(S,fvmode=0):
        su=np.exp(a)*S**b
        best=max(tiers,key=lambda tt:(tiers[tt][1]+tiers[tt][0]*S)*tiers[tt][2+fvmode])
        sl,ic,vpa,vpa30=tiers[best]; v=[vpa,vpa30][fvmode]
        return su*(ic+sl*S)*v-S, best, su
    cur=g.ads.mean(); lo,hi=g.ads.min(),g.ads.max()
    grid=np.linspace(lo,hi,200); pr=[profit(S)[0] for S in grid]; Sopt=grid[int(np.argmax(pr))]
    pc,bc,suc=profit(cur); po,bo,suo=profit(Sopt)
    print(f'{m}: beta {b:.2f}; avg spend {cur:,.0f} (range {lo:,.0f}-{hi:,.0f}); best tier at avg {bc}; profit at avg {pc:,.0f}; '
          f'optimum in range {Sopt:,.0f} tier {bo} profit {po:,.0f}; gain {po-pc:,.0f}/wk; paid signups {suc:.0f}->{suo:.0f}; tier at max spend {profit(hi)[1]}, at min {profit(lo)[1]}')
    # break-even future value per repeater at average spend (avg) and margin
