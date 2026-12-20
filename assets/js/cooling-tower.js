(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);

  // ---- 湿り空気と水の物性（Kröger 2004, Appendix A）。温度は K、圧力は Pa、エンタルピーは J/kg ----
  const IFGWO = 2.501598e6;   // 0 °C の水の蒸発潜熱 [J/kg]
  const RA = 287.08;          // 乾き空気の気体定数 [J/(kg·K)]

  function psat(T) {
    const z = 10.79586 * (1 - 273.16 / T) + 5.02808 * Math.log10(273.16 / T)
      + 1.50474e-4 * (1 - Math.pow(10, -8.29692 * (T / 273.16 - 1)))
      + 4.2873e-4 * (Math.pow(10, 4.76955 * (1 - 273.16 / T)) - 1) + 2.786118312;
    return Math.pow(10, z);
  }
  const cpa = (T) => 1.045356e3 - 3.161783e-1 * T + 7.083814e-4 * T * T - 2.705209e-7 * T * T * T;
  const cpv = (T) => 1.3605e3 + 2.31334 * T - 2.46784e-10 * Math.pow(T, 5) + 5.91332e-13 * Math.pow(T, 6);
  const cpw = (T) => 8.15599e3 - 2.80627e1 * T + 5.11283e-2 * T * T - 2.17582e-13 * Math.pow(T, 6);
  const ifgw = (T) => 3.4831814e6 - 5.8627703e3 * T + 12.139568 * T * T - 1.40290431e-2 * T * T * T;
  const rhoW = (T) => 1 / (1.49343e-3 - 3.7164e-6 * T + 7.09782e-9 * T * T - 1.90321e-20 * Math.pow(T, 6));

  const wFromPv = (pv, p) => 0.62509 * pv / (p - 1.005 * pv);
  const wsat = (T, p) => wFromPv(psat(T), p);
  const wFromRh = (T, rh, p) => wFromPv(rh * psat(T), p);
  const pvFromW = (w, p) => w * p / (0.62509 + 1.005 * w);
  function wFromWb(T, Twb, p) {
    const d = 2501.6 + 1.8577 * (T - 273.15) - 4.184 * (Twb - 273.15);
    return (2501.6 - 2.3263 * (Twb - 273.15)) / d * wsat(Twb, p) - 1.00416 * (T - Twb) / d;
  }
  function wetBulb(T, w, p) {
    let lo = T - 80, hi = T;
    if (wFromWb(T, hi, p) < w) return NaN;
    for (let k = 0; k < 80; k++) {
      const m = (lo + hi) / 2;
      if (wFromWb(T, m, p) > w) hi = m; else lo = m;
    }
    return (lo + hi) / 2;
  }
  // 不飽和の湿り空気の比エンタルピー（乾き空気 1 kg あたり）
  function iMa(T, w) {
    const Tm = (T + 273.15) / 2, t = T - 273.15;
    return cpa(Tm) * t + w * (IFGWO + cpv(Tm) * t);
  }
  // 過飽和（霧を含む）空気の比エンタルピー
  function iSs(T, w, p) {
    const Tm = (T + 273.15) / 2, t = T - 273.15, ws = wsat(T, p);
    return cpa(Tm) * t + ws * (IFGWO + cpv(Tm) * t) + (w - ws) * cpw(Tm) * t;
  }
  function solveT(fn, target) {
    let lo = 150, hi = 450;
    for (let k = 0; k < 70; k++) {
      const m = (lo + hi) / 2;
      if (fn(m) > target) hi = m; else lo = m;
    }
    return (lo + hi) / 2;
  }
  // エンタルピーと絶対湿度から空気の温度を求め、飽和を超えているかを判定する
  function airState(i, w, p) {
    const T = solveT((t) => iMa(t, w), i);
    const ws = wsat(T, p);
    if (w <= ws) return { T, sat: false, wsa: ws };
    const Ts = solveT((t) => iSs(t, w, p), i);
    return { T: Ts, sat: true, wsa: wsat(Ts, p) };
  }
  // ルイス係数（Bosnjakovic）
  function lewis(wsw, w) {
    const r = (wsw + 0.622) / (w + 0.622);
    if (Math.abs(r - 1) < 1e-12) return Math.pow(0.865, 0.667);
    return Math.pow(0.865, 0.667) * (r - 1) / Math.log(r);
  }

  // Poppe 法の微分方程式（水温で微分。Kloppers 2003, Appendix B）。駆動力が 0 以下になったら null。
  // 比熱は (T + 273.15)/2 で評価する
  function derivs(Tw, w, i, mwma, p) {
    const tw = Tw - 273.15;
    const Tm = (Tw + 273.15) / 2;
    const cw = cpw(Tm);
    const wsw = wsat(Tw, p);
    const imasw = iMa(Tw, wsw);
    const iv = IFGWO + cpv(Tm) * tw;
    const a = airState(i, w, p);
    let den, dw;
    if (!a.sat) {
      const le = lewis(wsw, w);
      den = (imasw - i) + (le - 1) * (imasw - i - (wsw - w) * iv) - (wsw - w) * cw * tw;
      if (!(den > 0) || !(wsw > w)) return null;
      dw = cw * mwma * (wsw - w) / den;
    } else {
      const le = lewis(wsw, a.wsa);
      den = (imasw - i) + (le - 1) * (imasw - i - (wsw - a.wsa) * iv + (w - a.wsa) * cw * tw)
        + (w - wsw) * cw * tw;
      if (!(den > 0) || !(wsw > a.wsa)) return null;
      dw = cw * mwma * (wsw - a.wsa) / den;
    }
    const di = cw * mwma + cw * tw * dw;   // 水側のエネルギー収支
    return [dw, di, cw / den];
  }

  // 向流式。下（出口水温・入口空気）から上（入口水温）へ水温で積分し、出口空気の絶対湿度が合うまで繰り返す
  function poppe(mwi, ma, Twi, Two, Tai, wi, p) {
    const n = 50;
    const h = (Twi - Two) / n;
    const i0 = iMa(Tai, wi);
    let wo = wi;
    let res = null;
    for (let it = 0; it < 60; it++) {
      const f = (Tw, w, i) => derivs(Tw, w, i, mwi / ma - (wo - w), p);
      let w = wi, i = i0, me = 0, Tw = Two;
      for (let k = 0; k < n; k++) {
        const k1 = f(Tw, w, i); if (!k1) return { pinch: true };
        const k2 = f(Tw + h / 2, w + h / 2 * k1[0], i + h / 2 * k1[1]); if (!k2) return { pinch: true };
        const k3 = f(Tw + h / 2, w + h / 2 * k2[0], i + h / 2 * k2[1]); if (!k3) return { pinch: true };
        const k4 = f(Tw + h, w + h * k3[0], i + h * k3[1]); if (!k4) return { pinch: true };
        w += h / 6 * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]);
        i += h / 6 * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]);
        me += h / 6 * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]);
        Tw += h;
      }
      if (!isFinite(w) || !isFinite(i)) return null;
      const done = Math.abs(w - wo) < 1e-11;
      wo = w;
      res = { wo: w, io: i, me };
      if (done) { res.converged = true; break; }
    }
    if (!res || !res.converged) return null;
    const a = airState(res.io, res.wo, p);
    return { E: ma * (res.wo - wi), wo: res.wo, io: res.io, i0, me: res.me, Tao: a.T, sat: a.sat, wsa: a.wsa };
  }

  // 出口の空気が外気と混ざる途中で飽和を超えるか（白煙が見える条件）
  function plumeVisible(r, Tai, wi, p) {
    if (r.sat) return true;
    for (let k = 1; k < 40; k++) {
      const x = k / 40;
      const i = x * r.io + (1 - x) * r.i0;
      const w = x * r.wo + (1 - x) * wi;
      const T = solveT((t) => iMa(t, w), i);
      if (w > wsat(T, p)) return true;
    }
    return false;
  }

  const SUP_MAP = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻', '+': '' };
  const toSup = (s) => String(s).split('').map(c => SUP_MAP[c] !== undefined ? SUP_MAP[c] : c).join('');
  function fmtNum(v, sig = 4) {
    if (!isFinite(v)) return '-';
    const a = Math.abs(v);
    if (a === 0) return '0';
    if (a >= 1e5 || a < 1e-3) {
      const e = v.toExponential(sig - 1);
      const m = e.match(/^(-?\d+(?:\.\d+)?)e([+-]?\d+)$/);
      if (m) return `${m[1]}×10${toSup(m[2])}`;
      return e;
    }
    return Number(v.toPrecision(sig)).toString();
  }

  function val(id) { const el = $(id); return (el && el.value !== '') ? parseFloat(el.value) : NaN; }
  const isBlank = (id) => !$(id) || $(id).value === '';
  const setError = (m) => { const e = $('error'); e.textContent = m; e.style.display = 'block'; const ra = $('result-area'); if (ra) ra.innerHTML = '<div class="placeholder">入力値を見直して再度計算してください</div>'; };
  const clearError = () => { const e = $('error'); e.textContent = ''; e.style.display = 'none'; };
  const clearResult = () => { $('result-area').innerHTML = '<div class="placeholder">入力値を入れて「計算する」を押してください</div>'; };

  const DEFAULT_LG = 1.0;

  function updateHumidityLabel() {
    const kind = $('hum_kind').value;
    $('hum_label').innerHTML = kind === 'twb'
      ? '外気の湿球温度 <span class="sym">T<sub>wb</sub></span>'
      : '外気の相対湿度 <span class="sym">φ</span>';
    $('hum_unit').textContent = kind === 'twb' ? '°C' : '%';
    $('hum').placeholder = kind === 'twb' ? '例：27' : '例：60';
  }

  function calc() {
    clearError();
    const Lraw = val('L');
    const Twi_c = val('Twi');
    const Two_c = val('Two');
    const Ta_c = val('Ta');
    const humKind = $('hum_kind').value;
    const hum = val('hum');
    const Graw = val('G');
    const Pin = val('P');
    const N = val('N');

    if (!(isFinite(Lraw) && Lraw > 0)) return setError('循環水量を正の数値で入力してください。');
    if (!isFinite(Twi_c) || !isFinite(Two_c)) return setError('入口水温と出口水温を入力してください。');
    if (!isFinite(Ta_c)) return setError('外気温度を入力してください。');
    if (!isFinite(hum)) return setError(humKind === 'twb' ? '外気の湿球温度を入力してください。' : '外気の相対湿度を入力してください。');
    if (!isBlank('G') && !(isFinite(Graw) && Graw > 0)) return setError('風量は正の数値で入力してください。分からない場合は空欄にしてください。');
    if (!isBlank('P') && !(isFinite(Pin) && Pin >= 50 && Pin <= 110)) return setError('大気圧は 50〜110 kPaA の範囲で入力してください。空欄なら 101.325 kPaA で計算します。');
    if (!isBlank('N') && !(isFinite(N) && N > 1)) return setError('濃縮倍数は 1 より大きい値で入力してください。空欄なら補給水量を計算しません。');
    if (Twi_c <= Two_c) return setError('入口水温は出口水温より高くしてください。');
    if (Two_c < 1 || Twi_c > 70) return setError('水温は 1〜70 °C の範囲で入力してください。');
    if (Ta_c < -30 || Ta_c > 50) return setError('外気温度は −30〜50 °C の範囲で入力してください。');

    const p = isBlank('P') ? 101325 : Pin * 1000;
    const K = 273.15;
    const Tai = Ta_c + K, Twi = Twi_c + K, Two = Two_c + K;
    let wi, Twb_c, rh;
    if (humKind === 'twb') {
      if (hum > Ta_c) return setError('外気の湿球温度は外気温度以下にしてください。');
      wi = wFromWb(Tai, hum + K, p);
      if (!(wi > 0)) return setError('この湿球温度では空気中の水分が 0 以下になります。外気温度と湿球温度を見直してください。');
      Twb_c = hum;
      rh = pvFromW(wi, p) / psat(Tai);
    } else {
      if (!(hum > 0 && hum <= 100)) return setError('外気の相対湿度は 0 % より大きく 100 % 以下で入力してください。');
      rh = hum / 100;
      wi = wFromRh(Tai, rh, p);
      Twb_c = wetBulb(Tai, wi, p) - K;
    }
    if (!(wi > 0) || !isFinite(Twb_c)) return setError('外気の状態を計算できませんでした。外気温度と湿度を見直してください。');
    if (Two_c <= Twb_c) return setError(`出口水温は外気の湿球温度（${fmtNum(Twb_c)} °C）より高くしてください。冷却塔の水は湿球温度より低くは冷えません。`);

    const lUnit = $('L_unit').value;
    const mwi = lUnit === 'th' ? Lraw * 1000 / 3600
      : lUnit === 'Lmin' ? Lraw / 1000 / 60 * rhoW(Two)
        : Lraw / 3600 * rhoW(Two);   // m³/h
    const pvi = pvFromW(wi, p);
    const rhoDry = (p - pvi) / (RA * Tai);      // 外気の中の乾き空気の密度 [kg/m³]

    let ma, lgAssumed = false;
    if (!isBlank('G')) {
      const gUnit = $('G_unit').value;
      ma = gUnit === 'kgh' ? Graw / 3600 : gUnit === 'm3h' ? Graw / 3600 * rhoDry : Graw / 60 * rhoDry;
    } else {
      ma = mwi / DEFAULT_LG;
      lgAssumed = true;
    }
    if (!(ma > 0) || !isFinite(ma) || !isFinite(mwi)) return setError('流量の換算で数値範囲を超えました。入力値の桁を見直してください。');

    let r = poppe(mwi, ma, Twi, Two, Tai, wi, p);
    let lgRaised = false;
    if (r && r.pinch && lgAssumed) {
      // 空気が足りないと解けないので、仮定の風量を増やして解ける所を探す
      for (let k = 0; k < 12 && r && r.pinch; k++) {
        ma *= 1.25;
        r = poppe(mwi, ma, Twi, Two, Tai, wi, p);
      }
      lgRaised = true;
    }
    if (r && r.pinch) {
      return setError(lgAssumed
        ? '出口水温が外気の湿球温度に近すぎて計算できません。出口水温と外気の条件を見直してください。'
        : 'この風量では空気が足りず、出口水温まで冷やせません。風量か水温を見直してください。');
    }
    if (!r) return setError('計算が収束しませんでした。入力値を見直してください。');

    const E = r.E;                                         // kg/s
    const Tm = (Twi + Two) / 2;
    const Q = mwi * cpw(Tm) * (Twi - Two);                 // W
    const Ehb = Q / ifgw(Tm);                              // kg/s
    const ratio = E / Ehb;
    const LG = mwi / ma;
    const approach = Two_c - Twb_c;
    const rhOut = r.sat ? NaN : pvFromW(r.wo, p) / psat(r.Tao);
    const plume = plumeVisible(r, Tai, wi, p);
    if (![E, Q, Ehb, ratio, LG, r.Tao].every(isFinite) || !(E > 0)) return setError('計算結果が数値範囲を超えました。入力値を見直してください。');

    const Em3h = E * 3600 / 1000;
    const rows = [
      ['蒸発量（1日あたり）', `${fmtNum(Em3h * 24)} m³/d`],
      ['循環水量に対する割合', `${fmtNum(E / mwi * 100)} %`],
      ['熱負荷 <span class="sym">Q</span>', `${fmtNum(Q / 1000)} kW`],
      ['熱収支だけの見積もり <span class="sym">E<sub>Q</sub></span>', `${fmtNum(Ehb * 3600 / 1000)} m³/h`],
      ['見積もりに対する比 <span class="sym">E/E<sub>Q</sub></span>', `${fmtNum(ratio)}`],
      ['出口空気の温度 <span class="sym">T<sub>a,out</sub></span>', `${fmtNum(r.Tao - K)} °C`],
      ['出口空気の相対湿度', r.sat ? '100 %（霧を含む）' : `${fmtNum(rhOut * 100)} %`],
      [humKind === 'twb' ? '外気の相対湿度 <span class="sym">φ</span>' : '外気の湿球温度 <span class="sym">T<sub>wb</sub></span>',
        humKind === 'twb' ? `${fmtNum(rh * 100)} %` : `${fmtNum(Twb_c)} °C`],
      ['アプローチ（出口水温 − 湿球温度）', `${fmtNum(approach)} K`],
      ['水と空気の質量比 <span class="sym">L/G</span>', `${fmtNum(LG)}`],
    ];
    let water = '';
    if (!isBlank('N')) {
      const M = E * N / (N - 1), B = E / (N - 1);
      water = `<div class="result-detail-label">補給水とブロー</div>
        <table class="unit-table"><tbody>
          <tr><td>補給水量 <span class="sym">M</span></td><td class="num">${fmtNum(M * 3600 / 1000)} m³/h</td></tr>
          <tr><td>補給水量（1日あたり）</td><td class="num">${fmtNum(M * 3600 / 1000 * 24)} m³/d</td></tr>
          <tr><td>ブロー水量（飛散を含む） <span class="sym">B</span></td><td class="num">${fmtNum(B * 3600 / 1000)} m³/h</td></tr>
        </tbody></table>`;
    }
    const notes = [];
    if (lgAssumed && !lgRaised) notes.push('<div class="result-note">※ 風量が空欄なので L/G＝1.0 として計算しました。実際の風量との違いによる蒸発量の差は、多くの条件で数%以内です。</div>');
    if (lgRaised) notes.push(`<div class="result-note">※ 風量が空欄で、L/G＝1.0 では空気が足りないので、L/G＝${fmtNum(LG)} として計算しました。</div>`);
    if (ratio > 1) notes.push('<div class="result-note">※ 外気の熱でも水が蒸発するため、熱収支だけの見積もりより多くなります。</div>');
    if (plume) notes.push('<div class="result-note">※ 出口の空気が外気と混ざる途中で飽和を超えるので、白煙（霧）が見えやすい条件です。</div>');

    $('result-area').innerHTML = `
      <div class="result-target">蒸発量 <span class="sym">E</span></div>
      <div class="result-value-big">${fmtNum(Em3h)} <span class="unit">m³/h</span></div>
      <table class="unit-table"><tbody>
        ${rows.map(([k, v]) => `<tr><td>${k}</td><td class="num">${v}</td></tr>`).join('')}
      </tbody></table>
      ${water}
      <div class="result-meta">
        <div>Poppe 法（塔内の空気の温度と湿度の変化を追う計算）で求めた値です。</div>
        ${notes.join('')}
      </div>
    `;
  }

  function reset() {
    ['L', 'Twi', 'Two', 'Ta', 'hum', 'G', 'P', 'N'].forEach(id => { if ($(id)) $(id).value = ''; });
    clearError();
    clearResult();
  }

  // 検証用に計算の本体を公開する（画面の動作には使わない）
  window.CoolingTowerPoppe = { poppe, wFromWb, wFromRh, wsat, iMa, ifgw, cpw, rhoW, wetBulb };

  document.addEventListener('DOMContentLoaded', () => {
    $('hum_kind').addEventListener('change', () => { updateHumidityLabel(); clearError(); clearResult(); });
    $('calc-btn').addEventListener('click', calc);
    $('reset-btn').addEventListener('click', reset);
    updateHumidityLabel();
  });
})();
