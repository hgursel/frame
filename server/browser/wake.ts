import type { FastifyInstance } from 'fastify';
import { WebSocket, WebSocketServer } from 'ws';
import type { Browsers } from './service.js';

// The socket only wakes the extension. Commands still use the authenticated single-claim API.
export function browserWake(app: FastifyInstance, browser: Browsers, origin: string) {
  if (!origin.startsWith('https:')) return;
  const server = new WebSocketServer({ noServer: true, maxPayload: 256 });
  const subscribers = new Map<WebSocket, string>();
  const wake = (id?: string) => {
    for (const [ws, device] of subscribers)
      if ((!id || id === device) && ws.readyState === WebSocket.OPEN) ws.send('poll');
  };
  browser.on('wake', wake);
  browser.on('change', (id: string) => {
    const device = browser.state(id).device;
    if (device) wake(device.id);
  });
  app.server.on('upgrade', (req, socket, head) => {
    if (
      req.url !== '/api/browser/device/wake' ||
      req.headers.host !== new URL(origin).host ||
      !/^chrome-extension:\/\/[a-p]{32}$/.test(req.headers.origin || '')
    )
      return socket.destroy();
    server.handleUpgrade(req, socket, head, (ws) => {
      const timeout = setTimeout(() => ws.terminate(), 5000);
      ws.on('error', () => ws.terminate());
      ws.on('close', () => {
        clearTimeout(timeout);
        subscribers.delete(ws);
      });
      ws.once('message', (data) => {
        try {
          const device = browser.authenticate(data.toString());
          clearTimeout(timeout);
          subscribers.set(ws, device.id);
          ws.send('poll');
        } catch {
          ws.terminate();
        }
      });
    });
  });
  app.addHook('preClose', async () => {
    for (const client of server.clients) client.terminate();
    server.close();
  });
}
