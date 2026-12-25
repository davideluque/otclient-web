/// <reference lib="webworker" />
import { createLagMeter } from './lagMeter';

declare const self: DedicatedWorkerGlobalScope;

// The first message is the proxy's ping address. Every later one is a bounce coming back.
self.onmessage = (first: MessageEvent<string>) => {
  const meter = createLagMeter(first.data, {
    bounce: () => self.postMessage(null),
    report: (report) => self.postMessage(report),
  });
  self.onmessage = () => meter.bounced();
};
