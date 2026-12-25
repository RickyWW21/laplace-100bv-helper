(() => {
  'use strict';

  const GLOBAL_KEY = '__100bvHelper';
  if (window[GLOBAL_KEY] && typeof window[GLOBAL_KEY].destroy === 'function') {
    window[GLOBAL_KEY].destroy();
  }

  // --- Background-Resilient Timer (Web Worker avoids Chrome/Edge background tab throttling) ---

  let timerWorker = null;
  let timerWorkerUrl = null;
  let timerSeq = 0;
  const timerResolvers = new Map();

  function initTimerWorker() {
    if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
      return;
    }
    try {
      const src = 'self.onmessage=function(e){setTimeout(function(){self.postMessage(e.data.id);},e.data.ms);};';
      timerWorkerUrl = URL.createObjectURL(new Blob([src], { type: 'application/javascript' }));
      timerWorker = new Worker(timerWorkerUrl);
      timerWorker.onmessage = (e) => {
        const resolve = timerResolvers.get(e.data);
        if (resolve) {
          timerResolvers.delete(e.data);
          resolve();
        }
      };
      timerWorker.onerror = () => {
        cleanupTimerWorker();
      };
    } catch {
      cleanupTimerWorker();
    }
  }

  function cleanupTimerWorker() {
    if (timerWorker) {
      try {
        timerWorker.terminate();
      } catch {}
      timerWorker = null;
    }
    if (timerWorkerUrl) {
      try {
        URL.revokeObjectURL(timerWorkerUrl);
      } catch {}
      timerWorkerUrl = null;
    }
    for (const resolve of timerResolvers.values()) {
      resolve();
    }
    timerResolvers.clear();
  }

  initTimerWorker();

  const sleep = (ms) => {
    if (timerWorker) {
      return new Promise((resolve) => {
        const id = ++timerSeq;
        timerResolvers.set(id, resolve);
        try {
          timerWorker.postMessage({ id, ms });
        } catch {
          timerResolvers.delete(id);
          setTimeout(resolve, ms);
        }
      });
    }
    return new Promise((resolve) => setTimeout(resolve, ms));
  };

  // --- Gift Code Generator & Decoder (V1 format) ---

  function xorStream(str) {
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) {
      out[i] = str.charCodeAt(i) ^ ((153 + 29 * i) & 0xff);
    }
    return out;
  }

  function fnv1aBase36(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 0x01000193);
    }
    return (h >>> 0).toString(36);
  }

  function bytesToBase64Url(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  }

  function base64UrlToBytes(b64url) {
    const padded = b64url.replaceAll('-', '+').replaceAll('_', '/') + '==='.slice((b64url.length + 3) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function generateGiftCode(uid) {
    const raw = String(uid ?? '').trim();
    if (!/^\d+$/.test(raw)) {
      throw new Error('UID 必须为纯数字');
    }
    const big = BigInt(raw);
    if (big <= 0n) {
      throw new Error('UID 必须大于 0');
    }
    const payload = `b.${big.toString(36)}`;
    const encoded = bytesToBase64Url(xorStream(payload));
    const checksum = fnv1aBase36(payload);
    return `V1.${encoded}.${checksum}`;
  }

  function decodeGiftCode(giftCode) {
    const raw = String(giftCode ?? '').trim();
    const match = raw.match(/^V1\.([\w-]{2,70})\.([a-z0-9]{1,7})$/);
    if (!match) {
      return { valid: false, error: '格式不符合 V1 礼物码规范' };
    }
    const [, encoded, checksum] = match;
    try {
      const bytes = base64UrlToBytes(encoded);
      let payload = '';
      for (let i = 0; i < bytes.length; i++) {
        payload += String.fromCharCode(bytes[i] ^ ((153 + 29 * i) & 0xff));
      }
      if (fnv1aBase36(payload) !== checksum) {
        return { valid: false, error: '校验和不匹配', payload };
      }
      const parts = payload.split('.');
      if (parts[0] === 'b' && parts.length === 2) {
        let uid = 0n;
        for (const ch of parts[1]) {
          const digit = parseInt(ch, 36);
          if (Number.isNaN(digit)) return { valid: false, error: '无效的 36 进制 UID', payload };
          uid = uid * 36n + BigInt(digit);
        }
        return { valid: true, kind: 'real', uid: uid.toString(), payload, checksum };
      }
      if (parts[0] === 'f' && parts.length === 5) {
        return { valid: true, kind: 'fake', parts: parts.slice(1), payload, checksum };
      }
      return { valid: false, error: '未知的载荷类型', payload };
    } catch (err) {
      return { valid: false, error: err?.message || String(err) };
    }
  }

  async function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }

  const SAVE_STORAGE_KEY = 'laplace:100bv:v1';
  const SAVE_IDB_NAME = 'LaplaceGames';
  const SAVE_IDB_STORE = 'saves';
  const SAVE_CHANNEL_NAME = 'laplace-game-saves';
  const PREFS_STORAGE_KEY = 'laplace:100bv:helper:prefs';
  const ROSTER_API_URL = 'https://workers.vrp.moe/laplace/vtuber-roster';
  const GIFT_DAILY_LIMIT = 3;
  const GIFT_MIN_LEVEL = 3;
  const TIER_ORDER = ['SEC', 'SSP', 'SP', 'UR', 'SSR', 'SR', 'R', 'UC', 'N'];
  const TIER_RANK = Object.fromEntries(TIER_ORDER.map((t, i) => [t, i]));
  const SEC_CARDS = [
    { uid: 3493260125276695, name: 'ハイルラプラス', followers: 4674, guards: 0, fanClub: 0, tier: 'SEC' },
  ];
  const SEC_UID_SET = new Set(SEC_CARDS.map((c) => String(c.uid)));

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return {};
  }

  function savePrefs(partial) {
    try {
      const next = { ...loadPrefs(), ...partial };
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {}
  }

  const initialPrefs = loadPrefs();

  const state = {
    running: false,
    mode: 'idle', // 'idle' | 'auto' | 'packs' | 'chests' | 'market' | 'dex'
    stopRequested: false,
    autoCompleteDex: !!initialPrefs.autoCompleteDex,
    cachedSave: null,
    rosterCache: null,
    rosterFetchedAt: 0,
    stats: {
      marketClaimed: 0,
      chestsOpened: 0,
      packsOpened: 0,
      cardsAdvanced: 0,
      giftsRedeemed: 0,
    },
    lastStatus: '就绪',
  };

  // --- Read-Only Save & Roster Helpers (IndexedDB "LaplaceGames" + legacy localStorage fallback) ---

  function getLocalDayIndex(ts = Date.now()) {
    const d = new Date(ts);
    return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
  }

  function readLegacyLocalSave() {
    try {
      const raw = localStorage.getItem(SAVE_STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  function readGameSaveFromIDB() {
    return new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      let settled = false;
      const done = (val) => {
        if (!settled) {
          settled = true;
          resolve(val);
        }
      };
      try {
        const req = indexedDB.open(SAVE_IDB_NAME);
        req.onerror = () => done(null);
        req.onblocked = () => done(null);
        req.onsuccess = () => {
          const db = req.result;
          try {
            if (!db.objectStoreNames.contains(SAVE_IDB_STORE)) {
              db.close();
              done(null);
              return;
            }
            const tx = db.transaction(SAVE_IDB_STORE, 'readonly');
            const getReq = tx.objectStore(SAVE_IDB_STORE).get(SAVE_STORAGE_KEY);
            getReq.onerror = () => {
              db.close();
              done(null);
            };
            getReq.onsuccess = () => {
              const raw = getReq.result;
              db.close();
              if (typeof raw === 'string') {
                try {
                  done(JSON.parse(raw));
                  return;
                } catch {}
              } else if (raw && typeof raw === 'object') {
                done(raw);
                return;
              }
              done(null);
            };
          } catch {
            try {
              db.close();
            } catch {}
            done(null);
          }
        };
      } catch {
        done(null);
      }
    });
  }

  async function refreshGameSave() {
    const idbSave = await readGameSaveFromIDB();
    const save = idbSave || readLegacyLocalSave();
    if (save) {
      state.cachedSave = save;
      renderUI();
    }
    return state.cachedSave;
  }

  let saveChannel = null;
  function initSaveChannel() {
    if (typeof BroadcastChannel === 'undefined') return;
    try {
      saveChannel = new BroadcastChannel(SAVE_CHANNEL_NAME);
      saveChannel.onmessage = () => {
        refreshGameSave();
      };
    } catch {
      saveChannel = null;
    }
  }
  function cleanupSaveChannel() {
    if (saveChannel) {
      try {
        saveChannel.close();
      } catch {}
      saveChannel = null;
    }
  }
  initSaveChannel();

  function parseGiftQuotaFromSave(save) {
    if (!save) {
      return { level: 1, today: getLocalDayIndex(), used: 0, remaining: 0, ownedUids: new Set() };
    }
    const today = getLocalDayIndex();
    const used = save.giftDay === today ? Number(save.giftCount || 0) : 0;
    const remaining = Math.max(0, GIFT_DAILY_LIMIT - used);
    const ownedUids = new Set();
    const collect = (cards) => {
      if (!Array.isArray(cards)) return;
      for (const c of cards) {
        if (c && c.kind === 'real' && c.uid != null) {
          ownedUids.add(String(c.uid));
        }
      }
    };
    collect(save.collection);
    if (save.pending && Array.isArray(save.pending.cards)) {
      collect(save.pending.cards);
    }
    if (save.parked && typeof save.parked === 'object') {
      for (const p of Object.values(save.parked)) {
        if (p && Array.isArray(p.cards)) collect(p.cards);
      }
    }
    return {
      level: Number(save.level || 1),
      today,
      used,
      remaining,
      ownedUids,
    };
  }

  function getGiftQuotaInfo() {
    return parseGiftQuotaFromSave(state.cachedSave || readLegacyLocalSave());
  }

  async function getFreshGiftQuotaInfo() {
    const save = await refreshGameSave();
    return parseGiftQuotaFromSave(save);
  }

  function calcRealTier(uidStr, power) {
    if (SEC_UID_SET.has(uidStr)) return 'SEC';
    if (power >= 2_000_000) return 'SSP';
    if (power >= 1_000_000) return 'SP';
    if (power >= 500_000) return 'UR';
    if (power >= 100_000) return 'SSR';
    if (power >= 10_000) return 'SR';
    if (power >= 1_000) return 'R';
    if (power >= 100) return 'UC';
    return 'N';
  }

  async function loadSortedRoster(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && state.rosterCache && now - state.rosterFetchedAt < 30 * 60 * 1000) {
      return state.rosterCache;
    }
    setStatus('正在拉取最新真实主播名册...');
    const resp = await fetch(ROSTER_API_URL, { credentials: 'omit' });
    if (!resp.ok) {
      throw new Error(`拉取名册失败: HTTP ${resp.status}`);
    }
    const data = await resp.json();
    const rows = Array.isArray(data?.rows) ? data.rows : [];
    const byUid = new Map();

    for (const row of rows) {
      const uid = row[0];
      const uidStr = String(uid);
      const name = row[1] || uidStr;
      const followers = Number(row[3] || 0);
      const guards = Number(row[4] || 0);
      const fanClub = Number(row[8] || 0);
      const power = followers + 1000 * guards + 100 * fanClub;
      const tier = calcRealTier(uidStr, power);
      byUid.set(uidStr, { uid: uidStr, name, power, tier });
    }

    for (const sec of SEC_CARDS) {
      const uidStr = String(sec.uid);
      const existing = byUid.get(uidStr);
      if (existing) {
        existing.tier = 'SEC';
      } else {
        const power = sec.followers + 1000 * sec.guards + 100 * sec.fanClub;
        byUid.set(uidStr, { uid: uidStr, name: sec.name, power, tier: 'SEC' });
      }
    }

    const sorted = Array.from(byUid.values()).sort((a, b) => {
      const rankDiff = (TIER_RANK[a.tier] ?? 99) - (TIER_RANK[b.tier] ?? 99);
      if (rankDiff !== 0) return rankDiff;
      return b.power - a.power;
    });

    state.rosterCache = sorted;
    state.rosterFetchedAt = now;
    return sorted;
  }

  function setReactInputValue(input, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (setter) {
      setter.call(input, value);
    } else {
      input.value = value;
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function getGiftOpenerButton() {
    const icon = document.querySelector('aside footer svg.tabler-icon-gift');
    if (icon) return icon.closest('button');
    const buttons = Array.from(document.querySelectorAll('aside footer button, main button'));
    return (
      buttons.find((b) => /兑换礼物码|Redeem Gift Code/i.test((b.innerText || '').trim())) || null
    );
  }

  function closeGiftModalIfOpen() {
    const input = document.getElementById('vt-gift');
    if (!input) return false;
    const dlg = input.closest('[role="dialog"]');
    if (!dlg) return false;
    const xIcon = dlg.querySelector('svg.tabler-icon-x');
    const closeBtn = xIcon ? xIcon.closest('button') : null;
    if (closeBtn && !closeBtn.disabled) {
      closeBtn.click();
      return true;
    }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return true;
  }

  async function dismissGiftRedeemOverlays() {
    // After redeeming a real card with tier >= R, the game opens:
    // 1) Reveal Ceremony overlay ([role="dialog"] containing div[data-vt-shake])
    // 2) Card Inspect Dialog underneath ([role="dialog"] with close X button, without #vt-gift)
    // Plus a possible Level-Up dialog.
    for (let i = 0; i < 30 && !state.stopRequested; i++) {
      let acted = false;
      const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'));

      // 1. Reveal ceremony dialog (topmost)
      const revealDlg = dialogs.find((d) => d.querySelector('div[data-vt-shake]'));
      if (revealDlg) {
        revealDlg.click();
        revealDlg.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        acted = true;
        await sleep(180);
        continue;
      }

      // 2. Card inspect dialog (has X button, not the gift modal and not summary board)
      const inspectDlg = dialogs.find(
        (d) =>
          !d.querySelector('#vt-gift') &&
          !d.querySelector('ol.group\\/board, [data-board-slot]') &&
          d.querySelector('svg.tabler-icon-x')
      );
      if (inspectDlg) {
        const xBtn = inspectDlg.querySelector('svg.tabler-icon-x')?.closest('button');
        if (xBtn && !xBtn.disabled) {
          xBtn.click();
          acted = true;
          await sleep(150);
          continue;
        }
      }

      // 3. Level-up / tier-change dialogs
      if (dismissBlockingDialogs()) {
        acted = true;
        await sleep(150);
        continue;
      }

      if (!acted) break;
    }
  }

  async function redeemMissingCollectionOnce() {
    const initialQuota = await getFreshGiftQuotaInfo();
    if (initialQuota.level < GIFT_MIN_LEVEL) {
      setStatus(`图鉴补全需要等级 ≥ ${GIFT_MIN_LEVEL}（当前 ${initialQuota.level} 级）`);
      return 0;
    }
    if (initialQuota.remaining <= 0) {
      setStatus(`今日礼物码额度已用完 (${initialQuota.used}/${GIFT_DAILY_LIMIT})`);
      return 0;
    }

    const roster = await loadSortedRoster();
    await ensureTab('home');
    dismissBlockingDialogs();
    await sleep(120);

    let redeemedThisRun = 0;
    const skippedUids = new Set();

    while (!state.stopRequested) {
      const quota = await getFreshGiftQuotaInfo();
      if (quota.remaining <= 0) break;

      const target = roster.find((c) => !quota.ownedUids.has(c.uid) && !skippedUids.has(c.uid));
      if (!target) {
        setStatus('真实主播图鉴已全部集齐！');
        break;
      }

      const code = generateGiftCode(target.uid);
      setStatus(`图鉴补全: 兑换 [${target.tier}] ${target.name} (${quota.used + 1}/${GIFT_DAILY_LIMIT})...`);

      // Ensure gift modal is open
      let input = document.getElementById('vt-gift');
      if (!input) {
        await dismissGiftRedeemOverlays();
        const opener = getGiftOpenerButton();
        if (!opener) {
          setStatus('未找到「兑换礼物码」按钮（请确认在主页且等级 ≥ 3）');
          break;
        }
        opener.click();
        for (let i = 0; i < 20; i++) {
          await sleep(50);
          input = document.getElementById('vt-gift');
          if (input) break;
        }
      }

      if (!input) {
        setStatus('无法打开礼物码兑换弹窗');
        break;
      }

      const dlg = input.closest('[role="dialog"]');
      const form = input.closest('form') || dlg;
      setReactInputValue(input, code);
      await sleep(80);

      const submitBtn =
        form?.querySelector('button[type="submit"]:not(:disabled)') ||
        Array.from(form?.querySelectorAll('button') || []).find(
          (b) => !b.disabled && !b.querySelector('svg.tabler-icon-x')
        );

      if (!submitBtn) {
        skippedUids.add(target.uid);
        await sleep(100);
        continue;
      }

      const prevUsed = quota.used;
      submitBtn.click();

      // Wait for IndexedDB save state to reflect redemption (up to ~2s)
      let succeeded = false;
      let hitLimit = false;
      for (let i = 0; i < 16; i++) {
        await sleep(120);
        const after = await getFreshGiftQuotaInfo();
        if (after.ownedUids.has(target.uid) || after.used > prevUsed) {
          succeeded = true;
          break;
        }
        if (after.remaining <= 0) {
          hitLimit = true;
          break;
        }
      }

      if (succeeded) {
        redeemedThisRun++;
        state.stats.giftsRedeemed++;
        setStatus(`已补全 [${target.tier}] ${target.name}！`);
        await sleep(220);
        await dismissGiftRedeemOverlays();
        await sleep(120);
      } else if (hitLimit) {
        break;
      } else {
        // Card unavailable in roster or already owned — skip and try next highest rarity
        skippedUids.add(target.uid);
        await sleep(120);
      }
    }

    closeGiftModalIfOpen();
    await sleep(80);
    await dismissGiftRedeemOverlays();

    const finalQuota = await getFreshGiftQuotaInfo();
    if (redeemedThisRun > 0) {
      setStatus(`图鉴补全完成，本次兑换 ${redeemedThisRun} 张 (今日 ${finalQuota.used}/${GIFT_DAILY_LIMIT})`);
    } else if (finalQuota.remaining <= 0) {
      setStatus(`今日礼物码额度已用完 (${finalQuota.used}/${GIFT_DAILY_LIMIT})`);
    }
    return redeemedThisRun;
  }

  // --- DOM Helpers (adapted to Tailwind + data-* UI, ZH & EN compatible) ---

  function getNavTabs() {
    const nav =
      document.querySelector('nav[data-game-dock]') ||
      document.querySelector('nav[data-vt-dock]') ||
      document.querySelector('nav[aria-label="游戏导航"], nav[aria-label="Game Navigation"]');
    if (!nav) return [];
    return Array.from(nav.querySelectorAll('button'));
  }

  function findTab(kind) {
    const tabs = getNavTabs();
    if (kind === 'home') {
      return tabs.find((b) => /^(主页|Home)\b/i.test((b.innerText || '').trim())) || tabs[0] || null;
    }
    if (kind === 'market') {
      return tabs.find((b) => /^(市场|Market)/i.test((b.innerText || '').trim())) || tabs[3] || null;
    }
    return null;
  }

  function isTabActive(tab) {
    return !!tab && tab.getAttribute('aria-current') === 'page';
  }

  function getMarketBadgeCount() {
    const tab = findTab('market');
    if (!tab) return 0;
    const badge = tab.querySelector('small');
    if (!badge) return 0;
    const n = parseInt((badge.textContent || '').trim(), 10);
    return Number.isFinite(n) ? n : 0;
  }

  async function ensureTab(kind) {
    const tab = findTab(kind);
    if (!tab) throw new Error(`未找到导航标签: ${kind}`);
    if (!isTabActive(tab)) {
      tab.click();
      for (let i = 0; i < 20; i++) {
        await sleep(50);
        if (isTabActive(findTab(kind))) break;
      }
      await sleep(120);
    }
  }

  function getSummaryBoardDialog() {
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'));
    return dialogs.find((dlg) => dlg.querySelector('ol.group\\/board, [data-board-slot]')) || null;
  }

  function dismissBlockingDialogs() {
    // 0. Site-wide "Dev Log (Excerpts)" changelog overlay (not a Radix dialog)
    const changelogDismiss = document.querySelector('button[class*="Changelog+Dismiss"]:not(:disabled)');
    if (changelogDismiss) {
      changelogDismiss.click();
      return true;
    }

    // 1. Level-Up dialog: [role="dialog"] with <table> and a single confirm button
    // 2. Real-Card Tier Change dialog: [role="dialog"] with <ul> and a single confirm button
    // Never touch the Summary Board dialog (ol.group/board) or user-opened modals with multiple buttons.
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'));
    for (const dlg of dialogs) {
      if (dlg.querySelector('ol.group\\/board, [data-board-slot]')) continue;
      if (dlg.querySelector('table') || dlg.querySelector('ul')) {
        const buttons = Array.from(dlg.querySelectorAll('button'));
        if (buttons.length === 1 && !buttons[0].disabled) {
          buttons[0].click();
          return true;
        }
      }
    }
    return false;
  }

  function getMultiOpenButton() {
    const btn = document.querySelector('aside footer > div:last-child > button:first-child');
    if (!btn) return null;
    return btn;
  }

  function getChestButton() {
    const btn = document.querySelector('button.group\\/chest');
    if (btn) return btn;
    const buttons = Array.from(document.querySelectorAll('main button, header button'));
    return (
      buttons.find((b) => /^(宝箱|Chests)\s*·?\s*\d+/.test((b.innerText || '').trim())) || null
    );
  }

  function isChestBusy(btn) {
    if (!btn) return false;
    return btn.getAttribute('data-busy') === 'true' || btn.getAttribute('aria-busy') === 'true';
  }

  function isChestReady(btn) {
    if (!btn) return false;
    if (btn.disabled || btn.getAttribute('aria-disabled') === 'true' || isChestBusy(btn)) {
      return false;
    }
    const readyAttr = btn.getAttribute('data-ready');
    if (readyAttr !== null) return readyAttr === 'true';
    const match = (btn.innerText || '').match(/\d+/);
    return match ? parseInt(match[0], 10) > 0 : false;
  }

  function getChestCount(btn) {
    if (!btn) return 0;
    const match = (btn.innerText || '').match(/\d+/);
    return match ? parseInt(match[0], 10) : 0;
  }

  function getOwnedPackButtons() {
    return Array.from(document.querySelectorAll('button[data-pack-key]'));
  }

  function getClosedPackButton() {
    // button.group/pouch was removed in the Dec 25 update; the closed pack is now the aria-labelled
    // button inside div.group/pack-stage (e.g. aria-label="Open Basic Pack" / "打开基础包").
    return (
      document.querySelector('div.group\\/pack-stage button[aria-label]') ||
      document.querySelector('button.group\\/pouch') ||
      document.querySelector('button[aria-label^="打开"], button[aria-label^="Open "]')
    );
  }

  function getRevealStageContainer() {
    // data-phase is omitted by React when phase === null (after pause/tab-switch/reload),
    // so detect the reveal stage structurally: a container carrying data-tier / data-phase
    // that also holds the action buttons (inspect + advance).
    const direct =
      document.querySelector('div[data-vt-shake] > div[data-tier]') ||
      document.querySelector('div[data-vt-shake] div[data-tier]');
    if (direct && direct.querySelector('button')) return direct;
    const candidates = Array.from(document.querySelectorAll('main div[data-phase], main div[data-tier]'));
    return (
      candidates.find((el) => {
        if (el.closest('aside, [role="dialog"], nav')) return false;
        const bar = el.querySelector(':scope > div:last-child');
        return !!bar && bar.querySelectorAll('button').length >= 2;
      }) || (direct || null)
    );
  }

  function getAdvanceButton() {
    const stageEl = getRevealStageContainer();
    if (!stageEl) return null;
    // Action bar is the last child div of div[data-tier], with Advance as its last button
    const actionBar = stageEl.querySelector(':scope > div:last-child');
    if (!actionBar) return null;
    return actionBar.querySelector('button:last-child');
  }

  function isRevealStageActive() {
    return !!getRevealStageContainer();
  }

  function isPackTearing() {
    const stage = document.querySelector('div.group\\/pack-stage[data-opening="true"]');
    if (stage) return true;
    const pouch = getClosedPackButton();
    return !!(pouch && pouch.getAttribute('aria-busy') === 'true');
  }

  // --- Core Actions ---

  function setStatus(text) {
    state.lastStatus = text;
    renderUI();
  }

  async function claimMarketOnce() {
    setStatus('切换到市场，检查可领取卡包...');
    await ensureTab('market');
    await sleep(250);

    let claimedThisPass = 0;

    // All 8 Market items (6 shelf offers + 5-basic + Lv10x gold real) are now article[data-shelf] cards.
    // Loop until no enabled claim button remains (handles stacked Lv10x gold real claims cleanly).
    let guard = 0;
    while (!state.stopRequested && guard < 40) {
      const claimBtn = Array.from(
        document.querySelectorAll('article[data-shelf] button:not(:disabled)')
      ).find((btn) => btn.getAttribute('aria-disabled') !== 'true');
      if (!claimBtn) break;
      claimBtn.click();
      claimedThisPass++;
      state.stats.marketClaimed++;
      guard++;
      setStatus(`正在领取市场卡包 (${claimedThisPass})...`);
      await sleep(160);
    }

    setStatus(claimedThisPass > 0 ? `市场领取完成，本次 +${claimedThisPass} 次` : '市场暂无可领卡包');
    return claimedThisPass;
  }

  async function waitChestAnimationDone() {
    let ticks = 0;
    while (!state.stopRequested && ticks < 200) {
      const btn = getChestButton();
      if (!isChestBusy(btn)) return;
      ticks++;
      await sleep(100);
    }
  }

  async function openAllChests() {
    await ensureTab('home');
    dismissBlockingDialogs();
    await sleep(150);

    let totalOpened = 0;
    let idleChecks = 0;

    // Chest button opens ALL available chests in a single click and runs a busy animation queue
    while (!state.stopRequested && idleChecks < 3) {
      dismissBlockingDialogs();
      const btn = getChestButton();
      if (isChestBusy(btn)) {
        setStatus('等待宝箱飞入动画完成...');
        await waitChestAnimationDone();
        idleChecks = 0;
        await sleep(120);
        continue;
      }

      if (isChestReady(btn)) {
        const count = Math.max(1, getChestCount(btn));
        btn.click();
        totalOpened += count;
        state.stats.chestsOpened += count;
        idleChecks = 0;
        setStatus(`正在一键开启 ${count} 个宝箱...`);
        await sleep(120);
        await waitChestAnimationDone();
        await sleep(120);
      } else {
        idleChecks++;
        await sleep(120);
      }
    }

    dismissBlockingDialogs();
    setStatus(totalOpened > 0 ? `宝箱已全部开启 (本次 ${totalOpened} 个)` : '当前没有可开启的宝箱');
    return totalOpened;
  }

  async function finishSummaryBoard({ continueNext = false } = {}) {
    let stall = 0;
    while (!state.stopRequested && stall < 120) {
      const dlg = getSummaryBoardDialog();
      if (!dlg) return 'closed';

      const board = dlg.querySelector('ol.group\\/board');
      const isReady = board ? board.getAttribute('data-ready') === 'true' : true;

      if (!isReady) {
        // Clicking inside the board dialog while data-ready="false" immediately skips the reveal animation
        (board || dlg).click();
        stall++;
        await sleep(80);
        continue;
      }

      const footerButtons = Array.from(dlg.querySelectorAll('footer button'));
      if (footerButtons.length === 0) {
        stall++;
        await sleep(80);
        continue;
      }

      // Skip the optional Share button (`ar`) added before Close/Collect (`au`) in the Dec 25 update.
      // It always carries data-lucky="true"|"false" and <svg class="tabler-icon-share">,
      // and its localized label may not literally say "分享" or "Share".
      const isShareButton = (btn) => {
        if (btn.hasAttribute('data-lucky')) return true;
        if (btn.querySelector('svg.tabler-icon-share, svg[class*="share"]')) return true;
        const label = (btn.getAttribute('aria-label') || '').trim();
        const title = (btn.getAttribute('title') || '').trim();
        const text = (btn.innerText || btn.textContent || '').trim();
        return /分享|晒卡|炫耀|share/i.test(label) || /分享|晒卡|炫耀|share/i.test(title) || /^(分享|晒卡|炫耀|share)$/i.test(text);
      };

      const isGradientButton = (btn) => {
        const cls = typeof btn.className === 'string' ? btn.className : '';
        return cls.includes('ffe0cc') || cls.includes('ffb6ab');
      };

      const actionButtons = footerButtons.filter((btn) => !isShareButton(btn));
      if (actionButtons.length === 0) {
        // Fallback: top-right Close button inside the summary board dialog (`ao`)
        const topCloseBtn = dlg.querySelector('button svg.tabler-icon-x')?.closest('button');
        if (topCloseBtn && !topCloseBtn.disabled) {
          topCloseBtn.click();
          await sleep(140);
          return 'collected';
        }
        stall++;
        await sleep(80);
        continue;
      }

      if (continueNext) {
        const againBtn =
          actionButtons.find((btn) => isGradientButton(btn) && !btn.disabled) ||
          (actionButtons.length >= 2 && !actionButtons[actionButtons.length - 1].disabled
            ? actionButtons[actionButtons.length - 1]
            : null);
        if (againBtn) {
          againBtn.click();
          await sleep(120);
          return 'continued';
        }
      }

      // Close/Collect button (`au`) is a ghost button with no SVG icon and no gradient background.
      const collectBtn =
        actionButtons.find((btn) => /^(收下|完成|关闭|确定|collect|done|close)$/i.test((btn.innerText || btn.textContent || '').trim())) ||
        actionButtons.find((btn) => !isGradientButton(btn) && !btn.querySelector('svg')) ||
        actionButtons.find((btn) => !isGradientButton(btn)) ||
        actionButtons[0];
      if (collectBtn && !collectBtn.disabled) {
        collectBtn.click();
        await sleep(140);
        return 'collected';
      }

      stall++;
      await sleep(80);
    }
    return 'timeout';
  }

  async function finishCurrentReveal() {
    let stallCount = 0;
    let advanced = 0;
    while (!state.stopRequested && stallCount < 250) {
      if (dismissBlockingDialogs()) {
        await sleep(120);
        continue;
      }

      if (isPackTearing()) {
        if (document.hidden) {
          setStatus('单包撕包动画在后台暂停，切回前台后将自动继续...');
          await sleep(400);
          continue;
        }
        stallCount = 0;
        await sleep(60);
        continue;
      }

      const stageEl = getRevealStageContainer();
      if (!stageEl) {
        return advanced;
      }

      const phase = stageEl.getAttribute('data-phase');
      const isAnimating = phase === 'turn' || phase === 'settle' || phase === 'exit';
      const advBtn = getAdvanceButton();
      if (!isAnimating && advBtn && !advBtn.disabled) {
        advBtn.click();
        advanced++;
        state.stats.cardsAdvanced++;
        stallCount = 0;
        await sleep(60);
      } else {
        if (isAnimating && document.hidden) {
          setStatus('单包翻牌动画在后台暂停，切回前台后将自动继续...');
          await sleep(400);
          continue;
        }
        stallCount++;
        await sleep(80);
      }
    }
    return advanced;
  }

  async function openAllPacks({ includeChests = true } = {}) {
    await ensureTab('home');
    let openedThisRun = 0;
    let advancedThisRun = 0;

    while (!state.stopRequested) {
      // 1. Handle an open Summary Board dialog (works in background too!)
      if (getSummaryBoardDialog()) {
        setStatus('正在跳过十连展示动画并收下...');
        const res = await finishSummaryBoard({ continueNext: false });
        if (res === 'collected' || res === 'continued') advancedThisRun++;
        await sleep(100);
        continue;
      }

      // 2. Dismiss Level-Up or Real-Card Tier Change dialogs
      if (dismissBlockingDialogs()) {
        await sleep(150);
        continue;
      }

      // 3. If a single pack is already tearing or mid-reveal (including phase === null), finish it first
      if (isPackTearing() || isRevealStageActive()) {
        setStatus('正在翻开/收下当前展示的卡牌...');
        advancedThisRun += await finishCurrentReveal();
        await sleep(100);
        continue;
      }

      // 4. Open any ready chests so their packs get opened too (skips flying animation automatically in background!)
      if (includeChests) {
        const chestBtn = getChestButton();
        if (isChestBusy(chestBtn) || isChestReady(chestBtn)) {
          await openAllChests();
          continue;
        }
      }

      // 5. Fast path: use the Instant Multi-Open button (works cleanly in background tabs!)
      const multiBtn = getMultiOpenButton();
      if (multiBtn && !multiBtn.disabled) {
        const countMatch = (multiBtn.innerText || '').match(/\d+/);
        const batchCount = countMatch ? Math.max(1, parseInt(countMatch[0], 10)) : 1;
        setStatus(`正在批量极速开包 (${(multiBtn.innerText || '').trim()})...`);
        multiBtn.click();
        openedThisRun += batchCount;
        state.stats.packsOpened += batchCount;
        await sleep(120);
        await finishSummaryBoard({ continueNext: false });
        await sleep(100);
        continue;
      }

      // 6. Fallback single-pack path (only needed if multi-open button is unavailable)
      let packetBtn = getClosedPackButton();
      if (!packetBtn) {
        const trayPacks = getOwnedPackButtons().filter((b) => !b.disabled);
        if (trayPacks.length === 0) {
          // Wait briefly once for any pending EXP/level-up chest animation
          if (includeChests) {
            await sleep(350);
            dismissBlockingDialogs();
            const chestBtn = getChestButton();
            if (isChestBusy(chestBtn) || isChestReady(chestBtn)) {
              await openAllChests();
              continue;
            }
          }
          break;
        }
        trayPacks[0].click();
        await sleep(150);
        packetBtn = getClosedPackButton();
      }

      if (!packetBtn || packetBtn.disabled || packetBtn.getAttribute('aria-busy') === 'true') {
        await sleep(100);
        continue;
      }

      if (document.hidden) {
        setStatus('兜底单包动画需前台可见，等待切回前台...');
        await sleep(500);
        continue;
      }

      // Clicking via JS sends detail === 0, which directly calls prepare() + open()
      const label = packetBtn.getAttribute('aria-label') || '卡包';
      setStatus(`正在打开: ${label}...`);
      packetBtn.click();
      openedThisRun++;
      state.stats.packsOpened++;

      await sleep(120);
      advancedThisRun += await finishCurrentReveal();
      await sleep(80);
    }

    dismissBlockingDialogs();
    if (openedThisRun > 0) {
      setStatus(`所有卡包已开完 (本次约 ${openedThisRun} 包)`);
    } else if (advancedThisRun > 0) {
      setStatus(`已收下当前展示卡牌 (推进 ${advancedThisRun} 次)`);
    } else {
      setStatus('当前没有可开启的卡包');
    }
    return openedThisRun;
  }

  async function runExclusive(mode, fn) {
    if (state.running) {
      setStatus('已有任务正在运行，请先点击停止');
      return;
    }
    state.running = true;
    state.mode = mode;
    state.stopRequested = false;
    renderUI();
    try {
      await fn();
    } catch (err) {
      console.error('[100BV Helper]', err);
      setStatus(`出错: ${err?.message || err}`);
    } finally {
      state.running = false;
      state.mode = 'idle';
      state.stopRequested = false;
      renderUI();
    }
  }

  async function autoLoop() {
    let lastMarketCheckAt = 0;

    while (!state.stopRequested) {
      dismissBlockingDialogs();
      const now = Date.now();
      const badge = getMarketBadgeCount();
      // Check market if badge > 0 or every 20 seconds (catches 5-min / 15-min refreshes reliably even in background)
      if (badge > 0 || now - lastMarketCheckAt >= 20000) {
        await claimMarketOnce();
        lastMarketCheckAt = Date.now();
        if (state.stopRequested) break;
      }

      // Open all chests and all packs on Home (supports background tab via multi-open + instant chest open)
      await ensureTab('home');

      // If collection auto-completion is enabled and daily gift quota is available, redeem highest-rarity missing cards first
      if (state.autoCompleteDex) {
        const quota = await getFreshGiftQuotaInfo();
        if (quota.level >= GIFT_MIN_LEVEL && quota.remaining > 0) {
          await redeemMissingCollectionOnce();
          if (state.stopRequested) break;
        }
      }

      await openAllChests();
      if (state.stopRequested) break;

      await openAllPacks({ includeChests: true });
      if (state.stopRequested) break;

      // Wait before next check (or wake up early if market badge, chest, or refreshed daily gift quota appears)
      for (let i = 0; i < 10 && !state.stopRequested; i++) {
        dismissBlockingDialogs();
        if (getMarketBadgeCount() > 0) break;
        const chestBtn = getChestButton();
        if (isChestReady(chestBtn)) break;
        if (state.autoCompleteDex) {
          const q = i === 0 ? await getFreshGiftQuotaInfo() : getGiftQuotaInfo();
          if (q.level >= GIFT_MIN_LEVEL && q.remaining > 0) break;
        }
        setStatus(`全自动挂机等待下一次刷新... (${10 - i}s)`);
        await sleep(1000);
      }
    }

    setStatus('全自动挂机已停止');
  }

  // --- Floating UI ---

  const PANEL_ID = 'laplace-100bv-helper-panel';

  function createUI() {
    const existing = document.getElementById(PANEL_ID);
    if (existing) existing.remove();

    const panel = document.createElement('div');
    panel.id = PANEL_ID;
    Object.assign(panel.style, {
      position: 'fixed',
      right: '16px',
      bottom: '76px',
      zIndex: '99999',
      width: '264px',
      padding: '12px',
      borderRadius: '12px',
      background: 'rgba(20, 22, 28, 0.92)',
      color: '#f3f4f6',
      border: '1px solid rgba(255, 255, 255, 0.14)',
      boxShadow: '0 10px 28px rgba(0, 0, 0, 0.35)',
      backdropFilter: 'blur(8px)',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: '12px',
      lineHeight: '1.45',
    });

    panel.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
        <strong style="font-size:13px;color:#fff;">100B VTubers 助手</strong>
        <button data-act="destroy" title="关闭面板" style="background:none;border:none;color:#9ca3af;cursor:pointer;font-size:14px;padding:0 4px;">✕</button>
      </div>
      <div data-el="status" style="margin-bottom:8px;padding:6px 8px;border-radius:8px;background:rgba(255,255,255,0.07);color:#e5e7eb;word-break:break-word;">就绪</div>
      <div data-el="stats" style="display:flex;justify-content:space-between;margin-bottom:10px;color:#9ca3af;font-size:11px;"></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
        <button data-act="auto" style="grid-column:1 / -1;padding:7px 8px;border-radius:8px;border:none;background:#2563eb;color:#fff;font-weight:600;cursor:pointer;">▶ 开启全自动挂机</button>
        <button data-act="packs" style="padding:6px 8px;border-radius:8px;border:1px solid rgba(255,255,255,0.16);background:rgba(255,255,255,0.08);color:#fff;cursor:pointer;">一键全开卡包</button>
        <button data-act="chests" style="padding:6px 8px;border-radius:8px;border:1px solid rgba(255,255,255,0.16);background:rgba(255,255,255,0.08);color:#fff;cursor:pointer;">一键全开宝箱</button>
        <button data-act="market" style="padding:6px 8px;border-radius:8px;border:1px solid rgba(255,255,255,0.16);background:rgba(255,255,255,0.08);color:#fff;cursor:pointer;">立即领市场包</button>
        <button data-act="dex" style="padding:6px 8px;border-radius:8px;border:1px solid rgba(168,85,247,0.5);background:rgba(168,85,247,0.2);color:#e9d5ff;cursor:pointer;">立即补全图鉴</button>
        <button data-act="stop" style="grid-column:1 / -1;padding:6px 8px;border-radius:8px;border:1px solid rgba(239,68,68,0.45);background:rgba(239,68,68,0.18);color:#fecaca;cursor:pointer;">■ 停止</button>
      </div>
      <label style="display:flex;align-items:center;gap:6px;margin-top:8px;padding:6px 8px;border-radius:8px;background:rgba(168,85,247,0.12);border:1px solid rgba(168,85,247,0.28);cursor:pointer;user-select:none;color:#e9d5ff;font-size:11px;">
        <input data-el="dex-toggle" type="checkbox" style="margin:0;accent-color:#a855f7;cursor:pointer;" />
        <span>挂机自动图鉴补全（每日额度刷新按稀有度高→低兑换）</span>
      </label>
      <div style="margin-top:10px;padding-top:8px;border-top:1px solid rgba(255,255,255,0.12);">
        <div style="font-size:11px;color:#d1d5db;margin-bottom:5px;font-weight:600;">礼物码生成器（真实主播 UID）</div>
        <div style="display:flex;gap:5px;">
          <input data-el="uid-input" type="text" inputmode="numeric" placeholder="输入 B 站 UID" style="flex:1;min-width:0;padding:5px 7px;border-radius:6px;border:1px solid rgba(255,255,255,0.18);background:rgba(0,0,0,0.35);color:#fff;font-size:11px;outline:none;" />
          <button data-act="gen-code" style="padding:5px 9px;border-radius:6px;border:1px solid rgba(59,130,246,0.5);background:rgba(59,130,246,0.22);color:#bfdbfe;cursor:pointer;white-space:nowrap;">生成</button>
        </div>
        <div data-el="code-row" style="display:none;margin-top:6px;align-items:center;gap:5px;">
          <input data-el="code-output" type="text" readonly style="flex:1;min-width:0;padding:4px 6px;border-radius:6px;border:1px solid rgba(255,255,255,0.14);background:rgba(255,255,255,0.06);color:#93c5fd;font-family:ui-monospace,monospace;font-size:11px;outline:none;" />
          <button data-act="copy-code" style="padding:4px 8px;border-radius:6px;border:1px solid rgba(255,255,255,0.16);background:rgba(255,255,255,0.1);color:#fff;cursor:pointer;white-space:nowrap;">复制</button>
        </div>
      </div>
      <div style="margin-top:8px;color:#9ca3af;font-size:10px;">
        提示：已支持切后台挂机（自动领包/开宝箱/批量十连，内置 Worker 计时器防节流）；开启「减少动态效果」可进一步提速。
      </div>
    `;

    const uidInput = panel.querySelector('[data-el="uid-input"]');
    const codeRow = panel.querySelector('[data-el="code-row"]');
    const codeOutput = panel.querySelector('[data-el="code-output"]');
    const dexToggle = panel.querySelector('[data-el="dex-toggle"]');

    if (dexToggle) {
      dexToggle.checked = state.autoCompleteDex;
      dexToggle.addEventListener('change', () => {
        api.setAutoCompleteDex(dexToggle.checked);
      });
    }

    const triggerGenerate = () => {
      try {
        const code = generateGiftCode(uidInput.value);
        codeOutput.value = code;
        codeRow.style.display = 'flex';
        setStatus(`已生成礼物码: ${code}`);
      } catch (err) {
        setStatus(`生成失败: ${err?.message || err}`);
      }
    };

    if (uidInput) {
      uidInput.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          triggerGenerate();
        }
      });
      uidInput.addEventListener('keyup', (e) => e.stopPropagation());
    }

    panel.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const act = btn.getAttribute('data-act');
      if (act === 'auto') {
        if (state.running && state.mode === 'auto') {
          api.stop();
        } else {
          api.start();
        }
      } else if (act === 'packs') {
        api.openAllPacks();
      } else if (act === 'chests') {
        api.openChests();
      } else if (act === 'market') {
        api.claimMarket();
      } else if (act === 'dex') {
        api.completeCollection();
      } else if (act === 'stop') {
        api.stop();
      } else if (act === 'gen-code') {
        triggerGenerate();
      } else if (act === 'copy-code') {
        if (codeOutput && codeOutput.value) {
          copyText(codeOutput.value)
            .then(() => setStatus('已复制礼物码到剪贴板'))
            .catch(() => setStatus('复制失败，请手动选中复制'));
        }
      } else if (act === 'destroy') {
        api.destroy();
      }
    });

    document.body.appendChild(panel);
    return panel;
  }

  function renderUI() {
    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;
    const statusEl = panel.querySelector('[data-el="status"]');
    const statsEl = panel.querySelector('[data-el="stats"]');
    const autoBtn = panel.querySelector('button[data-act="auto"]');

    if (statusEl) statusEl.textContent = state.lastStatus;
    if (statsEl) {
      const q = getGiftQuotaInfo();
      statsEl.textContent = `领包 ${state.stats.marketClaimed} · 宝箱 ${state.stats.chestsOpened} · 开包 ${state.stats.packsOpened} · 额度 ${q.remaining}/${GIFT_DAILY_LIMIT}`;
    }
    const dexToggle = panel.querySelector('[data-el="dex-toggle"]');
    if (dexToggle && dexToggle.checked !== state.autoCompleteDex) {
      dexToggle.checked = state.autoCompleteDex;
    }
    if (autoBtn) {
      if (state.running && state.mode === 'auto') {
        autoBtn.textContent = '⏸ 停止全自动挂机';
        autoBtn.style.background = '#dc2626';
      } else {
        autoBtn.textContent = '▶ 开启全自动挂机';
        autoBtn.style.background = '#2563eb';
      }
    }
  }

  const api = {
    start() {
      return runExclusive('auto', autoLoop);
    },
    stop() {
      if (state.running) {
        state.stopRequested = true;
        setStatus('正在停止...');
      }
    },
    claimMarket() {
      return runExclusive('market', claimMarketOnce);
    },
    openChests() {
      return runExclusive('chests', openAllChests);
    },
    openAllPacks() {
      return runExclusive('packs', () => openAllPacks({ includeChests: true }));
    },
    completeCollection() {
      return runExclusive('dex', redeemMissingCollectionOnce);
    },
    setAutoCompleteDex(enabled) {
      state.autoCompleteDex = !!enabled;
      savePrefs({ autoCompleteDex: state.autoCompleteDex });
      setStatus(state.autoCompleteDex ? '已开启挂机自动图鉴补全' : '已关闭挂机自动图鉴补全');
      return state.autoCompleteDex;
    },
    generateGiftCode,
    decodeGiftCode,
    destroy() {
      state.stopRequested = true;
      cleanupTimerWorker();
      cleanupSaveChannel();
      const panel = document.getElementById(PANEL_ID);
      if (panel) panel.remove();
      delete window[GLOBAL_KEY];
    },
    state,
  };

  window[GLOBAL_KEY] = api;
  createUI();
  renderUI();
  refreshGameSave();
  console.log('[100BV Helper] 已加载（适配 IndexedDB LaplaceGames + data-game-dock UI）！可通过右下角悬浮面板或 window.__100bvHelper 操作。');
})();
