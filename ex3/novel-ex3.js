/* 短編EX-3「フォーランダル沖海戦」ノベルビューア：描画・進行エンジン
   台本は novel-ex3-story.js（window.EX3_STORY）にあります。ここは基本的に触らなくて大丈夫です。 */
(function () {
    'use strict';

    var STORY = window.EX3_STORY;
    var cv = document.getElementById('ex3-canvas');
    var ctx = cv.getContext('2d');
    var LW = 800, LH = 520;
    var DPR = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = LW * DPR; cv.height = LH * DPR;

    // モニター（戦況図）の領域
    var MX = 100, MY = 58, MW = 600, MH = 330;
    var G = '#0f0', GD = '#080', R = '#ff4a3a', Y = '#ff0', WH = '#fff', GR = '#666';

    function rnd(a, b) { return a + Math.random() * (b - a); }
    function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
    function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

    /* ======================= ワールド ======================= */
    var W = {
        t: 0, ships: [], byId: {}, missiles: [], beams: [], fx: [], rings: [], marks: [], tags: [],
        drones: [], sched: [], hud: {}, mode: 'tac', room: 'void', speaker: '', shake: 0,
        flashA: 0, flashCol: '#fff', fade: 0, hub: { allies: 0, fleet: 0 }, timer: null,
        alert: 0, glowT: 0
    };

    W.reset = function () {
        W.t = 0; W.ships = []; W.byId = {}; W.missiles = []; W.beams = []; W.fx = []; W.rings = [];
        W.marks = []; W.tags = []; W.drones = []; W.sched = []; W.hud = {}; W.mode = 'tac';
        W.hub = { allies: 0, fleet: 0 }; W.timer = null; W.alert = 0; W.shake = 0; W.flashA = 0;
    };

    W.addShip = function (o) {
        var s = {
            id: o.id, side: o.side, type: o.type, name: o.name || '', x: o.x, y: o.y, tx: o.x, ty: o.y,
            spd: 30, show: false, alpha: 0, alive: true, dis: false, hit: 0, heat: null, glow: 0,
            grp: o.grp || [], mark: ''
        };
        W.ships.push(s); W.byId[s.id] = s; return s;
    };

    // 艦またはグループ名・配列から艦の配列を返す
    W.sel = function (x) {
        if (!x) return [];
        if (Array.isArray(x)) {
            var out = [];
            x.forEach(function (e) { out = out.concat(W.sel(e)); });
            return out;
        }
        if (typeof x === 'object') return [x];
        if (W.byId[x]) return [W.byId[x]];
        return W.ships.filter(function (s) { return s.grp.indexOf(x) >= 0; });
    };

    W.show = function (sel, v, instant) {
        W.sel(sel).forEach(function (s) { if (!s.alive) return; s.show = !!v; if (instant) s.alpha = v ? 1 : 0; });
    };

    W.move = function (sel, dx, dy, dur) {
        W.sel(sel).forEach(function (s) {
            s.tx += dx; s.ty += dy;
            s.spd = Math.sqrt((s.tx - s.x) * (s.tx - s.x) + (s.ty - s.y) * (s.ty - s.y)) / Math.max(dur, 0.1);
        });
    };

    W.at = function (sec, fn) { W.sched.push({ at: W.t + sec, fn: fn }); };

    function posOf(p) {
        if (typeof p === 'string') { var s = W.byId[p]; return s ? { x: s.x, y: s.y } : { x: 0, y: 0 }; }
        return p;
    }

    W.fire = function (a, b, o) {
        o = o || {};
        W.beams.push({ a: a, b: b, t: 0, dur: o.dur || 0.5, col: o.col || (o.side === 'C' ? R : G), w: o.w || 1.4 });
        var tb = typeof b === 'string' ? W.byId[b] : null;
        if (tb) { tb.hit = 0.4; }
        if (!o.quiet) {
            var p = posOf(b);
            W.fx.push({ x: p.x + rnd(-3, 3), y: p.y + rnd(-3, 3), t: -(o.dur || 0.5) * 0.7, dur: 0.35, r: 6, col: '#fff' });
        }
    };

    W.explode = function (x, y, r, big) {
        W.fx.push({ x: x, y: y, t: 0, dur: big ? 1.4 : 0.7, r: r || 10, col: '#fff', big: !!big });
        if (big) { W.shake = Math.max(W.shake, 6); }
    };

    W.kill = function (id, big) {
        var s = W.byId[id];
        if (!s || !s.alive) return;
        s.alive = false; s.show = false;
        W.explode(s.x, s.y, big ? 26 : 12, big);
    };

    W.disable = function (id) { var s = W.byId[id]; if (s) { s.dis = true; s.mark = '作戦行動不能'; } };

    W.sonar = function (p, max, col, dur) {
        W.rings.push({ p: p, t: 0, dur: dur || 2.5, max: max || 200, col: col || G });
    };

    W.tag = function (o) { W.tags.push(o); return o; };
    W.clearTags = function () { W.tags = []; };
    W.mark = function (o) { W.marks.push(o); return o; };
    W.clearMarks = function () { W.marks = []; };

    W.flash = function (col, a) { W.flashCol = col || '#fff'; W.flashA = a == null ? 0.6 : a; };

    W.timerTo = function (sec, dur) {
        var cur = W.timer ? W.timer.v : sec;
        W.timer = { v: cur, to: sec, rate: Math.abs(cur - sec) / Math.max(dur, 0.1) };
    };
    W.timerSet = function (sec) { W.timer = { v: sec, to: sec, rate: 0 }; };

    // 艦隊同士の撃ち合い（演出用）
    W.volley = function (fromSel, toSel, n, dur, side) {
        var A = W.sel(fromSel).filter(function (s) { return s.alive; });
        var B = W.sel(toSel).filter(function (s) { return s.alive; });
        if (!A.length || !B.length) return;
        for (var i = 0; i < n; i++) {
            (function (k) {
                W.at(rnd(0, dur), function () {
                    var a = pick(A), b = pick(B);
                    if (a.alive && b.alive) W.fire(a.id, b.id, { dur: 0.35, w: 1, side: side });
                });
            })(i);
        }
    };

    // 戦闘機・ドローン
    W.drones = [];
    W.launchDrones = function (fromSel, n, cx, cy, spread, side) {
        var A = W.sel(fromSel).filter(function (s) { return s.alive; });
        if (!A.length) return;
        for (var i = 0; i < n; i++) {
            var a = pick(A);
            W.drones.push({
                x: a.x, y: a.y, tx: cx + rnd(-spread, spread), ty: cy + rnd(-spread, spread),
                cx: cx, cy: cy, sp: spread, side: side, t: -rnd(0, 1.5), life: 14 + rnd(0, 6), t2: 0
            });
        }
    };

    // ミサイル：o = {from, n, targets, speed, wave, hold:{x,slow}, stagger, col, lethal:[ids]}
    W.salvo = function (o) {
        var F = W.sel(o.from).filter(function (s) { return s.alive; });
        var T = W.sel(o.targets).filter(function (s) { return s.alive; });
        for (var i = 0; i < o.n; i++) {
            var f = F[i % F.length];
            var tgt = (o.lethal && o.lethal[i]) ? W.byId[o.lethal[i]] : pick(T);
            W.missiles.push({
                x: f.x + rnd(-4, 4), y: f.y + rnd(-4, 4), tgt: tgt, wave: o.wave || 1,
                delay: rnd(0, o.stagger || 1.5), alive: true, speed: o.speed || 28,
                col: o.col || Y, hold: o.hold || null, released: false, dash: false,
                lethal: !!(o.lethal && o.lethal[i]), launched: false, trail: []
            });
        }
    };

    W.releaseHold = function (wave, dashMul) {
        W.missiles.forEach(function (m) { if (m.wave === wave) { m.released = true; m.dash = dashMul || 1.6; } });
    };

    W.missilesAlive = function (wave) {
        return W.missiles.filter(function (m) { return m.alive && (wave == null || m.wave === wave); }).length;
    };

    // 迎撃：指定の防御側艦隊が、飛来中のミサイル（致命弾以外）を順番に撃墜する
    W.intercept = function (defSel, wave, startSec, endSec) {
        var list = W.missiles.filter(function (m) { return m.alive && m.wave === wave && !m.lethal; });
        var N = list.length;
        for (var i = 0; i < N; i++) {
            (function (k) {
                W.at(startSec + (endSec - startSec) * (k / Math.max(N - 1, 1)) + rnd(-0.1, 0.1), function () {
                    var cand = W.missiles.filter(function (m) { return m.alive && m.wave === wave && !m.lethal && m.launched; });
                    if (!cand.length) return;
                    var m = pick(cand);
                    var D = W.sel(defSel).filter(function (s) { return s.alive; });
                    if (!D.length) return;
                    var d = pick(D);
                    W.fire(d.id, { x: m.x, y: m.y }, { dur: 0.25, w: 0.9, quiet: true });
                    m.alive = false;
                    W.fx.push({ x: m.x, y: m.y, t: 0, dur: 0.5, r: 7, col: '#fff' });
                });
            })(i);
        }
    };

    window.EX3_W = W;

    /* ======================= 更新 ======================= */
    function update(dt) {
        W.t += dt;
        for (var i = W.sched.length - 1; i >= 0; i--) {
            if (W.t >= W.sched[i].at) { var f = W.sched[i].fn; W.sched.splice(i, 1); try { f(); } catch (e) { if (window.console) console.error(e); } }
        }
        W.ships.forEach(function (s) {
            var a = s.show ? 1 : 0;
            s.alpha += (a - s.alpha) * Math.min(1, dt * 4);
            var dx = s.tx - s.x, dy = s.ty - s.y, d = Math.sqrt(dx * dx + dy * dy);
            if (d > 0.3) { var step = Math.min(d, s.spd * dt); s.x += dx / d * step; s.y += dy / d * step; }
            if (s.hit > 0) s.hit -= dt;
            if (s.glow > 0) s.glow -= dt;
            if (s.heatTo != null) {
                s.heat += (s.heatTo - s.heat) * Math.min(1, dt * (s.heatRate || 0.3));
            }
        });
        W.missiles.forEach(function (m) {
            if (!m.alive) return;
            if (m.delay > 0) {
                m.delay -= dt;
                if (m.delay <= 0) { m.launched = true; W.fx.push({ x: m.x, y: m.y, t: 0, dur: 0.4, r: 5, col: Y }); }
                return;
            }
            var tg = m.tgt && m.tgt.alive ? m.tgt : null;
            var tx = tg ? tg.x : (m.lastTx != null ? m.lastTx : m.x - 50);
            var ty = tg ? tg.y : (m.lastTy != null ? m.lastTy : m.y);
            m.lastTx = tx; m.lastTy = ty;
            var dx = tx - m.x, dy = ty - m.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
            var sp = m.speed;
            if (m.hold && !m.released) {
                if (m.hold.x != null && m.x <= m.hold.x) sp = m.speed * (m.hold.slow || 0.1);
                if (m.hold.dist != null && d <= m.hold.dist) sp = m.speed * (m.hold.slow || 0.1);
            }
            if (m.dash) sp = m.speed * m.dash;
            m.trail.push({ x: m.x, y: m.y });
            if (m.trail.length > 7) m.trail.shift();
            var step = Math.min(d, sp * dt);
            m.x += dx / d * step + rnd(-0.05, 0.05); m.y += dy / d * step;
            if (d < 4) {
                m.alive = false;
                if (m.lethal && tg) { W.kill(tg.id, tg.type === 'BB'); }
                else { W.fx.push({ x: m.x, y: m.y, t: 0, dur: 0.6, r: 9, col: '#fff' }); if (tg) tg.hit = 0.4; }
            }
        });
        W.beams = W.beams.filter(function (b) { b.t += dt; return b.t < b.dur; });
        W.fx = W.fx.filter(function (e) { e.t += dt; return e.t < e.dur; });
        W.rings = W.rings.filter(function (r) { r.t += dt; return r.t < r.dur; });
        W.drones.forEach(function (d) {
            d.t += dt;
            if (d.t < 0) return;
            d.t2 += dt;
            if (d.t2 > 1.1) { d.t2 = 0; d.tx = d.cx + rnd(-d.sp, d.sp); d.ty = d.cy + rnd(-d.sp, d.sp); if (Math.random() < 0.12) W.fx.push({ x: d.x, y: d.y, t: 0, dur: 0.3, r: 4, col: '#fff' }); }
            var dx = d.tx - d.x, dy = d.ty - d.y, dd = Math.sqrt(dx * dx + dy * dy) || 1;
            var st = Math.min(dd, 55 * dt);
            d.x += dx / dd * st; d.y += dy / dd * st;
        });
        W.drones = W.drones.filter(function (d) { return d.t < d.life; });
        if (W.timer && W.timer.v !== W.timer.to) {
            var dv = W.timer.rate * dt;
            W.timer.v = W.timer.v > W.timer.to ? Math.max(W.timer.to, W.timer.v - dv) : Math.min(W.timer.to, W.timer.v + dv);
        }
        if (W.shake > 0) W.shake = Math.max(0, W.shake - dt * 10);
        if (W.flashA > 0) W.flashA = Math.max(0, W.flashA - dt * 1.4);
        if (W.fade > 0) W.fade = Math.max(0, W.fade - dt * 2.2);
        if (W.alert > 0) W.alert = Math.max(0, W.alert - dt);
    }

    /* ======================= 描画 ======================= */
    var stars = [];
    (function () { for (var i = 0; i < 90; i++) stars.push({ x: Math.random() * MW, y: Math.random() * MH, a: Math.random() }); })();

    function accent() { return W.room === 'cmr' ? R : G; }
    function accentDim() { return W.room === 'cmr' ? '#5a1e18' : '#063a06'; }

    function drawCrew(x, y, scale, hot, t) {
        var bob = hot ? Math.sin(t * 9) * 1.5 : 0;
        ctx.save();
        ctx.translate(x, y + bob);
        ctx.scale(scale, scale);
        ctx.fillStyle = '#070707';
        ctx.strokeStyle = hot ? accent() : accentDim();
        ctx.lineWidth = hot ? 2 : 1;
        ctx.beginPath();
        ctx.moveTo(-30, 60); ctx.lineTo(-30, 28); ctx.quadraticCurveTo(-30, 14, -14, 12);
        ctx.lineTo(14, 12); ctx.quadraticCurveTo(30, 14, 30, 28); ctx.lineTo(30, 60); ctx.closePath();
        ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, -6, 14, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        if (hot) { ctx.fillStyle = accent(); ctx.fillRect(-5, -2, 10, 2 + (Math.sin(t * 18) > 0 ? 2 : 0)); }
        ctx.restore();
    }

    function drawRoom() {
        var acc = accent(), dim = accentDim();
        ctx.fillStyle = '#040404'; ctx.fillRect(0, 0, LW, LH);
        // 壁のパネル線
        ctx.strokeStyle = dim; ctx.lineWidth = 1;
        for (var i = 0; i < 6; i++) { ctx.beginPath(); ctx.moveTo(0, 20 + i * 12); ctx.lineTo(90, 20 + i * 12); ctx.moveTo(710, 20 + i * 12); ctx.lineTo(800, 20 + i * 12); ctx.stroke(); }
        // 上部ラベル
        ctx.fillStyle = '#0a0a0a'; ctx.fillRect(0, 0, LW, 36);
        ctx.strokeStyle = acc; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(0, 36); ctx.lineTo(LW, 36); ctx.stroke();
        ctx.fillStyle = acc; ctx.font = 'bold 15px "MS Pゴシック","MS P Gothic",sans-serif'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
        var lab = W.room === 'cmr' ? '▶ CMR軍 戦艦サジタリウス 司令室' : (W.room === 'king' ? '▶ 王国軍 旗艦ニネヴェ 司令室' : '▶ 縫界 星系図');
        ctx.fillText(lab, 16, 19);
        ctx.textAlign = 'right'; ctx.fillStyle = dim; ctx.font = '12px "MS Pゴシック","MS P Gothic",sans-serif';
        ctx.fillText('LIVE  ' + (Math.floor(W.t * 2) % 2 ? '●' : '○'), LW - 16, 19);
        // 左右のサイドパネル
        for (var s = 0; s < 2; s++) {
            var px = s === 0 ? 14 : 718;
            ctx.strokeStyle = dim; ctx.strokeRect(px, 60, 68, 120);
            for (var k = 0; k < 6; k++) {
                var wv = 8 + (Math.sin(W.t * (1.1 + k * 0.37) + k + s * 3) * 0.5 + 0.5) * 48;
                ctx.fillStyle = dim; ctx.fillRect(px + 6, 68 + k * 18, wv, 8);
            }
        }
        // 手前のコンソール
        ctx.fillStyle = '#0a0a0a'; ctx.fillRect(0, 404, LW, 116);
        ctx.strokeStyle = acc; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(0, 404); ctx.lineTo(LW, 404); ctx.stroke();
        for (var c = 0; c < 38; c++) {
            var on = Math.sin(W.t * (0.8 + (c % 7) * 0.3) + c * 1.7) > 0.2;
            ctx.fillStyle = on ? acc : dim;
            ctx.fillRect(18 + c * 20, 478 + (c % 3) * 8, 8, 4);
        }
        ctx.fillStyle = dim; ctx.fillRect(0, 440, LW, 2);
        // 乗員（モニターの手前・左右）
        if (W.room !== 'void') {
            var staffHot = W.speaker === '部下', cmdHot = (W.speaker === 'レッドフェイス' || W.speaker === 'バニパル');
            drawCrew(48, 360, 0.9, staffHot, W.t);
            drawCrew(752, 352, 1.05, cmdHot, W.t);
            drawCrew(330, 420, 0.7, false, W.t); drawCrew(470, 424, 0.7, false, W.t);
        }
    }

    function drawShip(s) {
        var a = s.alpha; if (a < 0.03) return;
        var col = s.dis ? GR : (s.side === 'K' ? G : R);
        var dir = s.side === 'K' ? 1 : -1;
        var x = s.x, y = s.y;
        ctx.globalAlpha = a;
        if (s.glow > 0) {
            ctx.strokeStyle = '#fff'; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.arc(x, y, 8 + Math.sin(W.t * 8) * 1.5, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.fillStyle = col; ctx.strokeStyle = col; ctx.lineWidth = 1;
        switch (s.type) {
            case 'BB': ctx.beginPath(); ctx.moveTo(x + 8 * dir, y); ctx.lineTo(x, y - 5); ctx.lineTo(x - 7 * dir, y); ctx.lineTo(x, y + 5); ctx.closePath(); ctx.fill(); break;
            case 'CA': ctx.beginPath(); ctx.moveTo(x + 6 * dir, y); ctx.lineTo(x - 4 * dir, y - 4); ctx.lineTo(x - 4 * dir, y + 4); ctx.closePath(); ctx.fill(); break;
            case 'DD': ctx.beginPath(); ctx.arc(x, y, 2.6, 0, Math.PI * 2); ctx.fill(); break;
            case 'PT': ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.stroke(); break;
            case 'CV': ctx.strokeRect(x - 4, y - 3, 8, 6); ctx.globalAlpha = a * 0.4; ctx.fillRect(x - 4, y - 3, 8, 6); break;
            case 'SP': ctx.globalAlpha = a * 0.6; ctx.fillRect(x - 1.8, y - 1.8, 3.6, 3.6); break;
            case 'RP': ctx.globalAlpha = a * 0.6; ctx.fillRect(x - 3, y - 0.8, 6, 1.6); ctx.fillRect(x - 0.8, y - 3, 1.6, 6); break;
        }
        ctx.globalAlpha = a;
        if (s.hit > 0) { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill(); }
        if (s.heat != null) {
            ctx.strokeStyle = '#fff'; ctx.strokeRect(x - 13, y - 9, 4, 16);
            ctx.fillStyle = s.heat > 0.8 ? '#f44' : (s.heat > 0.5 ? Y : G);
            ctx.fillRect(x - 12.5, y + 7 - 15 * clamp(s.heat, 0, 1), 3, 15 * clamp(s.heat, 0, 1));
        }
        if (s.name) {
            ctx.fillStyle = col; ctx.font = '10px "MS Pゴシック","MS P Gothic",sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
            ctx.fillText(s.name, x, y - 9);
        }
        if (s.mark && s.dis) {
            ctx.fillStyle = GR; ctx.font = '9px "MS Pゴシック","MS P Gothic",sans-serif'; ctx.textAlign = 'center';
            ctx.fillText(s.mark, x, y + 15);
        }
        ctx.globalAlpha = 1;
    }

    function drawArrow(m) {
        ctx.save();
        ctx.strokeStyle = m.col || WH; ctx.fillStyle = m.col || WH; ctx.lineWidth = 1.6;
        ctx.globalAlpha = 0.5 + 0.4 * Math.sin(W.t * 4);
        if (m.dash !== false) ctx.setLineDash([6, 4]);
        if (m.type === 'circle') {
            ctx.beginPath(); ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2); ctx.stroke();
        } else {
            ctx.beginPath(); ctx.moveTo(m.x1, m.y1); ctx.lineTo(m.x2, m.y2); ctx.stroke();
            ctx.setLineDash([]);
            var ang = Math.atan2(m.y2 - m.y1, m.x2 - m.x1);
            ctx.beginPath(); ctx.moveTo(m.x2, m.y2);
            ctx.lineTo(m.x2 - 9 * Math.cos(ang - 0.4), m.y2 - 9 * Math.sin(ang - 0.4));
            ctx.lineTo(m.x2 - 9 * Math.cos(ang + 0.4), m.y2 - 9 * Math.sin(ang + 0.4));
            ctx.closePath(); ctx.fill();
        }
        ctx.setLineDash([]); ctx.globalAlpha = 1;
        if (m.text) {
            ctx.fillStyle = m.col || WH; ctx.font = '11px "MS Pゴシック","MS P Gothic",sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
            var tx = m.type === 'circle' ? m.x : (m.x1 + m.x2) / 2, ty = m.type === 'circle' ? m.y - m.r - 4 : (m.y1 + m.y2) / 2 - 6;
            ctx.fillText(m.text, tx, ty);
        }
        ctx.restore();
    }

    function drawHub() {
        var cx = 300, cy = 165;
        ctx.strokeStyle = '#041a04'; ctx.lineWidth = 1;
        for (var gx = 0; gx <= MW; gx += 50) { ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, MH); ctx.stroke(); }
        for (var gy = 0; gy <= MH; gy += 50) { ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(MW, gy); ctx.stroke(); }
        stars.forEach(function (s) { ctx.fillStyle = 'rgba(0,255,0,' + (0.2 + 0.3 * Math.abs(Math.sin(W.t + s.a * 9))) + ')'; ctx.fillRect(s.x, s.y, 1.5, 1.5); });
        var N = 7;
        for (var i = 0; i < N; i++) {
            var ang = i / N * Math.PI * 2 + 0.3, rr = 120 + (i % 2) * 28;
            var nx = cx + Math.cos(ang) * rr * 1.5, ny = cy + Math.sin(ang) * rr * 0.95;
            var ally = i % 2 === 1 && W.hub.allies > 0;
            ctx.strokeStyle = ally ? G : GD; ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
            ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(nx, ny); ctx.stroke(); ctx.setLineDash([]);
            ctx.fillStyle = (i === 0 && W.hub.allies > 1) ? G : (ally ? G : GD);
            ctx.beginPath(); ctx.arc(nx, ny, 5, 0, Math.PI * 2); ctx.fill();
            if (W.hub.allies > 0 && (i % 2 === 1 || i === 0)) {
                var ph = (W.t * 0.35 + i * 0.17) % 1;
                ctx.fillStyle = (i === 0 && W.hub.allies < 2) ? GD : '#fff';
                ctx.beginPath(); ctx.arc(nx + (cx - nx) * ph, ny + (cy - ny) * ph, 2.2, 0, Math.PI * 2); ctx.fill();
            }
        }
        var pr = 14 + Math.sin(W.t * 3) * 2;
        ctx.strokeStyle = R; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(cx, cy, pr, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = R; ctx.beginPath(); ctx.arc(cx, cy, 6, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = R; ctx.font = 'bold 13px "MS Pゴシック","MS P Gothic",sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
        ctx.fillText('FORLANDAL', cx, cy + 38);
        if (W.hub.fleet > 0) {
            var fx = 90 + clamp(W.hub.fleet, 0, 1) * 150;
            ctx.fillStyle = G; ctx.beginPath(); ctx.moveTo(fx + 8, cy - 80); ctx.lineTo(fx - 6, cy - 88); ctx.lineTo(fx - 6, cy - 72); ctx.closePath(); ctx.fill();
            ctx.fillText('王国軍 第一艦隊', fx, cy - 96);
        }
    }

    function drawTac() {
        // グリッド
        var acc = W.room === 'cmr' ? '#2a0a08' : '#041a04';
        ctx.strokeStyle = acc; ctx.lineWidth = 1;
        for (var gx = 0; gx <= MW; gx += 50) { ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, MH); ctx.stroke(); }
        for (var gy = 0; gy <= MH; gy += 50) { ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(MW, gy); ctx.stroke(); }
        stars.forEach(function (s) { ctx.fillStyle = 'rgba(180,255,180,' + (0.15 + 0.2 * Math.abs(Math.sin(W.t * 0.7 + s.a * 9))) + ')'; ctx.fillRect(s.x, s.y, 1.2, 1.2); });
        // ソナー
        W.rings.forEach(function (r) {
            var p = posOf(r.p), k = r.t / r.dur;
            ctx.globalAlpha = (1 - k) * 0.8; ctx.strokeStyle = r.col; ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.arc(p.x, p.y, r.max * k, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1;
        });
        W.marks.forEach(drawArrow);
        // 艦
        W.ships.forEach(drawShip);
        // ドローン
        W.drones.forEach(function (d) {
            if (d.t < 0) return;
            var a = clamp(Math.min(d.t * 2, (d.life - d.t) * 1), 0, 1);
            ctx.globalAlpha = a; ctx.fillStyle = d.side === 'K' ? '#8f8' : '#f98';
            ctx.fillRect(d.x - 1, d.y - 1, 2, 2); ctx.globalAlpha = 1;
        });
        // ミサイル
        W.missiles.forEach(function (m) {
            if (!m.alive || m.delay > 0) return;
            for (var i = 0; i < m.trail.length; i++) {
                ctx.globalAlpha = i / m.trail.length * 0.5; ctx.fillStyle = m.col;
                ctx.fillRect(m.trail[i].x - 0.6, m.trail[i].y - 0.6, 1.2, 1.2);
            }
            ctx.globalAlpha = 1; ctx.fillStyle = m.col; ctx.fillRect(m.x - 1.4, m.y - 1.4, 2.8, 2.8);
        });
        // ビーム
        W.beams.forEach(function (b) {
            var A = posOf(b.a), B = posOf(b.b), k = b.t / b.dur;
            ctx.globalAlpha = 1 - k * 0.6; ctx.strokeStyle = b.col; ctx.lineWidth = b.w;
            ctx.shadowColor = b.col; ctx.shadowBlur = 8;
            ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
            ctx.shadowBlur = 0; ctx.globalAlpha = 1;
        });
        // 爆発
        W.fx.forEach(function (e) {
            if (e.t < 0) return;
            var k = e.t / e.dur;
            ctx.globalAlpha = 1 - k;
            ctx.strokeStyle = e.col; ctx.lineWidth = e.big ? 3 : 1.5;
            ctx.beginPath(); ctx.arc(e.x, e.y, e.r * k * (e.big ? 2.2 : 1.2) + 1, 0, Math.PI * 2); ctx.stroke();
            if (k < 0.45) { ctx.fillStyle = e.big ? '#fc8' : '#fff'; ctx.beginPath(); ctx.arc(e.x, e.y, e.r * (0.5 - k) * (e.big ? 1.4 : 0.9), 0, Math.PI * 2); ctx.fill(); }
            ctx.globalAlpha = 1;
        });
        // タグ
        W.tags.forEach(function (t) {
            var x = t.x, y = t.y;
            if (t.follow && W.byId[t.follow]) { x = W.byId[t.follow].x + (t.dx || 0); y = W.byId[t.follow].y + (t.dy || 0); }
            if (t.blink && Math.floor(W.t * 3) % 2) return;
            ctx.fillStyle = t.col || WH; ctx.font = (t.size || 11) + 'px "MS Pゴシック","MS P Gothic",sans-serif';
            ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.fillText(t.text, x, y);
        });
    }

    function countStr() {
        var k = 0, c = 0;
        W.ships.forEach(function (s) { if (s.alive && s.show) { if (s.side === 'K') k++; else c++; } });
        return { k: k, c: c };
    }
    function fmtTime(sec) {
        sec = Math.max(0, Math.round(sec));
        var m = Math.floor(sec / 60), s = sec % 60;
        return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
    }

    function drawHud() {
        ctx.font = '12px "MS Pゴシック","MS P Gothic",sans-serif'; ctx.textBaseline = 'alphabetic';
        ctx.textAlign = 'left'; ctx.fillStyle = accent();
        ctx.fillText(W.hud.title || '', 10, 16);
        if (W.mode === 'tac') {
            var cs = countStr();
            ctx.fillStyle = G; ctx.fillText('王国軍 ' + cs.k + '隻', 10, MH - 24);
            ctx.fillStyle = R; ctx.fillText('CMR 確認 ' + cs.c + '隻', 10, MH - 8);
        }
        ctx.textAlign = 'right';
        var yy = 16;
        if (W.hud.dist) { ctx.fillStyle = '#fff'; ctx.fillText(W.hud.dist, MW - 10, yy); yy += 16; }
        if (W.timer) {
            var warn = W.timer.v < 120 && W.timer.v > 0;
            ctx.fillStyle = (warn && Math.floor(W.t * 3) % 2) ? '#f44' : Y;
            ctx.fillText('着弾まで ' + fmtTime(W.timer.v), MW - 10, yy); yy += 16;
        }
        if (W.hud.msl) {
            var n1 = W.missilesAlive(1), n2 = W.missilesAlive(2);
            var txt = typeof W.hud.msl === 'function' ? W.hud.msl(n1, n2) : W.hud.msl;
            if (txt) { ctx.fillStyle = Y; ctx.fillText(txt, MW - 10, yy); }
        }
    }

    function render() {
        ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
        ctx.globalAlpha = 1; ctx.shadowBlur = 0;
        drawRoom();
        // モニター枠
        var acc = accent();
        ctx.save();
        var sx = W.shake > 0 ? rnd(-W.shake, W.shake) : 0, sy = W.shake > 0 ? rnd(-W.shake, W.shake) : 0;
        ctx.translate(MX + sx, MY + sy);
        ctx.fillStyle = '#000'; ctx.fillRect(0, 0, MW, MH);
        ctx.save();
        ctx.beginPath(); ctx.rect(0, 0, MW, MH); ctx.clip();
        if (W.mode === 'hub') drawHub(); else drawTac();
        drawHud();
        // 走査線
        ctx.fillStyle = 'rgba(0,0,0,0.18)';
        for (var y = 0; y < MH; y += 3) ctx.fillRect(0, y, MW, 1);
        if (W.alert > 0 && Math.floor(W.t * 4) % 2) { ctx.strokeStyle = '#f22'; ctx.lineWidth = 6; ctx.strokeRect(3, 3, MW - 6, MH - 6); }
        if (W.flashA > 0) { ctx.globalAlpha = W.flashA; ctx.fillStyle = W.flashCol; ctx.fillRect(0, 0, MW, MH); ctx.globalAlpha = 1; }
        ctx.restore();
        ctx.strokeStyle = acc; ctx.lineWidth = 3; ctx.strokeRect(-1.5, -1.5, MW + 3, MH + 3);
        ctx.restore();
        if (W.fade > 0) { ctx.globalAlpha = W.fade; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, LW, LH); ctx.globalAlpha = 1; }
    }

    /* ======================= 進行（ノベル部分） ======================= */
    var $ = function (id) { return document.getElementById(id); };
    var elWho = $('who'), elText = $('text'), elNext = $('next'), elCard = $('card'), elDialog = $('dialog');
    var coverStart = $('cover-start'), coverEnd = $('cover-end'), logbox = $('logbox');
    var btnAuto = $('btn-auto');

    var idx = -1, typing = false, typed = 0, full = '', started = false, auto = false, autoTimer = null, finished = false;
    var logItems = [];
    var CPS = 34; // 1秒あたりの表示文字数
    var typeAcc = 0;

    function setRoom(room) {
        if (room && room !== W.room) { W.room = room; W.fade = 0.9; }
    }

    function showCard(c) {
        if (!c) { elCard.hidden = true; elCard.innerHTML = ''; return; }
        var h = '<h3>' + c.title + '</h3>';
        c.lines.forEach(function (l) {
            if (l === '---') h += '<div class="sep"></div>';
            else if (Array.isArray(l)) h += '<span class="row"><b>' + l[0] + '</b>' + l[1] + '</span>';
            else h += '<span class="row">' + l + '</span>';
        });
        elCard.innerHTML = h;
        elCard.className = 'card' + (c.red ? ' red' : '');
        elCard.hidden = false;
    }

    function go(i) {
        if (i >= STORY.beats.length) { finish(); return; }
        idx = i;
        var b = STORY.beats[i];
        if (b.room) setRoom(b.room);
        W.speaker = b.who || '';
        showCard(b.card || null);
        if (b.act) { try { b.act(W); } catch (e) { if (window.console) console.error(e); } }
        full = b.text; typed = 0; typing = true; typeAcc = 0;
        elWho.textContent = b.who ? b.who : '';
        elWho.style.display = b.who ? '' : 'none';
        elText.className = 'd-text' + (b.who ? '' : ' narr');
        elText.textContent = '';
        elNext.hidden = true;
        logItems.push({ who: b.who, text: b.text });
        renderLog();
    }

    function finishTyping() {
        typing = false; typed = full.length; elText.textContent = full; elNext.hidden = false;
        if (auto) {
            clearTimeout(autoTimer);
            autoTimer = setTimeout(function () { if (auto && !typing) advance(); }, 1800 + full.length * 55);
        }
    }

    function advance() {
        if (!started) { started = true; coverStart.hidden = true; go(0); return; }
        if (finished) return;
        if (typing) { finishTyping(); return; }
        clearTimeout(autoTimer);
        go(idx + 1);
    }

    function finish() {
        finished = true; typing = false; elNext.hidden = true;
        showCard(null); coverEnd.hidden = false; W.speaker = '';
    }

    function restart() {
        clearTimeout(autoTimer);
        STORY.setup(W);
        idx = -1; typing = false; finished = false; started = false;
        logItems = []; logbox.hidden = true; renderLog();
        coverEnd.hidden = true; coverStart.hidden = false;
        elWho.textContent = ''; elText.textContent = ''; elNext.hidden = true; showCard(null);
        W.room = 'void'; W.speaker = '';
    }

    function renderLog() {
        var h = '', n = 0;
        logItems.forEach(function (it) {
            n++;
            h += '<div class="post' + (it.who ? '' : ' narr') + '"><span class="post-number">' + n + '</span><span class="post-name">' +
                (it.who || '地の文') + '</span><div class="post-message"></div></div>';
        });
        logbox.innerHTML = h;
        var msgs = logbox.querySelectorAll('.post-message');
        for (var i = 0; i < msgs.length; i++) msgs[i].textContent = logItems[i].text;
        logbox.scrollTop = logbox.scrollHeight;
    }

    // 操作
    elDialog.addEventListener('click', function () { advance(); });
    $('stage').addEventListener('click', function (e) { if (e.target.tagName !== 'BUTTON') advance(); });
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight') { e.preventDefault(); advance(); }
    });
    $('btn-log').addEventListener('click', function (e) { e.stopPropagation(); logbox.hidden = !logbox.hidden; if (!logbox.hidden) logbox.scrollTop = logbox.scrollHeight; });
    btnAuto.addEventListener('click', function (e) {
        e.stopPropagation(); auto = !auto;
        btnAuto.textContent = auto ? '[ オート ON ]' : '[ オート OFF ]';
        btnAuto.className = auto ? '' : 'off';
        if (auto && started && !typing && !finished) finishTyping(); else if (!auto) clearTimeout(autoTimer);
    });
    $('btn-restart').addEventListener('click', function (e) { e.stopPropagation(); restart(); });
    $('btn-restart2').addEventListener('click', function (e) { e.stopPropagation(); restart(); });
    $('btn-home').addEventListener('click', function (e) { e.stopPropagation(); location.href = '../index.html'; });

    // ループ
    var last = 0;
    function frame(ts) {
        var dt = last ? Math.min(0.05, (ts - last) / 1000) : 0.016;
        last = ts;
        update(dt);
        if (typing) {
            typeAcc += dt * CPS;
            var add = Math.floor(typeAcc);
            if (add > 0) {
                typeAcc -= add; typed = Math.min(full.length, typed + add);
                elText.textContent = full.slice(0, typed);
                if (typed >= full.length) finishTyping();
            }
        }
        render();
        requestAnimationFrame(frame);
    }

    STORY.setup(W);
    requestAnimationFrame(frame);
})();
