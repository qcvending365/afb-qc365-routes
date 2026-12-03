// SandStar connector. Settings: clients/<client>/integrations.json -> connectors.sandstar
// Live API: intentionally not implemented. Add it here only after AFB provides
// SandStar's official API documentation and AFB-authorized credentials.
import { Connector } from './base.mjs';

export const SANDSTAR_DEFAULTS = {
  id: 'sandstar',
  displayName: 'SandStar',
  mode: 'disabled'
};

export class SandStarConnector extends Connector {
  constructor(cfg, ctx) { super(SANDSTAR_DEFAULTS, cfg, ctx); }
}
