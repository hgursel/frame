// Only tabs created for this chat are granted, even if the user adds other tabs to its window.
export const windows = new Map();
export const attached = new Map();
export const groups = new Map();
export const persist = () =>
  chrome.storage.session.set({ grants: [...attached], windows: [...windows], groups: [...groups] });
export const restored = chrome.storage.session.get(['grants', 'windows', 'groups']).then((s) => {
  for (const [tab, id] of s.grants || []) attached.set(tab, id);
  for (const [id, w] of s.windows || []) windows.set(id, w);
  for (const [id, g] of s.groups || []) groups.set(id, g);
});
export function otherDisplay(displays, p) {
  const current =
    displays.find((d) => {
      const b = d.bounds;
      return (
        p.screenX >= b.left &&
        p.screenX < b.left + b.width &&
        p.screenY >= b.top &&
        p.screenY < b.top + b.height
      );
    }) || displays.find((d) => d.isPrimary);
  return displays.find((d) => d !== current)?.workArea;
}
export async function openTask(session, url) {
  const { conversationId: id, placement: p } = session;
  const win = windows.get(id);
  if (win !== undefined && !(await chrome.windows.get(win).catch(() => null))) {
    windows.delete(id);
    groups.delete(id);
    await persist();
    throw new Error('The task window closed. Start a new browser request.');
  }
  let tab;
  if (win !== undefined) {
    tab = await chrome.tabs.create({ windowId: win, url, active: true });
  } else {
    const monitors = p?.otherScreen ? await chrome.system.display.getInfo().catch(() => []) : [];
    const bounds = otherDisplay(monitors, p || {});
    const created = await chrome.windows.create({
      type: 'normal',
      url,
      focused: true,
      ...(bounds || {}),
    });
    windows.set(id, created.id);
    tab = created.tabs?.[0] || (await chrome.tabs.query({ windowId: created.id }))[0];
    if (p?.maximize)
      await chrome.windows.update(created.id, { state: 'maximized' }).catch(() => {});
  }
  attached.set(String(tab.id), id);
  await persist();
  await groupTask(session, tab.id).catch(() => {});
  return tab;
}
export async function groupTask(session, tabId) {
  const id = session.conversationId;
  const groupId = groups.get(id);
  const known = groupId !== undefined && (await chrome.tabGroups.get(groupId).catch(() => null));
  const group = await chrome.tabs.group({
    tabIds: [tabId],
    ...(known ? { groupId } : { createProperties: { windowId: windows.get(id) } }),
  });
  groups.set(id, group);
  await chrome.tabGroups.update(group, {
    title: (session.title || 'Frame task').slice(0, 48),
    color: 'green',
    collapsed: false,
  });
  await persist();
}
export async function showStatus(sessions) {
  const waiting = sessions.find((s) => s.reviewId);
  const running = sessions.some((s) => s.running);
  await chrome.action.setBadgeText({ text: waiting ? 'WAIT' : running ? 'RUN' : 'ON' });
  await chrome.action.setBadgeBackgroundColor({
    color: waiting ? '#a45b00' : running ? '#205bc8' : '#157451',
  });
  const active = sessions.filter((s) => s.reviewId && s.placement?.notify !== false);
  const seen = (await chrome.storage.session.get('notified')).notified || {};
  for (const [id, r] of Object.entries(seen))
    if (!active.some((s) => s.conversationId === id && s.reviewId === r)) {
      await chrome.notifications.clear(id).catch(() => {});
      delete seen[id];
    }
  for (const s of active) {
    if (seen[s.conversationId] === s.reviewId) continue;
    seen[s.conversationId] = s.reviewId;
    await chrome.notifications
      .create(s.conversationId, {
        type: 'basic',
        title: 'Frame needs your attention',
        message: 'Open the conversation in Frame to continue.',
        iconUrl: 'icon.png',
      })
      .catch(() => {});
  }
  await chrome.storage.session.set({ notified: seen });
}
