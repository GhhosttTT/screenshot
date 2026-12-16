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
  return { calls, listeners, capture: () => context.captureSelectedTab(8, { format: 'png' }) };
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
