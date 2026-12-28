// Receiving wallet for Coin A presale payments.
// This is the founder's personal TON wallet, aleksionis.ton
// (the exact resolved address of aleksionis.ton).
// Swap this one line if a dedicated presale wallet is ever provided.
const PRESALE_WALLET = 'UQA6-sBoMHIvTpNiOSGHdQ9nybQ2JJISx9Wc6TEhgXuk6hRM';
const PRESALE_DOMAIN = 'aleksionis.ton';

// Official TON jetton masters only. Progress and payments match these
// addresses, never a token symbol or name, so a spoofed jetton is ignored.
// XAUt0 master verified on TonAPI (whitelist, symbol XAUt0, 6 decimals).
const JETTONS = {
  USDT: {
    label: 'USDT',
    master: 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs',
    decimals: 6,
    fallback: 1
  },
  GRAM: {
    label: 'GRAM',
    master: 'EQC47093oX5Xhb0xuk2lCr2RhS8rj-vul61u4W2UH5ORmG_O',
    decimals: 9,
    fallback: 0.000483
  },
  XAUt0: {
    label: 'XAUt0',
    master: 'EQA1R_LuQCLHlMgOo1S4G7Y7W1cd0FrAkbA10Zq7rddKxi9k',
    decimals: 6,
    fallback: 3577.28
  }
};

const ROUND_ALLOCATION = 83350000;
const CET_OFFSET_MS = 60 * 60 * 1000;

function cet(year, month, day, hour, minute, second) {
  return Date.UTC(year, month - 1, day, hour, minute, second) - CET_OFFSET_MS;
}

// Windows are fixed to CET (UTC+1), as published. End is 23:59:59 CET.
const ROUNDS = [
  { id: 1, tag: 'PRESALE-R1', start: cet(2026, 12, 28, 0, 0, 0), end: cet(2026, 12, 31, 23, 59, 59), priceMicro: 100, targetUsd: 8335 },
  { id: 2, tag: 'PRESALE-R2', start: cet(2027, 1, 5, 12, 0, 0), end: cet(2027, 1, 11, 23, 59, 59), priceMicro: 150, targetUsd: 12502.5 },
  { id: 3, tag: 'PRESALE-R3', start: cet(2027, 1, 16, 12, 0, 0), end: cet(2027, 1, 24, 23, 59, 59), priceMicro: 200, targetUsd: 16670 },
  { id: 4, tag: 'PRESALE-R4', start: cet(2027, 1, 29, 12, 0, 0), end: cet(2027, 2, 7, 23, 59, 59), priceMicro: 300, targetUsd: 25005 },
  { id: 5, tag: 'PRESALE-R5', start: cet(2027, 2, 12, 12, 0, 0), end: cet(2027, 2, 25, 23, 59, 59), priceMicro: 500, targetUsd: 41675 }
];

const ATTACHED_NANO = 150000000n;
const FORWARD_NANO = 50000000n;

const state = {
  currency: 'USDT',
  source: 'pay',
  payBase: 0n,
  ratesUpdated: null,
  ratesLive: false,
  progressKnown: false,
  soldOut: false,
  offeredA: ROUND_ALLOCATION,
  soldA: 0,
  raisedUsd: 0,
  connected: null,
  buying: false
};

function $(id) {
  return document.getElementById(id);
}

function setText(id, value) {
  const el = $(id);
  if (el) el.textContent = value;
}

function crc16(bytes) {
  let reg = 0;
  for (let i = 0; i < bytes.length; i++) {
    reg ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      reg = reg & 0x8000 ? ((reg << 1) ^ 0x1021) & 0xffff : (reg << 1) & 0xffff;
    }
  }
  return reg;
}

function friendlyToRaw(addr) {
  const b64 = String(addr).replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(pad);
  if (bin.length !== 36) throw new Error('bad address');
  const bytes = new Uint8Array(36);
  for (let i = 0; i < 36; i++) bytes[i] = bin.charCodeAt(i);
  const expect = (bytes[34] << 8) | bytes[35];
  if (crc16(bytes.subarray(0, 34)) !== expect) throw new Error('bad checksum');
  const wc = bytes[1] > 127 ? bytes[1] - 256 : bytes[1];
  let hex = '';
  for (let i = 2; i < 34; i++) hex += bytes[i].toString(16).padStart(2, '0');
  return wc + ':' + hex;
}

function normalizeAddress(addr) {
  if (!addr) return '';
  const s = String(addr).trim();
  if (s.includes(':')) {
    const parts = s.split(':');
    if (parts.length !== 2) return '';
    return parts[0] + ':' + parts[1].toLowerCase();
  }
  try {
    return friendlyToRaw(s);
  } catch (err) {
    return '';
  }
}

function rawToFriendly(raw, bounceable) {
  const norm = normalizeAddress(raw);
  if (!norm || !norm.includes(':')) return '';
  const parts = norm.split(':');
  const wc = Number(parts[0]);
  const hex = parts[1];
  if (hex.length !== 64) return '';
  const bytes = new Uint8Array(36);
  bytes[0] = bounceable ? 0x11 : 0x51;
  bytes[1] = wc & 0xff;
  for (let i = 0; i < 32; i++) bytes[2 + i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  const c = crc16(bytes.subarray(0, 34));
  bytes[34] = c >> 8;
  bytes[35] = c & 0xff;
  let bin = '';
  for (let i = 0; i < 36; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_');
}

const PRESALE_RAW = friendlyToRaw(PRESALE_WALLET);
const WHITELIST = {};
Object.keys(JETTONS).forEach(function (key) {
  const jetton = JETTONS[key];
  jetton.raw = friendlyToRaw(jetton.master);
  jetton.rate = jetton.fallback;
  jetton.live = false;
  WHITELIST[jetton.raw] = jetton;
});

function priceUsd(round) {
  return round.priceMicro / 1e6;
}

function formatPrice(round) {
  return '$' + priceUsd(round).toFixed(5);
}

function formatUsd(n) {
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) > 0 && Math.abs(n) < 1) {
    return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
  }
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

function formatRate(n) {
  if (n >= 100) return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (n >= 1) return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 8 });
}

function formatA(n) {
  return n.toLocaleString('en-US', { maximumFractionDigits: 4 }) + ' A';
}

function formatWhen(date) {
  return date.toLocaleString('en-GB', {
    timeZone: 'UTC',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }) + ' UTC';
}

function baseToHuman(base, decimals) {
  const neg = base < 0n;
  const raw = (neg ? -base : base).toString().padStart(decimals + 1, '0');
  const whole = raw.slice(0, raw.length - decimals);
  const frac = raw.slice(raw.length - decimals).replace(/0+$/, '');
  return (neg ? '-' : '') + whole + (frac ? '.' + frac : '');
}

function humanToBase(text, decimals) {
  const s = String(text).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const parts = s.split('.');
  const frac = parts[1] || '';
  if (frac.length > decimals) return null;
  const padded = (frac + '0'.repeat(decimals)).slice(0, decimals);
  return BigInt(parts[0]) * (10n ** BigInt(decimals)) + BigInt(padded || '0');
}

function activeRound(now) {
  for (let i = 0; i < ROUNDS.length; i++) {
    if (now >= ROUNDS[i].start && now <= ROUNDS[i].end) return ROUNDS[i];
  }
  return null;
}

function nextRound(now) {
  for (let i = 0; i < ROUNDS.length; i++) {
    if (now < ROUNDS[i].start) return ROUNDS[i];
  }
  return null;
}

function quoteRound(now) {
  return activeRound(now) || nextRound(now) || ROUNDS[ROUNDS.length - 1];
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatDuration(ms) {
  if (ms < 0) ms = 0;
  const total = Math.floor(ms / 1000);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return days + 'd ' + pad2(hours) + 'h ' + pad2(minutes) + 'm ' + pad2(seconds) + 's';
}

function currentJetton() {
  return JETTONS[state.currency];
}

function recomputeFromPay() {
  const jetton = currentJetton();
  const round = quoteRound(Date.now());
  const base = humanToBase($('pay-amount').value, jetton.decimals);
  if (base === null || base <= 0n) {
    state.payBase = 0n;
    setText('out-a', '—');
    setText('out-usd', '—');
    setText('calc-note', 'Enter a payment amount with up to ' + jetton.decimals + ' decimal places.');
    updateTonkeeper();
    return;
  }
  state.payBase = base;
  const human = Number(baseToHuman(base, jetton.decimals));
  const usd = human * jetton.rate;
  const coinA = usd * 1e6 / round.priceMicro;
  setText('out-a', formatA(coinA));
  setText('out-usd', formatUsd(usd));
  if (state.source === 'pay') {
    $('receive-amount').value = coinA > 0 ? String(Number(coinA.toFixed(4))) : '';
  }
  setText('calc-note', 'At ' + formatPrice(round) + ' per A, this payment buys ' + formatA(coinA) + '.');
  updateTonkeeper();
}

function recomputeFromReceive() {
  const jetton = currentJetton();
  const round = quoteRound(Date.now());
  const raw = $('receive-amount').value.trim();
  if (!/^\d+(\.\d+)?$/.test(raw) || Number(raw) <= 0) {
    setText('calc-note', 'Enter how many Coin A you want.');
    return;
  }
  const coinA = Number(raw);
  const usd = coinA * priceUsd(round);
  const tokens = usd / jetton.rate;
  if (!Number.isFinite(tokens) || tokens <= 0) {
    setText('calc-note', 'That amount cannot be quoted at the current rate.');
    return;
  }
  const units = BigInt(Math.ceil(tokens * (10 ** jetton.decimals) - 1e-8));
  if (units <= 0n) {
    setText('calc-note', 'That amount cannot be quoted at the current rate.');
    return;
  }
  $('pay-amount').value = baseToHuman(units, jetton.decimals);
  recomputeFromPay();
}

function updateMasterLine() {
  const jetton = currentJetton();
  let extra = '';
  if (jetton.label === 'GRAM') extra = ' Wallets may show this jetton as GRM. Send this contract, not the native coin.';
  if (jetton.label === 'XAUt0') extra = ' Tether Gold on TON.';
  setText('master-line', jetton.label + ' jetton master: ' + jetton.master + '.' + extra);
}

function updateRateLine() {
  const jetton = currentJetton();
  const kind = jetton.live ? 'Live rate' : 'Fallback rate';
  const when = state.ratesUpdated ? ' · updated ' + formatWhen(state.ratesUpdated) : '';
  setText('rate-line', kind + ': 1 ' + jetton.label + ' = ' + formatRate(jetton.rate) + when);
}

function updateTonkeeper() {
  const link = $('tonkeeper-link');
  const round = activeRound(Date.now());
  const jetton = currentJetton();
  const url = new URL('https://app.tonkeeper.com/transfer/' + PRESALE_WALLET);
  if (round && state.payBase > 0n) {
    url.searchParams.set('jetton', jetton.master);
    url.searchParams.set('amount', state.payBase.toString());
    url.searchParams.set('text', round.tag);
  }
  link.href = url.toString();
}

function tickClock() {
  const now = Date.now();
  const live = activeRound(now);
  const upcoming = nextRound(now);
  ROUNDS.forEach(function (round) {
    const row = $('row-' + round.id);
    const status = $('status-' + round.id);
    if (!row || !status) return;
    row.classList.toggle('is-live', !!(live && live.id === round.id));
    if (live && live.id === round.id) {
      status.textContent = state.soldOut ? 'Sold out' : 'Live';
    } else if (now > round.end) {
      status.textContent = 'Closed';
    } else {
      status.textContent = 'Upcoming';
    }
  });

  const quote = quoteRound(now);
  setText('price-line', (live ? 'Round ' + live.id + ' price: ' : 'Next price, Round ' + quote.id + ': ') + formatPrice(quote) + ' per A.');
  setText('round-comment', (live || upcoming || quote).tag);

  if (live && state.soldOut) {
    setText('round-status', 'Round ' + live.id + ' sold out');
    setText('countdown', 'This round closed early because its Coin A cap sold out.');
  } else if (live) {
    setText('round-status', 'Round ' + live.id + ' is live');
    setText('countdown', 'Round ' + live.id + ' closes in ' + formatDuration(live.end - now) + ' · 23:59 CET');
  } else if (upcoming) {
    setText('round-status', 'Round ' + upcoming.id + ' opens soon');
    setText('countdown', 'Round ' + upcoming.id + ' opens in ' + formatDuration(upcoming.start - now) + ' · ' + formatWhen(new Date(upcoming.start)));
  } else {
    setText('round-status', 'Presale closed');
    setText('countdown', 'All five rounds have ended.');
  }

  const buy = $('buy-btn');
  if (buy && !state.buying) {
    const open = !!(live && !state.soldOut);
    buy.disabled = !open;
    buy.textContent = open ? 'Buy Coin A' : (live ? 'Round sold out' : 'Round not open');
  }
  updateTonkeeper();
}

async function loadRates() {
  const masters = Object.keys(JETTONS).map(function (key) { return JETTONS[key].master; }).join(',');
  const found = {};
  try {
    const res = await fetch('https://tonapi.io/v2/rates?tokens=' + encodeURIComponent(masters) + '&currencies=usd');
    if (res.ok) {
      const data = await res.json();
      const rates = data && data.rates ? data.rates : {};
      Object.keys(JETTONS).forEach(function (key) {
        const jetton = JETTONS[key];
        const row = rates[jetton.master];
        const price = row && row.prices ? Number(row.prices.USD) : NaN;
        if (price > 0) found[key] = price;
      });
    }
  } catch (err) {
    // Fall through to the next source.
  }

  const missing = Object.keys(JETTONS).filter(function (key) { return !(found[key] > 0); });
  for (let i = 0; i < missing.length; i++) {
    const key = missing[i];
    try {
      const res = await fetch('https://api.ston.fi/v1/assets/' + encodeURIComponent(JETTONS[key].master));
      if (!res.ok) continue;
      const data = await res.json();
      const asset = data && data.asset ? data.asset : data;
      const price = Number(asset && (asset.dex_usd_price || asset.third_party_price_usd));
      if (price > 0) found[key] = price;
    } catch (err) {
      // Keep looking.
    }
  }

  let anyLive = false;
  Object.keys(JETTONS).forEach(function (key) {
    const jetton = JETTONS[key];
    if (found[key] > 0) {
      jetton.rate = found[key];
      jetton.live = true;
      anyLive = true;
    } else {
      jetton.rate = jetton.fallback;
      jetton.live = false;
    }
  });
  state.ratesLive = anyLive;
  state.ratesUpdated = new Date();
  updateRateLine();
  if (state.source === 'receive') recomputeFromReceive();
  else recomputeFromPay();
}

function usdFor(jetton, base) {
  const human = Number(baseToHuman(base, jetton.decimals));
  if (!Number.isFinite(human)) return 0;
  return human * jetton.rate;
}

async function fetchRoundEvents(round) {
  const startSec = Math.floor(round.start / 1000);
  const endSec = Math.floor(round.end / 1000);
  const sums = { USDT: 0n, GRAM: 0n, XAUt0: 0n };
  let before = '';
  let pages = 0;
  let complete = true;
  while (pages < 30) {
    pages += 1;
    let url = 'https://tonapi.io/v2/accounts/' + encodeURIComponent(PRESALE_WALLET) +
      '/events?limit=100&start_date=' + startSec + '&end_date=' + endSec;
    if (before) url += '&before_lt=' + encodeURIComponent(before);
    const res = await fetch(url);
    if (!res.ok) throw new Error('events');
    const data = await res.json();
    const events = data && Array.isArray(data.events) ? data.events : [];
    for (let e = 0; e < events.length; e++) {
      const ev = events[e];
      const ts = Number(ev && ev.timestamp) * 1000;
      if (!Number.isFinite(ts) || ts < round.start || ts > round.end) continue;
      const actions = ev && Array.isArray(ev.actions) ? ev.actions : [];
      for (let a = 0; a < actions.length; a++) {
        const action = actions[a];
        if (!action || action.type !== 'JettonTransfer' || action.status !== 'ok') continue;
        const jt = action.JettonTransfer;
        if (!jt) continue;
        const recipient = normalizeAddress(jt.recipient && jt.recipient.address);
        if (recipient !== PRESALE_RAW) continue;
        const master = normalizeAddress(jt.jetton && jt.jetton.address);
        const jetton = WHITELIST[master];
        if (!jetton) continue;
        const comment = typeof jt.comment === 'string' ? jt.comment.trim() : '';
        if (comment !== round.tag) continue;
        const amount = typeof jt.amount === 'string' && /^\d+$/.test(jt.amount) ? BigInt(jt.amount) : null;
        if (amount === null || amount <= 0n) continue;
        sums[jetton.label] += amount;
      }
    }
    if (!data.next_from || events.length === 0) break;
    before = String(data.next_from);
    if (pages === 30) complete = false;
  }
  let usd = 0;
  Object.keys(JETTONS).forEach(function (key) {
    usd += usdFor(JETTONS[key], sums[key]);
  });
  const coinA = usd * 1e6 / round.priceMicro;
  return { usd: usd, coinA: coinA, complete: complete };
}

function renderProgress(round, raisedUsd, soldA, offeredA, note) {
  const capUsd = offeredA * priceUsd(round);
  const pct = capUsd > 0 ? Math.max(0, Math.min(100, (raisedUsd / capUsd) * 100)) : 0;
  setText('progress-title', 'Round ' + round.id + ' progress');
  setText('progress-note', 'Counting incoming USDT, GRAM and XAUt0 sent to ' + PRESALE_DOMAIN + ' during this round with the comment ' + round.tag + '. Other jettons are ignored.');
  setText('progress-usd', formatUsd(raisedUsd) + ' / ' + formatUsd(capUsd));
  setText('progress-a', formatA(soldA) + ' of ' + offeredA.toLocaleString('en-US') + ' A');
  setText('progress-updated', note);
  const fill = $('progress-fill');
  if (fill) fill.style.width = pct.toFixed(2) + '%';
  const bar = $('progress-bar');
  if (bar) bar.setAttribute('aria-valuenow', String(Math.round(pct)));
}

async function loadProgress() {
  const now = Date.now();
  const live = activeRound(now);
  const focus = live || ROUNDS.filter(function (round) { return now > round.end; }).pop() || ROUNDS[0];
  let rollover = 0;
  try {
    for (let i = 0; i < ROUNDS.length; i++) {
      const round = ROUNDS[i];
      if (round.id > focus.id) break;
      if (now < round.start) break;
      const result = await fetchRoundEvents(round);
      const offered = ROUND_ALLOCATION + rollover;
      if (round.id < focus.id) {
        rollover = Math.max(0, offered - result.coinA);
        continue;
      }
      state.progressKnown = result.complete;
      state.offeredA = offered;
      state.soldA = result.coinA;
      state.raisedUsd = result.usd;
      state.soldOut = !!(live && result.complete && result.coinA >= offered);
      const extra = rollover > 0 ? ' Includes ' + formatA(rollover) + ' rolled over from earlier rounds.' : '';
      const stamp = result.complete
        ? 'On-chain scan updated ' + formatWhen(new Date()) + '. USD uses the current rate.' + extra
        : 'On-chain scan was cut short. Totals may be incomplete.' + extra;
      renderProgress(round, result.usd, result.coinA, offered, stamp);
    }
  } catch (err) {
    state.progressKnown = false;
    state.soldOut = false;
    const offered = ROUND_ALLOCATION;
    renderProgress(focus, 0, 0, offered, 'Live totals are unavailable right now. Showing $0.00 / ' + formatUsd(focus.targetUsd) + '.');
  }
  tickClock();
}

function showConnected(wallet) {
  state.connected = wallet && wallet.account ? wallet.account : null;
  if (!state.connected) {
    setText('connected-wallet', 'No wallet connected.');
    return;
  }
  const friendly = rawToFriendly(state.connected.address, false) || state.connected.address;
  setText('connected-wallet', 'Connected wallet: ' + friendly);
}

async function lookupJettonWallet(sender, master) {
  const url = 'https://tonapi.io/v2/accounts/' + encodeURIComponent(sender) + '/jettons/' + encodeURIComponent(master);
  const res = await fetch(url);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('lookup');
  const data = await res.json();
  const wallet = data && data.wallet_address && data.wallet_address.address;
  return wallet || null;
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

async function buy() {
  const status = $('buy-status');
  const now = Date.now();
  const round = activeRound(now);
  if (!round) {
    status.textContent = 'No round is open. Payments are accepted only while a round is live.';
    return;
  }
  if (state.soldOut) {
    status.textContent = 'This round has sold out. Unsold tokens from earlier rounds, if any, move to the next round.';
    return;
  }
  if (!state.connected) {
    status.textContent = 'Connect a personal TON wallet first. Do not pay from an exchange.';
    if (window.tonConnectUI) window.tonConnectUI.openModal();
    return;
  }
  if (String(state.connected.chain) !== '-239') {
    status.textContent = 'Connect a mainnet TON wallet.';
    return;
  }
  if (state.payBase <= 0n) {
    status.textContent = 'Enter a payment amount first.';
    return;
  }
  const jetton = currentJetton();
  const sender = state.connected.address;
  state.buying = true;
  $('buy-btn').disabled = true;
  status.textContent = 'Looking up your ' + jetton.label + ' jetton wallet…';
  try {
    const jettonWallet = await lookupJettonWallet(sender, jetton.master);
    if (!jettonWallet) {
      status.textContent = 'No ' + jetton.label + ' jetton wallet was found for this address. TonAPI lookup GET /v2/accounts/{sender}/jettons returned nothing, so this wallet has not held ' + jetton.label + ' yet. Receive the token in this same personal wallet, then try again.';
      return;
    }
    const core = await import('https://cdn.jsdelivr.net/npm/@ton/core@0.59.1/+esm');
    const comment = core.beginCell().storeUint(0, 32).storeStringTail(round.tag).endCell();
    const queryId = BigInt(Date.now());
    const body = core.beginCell()
      .storeUint(0x0f8a7ea5, 32)
      .storeUint(queryId, 64)
      .storeCoins(state.payBase)
      .storeAddress(core.Address.parse(PRESALE_WALLET))
      .storeAddress(core.Address.parse(sender))
      .storeUint(0, 1)
      .storeCoins(FORWARD_NANO)
      .storeBit(1)
      .storeRef(comment)
      .endCell();
    const payload = bytesToBase64(body.toBoc());
    const destination = rawToFriendly(jettonWallet, true) || jettonWallet;
    status.textContent = 'Confirm in your wallet. The jetton recipient must be ' + PRESALE_DOMAIN + ' · ' + PRESALE_WALLET + '. Comment ' + round.tag + '. A small native-coin fee is added for the transfer.';
    await window.tonConnectUI.sendTransaction({
      validUntil: Math.floor(Date.now() / 1000) + 300,
      messages: [{
        address: destination,
        amount: ATTACHED_NANO.toString(),
        payload: payload
      }]
    });
    status.textContent = 'Transaction sent. Coin A stays bound to this wallet and is claimed from the same wallet when the AGAMER blockchain launches in 2027.';
    loadProgress();
  } catch (err) {
    const message = err && err.message ? String(err.message) : '';
    if (/reject|cancel|declin/i.test(message)) {
      status.textContent = 'The transaction was not sent.';
    } else {
      status.textContent = 'The payment could not be sent. You can still copy the address and send from your personal wallet with comment ' + round.tag + '.';
    }
  } finally {
    state.buying = false;
    tickClock();
  }
}

function copyText(value, button) {
  navigator.clipboard.writeText(value).then(function () {
    const previous = button.textContent;
    button.textContent = 'Copied!';
    setTimeout(function () { button.textContent = previous; }, 1500);
  }).catch(function () {
    button.textContent = 'Copy failed';
  });
}

function bind() {
  setText('presale-wallet', PRESALE_WALLET);
  setText('fallback-wallet', PRESALE_WALLET);
  setText('warn-address', PRESALE_WALLET);

  $('currency').addEventListener('change', function () {
    state.currency = $('currency').value;
    updateMasterLine();
    updateRateLine();
    if (state.source === 'receive') recomputeFromReceive();
    else recomputeFromPay();
  });
  $('pay-amount').addEventListener('input', function () {
    state.source = 'pay';
    recomputeFromPay();
  });
  $('receive-amount').addEventListener('input', function () {
    state.source = 'receive';
    recomputeFromReceive();
  });
  $('buy-btn').addEventListener('click', buy);
  $('copy-wallet').addEventListener('click', function () { copyText(PRESALE_WALLET, $('copy-wallet')); });
  $('copy-fallback').addEventListener('click', function () { copyText(PRESALE_WALLET, $('copy-fallback')); });
  $('copy-comment').addEventListener('click', function () { copyText($('round-comment').textContent, $('copy-comment')); });

  updateMasterLine();
  updateRateLine();
  tickClock();
  recomputeFromPay();
  setInterval(tickClock, 1000);

  if (window.TON_CONNECT_UI && window.TON_CONNECT_UI.TonConnectUI) {
    const manifestUrl = new URL('/tonconnect-manifest.json', window.location.origin).href;
    window.tonConnectUI = new window.TON_CONNECT_UI.TonConnectUI({
      manifestUrl: manifestUrl,
      buttonRootId: 'ton-connect',
      uiPreferences: { theme: 'DARK' }
    });
    window.tonConnectUI.onStatusChange(showConnected);
    if (window.tonConnectUI.account) showConnected({ account: window.tonConnectUI.account });
  } else {
    setText('connected-wallet', 'Wallet connect did not load. Use the manual send option below.');
  }

  loadRates();
  loadProgress();
  setInterval(loadRates, 60000);
  setInterval(loadProgress, 60000);
}

bind();
