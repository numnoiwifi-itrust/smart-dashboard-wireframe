import { ProviderRegistry } from './base.js';
import { easyPassAdapter } from './easypass.js';
import { mPassAdapter } from './mpass.js';
import { mFlowAdapter } from './mflow.js';

export { ProviderAdapter, ProviderRegistry } from './base.js';
export { easyPassAdapter } from './easypass.js';
export { mPassAdapter } from './mpass.js';
export { mFlowAdapter, createMFlowAdapter, DEFAULT_MFLOW_PLAZAS, MFLOW_PAYMENT_WINDOW_DAYS } from './mflow.js';
export { MockProvider } from './mock.js';
export { ManualProvider } from './manual.js';

export function defaultRegistry() {
  return new ProviderRegistry([easyPassAdapter, mFlowAdapter, mPassAdapter]);
}
