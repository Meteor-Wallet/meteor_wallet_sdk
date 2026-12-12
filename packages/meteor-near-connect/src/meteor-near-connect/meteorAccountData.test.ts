import { describe, expect, it } from "bun:test";
import {
  METEOR_ACCOUNT_DATA_KEY,
  NOT_SIGNED_IN_ERROR,
  requireMeteorData,
  resolveMeteorData,
  signOutPlan,
} from "./meteorAccountData";

const memoryStorage = (initial: Record<string, string> = {}) => {
  const data = { ...initial };
  return {
    data,
    getItem: async (key: string) => data[key] ?? null,
    setItem: async (key: string, value: string) => {
      data[key] = value;
    },
  };
};

const sdkAccount = (accountId: string, keys: string[] = []) =>
  ({
    identifier: { blockchain: "near", network: "testnet", accountId },
    publicKeys: keys.map((publicKey) => ({ type: "ed25519", publicKey })),
    connection: { executionTarget: "v1_web" },
  }) as any;

describe("Meteor account data for NEAR Connect", () => {
  it("returns the stored record when the connector saved it", async () => {
    const record = { account: { accountId: "a.testnet" }, identifier: { accountId: "a.testnet" } };
    const storage = memoryStorage({ [METEOR_ACCOUNT_DATA_KEY]: JSON.stringify(record) });
    let asked = false;
    const result = await resolveMeteorData({
      storage,
      getAccounts: async () => {
        asked = true;
        return [];
      },
    });
    expect(result).toEqual(record as any);
    expect(asked).toBe(false);
  });

  it("rebuilds and saves the record from the SDK account when the connector closed before saving it", async () => {
    const storage = memoryStorage();
    const result = await resolveMeteorData({
      storage,
      getAccounts: async () => [sdkAccount("a.testnet", ["ed25519:FC"])],
    });
    expect(result?.account).toEqual({ accountId: "a.testnet", publicKey: "ed25519:FC" });
    expect(result?.identifier.accountId).toBe("a.testnet");
    // Sign out decides key removal from the SDK account's keys, like a legacy record.
    expect(result?.hasAddedPublicKey).toBeUndefined();
    expect(JSON.parse(storage.data[METEOR_ACCOUNT_DATA_KEY]).identifier.accountId).toBe(
      "a.testnet",
    );
  });

  it("never guesses between several SDK accounts", async () => {
    const result = await resolveMeteorData({
      storage: memoryStorage(),
      getAccounts: async () => [sdkAccount("a.testnet"), sdkAccount("b.testnet")],
    });
    expect(result).toBeUndefined();
  });

  it("fails loudly instead of returning nothing when no account is signed in", async () => {
    await expect(
      requireMeteorData({ storage: memoryStorage(), getAccounts: async () => [] }),
    ).rejects.toThrow(NOT_SIGNED_IN_ERROR);
  });
});

describe("sign out", () => {
  const record = {
    account: { accountId: "a.testnet" },
    identifier: { accountId: "a.testnet" },
  } as any;
  it("removes the function-call key when sign-in added one", () => {
    expect(signOutPlan({ ...record, hasAddedPublicKey: true }, { publicKeys: [{} as any] })).toBe(
      "remove_key",
    );
  });
  it("removes the key for a record rebuilt after the connector closed early (key still in the SDK)", () => {
    expect(signOutPlan(record, { publicKeys: [{} as any] })).toBe("remove_key");
  });
  it("just forgets a plain connect locally", () => {
    expect(signOutPlan({ ...record, hasAddedPublicKey: false }, { publicKeys: [] })).toBe(
      "forget_locally",
    );
  });
  it("only clears the record when the SDK no longer has the account", () => {
    expect(signOutPlan(record, undefined)).toBe("clear_record");
  });
});
