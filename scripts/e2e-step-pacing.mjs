import WebSocket from 'ws';
import { expect, test } from '@playwright/test';
import { mockAssets } from './mock-assets.mjs';

async function enterGroundStrip(page) {
  for (const [name, body] of Object.entries(mockAssets)) {
    await page.route('**/assets/760/' + name, route => route.fulfill({ body }));
  }
  await page.goto('/jamera.html?autologin=0&telemetry=0&proxy=ws://127.0.0.1:18090');
  await page.getByLabel('Account number',{exact:true}).fill('1');
  await page.getByLabel('Password').fill('1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /Trinity/ }).click();
  await page.waitForFunction(() => window.jameraPixi?.stage.children.length);
  async function say(words) {
    await page.keyboard.press('Enter');
    const chat = page.getByRole('dialog', { name: 'Quick chat' });
    await chat.getByRole('textbox').fill(words);
    await chat.getByRole('button', { name: 'Send message' }).click();
    await page.keyboard.press('Escape');
  }
  const ground = () => page.evaluate(() => {
    const world = window.jameraWorld;
    return [100,101,102].map(x => world.getTile(x,100,7)?.items[0].id);
  });
  expect(await ground()).toEqual([102,102,102]);
  await say('fixture record steps');
  await expect.poll(ground).toEqual([101,102,101]);
  return async () => {
    await say('fixture step times');
    const times = await page.waitForFunction(() => {
      const lines = window.jameraChat.manager.speechBubbles.flatMap(b => b.text.split('\n'));
      const line = lines.find(text => text.startsWith('Executed steps '));
      return line && JSON.parse(line.slice('Executed steps '.length));
    });
    return times.jsonValue();
  };
}

function occupiedStepMs(x) {
  return Math.floor(1000 * (x % 2 ? 150 : 100) / 220);
}

test('the mock limits a real keyboard hold to the speed of the occupied ground', async ({ page }) => {
  const recordedSteps = await enterGroundStrip(page);
  await page.keyboard.down('ArrowRight');
  const heldAt = Date.now();
  try {
    // Hold until three steps are confirmed instead of for a fixed time: a
    // loaded CI runner can lose seconds to client start-up and frame stalls
    // (#520), which says nothing about the server's pacing. Pacing itself is
    // asserted below from the server's own step timestamps, which an
    // instantly confirming mock (#442) fails.
    await page.waitForFunction(() => window.jameraWorld.playerX >= 103, null, { timeout: 15_000 });
  } finally {
    await page.keyboard.up('ArrowRight');
  }
  const heldMs = Date.now() - heldAt;
  // Three paced steps on this strip take at least ~1.1 s of server time.
  expect(heldMs).toBeGreaterThanOrEqual(occupiedStepMs(101) + occupiedStepMs(102) - 50);
  const steps = await recordedSteps();
  expect(steps.length).toBeGreaterThanOrEqual(3);
  for (let i = 1; i < steps.length; i++) {
    const previous = steps[i - 1];
    expect(steps[i].x).toBe(previous.x + 1);
    expect(steps[i].at - previous.at).toBeGreaterThanOrEqual(occupiedStepMs(previous.x) - 1);
  }
});

test('the pre-walk glides each tile over the time the server holds it there (#450)', async ({ page }) => {
  const recordedSteps = await enterGroundStrip(page);
  // Sample the live prediction chain, keyed by the tile entered. A timer,
  // not rAF: software WebGL can hold frames back for most of a step.
  await page.evaluate(() => {
    const glides = {};
    window.__glides = glides;
    setInterval(() => {
      for (const step of window.jameraPrewalk.steps) {
        if (step.glideFrom) continue;
        glides[step.toX] = { startAt: step.startAt, stepMs: step.stepMs };
      }
    }, 10);
  });
  await page.keyboard.down('ArrowRight');
  try {
    await page.waitForFunction(() => window.jameraWorld.playerX >= 105, null, { timeout: 15_000 });
  } finally {
    await page.keyboard.up('ArrowRight');
  }
  const steps = await recordedSteps();
  const glides = await page.evaluate(() => window.__glides);
  expect(steps.length).toBeGreaterThanOrEqual(5);
  for (let i = 0; i < steps.length; i++) {
    const { x, ms } = steps[i];
    // The server charges the ground of the tile entered: road 454, grass 681.
    expect(ms).toBe(occupiedStepMs(x));
    // The prediction glides into x for exactly that long (no catch-up dash).
    expect(glides[x], `glide into ${x}`).toEqual({ startAt: expect.any(Number), stepMs: ms });
    if (i > 0 && glides[steps[i - 1].x]) {
      // Predicted starts are spaced like the server's executed steps. Page and mock run in
      // two processes: a stall of a busy runner is tens of ms, the wrong ground's speed 227 ms.
      const predicted = glides[x].startAt - glides[steps[i - 1].x].startAt;
      expect(Math.abs(predicted - (steps[i].at - steps[i - 1].at))).toBeLessThanOrEqual(100);
    }
  }
});

// The proxy forwards TCP chunks. Only a complete OT frame whose first
// payload byte is a map step acknowledges movement in this mock scenario.
function readFrameOpcodes(onOpcode) {
  let pending = Buffer.alloc(0);
  return chunk => {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 2) {
      const length = pending.readUInt16LE(0);
      if (pending.length < length + 2) break;
      if (length) onOpcode(pending[2]);
      pending = pending.subarray(length + 2);
    }
  };
}

test('the pace probe recognises split and coalesced frames without counting payload bytes', () => {
  const opcodes = [];
  const read = readFrameOpcodes(opcode => opcodes.push(opcode));
  read(Buffer.from([3]));
  read(Buffer.from([0, 0xaa, 0x66]));
  expect(opcodes).toEqual([]);
  read(Buffer.from([0x66, 2, 0, 0x66, 0x66, 1, 0, 0x66]));
  expect(opcodes).toEqual([0xaa, 0x66, 0x66]);
});

test('the mock executes an already queued request at each grass and road deadline', async ({ page }) => {
  // Reuse the client's first real move. Bank its successor as soon as the
  // proxy delivers each confirmation. A stalled browser frame cannot make
  // a late keyboard poll look like a late server timer in this measurement.
  let executed = 0;
  await page.routeWebSocket(/\/game(\?|$)/, route => {
    const server = new WebSocket(route.url(), { origin: new URL(page.url()).origin });
    let east;
    route.onMessage(packet => {
      if (Buffer.isBuffer(packet) && packet.length === 3 && packet.readUInt16LE(0) === 1 && packet[2] === 0x66) {
        if (east) return;
        east = packet;
      }
      if (server.readyState === WebSocket.CONNECTING) server.once('open', () => server.send(packet));
      else if (server.readyState === WebSocket.OPEN) server.send(packet);
    });
    const read = readFrameOpcodes(opcode => {
      if (!east || opcode !== 0x66) return;
      executed++;
      if (executed < 4) server.send(east);
    });
    server.on('message', (packet, binary) => {
      if (!binary) { route.send(String(packet)); return; } // The proxy's own words, not the game's.
      read(packet);
      route.send(packet);
    });
    server.on('error', () => route.close({ code: 1011, reason: 'Mock proxy disconnected' }));
    server.on('close', () => route.close());
    route.onClose(() => server.close());
    page.once('close', () => server.terminate());
  });
  const recordedSteps = await enterGroundStrip(page);
  await page.keyboard.down('ArrowRight');
  try {
    await expect.poll(() => executed).toBe(4);
  } finally {
    await page.keyboard.up('ArrowRight');
  }
  const steps = await recordedSteps();
  expect(steps.map(step => step.x)).toEqual([101, 102, 103, 104]);
  const road = [];
  const grass = [];
  for (let i = 1; i < steps.length; i++) {
    const previous = steps[i - 1];
    const elapsed = steps[i].at - previous.at;
    (previous.x % 2 ? grass : road).push(elapsed);
    const duration = occupiedStepMs(previous.x);
    expect(elapsed).toBeGreaterThanOrEqual(duration - 1);
    expect(elapsed).toBeLessThan(duration + 250);
  }
  expect(road.length).toBeGreaterThan(0);
  expect(grass.length).toBeGreaterThan(0);
  expect(Math.min(...road) + 100).toBeLessThan(Math.min(...grass));
});
