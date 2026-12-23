import { ScanRejectReason } from '@attendly/shared';
import { RiskSignal } from './RiskSignal.js';
import { ScanKey } from './ScanKey.js';
import { ScanRejectedError } from './ScanRejectedError.js';
import { ScanRule } from './ScanRule.js';

/**
 * The scan must be signed by the phone's own key, over exactly the data that was sent.
 * Runs before DeviceBindingRule: that rule trusts the key's fingerprint, which proves nothing
 * until the signature is checked (a public key can be copied).
 * A wrong signature is flagged: the app itself never sends one.
 */
export class SignatureRule extends ScanRule {
  async check({ publicKey, signature, payload }) {
    if (!publicKey) throw new ScanRejectedError(ScanRejectReason.DEVICE_REQUIRED);
    if (!ScanKey.parse(publicKey)?.verify(payload, signature)) {
      throw new ScanRejectedError(ScanRejectReason.SIGNATURE_INVALID, { flagged: true });
    }
    return RiskSignal.NONE;
  }
}
