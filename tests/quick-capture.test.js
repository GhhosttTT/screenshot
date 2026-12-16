const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

function setup(capture) {
  const calls = [];
  const listeners = new Set();
  const noopEvent = { addListener() {} };
  const context = {
    console,
    setTimeout(callback) { callback(); },
    chrome: {
      runtime: { onInstalled: noopEvent, onMessage: noopEvent },
      commands: { onCommand: noopEvent },
      storage: {
        local: { async get(key) { return { [key]: { x: 0, y: 0, width: 10, height: 10 } }; } },
        sync: { async get() { return {}; } },
      },
      tabs: {
        onActivated: {
          addListener(listener) { listeners.add(listener); },
          removeListener(listener) { listeners.delete(listener); },
        },
        async get() { return { active: true, windowId: 12 }; },
        async sendMessage(_tabId, msg) { calls.push(msg.type); },
        async captureVisibleTab(windowId) { return capture(windowId, listeners); },
      },
    },
  };
  runInNewContext(readFileSync(join(__dirname, '..', 'background.js'), 'utf8'), context);
  return {
    calls, listeners,
    capture: () => context.captureSelectedTab(8, { format: 'png' }),
    quickCapture: () => context.captureScreenshot(8),
  };
}

test('quick capture targets the source window and restores the overlay on failure', async () => {
  const flow = setup(async windowId => {
    assert.equal(windowId, 12);
    throw new Error('capture failed');
  });
  await assert.rejects(flow.capture(), /capture failed/);
  assert.deepEqual(flow.calls, ['HIDE_OVERLAY_FOR_CAPTURE', 'SHOW_OVERLAY_AFTER_CAPTURE']);
  assert.equal(flow.listeners.size, 0);
});

test('a tab switch prevents returning a captured image', async () => {
  const flow = setup(async (_windowId, listeners) => {
    for (const listener of listeners) listener({ windowId: 12, tabId: 99 });
    return 'data:image/png;base64,unexpected';
  });
  await assert.rejects(flow.capture(), /截图标签页已切换/);
  assert.equal(flow.calls.at(-1), 'SHOW_OVERLAY_AFTER_CAPTURE');
  assert.equal(flow.listeners.size, 0);
});

test('a repeat shortcut does not start overlapping captures and errors release the lock', async () => {
  let entered;
  let rejectCapture;
  const started = new Promise(resolve => { entered = resolve; });
  let captureCount = 0;
  const flow = setup(() => {
    captureCount += 1;
    if (captureCount > 1) throw new Error('retry failed');
    entered();
    return new Promise((_resolve, reject) => { rejectCapture = reject; });
  });
  const first = flow.quickCapture();
  await started;
  await flow.quickCapture();
  assert.equal(captureCount, 1);

  rejectCapture(new Error('first failed'));
  await first;
  await flow.quickCapture();
  assert.equal(captureCount, 2);
  assert.equal(flow.calls.filter(type => type === 'SHOW_OVERLAY_AFTER_CAPTURE').length, 2);
  assert.equal(flow.listeners.size, 0);
});
