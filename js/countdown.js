/* Countdown to Motion's 11.30.2026 drop (00:00 UTC, 30 Nov): a small floating pill, and a big countdown when you click it.
 * At zero the pill turns into "It's Motion Monday" (on 30 Nov, UTC), then "Motion is live", for a week.
 * Both dialogs can record a 5 or 10 s video clip in the browser, with a ready post for X.
 * Self-contained: builds its own elements. */
(function () {
  'use strict';
  var TARGET = Date.UTC(2026, 10, 30, 0, 0, 0), MONDAY_END = TARGET + 864e5, LIVE_UNTIL = TARGET + 7 * 864e5;
  var SS_HIDE = 'motionScout.countdownHidden.v1', SS_HIDE_LIVE = 'motionScout.liveHidden.v1';
  var SITE = 'motion-scout.vercel.app';
  if (!document.body) return;
  function hidden(k) { try { return !!window.sessionStorage.getItem(k); } catch (e) { return false; } }
  function hide(k) { try { window.sessionStorage.setItem(k, '1'); } catch (e) { /* hide for this page only */ } }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function left() {
    var s = Math.max(0, Math.floor((TARGET - Date.now()) / 1000));
    return { d: Math.floor(s / 86400), h: Math.floor(s % 86400 / 3600), m: Math.floor(s % 3600 / 60), s: s % 60, done: s === 0 };
  }
  function isMonday() { return Date.now() < MONDAY_END; } // 30 Nov 2026 is a Monday
  function postUrl(text) { return 'https://x.com/intent/post?text=' + encodeURIComponent(text); }

  /* ---------- video clips: drawn on a canvas and recorded in the browser ---------- */
  var REC_TYPES = ['video/mp4;codecs=avc1.42E01F', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
  var REC_TYPES_SOUND = ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus'];
  function recType(sound) {
    if (!window.MediaRecorder || !window.HTMLCanvasElement || !HTMLCanvasElement.prototype.captureStream) return null;
    if (sound && !(window.AudioContext || window.webkitAudioContext)) return null;
    var list = sound ? REC_TYPES_SOUND : REC_TYPES;
    for (var i = 0; i < list.length; i++) if (MediaRecorder.isTypeSupported(list[i])) return list[i];
    return null;
  }

  /* Soundtrack, synthesized here (no samples): a low drone, big brass-like "braams" with a sub boom, and ticks.
   * o.ticks: seconds of each tick; o.braams: [[at, peak, duration], ...]; o.swellAt: the drone gets louder from here. */
  function clipSound(ac, out, sec, o) {
    var t0 = ac.currentTime + 0.03, end = t0 + sec;
    var comp = ac.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 6;
    var master = ac.createGain();
    master.gain.setValueAtTime(1, t0); master.gain.setValueAtTime(1, end - 0.8); master.gain.linearRampToValueAtTime(0.0001, end);
    master.connect(comp); comp.connect(out);
    var rev = ac.createConvolver(), len = Math.floor(ac.sampleRate * 2.6), ir = ac.createBuffer(2, len, ac.sampleRate);
    for (var ch = 0; ch < 2; ch++) { var d = ir.getChannelData(ch); for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3); }
    rev.buffer = ir;
    var wet = ac.createGain(); wet.gain.value = 0.32; rev.connect(wet); wet.connect(master);
    function bus(node, dry) { node.connect(master); if (!dry) node.connect(rev); }
    function osc(type, f, dest, a, b) { var x = ac.createOscillator(); x.type = type; x.frequency.value = f; x.connect(dest); x.start(a); x.stop(b); return x; }
    function env(peak, a, attack, decayTo) {
      var g = ac.createGain();
      g.gain.setValueAtTime(0.0001, a); g.gain.exponentialRampToValueAtTime(peak, a + attack); g.gain.exponentialRampToValueAtTime(0.0001, decayTo);
      return g;
    }
    // drone: detuned saws under a low filter, fading in
    var dl = ac.createBiquadFilter(); dl.type = 'lowpass'; dl.frequency.value = 170;
    var dg = ac.createGain(); dg.gain.setValueAtTime(0.0001, t0); dg.gain.exponentialRampToValueAtTime(0.09, t0 + 1.6);
    if (o.swellAt != null) { dg.gain.setValueAtTime(0.09, t0 + o.swellAt - 0.05); dg.gain.exponentialRampToValueAtTime(0.14, t0 + o.swellAt + 0.4); }
    [55, 55.35, 82.4].forEach(function (f) { osc('sawtooth', f, dl, t0, end); });
    dl.connect(dg); bus(dg);
    // braam: a stack of low saws, filter opening fast and closing slowly, plus a sub boom with a pitch drop
    (o.braams || []).forEach(function (b) {
      var bt = t0 + b[0], dur = b[2];
      var bf = ac.createBiquadFilter(); bf.type = 'lowpass'; bf.Q.value = 5;
      bf.frequency.setValueAtTime(110, bt); bf.frequency.exponentialRampToValueAtTime(1500, bt + 0.32); bf.frequency.exponentialRampToValueAtTime(200, bt + dur * 0.8);
      var bg = env(b[1], bt, 0.05, bt + dur);
      [41.2, 41.45, 55, 82.4, 110, 110.7].forEach(function (f) { osc('sawtooth', f, bf, bt, bt + dur + 0.1); });
      bf.connect(bg); bus(bg);
      var sg = env(0.85, bt, 0.012, bt + 1.5), so = osc('sine', 90, sg, bt, bt + 1.6);
      so.frequency.setValueAtTime(90, bt); so.frequency.exponentialRampToValueAtTime(32, bt + 0.8);
      bus(sg, true);
    });
    // ticks: a short filtered noise click plus a high blip
    var nb = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.05), ac.sampleRate), nd = nb.getChannelData(0);
    for (var k = 0; k < nd.length; k++) nd[k] = Math.random() * 2 - 1;
    (o.ticks || []).forEach(function (tt) {
      var at = t0 + tt;
      var src = ac.createBufferSource(); src.buffer = nb;
      var bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2600; bp.Q.value = 1.4;
      var ng = env(0.5, at, 0.002, at + 0.05);
      src.connect(bp); bp.connect(ng); bus(ng); src.start(at); src.stop(at + 0.05);
      var hg = env(0.09, at, 0.002, at + 0.08);
      osc('sine', 1250, hg, at, at + 0.09); bus(hg);
    });
  }
  function ease(x) { x = Math.min(1, Math.max(0, x)); return 1 - Math.pow(1 - x, 3); }
  // Centered text with letter spacing (the spacing also trails the last letter, so shift by half of it).
  function text(ctx, s, x, y, spacing) {
    if ('letterSpacing' in ctx) { ctx.letterSpacing = spacing + 'px'; x += spacing / 2; }
    ctx.fillText(s, x, y);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  }
  var COND = '"Barlow Condensed", "Arial Narrow", sans-serif', HEAD = 'Anton, Impact, sans-serif';
  function backdrop(ctx, W, H) {
    ctx.globalAlpha = 1; ctx.filter = 'none'; ctx.shadowBlur = 0;
    ctx.fillStyle = '#020a18'; ctx.fillRect(0, 0, W, H);
    var g = ctx.createRadialGradient(W / 2, -H * 0.2, 0, W / 2, -H * 0.2, W * 0.75);
    g.addColorStop(0, 'rgba(255,57,119,0.36)'); g.addColorStop(1, 'rgba(255,57,119,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    var g2 = ctx.createRadialGradient(W / 2, H * 1.25, 0, W / 2, H * 1.25, W * 0.6);
    g2.addColorStop(0, 'rgba(122,253,253,0.2)'); g2.addColorStop(1, 'rgba(122,253,253,0)');
    ctx.fillStyle = g2; ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  }
  // A word that flies in: starts big and blurred, settles at scale 1. p: 0 → 1.
  function slam(ctx, s, x, y, size, color, glow, p, spacing) {
    if (p <= 0) return;
    ctx.save();
    ctx.globalAlpha = p;
    ctx.translate(x, y); ctx.scale(1.7 - 0.7 * p, 1.7 - 0.7 * p);
    if (p < 1) ctx.filter = 'blur(' + (14 * (1 - p)).toFixed(1) + 'px)';
    ctx.fillStyle = color; ctx.font = '400 ' + size + 'px ' + HEAD;
    ctx.shadowColor = glow; ctx.shadowBlur = 44;
    text(ctx, s, 0, 0, spacing || 0);
    ctx.restore();
  }
  var CLIP_UNITS = [['d', 'DAYS'], ['h', 'HOURS'], ['m', 'MINUTES'], ['s', 'SECONDS']];
  // The countdown frame. el: ms since the clip started; t: time left; last: per unit, the value shown and when it changed;
  // fade: 1 → 0 to fade the date and digits out.
  function drawCountdown(ctx, W, H, el, last, t, fade) {
    fade = fade == null ? 1 : fade;
    ctx.globalAlpha = ease(el / 600) * fade;
    ctx.fillStyle = '#93A6C4'; ctx.font = '700 22px ' + COND;
    text(ctx, '@MOTIONGAME_ · COUNTDOWN', W / 2, 118, 7);

    var dp = ease(el / 1200);
    ctx.globalAlpha = dp * fade; ctx.fillStyle = '#FF3977'; ctx.font = '400 96px ' + HEAD;
    ctx.shadowColor = 'rgba(255,57,119,0.55)'; ctx.shadowBlur = 40;
    text(ctx, '11.30.2026', W / 2, 232, 96 * (0.6 - 0.52 * dp));
    ctx.shadowBlur = 0;

    var gap = 278, size = 210, y = 488;
    CLIP_UNITS.forEach(function (u, i) {
      var x = W / 2 + (i - 1.5) * gap, v = pad(t[u[0]]), L = last[u[0]] || (last[u[0]] = { v: v, at: -1e9 });
      if (L.v !== v) { L.v = v; L.at = el; }
      var p = ease((el - 150 - i * 130) / 900), k = ease((el - L.at) / 450);
      if (i) { // blinking separator before this unit
        ctx.globalAlpha = Math.min(1, el / 900) * (Math.floor(el / 500) % 2 ? 0.25 : 0.75) * fade;
        ctx.fillStyle = '#FF3977'; ctx.font = '400 150px ' + HEAD;
        ctx.fillText(':', x - gap / 2, y - 22);
      }
      ctx.save();
      ctx.globalAlpha = p * (0.3 + 0.7 * k) * fade;
      ctx.translate(x, y - size * 0.38 - size * 0.16 * (1 - k));
      ctx.scale(1.7 - 0.7 * p, 1.7 - 0.7 * p);
      if (p < 1 || fade < 1) ctx.filter = 'blur(' + (14 * (1 - p) + 18 * (1 - fade)).toFixed(1) + 'px)';
      ctx.fillStyle = '#FFFFFF'; ctx.font = '400 ' + size + 'px ' + HEAD;
      ctx.shadowColor = 'rgba(122,253,253,0.4)'; ctx.shadowBlur = 44;
      ctx.fillText(v, 0, size * 0.38);
      ctx.restore();
      ctx.globalAlpha = p * fade; ctx.fillStyle = '#93A6C4'; ctx.font = '700 22px ' + COND;
      text(ctx, u[1], x, y + 48, 6);
    });

    ctx.globalAlpha = ease((el - 900) / 600) * fade;
    ctx.fillStyle = '#93A6C4'; ctx.font = '400 22px Barlow, system-ui, sans-serif';
    text(ctx, 'Date only, no time announced · counting to 00:00 UTC, 30 November', W / 2, 626, 0);
    ctx.fillStyle = '#7AFDFD'; ctx.font = '700 18px ' + COND;
    text(ctx, 'MOTION-SCOUT.VERCEL.APP · @MOTIONSCOUT', W / 2, 676, 4);
    ctx.globalAlpha = 1;
  }
  // The launch clip: the clock runs out (…03, 02, 01, 00), then the title slams in. Z: ms of the slam.
  function launchZ(sec) { return sec >= 10 ? 3000 : 2000; }
  function drawLaunch(ctx, W, H, el, last, sec) {
    var Z = launchZ(sec);
    backdrop(ctx, W, H);
    var n =el < Z - 1800 ? 3 : el < Z - 1200 ? 2 : el < Z - 600 ? 1 : 0;
    if (el < Z + 300) drawCountdown(ctx, W, H, el, last, { d: 0, h: 0, m: 0, s: n }, 1 - ease((el - Z) / 300));
    if (el < Z) return;
    var monday = isMonday(), lines = monday ? ['IT’S MOTION', 'MONDAY'] : ['MOTION', 'IS LIVE'];
    ctx.globalAlpha = 1; ctx.fillStyle = '#93A6C4'; ctx.font = '700 22px ' + COND;
    text(ctx, '@MOTIONGAME_ · 11.30.2026', W / 2, 118, 7);
    slam(ctx, lines[0], W / 2, 330, 150, '#FFFFFF', 'rgba(122,253,253,0.4)', ease((el - Z) / 700), 4);
    slam(ctx, lines[1], W / 2, 535, 205, '#FF3977', 'rgba(255,57,119,0.6)', ease((el - Z - 160) / 700), 8);
    var f = (el - Z) / 700; // flash
    if (f < 1) {
      var g = ctx.createRadialGradient(W / 2, H * 0.55, 0, W / 2, H * 0.55, W * 0.7);
      g.addColorStop(0, 'rgba(255,57,119,' + (0.35 * (1 - f)).toFixed(3) + ')'); g.addColorStop(1, 'rgba(255,57,119,0)');
      ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }
    ctx.globalAlpha = ease((el - Z - 900) / 600);
    ctx.fillStyle = '#D6E0F0'; ctx.font = '500 26px Barlow, system-ui, sans-serif';
    text(ctx, 'Build your first deck under any star cap', W / 2, 616, 0);
    ctx.fillStyle = '#7AFDFD'; ctx.font = '700 20px ' + COND;
    text(ctx, 'MOTION-SCOUT.VERCEL.APP · @MOTIONSCOUT', W / 2, 668, 4);
    ctx.globalAlpha = 1;
  }

  // The clip controls inside a dialog. c: { draw(ctx, W, H, el, last, sec), sound(ac, dest, sec), name, post }
  function clipHtml(post) {
    return '<div class="cd-clip" hidden><span>Make a video clip</span>' +
      '<button type="button" class="cd-clip-btn" data-clip="5">5 s</button><button type="button" class="cd-clip-btn" data-clip="10">10 s</button>' +
      '<label class="cd-sound"><input type="checkbox" checked> Sound</label>' +
      '<a class="cd-post" target="_blank" rel="noopener" href="' + postUrl(post) + '">Post on X</a>' +
      '<p class="cd-clip-status" aria-live="polite">Save the clip, then add it to your post: X can’t attach a video from a link.</p></div>';
  }
  function wireClip(dlg, c) {
    var box = dlg.querySelector('.cd-clip'), status = dlg.querySelector('.cd-clip-status'), soundBox = dlg.querySelector('.cd-sound input'), busy = false;
    if (recType(false)) box.hidden = false;
    if (!recType(true)) { soundBox.checked = false; soundBox.parentNode.hidden = true; }
    function setBusy(b) { busy = b; [].forEach.call(dlg.querySelectorAll('.cd-clip-btn[data-clip], .cd-sound input'), function (x) { x.disabled = b; }); }
    function record(sec) {
      var sound = soundBox.checked, REC = recType(sound);
      if (busy || !REC) return;
      setBusy(true);
      status.textContent = 'Getting ready…';
      // The audio context starts here, inside the click, so the browser allows it.
      var ac = null, dest = null;
      if (sound) {
        try { ac = new (window.AudioContext || window.webkitAudioContext)(); dest = ac.createMediaStreamDestination(); }
        catch (e) { ac = null; REC = recType(false); }
      }
      var W = 1280, H = 720, cv = document.createElement('canvas');
      cv.width = W; cv.height = H; cv.className = 'cd-rec-canvas';
      document.body.appendChild(cv);
      var ctx = cv.getContext('2d');
      var fonts = document.fonts && document.fonts.load
        ? Promise.all([document.fonts.load('400 100px Anton'), document.fonts.load('700 20px "Barlow Condensed"'), document.fonts.load('400 20px Barlow'), document.fonts.load('500 20px Barlow')])
        : Promise.resolve();
      fonts.catch(function () { /* draw with fallback fonts */ }).then(function () {
        var stream = cv.captureStream(30), chunks = [], last = {}, timer, start;
        if (ac) stream = new MediaStream(stream.getVideoTracks().concat(dest.stream.getAudioTracks()));
        var rec = new MediaRecorder(stream, { mimeType: REC, videoBitsPerSecond: 8000000, audioBitsPerSecond: 192000 });
        rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
        rec.onerror = function () { finish(null); };
        rec.onstop = function () { finish(new Blob(chunks, { type: REC.split(';')[0] })); };
        function finish(blob) {
          clearInterval(timer);
          stream.getTracks().forEach(function (tr) { tr.stop(); });
          if (ac) ac.close().catch(function () { /* already closed */ });
          cv.remove();
          setBusy(false);
          if (!blob || !blob.size) { status.textContent = 'Couldn’t record the clip. Please try again.'; return; }
          var mp4 = /mp4/.test(REC), a = document.createElement('a'), url = URL.createObjectURL(blob);
          a.href = url; a.download = c.name + '-' + sec + 's.' + (mp4 ? 'mp4' : 'webm');
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
          status.textContent = mp4 ? 'Saved ' + a.download + '. Now Post on X and add the clip.' : 'Saved ' + a.download + '. X needs MP4: record it in Chrome, Edge or Safari for an MP4 file.';
        }
        // A 30 fps timer, not requestAnimationFrame: it keeps drawing even if the page is briefly not painted.
        function frame() {
          var el = performance.now() - start;
          c.draw(ctx, W, H, Math.min(el, sec * 1000), last, sec);
          status.textContent = 'Recording… ' + Math.min(sec, Math.floor(el / 1000) + 1) + ' / ' + sec + ' s. Keep this tab open.';
          if (el >= sec * 1000) { clearInterval(timer); rec.stop(); }
        }
        start = performance.now();
        c.draw(ctx, W, H, 0, last, sec);
        if (ac) { if (ac.resume) ac.resume(); c.sound(ac, dest, sec); }
        rec.start(250);
        timer = setInterval(frame, 1000 / 30);
      });
    }
    dlg.addEventListener('click', function (e) {
      var b = e.target.closest('[data-clip]');
      if (b) record(+b.dataset.clip);
    });
  }
  function makeDialog(html, label) {
    var d = document.createElement('dialog');
    d.className = 'cd-dlg';
    d.setAttribute('aria-labelledby', label);
    d.innerHTML = '<button type="button" class="cd-x" data-close aria-label="Close">×</button>' + html;
    // Backdrop click and the × close it (app.js handles [data-close] and backdrop clicks; this works without it too).
    d.addEventListener('click', function (e) { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
    document.body.appendChild(d);
    return d;
  }
  function openDialog(d) {
    d.classList.remove('cd-in');
    if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
    void d.offsetWidth; d.classList.add('cd-in');
  }

  /* ---------- after zero: "It's Motion Monday" / "Motion is live" ---------- */
  function livePill() {
    if (Date.now() >= LIVE_UNTIL || hidden(SS_HIDE_LIVE) || document.querySelector('.cd-live')) return;
    var monday = isMonday(), title = monday ? 'It’s Motion Monday' : 'Motion is live';
    var p = document.createElement('div');
    p.className = 'cd-float cd-live';
    p.innerHTML = '<button type="button" class="cd-open" aria-haspopup="dialog"><span class="cd-dot" aria-hidden="true"></span><span class="cd-lbl">' + title + '</span><span class="cd-mini">Build your deck →</span></button>' +
      '<button type="button" class="cd-hide" aria-label="Hide">×</button>';
    var post = title + ' 🚀\n\nBuild your first deck: ' + SITE + ' via @MotionScout #Mogathon';
    var d = makeDialog('<p class="cd-kicker">@motiongame_ · 11.30.2026</p><h2 id="cd-live-title" class="cd-date cd-live-title">' + title + '</h2>' +
      '<p class="cd-local">The Mogathon is on. Draft your first deck under any star cap, then submit it in Motion’s Homebase.</p>' +
      '<p class="cd-actions"><a class="cd-clip-btn cd-build" href="#build">Build your deck →</a>' +
      '<a class="cd-link" href="https://x.com/MotionScout" target="_blank" rel="noopener">Follow @MotionScout</a></p>' +
      clipHtml(post), 'cd-live-title');
    d.querySelector('.cd-build').addEventListener('click', function () { d.close(); });
    wireClip(d, {
      name: monday ? 'motion-monday' : 'motion-is-live', post: post, draw: drawLaunch,
      sound: function (ac, dest, sec) {
        var z = launchZ(sec) / 1000;
        clipSound(ac, dest, sec, { ticks: [z - 1.8, z - 1.2, z - 0.6].filter(function (x) { return x > 0; }), braams: [[z, 0.095, Math.min(3.8, sec - z)]], swellAt: z });
      }
    });
    p.querySelector('.cd-open').addEventListener('click', function () { openDialog(d); });
    p.querySelector('.cd-hide').addEventListener('click', function () { hide(SS_HIDE_LIVE); p.remove(); });
    document.body.appendChild(p);
  }

  /* ---------- before zero: the countdown ---------- */
  function countdown() {
    var pill = document.createElement('div');
    pill.className = 'cd-float';
    pill.innerHTML = '<button type="button" class="cd-open" aria-haspopup="dialog" aria-label="Countdown to 11.30.2026">' +
      '<span class="cd-dot" aria-hidden="true"></span><span class="cd-lbl">11.30</span><span class="cd-mini"></span></button>' +
      '<button type="button" class="cd-hide" aria-label="Hide the countdown">×</button>';
    var UNITS = [['d', 'Days'], ['h', 'Hours'], ['m', 'Minutes'], ['s', 'Seconds']];
    var local = new Date(TARGET).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    var post = 'The countdown to Motion is on ⏳ 11.30\n\nTrack it live: ' + SITE + ' via @MotionScout #Mogathon';
    var dlg = makeDialog('<p class="cd-kicker">@motiongame_ · countdown</p><h2 id="cd-title" class="cd-date">11.30.2026</h2>' +
      '<div class="cd-grid">' + UNITS.map(function (u, i) {
        return (i ? '<span class="cd-sep" aria-hidden="true">:</span>' : '') +
          '<div class="cd-unit" style="--i:' + i + '"><b data-u="' + u[0] + '">00</b><span>' + u[1] + '</span></div>';
      }).join('') + '</div>' +
      '<p class="cd-local">Motion announced the date only, not the time. This counts down to the start of 30 November, 00:00 UTC (' + local + ' your time).</p>' +
      '<a class="cd-link" href="https://x.com/motiongame_" target="_blank" rel="noopener">Follow @motiongame_ on X</a>' + clipHtml(post), 'cd-title');
    document.body.appendChild(pill);
    var mini = pill.querySelector('.cd-mini'), cells = {}, timer;
    UNITS.forEach(function (u) { cells[u[0]] = dlg.querySelector('[data-u="' + u[0] + '"]'); });
    function toLive() { if (pill.parentNode) { pill.remove(); livePill(); } }
    function tick() {
      var t = left();
      mini.textContent = t.d + 'd ' + pad(t.h) + ':' + pad(t.m) + ':' + pad(t.s);
      if (dlg.open) {
        UNITS.forEach(function (u) {
          var el = cells[u[0]], v = pad(t[u[0]]);
          if (el.textContent === v) return;
          el.textContent = v;
          el.classList.remove('tick'); void el.offsetWidth; el.classList.add('tick'); // replay the drop-in
        });
      }
      if (t.done) {
        clearInterval(timer);
        mini.textContent = 'It’s Motion Monday';
        dlg.querySelector('.cd-kicker').textContent = '@motiongame_ · it’s Motion Monday';
        setTimeout(function () { if (!dlg.open) toLive(); }, 4000); // the live pill takes over
        dlg.addEventListener('close', toLive);
      }
    }
    pill.querySelector('.cd-open').addEventListener('click', function () { tick(); openDialog(dlg); });
    pill.querySelector('.cd-hide').addEventListener('click', function () { hide(SS_HIDE); pill.remove(); });
    wireClip(dlg, {
      name: 'motion-countdown', post: post,
      draw: function (ctx, W, H, el, last) { backdrop(ctx, W, H); drawCountdown(ctx, W, H, el, last, left()); },
      sound: function (ac, dest, sec) {
        var first = ((TARGET - Date.now()) % 1000) / 1000, ticks = [];
        for (var tt = first; tt < sec - 0.1; tt += 1) ticks.push(tt);
        clipSound(ac, dest, sec, { ticks: ticks, braams: [[0.15, 0.075, 3.8]] });
      }
    });
    tick();
    timer = setInterval(tick, 1000);
  }

  if (Date.now() >= TARGET) livePill();
  else if (!hidden(SS_HIDE)) countdown();
})();
