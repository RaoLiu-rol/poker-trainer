/* Texas Hold'em Trainer — Copyright (c) 2026 raollll. All rights reserved. */
/*
 * coach.js — 教练提示分支版本（coach.html 专用；不修改 app.js / engine.js）
 * 作用：轮到你行动时，按「权益 vs 底池赔率 + 位置 + 牌面 + SPR」给出一个标准打法建议，
 *       并列出关键数字、理由、风险与全部假设，方便对照学习。
 * 所有数字都是现场计算：权益用蒙特卡洛（含对手范围下限），不使用「感觉」。
 */
(function () {
  'use strict';
  const P = (typeof window !== 'undefined' && (window.Poker || window.PokerGame)) || null;
  if (!P) return;

  const rk = (c) => (c >> 2) + 2;
  const st = (c) => c & 3;
  const pc = (x) => (x * 100).toFixed(1) + '%';
  const topPct = (p) => Math.max(1, Math.round((1 - p) * 100));
  const round5 = (v) => Math.round(v / 5) * 5;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const fitTarget = (v, minTarget, maxTarget) => {
    let t = round5(v);
    if (t > maxTarget) t = maxTarget;
    if (t < minTarget) t = minTarget;
    return t;
  };
  const RANKS = '23456789TJQKA';

  /* ---------------- 多语言文案 ---------------- */
  // coach-i18n.js 提供模板表；缺文件时回落到中文原文，保证不白屏
  function L(key) {
    const ci = (typeof window !== 'undefined') && window.COACH_I18N;
    if (!ci) return key;
    return ci.L.apply(null, arguments);
  }
  // 位置/牌型/牌面等标签用 locale 字典翻译（教练条带 data-no-i18n，不会自动翻译）
  function tp(s) {
    try { return (typeof window !== 'undefined' && window.I18N && I18N.t) ? I18N.t(s) : s; } catch (e) { return s; }
  }

  /* ---------------- 纯计算 ---------------- */

  function liveOpponents(G) {
    return (G.players || []).filter(
      (p) => !p.human && !p.folded && Array.isArray(p.hole) && p.hole.length === 2
    );
  }

  function handClass(hole) {
    const a = rk(hole[0]), b = rk(hole[1]);
    const hi = Math.max(a, b), lo = Math.min(a, b);
    const suited = st(hole[0]) === st(hole[1]);
    return RANKS[hi - 2] + RANKS[lo - 2] + (hi === lo ? '' : suited ? 's' : 'o');
  }

  /* ---------------- v2 范围表（2026-11-03 复盘修订） ----------------
   * 与工作区 notes/theory/playbook-2026-11-03.md 完全一致，
   * 占比由 tools/range_pct.py 计算（分母 1326 组合），改动请同步两边。
   */
  const V2_PCT = {
    '枪口 UTG': '14.6%', '中间 MP': '18.6%', '后位 CO': '26.4%',
    '庄家 D': '40.0%', '小盲 SB': '34.5%', '大盲 BB': '45.1%'
  };
  const V2_SPEC = {
    '枪口 UTG': '22+,A9s+,A5s-A2s,KTs+,QTs+,JTs,T9s,98s,AJo+,KQo',
    '中间 MP': '22+,A8s+,A5s-A2s,K9s+,Q9s+,JTs,T9s,98s,87s,ATo+,KJo+,QJo',
    '后位 CO': '22+,A2s+,K7s+,Q8s+,J8s+,T8s+,97s+,86s+,75s+,65s,54s,A9o+,KTo+,QTo+,JTo',
    '庄家 D': '22+,A2s+,K3s+,Q5s+,J7s+,96s+,85s+,74s+,64s+,53s+,43s,A2o+,K9o+,Q9o+,J9o+,T9o',
    '小盲 SB': '22+,A2s+,K5s+,Q7s+,J8s+,T8s+,97s+,86s+,75s+,65s,54s,A5o+,KTo+,QTo+,JTo,K9o,Q9o,J9o,T9o',
    '大盲 BB': '22+,A2s+,K2s+,Q3s+,J5s+,T6s+,95s+,84s+,73s+,63s+,43s,A2o+,K8o+,Q9o+,J9o+,T9o,98o'
  };
  // 面对单一加注的跟注范围；小盲为空 = 只加注或弃牌
  const V2_CALL_SPEC = {
    '枪口 UTG': '22-99,A2s-A5s,KTs,QTs,JTs,AJs,AQs,KQs,54s,65s,76s,87s,98s,T9s',
    '中间 MP': '22-99,A2s-A5s,KTs,QTs,JTs,AJs,AQs,KQs,54s,65s,76s,87s,98s,T9s',
    '后位 CO': '22-99,A2s-A5s,KTs,QTs,JTs,AJs,AQs,KQs,KJs,QJs,54s,65s,76s,87s,98s,T9s',
    '庄家 D': '22-99,A2s-A5s,KTs,QTs,JTs,AJs,AQs,KQs,KJs,QJs,54s,65s,76s,87s,98s,T9s',
    '小盲 SB': '',
    '大盲 BB': '22+,A2s+,K2s+,Q3s+,J5s+,T6s+,95s+,84s+,73s+,63s+,43s,A2o+,K8o+,Q9o+,J9o+,T9o,98o'
  };
  const V2_3BET_SPEC = 'QQ+,AKs,AKo,A5s-A2s,KQs,KJs,QJs,JTs,ATs,AJo';
  const V2_VS_3BET_SPEC = 'QQ+,JJ,TT,AQs,AKs,AKo';
  const V2_VS_4BET_SPEC = 'QQ+,AKs,AKo';

  // 把 22+ / A9s+ / A5s-A2s / 22-99 展开成牌型集合（如 AA / AKs / AKo）
  function expandRange(spec) {
    const out = new Set();
    (spec || '').split(',').forEach((raw) => {
      const t = raw.trim().toUpperCase();
      if (!t) return;
      let m = t.match(/^([2-9TJQKA])\1-([2-9TJQKA])\2$/);
      if (m) {
        const a = RANKS.indexOf(m[1]), b = RANKS.indexOf(m[2]);
        for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.add(RANKS[i] + RANKS[i]);
        return;
      }
      m = t.match(/^([2-9TJQKA])\1(\+)?$/);
      if (m) {
        const a = RANKS.indexOf(m[1]);
        for (let i = a; i < 13; i++) { out.add(RANKS[i] + RANKS[i]); if (!m[2]) break; }
        return;
      }
      m = t.match(/^([2-9TJQKA])([2-9TJQKA])([SO])-([2-9TJQKA])([2-9TJQKA])\3$/);
      if (m) {
        const a = RANKS.indexOf(m[2]), b = RANKS.indexOf(m[5]);
        for (let i = Math.min(a, b); i <= Math.max(a, b); i++) {
          if (RANKS[i] !== m[1]) out.add(m[1] + RANKS[i] + (m[3] === 'S' ? 's' : 'o'));
        }
        return;
      }
      m = t.match(/^([2-9TJQKA])([2-9TJQKA])([SO])?(\+)?$/);
      if (m) {
        const hi = m[1], lo = m[2], sx = m[3], plus = !!m[4];
        if (hi === lo) { out.add(hi + hi); return; }
        const from = RANKS.indexOf(lo);
        const to = plus ? RANKS.indexOf(hi) : from + 1;
        for (let k = from; k < to; k++) {
          if (RANKS[k] === hi) continue;
          if (sx === 'S') out.add(hi + RANKS[k] + 's');
          else if (sx === 'O') out.add(hi + RANKS[k] + 'o');
          else { out.add(hi + RANKS[k] + 's'); out.add(hi + RANKS[k] + 'o'); }
        }
      }
    });
    return out;
  }

  const V2_OPEN = {};
  const V2_CALL = {};
  Object.keys(V2_SPEC).forEach((k) => { V2_OPEN[k] = expandRange(V2_SPEC[k]); });
  Object.keys(V2_CALL_SPEC).forEach((k) => { V2_CALL[k] = expandRange(V2_CALL_SPEC[k]); });
  const V2_3BET = expandRange(V2_3BET_SPEC);
  const V2_VS_3BET = expandRange(V2_VS_3BET_SPEC);
  const V2_VS_4BET = expandRange(V2_VS_4BET_SPEC);

  function boardTexture(board) {
    const b = board || [];
    if (b.length < 3) return { label: '翻牌前', paired: false, monotone: false, twoTone: false, connected: false, trips: false, tripsRank: 0 };
    const rc = {}, sc = {};
    b.forEach((c) => {
      const r = rk(c); rc[r] = (rc[r] || 0) + 1;
      const s = st(c); sc[s] = (sc[s] || 0) + 1;
    });
    const counts = Object.keys(rc).map((k) => rc[k]);
    const paired = counts.some((n) => n >= 2);
    // 公牌三条：牌面自己就构成三条（如 QQQ98）。此时所有人共享三条，
    // 顺子/同花已无法胜出，牌力排序被抬高 —— 必须单独识别。
    const tripsRank = Number(Object.keys(rc).filter((k) => rc[k] >= 3)[0] || 0);
    const trips = tripsRank > 0;
    const maxSuit = Math.max.apply(null, Object.keys(sc).map((k) => sc[k]));
    const monotone = maxSuit >= 3;
    const twoTone = maxSuit === 2;
    const ranks = Object.keys(rc).map(Number).sort((a, b2) => a - b2);
    let connected = false;
    for (let i = 0; i < ranks.length - 1; i++) if (ranks[i + 1] - ranks[i] <= 2) connected = true;
    if (ranks.indexOf(14) >= 0 && ranks.indexOf(2) >= 0) connected = true;
    let label = '干燥面';
    if (trips) label = monotone ? '公牌三条·三同花' : '公牌三条';
    else if (paired) label = monotone ? '对子面·三同花' : '对子面';
    else if (monotone) label = '三同花';
    else if (twoTone) label = '双同花';
    else if (connected) label = '连张面';
    return { label, paired, monotone, twoTone, connected, trips, tripsRank };
  }

  // 再补一张就能成顺子的「点数」
  function straightCompleters(ranks) {
    const has = new Set(ranks);
    const out = [];
    for (let r = 2; r <= 14; r++) {
      if (has.has(r)) continue;
      const t = new Set(has); t.add(r);
      if (t.has(14)) t.add(1);
      for (let start = 1; start <= 10; start++) {
        let ok = true;
        for (let k = 0; k < 5; k++) if (!t.has(start + k)) { ok = false; break; }
        if (ok) { out.push(r); break; }
      }
    }
    return out;
  }

  function drawInfo(hole, board) {
    const b = board || [];
    const cards = hole.concat(b);
    const res = { flushDraw: false, backdoorFlush: false, straightDraw: false, oesd: false, gutshot: false, outs: 0, labels: [] };

    const sc = {};
    cards.forEach((c) => { const s = st(c); sc[s] = (sc[s] || 0) + 1; });
    res.flushDraw = Object.keys(sc).some(
      (s) => sc[s] === 4 && hole.some((c) => st(c) === Number(s))
    );
    res.backdoorFlush = !res.flushDraw && Object.keys(sc).some(
      (s) => sc[s] === 3 && hole.some((c) => st(c) === Number(s))
    );

    if (b.length >= 3 && b.length < 5) {
      const made = P.handName(P.score7(cards));
      const madeStraight = made === '顺子' || made === '同花顺';
      if (!madeStraight) {
        const comp = straightCompleters(cards.map(rk));
        if (comp.length === 1) { res.gutshot = true; res.straightDraw = true; }
        else if (comp.length >= 2) { res.oesd = true; res.straightDraw = true; }
      }
    }

    if (res.flushDraw) res.labels.push('同花听牌');
    if (res.oesd) res.labels.push('两端顺');
    else if (res.gutshot) res.labels.push('卡顺');
    if (res.backdoorFlush) res.labels.push('后门同花');

    if (res.flushDraw && res.straightDraw) res.outs = 12;
    else if (res.flushDraw) res.outs = 9;
    else if (res.oesd) res.outs = 8;
    else if (res.gutshot) res.outs = 4;
    return res;
  }

  // 对手范围假设（下限百分位；0.80 = 只取最强 20% 的手牌）
  function buildOppSpec(G, opps) {
    const preflop = (G.community || []).length === 0;
    const bb = P.limits.bb;
    const raised = G.currentBet > bb;
    return opps.map((o) => {
      // 若引擎已根据对手实际行动收窄了范围（rangeFloor），优先使用它。
      // 否则教学会以为「已经两次加注的对手」还是顶45%，把牌力估得过于乐观。
      const known = Number(o.rangeFloor) || 0;
      const triesFor = (floor) => (floor >= 0.80 ? 2 : 1);
      if (preflop) {
        if (known > 0) return { floor: known, tries: triesFor(known) };
        if (raised && o.bet >= G.currentBet) return { floor: 0.80, tries: 2 };  // 加注者 ≈ top 20%
        if (raised) return { floor: 0.55, tries: 2 };                            // 已跟注 ≈ top 45%
        if (o.bet > 0) return { floor: 0.40, tries: 1 };                         // 盲注/溜入 ≈ top 60%
        return { floor: 0.25, tries: 1 };                                       // 未行动 ≈ top 75%
      }
      // 翻后：本轮下注/加注过 → 继续收窄；纯过牌 → 维持已知下限但不能低于 0.30
      const aggro = Number(o.postAggro) || 0;
      let floor;
      if (o.bet > 0 || aggro > 0) {
        floor = Math.max(known, aggro >= 2 ? 0.83 : 0.70);
      } else {
        floor = Math.max(known, 0.30);
      }
      return { floor: Math.min(0.92, floor), tries: triesFor(floor) };
    });
  }

  function rangeText(oppSpec) {
    const preflop = oppSpec.__preflop;
    return oppSpec
      .map((s) => 'top ' + Math.round((1 - s.floor) * 100) + '%')
      .join(' / ');
  }

  function analyze(G) {
    const hero = G.players && G.players[0];
    if (!hero || !Array.isArray(hero.hole) || hero.hole.length !== 2) return null;
    const opps = liveOpponents(G);
    if (!opps.length) return null;

    const board = G.community || [];
    const nOpp = opps.length;
    const toCall = Math.max(0, G.currentBet - hero.bet);
    const pot = Math.max(0, G.pot);
    const potOdds = toCall > 0 ? toCall / (pot + toCall) : 0;

    const oppSpec = buildOppSpec(G, opps);
    // 迭代次数与耗时近似线性。2500/2000 次的抽样误差约 ±1%，
    // 但决策是否翻转只取决于「权益离底池赔率多远」—— 所以这里加阈值带补算：
    // 结果落在赔率附近 2pp 就补到 6000，否则保持低价。
    const baseIters = board.length ? 2500 : 2000;
    const adp = P.estimateEquityAdaptive
      ? P.estimateEquityAdaptive(hero.hole, board, oppSpec, baseIters, [potOdds])
      : { eq: P.estimateEquityRange(hero.hole, board, oppSpec, baseIters), iters: baseIters };
    const iters = adp.iters;
    const eq = adp.eq;

    const maxTarget = hero.bet + hero.stack;
    const minTarget = toCall > 0
      ? Math.min(Math.max(G.currentBet + G.minRaise, hero.bet + toCall), maxTarget)
      : Math.min(Math.max(P.limits.bb, G.minRaise), maxTarget);

    const effStack = Math.min(hero.stack + hero.bet, Math.max.apply(null, opps.map((o) => o.stack + o.bet)));
    const spr = pot > 0 ? effStack / pot : 99;
    const pos = (G.posLabels && G.posLabels[hero.id]) || '';
    const tex = boardTexture(board);
    const draw = drawInfo(hero.hole, board);
    const madeName = board.length >= 3 ? P.handName(P.score7(hero.hole.concat(board))) : '';
    const evCall = toCall > 0 ? eq * (pot + toCall) - toCall : 0;
    const preflop = board.length === 0;

    let rec;
    if (preflop) {
      const cls = handClass(hero.hole);
      const raised = G.currentBet > P.limits.bb;
      const pfRaises = G.pfRaises || 0;            // 0 无人加注 / 2 面对 3bet / 3 面对 4bet
      const heroRaised = hero.bet > P.limits.bb;   // 我已经加注过
      const limpers = (G.players || []).filter(
        (o) => !o.human && !o.folded && o.bet > 0 && o.bet < G.currentBet
      ).length;
      const openSet = V2_OPEN[pos] || V2_OPEN['中间 MP'];
      const callSet = V2_CALL[pos] || V2_CALL['中间 MP'];
      const pctOf = V2_PCT[pos] || V2_PCT['中间 MP'];

      if (!raised) {
        if (openSet.has(cls)) {
          const target = fitTarget(P.limits.bb * (2.5 + 0.5 * limpers), minTarget, maxTarget);
          const lp = limpers ? L('limpersSuffix', limpers) : '';
          rec = {
            action: target >= maxTarget ? 'allin' : 'raise',
            amount: target,
            title: target >= maxTarget ? L('allin', target) : L('raiseOpen', target, lp),
            chart: L('cOpenIn', pctOf, tp(pos), cls)
          };
        } else if (toCall === 0) {
          rec = { action: 'check', amount: 0, title: L('checkFree'),
            chart: L('cOpenOut', cls, tp(pos), pctOf) };
        } else {
          rec = { action: 'fold', amount: 0, title: L('foldOutRange'),
            chart: L('cOpenOut', cls, tp(pos), pctOf) };
        }
      } else if (heroRaised && pfRaises >= 3) {
        // 面对 4bet+：只留 QQ+/AK
        if (V2_VS_4BET.has(cls)) {
          rec = {
            action: toCall >= hero.stack ? 'allin' : 'call',
            amount: toCall,
            title: (toCall >= hero.stack ? L('allinCall', toCall) : L('callAmt', toCall)) + L('vs4bet'),
            chart: L('c4betIn', cls)
          };
        } else {
          rec = { action: 'fold', amount: 0, title: L('foldVs4bet'),
            chart: L('c4betOut', cls) };
        }
      } else if (heroRaised) {
        // 面对 3bet：QQ+/JJ/TT/AQs/AK 继续
        if (V2_VS_3BET.has(cls)) {
          rec = {
            action: toCall >= hero.stack ? 'allin' : 'call',
            amount: toCall,
            title: (toCall >= hero.stack ? L('allinCall', toCall) : L('callAmt', toCall)) + L('vs3bet'),
            chart: L('cVs3bet', cls)
          };
        } else {
          rec = { action: 'fold', amount: 0, title: L('foldVs3bet'),
            chart: L('cVs3betOut') };
        }
      } else if (V2_3BET.has(cls)) {
        const target = fitTarget(G.currentBet * 3, minTarget, maxTarget);
        rec = {
          action: target >= maxTarget ? 'allin' : 'raise',
          amount: target,
          title: target >= maxTarget ? L('allin', target) : L('threebetTo', target),
          chart: L('c3bet', cls)
        };
      } else if (pos !== '小盲 SB' && callSet.has(cls)) {
        rec = {
          action: toCall >= hero.stack ? 'allin' : 'call',
          amount: toCall,
          title: toCall >= hero.stack ? L('allinCall', toCall) : L('callAmt', toCall),
          chart: L('cCall', tp(pos), cls)
        };
      } else {
        rec = {
          action: 'fold', amount: 0,
          title: pos === '小盲 SB' ? L('foldSB') : L('foldCallRate'),
          chart: pos === '小盲 SB' ? L('cSBNoLimp') : L('cCallOut', cls)
        };
      }
    } else {
      const need = potOdds;
      if (toCall === 0) {
        // v2：干燥面用 33% 小尺度，湿润面 60–66%；不再全部半池以上
        const wet = tex.monotone || tex.twoTone || tex.connected;
        const small = wet ? 0 : 0.33;
        let frac = 0, why = '';
        if (eq >= 0.70) { frac = wet ? 0.66 : 0.33; why = L('cValueStrong'); }
        else if (eq >= 0.55) { frac = wet ? 0.6 : 0.33; why = L('cValue'); }
        else if (eq >= 0.45 && (draw.outs >= 6 || nOpp === 1)) {
          frac = wet ? 0.5 : (small || 0.33);
          why = draw.outs >= 6 ? L('cSemiBluff') : L('cThinValue');
        }
        if (frac > 0) {
          const target = fitTarget(pot * frac, Math.max(minTarget, P.limits.bb), maxTarget);
          const fracLabel = frac <= 0.35 ? '1/3' : frac >= 0.64 ? '2/3' : frac >= 0.55 ? '60%' : '1/2';
          rec = {
            action: target >= maxTarget ? 'allin' : 'bet',
            amount: target,
            title: target >= maxTarget ? L('allin', target) : L('betTo', target, fracLabel),
            chart: why + ' · ' + tp(tex.label)
          };
        } else {
          rec = { action: 'check', amount: 0, title: L('checkPot'), chart: L('cEqLow', pc(eq)) };
        }
      } else if (eq >= need + 0.15 && eq >= 0.55) {
        const target = fitTarget(Math.max(G.currentBet * 2.5, G.currentBet + pot * 0.75), minTarget, maxTarget);
        rec = {
          action: target >= maxTarget ? 'allin' : 'raise',
          amount: target,
          title: target >= maxTarget ? L('allin', target) : (L('raiseTo', target) + L('valueSuffix')),
          chart: L('cEqHigh', pc(eq), pc(need))
        };
      } else if (eq >= need + 0.03) {
        rec = {
          action: toCall >= hero.stack - 1e-9 ? 'allin' : 'call',
          amount: toCall,
          title: toCall >= hero.stack - 1e-9 ? L('allinCall', toCall) : L('callAmt', toCall),
          chart: L('cEqOver', pc(eq), pc(need), (evCall >= 0 ? '+' : '') + Math.round(evCall))
        };
      } else if (eq >= need - 0.02 && draw.outs >= 8 && spr >= 2) {
        rec = {
          action: 'call',
          amount: toCall,
          title: L('callAmt', toCall) + L('drawSuffix'),
          chart: L('cDrawOdds', pc(need - eq), draw.outs)
        };
      } else {
        rec = {
          action: 'fold',
          amount: 0,
          title: L('foldEq', pc(eq), pc(need)),
          chart: L('cFoldEV', (evCall >= 0 ? '+' : '') + Math.round(evCall))
        };
      }
    }

    if (preflop) {
      const pctNow = V2_PCT[pos] || V2_PCT['中间 MP'];
      rec.nums = L('nPreflop', handClass(hero.hole), tp(pos), pctNow, pc(eq), nOpp);
    } else if (toCall > 0) {
      rec.nums = L('nCall', pc(eq), pc(potOdds), (evCall >= 0 ? '+' : '') + Math.round(evCall));
    } else {
      rec.nums = L('nBet', pc(eq), pot, (spr >= 99 ? '—' : spr.toFixed(1)));
    }

    const reasons = [];
    if (pos) reasons.push(L('rPos', tp(pos)));
    if (madeName) reasons.push(L('rMade', tp(madeName)));
    if (draw.labels.length) reasons.push(L('rDraw', draw.labels.map(tp).join(' + '), draw.outs));
    reasons.push(L('rPot', pot, toCall) + (toCall > 0 ? L('rOdds', pc(potOdds)) : L('rNoCall')));
    reasons.push(L('rOpp', nOpp, (spr >= 99 ? '—' : spr.toFixed(1))));
    if (!preflop) reasons.push(L('rTex', tp(tex.label)));

    const risks = [];
    if (toCall > 0 && rec.action === 'call' && eq - potOdds < 0.05) risks.push(L('kThinCall'));
    if ((rec.action === 'raise' || rec.action === 'bet' || rec.action === 'allin') && eq < 0.62) risks.push(L('kMidAllin'));
    if (draw.outs >= 8 && rec.action === 'call') risks.push(L('kDrawPay'));
    if (nOpp >= 3) risks.push(L('kMultiway'));
    if (!risks.length) risks.push(L('kDefault'));

    const assumptions = [
      L('aRange', oppSpec.map((s) => 'top ' + Math.round((1 - s.floor) * 100) + '%').join(' / ')),
      L('aMC', iters),
      L('aEV')
    ];
    if (!preflop) assumptions.push(L('aPost'));
    else assumptions.push('翻前建议来自 v2 位置范围表（14.6/18.6/26.4/40.0/34.5/45.1%），不单看权益');

    return {
      action: rec.action,
      amount: rec.amount,
      title: rec.title,
      chart: rec.chart,
      equity: eq,
      potOdds: potOdds,
      evCall: evCall,
      toCall: toCall,
      pot: pot,
      nOpp: nOpp,
      spr: spr,
      pos: pos,
      tex: tex,
      draw: draw,
      madeName: madeName,
      reasons: reasons,
      risks: risks,
      assumptions: assumptions,
      iters: iters,
      nums: rec.nums
    };
  }

  // node 测试入口
  if (typeof window !== 'undefined') {
    window.__coach = {
      analyze: analyze,
      buildOppSpec: buildOppSpec,
      drawInfo: drawInfo,
      boardTexture: boardTexture,
      handClass: handClass,
      expandRange: expandRange,
      V2_OPEN: V2_OPEN,
      V2_CALL: V2_CALL,
      V2_3BET: V2_3BET,
      V2_VS_3BET: V2_VS_3BET,
      V2_VS_4BET: V2_VS_4BET
    };
  }
  if (typeof document === 'undefined') return;

  /* ---------------- 教学模式开关（默认关，状态持久化） ---------------- */
  const MODE_KEY = 'poker.coach.mode.v1';
  const ONB_KEY = 'poker.coach.onboard.v1';
  let coachEnabled = false;
  try { coachEnabled = localStorage.getItem(MODE_KEY) === '1'; } catch (e) {}

  /* ---------------- 界面 ---------------- */

  const CSS = [
    '.coachBar{position:fixed;left:8px;right:8px;top:calc(env(safe-area-inset-top,0px) + 56px);max-width:620px;margin:0 auto;z-index:70;',
    'background:rgba(10,22,18,.93);color:#eaf5ef;border:1px solid rgba(255,255,255,.16);border-radius:12px;',
    'padding:8px 10px;font:13px/1.45 -apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans SC",sans-serif;',
    'box-shadow:0 8px 26px rgba(0,0,0,.4);}',
    'html.light .coachBar{background:rgba(255,255,255,.96);color:#16261f;border-color:rgba(0,0,0,.14);box-shadow:0 8px 22px rgba(0,0,0,.18);}',
    '.coachBar[hidden]{display:none!important;}',
    '.coachHead{display:flex;align-items:center;gap:6px;}',
    '.coachHead .coachIcon{font-size:14px;}',
    '.coachTitle{font-weight:700;flex:1;min-width:0;overflow-wrap:anywhere;word-break:break-word;line-height:1.35;}',
    '.coachBtn{background:transparent;border:1px solid rgba(128,128,128,.45);color:inherit;border-radius:8px;padding:2px 7px;font-size:12px;line-height:1.3;white-space:nowrap;flex:none;}',
    '.coachNums{margin-top:2px;font-size:12px;opacity:.9;overflow-wrap:anywhere;line-height:1.4;}',
    '.coachNums b{font-variant-numeric:tabular-nums;}',
    '.coachDetail{margin-top:6px;padding-top:6px;border-top:1px dashed rgba(128,128,128,.35);font-size:12px;max-height:34vh;overflow:auto;}',
    '.coachDetail p{margin:3px 0;overflow-wrap:anywhere;}',
    '.coachDetail .coachK{opacity:.65;margin-right:4px;}',
    // 窄屏/长语言（德、葡、法）自动缩字号，避免提示条撑高遮住牌桌
    '@media (max-width:400px){.coachBar{font-size:12px;}.coachTitle{font-size:12.5px;}.coachNums{font-size:11px;}}',
    '@media (max-width:340px){.coachBar{font-size:11px;}.coachTitle{font-size:11.5px;}.coachNums{font-size:10px;}.coachDetail{font-size:11px;}}',
    // 超长标题自动降到两行后省略，保证不压住行动按钮
    '.coachTitle.clamp{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}',
    '.coachBad{color:#ff9b8f;}',
    '.coachAct-bet,.coachAct-raise,.coachAct-allin{color:#7ee2a8;}',
    '.coachAct-call{color:#8fc7ff;}',
    '.coachAct-fold{color:#ffb3a8;}',
    '.coachAct-check{color:#e3d59a;}',
    '#btnFold.coachPick{outline:2px solid #ff8a7a;outline-offset:2px;}',
    '#btnCall.coachPick{outline:2px solid #7bc4ff;outline-offset:2px;}',
    '#btnRaise.coachPick{outline:2px solid #6fe0a2;outline-offset:2px;}',
    '.coachOnb{position:fixed;top:calc(env(safe-area-inset-top,0px) + 52px);right:10px;left:10px;max-width:340px;margin-left:auto;z-index:120;',
    'background:rgba(10,22,18,.95);color:#eaf5ef;border:1px solid rgba(126,226,168,.5);border-radius:12px;',
    'padding:10px 12px;font:13px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans SC",sans-serif;',
    'box-shadow:0 10px 30px rgba(0,0,0,.5);}',
    'html.light .coachOnb{background:rgba(255,255,255,.97);color:#16261f;}',
    '.coachOnb h4{margin:0 0 4px;font-size:13px;overflow-wrap:anywhere;}',
    '.coachOnb p{margin:0 0 8px;opacity:.92;overflow-wrap:anywhere;}',
    '.coachOnb button{background:#2ea36b;color:#fff;border:0;border-radius:8px;padding:4px 12px;font-size:12px;cursor:pointer;}',
    '.coachPulse{animation:coachPulseK 1.6s ease-out infinite;border-radius:10px;}',
    '@keyframes coachPulseK{0%{box-shadow:0 0 0 0 rgba(126,226,168,.65)}70%{box-shadow:0 0 0 12px rgba(126,226,168,0)}100%{box-shadow:0 0 0 0 rgba(126,226,168,0)}}',
    '.menuItem.coachNew{outline:2px solid rgba(126,226,168,.85);outline-offset:-2px;border-radius:8px;}'
  ].join('');

  let bar, titleEl, numsEl, detailEl, moreBtn, lastSig = '', rec = null, hiddenFor = '';

  function injectCSS() {
    const s = document.createElement('style');
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  function ensureUI() {
    if (bar) return;
    injectCSS();
    bar = document.createElement('div');
    bar.id = 'coachBar';
    bar.className = 'coachBar';
    bar.setAttribute('data-no-i18n', '1');   // 教练提示不参与语言包替换，避免中英混排
    bar.hidden = true;
    bar.innerHTML =
      '<div class="coachHead">' +
      '<span class="coachIcon">💡</span>' +
      '<span class="coachTitle" id="coachTitle"></span>' +
      '<button class="coachBtn" id="coachMore">' + L('uiMore') + '</button>' +
      '<button class="coachBtn" id="coachClose">×</button>' +
      '</div>' +
      '<div class="coachNums" id="coachNums"></div>' +
      '<div class="coachDetail" id="coachDetail" hidden></div>';
    document.body.appendChild(bar);
    titleEl = document.getElementById('coachTitle');
    numsEl = document.getElementById('coachNums');
    detailEl = document.getElementById('coachDetail');
    moreBtn = document.getElementById('coachMore');
    moreBtn.addEventListener('click', () => {
      detailEl.hidden = !detailEl.hidden;
      moreBtn.textContent = detailEl.hidden ? L('uiMore') : L('uiLess');
    });
    document.getElementById('coachClose').addEventListener('click', () => {
      hiddenFor = lastSig;
      bar.hidden = true;
    });
  }

  function clearPick() {
    ['btnFold', 'btnCall', 'btnRaise'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.classList.remove('coachPick');
    });
  }

  function pickButton(action, rec) {
    clearPick();
    let id = '';
    if (action === 'fold') id = 'btnFold';
    else if (action === 'check' || action === 'call') id = 'btnCall';
    // 全下跟注：额度恰好等于需要跟注额时，它是个跟注而不是加注
    else if (action === 'allin' && rec && Number(rec.amount) <= Number(rec.toCall) + 0.5) id = 'btnCall';
    else id = 'btnRaise';
    const el = document.getElementById(id);
    if (!el) return;
    // 目标按钮被禁用（如筹码不足、无法加注）时，只能落到「跟注/过牌」上
    if (el.disabled && action !== 'fold') {
      const callBtn = document.getElementById('btnCall');
      if (callBtn && !callBtn.disabled) { callBtn.classList.add('coachPick'); return; }
    }
    el.classList.add('coachPick');
  }

  // 把教学建议的下注/加注额度写进滑块：滑块是主按钮数额的唯一来源，
  // 这里只覆盖默认值，用户之后仍可拖动或点快捷尺度覆盖。
  function applyAdviceAmount(r) {
    if (!r || (r.action !== 'raise' && r.action !== 'bet' && r.action !== 'allin')) return;
    const amt = Number(r.amount);
    if (!isFinite(amt) || amt <= 0) return;
    // 全下跟注：额度就是跟注额，滑块加注额无意义
    if (r.action === 'allin' && amt <= Number(r.toCall) + 0.5) return;
    const slider = document.getElementById('slider');
    if (!slider || slider.disabled) return;
    const min = Number(slider.min), max = Number(slider.max);
    if (!isFinite(min) || !isFinite(max)) return;
    const v = Math.min(max, Math.max(min, Math.round(amt)));
    if (String(slider.value) === String(v)) return;
    slider.value = v;
    if (typeof slider.oninput === 'function') slider.oninput();
  }

  function render(r) {
    ensureUI();
    if (hiddenFor === lastSig) return;
    titleEl.className = 'coachTitle coachAct-' + r.action;
    titleEl.textContent = L('uiAdvice', r.title);
    numsEl.textContent = r.nums || ('权益 ' + pc(r.equity));

    let html = '';
    html += '<p><span class="coachK">' + L('uiBasis') + '</span>' + r.chart + '</p>';
    html += '<p><span class="coachK">' + L('uiReason') + '</span>' + r.reasons.join('；') + '</p>';
    html += '<p class="coachBad"><span class="coachK">' + L('uiRisk') + '</span>' + r.risks.join(' ') + '</p>';
    html += '<p><span class="coachK">' + L('uiAssume') + '</span>' + r.assumptions.join('；') + '</p>';
    detailEl.innerHTML = html;
    bar.hidden = false;
    pickButton(r.action, r);
    applyAdviceAmount(r);
  }

  function hide() {
    if (bar) bar.hidden = true;
    clearPick();
  }

  function sigOf(G) {
    const ps = (G.players || [])
      .map((p) => (p.folded ? 'f' : 'a') + Math.round(p.bet || 0))
      .join(',');
    const hero = G.players && G.players[0];
    return [G.handNo, (G.community || []).length, Math.round(G.pot || 0),
      Math.round(G.currentBet || 0), hero ? Math.round(hero.bet || 0) : 0, ps].join('|');
  }

  // 计算延后到界面绘制完之后再跑：
  // 原来 tick 里同步跑蒙特卡洛，正好与牌桌 render 抢主线程，行动那一瞬会卡。
  let pendingTimer = null;
  function scheduleAnalyze(G, sig) {
    if (pendingTimer) return;   // 已排队，不重复排
    const run = () => {
      pendingTimer = null;
      // 排队期间局势可能又变了，重新校验
      const now = window.__poker && window.__poker.game;
      if (!now || now !== G || sigOf(now) !== sig) return;
      try {
        const r = analyze(now);
        if (!r) { hide(); return; }
        rec = r;
        render(r);
      } catch (e) {
        hide();
        if (window.console && console.warn) console.warn('coach analyze failed', e);
      }
    };
    // 双 rAF 保证本轮样式/布局已完成，再用 setTimeout 让出一次任务
    if (window.requestAnimationFrame) {
      requestAnimationFrame(() => { requestAnimationFrame(() => setTimeout(run, 0)); });
    } else {
      setTimeout(run, 0);
    }
  }

  function tick() {
    if (!coachEnabled) { lastSig = ''; hiddenFor = ''; hide(); return; }
    // 任何弹层打开时（盲注设置、结算、成就等）不显示教练条，避免盖在弹层上面
    const ov = document.getElementById('overlay');
    if (ov && ov.classList.contains('show')) { lastSig = ''; hide(); return; }
    const G = window.__poker && window.__poker.game;
    const ctl = document.getElementById('controls');
    if (!G || !ctl) return;
    const humanTurn = G.turnId === 0 && !ctl.classList.contains('idle');
    if (!humanTurn) { lastSig = ''; hiddenFor = ''; hide(); return; }

    const sig = sigOf(G);
    if (sig === lastSig) return;
    lastSig = sig;
    scheduleAnalyze(G, sig);
  }

  if (window.__coach) window.__coach.tick = tick;

  /* ---------------- 开关与新手提示 ---------------- */

  let toggleEm = null;
  let toggleLabel = null;
  let lastLangSeen = null;
  // 动态生成的文字不会被 i18n 的 DOM 遍历覆盖，这里显式翻译一次
  function T(s) {
    try { return (window.I18N && I18N.t) ? I18N.t(s) : s; } catch (e) { return s; }
  }
  function syncToggleLabel() {
    if (toggleEm) toggleEm.textContent = coachEnabled ? T('开') : T('关');
    if (toggleLabel) toggleLabel.textContent = T('教学模式');
  }

  // 把菜单里的「权益」项替换成「教学模式」开关；clone 会去掉 app.js 原有的点击逻辑
  function installToggle() {
    const item = document.querySelector('.menuItem[data-act="equity"]');
    if (!item || !item.parentNode) return null;
    const clone = item.cloneNode(true);
    clone.setAttribute('data-act', 'coach');
    clone.setAttribute('data-no-i18n', '1');
    const icon = clone.querySelector('i');
    if (icon) icon.textContent = '🎓';
    const label = clone.querySelector('span');
    toggleLabel = label;   // 保留引用，切语言时重新翻译（data-no-i18n 挡住了自动翻译）
    if (label) label.textContent = T('教学模式');
    let em = clone.querySelector('em');
    if (!em) { em = document.createElement('em'); clone.appendChild(em); }
    em.id = 'menuCoachCur';
    toggleEm = em;
    item.parentNode.replaceChild(clone, item);
    syncToggleLabel();
    clone.addEventListener('click', (e) => {
      e.stopPropagation();
      coachEnabled = !coachEnabled;
      try { localStorage.setItem(MODE_KEY, coachEnabled ? '1' : '0'); } catch (err) {}
      syncToggleLabel();
      clone.classList.remove('coachNew');
      lastSig = ''; hiddenFor = '';   // 状态切换后立即重算/隐藏
      if (!coachEnabled) hide();
    });
    return clone;
  }

  // 每次出新包（脚本 v= 时间戳变化）提示一次，之后不再提示
  function buildStamp() {
    const hit = Array.from(document.querySelectorAll('script[src]'))
      .map((x) => (x.src.match(/[?&]v=(\d+)/) || [])[1])
      .find(Boolean);
    return hit || 'dev';
  }

  function maybeOnboard(toggleItem) {
    const stamp = buildStamp();
    let seen = null;
    try { seen = localStorage.getItem(ONB_KEY); } catch (e) {}
    if (seen === stamp) return;
    ensureUI();
    const menuBtn = document.getElementById('btnMenu');
    if (menuBtn) menuBtn.classList.add('coachPulse');
    if (toggleItem) toggleItem.classList.add('coachNew');
    const tip = document.createElement('div');
    tip.className = 'coachOnb';
    tip.setAttribute('data-no-i18n', '1');
    tip.innerHTML =
      '<h4>🎓 ' + L('obTitle') + '</h4>' +
      '<p>' + L('obBody') + '</p>' +
      '<button id="coachOnbOk">' + L('obOk') + '</button>';
    document.body.appendChild(tip);
    tip.querySelector('#coachOnbOk').addEventListener('click', () => {
      try { localStorage.setItem(ONB_KEY, stamp); } catch (e) {}
      if (menuBtn) menuBtn.classList.remove('coachPulse');
      if (toggleItem) toggleItem.classList.remove('coachNew');
      tip.remove();
    });
  }

  function init() {
    const toggleItem = installToggle();
    maybeOnboard(toggleItem);
    setInterval(tick, 250);
    // 语言切换后重新翻译菜单项与教练条（后者靠清空 sig 触发重算）
    lastLangSeen = (window.I18N && I18N.lang) || 'zh';
    setInterval(() => {
      const cur = (window.I18N && I18N.lang) || 'zh';
      if (cur === lastLangSeen) return;
      lastLangSeen = cur;
      syncToggleLabel();
      lastSig = ''; hiddenFor = '';
      if (!coachEnabled) hide();
    }, 400);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
