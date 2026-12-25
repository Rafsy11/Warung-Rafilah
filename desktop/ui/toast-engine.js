/* Fahinex POS Offline — Zero-Dependency shadcn/ui Base UI Toast Engine (1:1 Parity) */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.FahinexToast = api.defaultToast;
    root.createFahinexToastEngine = api.createToastEngine;
  }
})(typeof window !== 'undefined' ? window : globalThis, function (globalScope) {
  'use strict';

  var DEFAULT_LIMIT = 3;
  var DEFAULT_TIMEOUT_MS = 5000;
  var WARNING_TIMEOUT_MS = 6000;
  var ERROR_TIMEOUT_MS = 7000;
  var DEDUPE_WINDOW_MS = 1200;
  var MAX_DEFERRED = 8;
  var EXIT_DURATION_MS = 500;
  var REDUCED_EXIT_DURATION_MS = 110;
  var SWIPE_DISMISS_DISTANCE_PX = 72;
  var SWIPE_DISMISS_VELOCITY = 0.45;
  var SWIPE_LOCK_THRESHOLD_PX = 6;
  var FALLBACK_HEIGHT_PX = 62;
  var MIN_TOAST_HEIGHT_PX = 44;
  var MAX_TOAST_HEIGHT_PX = 224;
  var MAX_TOAST_VIEWPORT_RATIO = 0.45;
  var MODAL_SELECTOR = 'dialog[open], [role="dialog"][aria-modal="true"]';
  var SVG_NS = 'http://www.w3.org/2000/svg';

  var ICON_DEFS = {
    success: [
      ['circle', { cx: '12', cy: '12', r: '10' }],
      ['path', { d: 'm9 12 2 2 4-4' }],
    ],
    info: [
      ['circle', { cx: '12', cy: '12', r: '10' }],
      ['path', { d: 'M12 16v-4' }],
      ['path', { d: 'M12 8h.01' }],
    ],
    warning: [
      ['path', { d: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3' }],
      ['path', { d: 'M12 9v4' }],
      ['path', { d: 'M12 17h.01' }],
    ],
    error: [
      ['path', { d: 'm15 9-6 6' }],
      ['path', { d: 'm9 9 6 6' }],
      ['path', { d: 'M2.586 16.726A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2h6.624a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586z' }],
    ],
    loading: [
      ['path', { d: 'M21 12a9 9 0 1 1-6.219-8.56' }],
    ],
    close: [
      ['path', { d: 'M18 6 6 18' }],
      ['path', { d: 'm6 6 12 12' }],
    ],
  };

  function getDoc(opts) {
    if (opts && opts.document) return opts.document;
    return typeof document !== 'undefined' ? document : null;
  }

  function getWin(opts) {
    if (opts && opts.window) return opts.window;
    return globalScope || null;
  }

  function prefersReducedMotion(win) {
    try {
      return Boolean(
        win &&
          typeof win.matchMedia === 'function' &&
          win.matchMedia('(prefers-reduced-motion: reduce)').matches
      );
    } catch (_) {
      return false;
    }
  }

  function supportsPopover(win, doc) {
    try {
      var ctor = win && win.HTMLElement ? win.HTMLElement : typeof HTMLElement !== 'undefined' ? HTMLElement : null;
      if (!ctor || !ctor.prototype) return false;
      return Object.prototype.hasOwnProperty.call(ctor.prototype, 'popover');
    } catch (_) {
      return Boolean(doc && doc.createElement && 'popover' in doc.createElement('div'));
    }
  }

  function rubberBand(delta) {
    var sign = delta < 0 ? -1 : 1;
    var mag = Math.abs(delta);
    return sign * Math.min(28, Math.pow(mag, 0.52) * 1.1);
  }

  function buildSvgIcon(doc, name, extraClass) {
    var defs = ICON_DEFS[name];
    if (!defs) return null;
    var svg = doc.createElementNS ? doc.createElementNS(SVG_NS, 'svg') : doc.createElement('svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    if (extraClass) {
      svg.setAttribute('class', extraClass);
    }
    for (var i = 0; i < defs.length; i += 1) {
      var spec = defs[i];
      var node = doc.createElementNS ? doc.createElementNS(SVG_NS, spec[0]) : doc.createElement(spec[0]);
      var attrs = spec[1];
      for (var key in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, key)) {
          node.setAttribute(key, attrs[key]);
        }
      }
      svg.appendChild(node);
    }
    return svg;
  }

  function resolveShowTimeout(type, options) {
    if (options && options.durationMs !== undefined) {
      if (options.durationMs === null || options.durationMs <= 0) return 0;
      return options.durationMs;
    }
    if (options && typeof options.timeout === 'number') {
      return options.timeout > 0 ? options.timeout : 0;
    }
    if (type === 'loading') {
      return 0;
    }
    if (type === 'error') {
      return ERROR_TIMEOUT_MS;
    }
    if (type === 'warning') {
      return WARNING_TIMEOUT_MS;
    }
    return DEFAULT_TIMEOUT_MS;
  }

  function isInteractiveTarget(target) {
    if (!target || typeof target.closest !== 'function') return false;
    return Boolean(target.closest('button, a, input, textarea, select, [data-base-ui-swipe-ignore]'));
  }

  function createToastEngine(opts) {
    var config = opts || {};
    var limit = typeof config.limit === 'number' && config.limit > 0 ? config.limit : DEFAULT_LIMIT;
    var defaultTimeout =
      typeof config.timeout === 'number' && config.timeout >= 0 ? config.timeout : DEFAULT_TIMEOUT_MS;
    var dedupeWindowMs =
      typeof config.dedupeWindowMs === 'number' ? config.dedupeWindowMs : DEDUPE_WINDOW_MS;
    var customExitMs = typeof config.exitDurationMs === 'number' ? config.exitDurationMs : null;
    var nowFn = typeof config.now === 'function' ? config.now : function () { return Date.now(); };
    var setTimer = typeof config.setTimeout === 'function' ? config.setTimeout : setTimeout;
    var clearTimer = typeof config.clearTimeout === 'function' ? config.clearTimeout : clearTimeout;
    var raf =
      typeof config.requestAnimationFrame === 'function'
        ? config.requestAnimationFrame
        : function (fn) {
            var win = getWin(config);
            if (win && typeof win.requestAnimationFrame === 'function') {
              return win.requestAnimationFrame(fn);
            }
            return setTimer(fn, 16);
          };

    var idSeq = 0;
    var items = [];
    var deferred = [];
    var expanded = false;
    var hovered = false;
    var focusedInside = false;
    var prevFocusEl = null;
    var bound = false;
    var viewportEl = null;
    var modalObserver = null;

    function getDocSafe() {
      return getDoc(config);
    }

    function getWinSafe() {
      return getWin(config);
    }

    function ensureViewport() {
      var doc = getDocSafe();
      if (!doc) return null;
      if (config.viewport) {
        viewportEl = config.viewport;
      } else if (!viewportEl || (doc.body && viewportEl.isConnected === false)) {
        viewportEl = doc.getElementById('toast-viewport');
      }
      if (!viewportEl && doc.body && doc.createElement) {
        viewportEl = doc.createElement('div');
        viewportEl.id = 'toast-viewport';
        viewportEl.setAttribute('data-slot', 'toast-viewport');
        viewportEl.setAttribute('role', 'region');
        viewportEl.setAttribute('tabindex', '-1');
        viewportEl.setAttribute('aria-live', 'polite');
        viewportEl.setAttribute('aria-atomic', 'false');
        viewportEl.setAttribute('aria-relevant', 'additions text');
        viewportEl.setAttribute('aria-label', 'Notifikasi');
        doc.body.appendChild(viewportEl);
      }
      if (viewportEl && !bound) {
        bindViewportEvents(viewportEl);
        bound = true;
      }
      return viewportEl;
    }

    function hasOpenModal() {
      var doc = getDocSafe();
      if (!doc || typeof doc.querySelector !== 'function') return false;
      return Boolean(doc.querySelector(MODAL_SELECTOR));
    }

    function syncPopoverState() {
      var vp = ensureViewport();
      if (!vp) return;
      var activeCount = 0;
      for (var i = 0; i < items.length; i += 1) {
        if (!items[i].removed) activeCount += 1;
      }
      if (activeCount > 0) {
        vp.setAttribute('data-open', 'true');
      } else {
        vp.removeAttribute('data-open');
      }

      var win = getWinSafe();
      var doc = getDocSafe();
      if (!supportsPopover(win, doc)) return;
      if (vp.getAttribute('popover') !== 'manual') {
        vp.setAttribute('popover', 'manual');
      }
      try {
        var isOpen = typeof vp.matches === 'function' ? vp.matches(':popover-open') : false;
        if (activeCount > 0 && !isOpen && typeof vp.showPopover === 'function') {
          vp.showPopover();
        } else if (activeCount === 0 && isOpen && typeof vp.hidePopover === 'function') {
          vp.hidePopover();
        }
      } catch (_) {
        // Ignore InvalidStateError during rapid transitions
      }
    }

    function getMaxToastHeight() {
      var win = getWinSafe();
      if (win && typeof win.innerHeight === 'number' && win.innerHeight > 0) {
        return Math.max(MIN_TOAST_HEIGHT_PX, Math.min(MAX_TOAST_HEIGHT_PX, Math.floor(win.innerHeight * MAX_TOAST_VIEWPORT_RATIO)));
      }
      return MAX_TOAST_HEIGHT_PX;
    }

    function measureHeight(el) {
      if (!el) return FALLBACK_HEIGHT_PX;
      var hasStyle = Boolean(
        el.style &&
          typeof el.style.setProperty === 'function' &&
          typeof el.style.removeProperty === 'function'
      );
      if (hasStyle) {
        // Temporarily release CSS --height constraint so natural height is measured accurately.
        el.style.setProperty('block-size', 'auto');
        el.style.setProperty('height', 'auto');
      }
      var rawHeight = 0;
      if (el.offsetHeight && el.offsetHeight > 0) {
        rawHeight = el.offsetHeight;
      } else if (typeof el.getBoundingClientRect === 'function') {
        var rect = el.getBoundingClientRect();
        if (rect && rect.height > 0) rawHeight = rect.height;
      }
      if (hasStyle) {
        el.style.removeProperty('block-size');
        el.style.removeProperty('height');
      }
      if (rawHeight <= 0) return FALLBACK_HEIGHT_PX;
      return Math.max(MIN_TOAST_HEIGHT_PX, Math.min(getMaxToastHeight(), Math.ceil(rawHeight)));
    }

    function updateLayout() {
      var vp = ensureViewport();
      if (!vp) return;

      var activeItems = [];
      for (var i = 0; i < items.length; i += 1) {
        if (!items[i].removed) activeItems.push(items[i]);
      }

      var frontmostHeight = activeItems.length > 0 ? activeItems[0].naturalHeight || FALLBACK_HEIGHT_PX : 0;
      if (vp.style && typeof vp.style.setProperty === 'function') {
        if (activeItems.length > 0) {
          vp.style.setProperty('--toast-frontmost-height', frontmostHeight + 'px');
        } else {
          vp.style.removeProperty('--toast-frontmost-height');
        }
      }

      if (expanded) {
        vp.setAttribute('data-expanded', '');
      } else {
        vp.removeAttribute('data-expanded');
      }

      var offsetY = 0;
      for (var idx = 0; idx < activeItems.length; idx += 1) {
        var item = activeItems[idx];
        var el = item.el;
        var contentEl = item.contentEl;
        var h = item.naturalHeight || FALLBACK_HEIGHT_PX;
        if (el) {
          if (el.style && typeof el.style.setProperty === 'function') {
            el.style.setProperty('--toast-index', String(idx));
            el.style.setProperty('--toast-height', h + 'px');
            el.style.setProperty('--toast-offset-y', offsetY + 'px');
          }
          if (expanded) {
            el.setAttribute('data-expanded', '');
          } else {
            el.removeAttribute('data-expanded');
          }
          if (idx >= limit) {
            el.setAttribute('data-limited', '');
            el.setAttribute('inert', '');
            el.inert = true;
          } else {
            el.removeAttribute('data-limited');
            el.removeAttribute('inert');
            el.inert = false;
          }
        }
        if (contentEl) {
          if (idx >= 1) {
            contentEl.setAttribute('data-behind', '');
          } else {
            contentEl.removeAttribute('data-behind');
          }
          if (expanded) {
            contentEl.setAttribute('data-expanded', '');
          } else {
            contentEl.removeAttribute('data-expanded');
          }
        }
        offsetY += h;
      }

      syncPopoverState();
    }

    function pauseTimer(item) {
      if (item.timeoutId !== null) {
        clearTimer(item.timeoutId);
        item.timeoutId = null;
        if (item.startedAt !== null) {
          var elapsed = nowFn() - item.startedAt;
          item.remainingMs = Math.max(0, item.remainingMs - elapsed);
        }
      }
      item.startedAt = null;
    }

    function startOrResumeTimer(item) {
      if (item.ending || item.removed) return;
      if (item.timeout <= 0 || item.remainingMs <= 0) return;
      if (expanded || hovered || focusedInside) {
        pauseTimer(item);
        return;
      }
      if (item.timeoutId !== null) return;
      item.startedAt = nowFn();
      var delay = Math.max(20, item.remainingMs);
      item.timeoutId = setTimer(function () {
        item.timeoutId = null;
        item.startedAt = null;
        closeToast(item.id);
      }, delay);
    }

    function syncAllTimers() {
      for (var i = 0; i < items.length; i += 1) {
        if (expanded || hovered || focusedInside) {
          pauseTimer(items[i]);
        } else {
          startOrResumeTimer(items[i]);
        }
      }
    }

    function setExpanded(nextExpanded) {
      if (expanded === nextExpanded) return;
      expanded = nextExpanded;
      updateLayout();
      syncAllTimers();
    }

    function attachSwipeHandlers(item) {
      var el = item.el;
      if (!el || typeof el.addEventListener !== 'function') return;
      var activePointerId = null;
      var startX = 0;
      var startY = 0;
      var lastX = 0;
      var lastY = 0;
      var lastTime = 0;
      var vx = 0;
      var vy = 0;
      var lockAxis = null;
      var swiping = false;

      function resetSwipeVisuals() {
        el.removeAttribute('data-swiping');
        el.removeAttribute('data-swipe-direction');
        if (el.style && typeof el.style.setProperty === 'function') {
          el.style.setProperty('--toast-swipe-movement-x', '0px');
          el.style.setProperty('--toast-swipe-movement-y', '0px');
        }
      }

      el.addEventListener('pointerdown', function (e) {
        if (item.ending || item.removed) return;
        if (e.button !== undefined && e.button !== 0) return;
        if (isInteractiveTarget(e.target)) return;
        activePointerId = e.pointerId !== undefined ? e.pointerId : 1;
        startX = e.clientX || 0;
        startY = e.clientY || 0;
        lastX = startX;
        lastY = startY;
        lastTime = nowFn();
        vx = 0;
        vy = 0;
        lockAxis = null;
        swiping = false;
        pauseTimer(item);
        if (typeof el.setPointerCapture === 'function' && e.pointerId !== undefined) {
          try {
            el.setPointerCapture(e.pointerId);
          } catch (_) {
            // Ignore synthetic pointer events
          }
        }
      });

      el.addEventListener('pointermove', function (e) {
        var pid = e.pointerId !== undefined ? e.pointerId : 1;
        if (activePointerId === null || pid !== activePointerId) return;
        var cx = e.clientX || 0;
        var cy = e.clientY || 0;
        var dx = cx - startX;
        var dy = cy - startY;
        var t = nowFn();
        var dt = Math.max(1, t - lastTime);
        vx = (cx - lastX) / dt;
        vy = (cy - lastY) / dt;
        lastX = cx;
        lastY = cy;
        lastTime = t;

        if (!lockAxis) {
          if (Math.abs(dx) < SWIPE_LOCK_THRESHOLD_PX && Math.abs(dy) < SWIPE_LOCK_THRESHOLD_PX) {
            return;
          }
          lockAxis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
          swiping = true;
          el.setAttribute('data-swiping', '');
        }

        if (lockAxis === 'x') {
          var moveX = dx >= 0 ? dx : rubberBand(dx);
          if (el.style && typeof el.style.setProperty === 'function') {
            el.style.setProperty('--toast-swipe-movement-x', moveX.toFixed(2) + 'px');
            el.style.setProperty('--toast-swipe-movement-y', '0px');
          }
          if (dx >= 0) {
            el.setAttribute('data-swipe-direction', 'right');
          } else {
            el.removeAttribute('data-swipe-direction');
          }
        } else {
          var moveY = dy >= 0 ? dy : rubberBand(dy);
          if (el.style && typeof el.style.setProperty === 'function') {
            el.style.setProperty('--toast-swipe-movement-x', '0px');
            el.style.setProperty('--toast-swipe-movement-y', moveY.toFixed(2) + 'px');
          }
          if (dy >= 0) {
            el.setAttribute('data-swipe-direction', 'down');
          } else {
            el.removeAttribute('data-swipe-direction');
          }
        }
      });

      function endSwipe(e, cancelled) {
        var pid = e.pointerId !== undefined ? e.pointerId : 1;
        if (activePointerId === null || pid !== activePointerId) return;
        var dx = (e.clientX !== undefined ? e.clientX : lastX) - startX;
        var dy = (e.clientY !== undefined ? e.clientY : lastY) - startY;
        var wasSwiping = swiping;
        var axis = lockAxis;
        activePointerId = null;
        swiping = false;
        lockAxis = null;

        if (typeof el.releasePointerCapture === 'function' && e.pointerId !== undefined) {
          try {
            el.releasePointerCapture(e.pointerId);
          } catch (_) {
            // Ignore
          }
        }

        el.removeAttribute('data-swiping');

        if (!cancelled && wasSwiping) {
          if (axis === 'x' && dx > 0 && (dx >= SWIPE_DISMISS_DISTANCE_PX || vx >= SWIPE_DISMISS_VELOCITY)) {
            closeToast(item.id, 'right');
            return;
          }
          if (axis === 'y' && dy > 0 && (dy >= SWIPE_DISMISS_DISTANCE_PX || vy >= SWIPE_DISMISS_VELOCITY)) {
            closeToast(item.id, 'down');
            return;
          }
        }

        resetSwipeVisuals();
        startOrResumeTimer(item);
      }

      el.addEventListener('pointerup', function (e) {
        endSwipe(e, false);
      });
      el.addEventListener('pointercancel', function (e) {
        endSwipe(e, true);
      });
    }

    function bindViewportEvents(vp) {
      if (!vp || typeof vp.addEventListener !== 'function') return;

      vp.addEventListener('pointerenter', function () {
        hovered = true;
        setExpanded(true);
      });

      vp.addEventListener('pointerleave', function () {
        hovered = false;
        if (!focusedInside) {
          setExpanded(false);
        }
      });

      vp.addEventListener('focusin', function (e) {
        var doc = getDocSafe();
        if (!focusedInside && e.relatedTarget && vp.contains && !vp.contains(e.relatedTarget)) {
          prevFocusEl = e.relatedTarget;
        } else if (!focusedInside && doc && doc.activeElement && vp.contains && !vp.contains(doc.activeElement)) {
          prevFocusEl = doc.activeElement;
        }
        focusedInside = true;
        setExpanded(true);
      });

      vp.addEventListener('focusout', function (e) {
        var nextTarget = e.relatedTarget || null;
        if (nextTarget && vp.contains && vp.contains(nextTarget)) {
          return;
        }
        focusedInside = false;
        if (!hovered) {
          setExpanded(false);
        }
      });

      var win = getWinSafe();
      if (win && typeof win.addEventListener === 'function') {
        win.addEventListener('resize', function () {
          if (items.length === 0) return;
          for (var i = 0; i < items.length; i += 1) {
            if (!items[i].removed && items[i].el) {
              items[i].naturalHeight = measureHeight(items[i].el);
            }
          }
          updateLayout();
        });
      }

      var doc = getDocSafe();
      if (doc && typeof doc.addEventListener === 'function') {
        doc.addEventListener('keydown', function (e) {
          if (e.key !== 'F6') return;
          var activeCount = 0;
          for (var i = 0; i < items.length; i += 1) {
            if (!items[i].removed && !items[i].ending) activeCount += 1;
          }
          if (activeCount === 0) return;
          e.preventDefault();
          if (focusedInside) {
            if (prevFocusEl && prevFocusEl.isConnected !== false && typeof prevFocusEl.focus === 'function') {
              prevFocusEl.focus();
            }
            focusedInside = false;
            if (!hovered) setExpanded(false);
          } else {
            if (doc.activeElement && vp.contains && !vp.contains(doc.activeElement)) {
              prevFocusEl = doc.activeElement;
            }
            if (typeof vp.focus === 'function') {
              vp.focus();
            }
            focusedInside = true;
            setExpanded(true);
          }
        });
      }
    }

    function renderCardContent(item) {
      var doc = getDocSafe();
      if (!doc || !item.contentEl) return;
      var content = item.contentEl;
      content.replaceChildren();

      if (item.type) {
        var iconName = ICON_DEFS[item.type] ? item.type : null;
        if (iconName) {
          var iconWrap = doc.createElement('span');
          iconWrap.setAttribute('data-slot', 'toast-icon');
          iconWrap.className = 'shadcn-toast-icon';
          var extraClass =
            iconName === 'error'
              ? 'shadcn-toast-icon--error'
              : iconName === 'loading'
                ? 'shadcn-toast-icon-spin'
                : '';
          var svg = buildSvgIcon(doc, iconName, extraClass);
          if (svg) iconWrap.appendChild(svg);
          content.appendChild(iconWrap);
        }
      }

      var main = doc.createElement('div');
      main.className = 'shadcn-toast-main';

      var body = doc.createElement('div');
      body.className = 'shadcn-toast-body';

      if (item.title) {
        var titleEl = doc.createElement('h2');
        titleEl.id = item.id + '-title';
        titleEl.setAttribute('data-slot', 'toast-title');
        titleEl.className = 'shadcn-toast-title';
        titleEl.textContent = item.title;
        body.appendChild(titleEl);
        item.el.setAttribute('aria-labelledby', titleEl.id);
      } else {
        item.el.removeAttribute('aria-labelledby');
      }

      if (item.description) {
        var descEl = doc.createElement('p');
        descEl.id = item.id + '-description';
        descEl.setAttribute('data-slot', 'toast-description');
        descEl.className = 'shadcn-toast-description';
        descEl.textContent = item.description;
        body.appendChild(descEl);
        item.el.setAttribute('aria-describedby', descEl.id);
      } else {
        item.el.removeAttribute('aria-describedby');
      }

      main.appendChild(body);

      if (item.actionProps && item.actionProps.children) {
        var actionBtn = doc.createElement('button');
        actionBtn.type = 'button';
        actionBtn.setAttribute('data-slot', 'toast-action');
        actionBtn.className = 'shadcn-toast-action';
        actionBtn.textContent = String(item.actionProps.children);
        actionBtn.addEventListener('click', function (ev) {
          var handler = item.actionProps && item.actionProps.onClick;
          if (typeof handler === 'function') {
            handler(ev);
          } else {
            closeToast(item.id);
          }
        });
        main.appendChild(actionBtn);
      }

      content.appendChild(main);

      var closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.setAttribute('data-slot', 'toast-close');
      closeBtn.setAttribute('aria-label', 'Tutup notifikasi');
      closeBtn.className = 'shadcn-toast-close';
      var xSvg = buildSvgIcon(doc, 'close', '');
      if (xSvg) closeBtn.appendChild(xSvg);
      closeBtn.addEventListener('click', function () {
        closeToast(item.id);
      });
      content.appendChild(closeBtn);
    }

    function applyCardAttributes(item) {
      if (!item.el) return;
      item.el.setAttribute('role', item.priority === 'high' ? 'alertdialog' : 'dialog');
      item.el.setAttribute('aria-modal', 'false');
      item.el.setAttribute('tabindex', '0');
      if (item.type) {
        item.el.setAttribute('data-type', item.type);
      } else {
        item.el.removeAttribute('data-type');
      }
    }

    function disconnectModalObserver() {
      if (modalObserver) {
        modalObserver.disconnect();
        modalObserver = null;
      }
    }

    function flushDeferred() {
      if (hasOpenModal() || deferred.length === 0) return;
      var batch = deferred.slice();
      deferred = [];
      disconnectModalObserver();
      for (var i = 0; i < batch.length; i += 1) {
        mountOrDedupe(batch[i], true);
      }
    }

    function ensureModalObserver() {
      var doc = getDocSafe();
      var win = getWinSafe();
      var MO = (win && win.MutationObserver) || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
      if (modalObserver || !MO || !doc || !doc.body) return;
      modalObserver = new MO(function () {
        flushDeferred();
      });
      modalObserver.observe(doc.body, {
        subtree: true,
        attributes: true,
        attributeFilter: ['open', 'aria-modal'],
        childList: true,
      });
    }

    function findItem(id) {
      for (var i = 0; i < items.length; i += 1) {
        if (items[i].id === id) return items[i];
      }
      return null;
    }

    function finalizeRemoval(item) {
      if (item.removed) return;
      item.removed = true;
      pauseTimer(item);
      if (item.exitTimerId !== null) {
        clearTimer(item.exitTimerId);
        item.exitTimerId = null;
      }
      var vp = ensureViewport();
      var wasFocusedHere = false;
      var doc = getDocSafe();
      if (item.el && doc && doc.activeElement && item.el.contains && item.el.contains(doc.activeElement)) {
        wasFocusedHere = true;
      }
      if (item.el && typeof item.el.remove === 'function') {
        item.el.remove();
      } else if (vp && vp.children && item.el) {
        var cIdx = vp.children.indexOf(item.el);
        if (cIdx >= 0) vp.children.splice(cIdx, 1);
      }
      var nextItems = [];
      for (var i = 0; i < items.length; i += 1) {
        if (items[i].id !== item.id) nextItems.push(items[i]);
      }
      items = nextItems;
      if (items.length === 0) {
        expanded = false;
        hovered = false;
        focusedInside = false;
      }
      updateLayout();

      if (wasFocusedHere) {
        if (items.length > 0 && items[0].el && typeof items[0].el.focus === 'function') {
          items[0].el.focus();
        } else if (prevFocusEl && prevFocusEl.isConnected !== false && typeof prevFocusEl.focus === 'function') {
          prevFocusEl.focus();
          prevFocusEl = null;
        }
      }

      if (typeof item.onRemove === 'function') {
        item.onRemove();
      }
    }

    function closeToast(id, swipeDirection) {
      if (!id) {
        var ids = items.map(function (t) { return t.id; });
        for (var k = 0; k < ids.length; k += 1) {
          closeToast(ids[k]);
        }
        return;
      }

      deferred = deferred.filter(function (entry) {
        return entry.id !== id;
      });

      var item = findItem(id);
      if (!item || item.ending || item.removed) return;
      item.ending = true;
      pauseTimer(item);

      if (item.el) {
        if (swipeDirection) {
          item.el.setAttribute('data-swipe-direction', swipeDirection);
        }
        item.el.setAttribute('data-ending-style', '');
      }

      if (typeof item.onClose === 'function') {
        item.onClose();
      }

      var exitMs = customExitMs !== null
        ? customExitMs
        : prefersReducedMotion(getWinSafe())
          ? REDUCED_EXIT_DURATION_MS
          : EXIT_DURATION_MS;

      if (exitMs <= 0) {
        finalizeRemoval(item);
        return;
      }

      item.exitTimerId = setTimer(function () {
        item.exitTimerId = null;
        finalizeRemoval(item);
      }, exitMs);
    }

    function mountOrDedupe(spec, skipModalCheck) {
      var now = nowFn();
      var titleStr = spec.title ? String(spec.title).trim() : '';
      var descStr = spec.description ? String(spec.description).trim() : '';
      var typeStr = spec.type ? String(spec.type) : '';

      if (!titleStr && !descStr) return '';

      if (!skipModalCheck && hasOpenModal()) {
        var tail = deferred.length > 0 ? deferred[deferred.length - 1] : null;
        if (
          tail &&
          (tail.title || '') === titleStr &&
          (tail.description || '') === descStr &&
          (tail.type || '') === typeStr &&
          now - tail.createdAt <= dedupeWindowMs
        ) {
          tail.createdAt = now;
          tail.timeout = spec.timeout;
          tail.priority = spec.priority;
          if (spec.actionProps) tail.actionProps = spec.actionProps;
          return tail.id;
        }
        var defId = spec.id || 'ftoast-' + now + '-' + (++idSeq);
        deferred.push({
          id: defId,
          title: titleStr,
          description: descStr,
          type: typeStr,
          timeout: spec.timeout,
          priority: spec.priority,
          actionProps: spec.actionProps,
          onClose: spec.onClose,
          onRemove: spec.onRemove,
          createdAt: now,
        });
        if (deferred.length > MAX_DEFERRED) {
          deferred.splice(0, deferred.length - MAX_DEFERRED);
        }
        ensureModalObserver();
        return defId;
      }

      // Consecutive deduplication against the frontmost toast (index 0)
      var front = items.length > 0 ? items[0] : null;
      if (
        front &&
        !front.ending &&
        !front.removed &&
        (front.title || '') === titleStr &&
        (front.description || '') === descStr &&
        (front.type || '') === typeStr &&
        now - front.createdAt <= dedupeWindowMs
      ) {
        updateToast(front.id, {
          title: titleStr || undefined,
          description: descStr || undefined,
          type: typeStr || undefined,
          timeout: spec.timeout,
          priority: spec.priority,
          actionProps: spec.actionProps,
        });
        front.createdAt = now;
        return front.id;
      }

      var vp = ensureViewport();
      var doc = getDocSafe();
      var id = spec.id || 'ftoast-' + now + '-' + (++idSeq);

      var cardEl = doc ? doc.createElement('div') : null;
      var contentEl = doc ? doc.createElement('div') : null;

      var item = {
        id: id,
        title: titleStr,
        description: descStr,
        type: typeStr,
        timeout: spec.timeout,
        remainingMs: spec.timeout,
        priority: spec.priority,
        actionProps: spec.actionProps,
        onClose: spec.onClose,
        onRemove: spec.onRemove,
        createdAt: now,
        startedAt: null,
        timeoutId: null,
        exitTimerId: null,
        ending: false,
        removed: false,
        naturalHeight: FALLBACK_HEIGHT_PX,
        el: cardEl,
        contentEl: contentEl,
      };

      if (cardEl && contentEl) {
        cardEl.id = id;
        cardEl.setAttribute('data-slot', 'toast');
        cardEl.setAttribute('data-starting-style', '');
        cardEl.className = 'shadcn-toast';
        if (cardEl.style && typeof cardEl.style.setProperty === 'function') {
          cardEl.style.setProperty('--toast-swipe-movement-x', '0px');
          cardEl.style.setProperty('--toast-swipe-movement-y', '0px');
        }
        applyCardAttributes(item);

        contentEl.setAttribute('data-slot', 'toast-content');
        contentEl.className = 'shadcn-toast-content';
        cardEl.appendChild(contentEl);
        renderCardContent(item);
        attachSwipeHandlers(item);

        if (vp) {
          vp.appendChild(cardEl);
        }
      }

      items.unshift(item);
      // Promote popover to top layer BEFORE measuring so offsetHeight is not 0.
      syncPopoverState();
      if (cardEl) {
        item.naturalHeight = measureHeight(cardEl);
      }
      updateLayout();

      if (cardEl) {
        raf(function () {
          if (!item.removed && item.el) {
            item.naturalHeight = measureHeight(item.el);
            item.el.removeAttribute('data-starting-style');
            updateLayout();
          }
        });
      }

      startOrResumeTimer(item);
      return id;
    }

    function addToast(options) {
      var opt = typeof options === 'string' ? { description: options } : options || {};
      var type = opt.type ? String(opt.type) : '';
      var timeout = typeof opt.timeout === 'number' ? Math.max(0, opt.timeout) : defaultTimeout;
      var priority = opt.priority || (type === 'error' ? 'high' : 'low');
      return mountOrDedupe(
        {
          id: opt.id,
          title: opt.title,
          description: opt.description,
          type: type,
          timeout: timeout,
          priority: priority,
          actionProps: opt.actionProps,
          onClose: opt.onClose,
          onRemove: opt.onRemove,
        },
        false
      );
    }

    function showToast(message, type, options) {
      var opt = options || {};
      var normalizedType = type ? String(type) : 'info';
      var timeout = resolveShowTimeout(normalizedType, opt);
      var priority = opt.priority || (normalizedType === 'error' ? 'high' : 'low');
      var actionProps = opt.actionProps;
      if (!actionProps && opt.action && opt.action.label) {
        actionProps = {
          children: opt.action.label,
          onClick: opt.action.onClick,
        };
      }
      return mountOrDedupe(
        {
          id: opt.id,
          title: opt.title,
          description: String(message || ''),
          type: normalizedType,
          timeout: timeout,
          priority: priority,
          actionProps: actionProps,
          onClose: opt.onClose,
          onRemove: opt.onRemove,
        },
        false
      );
    }

    function updateToast(id, updates) {
      var item = findItem(id);
      if (!item || item.removed || item.ending) return;
      var u = typeof updates === 'function' ? updates(item) : updates || {};
      if (Object.prototype.hasOwnProperty.call(u, 'title')) {
        item.title = u.title ? String(u.title).trim() : '';
      }
      if (Object.prototype.hasOwnProperty.call(u, 'description')) {
        item.description = u.description ? String(u.description).trim() : '';
      }
      if (Object.prototype.hasOwnProperty.call(u, 'type')) {
        item.type = u.type ? String(u.type) : '';
      }
      if (Object.prototype.hasOwnProperty.call(u, 'priority')) {
        item.priority = u.priority || 'low';
      }
      if (Object.prototype.hasOwnProperty.call(u, 'actionProps')) {
        item.actionProps = u.actionProps;
      }
      if (Object.prototype.hasOwnProperty.call(u, 'onClose')) {
        item.onClose = u.onClose;
      }
      if (Object.prototype.hasOwnProperty.call(u, 'onRemove')) {
        item.onRemove = u.onRemove;
      }
      if (typeof u.timeout === 'number') {
        pauseTimer(item);
        item.timeout = Math.max(0, u.timeout);
        item.remainingMs = item.timeout;
      }
      if (item.el) {
        applyCardAttributes(item);
        renderCardContent(item);
        item.naturalHeight = measureHeight(item.el);
      }
      updateLayout();
      startOrResumeTimer(item);
    }

    function promiseToast(promiseValue, messages) {
      var msgOpts = messages || {};
      var loadingSpec =
        typeof msgOpts.loading === 'string' ? { description: msgOpts.loading } : msgOpts.loading || {};
      var id = addToast({
        title: loadingSpec.title,
        description: loadingSpec.description || 'Memproses…',
        type: 'loading',
        timeout: 0,
        priority: 'low',
      });

      return Promise.resolve(promiseValue).then(
        function (data) {
          var sVal = typeof msgOpts.success === 'function' ? msgOpts.success(data) : msgOpts.success;
          var sSpec = typeof sVal === 'string' ? { description: sVal } : sVal || {};
          updateToast(id, {
            title: sSpec.title,
            description: sSpec.description || 'Selesai.',
            type: 'success',
            timeout: typeof sSpec.timeout === 'number' ? sSpec.timeout : defaultTimeout,
            priority: 'low',
            actionProps: sSpec.actionProps,
          });
          return data;
        },
        function (err) {
          var eVal = typeof msgOpts.error === 'function' ? msgOpts.error(err) : msgOpts.error;
          var eSpec = typeof eVal === 'string' ? { description: eVal } : eVal || {};
          updateToast(id, {
            title: eSpec.title,
            description: eSpec.description || 'Terjadi kesalahan.',
            type: 'error',
            timeout: typeof eSpec.timeout === 'number' ? eSpec.timeout : ERROR_TIMEOUT_MS,
            priority: 'high',
            actionProps: eSpec.actionProps,
          });
          throw err;
        }
      );
    }

    function clearToasts() {
      deferred = [];
      disconnectModalObserver();
      var copy = items.slice();
      for (var i = 0; i < copy.length; i += 1) {
        finalizeRemoval(copy[i]);
      }
    }

    return {
      add: addToast,
      show: showToast,
      update: updateToast,
      close: closeToast,
      dismiss: closeToast,
      promise: promiseToast,
      clear: clearToasts,
      getToasts: function () {
        return items.slice();
      },
      getDeferred: function () {
        return deferred.slice();
      },
    };
  }

  return {
    DEFAULT_LIMIT: DEFAULT_LIMIT,
    DEFAULT_TIMEOUT_MS: DEFAULT_TIMEOUT_MS,
    WARNING_TIMEOUT_MS: WARNING_TIMEOUT_MS,
    ERROR_TIMEOUT_MS: ERROR_TIMEOUT_MS,
    DEDUPE_WINDOW_MS: DEDUPE_WINDOW_MS,
    createToastEngine: createToastEngine,
    defaultToast: createToastEngine(),
  };
});
