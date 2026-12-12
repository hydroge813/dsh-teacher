/**
 * dsh-teacher — client half.
 *
 * Renders a "teacher mode" toggle in the composer toolbar. The toggle is a thin
 * view over the Host-side `/teacher` command: it reads the current state with
 * `/teacher status` and flips it with `/teacher on` / `/teacher off`.
 *
 * This file is a lazily evaluated client module (window.__ModuleLoader__), not
 * Node ESM: it is served by the Host's /plugins route and materialized in the
 * browser.
 */
window.__ModuleLoader__.load({
  id: 'dsh-teacher',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const React = require('react');

    const NS = 'teacher';
    const zh = {
      label: '教师模式',
      on: '开',
      off: '关',
      unknown: '…',
      onTitle: '教师模式已开启 — 点击关闭（/teacher off）',
      offTitle: '教师模式已关闭 — 点击开启（/teacher on）',
      unknownTitle: '正在读取教师模式状态…',
      failed: '切换失败',
    };
    const en = {
      label: 'Teacher mode',
      on: 'on',
      off: 'off',
      unknown: '…',
      onTitle: 'Teacher mode is on — click to turn it off (/teacher off)',
      offTitle: 'Teacher mode is off — click to turn it on (/teacher on)',
      unknownTitle: 'Reading teacher-mode state…',
      failed: 'Toggle failed',
    };

    const CSS = [
      '.dsh-teacher-toggle{display:inline-flex;align-items:center;gap:6px;',
      'height:26px;padding:0 10px;border-radius:999px;font-size:12px;line-height:1;',
      'border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.35));',
      'background:transparent;color:inherit;',
      'cursor:pointer;transition:background .12s ease,border-color .12s ease,opacity .12s ease}',
      '.dsh-teacher-toggle:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}',
      '.dsh-teacher-toggle[data-on="true"]{border-color:var(--dsw-alias-brand-primary,#3b82f6);',
      'color:var(--dsw-alias-brand-primary,#3b82f6)}',
      '.dsh-teacher-toggle:disabled{opacity:.6;cursor:progress}',
      '.dsh-teacher-toggle .dsh-teacher-dot{width:6px;height:6px;border-radius:50%;',
      'background:currentColor;opacity:.45;flex:none}',
      '.dsh-teacher-toggle[data-on="true"] .dsh-teacher-dot{opacity:1}',
    ].join('');

    /** Read the text out of a command execution, across its known shapes. */
    function commandText(value) {
      if (value === null || value === undefined) return '';
      if (typeof value === 'string') return value;
      if (typeof value.text === 'string') return value.text;
      const result = value.result;
      if (result && typeof result.text === 'string') return result.text;
      return '';
    }

    function TeacherToggle(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => zh[key] !== undefined ? zh[key] : key;
      const sessionId = props.sessionId;
      const runCommand = props.runCommand;
      const [enabled, setEnabled] = React.useState(undefined);
      const [busy, setBusy] = React.useState(false);
      const [failed, setFailed] = React.useState(false);

      React.useEffect(() => {
        let alive = true;
        if (typeof runCommand !== 'function') {
          setFailed(true);
          return () => {
            alive = false;
          };
        }
        Promise.resolve()
          .then(() => runCommand('/teacher status'))
          .then((value) => {
            if (!alive) return;
            const text = commandText(value).trim().toLowerCase();
            setEnabled(text === 'off' ? false : true);
          })
          .catch(() => {
            if (alive) setFailed(true);
          });
        return () => {
          alive = false;
        };
      }, [sessionId, runCommand]);

      const toggle = React.useCallback(() => {
        if (typeof runCommand !== 'function' || busy) return;
        const next = enabled === false ? 'on' : 'off';
        setBusy(true);
        setFailed(false);
        Promise.resolve()
          .then(() => runCommand('/teacher ' + next))
          .then((value) => {
            const text = commandText(value).trim().toLowerCase();
            setEnabled(text === 'off' ? false : text === 'on' ? true : next === 'on');
          })
          .catch(() => {
            setFailed(true);
          })
          .then(() => setBusy(false));
      }, [busy, enabled, runCommand]);

      const state = enabled === undefined ? 'unknown' : enabled ? 'on' : 'off';
      const title =
        state === 'unknown'
          ? failed
            ? t('failed')
            : t('unknownTitle')
          : state === 'on'
            ? t('onTitle')
            : t('offTitle');
      return React.createElement(
        'button',
        {
          type: 'button',
          className: 'dsh-teacher-toggle',
          'data-on': state === 'on' ? 'true' : 'false',
          'aria-label': t('label') + ' ' + t(state),
          'aria-pressed': state === 'on',
          title,
          disabled: busy,
          onClick: toggle,
        },
        React.createElement('span', { className: 'dsh-teacher-dot', 'aria-hidden': true }),
        t('label') + ' · ' + t(state),
      );
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-teacher: dictionaries');
      ctx.effect(() => {
        if (typeof document === 'undefined') return () => {};
        const style = document.createElement('style');
        style.dataset.dshTeacher = 'toggle';
        style.textContent = CSS;
        document.head.appendChild(style);
        return () => style.remove();
      }, 'dsh-teacher: toggle styles');

      ctx.slots.inject('conversation.input.left', () =>
        ctx.slots.register(
          {
            name: 'conversation.input.left',
            // conversation.input.left is a list slot: a cell id is mandatory.
            id: 'teacher-toggle',
            order: 20,
            locale: NS,
            inject: (sessionId) => ({
              sessionId,
              runCommand: async (line) => {
                const remote = ctx.remote;
                if (!remote || !remote.commands || typeof remote.commands.execute !== 'function') {
                  throw new Error('dsh-teacher: remote commands are unavailable');
                }
                const result = await remote.commands.execute(sessionId, line, []);
                if (!result || result.ok === false) {
                  const error = result && result.error;
                  throw new Error((error && error.message) || 'dsh-teacher: command failed');
                }
                return result.value;
              },
            }),
          },
          TeacherToggle,
        ),
      );
    }

    module.exports = {
      name: 'dsh-teacher',
      inject: ['slots', 'locale', 'remote', 'remote.commands'],
      apply,
    };
    return module.exports;
  },
});
