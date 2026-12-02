// The proxy forwards TCP chunks. Each mock movement acknowledgement starts
// its own length-prefixed OT frame, even when WebSocket chunks split or join them.
export function readFrameOpcodes(onOpcode) {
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
