(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const host = location.hostname.toLowerCase();
  const owner = host === 'localhost' || host === '127.0.0.1' ? 'zhuiyeah' : host.split('.')[0];
  if (owner !== 'zhuiyeah' || !['localhost', '127.0.0.1', 'zhuiyeah.github.io'].includes(host) ||
      (host.endsWith('.github.io') && location.protocol !== 'https:') || window.self !== window.top) {
    el('connect').hidden = true;
    el('feedback').textContent = '请在原始地址直接打开页面。';
    return;
  }
  const api = 'https://api.github.com/repos/' + owner + '/pair-note-data';
  const dayLink = new URL('https://github.com/settings/personal-access-tokens/new');
  dayLink.search = new URLSearchParams({
    name: 'pair-note-' + Date.now().toString(36).slice(-5),
    description: 'Temporary test on this device for pair-note-data only',
    expires_in: '1', issues: 'write'
  }).toString();
  el('create').href = dayLink.href;
  const issuePath = '/issues/1';
  const heading = 'Pair Note · Sync Test';
  const marker = 'pair-note-v1 ';
  let auth = '', generation = 0, polling, busy = false, running, unconfirmed = false;
  const fail = (message, stop = false) => Object.assign(new Error(message), { expected: true, stop });
  function notice(message = '', bad = false) {
    el('feedback').textContent = message;
    el('feedback').classList.toggle('bad', bad);
  }
  function state(text, good = false) {
    el('state').textContent = text;
    el('state').classList.toggle('good', good);
  }
  function draftChanged() {
    const value = el('draft').value;
    el('length').textContent = value.length + ' / 300';
    el('send').disabled = busy || !value.trim() || value.length > 300;
  }
  function disable(flag) {
    busy = flag;
    el('join').disabled = el('token').disabled = el('refresh').disabled = flag;
    el('join').textContent = flag ? '连接中…' : '连接';
    draftChanged();
  }
  function schedule(delay = 5000) {
    clearTimeout(polling);
    if (auth && !document.hidden && !busy) polling = setTimeout(() => sync('auto'), delay);
  }
  function disconnect(keepDraft = false) {
    generation++;
    auth = '';
    unconfirmed = false;
    running?.abort();
    clearTimeout(polling);
    el('board').hidden = true;
    el('connect').hidden = false;
    el('token').value = '';
    if (!keepDraft) el('draft').value = '';
    el('message').textContent = el('stamp').textContent = '';
    state('未连接');
    disable(false);
    notice();
  }
  async function request(path, body) {
    const controller = new AbortController();
    running = controller;
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const options = {
        method: body ? 'PATCH' : 'GET',
        headers: {Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + auth},
        referrerPolicy: 'no-referrer', cache: 'no-store', credentials: 'omit',
        redirect: 'error', signal: controller.signal
      };
      if (body) {
        options.headers['Content-Type'] = 'application/json';
        options.body = JSON.stringify({body});
      }
      const response = await fetch(api + path, options);
      if (response.status === 401) throw fail('令牌无效或已到期，请重新连接。', true);
      if (response.status === 429 || response.headers.get('X-RateLimit-Remaining') === '0' && !response.ok) {
        throw fail('GitHub 请求次数已达上限，请稍后再连接。', true);
      }
      if (response.status === 403) throw fail('访问被拒绝，请检查 Issues 读写权限或稍后重试。', true);
      if (response.status === 404) throw fail('找不到测试仓库或留言，请核对令牌是否选中了 pair-note-data。', true);
      if (!response.ok) throw fail('GitHub 暂时无法处理请求（' + response.status + '）。');
      return await response.json();
    } finally {
      clearTimeout(timeout);
      if (running === controller) running = null;
    }
  }
  async function verifyPrivate() {
    const repo = await request('');
    if (repo.private !== true || repo.full_name?.toLowerCase() !== owner + '/pair-note-data') {
      throw fail('仓库不是指定的私有仓库，已断开。', true);
    }
  }
  function display(issue) {
    if (issue.number !== 1 || issue.title !== heading || issue.pull_request ||
        !issue.body?.startsWith(marker)) throw fail('测试留言不匹配，已停止同步。', true);
    let text;
    try { text = JSON.parse(issue.body.slice(marker.length)).text; } catch {}
    if (typeof text !== 'string' || text.length > 300) throw fail('留言格式异常，已停止同步。', true);
    const stamp = new Date(issue.updated_at).toLocaleString('zh-CN', {hour12:false});
    const label = text || '还没有消息';
    if (el('message').textContent !== label) el('message').textContent = label;
    el('stamp').textContent = text ? '更新于 ' + stamp : '在任一手机发送第一条消息';
  }
  async function sync(mode) {
    if (!auth || busy) return;
    const current = generation;
    const joining = mode === 'join', sending = mode === 'send';
    const draft = el('draft').value;
    if (sending && (!draft.trim() || draft.length > 300)) return;
    if (sending && /(?:github_pat_|gh[pousr]_)[a-z0-9_]{6,}/i.test(draft)) {
      notice('这看起来像访问令牌，请换一段测试文字。', true);
      return;
    }
    disable(true);
    clearTimeout(polling);
    if (mode !== 'auto') notice();
    if (joining || sending) state(joining ? '连接中' : '发送中');
    let delay = 5000;
    try {
      if (joining || sending) await verifyPrivate();
      if (current !== generation) return;
      const body = sending ? marker + JSON.stringify({text:draft}).replace(/@/g, '\\u0040') : undefined;
      const issue = await request(issuePath, body);
      if (current !== generation) return;
      display(issue);
      if (joining) {
        el('connect').hidden = true;
        el('board').hidden = false;
        el('token').value = '';
      }
      if (sending && el('draft').value === draft) el('draft').value = '';
      if (sending) {
        unconfirmed = false;
        notice('已发送');
      } else if (unconfirmed) {
        notice('上次发送未能确认，请对照最新消息检查草稿。', true);
      } else notice();
      state('已连接', true);
    } catch (error) {
      if (current !== generation) return;
      if (joining || error.stop) disconnect(true);
      else state('同步中断');
      if (sending) unconfirmed = true;
      delay = 15000;
      const reason = error.expected ? error.message : '无法连接 GitHub，请检查网络后重试。';
      notice((sending ? '未确认送达，草稿已保留。' : '') + reason, true);
    } finally {
      if (current === generation) {
        disable(false);
        schedule(delay);
      }
    }
  }
  function connect() {
    if (busy) return;
    const input = el('token').value.trim();
    if (!/^github_pat_[A-Za-z0-9_]{30,220}$/.test(input)) {
      notice('请使用以 github_pat_ 开头的细粒度令牌。', true);
      return;
    }
    auth = input;
    el('token').value = '';
    generation++;
    sync('join');
  }
  el('join').addEventListener('click', connect);
  el('token').addEventListener('keydown', e => { if (e.key === 'Enter') connect(); });
  el('draft').addEventListener('input', () => { unconfirmed = false; draftChanged(); });
  el('send').addEventListener('click', () => sync('send'));
  el('refresh').addEventListener('click', () => sync('refresh'));
  el('leave').addEventListener('click', () => disconnect());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(polling);
    else sync('auto');
  });
  window.addEventListener('pagehide', () => disconnect());
  disconnect();
})();
