// Startup measurements (not part of CI); see perf-startup.mjs for usage.
import base from './playwright.config.mjs';
export default { ...base, testMatch: process.env.PERF_SPEC || 'perf-startup.mjs', projects: undefined, timeout: 240000 };
