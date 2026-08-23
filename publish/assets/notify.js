/* Aman Pharma branded notifications */
(function () {
  var LOGO = 'assets/aammaann.jpg';
  var ICONS = { success: '\u2713', error: '\u2715', warn: '!', info: 'i' };

  function ensureContainers() {
    if (document.getElementById('toastWrap')) return;

    var wrap = document.createElement('div');
    wrap.className = 'toast-wrap';
    wrap.id = 'toastWrap';
    document.body.appendChild(wrap);

    var backdrop = document.createElement('div');
    backdrop.className = 'dlg-backdrop';
    backdrop.id = 'dlgBackdrop';
    document.body.appendChild(backdrop);

    var dlg = document.createElement('div');
    dlg.className = 'dlg info';
    dlg.id = 'confirmDialog';
    dlg.setAttribute('role', 'dialog');
    dlg.setAttribute('aria-modal', 'true');
    dlg.innerHTML =
      '<div class="dlg-logo-wrap"><img class="dlg-logo" alt="Aman Pharma"></div>' +
      '<h3 class="dlg-title"></h3>' +
      '<p class="dlg-msg"></p>' +
      '<div class="dlg-actions">' +
        '<button class="btn btn-ghost dlg-cancel"></button>' +
        '<button class="btn btn-primary dlg-confirm"></button>' +
      '</div>';
    var logoImg = dlg.querySelector('.dlg-logo');
    logoImg.src = LOGO;
    logoImg.onerror = function () { logoImg.style.display = 'none'; };
    document.body.appendChild(dlg);
  }

  function notify(message, opts) {
    opts = opts || {};
    var type = opts.type || 'info';
    var title = opts.title || '';
    var duration = opts.duration != null ? opts.duration : 4000;
    ensureContainers();
    var wrap = document.getElementById('toastWrap');

    var el = document.createElement('div');
    el.className = 'toast toast-' + type;
    el.setAttribute('role', 'status');
    el.innerHTML =
      '<div class="toast-logo-wrap"><img class="toast-logo" alt=""><span class="toast-icon-badge">' + (ICONS[type] || 'i') + '</span></div>' +
      '<div class="toast-body">' +
        (title ? '<div class="toast-title"></div>' : '') +
        '<div class="toast-msg"></div>' +
      '</div>' +
      '<button class="toast-close" aria-label="Dismiss">\u2715</button>' +
      '<div class="toast-bar"></div>';
    var img = el.querySelector('.toast-logo');
    img.src = LOGO;
    img.onerror = function () { img.style.display = 'none'; };
    if (title) el.querySelector('.toast-title').textContent = title;
    el.querySelector('.toast-msg').textContent = message;
    wrap.appendChild(el);

    var bar = el.querySelector('.toast-bar');
    var elapsed = 0;
    var last = performance.now();
    var raf = null;

    function dismiss() {
      if (raf) cancelAnimationFrame(raf);
      el.classList.add('leaving');
      setTimeout(function () { el.remove(); }, 320);
    }

    function tick(now) {
      elapsed += now - last;
      last = now;
      var pct = Math.min(100, (elapsed / duration) * 100);
      bar.style.transform = 'scaleX(' + (1 - pct / 100) + ')';
      if (elapsed >= duration) { dismiss(); return; }
      raf = requestAnimationFrame(tick);
    }

    el.querySelector('.toast-close').addEventListener('click', dismiss);
    el.addEventListener('mouseenter', function () { if (raf) cancelAnimationFrame(raf); });
    el.addEventListener('mouseleave', function () { last = performance.now(); raf = requestAnimationFrame(tick); });
    raf = requestAnimationFrame(tick);
  }

  function confirmDialog(opts) {
    return new Promise(function (resolve) {
      ensureContainers();
      var dlg = document.getElementById('confirmDialog');
      var backdrop = document.getElementById('dlgBackdrop');
      dlg.className = 'dlg ' + (opts.iconClass || 'info');
      dlg.querySelector('.dlg-title').textContent = opts.title || '';
      dlg.querySelector('.dlg-msg').textContent = opts.message || '';
      var confirmBtn = dlg.querySelector('.dlg-confirm');
      confirmBtn.textContent = opts.confirmLabel || 'Confirm';
      var cancelBtn = dlg.querySelector('.dlg-cancel');
      cancelBtn.textContent = opts.cancelLabel || 'Cancel';
      cancelBtn.style.display = opts.showCancel === false ? 'none' : '';
      dlg.classList.add('open');
      backdrop.classList.add('active');

      var settled = false;
      function done(val) {
        if (settled) return;
        settled = true;
        dlg.classList.remove('open');
        backdrop.classList.remove('active');
        backdrop.onclick = null;
        cancelBtn.onclick = null;
        confirmBtn.onclick = null;
        resolve(val);
      }
      backdrop.onclick = function () { done(false); };
      cancelBtn.onclick = function () { done(false); };
      confirmBtn.onclick = function () { done(true); };
    });
  }

  window.notify = notify;
  window.confirmDialog = confirmDialog;
  window.alert = function (message) {
    notify(message == null ? '' : String(message), { type: 'info' });
  };
})();
