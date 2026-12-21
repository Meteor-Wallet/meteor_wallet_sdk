import { waitMillis } from "../utils/wait";
import { nanoid } from "nanoid";
import { stringify } from "query-string";
import { envConfig } from "../envConfig";
import { MeteorLogger } from "../MeteorConnect/logging/MeteorLogger";
import type { TMeteorConnectV1ExecutionTargetConfig } from "../MeteorConnect/target_clients/v1_client/MeteorConnectV1Client.types";
import { SIGN_POPUP_HEIGHT, SIGN_POPUP_WIDTH } from "../ported_common/constants_theme";
import {
  EDappActionConnectionStatus,
  EDappActionSource,
  EExternalActionType,
} from "../ported_common/dapp/dapp.enums";
import { EDappActionErrorTag } from "../ported_common/dapp/dapp.errors";
import {
  type IMeteorActionResponse_Output,
  type IMeteorComInjectedObject,
  type IMeteorComInjectedObjectV2,
  type IPostMessageConnection,
  MeteorActionError,
  type TClientPostMessageResponse,
  type TMeteorComListener,
  type TPostMessageSend,
} from "../ported_common/dapp/dapp.types";
import { ENearNetwork } from "../ported_common/near/near_basic_types";

interface IOConnectAndWaitForResponse_Input {
  network: ENearNetwork;
  actionType: EExternalActionType;
  inputs: any;
  forceExecutionTargetConfig: TMeteorConnectV1ExecutionTargetConfig | undefined;
}

declare global {
  interface Window {
    meteorCom?: IMeteorComInjectedObject;
    meteorComV2?: IMeteorComInjectedObjectV2;
  }
}

class ComWindow {
  comType: EDappActionSource;
  websiteWindow: Window | undefined;
  // hasActiveCom: boolean;
  wasOpened: boolean;
  walletOrigin: string;
  directExtensionState?: {
    listener: TMeteorComListener<TClientPostMessageResponse>;
  };
  private extensionListener?: TMeteorComListener<TClientPostMessageResponse>;
  private lastResponseStatus: EDappActionConnectionStatus | null = null;
  private lastSendStatus: EDappActionConnectionStatus | null = null;

  private logger = MeteorLogger.createLogger("MeteorPostMessenger:ComWindow");

  constructor(
    connection: IPostMessageConnection,
    listener: TMeteorComListener<TClientPostMessageResponse>,
  ) {
    this.logger.log("Creating ComWindow for connection", connection);

    const baseWalletUrl =
      connection.forceExecutionTargetConfig?.executionTarget === "v1_web_localhost"
        ? connection.forceExecutionTargetConfig.baseUrl
        : envConfig.wallet_base_url;
    const url = new URL(baseWalletUrl);
    this.walletOrigin = url.origin;

    const forceWeb =
      connection.forceExecutionTargetConfig?.executionTarget === "v1_web" ||
      connection.forceExecutionTargetConfig?.executionTarget === "v1_web_localhost";

    if (forceWeb || window.meteorCom == null) {
      this.comType = EDappActionSource.website_post_message;
      this.logger.log(
        window.meteorCom == null
          ? "No extension found. Need to connect to web popup for Meteor communication"
          : "Extension found but user requested Meteor Web wallet for action",
      );

      const queryParams: {
        source: EDappActionSource.website_post_message;
        connectionUid: string;
        pageUri?: string;
      } = {
        source: EDappActionSource.website_post_message,
        connectionUid: connection.uid,
        pageUri: encodeURIComponent(window.location.href),
      };

      const w = SIGN_POPUP_WIDTH;
      const h = SIGN_POPUP_HEIGHT;

      // Inside a cross-origin frame (e.g. a wallet's in-app browser) reading `window.top`'s geometry
      // throws a SecurityError and no popup ever opened: centre on this window instead
      let host: Window = window;
      try {
        if (window.top != null && Number.isFinite(window.top.outerHeight)) host = window.top;
      } catch {
        host = window;
      }
      const y = host.outerHeight / 2 + host.screenY - h / 2;
      const x = host.outerWidth / 2 + host.screenX - w / 2;

      const newWindow: Window | null = window.open(
        `${baseWalletUrl}/connect/${connection.network}/${
          connection.actionType
        }?${stringify(queryParams)}`,
        "_blank",
        `popup=1,width=${w},height=${h},top=${y},left=${x}`,
      );

      if (newWindow != null) {
        this.websiteWindow = newWindow;
      } else {
        throw new MeteorActionError({
          message: "Couldn't open popup window to complete wallet action",
          endTags: [EDappActionErrorTag.POPUP_WINDOW_OPEN_FAILED],
        });
      }

      window.addEventListener("message", (event) =>
        listener(event.data as TClientPostMessageResponse),
      );
      this.wasOpened = false;
    } else {
      this.comType = EDappActionSource.extension_injected;

      if (connection.forceExecutionTargetConfig?.executionTarget === "v1_ext") {
        this.directExtensionState = {
          listener,
        };
      } else {
        // console.log("Need to communicate with the extension!");
        window.meteorCom.addMessageDataListener(listener);
        this.extensionListener = listener;
      }

      this.wasOpened = true;
    }
  }

  focus() {
    if (this.comType === EDappActionSource.website_post_message) {
      this.websiteWindow?.focus();
    }
  }

  sendMessage(data: TPostMessageSend) {
    if (this.lastSendStatus !== data.status) {
      this.logger.log(
        `[sendMessageDataAndRespond()]: SEND [${this.comType}] [status = ${data.status}]`,
        data,
      );
      this.lastSendStatus = data.status;
    }

    if (this.comType === EDappActionSource.website_post_message) {
      this.websiteWindow?.postMessage(data, this.walletOrigin);
    } else {
      if (this.directExtensionState != null) {
        const callDirect = async (d: TPostMessageSend) => {
          const response = await window.meteorComV2?.sendMessageDataAndRespond(d);

          /* if (
            this.lastResponseStatus === EDappActionConnectionStatus.closed_fail ||
            this.lastResponseStatus === EDappActionConnectionStatus.closed_success
          ) {
            return;
          } */

          if (response?.status !== this.lastResponseStatus) {
            this.logger.log(
              `[sendMessageDataAndRespond()]: RESPONSE [status = ${response?.status}]`,
              response,
            );
            this.lastResponseStatus = response?.status ?? null;
          }

          this.directExtensionState!.listener(response);
        };

        callDirect(data).catch((e) => {
          // A stale content script (extension updated/reloaded) throws
          // "Extension context invalidated". Surface it as a failure instead of hanging.
          this.logger.log("[sendMessageDataAndRespond()]: direct call failed", e);
          this.directExtensionState?.listener(sendFailureReply(data.uid, e));
        });
      } else {
        try {
          window.meteorCom?.sendMessageData(data);
        } catch (e) {
          this.logger.log("[sendMessageData()]: failed", e);
          this.extensionListener?.(sendFailureReply(data.uid, e));
        }
      }
    }
  }

  isWindowClosed(): boolean {
    if (this.comType === EDappActionSource.website_post_message) {
      return this.websiteWindow?.closed ?? true;
    } else {
      return false;
    }
  }

  hasActiveWindow() {
    if (this.comType === EDappActionSource.website_post_message) {
      return this.websiteWindow != null;
    } else {
      return true;
    }
  }

  close() {
    if (this.comType === EDappActionSource.website_post_message) {
      delete this.websiteWindow;
    } else {
    }
  }
}

const pingInterval = 500;

/**
 * How long we wait for the extension to send ANY message for a request before
 * assuming it is unreachable (e.g. stale content script after an extension update).
 * This is only an acknowledgement timeout: once the extension has responded once,
 * the request may wait indefinitely for user approval.
 */
export const EXTENSION_ACK_TIMEOUT_MS = 3000;

/**
 * Older extensions don't ACK from the content script; the first message they send is the
 * popup's "connected", which can take several seconds (popup open + wallet unlock load).
 */
export const EXTENSION_LEGACY_ACK_TIMEOUT_MS = 20000;

/**
 * Extensions that ACK every request from the content script advertise it via
 * `window.meteorCom.capabilities.ack === true` (set by meteor_inpage).
 */
export function extensionSupportsAck(): boolean {
  return (window.meteorCom as any)?.capabilities?.ack === true;
}

export function getExtensionAckTimeoutMs(): number {
  return extensionSupportsAck() ? EXTENSION_ACK_TIMEOUT_MS : EXTENSION_LEGACY_ACK_TIMEOUT_MS;
}

/** Any failure to hand a request to the extension terminates that request. */
function sendFailureReply(uid: string | undefined, e: unknown): TClientPostMessageResponse {
  return {
    uid,
    status: EDappActionConnectionStatus.closed_fail,
    endTags: [
      isExtensionContextInvalidatedError(e)
        ? EDappActionErrorTag.EXTENSION_RELOADED
        : EDappActionErrorTag.EXTENSION_NO_RESPONSE,
    ],
  } as TClientPostMessageResponse;
}

function normalizeUid(uid: unknown): string | undefined {
  return typeof uid === "string" && uid !== "" ? uid : undefined;
}

function extensionMessage(data: any): string | undefined {
  return typeof data?.message === "string" && data.message !== "" ? data.message : undefined;
}

export function isExtensionContextInvalidatedError(e: unknown): boolean {
  const message = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  return /extension context invalidated/i.test(message);
}

function isExtensionUnreachableReply(data: any): boolean {
  return (
    data?.code === EDappActionErrorTag.EXTENSION_RELOADED ||
    data?.error === EDappActionErrorTag.EXTENSION_RELOADED ||
    (Array.isArray(data?.endTags) &&
      (data.endTags.includes(EDappActionErrorTag.EXTENSION_RELOADED) ||
        data.endTags.includes(EDappActionErrorTag.EXTENSION_NO_RESPONSE)))
  );
}

export class MeteorPostMessenger {
  baseWalletUrl: string;
  walletOrigin: string;
  // listener: (event: MessageEvent) => void;
  listener: (data: TClientPostMessageResponse | undefined) => void;
  connections: IPostMessageConnection[] = [];
  // comWindow: { win: Window; wasOpened: boolean } | undefined;
  comWindow: ComWindow | undefined;
  comInterval: any;

  constructor() {
    const baseUrl = envConfig.wallet_base_url;

    const url = new URL(baseUrl);

    this.baseWalletUrl = baseUrl;
    this.walletOrigin = url.origin;

    this.listener = (data) => {
      // console.log("[ METEOR POST MESSENGER !!! MESSAGE ] Received data", data);

      if (data != null && isExtensionUnreachableReply(data)) {
        // Explicit unreachable reply from the (stale) content script or a failed send.
        // Handled without sendComs() so a throwing transport can't recurse. It may not carry a uid,
        // in which case it applies to every pending extension request.
        const replyUid = normalizeUid(data.uid);
        const targets =
          replyUid != null
            ? this.connections.filter((con) => con.uid === replyUid)
            : this.comWindow?.comType === EDappActionSource.extension_injected
              ? [...this.connections]
              : [];
        for (const con of targets) {
          this.removeConnection(con.uid);
          con.reject(
            new MeteorActionError({
              endTags: data.endTags?.includes?.(EDappActionErrorTag.EXTENSION_NO_RESPONSE)
                ? [EDappActionErrorTag.EXTENSION_NO_RESPONSE]
                : [EDappActionErrorTag.EXTENSION_RELOADED],
              message: extensionMessage(data),
            }),
          );
        }
        return;
      }

      if (data != null) {
        // const data: TClientPostMessageResponse = event.data;
        // console.log("Meteor Post Messenger received event with data: ", data);

        const currentConnection = this.connections.find((con) => con.uid === data.uid);

        if (currentConnection != null) {
          this.updateConnection(currentConnection.uid, {
            lastConnection: Date.now(),
          });

          if (data.status === EDappActionConnectionStatus.attempting_reconnect) {
            this.updateConnection(currentConnection.uid, {
              status: EDappActionConnectionStatus.initializing,
            });

            this.sendComs();
          }

          if (
            data.status === EDappActionConnectionStatus.connected &&
            currentConnection.status === EDappActionConnectionStatus.initializing
          ) {
            this.updateConnection(currentConnection.uid, {
              status: EDappActionConnectionStatus.connected,
            });
          }

          if (data.status === EDappActionConnectionStatus.closed_success) {
            this.updateConnection(currentConnection.uid, {
              status: EDappActionConnectionStatus.closed_success,
            });

            this.sendComs();

            waitMillis(300).then(() => {
              console.log("Ending success with data", data);
              currentConnection.resolve({
                success: true,
                endTags: [],
                payload: data.payload,
              });
            });
          }

          if (data.status === EDappActionConnectionStatus.closed_fail) {
            this.updateConnection(currentConnection.uid, {
              status: EDappActionConnectionStatus.closed_fail,
            });
            this.sendComs();
            // const error = new MeteorActionError({ endTags: data.endTags });
            // console.log("Ending failure with error", { ...error });
            currentConnection.reject(
              new MeteorActionError({ endTags: data.endTags, message: extensionMessage(data) }),
            );
          }

          if (data.status === EDappActionConnectionStatus.closed_window) {
            this.updateConnection(currentConnection.uid, {
              status: EDappActionConnectionStatus.closed_window,
            });

            currentConnection.reject(
              new MeteorActionError({
                endTags: data.endTags,
                message: "User closed the window",
              }),
            );
          }

          if (
            [
              EDappActionConnectionStatus.disconnected,
              EDappActionConnectionStatus.closed_fail,
              EDappActionConnectionStatus.closed_window,
              EDappActionConnectionStatus.closed_success,
            ].includes(data.status)
          ) {
            this.removeConnection(currentConnection.uid);
          }
        } /* else {
          console.warn(`Connection data received but no ID found "${data.uid}"`, data);
        }*/
      }
    };
    // window.addEventListener("message", this.listener);
  }

  removeConnection(uid: string) {
    this.connections = this.connections.filter((con) => con.uid !== uid);

    if (this.connections.length === 0) {
      delete this.comWindow;
      clearInterval(this.comInterval);
      delete this.comInterval;
    }
  }

  updateConnection(uid: string, newConnectionProperties: Partial<IPostMessageConnection>) {
    this.connections = this.connections.map((con) => {
      if (con.uid === uid) {
        return {
          ...con,
          ...newConnectionProperties,
          uid: con.uid,
        };
      }

      return con;
    });
  }

  sendComs() {
    if (this.comWindow?.hasActiveWindow() && this.connections.length > 0) {
      if (this.comInterval == null) {
        this.comInterval = setInterval(() => this.sendComs(), pingInterval);
      }

      if (this.comWindow.isWindowClosed()) {
        if (this.comWindow.wasOpened) {
          for (const con of this.connections) {
            con.reject(
              new MeteorActionError({
                message: "User closed the window before completing the action",
                endTags: [EDappActionErrorTag.INCOMPLETE_ACTION, EDappActionErrorTag.WINDOW_CLOSED],
              }),
            );
          }

          this.connections = [];
          this.comWindow.close();
        } else {
          console.log("Window is closed, need to allow popup");
        }
      } else {
        this.comWindow.wasOpened = true;
        for (const { network, actionType, endTags, status, inputs, uid } of this.connections) {
          const postMessage: TPostMessageSend = {
            endTags,
            actionType: actionType,
            status,
            uid,
            network,
          };

          if (status === EDappActionConnectionStatus.initializing) {
            postMessage.inputs = inputs;
          }

          this.comWindow.sendMessage(postMessage);
        }
      }
    } else {
      clearInterval(this.comInterval);
      delete this.comInterval;
    }
  }

  addAndStartConnection(connection: IPostMessageConnection) {
    if (this.connections.length > 0) {
      for (const con of this.connections) {
        con.status = EDappActionConnectionStatus.disconnected;
        con.endTags = [EDappActionErrorTag.NEW_ACTION_STARTED];
      }
    }

    this.connections.push(connection);

    if (this.comWindow == null || !this.comWindow.hasActiveWindow()) {
      this.comWindow = new ComWindow(connection, this.listener);
    } else {
      this.comWindow.focus();
    }

    this.sendComs();

    if (this.comWindow?.comType === EDappActionSource.extension_injected) {
      this.startExtensionAckTimeout(connection.uid);
    }
  }

  private startExtensionAckTimeout(uid: string) {
    setTimeout(() => {
      const con = this.connections.find((c) => c.uid === uid);
      // Any message from the extension for this uid sets lastConnection (the "ack").
      if (con == null || con.lastConnection !== 0) return;

      console.warn(`[MeteorPostMessenger] Extension did not acknowledge request ${uid}`);
      this.removeConnection(uid);
      con.reject(
        new MeteorActionError({
          endTags: [EDappActionErrorTag.INCOMPLETE_ACTION, EDappActionErrorTag.EXTENSION_NO_RESPONSE],
        }),
      );
    }, getExtensionAckTimeoutMs());
  }

  async connectAndWaitForResponse<T>({
    actionType,
    network,
    inputs,
    forceExecutionTargetConfig,
  }: IOConnectAndWaitForResponse_Input): Promise<IMeteorActionResponse_Output<T>> {
    let newConnection: IPostMessageConnection = {
      uid: nanoid(),
      actionType,
      lastAttemptedConnection: 0,
      lastConnection: 0,
      status: EDappActionConnectionStatus.initializing,
      promise: undefined as any,
      reject: undefined as any,
      resolve: undefined as any,
      currentPayload: {},
      inputs,
      network,
      endTags: [],
      forceExecutionTargetConfig,
    };

    console.log("Starting execution for V1", newConnection);

    const promise = new Promise<IMeteorActionResponse_Output<any>>((resolve, reject) => {
      newConnection.resolve = resolve;
      newConnection.reject = (error: Error) => {
        this.connections = this.connections.filter((con) => con.uid !== newConnection.uid);
        reject(error);
      };
    });

    newConnection.promise = promise;

    this.addAndStartConnection(newConnection);

    return await promise;
  }
}

let postMessenger: MeteorPostMessenger | undefined;

export function getMeteorPostMessenger(): MeteorPostMessenger {
  if (postMessenger == null) {
    postMessenger = new MeteorPostMessenger();
  }

  return postMessenger;
}
