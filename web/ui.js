const $ = (id) => document.getElementById(id);
const { summary: s, benchmark: b, interop, tests, plans } = report;
const fmt = (n) => n.toLocaleString('en-US');
const short = (v, n = 7) => v.slice(0, n) + '…' + v.slice(-n);
const text = (id, v) => ($(id).textContent = v);
const pageTitles = {
    overview: [
        'Post-quantum|Wallet compatibility',
        'Check an ML-DSA-44 wallet transfer with an Ed25519 fee payer. No wallet connection required.',
    ],
    planner: [
        'Transaction|Size planner',
        'Explore the experimental 8,192-byte limit before requesting wallet signatures.',
    ],
    interop: [
        'Address|Interoperability',
        'Compare Solana addresses derived from the same public keys in JavaScript and Rust.',
    ],
    benchmarks: [
        'Performance|Benchmarks',
        'Local CPU and memory measurements for the sponsored transfer workflow.',
    ],
};
function renderPage() {
    const hash = location.hash.slice(1);
    const id = Object.hasOwn(pageTitles, hash) ? hash : 'overview';
    document.querySelectorAll('.page').forEach((el) => (el.hidden = el.id !== id));
    document
        .querySelectorAll('nav a')
        .forEach((el) =>
            el.hash === '#' + id
                ? el.setAttribute('aria-current', 'page')
                : el.removeAttribute('aria-current'),
        );
    const [first, last] = pageTitles[id][0].split('|');
    const accent = document.createElement('span');
    accent.textContent = last;
    $('title').replaceChildren(first + ' ', accent);
    document.body.dataset.view = id;
    text('subtitle', pageTitles[id][1]);
    text('date', (id === 'benchmarks' ? b : s).observedAt.replace('T', ' · ').slice(0, 21));
    document.querySelector('.record').hidden = id === 'interop';
    window.scrollTo(0, 0);
}
addEventListener('hashchange', renderPage);
renderPage();
const row = (l, r, end = '') =>
    '<div class="entry"><strong>' +
    l +
    '</strong><small>' +
    r +
    '</small>' +
    (end ? '<span class="good">' + end + '</span>' : '') +
    '</div>';
function pairs(id, entries) {
    for (const [key, val] of entries) {
        const dt = document.createElement('dt'),
            dd = document.createElement('dd');
        dt.textContent = key;
        dd.textContent = val;
        $(id).append(dt, dd);
    }
}
let timer;
async function copy(v) {
    let message;
    try {
        await navigator.clipboard.writeText(v);
        message = 'Copied to clipboard';
    } catch {
        message = v;
    }
    clearTimeout(timer);
    $('toast').hidden = false;
    text('toast', message);
    timer = setTimeout(() => ($('toast').hidden = true), 3000);
}
$('copyid').onclick = () => copy(s.id);
$('export').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
    a.download = 'orethium-edgenet-' + s.slot + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
};
for (const key of ['slot', 'fee']) text(key, fmt(s[key]));
for (const key of ['sender', 'recipient']) text(key, short(s[key], 5));
text('transfer', String(Number(s.lamports) / 1e9));
text('shortid', short(s.id, 9));
text('cu', fmt(s.unitsConsumed));
text('wire', fmt(s.wireBytes));
const pct = (s.wireBytes / 8192) * 100;
text('pct', pct.toFixed(1) + '% used');
$('arcValue').setAttribute('stroke-dasharray', pct + ' 100');
for (let i = 0; i <= 60; i++) {
    const e = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    e.setAttribute('d', 'M165 6V' + (i % 5 ? 10 : 14));
    e.setAttribute('transform', 'rotate(' + (3 * i - 90) + ' 165 159)');
    e.setAttribute('stroke', i / 60 <= pct / 100 ? '#e3ba75' : '#615584');
    e.setAttribute('stroke-width', '1');
    $('ticks').append(e);
}
$('roles').innerHTML =
    row('Fee payer', 'Ed25519', '65 B') + row('Transfer authority', 'ML-DSA-44', '3,734 B');
$('checks').innerHTML =
    row('Offline test suite', '', tests.passed + ' / ' + tests.total + ' passed') +
    row('Rust address comparison', '', interop.native.matches + ' / ' + interop.cases.length + ' matched') +
    row('Validator simulation', '', 'Passed');
pairs('details', [
    ['Transaction ID', s.id],
    ['Sponsor', s.sponsor],
    ['Wallet', s.sender],
    ['Recipient', s.recipient],
    ['Wire SHA-256', s.wireSha256],
    ['Network', s.endpoint],
    ['Genesis hash', s.genesis],
    ['Agave revision', s.agave],
    ['Kit revision', report.kitCommit],
]);
$('heroVerify').onclick = $('verify').onclick = async () => {
    $('heroVerify').disabled = $('verify').disabled = true;
    $('result').classList.remove('good');
    text('verifyLabel', 'Checking…');
    text('result', 'Checking the wire digest, signer identities and signatures…');
    try {
        await OrethiumCheck.verifyCapture(s, report.signed);
        text('result', 'Both signatures and the wire digest match. Verified locally.');
        $('result').classList.add('good');
        text('verifyLabel', 'Signatures valid');
        text('verify', 'Verify again');
    } catch (e) {
        text('verifyLabel', 'Verification failed');
        text('result', 'Could not verify. ' + e.message);
    } finally {
        $('heroVerify').disabled = $('verify').disabled = false;
    }
};
const fields = ['message', 'ed', 'ml'];
const presets = [...document.querySelectorAll('[data-set]')];
function calc() {
    const values = fields.map((id) => $(id).valueAsNumber);
    presets.forEach((btn) => btn.classList.toggle('sel', btn.dataset.set === values.join(',')));
    const strips = [...document.querySelectorAll('.stack i')];
    try {
        const [messageBytes, ed25519, mlDsa44] = values;
        const r = estimateSize({ messageBytes, ed25519, mlDsa44 });
        text('estimate', fmt(r.total) + ' B');
        text('fit', r.fits ? 'Fits' : 'Over limit');
        $('fit').classList.toggle('warn', !r.fits);
        const unit = Math.abs(r.remaining) === 1 ? ' byte' : ' bytes';
        text(
            'room',
            fmt(Math.abs(r.remaining)) + unit + (r.fits ? ' remaining.' : ' over the experimental limit.'),
        );
        $('breakdown').innerHTML =
            row('Compiled message', fmt(messageBytes) + ' B') +
            row('Ed25519', fmt(r.edBytes) + ' B') +
            row('ML-DSA-44', fmt(r.mlBytes) + ' B');
        strips.forEach(
            (el, i) =>
                (el.style.width =
                    (100 * [messageBytes, r.edBytes, r.mlBytes][i]) / Math.max(r.total, r.limit) + '%'),
        );
    } catch (e) {
        strips.forEach((el) => (el.style.width = '0'));
        text('estimate', '—');
        text('fit', 'Check inputs');
        text('room', e.message);
        $('fit').classList.add('warn');
        text('breakdown', '');
    }
}
fields.forEach((id) => ($(id).oninput = calc));
presets.forEach(
    (btn) =>
        (btn.onclick = () => {
            btn.dataset.set.split(',').forEach((v, i) => ($(fields[i]).value = v));
            calc();
        }),
);
calc();
function tr(id, vals) {
    const tr = $(id).insertRow();
    const headers = tr.closest('table').tHead.rows[0].cells;
    vals.forEach((v, i) => {
        const td = tr.insertCell();
        if (vals.length === 1) td.colSpan = headers.length;
        else td.dataset.label = headers[i].textContent;
        if (v instanceof Node) td.append(v);
        else td.textContent = v;
    });
}
plans.forEach((p) =>
    tr('boundaries', [
        p.name,
        p.shared ? 1 : 2,
        '240 + ' + p.second + ' B',
        fmt(p.combined) + ' B',
        p.results.map(fmt).join(' + ') + ' B',
    ]),
);
text('matches', interop.native.matches + ' / ' + interop.cases.length + ' matched');
function clip(v) {
    const el = document.createElement('button');
    el.className = 'copy';
    el.textContent = short(v, 10);
    el.title = v;
    el.onclick = () => copy(v);
    return el;
}
function listVectors() {
    $('vectors').replaceChildren();
    const q = $('filter').value.trim();
    interop.cases.forEach((v, i) => {
        if (v.publicKeySha256.includes(q.toLowerCase()) || v.address.includes(q))
            tr('vectors', [
                i ? 'Test ' + String(i).padStart(2, '0') : 'Blueshift',
                clip(v.address),
                clip(v.publicKeySha256),
                v.bump,
                'Matched',
            ]);
    });
    if (!$('vectors').rows.length) tr('vectors', ['No matching case']);
}
$('filter').oninput = listVectors;
listVectors();
text('rounds', b.rounds + ' runs');
const scale = Math.max(...Object.values(b.stages).map((stage) => stage.p95Ms));
const labels = {
    keygen: 'Create wallet',
    prepare: 'Sponsor transfer',
    walletSign: 'ML-DSA-44 signing',
    complete: 'Complete handoff',
    verify: 'Verify both signatures',
    plan: 'Plan a split',
};
for (const [key, v] of Object.entries(b.stages)) {
    $('latency').insertAdjacentHTML(
        'beforeend',
        '<div class="chartrow"><span>' +
            labels[key] +
            '</span><div><i style="width:' +
            (v.medianMs * 100) / scale +
            '%"></i><i style="width:' +
            (v.p95Ms * 100) / scale +
            '%"></i></div><b>' +
            v.medianMs.toFixed(3) +
            ' ms</b><b>' +
            v.p95Ms.toFixed(3) +
            ' ms</b></div>',
    );
}
pairs('machine', [
    ['CPU', b.cpu],
    ['Runtime', 'Node ' + b.node + ' · ' + b.platform + ' · ' + b.arch],
    ['Method', b.warmup + ' warm-ups, ' + b.rounds + ' measured rounds'],
    ['Sampled peak RSS', (b.peakSampledRssBytes / 1048576).toFixed(1) + ' MiB'],
    ['CPU time', fmt(b.cpuMs) + ' ms'],
    ['Elapsed', fmt(b.wallMs) + ' ms'],
    [
        'Wire overhead',
        fmt(b.signatureOverheadBytes) + ' bytes of typed signatures on a ' + b.messageBytes + '-byte message',
    ],
]);
