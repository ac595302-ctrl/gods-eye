import RangeMarker from '../../../../components/visual/RangeMarker';
import UnitGrid from '../../../../components/visual/UnitGrid';
import './stockAnalysis.css';
import React, { memo, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { cn } from '../lib/utils';
import {
  compactAnalysisNumber,
  consensusLabel,ratingsApply,
  formatAnalysisPct,
  normalizeRatioPercent,
  type MarketAnalysisSnapshot,
} from '../lib/marketAnalysis';

// Cool for favourable, warm for unfavourable. A rating's colour has to mean what it says.
function ratingTone(key: string) {
  const name = key.toLowerCase();
  if (name.includes('strong') && name.includes('buy')) return 1;
  if (name.includes('buy')) return .55;
  if (name.includes('hold')) return 0;
  if (name.includes('strong') || name === 'sell') return -1;
  return -.55;
}

function money(value?: number) {
  if (!Number.isFinite(value)) return '--';
  const numeric = value as number;
  return `$${numeric.toFixed(numeric >= 100 ? 0 : 2)}`;
}

function signedPct(value?: number) {
  return formatAnalysisPct(value, { signed: true });
}

export const MarketAnalysisPanel = memo(function MarketAnalysisPanel({
  snapshot,
  symbol,
  instrumentType,
}: {
  snapshot?: MarketAnalysisSnapshot | null;
  symbol: string;
  instrumentType?: string;
}) {
  const ownershipPct = normalizeRatioPercent(
    snapshot?.institutionalHoldings.institutionsPercentHeld
    ?? snapshot?.institutionalHoldings.institutionsFloatPercentHeld
  );
  const maxActivityShares = useMemo(() => Math.max(
    1,
    ...(snapshot?.institutionalHoldings.rows.map((row) => row.shares || 0) || [0])
  ), [snapshot?.institutionalHoldings.rows]);

  if (!snapshot) {
    return (
      <Card className="liquid-glass overflow-hidden rounded-3xl">
        <CardHeader className="border-b border-(--ge-hair) pb-3">
          <CardTitle className="text-sm text-(--ge-ink)">What analysts and big holders think</CardTitle>
        </CardHeader>
        <CardContent className="p-4 text-sm text-(--ge-ink-3)">
          Reading ratings, price targets and holders for {symbol}…
        </CardContent>
      </Card>
    );
  }

  const ratings = snapshot.analystRatings;
  const targets = snapshot.priceTargets;
  const ownership = snapshot.institutionalHoldings;
  const consensus = consensusLabel(snapshot, instrumentType);
  const rated = ratingsApply(instrumentType) || Boolean(ratings.consensusKey || ratings.totalAnalysts);
  // Nothing reported means no section, rather than a chart of dashes.
  const hasOwnership = Boolean(ownership.institutionsCount || ownership.institutionalHoldingsShares || ownership.topHolders.length || ownership.rows.length);
  const consensusTone = consensus.toLowerCase().includes('buy')
    ? 'text-[#6fd6a0]'
    : consensus.toLowerCase().includes('sell')
      ? 'text-[#f08a9b]'
      : 'text-cyan-100';

  return (
    <Card className="liquid-glass stock-analysis overflow-hidden rounded-3xl">
      <CardHeader className="stock-analysis-head">
        <CardTitle>{rated ? 'What analysts and big holders think' : 'Who holds it'}</CardTitle>
        <small title={`${snapshot.diagnostics.modelVersion} · ${snapshot.diagnostics.modulesLoaded.length} of 8 sources · ${snapshot.sourceQuality}`}>Yahoo Finance</small>
      </CardHeader>

      <CardContent className="space-y-4 p-4">
        {!rated && <p className="text-xs leading-relaxed text-(--ge-ink-3)">Analysts rate companies, so {symbol} has no ratings or price targets. Ownership below still applies.</p>}
        {rated && <section className="stock-analysis-opinion">
          <div>
            <p className="stock-analysis-kicker">Analysts say</p>
            <p className={cn('stock-analysis-verdict', consensusTone)}>{consensus}</p>
            <p className="stock-analysis-line">{ratings.totalAnalysts?`${ratings.totalAnalysts} analysts rated it${ratings.recommendationMean?`, averaging ${ratings.recommendationMean.toFixed(2)} where 1 is a strong buy and 5 a sell`:''}.`:'No analyst count was reported.'}</p>
          </div>
          <UnitGrid unit="analysts" groups={ratings.buckets.map(bucket=>({key:bucket.key,label:bucket.label,count:bucket.count,tone:ratingTone(bucket.key)}))}/>
        </section>}
        {rated && targets.low && targets.high ? <section className="stock-analysis-targets">
          <p className="stock-analysis-line">{targets.mean&&targets.meanUpsidePct!=null?<>Their average price target is <strong>{money(targets.mean)}</strong>, {Math.abs(targets.meanUpsidePct).toFixed(1)}% {targets.meanUpsidePct>=0?'above':'below'} today.</>:'Their price targets:'}</p>
          <RangeMarker low={targets.low} high={targets.high} format={money} marks={[...(targets.currentPrice?[{label:'Today',value:targets.currentPrice,strong:true}]:[])]} ariaLabel={`Analyst price targets from ${money(targets.low)} to ${money(targets.high)}`}/>
        </section>:null}

        {hasOwnership && <section className="stock-analysis-holders">
          <div className="stock-analysis-owned">
            <p className="stock-analysis-kicker">Big holders</p>
            <p className="stock-analysis-line">{ownershipPct?<>Institutions hold <strong>{formatAnalysisPct(ownershipPct)}</strong> of the shares</>:'Institutional ownership wasn\'t reported'}{ownership.institutionsCount?<>, across {compactAnalysisNumber(ownership.institutionsCount)} institutions</>:null}.{normalizeRatioPercent(ownership.shortPercentOfFloat)?<> Short sellers hold {formatAnalysisPct(normalizeRatioPercent(ownership.shortPercentOfFloat))} of the shares that trade.</>:null}</p>
            {ownershipPct?<UnitGrid unit="in every 100 shares" columns={20} groups={[{key:'institutions',label:'Institutions',count:Math.round(ownershipPct),tone:.55},{key:'others',label:'Everyone else',count:100-Math.round(ownershipPct),tone:0}]}/>:null}
            {ownership.rows.length>0&&<ul className="stock-analysis-activity">{ownership.rows.map(row=><li key={row.key}><span>{row.label}</span><span className="stock-analysis-activity-bar"><i data-kind={row.key} style={{width:row.shares?`${Math.max(2,Math.min(100,row.shares/maxActivityShares*100))}%`:0}}/></span><strong>{row.institutions??'—'}</strong><small>{row.shares?`${compactAnalysisNumber(row.shares)} shares`:''}</small></li>)}</ul>}
          </div>
          <div>
            <p className="stock-analysis-kicker">Largest holders{ownership.latestReportDate?`, reported ${new Date(ownership.latestReportDate).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})}`:''}</p>
            {ownership.topHolders.length>0?<table className="stock-analysis-table"><thead><tr><th scope="col">Holder</th><th scope="col">Holds</th><th scope="col">Change</th></tr></thead><tbody>{ownership.topHolders.slice(0,8).map(holder=>{const change=normalizeRatioPercent(holder.pctChange);return <tr key={`${holder.holderType}-${holder.organization}`}><th scope="row" title={holder.organization}>{holder.organization}</th><td>{formatAnalysisPct(normalizeRatioPercent(holder.pctHeld))}</td><td data-tone={change==null?undefined:change>=0?'up':'down'}>{formatAnalysisPct(change,{signed:true})}</td></tr>;})}</tbody></table>:<p className="stock-analysis-line">No holders were reported.</p>}
          </div>
        </section>}

        {(snapshot.fundamentals.length>0||snapshot.analystActions.length>0)&&<section className="stock-analysis-holders">
          {snapshot.fundamentals.length>0&&<div>
            <p className="stock-analysis-kicker">The business in numbers</p>
            <dl className="stock-analysis-facts">{snapshot.fundamentals.slice(0,9).map(item=><div key={item.key}><dt>{item.label}</dt><dd>{item.display}</dd></div>)}</dl>
          </div>}
          {(snapshot.earningsSurprises?.length||0)>0&&<div>
            <p className="stock-analysis-kicker">Reported EPS against consensus</p>
            <table className="stock-analysis-table stock-analysis-surprises"><thead><tr><th scope="col">Quarter ended</th><th scope="col">Reported</th><th scope="col">Consensus</th><th scope="col">Surprise</th></tr></thead>
              <tbody>{snapshot.earningsSurprises!.slice(-4).reverse().map(row=><tr key={row.quarterEnd}><td>{new Date(`${row.quarterEnd}T12:00:00Z`).toLocaleDateString(undefined,{month:'short',year:'numeric'})}</td><td>{row.epsActual.toFixed(2)}</td><td>{row.epsEstimate.toFixed(2)}</td>
                <td data-tone={row.surprisePct===null?undefined:row.surprisePct>=0?'up':'down'}>{row.surprisePct===null?'—':`${row.surprisePct>=0?'+':''}${row.surprisePct.toFixed(1)}%`}</td></tr>)}</tbody></table>
            <p className="stock-analysis-note">Provider earnings history; surprise calculated as (reported − consensus) ÷ |consensus|. Consensus is the provider's figure, not ours.</p>
          </div>}
          {snapshot.analystActions.length>0&&<div>
            <p className="stock-analysis-kicker">Recent analyst changes</p>
            <ul className="stock-analysis-actions">{snapshot.analystActions.slice(0,6).map((action,index)=><li key={`${action.firm}-${action.date}-${index}`}><strong>{action.firm||'Unknown firm'}</strong><span>{action.fromGrade&&action.fromGrade!==action.toGrade?`${action.fromGrade} to ${action.toGrade||'unknown'}`:action.toGrade||action.action||'No grade given'}</span><small>{action.date?new Date(action.date).toLocaleDateString(undefined,{month:'short',day:'numeric'}):''}</small></li>)}</ul>
          </div>}
        </section>}
      </CardContent>
    </Card>
  );
});
