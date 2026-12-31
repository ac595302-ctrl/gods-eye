/** Drawings as a model may write them for a report, with made-up values for a player who does not exist. They use what the
 * drawing rules allow since 25 December 2026: the real width of the column, hatches, colour scales and values on request. */
export const SEASON_DRAWING = `
const rows=[{s:'2022/23',g:.12,a:.29,m:410},{s:'2023/24',g:.17,a:.24,m:2380},{s:'2024/25',g:.24,a:.46,m:3420},{s:'2025/26',g:.46,a:.34,m:2950},{s:'2026/27',g:.41,a:.38,m:1180,open:true}];
const W=data.width,narrow=W<520,H=narrow?330:380,left=narrow?6:38,right=narrow?6:96,top=46,base=H-86,most=.9;
const band=(W-left-right)/rows.length,bar=Math.min(74,band*.62),y=v=>base-(v/most)*(base-top);
const seasons=rows.filter(r=>!r.open),mean=seasons.reduce((t,r)=>t+r.g+r.a,0)/seasons.length;
let out='';
for(const v of [.3,.6,.9])out+='<line x1="'+left+'" x2="'+(W-right)+'" y1="'+y(v)+'" y2="'+y(v)+'" stroke="var(--line)"/>'+(narrow?'':'<text x="0" y="'+(y(v)+4)+'" fill="var(--ink-3)" font-size="12">'+v.toFixed(1)+'</text>');
rows.forEach((r,i)=>{
  const x=left+band*i+(band-bar)/2,total=r.g+r.a,yt=y(total),ya=y(r.a),cx=x+bar/2;
  out+='<g data-tip="'+r.s+': '+r.g.toFixed(2)+' goals and '+r.a.toFixed(2)+' assists per 90 minutes, '+r.m.toLocaleString('en-US')+' minutes">'
    +'<path d="M'+x+' '+base+'V'+(ya+1)+'h'+bar+'V'+base+'z" fill="var(--second)"/>'
    +'<path d="M'+x+' '+(ya-1)+'V'+(yt+4)+'q0 -4 4 -4h'+(bar-8)+'q4 0 4 4V'+(ya-1)+'z" fill="var(--accent)"/>'
    +(r.open?'<path d="M'+x+' '+base+'V'+(yt+4)+'q0 -4 4 -4h'+(bar-8)+'q4 0 4 4V'+base+'z" fill="url(#ge-hatch)"/>':'')
    +'<text x="'+cx+'" y="'+(yt-10)+'" text-anchor="middle" font-size="'+(narrow?14:17)+'" font-weight="600" fill="var(--ink)">'+total.toFixed(2)+'</text>'
    +'<text x="'+cx+'" y="'+(base+20)+'" text-anchor="middle" font-size="'+(narrow?11.5:13)+'" fill="var(--ink)">'+(narrow?r.s.slice(2):r.s)+'</text>';
  const share=r.m/3420*bar;
  out+='<rect x="'+x+'" y="'+(base+34)+'" width="'+bar+'" height="5" rx="2.5" fill="var(--fill)"/><rect x="'+x+'" y="'+(base+34)+'" width="'+share+'" height="5" rx="2.5" fill="var(--ink-3)"/>'
    +'<text x="'+cx+'" y="'+(base+56)+'" text-anchor="middle" font-size="'+(narrow?11:12)+'" fill="var(--ink-2)">'+r.m.toLocaleString('en-US')+(narrow?'':' min')+'</text></g>';
});
out+='<line x1="'+left+'" x2="'+(W-right)+'" y1="'+base+'" y2="'+base+'" stroke="var(--ink-3)"/>';
out+='<line x1="'+left+'" x2="'+(W-right)+'" y1="'+y(mean)+'" y2="'+y(mean)+'" stroke="var(--ink-2)" stroke-dasharray="3 4" opacity=".8"/>';
const last=rows[rows.length-1];
if(narrow)out+='<text x="'+left+'" y="16" font-size="12" fill="var(--ink-2)"><tspan fill="var(--accent)">Goals</tspan> on <tspan fill="var(--second)">assists</tspan>; line: mean '+mean.toFixed(2)+'</text>';
else out+='<text x="'+(W-right+2)+'" y="'+(y(last.a+last.g/2)+4)+'" font-size="13" fill="var(--accent)">Goals</text><text x="'+(W-right+2)+'" y="'+(y(last.a/2)+4)+'" font-size="13" fill="var(--second)">Assists</text><text x="'+(left+8)+'" y="'+(y(mean)-8)+'" font-size="12.5" fill="var(--ink-2)">Mean of the four full seasons: '+mean.toFixed(2)+'</text>';
return {html:'<figure><h3>Goals and assists per 90 minutes, and minutes played</h3><svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Output per 90 minutes rose from 0.41 to 0.80 in three seasons">'+out+'</svg><p class="ge-caption">2026/27 is not finished, so its column is hatched.</p></figure>',state:{}};`;

export const PITCH_DRAWING = `
const seasons=[{s:'2023/24',note:'Stays wide on the right',v:[0,0,1,1,2,1, 0,1,1,2,2,1, 1,1,2,3,3,2, 1,2,3,4,5,4]},{s:'2024/25',note:'Comes inside after the turn',v:[0,0,1,1,1,1, 0,1,2,2,3,2, 1,1,3,4,5,3, 1,2,3,4,4,3]},{s:'2025/26',note:'Starts between the lines',v:[0,1,1,2,2,1, 1,1,3,4,4,3, 1,2,3,5,5,4, 0,1,2,3,3,2]}];
const W=data.width,cols=W<520?1:3,gap=20,w=(W-gap*(cols-1))/cols,h=w*.64;
const pitch=q=>{let cells='';q.v.forEach((v,i)=>{const cw=w/6,ch=h/4,x=(i%6)*cw,y=Math.floor(i/6)*ch;if(v)cells+='<rect x="'+(x+1)+'" y="'+(y+1)+'" width="'+(cw-2)+'" height="'+(ch-2)+'" rx="4" fill="var(--scale-'+v+')" data-tip="'+q.s+': '+(v*4)+'% of the touches here"/>';});
 const l='stroke="var(--ink-2)" stroke-opacity=".55" fill="none" stroke-width="1.2"';
 return '<div><h3>'+q.s+'</h3><svg viewBox="-1 -1 '+(w+2)+' '+(h+2)+'" role="img" aria-label="'+q.note+'">'+cells+'<rect width="'+w+'" height="'+h+'" rx="6" '+l+'/><path d="M'+(w/2)+' 0V'+h+'" '+l+'/><circle cx="'+(w/2)+'" cy="'+(h/2)+'" r="'+(h*.14)+'" '+l+'/><path d="M0 '+(h*.22)+'H'+(w*.15)+'V'+(h*.78)+'H0M'+w+' '+(h*.22)+'H'+(w*.85)+'V'+(h*.78)+'H'+w+'" '+l+'/></svg><p>'+q.note+'</p></div>';};
const key=[1,2,3,4,5].map(n=>'<i style="background:var(--scale-'+n+')"></i>').join('');
return {html:'<style>.pitches{display:grid;grid-template-columns:repeat('+cols+',minmax(0,1fr));gap:22px '+gap+'px}.pitches p{margin:6px 0 0;color:var(--ink-2);font-size:13px}.pitches h3{margin:0 0 8px}.key{display:flex;align-items:center;gap:3px;margin-top:16px;font-size:12px;color:var(--ink-3)}.key i{width:22px;height:8px;border-radius:2px}.key span:first-child{margin-right:6px}.key span:last-child{margin-left:6px}</style><div class="pitches">'+seasons.map(pitch).join('')+'</div><p class="key"><span>4% of touches</span>'+key+'<span>20%; the team attacks to the right</span></p>',state:{}};`;

export const CHANGE_DRAWING = `
const rows=[['Dribbles completed',58,91],['Chances made',49,88],['Shots',44,83],['Passes into the box',62,90],['Duels won',51,57]];
const W=data.width,narrow=W<520,left=narrow?8:178,right=42,top=narrow?34:44,step=narrow?56:46,H=top+rows.length*step+6,x=v=>left+(v/100)*(W-left-right);
let out='';for(const v of [0,50,100])out+='<line x1="'+x(v)+'" x2="'+x(v)+'" y1="'+(top-10)+'" y2="'+(H-14)+'" stroke="var(--line)"/><text x="'+x(v)+'" y="14" text-anchor="'+(v?v===100?'end':'middle':'start')+'" font-size="11.5" fill="var(--ink-3)">'+(v===50?'50: the middle of the league':v===0?'0':'100')+'</text>';
rows.forEach(([name,a,b],i)=>{const cy=top+i*step+(narrow?34:16);
 out+='<text x="'+(narrow?left:0)+'" y="'+(narrow?cy-16:cy+4.5)+'" font-size="13.5" fill="var(--ink)">'+name+'</text><g data-tip="'+name+': from '+a+' to '+b+'"><line x1="'+x(a)+'" x2="'+(x(b)-7)+'" y1="'+cy+'" y2="'+cy+'" stroke="var(--accent)" stroke-width="2.5" stroke-opacity=".45"/><circle cx="'+x(a)+'" cy="'+cy+'" r="5" fill="var(--ink-3)"/><circle cx="'+x(b)+'" cy="'+cy+'" r="7" fill="var(--accent)"/><text x="'+(x(b)+13)+'" y="'+(cy+4.5)+'" font-size="13.5" font-weight="600" fill="var(--ink)">'+b+'</text><text x="'+(x(a)-10)+'" y="'+(cy+4.5)+'" text-anchor="end" font-size="12" fill="var(--ink-3)">'+a+'</text></g>';});
return {html:'<figure><h3>Rank among wingers of the league, 2023/24 to 2025/26</h3><svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Four of five ranks rose by more than 25 places">'+out+'</svg><p class="ge-caption">100 is the best winger of the league in that measure.</p></figure>',state:{}};`;

/** A report as it was made before: number visuals in the fixed form, and a chapter with many figures and no picture. */
export const PLAYER_REPORT = {
  version: 1, id: '6d1c0a7e-41b8-4f0e-9a55-3c2f7b9e1d24', title: 'A young winger: progress and role (test data)', question: 'How did this player change in four seasons?',
  answer: ['# A young winger: progress and role (test data)', '', 'The player moved from the touchline to the middle, and the output per 90 minutes almost doubled. All names and values here are made up for a test. [C1]', '',
    '## Progress by season', '', 'Output per 90 minutes rose from 0.41 in 2023/24 to 0.80 in 2025/26, while the minutes grew to a full season. [C1]', '',
    '```godseye-ui', JSON.stringify({ version: 1, kind: 'compare', title: 'League output per 90 minutes', unit: 'Goals + assists per 90 minutes', items: [{ id: 'a', label: '2023/24', value: 0.41, detail: '0.17 goals and 0.24 assists', citationIds: ['C1'] }, { id: 'b', label: '2024/25', value: 0.70, detail: '0.24 goals and 0.46 assists', citationIds: ['C1'] }, { id: 'c', label: '2025/26', value: 0.80, detail: '0.46 goals and 0.34 assists', citationIds: ['C1'] }, { id: 'd', label: '2026/27 · ongoing', value: 0.79, detail: '0.41 goals and 0.38 assists', citationIds: ['C1'] }] }), '```', '',
    '## From the touchline to the middle', '', 'In the first season most touches were wide on the right. Two seasons later the largest share, 20%, was between the lines. [C1]', '',
    '## Rank in the league', '', 'Dribbles rose from 58 to 91, chances from 49 to 88, shots from 44 to 83 and passes into the box from 62 to 90; duels only from 51 to 57. [C1]', ''].join('\n'),
  citations: [{ id: 'C1', provider: 'news', remoteId: 'test-player', title: 'Season file of a player who does not exist (test data)', author: 'Test desk', date: '2026-11-30', url: 'https://example.com/test-player' }],
  createdAt: Date.UTC(2026, 11, 25, 9), updatedAt: Date.UTC(2026, 11, 25, 9),
};
