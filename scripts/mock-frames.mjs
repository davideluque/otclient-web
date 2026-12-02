// The proxy forwards TCP chunks, which can split a frame or contain several.
export function readMockFrames(onFrame) {
  let pending = Buffer.alloc(0);
  return chunk => {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 2) {
      const length = pending.readUInt16LE(0);
      if (pending.length < length + 2) break;
      if (length) onFrame(pending.subarray(2, length + 2));
      pending = pending.subarray(length + 2);
    }
  };
}
