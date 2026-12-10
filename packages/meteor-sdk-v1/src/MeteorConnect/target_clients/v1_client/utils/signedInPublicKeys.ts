import type { AddFunctionCallKeyParams } from "../../../action/mc_action.near";
import type { TMeteorConnectPublicKey } from "../../../MeteorConnect.types";

/**
 * The function-call key a v1 sign-in added, as the account's saved public keys.
 *
 * The wallet returns `accessKey` only for a key it generated. When the dApp supplied its own key
 * (`addFunctionCallKey.publicKey`, how NEAR Connect signs in with a function-call key) the
 * response has no `accessKey`, and the key used to be dropped: `publicKeys` was saved as `[]`, so
 * sign out later skipped `wallet.signOut` and the key stayed on chain. The supplied key is the one
 * the wallet added, so it is saved with its parameters as meta.
 */
export function signedInPublicKeys(input: {
  responseAccessKeyPublicKey: string | undefined;
  addFunctionCallKey: Partial<AddFunctionCallKeyParams> | undefined;
}): TMeteorConnectPublicKey[] {
  const publicKey = input.responseAccessKeyPublicKey ?? input.addFunctionCallKey?.publicKey;
  if (!publicKey) return [];
  return [{ type: "ed25519", publicKey, meta: { addFunctionCallKey: input.addFunctionCallKey } }];
}

/**
 * The function-call key sign out must delete, as `wallet.signOut`'s `functionCallKey`, or
 * undefined when sign-in added none. Picks the key sign-in recorded as added (not just the first)
 * and always carries the saved public key: a wallet-generated key's parameters have no
 * `publicKey`, which left the logout request without the key to delete.
 */
export function functionCallKeyToRemove(
  publicKeys: TMeteorConnectPublicKey[] | undefined,
): AddFunctionCallKeyParams | undefined {
  const added = publicKeys?.find((key) => key.meta?.addFunctionCallKey != null);
  const params = added?.meta?.addFunctionCallKey as Partial<AddFunctionCallKeyParams> | undefined;
  if (added == null || params?.contractId == null) return undefined;
  return { ...params, publicKey: added.publicKey } as AddFunctionCallKeyParams;
}
