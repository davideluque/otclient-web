import { expect, it } from 'vitest';
import { FOOD_SERVER_IDS, objectRolesFromOtb } from '../lib/jamera/objectRoles';
import { OtbFlags, type OtbFile } from '../lib/otb';

it('maps Jamera food, scripted scenery and readables through the loaded OTB', () => {
  const items = [
    {serverId:2677, clientId:3588, group:0, flags:OtbFlags.Stackable},          // blueberry
    {serverId:2785, clientId:3699, group:0, flags:0},                           // full blueberry bush
    {serverId:2786, clientId:3700, group:0, flags:0},                           // empty bush
    {serverId:1429, clientId:2012, group:0, flags:OtbFlags.LookThrough},         // sign (AllowDistRead)
    {serverId:1811, clientId:2598, group:0, flags:OtbFlags.Readable | OtbFlags.LookThrough},
    {serverId:384, clientId:386, group:0, flags:0},                             // rope spots
    {serverId:418, clientId:421, group:0, flags:0},
    {serverId:2120, clientId:3003, group:0, flags:0},                           // rope
    {serverId:2376, clientId:3264, group:0, flags:0},                           // sword
    {serverId:2050, clientId:2920, group:0, flags:0},                           // torch, unlit and lit
    {serverId:2051, clientId:2921, group:0, flags:0},
  ];
  const otb = {items, serverToClient:new Map(items.map(i => [i.serverId, i.clientId]))} as unknown as OtbFile;
  const roles = objectRolesFromOtb(otb);
  expect([...roles.food]).toEqual([3588]);
  expect([...roles.scripted]).toEqual([3699]);
  expect([...roles.distRead]).toEqual([2012, 2598]);
  expect([...roles.useRead]).toEqual([2598]);
  expect([...roles.ropeSpots!]).toEqual([386, 421]);
  expect([...roles.ropes!]).toEqual([3003]);
  expect([...roles.lights!]).toEqual([2920, 2921]);
  // FOODS entries food.lua is not registered for (2363, 2769) stay out.
  expect(FOOD_SERVER_IDS).toContain(2677);
  expect(FOOD_SERVER_IDS).not.toContain(2363);
  expect(FOOD_SERVER_IDS).not.toContain(2769);
  expect(FOOD_SERVER_IDS).toHaveLength(40);
});
