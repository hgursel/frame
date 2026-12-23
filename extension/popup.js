const el = (s) => document.querySelector(s);
async function send(message) {
  const { result, error } = await chrome.runtime.sendMessage(message);
  if (error) throw new Error(error);
  return result;
}
const report = (e) => (el('[role=alert]').textContent = e.message);
async function refresh() {
  const state = await send({ type: 'status' });
  el('form').hidden = state.paired;
  el('section').hidden = !state.paired;
  if (!state.paired) return;
  el('#status').textContent = state.lastError ? 'Connection interrupted' : 'Connected to Frame';
  el('small').textContent = state.origin;
  el('[role=alert]').textContent = state.lastError || '';
  el('#open').onclick = () => chrome.tabs.create({ url: state.origin });
  el('#tasks').replaceChildren();
  for (const s of state.sessions.filter((s) => s.running)) {
    const button = document.createElement('button');
    button.className = 'danger';
    button.textContent = 'Stop · ' + (s.title || 'Browser task');
    button.onclick = () => send({ type: 'stop', id: s.conversationId }).then(refresh).catch(report);
    el('#tasks').append(button);
  }
}
el('#disconnect').onclick = () => send({ type: 'disconnect' }).then(refresh).catch(report);
el('form').onsubmit = (e) => {
  e.preventDefault();
  send({ type: 'pair', ...Object.fromEntries(new FormData(e.target)) })
    .then(() => {
      e.target.reset();
      return refresh();
    })
    .catch(report);
};
refresh().catch(report);
