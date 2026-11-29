import { describe, expect, it } from 'vitest';
import { GameWorld } from '../../lib/GameWorld';
import { GameProtocol } from '../../lib/net/7.6/GameProtocol';
import { InputPacket } from '../../lib/net/common/InputPacket';
import { OutputPacket } from '../../lib/net/common/OutputPacket';
import { PacketDispatcher } from '../../lib/net/common/PacketDispatcher';

describe('Jamera creature markers', () => {
  for (const known of [true, false]) {
    it('decodes description markers and independent updates, known = ' + known, () => {
      const world = new GameWorld(new GameProtocol());
      const dispatcher = new PacketDispatcher();
      world.registerHandlers(dispatcher);
      const id = 0x10010203;
      const description = new OutputPacket();
      description.addU8(0x6a);
      description.addPosition(100, 100, 7);
      description.addU16(known ? 0x62 : 0x61);
      if (!known) description.addU32(0);
      description.addU32(id);
      if (!known) description.addString('Neighbour');
      description.addU8(100); description.addU8(2);
      description.addU8(0); description.addU16(0);
      description.addU8(0); description.addU8(0);
      description.addU16(220);
      description.addU8(4); description.addU8(3);
      dispatcher.dispatch(new InputPacket(description.toArrayBuffer()));
      expect(world.getCreature(id)).toMatchObject({skull:'Red', shield:'Member'});

      const change = new OutputPacket();
      change.addU8(0x90); change.addU32(id); change.addU8(0);
      change.addU8(0x91); change.addU32(id); change.addU8(4);
      dispatcher.dispatch(new InputPacket(change.toArrayBuffer()));
      expect(world.getCreature(id)).toMatchObject({skull:undefined, shield:'Leader'});
      expect(world.getTile(100,100,7)?.creatures[0]).toMatchObject({skull:undefined, shield:'Leader'});
    });
  }
});
