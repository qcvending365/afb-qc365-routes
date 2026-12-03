// Nayax connector. Settings: clients/<client>/integrations.json -> connectors.nayax
// Live API: intentionally not implemented. Add it here only after AFB provides
// Nayax's official API documentation and AFB-authorized credentials.
import { Connector } from './base.mjs';

export const NAYAX_DEFAULTS = {
  id: 'nayax',
  displayName: 'Nayax',
  mode: 'disabled'
};

export class NayaxConnector extends Connector {
  constructor(cfg, ctx) { super(NAYAX_DEFAULTS, cfg, ctx); }
}
