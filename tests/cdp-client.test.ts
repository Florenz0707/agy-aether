import assert from 'node:assert/strict';
import test from 'node:test';
import { connectCdp } from '../src/cdp/cdp-client.ts';

class MockSocket extends EventTarget {
  sent: string[] = [];
  constructor() {
    super();
    queueMicrotask(() => this.dispatchEvent(new Event('open')));
  }
  close() {
    this.dispatchEvent(new Event('close'));
  }
  send(data: string) {
    this.sent.push(data);
  }
  receive(data: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) }));
  }
}

test('CDP matches out of order replies, reports evaluation errors and clears pending commands', async () => {
  const sockets: MockSocket[] = [];
  const client = await connectCdp(
    'ws://localhost',
    class extends MockSocket {
      constructor() {
        super();
        sockets.push(this);
      }
    },
  );
  const socket = sockets[0];
  assert.ok(socket);
  const first = client.send('Page.enable');
  const second = client.send('Runtime.evaluate', { expression: '1+2' });
  assert.equal(JSON.parse(socket.sent[1] ?? '').params.expression, '1+2');
  socket.receive({ id: 2, result: { value: 3 } });
  assert.deepEqual(await second, { value: 3 });
  socket.receive({ id: 1, error: { code: -1 } });
  await assert.rejects(first, /failed/);
  const evaluation = client.send('Runtime.evaluate');
  socket.receive({ id: 3, result: { exceptionDetails: {} } });
  await assert.rejects(evaluation, /failed/);
  let fired = 0;
  const off = client.on('Page.loadEventFired', () => fired++);
  socket.receive({ method: 'Page.loadEventFired', params: {} });
  off();
  socket.receive({ method: 'Page.loadEventFired', params: {} });
  assert.equal(fired, 1);
  const pending = client.send('Runtime.enable');
  socket.close();
  await assert.rejects(pending, /closed/);
  await assert.rejects(client.send('Page.enable'), /disconnected/);
});

test('CDP times out unresponsive commands', async () => {
  const client = await connectCdp('ws://localhost', MockSocket, 10);
  await assert.rejects(client.send('Page.enable'), /timeout/);
  client.close();
});
