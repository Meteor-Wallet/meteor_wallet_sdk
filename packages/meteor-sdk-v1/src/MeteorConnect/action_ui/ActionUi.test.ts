import { describe, expect, it } from "bun:test";
import {
  ActionUi,
  immediateKnownExecutionTarget,
  usingBrowserThatRequiresUserAction,
} from "./ActionUi";

describe("ActionUi lifecycle", () => {
  it("releases the active action before asynchronous session disposal finishes", async () => {
    const ui = new ActionUi();
    let finishDisposal!: () => void;
    const disposal = new Promise<void>((resolve) => {
      finishDisposal = resolve;
    });
    const action = { disposePreparedMobileSession: () => disposal };
    (ui as any).activeAction = action;

    const finishPrompt = (ui as any).finishPrompt(action);

    expect((ui as any).activeAction).toBeUndefined();
    finishDisposal();
    await finishPrompt;
  });

  it("returns the prompt result without waiting for the mobile session disposal", async () => {
    const ui = new ActionUi();
    let disposed = false;
    // A disposal that never settles on its own: a held bridge lease used to stall the result here.
    const action = {
      disposePreparedMobileSession: () => new Promise<void>(() => {}).then(() => {
        disposed = true;
      }),
    };
    (ui as any).activeAction = action;

    const finished = await Promise.race([
      (ui as any).finishPrompt(action).then(() => "finished"),
      new Promise((resolve) => setTimeout(() => resolve("stalled"), 50)),
    ]);

    expect(finished).toBe("finished");
    expect(disposed).toBe(false);
    expect((ui as any).activeAction).toBeUndefined();
  });

  it("logs a failed background disposal instead of throwing into the caller", async () => {
    const ui = new ActionUi();
    const errors: unknown[] = [];
    (ui as any).logger = { err: (...args: unknown[]) => errors.push(args), log: () => {} };
    const action = { disposePreparedMobileSession: () => Promise.reject(new Error("lease_timeout")) };

    await (ui as any).finishPrompt(action);
    await ui.pendingDisposal;

    expect(errors.length).toBe(1);
  });

  it("ignores late cleanup from an older action after another action is rendered", () => {
    const ui = new ActionUi();
    const oldAction = {};
    const currentAction = {};
    let removed = false;
    (ui as any).renderedAction = currentAction;
    (ui as any).actionUiComponent = { remove: () => (removed = true) };

    ui.cleanup(oldAction as any);

    expect(removed).toBeFalse();
    expect((ui as any).renderedAction).toBe(currentAction);
  });
});


describe("known-platform automatic opening", () => {
  for (const userAgent of ["iPhone Safari", "Android Chrome", "Macintosh Safari"]) {
    it(`uses an active gesture in ${userAgent} and requests a tap otherwise`, () => {
      const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
      try {
        const userActivation = { isActive: true };
        Object.defineProperty(globalThis, "navigator", { configurable: true, value: { userAgent, userActivation } });
        expect(usingBrowserThatRequiresUserAction()).toBeFalse();
        userActivation.isActive = false;
        expect(usingBrowserThatRequiresUserAction()).toBeTrue();
      } finally {
        if (original) Object.defineProperty(globalThis, "navigator", original);
        else Reflect.deleteProperty(globalThis, "navigator");
      }
    });
  }
});

describe("known Meteor Mobile target without a live tap", () => {
  it("keeps Meteor Mobile (the bridge panel owns the tap) while web targets still ask for a tap", () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    try {
      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: { userAgent: "iPhone Safari", userActivation: { isActive: false } },
      });
      expect(immediateKnownExecutionTarget("v2_bridge_mobile")).toBe("v2_bridge_mobile");
      expect(immediateKnownExecutionTarget("v1_web")).toBeUndefined();
      expect(immediateKnownExecutionTarget(undefined)).toBeUndefined();
    } finally {
      if (original) Object.defineProperty(globalThis, "navigator", original);
      else Reflect.deleteProperty(globalThis, "navigator");
    }
  });
});
