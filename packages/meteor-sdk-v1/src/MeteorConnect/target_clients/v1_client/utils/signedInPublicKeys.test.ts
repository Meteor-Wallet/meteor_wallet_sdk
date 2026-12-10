import { describe, expect, it } from "bun:test";
import { functionCallKeyToRemove, signedInPublicKeys } from "./signedInPublicKeys";

const dappKey = {
  contractId: "guest-book.testnet",
  publicKey: "ed25519:DappSuppliedKey",
  allowMethods: { anyMethod: true },
} as any;

describe("v1 sign-in saved public keys", () => {
  it("saves the key the dApp supplied when the wallet returns no accessKey", () => {
    const keys = signedInPublicKeys({ responseAccessKeyPublicKey: undefined, addFunctionCallKey: dappKey });
    expect(keys).toEqual([
      { type: "ed25519", publicKey: "ed25519:DappSuppliedKey", meta: { addFunctionCallKey: dappKey } },
    ]);
  });

  it("prefers the key the wallet reports it added", () => {
    const params = { contractId: "guest-book.testnet", allowMethods: { anyMethod: true } } as any;
    const keys = signedInPublicKeys({ responseAccessKeyPublicKey: "ed25519:WalletKey", addFunctionCallKey: params });
    expect(keys[0].publicKey).toBe("ed25519:WalletKey");
  });

  it("saves nothing for a plain sign-in", () => {
    expect(signedInPublicKeys({ responseAccessKeyPublicKey: undefined, addFunctionCallKey: undefined })).toEqual([]);
  });
});

describe("v1 sign-out key removal", () => {
  it("removes a dApp-supplied key saved at sign-in (it used to be saved as [] and skipped)", () => {
    const keys = signedInPublicKeys({ responseAccessKeyPublicKey: undefined, addFunctionCallKey: dappKey });
    expect(functionCallKeyToRemove(keys)).toEqual(dappKey);
  });

  it("carries the saved public key for a wallet-generated key whose params have none", () => {
    const params = { contractId: "guest-book.testnet", allowMethods: { anyMethod: true } } as any;
    const keys = signedInPublicKeys({ responseAccessKeyPublicKey: "ed25519:WalletKey", addFunctionCallKey: params });
    expect(functionCallKeyToRemove(keys)).toEqual({ ...params, publicKey: "ed25519:WalletKey" });
  });

  it("finds the added key even when it isn't first", () => {
    const keys = [
      { type: "ed25519" as const, publicKey: "ed25519:Other" },
      { type: "ed25519" as const, publicKey: "ed25519:DappSuppliedKey", meta: { addFunctionCallKey: dappKey } },
    ];
    expect(functionCallKeyToRemove(keys)?.publicKey).toBe("ed25519:DappSuppliedKey");
  });

  it("has nothing to remove when sign-in added no key", () => {
    expect(functionCallKeyToRemove([])).toBeUndefined();
    expect(functionCallKeyToRemove(undefined)).toBeUndefined();
  });
});
