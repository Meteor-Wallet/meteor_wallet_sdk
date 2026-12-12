import type { IMeteorConnectAccount, IMeteorConnectAccountIdentifier } from "@meteorwallet/sdk";
import type { NearConnectAccount } from "./near-connect.types";

export const METEOR_ACCOUNT_DATA_KEY = "meteor-account-data";

export interface IMeteorStoredData {
  account: NearConnectAccount;
  identifier: IMeteorConnectAccountIdentifier;
  /** Present on new sessions; omitted legacy records fall back to the SDK account's key list. */
  hasAddedPublicKey?: boolean;
}

export const NOT_SIGNED_IN_ERROR = "Meteor Wallet is not signed in. Please connect again.";

interface IAccountDataStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export function meteorConnectToNearConnectAccount(
  metAccount: IMeteorConnectAccount,
): NearConnectAccount {
  return {
    accountId: metAccount.identifier.accountId,
    publicKey: metAccount.publicKeys[0]?.publicKey,
  };
}

/**
 * The connector's record of the signed-in account. The SDK saves its account as soon as the
 * wallet answers, but this record used to be written only after the prompt finished, so a dApp
 * that closed the connector in between kept an SDK account with no record and every action then
 * returned `undefined` silently. When the record is missing it is rebuilt from the SDK's account
 * for this network (only when exactly one exists, so the target is never guessed) and saved.
 * Returns undefined when there is nothing to rebuild from.
 */
export async function resolveMeteorData(input: {
  storage: IAccountDataStorage;
  getAccounts: () => Promise<IMeteorConnectAccount[]>;
}): Promise<IMeteorStoredData | undefined> {
  const stored = await input.storage.getItem(METEOR_ACCOUNT_DATA_KEY);
  if (stored != null) return JSON.parse(stored) as IMeteorStoredData;
  const accounts = await input.getAccounts();
  if (accounts.length !== 1) return undefined;
  const [sdkAccount] = accounts;
  const rebuilt: IMeteorStoredData = {
    account: meteorConnectToNearConnectAccount(sdkAccount),
    identifier: sdkAccount.identifier,
    // Left unset: sign out then decides from the SDK account's key list, as for legacy records.
  };
  await input.storage.setItem(METEOR_ACCOUNT_DATA_KEY, JSON.stringify(rebuilt));
  return rebuilt;
}

/** Same as `resolveMeteorData`, but an action without a signed-in account fails loudly. */
export async function requireMeteorData(
  input: Parameters<typeof resolveMeteorData>[0],
): Promise<IMeteorStoredData> {
  const data = await resolveMeteorData(input);
  if (data == null) throw new Error(NOT_SIGNED_IN_ERROR);
  return data;
}

/**
 * What sign out has to do: nothing left in the SDK → just clear the record; no key was added →
 * forget the account locally; a function-call key was added → run the wallet's sign-out action,
 * which deletes that key on chain.
 */
export function signOutPlan(
  data: IMeteorStoredData,
  sdkAccount: Pick<IMeteorConnectAccount, "publicKeys"> | undefined,
): "clear_record" | "forget_locally" | "remove_key" {
  if (sdkAccount == null) return "clear_record";
  const hasAddedPublicKey = data.hasAddedPublicKey ?? sdkAccount.publicKeys.length > 0;
  return hasAddedPublicKey ? "remove_key" : "forget_locally";
}
