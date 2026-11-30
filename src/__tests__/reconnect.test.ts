import { expect, it } from 'vitest';
import { reconnectDelay } from '../lib/net/common/reconnect';

it('allows the first attempt, backs off between failures and stops after three', () => {
  expect([0,1,2,3,4].map(reconnectDelay)).toEqual([0,1000,2000,null,null]);
});
