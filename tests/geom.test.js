// Run: node --test tests
const test = require('node:test');
const assert = require('node:assert/strict');
const { rayOBB, rayCircle, rayAABB, worldToLocal, localToWorld } = require('../geom.js');

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('rayOBB: entering from the rear / front / side picks the right zone', () => {
  // Tank at origin facing +x, half length 30, half width 15.
  const rear = rayOBB(-100, 0, 1, 0, 0, 0, 0, 30, 15, 200);
  assert.equal(rear.zone, 'rear');
  near(rear.t, 70);
  const front = rayOBB(100, 0, -1, 0, 0, 0, 0, 30, 15, 200);
  assert.equal(front.zone, 'front');
  near(front.t, 70);
  const side = rayOBB(0, -100, 0, 1, 0, 0, 0, 30, 15, 200);
  assert.equal(side.zone, 'side');
  near(side.t, 85);
});

test('rayOBB: respects tank rotation', () => {
  // Tank facing +y: its front is at +y, so a shell coming down from +y hits the front.
  const hit = rayOBB(0, 100, 0, -1, 0, 0, Math.PI / 2, 30, 15, 200);
  assert.equal(hit.zone, 'front');
  near(hit.t, 70);
});

test('rayOBB: misses, and stops at maxT', () => {
  assert.equal(rayOBB(-100, 50, 1, 0, 0, 0, 0, 30, 15, 200), null);
  assert.equal(rayOBB(-100, 0, 1, 0, 0, 0, 0, 30, 15, 60), null);
});

test('rayCircle: hit from outside, and from inside returns the exit', () => {
  near(rayCircle(-10, 0, 1, 0, 0, 0, 5, 100).t, 5);
  near(rayCircle(0, 0, 1, 0, 0, 0, 5, 100).t, 5);
  assert.equal(rayCircle(-10, 20, 1, 0, 0, 0, 5, 100), null);
  assert.equal(rayCircle(-10, 0, 1, 0, 0, 0, 5, 2), null);
});

test('rayAABB: hit and miss', () => {
  near(rayAABB(-10, 5, 1, 0, 0, 0, 10, 10, 100).t, 10);
  assert.equal(rayAABB(-10, 50, 1, 0, 0, 0, 10, 10, 100), null);
});

test('worldToLocal and localToWorld are inverses', () => {
  const l = worldToLocal(120, 80, 100, 50, 0.7);
  const w = localToWorld(l.x, l.y, 100, 50, 0.7);
  near(w.x, 120);
  near(w.y, 80);
});
