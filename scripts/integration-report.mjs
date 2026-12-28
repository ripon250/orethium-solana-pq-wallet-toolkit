import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {script,digest,notices,wires} from '../providers/report-bundle.mjs';

// Run from the toolkit root. Use public transfer and summary fields only. No RPC or wallet access.
const profiles = [
    ['curbline', 'Curbline', 'signTyped'],
    ['pq402', 'PQ402', 'signMlDsa44'],
    ['web3', 'Solana Web3.js', 'partialSign'],
    ['blueshift', 'Blueshift', 'Rust · try_sign'],
    ['dual', 'PQ402', 'attachSignature'],
    ['reference', '0xNyk', 'ReferencePqWallet'],
];
const limit = 8192;
const fmt = (n) => n.toLocaleString('en-US');
const escape = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const missing = 'Unavailable';
const money = (value) => {
    const digits = BigInt(value).toString().padStart(10, '0');
    return (digits.slice(0, -9) + '.' + digits.slice(-9)).replace(/\.?0+$/, '');
};
const utc = (d) => d.toISOString().replace('T', ' ').replace('Z', ' UTC');
const reports = [];

for (const [key, name, api] of profiles) {
    const path = join('evidence', 'integrations', key, 'summary.json');
    if (!existsSync(path)) continue;
    const r = JSON.parse(readFileSync(path, 'utf8'));
    const requireField = (valid, field) => {
        if (!valid) throw Error('Unexpected ' + field + ' in ' + path);
    };
    for (const k of ['id', 'wireSha256']) {
        requireField(typeof r[k] === 'string' && /^[a-f0-9]{64}$/i.test(r[k]), k);
    }
    for (const k of ['fee', 'slot', 'estimatedBytes', 'wireBytes', 'unitsConsumed']) {
        requireField(Number.isSafeInteger(r[k]) && r[k] >= 0, k);
    }
    for (const k of ['genesis', 'sender', 'sponsor', 'recipient']) {
        requireField(typeof r[k] === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(r[k]), k);
    }
    requireField(r.version === 2 && r.endpoint === 'https://edgenet.solana.com', 'network or version');
    requireField(/^\d{1,20}$/.test(String(r.lamports)), 'lamports');
    requireField(typeof r.agave === 'string' && /^[a-f0-9]{7,64}$/i.test(r.agave), 'Agave revision');
    requireField(typeof r.observedAt === 'string' && Number.isFinite(Date.parse(r.observedAt)), 'timestamp');
    requireField(typeof r.simulation === 'boolean' && typeof r.finalized === 'boolean', 'outcome');
    requireField(Array.isArray(r.deltas) && r.deltas.length === 3 && r.deltas.every(Number.isSafeInteger), 'balance changes');
    const version = r.nodeVersion?.['solana-core'];
    const features = r.nodeVersion?.['feature-set'];
    reports.push({
        key, name, api,
        id: r.id, wireSha256: r.wireSha256, fee: r.fee, slot: r.slot, units: r.unitsConsumed,
        predicted: r.estimatedBytes, actual: r.wireBytes, amount: money(r.lamports),
        sponsor: r.sponsor, sender: r.sender, recipient: r.recipient, deltas: r.deltas,
        endpoint: r.endpoint, genesis: r.genesis, agave: r.agave,
        version: typeof version === 'string' && /^[0-9a-z+.-]{1,64}$/i.test(version) ? version : missing,
        features: Number.isSafeInteger(features) ? String(features) : missing,
        observed: new Date(r.observedAt), simulation: r.simulation, finalized: r.finalized,
    });
}

const count = reports.length;
const distinct = new Set(reports.map((r) => r.id)).size;
const latest = count ? utc(new Date(Math.max(...reports.map((r) => +r.observed)))) : missing;
const total = (check) => reports.filter(check).length;
const same = (r) => r.predicted === r.actual;
const ok = (r) => r.finalized && r.simulation && same(r) && r.actual <= limit;
const sum = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
const fact = (label, value) => `<dt>${label}</dt><dd>${escape(value)}</dd>`;

function entry(r, i) {
    const dual = r.key === 'dual';
    const payer = dual ? 'Curbline' : 'solders';
    const scheme = dual ? 'ML-DSA-44' : 'Ed25519';
    const pct = 100 * r.actual / limit;
    const change = r.actual - r.predicted;
    const signed = (n) => (n > 0 ? '+' : '') + fmt(n);
    const delta = (i) => signed(r.deltas[i]) + ' lamports';
    const budget = limit - r.actual;
    const key = r.key;
    return `<article id="${key}">
    <div class="row">
      <div class="provider"><span class="num">${String(i + 1).padStart(2, '0')}</span>
        <div><h3>${r.name}</h3><span class="api">${r.api}</span></div>
      </div>
      <div class="payer"><span class="mobile">Fee payer</span><b>${payer}</b><span>${scheme}</span></div>
      <div class="scale">
        <div><b>${fmt(r.actual)} B</b><span>${pct.toFixed(1)}%</span></div>
        <div class="rail" aria-hidden="true"><i style="width:${Math.min(pct, 100).toFixed(3)}%"></i></div>
      </div>
      <div class="slot"><span class="mobile">Slot</span><b>${fmt(r.slot)}</b></div>
      <div class="status ${ok(r) ? 'pass' : 'warn'}"><i></i>${ok(r) ? 'Finalized' : 'Review'}</div>
    </div>
    <div class="receipt"><span>Transaction ID</span><code>${r.id}</code></div>
    <input class="toggle" type="checkbox" id="view-${key}" aria-controls="data-${key}">
    <label for="view-${key}"><span>Receipt details</span><span>${r.amount} test SOL</span><span>${fmt(r.fee)} lamports fee</span></label>
    <div class="facts" id="data-${key}">
      <dl class="numbers">
        ${fact('Simulation', r.simulation ? 'Passed' : 'Failed')}
        ${fact('Finality', r.finalized ? 'Finalized' : 'Unconfirmed')}
        ${fact('Predicted size', fmt(r.predicted) + ' B')}
        ${fact('Actual − predicted', signed(change) + ' B')}
        ${fact(budget < 0 ? 'Over limit' : 'Space left', fmt(Math.abs(budget)) + ' B')}
        ${fact('Compute units', fmt(r.units))}
        ${fact('Fee payer change', delta(0))}
        ${fact('Sender change', delta(1))}
        ${fact('Recipient change', delta(2))}
      </dl>
      <dl class="ids">
        ${fact('Observed', utc(r.observed))}
        ${fact('Fee payer', r.sponsor)}
        ${fact('Sender', r.sender)}
        ${fact('Recipient', r.recipient)}
        ${fact('Wire SHA-256', r.wireSha256)}
        ${fact('Network RPC', r.endpoint)}
        ${fact('Genesis hash', r.genesis)}
        ${fact('Agave revision', r.agave)}
        ${fact('Solana core', r.version)}
        ${fact('Feature set', r.features)}
        ${fact('Source', 'evidence/integrations/' + key + '/summary.json')}
      </dl>
    </div>
  </article>`;
}

const embedded = file => readFileSync('web/'+file).toString('base64');
const fonts = [400,500,600,700].map(weight=>'@font-face{font-family:Plex;font-style:normal;font-weight:'+weight+';font-display:swap;src:url(data:font/woff2;base64,'+embedded('plex-'+weight+'.woff2')+') format("woff2")}').join('\n');
const css = `${fonts}
:root{color-scheme:dark;--bg:#080f1d;--panel:#0f1a2d;--line:#26354d;--gold:#ffd18a;--green:#65dfc0;--muted:#aabbd5;--mono:Plex,"Courier New",monospace}
*{box-sizing:border-box}
body{margin:0;background:radial-gradient(ellipse at 80% 1%,#17284580,transparent 46%),var(--bg);font:400 14px/1.55 var(--mono);color:#f2f6ff;text-transform:uppercase;letter-spacing:.025em;-webkit-font-smoothing:antialiased}
button{text-transform:uppercase;letter-spacing:.03em}
code,.ids dd,pre,.api{text-transform:none;letter-spacing:normal}
.brand img{width:38px;height:38px;object-fit:contain}
.hat img{width:20px;height:17px}
main{width:min(1100px,93%);margin:auto;padding:28px 0 36px}
header,.brand,.hat,.title,.row,.provider,.status,.receipt,label,footer{display:flex;align-items:center}
header,.title,footer,.scale>div:first-child{justify-content:space-between}
header{gap:14px;margin-bottom:22px}
.brand{gap:10px;letter-spacing:.17em;font-size:16px;font-weight:700}
.brand svg{width:32px;height:34px;color:var(--gold)}
.hat,.intro,.small,.header,.num,.mobile,.receipt span,dt,label,.status,.api,.slot,.payer span,.scale,code,footer{font-family:var(--mono)}
.hat,.intro,.small,.header,.mobile,.receipt span,dt,.status,footer{font-size:11px;text-transform:uppercase;letter-spacing:.075em}
.hat{color:var(--muted);gap:9px}
.hat i,.status i{width:6px;height:6px;border-radius:50%;background:currentColor}
.hero,.sheet,.recheck{background:var(--panel);border:1px solid var(--line);border-radius:17px;overflow:hidden}
.hero{position:relative;isolation:isolate;background:linear-gradient(112deg,#172743,#0d192d 72%)}
.hero svg{position:absolute;right:-10px;top:0;width:35%;height:100%;z-index:-1;color:var(--gold)}
.hero-top{padding:31px 32px 29px;max-width:72%}
.intro,.small{color:var(--gold);font-weight:600;letter-spacing:.11em}
h1,h2,h3,p,dl,dd{margin:0}
h1{font-size:clamp(30px,4.1vw,50px);font-weight:700;line-height:1.05;letter-spacing:-.05em;margin:12px 0 15px}
h1 span{color:var(--gold)}
p{color:var(--muted);max-width:76ch}
.totals{display:grid;grid-template-columns:repeat(4,1fr);border-top:1px solid var(--line);background:#0d182af5}
.totals>div{padding:17px 26px}
.totals>div+div{border-left:1px solid var(--line)}
dt,.api,.payer span,.scale span,.receipt span,.header,footer{color:var(--muted)}
.totals dd{font:600 26px/1.2 var(--mono);margin-top:6px;letter-spacing:-.055em}
.totals dd span{font-size:16px;color:var(--muted);font-weight:400}
.title{margin:27px 0 12px;gap:14px}
h2{font-size:21px;letter-spacing:-.03em}
.title p{font:12px var(--mono)}
.row{display:grid;grid-template-columns:1.23fr .84fr 1.03fr .71fr .67fr;gap:24px;padding:19px 24px 12px}
.row.header{background:#15233a;padding-block:12px;border-bottom:1px solid var(--line)}
article+article{border-top:1px solid var(--line)}
article{position:relative}
article:hover{background:#142138}
.provider{gap:13px;min-width:0}
.num{display:grid;place-items:center;border:1px solid #745f48;background:#292629;border-radius:9px;color:var(--gold);width:37px;height:37px;font-size:13px;flex:none}
h3{font-size:17px;font-weight:650;line-height:1.3;letter-spacing:-.015em}
.api,.payer span,.scale span{font-size:12px}
.payer b,.payer span{display:block}
.payer b{font-weight:600;font-size:14px}
.scale>div:first-child{display:flex;align-items:baseline;gap:4px}
.scale b,.slot b{font-size:14px;line-height:1.4;font-weight:500}
.rail{background:#2b3950;height:5px;margin-top:7px;border-radius:8px;overflow:hidden}
.rail i{display:block;height:100%;background:linear-gradient(to right,#ac8150,var(--gold));border-radius:8px}
.status{justify-self:start;gap:7px;border-radius:7px;padding:6px 10px;font-weight:600;letter-spacing:.045em}
.pass{color:var(--green);background:#0e302f}
.warn{color:#ffc19a;background:#46291e}
.receipt{padding:0 24px 0 74px;gap:13px}
.receipt span{font-size:10px;white-space:nowrap}
code,dd,h3,.api{overflow-wrap:anywhere}
code{font-size:12px;line-height:1.6;color:#d5e0f5;user-select:all}
.toggle{width:1px;height:1px;position:absolute;clip-path:inset(50%);white-space:nowrap;overflow:hidden}
label{position:relative;padding:9px 24px 15px 74px;gap:20px;font-size:12px;color:var(--muted);cursor:pointer}
label span:first-child{color:var(--gold)}
label span:first-child:after{content:' +';font-weight:600}
.toggle:checked+label span:first-child:after{content:' −'}
.toggle:focus-visible+label{outline:2px solid var(--gold);outline-offset:-5px}
label:hover span:first-child{text-decoration:underline}
.facts{display:none;border-top:1px dashed var(--line);padding:20px 24px;background:#0a1425}
.toggle:checked~.facts{display:grid;grid-template-columns:1fr 2fr;gap:24px}
.facts dl{display:grid;align-content:start;grid-template-columns:max-content minmax(0,1fr);gap:7px 12px}
.facts dt{letter-spacing:.02em;font-size:11px;line-height:1.6}
.facts dd{font:12px/1.48 var(--mono);user-select:all}
.numbers dd{text-align:right}
.ids{border-left:1px solid var(--line);padding-left:20px}
.recheck{margin-top:18px;display:grid;grid-template-columns:1fr 1.15fr;gap:28px;padding:23px 25px}
.recheck h2{margin:4px 0 7px}
.recheck p,.scope{font-size:13px}
.recheck dt{margin-bottom:5px}
.recheck dd+dt{margin-top:12px}
.recheck code{display:block;border:1px solid var(--line);padding:9px 13px;background:var(--bg);border-radius:7px;color:var(--gold);font-size:13px}
.scope{padding:19px 0;color:var(--muted);max-width:100%}
.scope b{color:#dae3f3;font-weight:600}
footer{gap:12px;padding-top:15px;border-top:1px solid var(--line);font-size:10px}
.empty,.notice{padding:20px 24px}
.notice{border-bottom:1px solid var(--line);font-size:13px;color:var(--gold)}
.mobile,.payer .mobile{display:none}
@media(max-width:940px){
 .row{gap:12px;padding-inline:18px}.receipt,label{padding-left:68px}.num{width:34px}
 .toggle:checked~.facts{grid-template-columns:1fr}.ids{border:0;border-top:1px solid var(--line);padding:14px 0 0}.numbers dd{text-align:left}
 .facts dl{grid-template-columns:134px minmax(0,1fr)}.totals>div{padding:16px 18px}.hero-top{padding:25px}
}
@media(max-width:740px){
 main{padding:18px 0 23px}.brand{font-size:14px}.hat{font-size:10px}header{margin-bottom:15px}
 .hero svg{width:42%;right:-12%;top:-12%;opacity:.35}.hero-top{max-width:100%;padding:22px}.hero p{font-size:13px;max-width:88%}
 .totals{grid-template-columns:1fr 1fr}.totals>div:nth-child(3){border-left:none}.totals>div:nth-child(n+3){border-top:1px solid var(--line)}.totals dd{font-size:21px}
 .title{display:block;margin:19px 0 11px}.title p{margin-top:5px}
 .row.header{display:none}.row{grid-template-columns:1fr 1fr;gap:13px 8px;padding:17px}
 .status{grid-column:2;grid-row:1;justify-self:end}.scale{grid-column:1/-1;grid-row:3}.slot{text-align:right}
 .mobile,.payer .mobile{display:block;font-size:10px;margin-bottom:4px;color:var(--muted)}.payer b,.payer span{display:inline}.payer b{margin-right:8px}
 .provider{gap:9px}.num{display:none}h3{font-size:16px}.receipt{padding:0 17px;display:block}.receipt code{display:block;margin-top:3px}
 label{gap:6px 13px;flex-wrap:wrap;padding:11px 17px 16px;font-size:11px}label span:first-child{flex-basis:100%;order:1;padding-top:5px;font-size:12px}
 .recheck{grid-template-columns:1fr;padding:18px;gap:17px}.recheck code{font-size:12px;padding:8px 9px}.facts{padding:16px}.facts .ids{grid-template-columns:1fr;gap:2px}.ids dd+dt{margin-top:8px}.toggle:checked~.facts{gap:15px}
 footer{align-items:flex-start;flex-direction:column;gap:5px}dt{font-size:10px}.hat i{display:none}
}
@media(max-width:390px){.hat{font-size:9px;letter-spacing:0}.totals>div{padding-inline:13px}.hero-top{padding-inline:16px}.row{grid-template-columns:1fr auto}.status{font-size:10px;padding:5px 7px}.facts dl{grid-template-columns:119px minmax(0,1fr)}.brand{letter-spacing:.07em}}
@page{size:auto;margin:12mm}
@media print{
 :root{color-scheme:light;--bg:white;--panel:white;--muted:#384960;--gold:#6b4815;--line:#bcc8d6;--green:#086257}
 *{box-shadow:none!important;background:none!important}
 body,main{color:#12233b;background:white;margin:0;padding:0;width:100%;font-size:10pt}
 .hero svg,.row.header,.toggle,.num,label span:first-child{display:none}
 .hero,.sheet,.recheck{border:0;overflow:visible}header{margin-bottom:6pt}.hero-top{padding:5pt 0 8pt;max-width:100%}h1{font-size:20pt;margin:4pt 0}
 .totals{grid-template-columns:repeat(4,1fr);border-block:1px solid var(--line)}.totals>div{padding:5pt 8pt}.totals dd{font-size:13pt}
 .title{margin:10pt 0 3pt;break-after:avoid}.title p,.intro,.hat,dt{font-size:8pt}h2{font-size:13pt}h3{font-size:11pt}
 article,.recheck,.scope,.hero{break-inside:avoid}article{border-block-start:1px solid var(--line)}
 .row{display:flex;justify-content:space-between;gap:7pt;padding:8pt 0 5pt}.slot::before{content:'Slot ';font-size:9pt}
 .scale b,.slot b,.payer b,.api,.payer span,.scale span,.status{font-size:8pt}.payer b,.payer span{display:block}.mobile,.payer .mobile,.rail{display:none}
 .status{padding:0}.scale>div:first-child{display:block}.scale span{margin-left:4pt}
 .receipt,label{display:block;padding:2pt 0}.receipt code,.receipt span{display:inline;font-size:8pt;margin-right:8pt}.receipt code,code,.scope b{color:#12233b}label span{margin-right:10pt;color:#12233b}
 .toggle:checked~.facts,.facts{display:grid;grid-template-columns:1fr;gap:6pt;padding:7pt 0}
 .facts .ids,.facts dl{grid-template-columns:94pt minmax(0,1fr);gap:1pt 6pt;border:none;padding:0}
 .facts dd,.facts dt{font-size:8pt;line-height:1.3;text-align:left}.ids dd+dt{margin-top:0}
 .recheck{grid-template-columns:1fr 1.1fr;padding:10pt 0;gap:12pt;border-top:1px solid var(--line)}
 .recheck code,.recheck p,.scope{font-size:8.5pt}.scope{padding:5pt 0}footer{font-size:7pt}
}`;

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'sha256-${digest}'; base-uri 'none'; form-action 'none'">
<title>Orethium | Wallet integrations on Solana Edgenet</title>
<style>${css}
.verify{display:flex;gap:15px;flex-wrap:wrap;align-items:center;margin-top:20px}
#check-all{font:inherit;font-weight:650;font-size:14px;cursor:pointer;background:var(--gold);color:var(--bg);border:0;border-radius:9px;padding:11px 17px}
#check-all:hover{filter:brightness(1.1)}
#feedback,details{color:var(--muted);font-size:13px;line-height:1.5}
#feedback{flex:1 1 230px;font-size:12px} details pre{white-space:pre-wrap;overflow-wrap:anywhere}summary{cursor:pointer}
@media(max-width:740px){.hero svg{height:165px;top:-15px}.brand{gap:6px}.brand img{width:32px;height:32px}.hat img{width:17px;height:15px}.hat{letter-spacing:.02em}.provider{gap:8px}.row:not(.header){grid-template-columns:1fr auto}.api{font-size:11px}h3{font-size:15px}}
@media print{.verify,details{display:none}}
</style>
</head>
<body><main>
<header>
  <div class="brand"><img src="data:image/png;base64,${embedded('orethium.png')}" alt="">ORETHIUM</div>
  <div class="hat"><img src="data:image/svg+xml;base64,${embedded('solanaLogoMark.svg')}" alt="">Solana Edgenet &nbsp;/&nbsp; v2</div>
</header>
<section class="hero">
  <svg viewBox="0 0 380 245" fill="none" aria-hidden="true">
   <defs><linearGradient id="orbit"><stop stop-color="#f2cd88"/><stop offset=".52" stop-color="#ac905a"/><stop offset="1" stop-color="#749dcf"/></linearGradient></defs>
   <g transform="translate(190 120)" stroke="url(#orbit)">
    ${[0, 60, -60].map((angle) => `<g transform="rotate(${angle})">
     <ellipse rx="138" ry="52" opacity=".68"/><ellipse rx="147" ry="59" opacity=".18"/>
     <circle cx="138" r="4" fill="#ffdfa4"/><circle cx="-138" r="2.8" fill="#9fc5fc"/>
    </g>`).join('')}
    <path d="M0-34 29.4-17V17L0 34-29.4 17V-17Z" stroke-width="1.5"/>
    <path d="M0-24 20.8-12V12L0 24-20.8 12V-12Z" fill="#d5a861" fill-opacity=".12"/>
    <circle r="6" fill="currentColor"/>
   </g>
  </svg>
  <div class="hero-top"><div class="intro">Post-quantum signing</div>
    <h1>Wallet <span>integrations</span></h1>
    <p>Five ML-DSA-44 sender implementations. Six experimental v2 transfers. Each signed transaction matched its estimated size on Edgenet.</p>
    <div class="verify"><button id="check-all" type="button">Verify all signatures</button><span id="feedback" role="status">Runs offline on this device. No wallet required.</span></div>
  </div>
  <dl class="totals">
    ${sum('Profiles recorded', fmt(count))}
    ${[['Finalized', total((r) => r.finalized)], ['Simulated', total((r) => r.simulation)], ['Exact estimates', total(same)]].map(([label, value]) => sum(label, fmt(value) + '<span> / ' + fmt(count) + '</span>')).join('')}
  </dl>
</section>
<div class="title"><h2>Transfer receipts</h2><p>Signed size relative to the 8,192-byte limit</p></div>
<section class="sheet" aria-label="Recorded integration profiles">
  ${count > 0 && distinct < count ? '<p class="notice">Some profiles share a transaction ID. Distinct transactions: ' + distinct + '.</p>' : ''}
  ${count ? '<div class="row header" aria-hidden="true"><div>ML-DSA-44 sender</div><div>Fee payer</div><div>Signed size</div><div>Slot</div><div>Result</div></div>' : '<p class="empty">No integration summaries were available at generation time.</p>'}
  ${reports.map(entry).join('\n')}
</section>
<section class="recheck">
  <div><div class="small">Reproduce the checks</div><h2>Verify the receipts</h2>
  <p>Run from the toolkit root. The live check reads Edgenet history without broadcasting. A cluster reset or pruned history may make a past transfer unavailable.</p></div>
  <dl>
    <dt>Offline files</dt><dd><code>node lab.mjs verify-all</code></dd>
    <dt>Read-only RPC</dt><dd><code>node lab.mjs verify-all --live</code></dd>
  </dl>
</section>
<p class="scope"><b>Scope.</b> Orethium ran these tests with disposable accounts and test funds. Each profile identifies a software integration. The results establish no independent adoption, endorsement, security audit or mainnet compatibility. Several SDKs can share dependencies. This offline snapshot displays the recorded outcomes. Run the commands above to verify them.</p>
<footer><span>Orethium is a working name</span><span>Last observation &nbsp; ${latest}</span></footer>
<details><summary>Licenses and attribution</summary><pre>Solana marks belong to the Solana Foundation. This independent test has no Foundation endorsement.\n\n${escape(readFileSync('vendor/plex.LICENSE','utf8'))}\n\n${escape(notices)}</pre></details>
</main><script id="wires" type="application/json">${await wires(reports)}</script><script>${script}</script></body></html>`;
writeFileSync('integration-report.html', html.replace(/ +$/gm, ''));
console.log('integration-report.html:', count, 'profiles,', distinct, 'distinct transaction IDs');
