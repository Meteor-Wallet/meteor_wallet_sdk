import { WALLET_URL_PRODUCTION_BASE } from "./MeteorWalletConstants";

interface IEnvConfig {
  wallet_base_url: string;
}

/**
 * Build-time override of the web wallet the SDK opens (and the only origin it accepts messages
 * from). Only a build that defines it gets it: the NEAR Connect executor's `build:virtuals` sets it
 * to the migration playground. Every other build, the published SDK included, leaves it undefined
 * and keeps production.
 */
declare const __METEOR_WALLET_BASE_URL__: string | undefined;
const buildTimeBaseUrl =
  typeof __METEOR_WALLET_BASE_URL__ !== "undefined" && __METEOR_WALLET_BASE_URL__
    ? __METEOR_WALLET_BASE_URL__
    : undefined;

const locallySetBaseUrl =
  typeof window !== "undefined"
    ? window.localStorage.getItem("DEV__METEOR_WALLET_BASE_URL")
    : undefined;

export const envConfig: IEnvConfig = {
  wallet_base_url: locallySetBaseUrl ?? buildTimeBaseUrl ?? WALLET_URL_PRODUCTION_BASE,
};

// console.log("Initialized environment", envConfig);

export function setEnvConfig(config: Partial<IEnvConfig>) {
  Object.assign(envConfig, config);
}
